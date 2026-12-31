
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ConnectorType } from '@prisma/client';
import { chargerFreeSql } from '../common/reservation-conflict.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { NearbyQueryDto } from './dto/nearby-query.dto.js';

type NearbyRow = {
  id: string;
  title: string;
  locality: string;
  city: string;
  state: string;
  powerType: string;
  pricePerKwhPaise: number;
  parkingFeePaise: number;
  parkingCapacity: number;
  emergencyEnabled: boolean;
  hostName: string | null;
  connectors: unknown;
  /** Internal ordering/banding distance, measured only from the public map point. */
  searchDistanceMeters: number;
  mapLatitude: number;
  mapLongitude: number;
};

@Injectable()
export class DiscoveryService {
  constructor(private readonly prisma: PrismaService) {}

  async nearby(driverId: string, query: NearbyQueryDto) {
    const vehicle = query.vehicleId
      ? await this.prisma.vehicle.findFirst({
          where: {
            id: query.vehicleId,
            ownerId: driverId,
          },
          select: {
            connectorTypes: true,
          },
        })
      : null;

    if (query.vehicleId && !vehicle) {
      throw new NotFoundException('Vehicle not found');
    }

    const connectorTypes: ConnectorType[] =
      vehicle?.connectorTypes ??
      (query.connectorType ? [query.connectorType] : []);

    const conditions: Prisma.Sql[] = [
      Prisma.sql`c."status" = 'ACTIVE'::"ChargerStatus"`,
      Prisma.sql`c."verification" = 'VERIFIED'::"VerificationStatus"`,
      Prisma.sql`c."availabilityConfirmedAt" IS NOT NULL`,
      Prisma.sql`ST_DWithin(
        ST_SetSRID(ST_MakePoint(
          ROUND(c."longitude"::numeric, 2)::double precision,
          ROUND(c."latitude"::numeric, 2)::double precision
        ), 4326)::geography,
        ST_SetSRID(
          ST_MakePoint(${query.longitude}, ${query.latitude}),
          4326
        )::geography,
        ${query.radiusMeters}
      )`,
    ];

    if (query.powerType) {
      conditions.push(
        Prisma.sql`c."powerType" = ${query.powerType}::"ChargerPowerType"`,
      );
    }

    if (query.maxPricePerKwhPaise !== undefined) {
      conditions.push(
        Prisma.sql`c."pricePerKwhPaise" <= ${query.maxPricePerKwhPaise}`,
      );
    }

    if (query.destination) {
      const term = `%${query.destination.trim()}%`;

      conditions.push(
        Prisma.sql`(
          c."locality" ILIKE ${term}
          OR c."city" ILIKE ${term}
          OR c."state" ILIKE ${term}
        )`,
      );
    }

    if (connectorTypes.length) {
      conditions.push(
        Prisma.sql`EXISTS (
          SELECT 1
          FROM "ChargerConnector" cc
          WHERE cc."chargerId" = c.id
          AND cc."type"::text IN (${Prisma.join(connectorTypes)})
        )`,
      );
    }

    if (query.minPowerKw !== undefined) {
      conditions.push(
        Prisma.sql`EXISTS (
          SELECT 1
          FROM "ChargerConnector" cp
          WHERE cp."chargerId" = c.id
          AND cp."maxPowerKw" >= ${query.minPowerKw}
        )`,
      );
    }

    const slot = this.requestedSlot(query);
    if (slot) {
      conditions.push(chargerFreeSql(slot.startsAt, slot.endsAt));
    }

    const where = Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;

    const rows = await this.prisma.$queryRaw<NearbyRow[]>(
      Prisma.sql`
        SELECT
          c.id,
          c.title,
          c.locality,
          c.city,
          c.state,
          c."powerType"::text AS "powerType",
          c."pricePerKwhPaise",
          c."parkingFeePaise",
          c."parkingCapacity",
          c."emergencyEnabled",
          hp."displayName" AS "hostName",
          -- Every spatial operation below uses this same public approximation.
          -- Query membership, ranking, and distance bands therefore cannot reveal
          -- more about a charger than the marker already returned to the client.
          ROUND(c."latitude"::numeric, 2)::double precision AS "mapLatitude",
          ROUND(c."longitude"::numeric, 2)::double precision AS "mapLongitude",
          (
            SELECT json_agg(
              json_build_object(
                'type', cc."type",
                'maxPowerKw', cc."maxPowerKw",
                'quantity', cc.quantity
              )
            )
            FROM "ChargerConnector" cc
            WHERE cc."chargerId" = c.id
          ) AS connectors,
          ST_DistanceSphere(
            ST_SetSRID(ST_MakePoint(
              ROUND(c."longitude"::numeric, 2)::double precision,
              ROUND(c."latitude"::numeric, 2)::double precision
            ), 4326),
            ST_SetSRID(
              ST_MakePoint(${query.longitude}, ${query.latitude}),
              4326
            )
          ) AS "searchDistanceMeters"
        FROM "Charger" c
        LEFT JOIN "HostProfile" hp
          ON hp."userId" = c."hostId"
        WHERE ${where}
        ORDER BY "searchDistanceMeters" ASC, c.id ASC
        LIMIT ${query.pageSize}
        OFFSET ${offset}
      `,
    );

    return {
      page: query.page,
      pageSize: query.pageSize,
      results: rows.map((row) => {
        const { searchDistanceMeters, ...publicRow } = row;
        return {
          ...publicRow,
          mapLatitude: Number(row.mapLatitude),
          mapLongitude: Number(row.mapLongitude),
          distanceBand: this.distanceBand(Number(searchDistanceMeters)),
        };
      }),
    };
  }

  private distanceBand(distanceMeters: number): string {
    if (distanceMeters < 1_000) return 'UNDER_1_KM';
    if (distanceMeters < 3_000) return '1_3_KM';
    if (distanceMeters < 5_000) return '3_5_KM';
    if (distanceMeters <= 10_000) return '5_10_KM';
    return 'OVER_10_KM';
  }

  /** Both fields are optional, but only meaningful together. */
  private requestedSlot(query: NearbyQueryDto) {
    if (query.startsAt === undefined && query.durationMinutes === undefined) {
      return null;
    }
    if (query.startsAt === undefined || query.durationMinutes === undefined) {
      throw new BadRequestException(
        'startsAt and durationMinutes must be provided together',
      );
    }

    const startsAt = new Date(query.startsAt);
    if (!Number.isFinite(startsAt.getTime()) || startsAt <= new Date()) {
      throw new BadRequestException('startsAt must be in the future');
    }
    return {
      startsAt,
      endsAt: new Date(startsAt.getTime() + query.durationMinutes * 60_000),
    };
  }
}
