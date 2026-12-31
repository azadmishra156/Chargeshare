import { api } from '@/services/api';
import { bookingsService } from '@/services/bookings';
import { fetchNearbyChargers } from '@/services/discovery';
import { emergencyService } from '@/services/emergency';
import { notificationsService } from '@/services/notifications';
import { updateProfile } from '@/services/profile';
import { vehiclesService } from '@/services/vehicles';

jest.mock('@/services/api', () => ({
  api: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('driver API services', () => {
  it('uses the existing vehicle endpoints and request shapes', async () => {
    await vehiclesService.list();
    await vehiclesService.create({
      brand: 'Test', model: 'EV', manufacturingYear: 2025,
      batteryCapacityKwh: 55, connectorTypes: ['CCS_2'],
      acChargingLimitKw: 7.2, dcChargingSupported: true, dcChargingLimitKw: 80,
    });
    await vehiclesService.update('vehicle-id', { model: 'Updated' });
    await vehiclesService.setDefault('vehicle-id');
    await vehiclesService.remove('vehicle-id');

    expect(api.get).toHaveBeenCalledWith('/vehicles');
    expect(api.post).toHaveBeenCalledWith('/vehicles', expect.objectContaining({ connectorTypes: ['CCS_2'] }));
    expect(api.patch).toHaveBeenNthCalledWith(1, '/vehicles/vehicle-id', { model: 'Updated' });
    expect(api.patch).toHaveBeenNthCalledWith(2, '/vehicles/vehicle-id/default');
    expect(api.delete).toHaveBeenCalledWith('/vehicles/vehicle-id');
  });

  it('passes only supported discovery filters and forwards cancellation', async () => {
    const controller = new AbortController();
    const query = {
      latitude: 18.52,
      longitude: 73.85,
      radiusMeters: 10_000,
      powerType: 'AC' as const,
      connectorType: 'TYPE_2_AC' as const,
      vehicleId: 'vehicle-id',
      minPowerKw: 7,
      maxPricePerKwhPaise: 1500,
      destination: 'Pune',
    };
    await fetchNearbyChargers(query, 2, controller.signal);
    expect(api.get).toHaveBeenCalledWith('/discovery/chargers/nearby', {
      params: { ...query, page: 2 },
      signal: controller.signal,
    });
  });

  it('uses paginated booking contracts and server-owned state transitions', async () => {
    await bookingsService.list(2, 'PENDING', 'UPCOMING');
    const input = {
      chargerId: 'charger-id', vehicleId: 'vehicle-id', connector: 'CCS_2' as const,
      startsAt: '2027-01-02T10:00:00+05:30', durationMinutes: 60,
    };
    await bookingsService.create(input);
    await bookingsService.availability(input.chargerId, {
      vehicleId: input.vehicleId, connector: input.connector,
      startsAt: input.startsAt, durationMinutes: input.durationMinutes,
    });
    await bookingsService.cancel('booking-id');

    expect(api.get).toHaveBeenNthCalledWith(1, '/bookings', {
      params: { page: 2, pageSize: 20, status: 'PENDING', scope: 'UPCOMING' },
    });
    expect(api.post).toHaveBeenCalledWith('/bookings', input);
    expect(api.get).toHaveBeenNthCalledWith(2, '/bookings/chargers/charger-id/availability', {
      params: { vehicleId: 'vehicle-id', connector: 'CCS_2', startsAt: input.startsAt, durationMinutes: 60 },
    });
    expect(api.post).toHaveBeenCalledWith('/bookings/booking-id/cancel');
  });

  it('uses driver emergency and notification endpoints', async () => {
    const emergency = {
      vehicleId: 'vehicle-id', latitude: 18.52, longitude: 73.85,
      radiusMeters: 10_000, candidateLimit: 5, requestedMinutes: 60,
      idempotencyKey: 'request-key',
    };
    await emergencyService.create(emergency);
    jest.mocked(api.get).mockResolvedValueOnce({ request: null });
    await emergencyService.current();
    await emergencyService.get('request-id');
    await emergencyService.cancel('request-id');
    await emergencyService.end('request-id');
    await notificationsService.list(3);
    await notificationsService.markRead('notification-id');

    expect(api.post).toHaveBeenCalledWith('/emergency/requests', emergency);
    expect(api.get).toHaveBeenNthCalledWith(1, '/emergency/requests/current');
    expect(api.get).toHaveBeenNthCalledWith(2, '/emergency/requests/request-id');
    expect(api.post).toHaveBeenCalledWith('/emergency/requests/request-id/cancel');
    expect(api.post).toHaveBeenCalledWith('/emergency/requests/request-id/end');
    expect(api.get).toHaveBeenNthCalledWith(3, '/notifications', { params: { page: 3, pageSize: 20 } });
    expect(api.post).toHaveBeenCalledWith('/notifications/notification-id/read');
  });

  it('updates only the authenticated user profile route', async () => {
    await updateProfile({ displayName: 'Driver', email: 'driver@example.test' });
    expect(api.patch).toHaveBeenCalledWith('/users/me', { displayName: 'Driver', email: 'driver@example.test' });
  });
});
