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
