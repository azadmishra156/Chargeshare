import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { VerificationStatus } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

@Injectable()
export class AdminVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  listPendingHosts() {
    return this.prisma.hostProfile.findMany({
      where: { verification: VerificationStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        displayName: true,
        description: true,
        verification: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            phone: true,
            email: true,
            displayName: true,
            verificationStatus: true,
          },
        },
        documents: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            contentType: true,
            byteSize: true,
            sha256: true,
            status: true,
            createdAt: true,
          },
        },
      },
    });
  }

  listPendingChargers() {
    return this.prisma.charger.findMany({
      where: { verification: VerificationStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        hostId: true,
        propertyId: true,
        title: true,
        description: true,
        addressLine1: true,
        addressLine2: true,
        locality: true,
        city: true,
        state: true,
        postalCode: true,
        countryCode: true,
        latitude: true,
        longitude: true,
        access: true,
        powerType: true,
        status: true,
        verification: true,
        emergencyEnabled: true,
        createdAt: true,
        host: {
          select: {
            id: true,
            phone: true,
            email: true,
            verificationStatus: true,
            hostProfile: { select: { verification: true } },
          },
        },
        connectors: {
          select: { type: true, maxPowerKw: true, quantity: true },
        },
      },
    });
  }

  async getHostReview(profileId: string) {
    const profile = await this.prisma.hostProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        displayName: true,
        verification: true,
        user: {
          select: {
            id: true,
            phone: true,
            verificationStatus: true,
            chargers: {
              orderBy: { createdAt: 'asc' },
              select: {
                id: true,
                title: true,
                city: true,
                status: true,
                verification: true,
                availabilityConfirmedAt: true,
                emergencyEnabled: true,
                connectors: {
                  select: { type: true, maxPowerKw: true, quantity: true },
                },
              },
            },
          },
        },
      },
    });
    if (!profile) throw new NotFoundException('Host profile not found');
    return profile;
  }

  async getHostDocument(documentId: string) {
    const document = await this.prisma.hostVerificationDocument.findUnique({
      where: { id: documentId },
      select: {
        storageKey: true,
        contentType: true,
        byteSize: true,
        sha256: true,
      },
    });
    if (!document) throw new NotFoundException('Verification document not found');
    return this.storage.readVerificationDocument(
      document.storageKey,
      document.contentType,
      document.byteSize,
      document.sha256,
    );
  }

  async decideHost(profileId: string, decision: VerificationStatus) {
    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.hostProfile.findUnique({
        where: { id: profileId },
        select: { id: true, userId: true, verification: true },
      });
      if (!profile) throw new NotFoundException('Host profile not found');
      if (profile.verification !== VerificationStatus.PENDING) {
        throw new ConflictException('Host verification was already reviewed');
      }

      const documentCount = await tx.hostVerificationDocument.count({
        where: { profileId, status: VerificationStatus.PENDING },
      });
      if (decision === VerificationStatus.VERIFIED && documentCount === 0) {
        throw new ConflictException(
          'A host must submit a verification document before approval',
        );
      }

      const changed = await tx.hostProfile.updateMany({
        where: { id: profileId, verification: VerificationStatus.PENDING },
        data: { verification: decision },
      });
      if (changed.count !== 1) {
        throw new ConflictException('Host verification was already reviewed');
      }

      await tx.hostVerificationDocument.updateMany({
        where: { profileId, status: VerificationStatus.PENDING },
        data: { status: decision },
      });
      await tx.user.update({
        where: { id: profile.userId },
        data: { verificationStatus: decision },
      });

      return { profileId, verification: decision };
    });
  }

  async decideCharger(chargerId: string, decision: VerificationStatus) {
    const changed = await this.prisma.charger.updateMany({
      where: { id: chargerId, verification: VerificationStatus.PENDING },
      data: { verification: decision },
    });
    if (changed.count !== 1) {
      const exists = await this.prisma.charger.findUnique({
        where: { id: chargerId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Charger not found');
      throw new ConflictException('Charger verification was already reviewed');
    }
    return { chargerId, verification: decision };
  }
}
