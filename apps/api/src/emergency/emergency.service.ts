
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

import {
  EmergencyCandidateStatus,
  EmergencyRequestStatus,
  EmergencyOutboxEventStatus,
  Prisma,
  ReservationStatus,
  VerificationStatus,
  ChargerStatus,
} from '@prisma/client';

import { isReservationConflictError } from '../common/reservation-conflict.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateEmergencyDto } from './dto/emergency.dto.js';
import { EmergencyNotificationService } from './notification.service.js';
import { EmergencyGateway } from './emergency.gateway.js';

import {
  EMERGENCY_OFFER_QUEUE,
  EMERGENCY_OFFER_EXPIRY_JOB,
  EMERGENCY_OFFER_EXPIRY_EVENT,
} from './emergency-queue.constants.js';

const OFFER_DURATION_MS = 30_000;

@Injectable()
export class EmergencyService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,

    @Inject(EmergencyNotificationService)
    private readonly notifications: EmergencyNotificationService,

    @Inject(EmergencyGateway)
    private readonly gateway: EmergencyGateway,

    @InjectQueue(EMERGENCY_OFFER_QUEUE)
    private readonly offerExpiryQueue: Queue,
  ) {}

  async create(driverId: string, dto: CreateEmergencyDto) {
    const existing = await this.prisma.emergencyRequest.findUnique({
      where: {
        driverId_idempotencyKey: {
          driverId,
          idempotencyKey: dto.idempotencyKey,
        },
      },
    });

    if (existing) {
      return this.getForDriver(driverId, existing.id);
    }

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: dto.vehicleId,
        ownerId: driverId,
      },
    });

    if (!vehicle) {
      throw new NotFoundException('Vehicle not found');
    }

    const expiresAt = new Date(Date.now() + 5 * 60_000);
    const slotStartsAt = new Date();
    const slotEndsAt = new Date(
      slotStartsAt.getTime() + dto.requestedMinutes * 60_000,
    );

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        hostId: string;
        distance: number;
        types: string[];
      }>
    >(
      Prisma.sql`
        SELECT
          c.id,
          c."hostId",
          ST_DistanceSphere(
            c."location",
            ST_SetSRID(
              ST_MakePoint(${dto.longitude}, ${dto.latitude}),
              4326
            )
          )::int AS distance,
          ARRAY(
            SELECT cc."type"::text
            FROM "ChargerConnector" cc
            WHERE cc."chargerId" = c.id
              AND cc."type"::text IN (${Prisma.join(vehicle.connectorTypes)})
          ) AS types
        FROM "Charger" c
        WHERE
          c."status" = 'ACTIVE'::"ChargerStatus"
          AND c."verification" = 'VERIFIED'::"VerificationStatus"
          AND c."availabilityConfirmedAt" IS NOT NULL
          AND c."emergencyEnabled" = true
          AND ST_DWithin(
            c."location"::geography,
            ST_SetSRID(
              ST_MakePoint(${dto.longitude}, ${dto.latitude}),
              4326
            )::geography,
            ${dto.radiusMeters}
          )
          AND EXISTS (
            SELECT 1
            FROM "ChargerConnector" cc
            WHERE cc."chargerId" = c.id
              AND cc."type"::text IN (${Prisma.join(vehicle.connectorTypes)})
          )
          -- Don't spend an offer on a charger whose slot is already reserved.
          AND NOT EXISTS (
            SELECT 1
            FROM "Reservation" r
            WHERE r."chargerId" = c.id
              AND r."status" IN ('CONFIRMED', 'IN_PROGRESS')
              AND r."startsAt" < ${slotEndsAt}
              AND r."endsAt" > ${slotStartsAt}
          )
        ORDER BY distance
        LIMIT ${dto.candidateLimit}
      `,
    );

    const request = await this.prisma.$transaction(async (tx) => {
      const created = await tx.emergencyRequest.create({
        data: {
          driverId,
          vehicleId: dto.vehicleId,
          idempotencyKey: dto.idempotencyKey,
          latitude: dto.latitude,
          longitude: dto.longitude,
          radiusMeters: dto.radiusMeters,
          candidateLimit: dto.candidateLimit,
          requestedMinutes: dto.requestedMinutes,
          expiresAt,
          status: rows.length
            ? EmergencyRequestStatus.PENDING
            : EmergencyRequestStatus.NO_CANDIDATES,
        },
      });

      if (rows.length) {
        await tx.emergencyCandidate.createMany({
          data: rows.map((row, index) => ({
            requestId: created.id,
            chargerId: row.id,
            hostId: row.hostId,
            rank: index + 1,
            distanceMeters: row.distance,
            compatibleConnectors: row.types as never,
            expiresAt,
          })),
        });
      }

      return created;
    });

    await this.notifyNextCandidate(request.id);

    this.gateway.emitDriver(
      driverId,
      'emergency.created',
      { requestId: request.id },
    );

    return this.getForDriver(driverId, request.id);
  }

  async listForHost(hostId: string) {
    const now = new Date();

    const candidates = await this.prisma.emergencyCandidate.findMany({
      where: {
        hostId,
        status: EmergencyCandidateStatus.PENDING,
        offeredAt: { not: null },
        offerExpiresAt: { gt: now },
        expiresAt: { gt: now },
        notifications: {
          some: {
            channel: 'socket',
            status: 'ATTEMPTED',
          },
        },
        request: {
          is: {
            status: EmergencyRequestStatus.PENDING,
            expiresAt: { gt: now },
          },
        },
      },
      select: {
        id: true,
        requestId: true,
        chargerId: true,
        rank: true,
        distanceMeters: true,
        compatibleConnectors: true,
        expiresAt: true,
        offerExpiresAt: true,
        request: {
          select: {
            id: true,
            vehicleId: true,
            expiresAt: true,
            offeredCandidateId: true,
          },
        },
        charger: {
          select: {
            id: true,
            title: true,
          },
        },
      },
    });

    return candidates
      .filter(
        (candidate) =>
          candidate.request.offeredCandidateId === candidate.id,
      )
      .map(({ request, ...candidate }) => ({
        ...candidate,
        request: {
          id: request.id,
          vehicleId: request.vehicleId,
          expiresAt: request.expiresAt,
        },
      }));
  }

  async accept(hostId: string, candidateId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const candidateReference = await tx.emergencyCandidate.findFirst({
        where: {
          id: candidateId,
          hostId,
        },
        select: {
          requestId: true,
        },
      });

      if (!candidateReference) {
        throw new NotFoundException('Emergency candidate not found');
      }

      // Lock the request to serialize accept/reject/expiry operations.
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "EmergencyRequest"
          WHERE "id" = ${candidateReference.requestId}::uuid
          FOR UPDATE
        `,
      );

      const now = new Date();

      const candidate = await tx.emergencyCandidate.findFirst({
        where: {
          id: candidateId,
          hostId,
        },
        include: {
          request: true,
          charger: true,
        },
      });

      if (
        !candidate ||
        candidate.status !== EmergencyCandidateStatus.PENDING
      ) {
        throw new NotFoundException('Active emergency candidate not found');
      }

      if (
        !candidate.offeredAt ||
        !candidate.offerExpiresAt ||
        candidate.offerExpiresAt <= now
      ) {
        throw new ConflictException('Emergency offer has expired');
      }

      if (
        candidate.request.status !== EmergencyRequestStatus.PENDING ||
        candidate.request.expiresAt <= now ||
        candidate.request.offeredCandidateId !== candidate.id
      ) {
        throw new ConflictException('Emergency offer is no longer active');
      }

      if (
        candidate.charger.status !== ChargerStatus.ACTIVE ||
        candidate.charger.verification !== VerificationStatus.VERIFIED ||
        !candidate.charger.availabilityConfirmedAt ||
        !candidate.charger.emergencyEnabled
      ) {
        throw new ConflictException('Charger is no longer available');
      }

      const won = await tx.emergencyRequest.updateMany({
        where: {
          id: candidate.requestId,
          status: EmergencyRequestStatus.PENDING,
          offeredCandidateId: candidate.id,
          expiresAt: { gt: now },
        },
        data: {
          status: EmergencyRequestStatus.ACCEPTED,
          acceptedCandidateId: candidate.id,
          offeredCandidateId: null,
        },
      });

      if (won.count !== 1) {
        throw new ConflictException('Another host already accepted');
      }

      const reservation = await tx.reservation.create({
        data: {
          chargerId: candidate.chargerId,
          driverId: candidate.request.driverId,
          emergencyRequestId: candidate.requestId,
          status: ReservationStatus.CONFIRMED,
          startsAt: now,
          endsAt: new Date(
            now.getTime() +
              candidate.request.requestedMinutes * 60_000,
          ),
          totalAmountPaise: 0,
          isEmergency: true,
        },
      });

      await tx.emergencyCandidate.update({
        where: { id: candidate.id },
        data: {
          status: EmergencyCandidateStatus.ACCEPTED,
          respondedAt: now,
        },
      });

      await tx.emergencyCandidate.updateMany({
        where: {
          requestId: candidate.requestId,
          id: { not: candidate.id },
          status: EmergencyCandidateStatus.PENDING,
        },
        data: {
          status: EmergencyCandidateStatus.EXPIRED,
          respondedAt: now,
        },
      });

      return {
        reservation,
        driverId: candidate.request.driverId,
        requestId: candidate.requestId,
      };
    }).catch((error: unknown) => {
      if (isReservationConflictError(error)) {
        throw new ConflictException(
          'This charger already has a confirmed reservation in that time slot',
        );
      }
      throw error;
    });

    this.gateway.emitDriver(
      result.driverId,
      'emergency.accepted',
      { requestId: result.requestId },
    );

    return { reservation: result.reservation };
  }

  async reject(hostId: string, candidateId: string) {
    const requestId = await this.prisma.$transaction(async (tx) => {
      const reference = await tx.emergencyCandidate.findFirst({
        where: {
          id: candidateId,
          hostId,
        },
        select: {
          requestId: true,
        },
      });

      if (!reference) {
        throw new NotFoundException('Emergency candidate not found');
      }

      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "EmergencyRequest"
          WHERE "id" = ${reference.requestId}::uuid
          FOR UPDATE
        `,
      );

      const now = new Date();

      const candidate = await tx.emergencyCandidate.findFirst({
        where: {
          id: candidateId,
          hostId,
        },
        include: { request: true },
      });

      if (
        !candidate ||
        candidate.status !== EmergencyCandidateStatus.PENDING ||
        !candidate.offeredAt ||
        !candidate.offerExpiresAt ||
        candidate.offerExpiresAt <= now ||
        candidate.request.offeredCandidateId !== candidate.id ||
        candidate.request.status !== EmergencyRequestStatus.PENDING
      ) {
        throw new ConflictException('Emergency offer is no longer active');
      }

      await tx.emergencyCandidate.update({
        where: { id: candidate.id },
        data: {
          status: EmergencyCandidateStatus.REJECTED,
          respondedAt: now,
        },
      });

      await tx.emergencyRequest.updateMany({
        where: {
          id: candidate.requestId,
          offeredCandidateId: candidate.id,
          status: EmergencyRequestStatus.PENDING,
        },
        data: {
          offeredCandidateId: null,
        },
      });

      return candidate.requestId;
    });

    await this.notifyNextCandidate(requestId);

    return { status: EmergencyCandidateStatus.REJECTED };
  }

  async cancel(driverId: string, requestId: string) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "EmergencyRequest"
          WHERE "id" = ${requestId}::uuid
          FOR UPDATE
        `,
      );

      const now = new Date();

      const updated = await tx.emergencyRequest.updateMany({
        where: {
          id: requestId,
          driverId,
          status: EmergencyRequestStatus.PENDING,
        },
        data: {
          status: EmergencyRequestStatus.CANCELLED,
          cancelledAt: now,
          offeredCandidateId: null,
        },
      });

      if (updated.count !== 1) {
        return false;
      }

      await tx.emergencyCandidate.updateMany({
        where: {
          requestId,
          status: EmergencyCandidateStatus.PENDING,
        },
        data: {
          status: EmergencyCandidateStatus.EXPIRED,
          respondedAt: now,
        },
      });

      return true;
    });

    if (!cancelled) {
      throw new ConflictException('Emergency request cannot be cancelled');
    }

    return { status: EmergencyRequestStatus.CANCELLED };
  }

  async expireRequest(requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "EmergencyRequest"
          WHERE "id" = ${requestId}::uuid
          FOR UPDATE
        `,
      );

      const now = new Date();

      const result = await tx.emergencyRequest.updateMany({
        where: {
          id: requestId,
          status: EmergencyRequestStatus.PENDING,
          expiresAt: { lte: now },
        },
        data: {
          status: EmergencyRequestStatus.EXPIRED,
          offeredCandidateId: null,
        },
      });

      if (result.count) {
        await tx.emergencyCandidate.updateMany({
          where: {
            requestId,
            status: EmergencyCandidateStatus.PENDING,
          },
          data: {
            status: EmergencyCandidateStatus.EXPIRED,
            respondedAt: now,
          },
        });
      }

      return result.count > 0;
    });
  }

  async expireCandidate(candidateId: string) {
    const requestId = await this.prisma.$transaction(async (tx) => {
      const reference = await tx.emergencyCandidate.findUnique({
        where: { id: candidateId },
        select: { requestId: true },
      });

      if (!reference) return null;

      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "EmergencyRequest"
          WHERE "id" = ${reference.requestId}::uuid
          FOR UPDATE
        `,
      );

      const now = new Date();

      const request = await tx.emergencyRequest.findUnique({
        where: { id: reference.requestId },
      });

      if (
        !request ||
        request.status !== EmergencyRequestStatus.PENDING
      ) {
        return null;
      }

      if (request.expiresAt <= now) {
        await tx.emergencyRequest.update({
          where: { id: request.id },
          data: {
            status: EmergencyRequestStatus.EXPIRED,
            offeredCandidateId: null,
          },
        });

        await tx.emergencyCandidate.updateMany({
          where: {
            requestId: request.id,
            status: EmergencyCandidateStatus.PENDING,
          },
          data: {
            status: EmergencyCandidateStatus.EXPIRED,
            respondedAt: now,
          },
        });

        return null;
      }

      const candidate = await tx.emergencyCandidate.findFirst({
        where: {
          id: candidateId,
          status: EmergencyCandidateStatus.PENDING,
          offerExpiresAt: { lte: now },
        },
      });

      if (
        !candidate ||
        request.offeredCandidateId !== candidate.id
      ) {
        return null;
      }

      await tx.emergencyCandidate.update({
        where: { id: candidate.id },
        data: {
          status: EmergencyCandidateStatus.EXPIRED,
          respondedAt: now,
        },
      });

      await tx.emergencyRequest.updateMany({
        where: {
          id: request.id,
          offeredCandidateId: candidate.id,
          status: EmergencyRequestStatus.PENDING,
        },
        data: {
          offeredCandidateId: null,
        },
      });

      return request.id;
    });

    if (!requestId) return false;

    await this.notifyNextCandidate(requestId);

    return true;
  }

  async getForDriver(driverId: string, requestId: string) {
    const request = await this.prisma.emergencyRequest.findFirst({
      where: {
        id: requestId,
        driverId,
      },
      include: {
        candidates: {
          include: { charger: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Emergency request not found');
    }

    const accepted = request.candidates.find(
      (candidate) => candidate.id === request.acceptedCandidateId,
    );

    return {
      id: request.id,
      status: request.status,
      expiresAt: request.expiresAt,
      charger: accepted
        ? {
            title: accepted.charger.title,
            addressLine1: accepted.charger.addressLine1,
            addressLine2: accepted.charger.addressLine2,
            locality: accepted.charger.locality,
            city: accepted.charger.city,
            state: accepted.charger.state,
            postalCode: accepted.charger.postalCode,
            vehicleAccessInfo: accepted.charger.vehicleAccessInfo,
          }
        : undefined,
    };
  }

  private async notifyNextCandidate(requestId: string): Promise<void> {
    while (true) {
      const candidate = await this.prisma.$transaction(async (tx) => {
        // Only one transaction can advance a request at a time.
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT "id"
            FROM "EmergencyRequest"
            WHERE "id" = ${requestId}::uuid
            FOR UPDATE
          `,
        );

        const now = new Date();

        const request = await tx.emergencyRequest.findUnique({
          where: { id: requestId },
        });

        if (
          !request ||
          request.status !== EmergencyRequestStatus.PENDING
        ) {
          return null;
        }

        if (request.expiresAt <= now) {
          await tx.emergencyRequest.update({
            where: { id: requestId },
            data: {
              status: EmergencyRequestStatus.EXPIRED,
              offeredCandidateId: null,
            },
          });

          await tx.emergencyCandidate.updateMany({
            where: {
              requestId,
              status: EmergencyCandidateStatus.PENDING,
            },
            data: {
              status: EmergencyCandidateStatus.EXPIRED,
              respondedAt: now,
            },
          });

          return null;
        }

        // Preserve a still-active offer. Never offer to two hosts at once.
        if (request.offeredCandidateId) {
          const currentOffer = await tx.emergencyCandidate.findUnique({
            where: { id: request.offeredCandidateId },
          });

          if (
            currentOffer &&
            currentOffer.status === EmergencyCandidateStatus.PENDING &&
            currentOffer.offerExpiresAt &&
            currentOffer.offerExpiresAt > now &&
            currentOffer.expiresAt > now
          ) {
            return null;
          }

          if (
            currentOffer &&
            currentOffer.status === EmergencyCandidateStatus.PENDING
          ) {
            await tx.emergencyCandidate.update({
              where: { id: currentOffer.id },
              data: {
                status: EmergencyCandidateStatus.EXPIRED,
                respondedAt: now,
              },
            });
          }

          await tx.emergencyRequest.update({
            where: { id: requestId },
            data: { offeredCandidateId: null },
          });
        }

        const next = await tx.emergencyCandidate.findFirst({
          where: {
            requestId,
            status: EmergencyCandidateStatus.PENDING,
            offeredAt: null,
            expiresAt: { gt: now },
          },
          orderBy: { rank: 'asc' },
        });

        if (!next) {
          await tx.emergencyRequest.updateMany({
            where: {
              id: requestId,
              status: EmergencyRequestStatus.PENDING,
              offeredCandidateId: null,
            },
            data: {
              status: EmergencyRequestStatus.NO_CANDIDATES,
            },
          });

          return null;
        }

        const offerExpiresAt = new Date(
          Math.min(
            now.getTime() + OFFER_DURATION_MS,
            request.expiresAt.getTime(),
            next.expiresAt.getTime(),
          ),
        );

        await tx.emergencyCandidate.update({
          where: { id: next.id },
          data: {
            offeredAt: now,
            offerExpiresAt,
          },
        });

        await tx.emergencyRequest.update({
          where: { id: requestId },
          data: {
            offeredCandidateId: next.id,
          },
        });

        // Persist the expiry instruction in the same transaction as the
        // offer. If the API crashes after this transaction commits, the
        // outbox dispatcher can still schedule the BullMQ job.
        const outboxEvent = await tx.emergencyOutboxEvent.create({
          data: {
            candidateId: next.id,
            eventType: EMERGENCY_OFFER_EXPIRY_EVENT,
          },
          select: {
            id: true,
          },
        });

        return {
          id: next.id,
          hostId: next.hostId,
          offerExpiresAt,
          outboxEventId: outboxEvent.id,
        };
      });

      if (!candidate) return;

      // Schedule expiry before attempting notification. If notification
      // fails, the candidate is expired below and this job becomes a no-op.
      const delay = Math.max(
        0,
        candidate.offerExpiresAt.getTime() - Date.now(),
      );

      try {
        await this.offerExpiryQueue.add(
          EMERGENCY_OFFER_EXPIRY_JOB,
          {
            candidateId: candidate.id,
          },
          {
            jobId: `expire-${candidate.id}`,
            delay,
            attempts: 5,
            backoff: {
              type: 'exponential',
              delay: 1000,
            },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );

        // The fast path successfully scheduled the job. Mark the durable
        // event processed. If this update fails or the process crashes
        // before it completes, the dispatcher can safely retry using the
        // same deterministic BullMQ job ID.
        await this.prisma.emergencyOutboxEvent.updateMany({
          where: {
            id: candidate.outboxEventId,
            status: {
              in: [
                EmergencyOutboxEventStatus.PENDING,
                EmergencyOutboxEventStatus.PROCESSING,
              ],
            },
          },
          data: {
            status: EmergencyOutboxEventStatus.PROCESSED,
            processedAt: new Date(),
            lockedAt: null,
            lastError: null,
          },
        });
      } catch {
        // Do not block host notification. The pending outbox event will be
        // picked up by EmergencyOutboxDispatcherService.
      }

      const notified = await this.notifications.notifyHost(
        candidate.id,
        candidate.hostId,
        requestId,
      );

      if (notified) return;

      // If the host is offline or emission fails, move to the next host.
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT "id"
            FROM "EmergencyRequest"
            WHERE "id" = ${requestId}::uuid
            FOR UPDATE
          `,
        );

        const now = new Date();

        await tx.emergencyCandidate.updateMany({
          where: {
            id: candidate.id,
            status: EmergencyCandidateStatus.PENDING,
          },
          data: {
            status: EmergencyCandidateStatus.EXPIRED,
            respondedAt: now,
          },
        });

        await tx.emergencyRequest.updateMany({
          where: {
            id: requestId,
            status: EmergencyRequestStatus.PENDING,
            offeredCandidateId: candidate.id,
          },
          data: {
            offeredCandidateId: null,
          },
        });
      });
    }
  }
}
