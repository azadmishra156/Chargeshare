# Native (mobile) authentication

The driver app signs in through its own routes under `/v1/auth/native`. The browser keeps the cookie routes under `/v1/auth`. Both share one `AuthService`, one Argon2id policy and one session table, and each session row records which kind of client it belongs to (`AuthSession.clientType`, `WEB` or `NATIVE`).

## Why the client type is safe to rely on

The client type is never read from a header or a body field. It is fixed by the route that created the session and stored on the session row:

- `/v1/auth/*` creates `WEB` sessions and puts the refresh token only in the `chargeshare_refresh` httpOnly cookie (`SameSite=Strict`, `Secure` in production, path `/v1/auth`).
- `/v1/auth/native/*` creates `NATIVE` sessions and returns the refresh token in the JSON body. These routes never set or read cookies.

A refresh or native logout checks the stored `clientType`. A token of the other kind is refused with `401` **without** revoking its family, so a mistaken or hostile cross-use cannot sign the other client out. A web token therefore cannot be refreshed through the native route (and get a body token), and a native token cannot be turned into a cookie.

## Token format

- Access token: HS256 JWT, `{ sub, roles, sid }`, lifetime `JWT_ACCESS_TTL_SECONDS` (default 900 s). Every request is checked against the live session row `sid`, so a revoked or rotated session stops its access token at once.
- Refresh token: opaque `"<session uuid>.<64 base64url chars>"`. Only an Argon2id hash of the secret part is stored. Lifetime `REFRESH_TOKEN_TTL_DAYS` (default 30).

## Contracts

All error bodies use the API's standard shape:

```json
{ "statusCode": 401, "error": "Unauthorized", "message": "…", "timestamp": "…", "path": "…" }
```

Token responses carry `Cache-Control: no-store`.

### POST /v1/auth/native/register

Request (same DTO as web registration; unknown fields are rejected):

```json
{ "phone": "+919876543210", "password": "at least 12 chars", "displayName": "Asha Rao" }
```

- `phone`: required, `^\+91[6-9]\d{9}$`.
- `password`: required, 12 to 128 characters.
- `displayName`: optional, at most 120 characters. `email` optional. `role` optional (`DRIVER` default, `HOST` allowed, `ADMIN` refused).

`201`:

```json
{
  "user": { "id": "uuid", "phone": "+919876543210", "email": null, "displayName": "Asha Rao",
            "roles": ["DRIVER"], "verificationStatus": "…", "createdAt": "…", "updatedAt": "…" },
  "accessToken": "jwt",
  "refreshToken": "uuid.secret"
}
```

Errors: `400` validation, `409` phone (or email) already registered, `429` rate limit (3 per minute, shared with web).

The driver app does **not** stay signed in after registering: it immediately revokes the returned session with `POST /v1/auth/native/logout`, never stores the tokens, and sends the driver to the login screen (M9.2 requirement).

### POST /v1/auth/native/login

Request: `{ "phone": "+919876543210", "password": "…" }`

`200`: same body as registration (`user`, `accessToken`, `refreshToken`). No `Set-Cookie`.

Errors: `400` validation (for example an email instead of a phone), `401` `"Invalid phone number or password"` (same text for unknown phone and wrong password), `429` (5 per minute, shared with web).

### POST /v1/auth/native/refresh

Request: `{ "refreshToken": "uuid.secret" }` (required, 20 to 512 characters; cookies are ignored).

`200`:

```json
{ "accessToken": "jwt", "refreshToken": "uuid.newsecret" }
```

Every success rotates: the presented session is marked revoked and `replacedBySessionId` points to the new one. The client must store the new refresh token before using the new access token.

Errors:

- `400`: missing or badly sized token.
- `401` `"Malformed refresh token"`, `"Invalid refresh token"` (unknown session, wrong secret, or a web token): the family is left alone.
- `401` `"Refresh token is no longer active"` or `"Refresh token has already been used"`: the token was already rotated, revoked or expired. **The whole family is revoked** (reuse detection).
- `429`: 10 per minute, shared with web.

### POST /v1/auth/native/logout

Request: `{ "refreshToken": "uuid.secret" }`. No access token needed, so the app can sign out even when its access token has expired.

`204`, empty body. Any verified token of the family (current or already rotated) revokes the whole family.

Errors: `400`, `401` (unverifiable token; nothing is revoked), `429` (10 per minute).

### GET /v1/users/me (profile)

`Authorization: Bearer <accessToken>`. `200` with the `user` object above. `401` when the access token is expired or its session was revoked or rotated.

## Concurrency

Two refreshes with the same token at the same time count as reuse: one rotation wins the database update and the other revokes the family, which also ends the winner's new session. This fails closed. The app therefore sends at most one refresh at a time (a shared in-flight promise), and a request that failed with an access token that has since been replaced is retried with the current token instead of starting another refresh.

There is no grace period for a lost refresh response (the server rotated, the app never saw the answer). In that case the app's stored token is already spent, its next refresh is treated as reuse and the driver has to log in again. See "Open questions" in the M9.2 report.
