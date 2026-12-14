import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  type Charger,
  type ChargerConnector,
  ChargerStatus,
  ConnectorType,
  NotificationType,
  Prisma,
  ReservationStatus,
  type Vehicle,
  VerificationStatus,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';

import {
  CHARGER_CONFLICT_MESSAGE,
  findReservationConflict,
  isReservationConflictError,
  lockDriverForReservation,
  reservationConflictMessage,
} from '../common/reservation-conflict.js';
import {
  bookingPartiesSelect,
  NotificationsService,
} from '../notifications/notifications.service.js';
import { type PageQueryDto, pageWindow } from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SCHEDULED_BOOKING_EXPIRY_JOB,
  SCHEDULED_BOOKING_QUEUE,
} from './booking-queue.constants.js';
import {
  type AvailabilityQueryDto,
  type BookingListQueryDto,
  BookingScope,
  type CreateScheduledBookingDto,
  MAX_BOOKING_MINUTES,
  MIN_BOOKING_MINUTES,
} from './dto/booking.dto.js';

const SWEEP_INTERVAL_MS = 60_000;

const CANCELLABLE_STATUSES: ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
];

const UPCOMING_STATUSES: ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
  ReservationStatus.IN_PROGRESS,
];

const ADDRESS_VISIBLE_STATUSES: ReservationStatus[] = [
  ReservationStatus.CONFIRMED,
  ReservationStatus.IN_PROGRESS,
];

const vehicleSelect = {
  select: { id: true, brand: true, model: true, variant: true },
} as const;

const driverViewInclude = {
  charger: {
    select: {
      id: true,
      title: true,
      locality: true,
      city: true,
      state: true,
      pricePerKwhPaise: true,
      parkingFeePaise: true,
      addressLine1: true,
      addressLine2: true,
      postalCode: true,
      vehicleAccessInfo: true,
    },
  },
  vehicle: vehicleSelect,
} satisfies Prisma.ReservationInclude;

const hostViewInclude = {
  charger: { select: { id: true, title: true, locality: true, city: true } },
  vehicle: vehicleSelect,
  driver: { select: { displayName: true } },
} satisfies Prisma.ReservationInclude;

type DriverView = Prisma.ReservationGetPayload<{
  include: typeof driverViewInclude;
}>;
type HostView = Prisma.ReservationGetPayload<{
  include: typeof hostViewInclude;
}>;
type ChargerWithConnectors = Charger & { connectors: ChargerConnector[] };

@Injectable()
export class BookingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookingsService.name);
  private sweep: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @InjectQueue(SCHEDULED_BOOKING_QUEUE)
    private readonly expiryQueue: Queue,
    @Inject(NotificationsService)
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    // Fail at startup, not on the first booking, when limits are misconfigured.
    this.pendingTtlMinutes();
    this.maxDurationMinutes();

    if (process.env.SCHEDULED_BOOKING_SWEEPER_ENABLED === 'false') return;

    void this.runSweep();
    this.sweep = setInterval(() => void this.runSweep(), SWEEP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = undefined;
  }

  async create(driverId: string, dto: CreateScheduledBookingDto) {
    const window = this.bookingWindow(dto.startsAt, dto.durationMinutes);
    const { charger, vehicle } = await this.loadChargerAndVehicle(
      dto.chargerId,
      dto.vehicleId,
      driverId,
    );

    const powerKw = this.compatiblePowerKw(charger, vehicle, dto.connector);
    if (!powerKw) {
      throw new BadRequestException(
        'Vehicle is not compatible with this charger connector',
      );
    }

    const conflict = await findReservationConflict(
      this.prisma,
      { chargerId: charger.id, driverId },
      window,
    );
    if (conflict) throw new ConflictException(conflict);

    const estimatedKwh = powerKw
      .mul(dto.durationMinutes)
      .div(60)
      .toDecimalPlaces(2);
    const totalAmountPaise =
      estimatedKwh.mul(charger.pricePerKwhPaise).ceil().toNumber() +
      charger.parkingFeePaise;
    const requestExpiresAt = new Date(
      Math.min(
        Date.now() + this.pendingTtlMinutes() * 60_000,
        window.startsAt.getTime(),
      ),
    );

    const reservation = await this.prisma.$transaction(async (tx) => {
      const created = await tx.reservation.create({
        data: {
          chargerId: charger.id,
          driverId,
          vehicleId: vehicle.id,
          selectedConnector: dto.connector,
          status: ReservationStatus.PENDING,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          requestExpiresAt,
          estimatedKwh,
          totalAmountPaise,
        },
        include: driverViewInclude,
      });
      await this.notifications.recordBookingEvent(
        tx,
        NotificationType.BOOKING_REQUESTED,
        [{ id: created.id, driverId, charger: { hostId: charger.hostId } }],
      );
      return created;
    });

    await this.scheduleExpiry(reservation.id, requestExpiresAt);
    return this.toDriverResponse(reservation);
  }

  async listForDriver(driverId: string, query: BookingListQueryDto = {}) {
    await this.settleDueBookings();
    const { skip, take, toPage } = pageWindow(query);
    const where = { driverId, isEmergency: false, ...this.listFilter(query) };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.reservation.count({ where }),
      this.prisma.reservation.findMany({
        where,
        include: driverViewInclude,
        orderBy: this.listOrder(query),
        skip,
        take,
      }),
    ]);
    return toPage(total, rows.map((row) => this.toDriverResponse(row)));
  }

  async getForDriver(driverId: string, id: string) {
    await this.settleDueBookings(id);
    const reservation = await this.prisma.reservation.findFirst({
      where: { id, driverId, isEmergency: false },
      include: driverViewInclude,
    });
    if (!reservation) throw new NotFoundException('Booking not found');
    return this.toDriverResponse(reservation);
  }

  cancelByDriver(driverId: string, id: string) {
    return this.cancel(id, { driverId }, 'driver');
  }

  listRequestsForHost(hostId: string, query: PageQueryDto = {}) {
    return this.listForHost(hostId, {
      ...query,
      status: ReservationStatus.PENDING,
    });
  }

  async listForHost(hostId: string, query: BookingListQueryDto = {}) {
    await this.settleDueBookings();
    const { skip, take, toPage } = pageWindow(query);
    const where = {
      isEmergency: false,
      charger: { hostId },
      ...this.listFilter(query),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.reservation.count({ where }),
      this.prisma.reservation.findMany({
        where,
        include: hostViewInclude,
        orderBy: this.listOrder(query),
        skip,
        take,
      }),
    ]);
    return toPage(total, rows.map((row) => this.toHostResponse(row)));
  }

  async getForHost(hostId: string, id: string) {
    await this.settleDueBookings(id);
    const reservation = await this.prisma.reservation.findFirst({
      where: { id, isEmergency: false, charger: { hostId } },
      include: hostViewInclude,
    });
    if (!reservation) throw new NotFoundException('Booking not found');
    return this.toHostResponse(reservation);
  }

  async accept(hostId: string, id: string) {
    // Committed on its own: an expiry written inside the transaction below
    // would be rolled back by the exception that reports it.
    await this.expirePending(id);

    try {
      const reservation = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "Reservation" WHERE "id" = ${id}::uuid FOR UPDATE
        `);

        const current = await tx.reservation.findFirst({
          where: { id, isEmergency: false, charger: { hostId } },
          include: { vehicle: true },
        });
        if (!current) throw new NotFoundException('Booking not found');
        if (current.status === ReservationStatus.EXPIRED) {
          throw new ConflictException('Booking request has expired');
        }
        if (current.status !== ReservationStatus.PENDING) {
          throw new ConflictException('Only pending bookings can be accepted');
        }
        if (
          !current.requestExpiresAt ||
          current.requestExpiresAt <= new Date()
        ) {
          throw new ConflictException('Booking request has expired');
        }

        // Serialize acceptances per charger and driver, and keep the charger
        // from being paused underneath us. The exclusion constraints remain
        // the final authority.
        await tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "Charger"
          WHERE "id" = ${current.chargerId}::uuid
          FOR NO KEY UPDATE
        `);
        await lockDriverForReservation(tx, current.driverId);

        const charger = await tx.charger.findUniqueOrThrow({
          where: { id: current.chargerId },
          include: { connectors: true },
        });
        if (!this.isEligibleCharger(charger)) {
          throw new ConflictException('Charger is no longer available');
        }
        if (
          !current.vehicle ||
          !current.selectedConnector ||
          !this.compatiblePowerKw(
            charger,
            current.vehicle,
            current.selectedConnector,
          )
        ) {
          throw new ConflictException(
            'Vehicle is no longer compatible with this charger',
          );
        }

        const conflict = await findReservationConflict(tx, current, current);
        if (conflict) throw new ConflictException(conflict);

        const accepted = await tx.reservation.update({
          where: { id },
          data: {
            status: ReservationStatus.CONFIRMED,
            respondedAt: new Date(),
          },
          include: hostViewInclude,
        });
        await this.notifications.recordBookingEvent(
          tx,
          NotificationType.BOOKING_ACCEPTED,
          [{ id, driverId: current.driverId, charger: { hostId } }],
        );
        return accepted;
      });
      return this.toHostResponse(reservation);
    } catch (error) {
      if (isReservationConflictError(error)) {
        throw new ConflictException(reservationConflictMessage(error));
      }
      throw error;
    }
  }

  async reject(hostId: string, id: string) {
    await this.expirePending(id);
    const rejected = await this.transition(
      { id, status: ReservationStatus.PENDING, charger: { hostId } },
      { status: ReservationStatus.REJECTED, respondedAt: new Date() },
      NotificationType.BOOKING_REJECTED,
    );
    const reservation = await this.getForHost(hostId, id);
    if (rejected !== 1) {
      throw new ConflictException('Only pending bookings can be rejected');
    }
    return reservation;
  }

  cancelByHost(hostId: string, id: string) {
    return this.cancel(id, { charger: { hostId } }, 'host');
  }

  async availability(
    driverId: string,
    chargerId: string,
    dto: AvailabilityQueryDto,
  ) {
    const window = this.bookingWindow(dto.startsAt, dto.durationMinutes);
    const { charger, vehicle } = await this.loadChargerAndVehicle(
      chargerId,
      dto.vehicleId,
      driverId,
    );

    if (!this.compatiblePowerKw(charger, vehicle, dto.connector)) {
      return { available: false, reason: 'INCOMPATIBLE_CONNECTOR', ...window };
    }
    const conflict = await findReservationConflict(
      this.prisma,
      { chargerId: charger.id, driverId },
      window,
    );
    if (conflict) {
      const reason =
        conflict === CHARGER_CONFLICT_MESSAGE ? 'SLOT_TAKEN' : 'DRIVER_BUSY';
      return { available: false, reason, ...window };
    }
    return { available: true, ...window };
  }

  /** Idempotent: only a pending request past its deadline is changed. */
  async expirePending(id: string): Promise<boolean> {
    return (await this.expireDuePending(id)) === 1;
  }

  /**
   * Applies every time-based transition that is due: unanswered requests
   * expire, and confirmed scheduled bookings complete once their slot ends.
   * Safe to run repeatedly and from several API instances at once.
   */
  async settleDueBookings(
    id?: string,
  ): Promise<{ expired: number; completed: number }> {
    const expired = await this.expireDuePending(id);
    const completed = await this.transition(
      {
        ...(id ? { id } : {}),
        status: ReservationStatus.CONFIRMED,
        endsAt: { lte: new Date() },
      },
      { status: ReservationStatus.COMPLETED },
      NotificationType.BOOKING_COMPLETED,
    );
    return { expired, completed };
  }

  private expireDuePending(id?: string): Promise<number> {
    const now = new Date();
    return this.transition(
      {
        ...(id ? { id } : {}),
        status: ReservationStatus.PENDING,
        requestExpiresAt: { lte: now },
      },
      { status: ReservationStatus.EXPIRED, respondedAt: now },
      NotificationType.BOOKING_EXPIRED,
    );
  }

  /**
   * Changes the scheduled bookings that match, and records the notifications
   * for exactly those, in one transaction. Returns how many changed.
   *
   * The state check and the write are one statement, so concurrent or repeated
   * calls never overwrite each other or announce the same change twice.
   */
  private transition(
    where: Prisma.ReservationWhereInput,
    data: Prisma.ReservationUpdateManyMutationInput,
    event: NotificationType,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.reservation.updateManyAndReturn({
        where: { ...where, isEmergency: false },
        data,
        select: bookingPartiesSelect,
      });
      await this.notifications.recordBookingEvent(tx, event, changed);
      return changed.length;
    });
  }

  private async runSweep(): Promise<void> {
    try {
      await this.settleDueBookings();
    } catch (error) {
      // A transient database outage must not become an unhandled rejection;
      // the next sweep retries the same idempotent updates.
      this.logger.error(
        'Scheduled booking sweep failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async scheduleExpiry(id: string, expiresAt: Date): Promise<void> {
    try {
      await this.expiryQueue.add(
        SCHEDULED_BOOKING_EXPIRY_JOB,
        { reservationId: id },
        {
          jobId: `booking-expire-${id}`,
          delay: Math.max(0, expiresAt.getTime() - Date.now()),
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );
    } catch {
      // The periodic, idempotent database sweep is the durable fallback.
      this.logger.warn(
        `Could not queue expiry for booking ${id}; the sweep will expire it`,
      );
    }
  }

  private async cancel(
    id: string,
    owner: Prisma.ReservationWhereInput,
    actor: 'driver' | 'host',
  ) {
    await this.settleDueBookings(id);
    const now = new Date();

    const cancelled = await this.transition(
      {
        ...owner,
        id,
        status: { in: CANCELLABLE_STATUSES },
        startsAt: { gt: now },
      },
      { status: ReservationStatus.CANCELLED, cancelledAt: now },
      actor === 'driver'
        ? NotificationType.BOOKING_CANCELLED_BY_DRIVER
        : NotificationType.BOOKING_CANCELLED_BY_HOST,
    );

    if (cancelled !== 1) {
      const exists = await this.prisma.reservation.findFirst({
        where: { ...owner, id, isEmergency: false },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException('Booking not found');
      throw new ConflictException(
        `This booking can no longer be cancelled by the ${actor}`,
      );
    }
    return { id, status: ReservationStatus.CANCELLED };
  }

  private bookingWindow(startsAtValue: string, durationMinutes: number) {
    const startsAt = new Date(startsAtValue);
    if (!Number.isFinite(startsAt.getTime()) || startsAt <= new Date()) {
      throw new BadRequestException('Booking start time must be in the future');
    }
    if (durationMinutes > this.maxDurationMinutes()) {
      throw new BadRequestException(
        'Booking duration exceeds the configured maximum',
      );
    }
    return {
      startsAt,
      endsAt: new Date(startsAt.getTime() + durationMinutes * 60_000),
    };
  }

  private async loadChargerAndVehicle(
    chargerId: string,
    vehicleId: string,
    driverId: string,
  ) {
    const [charger, vehicle] = await Promise.all([
      this.prisma.charger.findUnique({
        where: { id: chargerId },
        include: { connectors: true },
      }),
      this.prisma.vehicle.findFirst({
        where: { id: vehicleId, ownerId: driverId },
      }),
    ]);
    if (!charger) throw new NotFoundException('Charger not found');
    if (!this.isEligibleCharger(charger)) {
      throw new BadRequestException(
        'Charger is not eligible for scheduled bookings',
      );
    }
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    return { charger, vehicle };
  }

  private isEligibleCharger(charger: Charger): boolean {
    return (
      charger.status === ChargerStatus.ACTIVE &&
      charger.verification === VerificationStatus.VERIFIED &&
      charger.availabilityConfirmedAt !== null
    );
  }

  /** The usable charging power, or null when vehicle and charger don't match. */
  private compatiblePowerKw(
    charger: ChargerWithConnectors,
    vehicle: Vehicle,
    type: ConnectorType,
  ): Prisma.Decimal | null {
    const powers = charger.connectors
      .filter((connector) => connector.type === type)
      .map((connector) => connector.maxPowerKw);
    if (!powers.length || !vehicle.connectorTypes.includes(type)) return null;

    const isAc =
      type === ConnectorType.TYPE_2_AC || type === ConnectorType.GB_T_AC;
    const vehicleLimit = isAc
      ? vehicle.acChargingLimitKw
      : vehicle.dcChargingSupported
        ? vehicle.dcChargingLimitKw
        : null;
    if (!vehicleLimit) return null;

    return Prisma.Decimal.min(vehicleLimit, Prisma.Decimal.max(...powers));
  }

  private listFilter(query: BookingListQueryDto): Prisma.ReservationWhereInput {
    const filters: Prisma.ReservationWhereInput[] = [];
    if (query.status) filters.push({ status: query.status });
    if (query.scope === BookingScope.UPCOMING) {
      filters.push({ status: { in: UPCOMING_STATUSES } });
    } else if (query.scope === BookingScope.HISTORY) {
      filters.push({ status: { notIn: UPCOMING_STATUSES } });
    }
    return { AND: filters };
  }

  /** The id breaks ties, so pages never repeat or skip a booking. */
  private listOrder(
    query: BookingListQueryDto,
  ): Prisma.ReservationOrderByWithRelationInput[] {
    const direction =
      query.scope === BookingScope.UPCOMING ||
      query.status === ReservationStatus.PENDING
        ? 'asc'
        : 'desc';
    return [{ startsAt: direction }, { id: direction }];
  }

  private pendingTtlMinutes(): number {
    return this.positiveInt(
      'SCHEDULED_BOOKING_PENDING_TTL_MINUTES',
      30,
      1,
      24 * 60,
    );
  }

  private maxDurationMinutes(): number {
    return this.positiveInt(
      'SCHEDULED_BOOKING_MAX_DURATION_MINUTES',
      480,
      MIN_BOOKING_MINUTES,
      MAX_BOOKING_MINUTES,
    );
  }

  private positiveInt(
    name: string,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const value = Number(this.config.get<string>(name, String(fallback)));
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
  }

  private baseResponse(reservation: DriverView | HostView) {
    return {
      id: reservation.id,
      status: reservation.status,
      startsAt: reservation.startsAt,
      endsAt: reservation.endsAt,
      requestExpiresAt: reservation.requestExpiresAt,
      respondedAt: reservation.respondedAt,
      cancelledAt: reservation.cancelledAt,
      selectedConnector: reservation.selectedConnector,
      estimatedKwh: reservation.estimatedKwh,
      totalAmountPaise: reservation.totalAmountPaise,
      createdAt: reservation.createdAt,
      vehicle: reservation.vehicle,
    };
  }

  /** As with emergency offers, the exact address is shared only once accepted. */
  private toDriverResponse(reservation: DriverView) {
    const {
      addressLine1,
      addressLine2,
      postalCode,
      vehicleAccessInfo,
      ...publicCharger
    } = reservation.charger;
    return {
      ...this.baseResponse(reservation),
      charger: ADDRESS_VISIBLE_STATUSES.includes(reservation.status)
        ? {
            ...publicCharger,
            addressLine1,
            addressLine2,
            postalCode,
            vehicleAccessInfo,
          }
        : publicCharger,
    };
  }

  private toHostResponse(reservation: HostView) {
    return {
      ...this.baseResponse(reservation),
      charger: reservation.charger,
      driver: { displayName: reservation.driver.displayName },
    };
  }
}
