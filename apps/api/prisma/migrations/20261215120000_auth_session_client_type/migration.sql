-- Separates browser sessions (refresh token in an httpOnly cookie) from native
-- app sessions (refresh token in the response body). Existing sessions were all
-- created by the cookie flow, so they become WEB. New objects only.
CREATE TYPE "AuthClientType" AS ENUM ('WEB', 'NATIVE');

ALTER TABLE "AuthSession" ADD COLUMN "clientType" "AuthClientType" NOT NULL DEFAULT 'WEB';
