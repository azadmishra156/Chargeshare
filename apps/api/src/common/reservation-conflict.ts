import { Prisma } from '@prisma/client';

/** Reservation states that occupy a charger's time slot. */
export const BLOCKING_RESERVATION_STATUSES = ['CONFIRMED', 'IN_PROGRESS'] as const;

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

  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Reservation_no_active_overlap') ||
    message.includes('23P01') ||
    message.includes('40P01')
  );
}
