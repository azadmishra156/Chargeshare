import * as Location from 'expo-location';

import { getDriverLocation, LocationAccessError } from '@/services/location';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  PermissionStatus: { UNDETERMINED: 'undetermined', GRANTED: 'granted', DENIED: 'denied' },
  hasServicesEnabledAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const location = jest.mocked(Location);

beforeEach(() => jest.clearAllMocks());

describe('foreground driver location', () => {
  it('requests foreground permission and returns one device fix', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getForegroundPermissionsAsync.mockResolvedValue({
      granted: false, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.UNDETERMINED,
    });
    location.requestForegroundPermissionsAsync.mockResolvedValue({
      granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
    });
    location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 18.52, longitude: 73.85, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
      timestamp: 1,
    });

    await expect(getDriverLocation()).resolves.toEqual({ latitude: 18.52, longitude: 73.85, accuracy: 20 });
    expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  });

  it('does not prompt again when permission is permanently denied', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getForegroundPermissionsAsync.mockResolvedValue({
      granted: false, canAskAgain: false, expires: 'never', status: Location.PermissionStatus.DENIED,
    });

    await expect(getDriverLocation()).rejects.toMatchObject({
      name: 'LocationAccessError', canOpenSettings: true,
    });
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('reports disabled location services without requesting permission', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(false);
    await expect(getDriverLocation()).rejects.toBeInstanceOf(LocationAccessError);
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });
});
