import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ConnectorType, type Vehicle } from '@prisma/client';

import type { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import type { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface VehicleResponse {
  id: string;
  brand: string;
  model: string;
  variant: string | null;
  manufacturingYear: number;
  batteryCapacityKwh: Prisma.Decimal;
  connectorTypes: ConnectorType[];
  acChargingLimitKw: Prisma.Decimal;
  dcChargingSupported: boolean;
  dcChargingLimitKw: Prisma.Decimal | null;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(ownerId: string, dto: CreateVehicleDto): Promise<VehicleResponse> {
    this.assertDcCapability(dto.dcChargingSupported, dto.dcChargingLimitKw);
    const vehicle = await this.prisma.$transaction(async (tx) => {
      const count = await tx.vehicle.count({ where: { ownerId } });
      return tx.vehicle.create({
        data: {
          ownerId,
          brand: dto.brand.trim(),
          model: dto.model.trim(),
          variant: dto.variant?.trim(),
          manufacturingYear: dto.manufacturingYear,
          batteryCapacityKwh: dto.batteryCapacityKwh,
          connectorTypes: dto.connectorTypes,
          acChargingLimitKw: dto.acChargingLimitKw,
          dcChargingSupported: dto.dcChargingSupported,
          dcChargingLimitKw: dto.dcChargingSupported ? dto.dcChargingLimitKw : null,
          isDefault: count === 0,
        },
      });
    });
    return this.toResponse(vehicle);
  }

  async list(ownerId: string): Promise<VehicleResponse[]> {
    const vehicles = await this.prisma.vehicle.findMany({ where: { ownerId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    return vehicles.map((vehicle) => this.toResponse(vehicle));
  }

  async get(ownerId: string, id: string): Promise<VehicleResponse> {
    return this.toResponse(await this.findOwned(ownerId, id));
  }

  async update(ownerId: string, id: string, dto: UpdateVehicleDto): Promise<VehicleResponse> {
    const existing = await this.findOwned(ownerId, id);
    const dcChargingSupported = dto.dcChargingSupported ?? existing.dcChargingSupported;
    const dcChargingLimitKw = dto.dcChargingSupported === false
      ? undefined
      : dto.dcChargingLimitKw ?? existing.dcChargingLimitKw;
    this.assertDcCapability(dcChargingSupported, dcChargingLimitKw ? Number(dcChargingLimitKw) : undefined);
    const vehicle = await this.prisma.vehicle.update({
      where: { id },
      data: {
        brand: dto.brand?.trim(),
        model: dto.model?.trim(),
        variant: dto.variant?.trim(),
        manufacturingYear: dto.manufacturingYear,
        batteryCapacityKwh: dto.batteryCapacityKwh,
        connectorTypes: dto.connectorTypes,
        acChargingLimitKw: dto.acChargingLimitKw,
        dcChargingSupported,
        dcChargingLimitKw: dcChargingSupported ? dcChargingLimitKw : null,
      },
    });
    return this.toResponse(vehicle);
  }

  async setDefault(ownerId: string, id: string): Promise<VehicleResponse> {
    await this.findOwned(ownerId, id);
    const vehicle = await this.prisma.$transaction(async (tx) => {
      await tx.vehicle.updateMany({ where: { ownerId, isDefault: true }, data: { isDefault: false } });
      return tx.vehicle.update({ where: { id }, data: { isDefault: true } });
    });
    return this.toResponse(vehicle);
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.vehicle.findFirst({ where: { id, ownerId } });
      if (!existing) throw new NotFoundException('Vehicle not found');
      const references = await tx.vehicle.findUniqueOrThrow({
        where: { id },
        select: { _count: { select: { reservations: true } } },
      });
      if (references._count.reservations > 0) {
        throw new ConflictException('Vehicle has scheduled bookings and cannot be deleted');
      }
      await tx.vehicle.delete({ where: { id } });
      if (existing.isDefault) {
        const replacement = await tx.vehicle.findFirst({ where: { ownerId }, orderBy: { createdAt: 'asc' } });
        if (replacement) await tx.vehicle.update({ where: { id: replacement.id }, data: { isDefault: true } });
      }
    });
  }

  private async findOwned(ownerId: string, id: string): Promise<Vehicle> {
    const vehicle = await this.prisma.vehicle.findFirst({ where: { id, ownerId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    return vehicle;
  }

  private assertDcCapability(dcSupported: boolean, dcLimit?: number): void {
    if (dcSupported && (!dcLimit || dcLimit <= 0)) {
      throw new BadRequestException('A positive DC charging limit is required when DC charging is supported');
    }
    if (!dcSupported && dcLimit !== undefined) {
      throw new BadRequestException('DC charging limit must be omitted when DC charging is not supported');
    }
  }

  private toResponse(vehicle: Vehicle): VehicleResponse {
    const { id, brand, model, variant, manufacturingYear, batteryCapacityKwh, connectorTypes, acChargingLimitKw, dcChargingSupported, dcChargingLimitKw, isDefault, createdAt, updatedAt } = vehicle;
    return { id, brand, model, variant, manufacturingYear, batteryCapacityKwh, connectorTypes, acChargingLimitKw, dcChargingSupported, dcChargingLimitKw, isDefault, createdAt, updatedAt };
  }
}
