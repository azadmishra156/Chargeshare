-- One driver cannot hold two overlapping active reservations, even at
-- different chargers. Mirrors "Reservation_no_active_overlap" (per charger):
-- half-open ranges, so back-to-back bookings are allowed, and only CONFIRMED
-- and IN_PROGRESS reservations block.
--
-- This changes no rows. If overlapping active reservations already exist, the
-- statement fails and nothing is applied; see "Conflict prevention" in the
-- README for a read-only query that lists them beforehand.
ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_driver_no_active_overlap"
  EXCLUDE USING gist (
    "driverId" WITH =,
    tsrange("startsAt", "endsAt", '[)') WITH &&
  )
  WHERE ("status" IN ('CONFIRMED', 'IN_PROGRESS'));
