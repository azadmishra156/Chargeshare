
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChargerStatus, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateChargerDto,
  UpdateChargerDto,
} from './dto/charger.dto.js';

@Injectable()
export class ChargersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(hostId: string, dto: CreateChargerDto) {
    await this.assertProperty(hostId, dto.propertyId);

    return this.prisma.charger.create({
      data: {
        ...this.createData(hostId, dto),
        verification: VerificationStatus.PENDING,
        status: ChargerStatus.DRAFT,
        connectors: {
          create: dto.connectors,
        },
      },
      include: {
        connectors: true,
      },
    });
  }

  listOwned(hostId: string) {
    return this.prisma.charger.findMany({
      where: { hostId },
      include: {
        connectors: true,
        property: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getOwned(hostId: string, id: string) {
    return this.owned(hostId, id);
  }

  async update(hostId: string, id: string, dto: UpdateChargerDto) {
    const existing = await this.owned(hostId, id);
    await this.assertProperty(hostId, dto.propertyId);

    if (dto.status === ChargerStatus.SUSPENDED) {
      throw new BadRequestException('Hosts cannot suspend chargers');
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.connectors) {
        await tx.chargerConnector.deleteMany({
          where: { chargerId: id },
        });
      }

      return tx.charger.update({
        where: { id },
        data: {
          ...this.updateData(dto),
          ...(existing.verification === VerificationStatus.VERIFIED &&
          this.requiresVerificationReview(dto)
            ? {
                verification: VerificationStatus.PENDING,
                availabilityConfirmedAt: null,
              }
            : {}),
          connectors: dto.connectors
            ? { create: dto.connectors }
            : undefined,
        },
        include: {
          connectors: true,
        },
      });
    });
  }

  async deactivate(hostId: string, id: string) {
    await this.owned(hostId, id);

    return this.prisma.charger.update({
      where: { id },
      data: {
        status: ChargerStatus.PAUSED,
        availabilityConfirmedAt: null,
      },
      include: {
        connectors: true,
      },
    });
  }

  async confirmAvailability(hostId: string, id: string) {
    const charger = await this.owned(hostId, id);

    if (
      charger.status !== ChargerStatus.ACTIVE ||
      charger.verification !== VerificationStatus.VERIFIED
    ) {
      throw new BadRequestException(
        'Only active, verified chargers can confirm availability',
      );
    }

    return this.prisma.charger.update({
      where: { id },
      data: {
        availabilityConfirmedAt: new Date(),
      },
      include: {
        connectors: true,
      },
    });
  }

  /**
   * Public charger listing.
   *
   * Explicitly select only fields intended for public discovery.
   * Never return complete Charger records from public endpoints.
   */
  publicList() {
    return this.prisma.charger.findMany({
      where: {
        status: ChargerStatus.ACTIVE,
        verification: VerificationStatus.VERIFIED,
        availabilityConfirmedAt: {
          not: null,
        },
      },
      select: {
        id: true,
        title: true,
        locality: true,
        city: true,
        state: true,
        access: true,
        powerType: true,
        pricePerKwhPaise: true,
        parkingFeePaise: true,
        parkingCapacity: true,
        emergencyEnabled: true,
        connectors: {
          select: {
            type: true,
            maxPowerKw: true,
            quantity: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  private async owned(hostId: string, id: string) {
    const charger = await this.prisma.charger.findFirst({
      where: {
        id,
        hostId,
      },
      include: {
        connectors: true,
        property: true,
      },
    });

    if (!charger) {
      throw new NotFoundException('Charger not found');
    }

    return charger;
  }

  private async assertProperty(hostId: string, propertyId?: string) {
    if (!propertyId) {
      return;
    }

    const property = await this.prisma.hostProperty.findFirst({
      where: {
        id: propertyId,
        hostId,
      },
    });

    if (!property) {
      throw new NotFoundException('Property not found');
    }
  }

  private createData(hostId: string, dto: CreateChargerDto) {
    return {
      hostId,
      propertyId: dto.propertyId,
      title: dto.title.trim(),
      description: dto.description?.trim(),
      addressLine1: dto.addressLine1.trim(),
      addressLine2: dto.addressLine2?.trim(),
      locality: dto.locality.trim(),
      city: dto.city.trim(),
      state: dto.state.trim(),
      postalCode: dto.postalCode.trim(),
      countryCode: dto.countryCode?.toUpperCase() ?? 'IN',
      latitude: dto.latitude,
      longitude: dto.longitude,
      access: dto.access,
      powerType: dto.powerType,
      pricePerKwhPaise: dto.pricePerKwhPaise,
      parkingFeePaise: dto.parkingFeePaise ?? 0,
      parkingCapacity: dto.parkingCapacity,
      vehicleAccessInfo: dto.vehicleAccessInfo?.trim(),
      emergencyEnabled: dto.emergencyEnabled ?? false,
    };
  }

  private updateData(dto: UpdateChargerDto) {
    return {
      propertyId: dto.propertyId,
      title: dto.title?.trim(),
      description: dto.description?.trim(),
      addressLine1: dto.addressLine1?.trim(),
      addressLine2: dto.addressLine2?.trim(),
      locality: dto.locality?.trim(),
      city: dto.city?.trim(),
      state: dto.state?.trim(),
      postalCode: dto.postalCode?.trim(),
      latitude: dto.latitude,
      longitude: dto.longitude,
      access: dto.access,
      powerType: dto.powerType,
      pricePerKwhPaise: dto.pricePerKwhPaise,
      parkingFeePaise: dto.parkingFeePaise,
      parkingCapacity: dto.parkingCapacity,
      vehicleAccessInfo: dto.vehicleAccessInfo?.trim(),
      emergencyEnabled: dto.emergencyEnabled,
      status: dto.status,
      availabilityConfirmedAt:
        dto.status && dto.status !== ChargerStatus.ACTIVE
          ? null
          : undefined,
    };
  }

  private requiresVerificationReview(dto: UpdateChargerDto): boolean {
    return [
      'propertyId',
      'title',
      'description',
      'addressLine1',
      'addressLine2',
      'locality',
      'city',
      'state',
      'postalCode',
      'latitude',
      'longitude',
      'access',
      'powerType',
      'emergencyEnabled',
      'connectors',
    ].some((key) => dto[key as keyof UpdateChargerDto] !== undefined);
  }
}
