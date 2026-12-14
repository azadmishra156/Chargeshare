# Milestone 7 — Security and privacy hardening

## Implemented in this source tree

- Redis-backed fixed-window rate limiting, using an atomic Lua script so API instances share counters.
- Default API limit is configurable (`API_RATE_LIMIT`, `API_RATE_WINDOW_MS`).
- Stricter per-IP limits for login (5/minute), registration (3/minute), refresh (10/minute), verification uploads (5/hour), and emergency request creation (5/minute).
- Health endpoint excluded from rate limiting.
- Rate limiting fails closed with HTTP 503 when Redis is unavailable; it does not silently disable protection.
- Rate-limit keys contain a SHA-256 digest of the client IP, not the raw IP address.
- Socket.IO access-token verification explicitly uses `JWT_ACCESS_SECRET` and accepts only HS256, then reuses database-backed session validation.
- Exact CORS origin validation; production requires an explicit origin allowlist.
- Security response headers, no-store caching, strict validation pipe, and opt-in trusted-proxy hop configuration.
- Refresh-cookie settings use validated application configuration.
- Production object-storage endpoints must use HTTPS.
- Environment startup validation requires a PostgreSQL URL, Redis URL, and JWT secret of at least 32 bytes.

## Deployment requirements

1. Generate a unique high-entropy `JWT_ACCESS_SECRET` for every environment.
2. Set `CORS_ORIGINS` to exact HTTPS origins for the deployed clients; do not use `*` with credentialed requests.
3. Use `rediss://` for Redis and `https://` for object storage in production.
4. Configure `TRUST_PROXY_HOPS` only to the exact trusted proxy-chain length. Leave it at `0` when the API is directly exposed.
5. Keep `.env` out of source control and never include it in source archives. Rotate any credential that has been exposed.
6. Ensure the object-storage API key is scoped to the verification-document bucket/prefix and cannot list or access unrelated buckets.
7. Configure network firewalls so PostgreSQL, Redis, and object storage are not publicly exposed.
8. Use HTTPS at the ingress/load balancer. HSTS is emitted by the API; TLS termination must be correctly configured.
9. Monitor 429 and 503 responses. A Redis outage intentionally blocks API requests until the shared rate-limit store recovers.

## Rate-limit design notes

- Counters are atomic across API replicas because Redis executes the Lua script as one operation.
- The key is per client IP and route class. This protects against simple request bursts but is not a substitute for account-level abuse detection, bot protection, or fraud monitoring.
- Do not enable broad proxy trust. Incorrect proxy configuration can let clients spoof their apparent IP and bypass IP-based limits.
- Health checks are excluded to keep orchestration probes reliable.

## Verification status

Source changes have been applied in this working tree. A full dependency install, automated test run, typecheck, production build, live Redis verification, and deployment configuration review are still required before declaring Milestone 7 production-ready.
