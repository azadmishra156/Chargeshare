import { Prisma } from '@prisma/client';

/** Reservation states that occupy a charger's and a driver's time slot. */
export const BLOCKING_RESERVATION_STATUSES = ['CONFIRMED', 'IN_PROGRESS'] as const;

export const CHARGER_CONFLICT_MESSAGE =
  'This charger already has a confirmed reservation in that time slot';
export const DRIVER_CONFLICT_MESSAGE =
  'This driver already has a confirmed reservation in that time slot';
const CONCURRENT_CONFLICT_MESSAGE =
  'Another reservation was confirmed for that time slot at the same moment';

const CHARGER_CONSTRAINT = 'Reservation_no_active_overlap';
const DRIVER_CONSTRAINT = 'Reservation_driver_no_active_overlap';

export interface TimeWindow {
  startsAt: Date;
  endsAt: Date;
}

/**
 * SQL condition: charger `c` has no active reservation in the given window.
 *
 * Reservation times are stored as UTC in columns without a time zone, while
 * Prisma binds dates with one. Without the explicit conversion PostgreSQL
 * would compare them in the session's time zone.
 */
export function chargerFreeSql(startsAt: Date, endsAt: Date): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1
    FROM "Reservation" r
    WHERE r."chargerId" = c.id
      AND r."status" IN ('CONFIRMED', 'IN_PROGRESS')
      AND r."startsAt" < (${endsAt}::timestamptz AT TIME ZONE 'UTC')
      AND r."endsAt" > (${startsAt}::timestamptz AT TIME ZONE 'UTC')
  )`;
}

/**
 * Looks for an active reservation of the charger or the driver that overlaps
 * the half-open window, and returns the message to report, or null.
 *
 * This only produces a better error: the exclusion constraints decide.
 */
export async function findReservationConflict(
  client: Pick<Prisma.TransactionClient, 'reservation'>,
  parties: { chargerId?: string; driverId: string },
  window: TimeWindow,
): Promise<string | null> {
  const { chargerId, driverId } = parties;
  const conflict = await client.reservation.findFirst({
    where: {
      OR: [{ driverId }, ...(chargerId ? [{ chargerId }] : [])],
      status: { in: [...BLOCKING_RESERVATION_STATUSES] },
      startsAt: { lt: window.endsAt },
      endsAt: { gt: window.startsAt },
    },
    select: { chargerId: true },
  });
  if (!conflict) return null;
  return conflict.chargerId === chargerId
    ? CHARGER_CONFLICT_MESSAGE
    : DRIVER_CONFLICT_MESSAGE;
}

/**
 * Serializes confirmations per driver until the transaction ends, so that a
 * concurrent one is seen by the precheck instead of surfacing as a deadlock.
 * When a charger row is locked as well, lock it first.
 */
export async function lockDriverForReservation(
  tx: Prisma.TransactionClient,
  driverId: string,
): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT "id" FROM "User" WHERE "id" = ${driverId}::uuid FOR NO KEY UPDATE
  `);
}

/**
 * True when PostgreSQL refused a reservation because another active one holds
 * the slot. Two simultaneous writers can also be resolved by the deadlock
 * detector while each waits on the other's exclusion-constraint entry; the
 * losing transaction is rolled back, so it is the same conflict to the caller.
 */
export function isReservationConflictError(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2034'
  ) {
    return true;
  }

  const message = errorText(error);
  return (
    message.includes(CHARGER_CONSTRAINT) ||
    message.includes(DRIVER_CONSTRAINT) ||
    message.includes('23P01') ||
    message.includes('40P01')
  );
}

/** Explains an error for which `isReservationConflictError` is true. */
export function reservationConflictMessage(error: unknown): string {
  const message = errorText(error);
  if (message.includes(DRIVER_CONSTRAINT)) return DRIVER_CONFLICT_MESSAGE;
  if (message.includes(CHARGER_CONSTRAINT)) return CHARGER_CONFLICT_MESSAGE;
  return CONCURRENT_CONFLICT_MESSAGE;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
