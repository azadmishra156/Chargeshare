# ChargeShare

India-focused peer-to-peer EV car charging marketplace. The monorepo contains the customer-facing mobile and web applications, the NestJS API, and shared packages.

## Workspace layout

- `apps/api` — NestJS API and Prisma database layer
- `apps/mobile` — Expo / React Native driver app; see [its README](apps/mobile/README.md)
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
| Driver | `GET /v1/bookings/chargers/:chargerId/availability` | Check a slot: `vehicleId`, `connector`, `startsAt`, `durationMinutes`. `reason` is `INCOMPATIBLE_CONNECTOR`, `SLOT_TAKEN` or `DRIVER_BUSY` |
| Host | `GET /v1/bookings/host/requests` | Pending requests for own chargers |
| Host | `GET /v1/bookings/host/reservations` | All reservations for own chargers; optional `status` and `scope` |
| Host | `GET /v1/bookings/host/reservations/:id` | Reservation details |
| Host | `POST /v1/bookings/host/reservations/:id/accept` | Accept |
| Host | `POST /v1/bookings/host/reservations/:id/reject` | Reject |
| Host | `POST /v1/bookings/host/reservations/:id/cancel` | Cancel |

`GET /v1/discovery/chargers/nearby` also accepts `startsAt` and `durationMinutes` together, and then leaves out chargers with a conflicting reservation. Without them it behaves as before.

A booking that belongs to someone else returns `404`.

#### Pagination

The three list routes (`/v1/bookings`, `/v1/bookings/host/requests` and `/v1/bookings/host/reservations`) accept `page` (from 1, at most 10000) and `pageSize` (default 20, at most 50) and return:

```json
{ "page": 1, "pageSize": 20, "total": 42, "totalPages": 3, "results": [] }
```

Results are sorted by start time, then id. Upcoming and pending lists are ascending, all others descending. A page past the end is empty; an invalid value returns `400`.

**Breaking change:** these routes used to return every booking as a plain array. Clients must now read `results` and request further pages. The items themselves are unchanged.

### Conflict prevention

An accepted emergency booking can be ended before its slot is over, by the driver with `POST /v1/emergency/requests/:id/end` or by the host with `POST /v1/emergency/host/candidates/:id/end`. It becomes `COMPLETED`, its end time becomes the current time, and both the charger and the driver are free again. The other side receives `emergency.ended` over Socket.IO. A second call returns `409`.

Two PostgreSQL exclusion constraints are the final authority. Among `CONFIRMED` and `IN_PROGRESS` reservations, scheduled or emergency:

- `Reservation_no_active_overlap`: one charger cannot have two that overlap.
- `Reservation_driver_no_active_overlap`: one driver cannot have two that overlap, even at different chargers.

Ranges are half-open, so back-to-back bookings are allowed. Other states never block a slot. Acceptance runs in a transaction that locks the booking, its charger and its driver, and a lost race returns `409`. Requesting a slot that conflicts with a confirmed reservation of the charger or the driver also returns `409`.

Emergency requests skip chargers whose slot is already reserved. Starting an emergency request, or accepting an offer, returns `409` when the driver already has a confirmed reservation in that time.

The migration that adds the driver constraint fails, without changing data, if a database already contains such overlaps. This read-only query lists them; it should return no rows:

```sql
SELECT a."driverId", a."id", b."id", a."startsAt", a."endsAt", b."startsAt", b."endsAt"
FROM "Reservation" a
JOIN "Reservation" b ON a."driverId" = b."driverId" AND a."id" < b."id"
WHERE a."status" IN ('CONFIRMED', 'IN_PROGRESS')
  AND b."status" IN ('CONFIRMED', 'IN_PROGRESS')
  AND a."startsAt" < b."endsAt"
  AND b."startsAt" < a."endsAt";
```

### Notifications

| Event | Type | Recipient |
| --- | --- | --- |
| Driver requests a booking | `BOOKING_REQUESTED` | Host |
| Host accepts or rejects | `BOOKING_ACCEPTED`, `BOOKING_REJECTED` | Driver |
| Driver cancels | `BOOKING_CANCELLED_BY_DRIVER` | Host |
| Host cancels | `BOOKING_CANCELLED_BY_HOST` | Driver |
| Request expires | `BOOKING_EXPIRED` | Driver |
| Booked slot ends | `BOOKING_COMPLETED` | Driver and host |

Each notification is stored in the transaction that changes the booking, and at most once per booking, type and recipient. A dispatcher then hands it to BullMQ (queue `booking-notifications`), which emits `notification.created` to the recipient in the `/emergency` Socket.IO namespace.

The inbox is the reliable record. The live push is sent at most once, and can be missed when the recipient is offline or a process stops at that moment, so clients should load the inbox when they connect. Pushing is abandoned after an hour. Notifications contain the booking id and a fixed text, never names, contact details or addresses.

| Method and path | Purpose |
| --- | --- |
| `GET /v1/notifications` | Own notifications, newest first, paginated as above |
| `POST /v1/notifications/:id/read` | Mark as read; safe to repeat |

### Background processing

Each request schedules a BullMQ job (queue `scheduled-booking-expiry`) with a deterministic id and retries. Every API instance also runs a database sweep once a minute that expires overdue requests and completes finished bookings, so nothing is lost if Redis is unavailable. Both are conditional updates and safe to repeat.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SCHEDULED_BOOKING_PENDING_TTL_MINUTES` | `30` | How long a host has to answer (1 to 1440) |
| `SCHEDULED_BOOKING_MAX_DURATION_MINUTES` | `480` | Longest booking (15 to 1440) |
| `SCHEDULED_BOOKING_SWEEPER_ENABLED` | `true` | Set to `false` to disable the sweep, as the tests do |
| `NOTIFICATION_DISPATCHER_ENABLED` | `true` | Set to `false` to disable live pushes, as the tests do |

## Tests

Tests never use the development database. The Vitest setup adds `_test` to the database name in `DATABASE_URL` and uses Redis database 1; set `TEST_DATABASE_URL` or `TEST_REDIS_URL` to override this. Create the `chargeshare_test` database once, and apply new migrations to it with `prisma migrate deploy` and `DATABASE_URL` pointing at it. Then run `pnpm test`.

## Authentication

Accounts are identified by an Indian mobile number in E.164 form (`+919876543210`) and a password. Browsers and the native app use separate routes. A refresh token only works on the routes of the client type that received it; a token of the other type returns `401` and leaves its session untouched.

| Route | Browser (`/v1/auth/...`) | Native app (`/v1/auth/native/...`) |
| --- | --- | --- |
| `POST register`, `POST login` | Refresh token in an httpOnly cookie | Refresh token in the body |
| `POST refresh` | From the cookie, or `refreshToken` in the body | `refreshToken` in the body only; cookies are ignored |
| `POST logout` | Needs the access token | Needs `refreshToken` in the body, so it also works after the access token expired |

Responses with tokens are never cached. The database keeps only an Argon2id hash of each refresh token.

Every refresh rotates the token: the old one stops working and the new one must replace it. Presenting a token that was already rotated or revoked ends its whole family, on the assumption that it was stolen. Logout also ends the whole family. A native client must therefore send one refresh at a time, and store the new token before using it. Login, registration and refresh share their rate limits between both client types.
