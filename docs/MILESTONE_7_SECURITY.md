# Milestone 7 — Security and privacy hardening

Audited on 2026-12-15 against the source and production-mode builds. Earlier versions listed controls that did not exist; those controls have since been added, and this document describes what the code does. A real deployment has not been tested: see [Verification status](#verification-status).

## Implemented

### Rate limiting (`src/common/rate-limit.middleware.ts`)

- Redis-backed fixed-window counters, incremented by an atomic Lua script, so all API instances share them.
- Limits per client IP and route class:

| Route | Limit |
| --- | --- |
| `POST /v1/auth/login` | 5 per minute |
| `POST /v1/auth/register` | 3 per minute |
| `POST /v1/auth/refresh` | 10 per minute |
| `POST /v1/host/verification-documents` | 5 per hour |
| `POST /v1/emergency/requests` | 5 per minute |
| Everything else | 120 per minute in total; set with `API_RATE_LIMIT` and `API_RATE_WINDOW_MS` |

- Letter case and a trailing slash, which routing ignores, do not change the limit that applies.
- `GET /v1/health` is neither counted nor dependent on Redis. It shows that the process answers, not that its dependencies work.
- Fails closed: when Redis is unavailable, every other route returns `503`.
- Redis keys contain a SHA-256 digest of the client IP, not the address. The digest is unsalted and the IPv4 range is small enough to try completely, so treat these keys as pseudonymous, not anonymous.
- `TRUST_PROXY_HOPS` (default `0`) is the number of proxies whose `X-Forwarded-For` entry is believed.

### Authentication and sessions

- Passwords and refresh-token secrets are hashed with Argon2id.
- HTTP requests need an unexpired HS256 access token and an active session in the database. A logged-out or revoked session is refused at once.
- Socket.IO connections pass the same checks when they connect. Every 30 seconds, sockets whose login has ended are disconnected; a token refresh continues the same login.
- Refresh tokens rotate on use. Reusing an old one revokes the whole token family.
- The refresh cookie is `HttpOnly`, `SameSite=Strict` and limited to `/v1/auth`, and `Secure` when `NODE_ENV` is exactly `production`. Its lifetime follows `REFRESH_TOKEN_TTL_DAYS`.

### Requests, responses and CORS

- A global validation pipe rejects unknown properties and invalid values.
- Every response, including errors, carries `Cache-Control: no-store`, `Content-Security-Policy`, `Referrer-Policy`, `X-Content-Type-Options` and `X-Frame-Options`. `Strict-Transport-Security` (one year, this host only) is added in production. `X-Powered-By` is not sent.
- Only origins listed exactly in `CORS_ORIGINS` are allowed. An empty list allows no cross-origin requests. Socket.IO allows no cross-origin browser connections.

### Verification documents

- The object-storage endpoint must use HTTPS in production.
- An upload is read back and its size, type and SHA-256 metadata compared before it is accepted; otherwise it is deleted.

### Startup validation (`src/common/environment.ts`)

The API refuses to start, naming the variable but never its value, unless:

- `DATABASE_URL` is a PostgreSQL URL, `REDIS_URL` a Redis URL, and `JWT_ACCESS_SECRET` at least 32 bytes long.
- `JWT_ACCESS_TTL_SECONDS` and `REFRESH_TOKEN_TTL_DAYS`, when set, are positive integers, and `TRUST_PROXY_HOPS` is between 0 and 10.
- `CORS_ORIGINS` lists exact origins only; wildcards, paths and trailing slashes are refused.
- With `NODE_ENV=production`: `CORS_ORIGINS` is set and uses `https://`, `OBJECT_STORAGE_ENDPOINT`, when set, uses `https://`, and `RATE_LIMIT_DISABLED` is not `true`.

## Deployment requirements

The code cannot enforce these.

1. Set `NODE_ENV=production`. The production rules above, HSTS and the `Secure` cookie depend on it.
2. Generate a unique high-entropy `JWT_ACCESS_SECRET` for every environment. Only its length is checked.
3. Use `rediss://` for Redis. The API accepts `redis://`, which is safe only on a trusted private network.
4. Set `TRUST_PROXY_HOPS` to the exact length of the trusted proxy chain, and `0` when the API is directly exposed. Too high a value lets clients spoof their IP and bypass the limits; too low a value makes all clients share one limit.
5. Terminate TLS correctly at the ingress or load balancer. The API itself speaks plain HTTP and must not be reachable around the ingress.
6. Keep `.env` out of source control and never include it in source archives. Rotate any credential that has been exposed.
7. Scope the object-storage key to the verification-document bucket or prefix, with no access to other buckets.
8. Keep PostgreSQL, Redis and object storage off the public network. Do not reuse the local passwords in `docker-compose.yml`.
9. Monitor `429` and `503` responses. A Redis outage intentionally blocks API requests until the rate-limit store recovers, while the health endpoint stays green.

## Known limits and future work

- Per-IP limits are no substitute for account-level abuse detection, bot protection or fraud monitoring. None of these exist.
- A socket can stay open for up to 30 seconds after logout.
- A readiness check that covers PostgreSQL and Redis does not exist.

## Verification status

| Check | Result on 2026-12-15 |
| --- | --- |
| Limits in every spelling, shared by two API instances | Confirmed over HTTPS through a local TLS proxy with a real Redis |
| Separate clients behind the proxy; spoofed `X-Forwarded-For` ignored | Confirmed, same setup |
| Security headers, HSTS, cookie flags, HS256 only | Confirmed, same setup |
| Health endpoint without limit and without Redis; `503` elsewhere | Confirmed over HTTP |
| Startup refused for a weak secret, missing CORS list, disabled limits and plain-HTTP storage | Confirmed by starting the build; all rules have automated tests |
| Socket.IO authentication and disconnection after logout | Automated tests with a real connection |
| Refresh-token rotation, password hashing, upload verification | Automated tests and source review |
| Real ingress and certificates, firewall, managed services and production credentials | **Not verified**; needs the deployed environment |
