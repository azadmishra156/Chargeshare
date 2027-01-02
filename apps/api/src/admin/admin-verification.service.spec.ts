import { ConflictException, NotFoundException } from '@nestjs/common';
import { VerificationStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminVerificationService } from './admin-verification.service.js';

describe('AdminVerificationService', () => {
  const tx = {
    hostProfile: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    hostVerificationDocument: {
      count: vi.fn(),
      updateMany: vi.fn(),
    },
    user: { update: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
    hostProfile: { findUnique: vi.fn() },
    charger: { updateMany: vi.fn(), findUnique: vi.fn() },
    hostVerificationDocument: { findUnique: vi.fn() },
  };
  const storage = { readVerificationDocument: vi.fn() };
  let service: AdminVerificationService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AdminVerificationService(prisma as never, storage as never);
    tx.hostProfile.findUnique.mockResolvedValue({
      id: 'profile-1',
      userId: 'host-1',
      verification: VerificationStatus.PENDING,
    });
    tx.hostProfile.updateMany.mockResolvedValue({ count: 1 });
    tx.hostVerificationDocument.count.mockResolvedValue(1);
    tx.hostVerificationDocument.updateMany.mockResolvedValue({ count: 1 });
  });

  it('approves a host and updates its pending documents and user status atomically', async () => {
    await expect(
      service.decideHost('profile-1', VerificationStatus.VERIFIED),
    ).resolves.toEqual({
      profileId: 'profile-1',
      verification: VerificationStatus.VERIFIED,
    });
    expect(tx.hostProfile.updateMany).toHaveBeenCalledWith({
      where: { id: 'profile-1', verification: VerificationStatus.PENDING },
      data: { verification: VerificationStatus.VERIFIED },
    });
    expect(tx.hostVerificationDocument.updateMany).toHaveBeenCalledWith({
      where: { profileId: 'profile-1', status: VerificationStatus.PENDING },
      data: { status: VerificationStatus.VERIFIED },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'host-1' },
      data: { verificationStatus: VerificationStatus.VERIFIED },
    });
  });

  it('requires a submitted document for host approval', async () => {
    tx.hostVerificationDocument.count.mockResolvedValueOnce(0);
    await expect(
      service.decideHost('profile-1', VerificationStatus.VERIFIED),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.hostProfile.updateMany).not.toHaveBeenCalled();
  });

  it('rejects missing and previously reviewed host profiles', async () => {
    tx.hostProfile.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.decideHost('missing', VerificationStatus.REJECTED),
    ).rejects.toBeInstanceOf(NotFoundException);

    tx.hostProfile.findUnique.mockResolvedValueOnce({
      id: 'profile-1',
      userId: 'host-1',
      verification: VerificationStatus.VERIFIED,
    });
    await expect(
      service.decideHost('profile-1', VerificationStatus.REJECTED),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a concurrent host decision when the conditional update loses', async () => {
    tx.hostProfile.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.decideHost('profile-1', VerificationStatus.REJECTED),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('changes only pending charger verification and distinguishes missing chargers', async () => {
    prisma.charger.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(
      service.decideCharger('charger-1', VerificationStatus.VERIFIED),
    ).resolves.toEqual({
      chargerId: 'charger-1',
      verification: VerificationStatus.VERIFIED,
    });
    expect(prisma.charger.updateMany).toHaveBeenCalledWith({
      where: { id: 'charger-1', verification: VerificationStatus.PENDING },
      data: { verification: VerificationStatus.VERIFIED },
    });

    prisma.charger.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.charger.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.decideCharger('missing', VerificationStatus.REJECTED),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns document bytes without exposing the storage key', async () => {
    prisma.hostVerificationDocument.findUnique.mockResolvedValueOnce({
      storageKey: 'host-verification/profile-1/test.pdf',
      contentType: 'application/pdf',
      byteSize: 19,
      sha256: 'synthetic-hash',
    });
    const body = Buffer.from('synthetic pdf bytes');
    storage.readVerificationDocument.mockResolvedValueOnce({
      body,
      contentType: 'application/pdf',
    });
    await expect(service.getHostDocument('document-1')).resolves.toEqual({
      body,
      contentType: 'application/pdf',
    });
  });

  it('returns charger eligibility details for a selected host profile', async () => {
    prisma.hostProfile.findUnique.mockResolvedValueOnce({
      id: 'profile-1',
      verification: VerificationStatus.VERIFIED,
      user: {
        id: 'host-1',
        phone: '+919000000000',
        verificationStatus: VerificationStatus.VERIFIED,
        chargers: [{
          id: 'charger-1',
          status: 'ACTIVE',
          verification: VerificationStatus.VERIFIED,
          availabilityConfirmedAt: new Date(),
          emergencyEnabled: true,
          connectors: [{ type: 'TYPE_2_AC' }],
        }],
      },
    });
    await expect(service.getHostReview('profile-1')).resolves.toMatchObject({
      id: 'profile-1',
      user: {
        verificationStatus: VerificationStatus.VERIFIED,
        chargers: [{ id: 'charger-1', emergencyEnabled: true }],
      },
    });
  });
});
