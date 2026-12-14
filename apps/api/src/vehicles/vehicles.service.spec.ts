import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { VehiclesService } from './vehicles.service.js';

describe('VehiclesService', () => {
  it('rejects enabling DC charging without a charging limit', async () => {
    const prisma = {
      vehicle: {
        findFirst: vi.fn().mockResolvedValue({ id: 'vehicle-id', ownerId: 'owner-id', dcChargingSupported: false, dcChargingLimitKw: null }),
        update: vi.fn(),
      },
    };
    const service = new VehiclesService(prisma as never);
    await expect(service.update('owner-id', 'vehicle-id', { dcChargingSupported: true })).rejects.toThrow(BadRequestException);
    expect(prisma.vehicle.update).not.toHaveBeenCalled();
  });

  it('does not disclose a vehicle outside the authenticated owner scope', async () => {
    const service = new VehiclesService({ vehicle: { findFirst: vi.fn().mockResolvedValue(null) } } as never);
    await expect(service.get('owner-id', 'vehicle-id')).rejects.toThrow(NotFoundException);
  });
});
