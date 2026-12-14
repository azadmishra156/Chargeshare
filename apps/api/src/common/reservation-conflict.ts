import { Prisma } from '@prisma/client';

/** Reservation states that occupy a charger's time slot. */
export const BLOCKING_RESERVATION_STATUSES = ['CONFIRMED', 'IN_PROGRESS'] as const;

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
