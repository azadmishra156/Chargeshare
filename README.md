# ChargeShare

India-focused peer-to-peer EV car charging marketplace. The monorepo contains the customer-facing mobile and web applications, the NestJS API, and shared packages.

## Workspace layout

- `apps/api` — NestJS API and Prisma database layer
- `apps/mobile` — planned Expo / React Native client
- `apps/web` — planned Next.js client
- `packages` — planned shared UI, types, and configuration packages
- `infra` — local service configuration

## Local services

The API expects PostgreSQL with the PostGIS extension and Redis. `docker compose up -d` provides both services locally; PostgreSQL is published on port `5433` to avoid collisions with any native PostgreSQL service using the default port.

Copy `apps/api/.env.example` to `apps/api/.env` and set the secrets before starting the API.

## Scheduled bookings

### Workflow

1. A driver picks a charger, one of their own vehicles, a connector, a future start time and a duration. The request is stored as `PENDING` with an estimated energy and price. Several drivers can request the same slot.
2. The charger's host accepts or rejects it. Accepting reserves the slot; other overlapping requests can then no longer be accepted.
3. Once confirmed, the driver sees the exact address and access instructions. Hosts see only the driver's display name and vehicle, never contact details.
4. Driver and host can each cancel a pending or confirmed booking until its start time.

Charger requirements are the same as for discovery: active, verified and availability confirmed.

### States

| From | To | Trigger |
| --- | --- | --- |
| `PENDING` | `CONFIRMED` | Host accepts |
| `PENDING` | `REJECTED` | Host rejects |
| `PENDING` | `EXPIRED` | No answer before `requestExpiresAt` (the configured period, or the start time if sooner) |
| `PENDING`, `CONFIRMED` | `CANCELLED` | Driver or host cancels before the start time |
| `CONFIRMED` | `COMPLETED` | The booked slot ends |

`REJECTED`, `EXPIRED`, `CANCELLED` and `COMPLETED` are final. Any other transition returns `409`. `COMPLETED` means the slot has passed; it does not prove that the driver charged. `PENDING_PAYMENT`, `IN_PROGRESS` and `DISPUTED` are reserved for payment and charging-session features.

### API

All routes need a bearer token with the listed role. `startsAt` must be an ISO 8601 date-time with an offset, such as `2026-12-20T10:00:00+05:30`.

| Role | Method and path | Purpose |
| --- | --- | --- |
| Driver | `POST /v1/bookings` | Request a slot: `chargerId`, `vehicleId`, `connector`, `startsAt`, `durationMinutes` |
| Driver | `GET /v1/bookings` | Own bookings; optional `status` and `scope` (`UPCOMING` or `HISTORY`) |
| Driver | `GET /v1/bookings/:id` | Booking details |
| Driver | `POST /v1/bookings/:id/cancel` | Cancel |
| Driver | `GET /v1/bookings/chargers/:chargerId/availability` | Check a slot: `vehicleId`, `connector`, `startsAt`, `durationMinutes` |
| Host | `GET /v1/bookings/host/requests` | Pending requests for own chargers |
| Host | `GET /v1/bookings/host/reservations` | All reservations for own chargers; optional `status` and `scope` |
| Host | `GET /v1/bookings/host/reservations/:id` | Reservation details |
| Host | `POST /v1/bookings/host/reservations/:id/accept` | Accept |
| Host | `POST /v1/bookings/host/reservations/:id/reject` | Reject |
| Host | `POST /v1/bookings/host/reservations/:id/cancel` | Cancel |

`GET /v1/discovery/chargers/nearby` also accepts `startsAt` and `durationMinutes` together, and then leaves out chargers with a conflicting reservation. Without them it behaves as before.

A booking that belongs to someone else returns `404`.

### Conflict prevention

The PostgreSQL exclusion constraint `Reservation_no_active_overlap` is the final authority: one charger cannot have two overlapping `CONFIRMED` or `IN_PROGRESS` reservations, whether scheduled or emergency. Ranges are half-open, so back-to-back bookings are allowed. Acceptance runs in a transaction that locks the booking and its charger, and a lost race returns `409`. Pending and final states other than these two never block a slot.

Emergency requests skip chargers whose slot is already reserved, and accepting an emergency offer that conflicts with a confirmed booking returns `409`.

### Background processing

Each request schedules a BullMQ job (queue `scheduled-booking-expiry`) with a deterministic id and retries. Every API instance also runs a database sweep once a minute that expires overdue requests and completes finished bookings, so nothing is lost if Redis is unavailable. Both are conditional updates and safe to repeat.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SCHEDULED_BOOKING_PENDING_TTL_MINUTES` | `30` | How long a host has to answer (1 to 1440) |
| `SCHEDULED_BOOKING_MAX_DURATION_MINUTES` | `480` | Longest booking (15 to 1440) |
| `SCHEDULED_BOOKING_SWEEPER_ENABLED` | `true` | Set to `false` to disable the sweep, as the tests do |

## Tests

Tests never use the development database. The Vitest setup adds `_test` to the database name in `DATABASE_URL` and uses Redis database 1; set `TEST_DATABASE_URL` or `TEST_REDIS_URL` to override this. Create the `chargeshare_test` database once, and apply new migrations to it with `prisma migrate deploy` and `DATABASE_URL` pointing at it. Then run `pnpm test`.
