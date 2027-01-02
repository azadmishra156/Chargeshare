# Host and charger verification operations

Host and charger review uses the existing `PENDING`, `VERIFIED`, and `REJECTED` status fields. No schema migration is required.

## Local administrator provisioning

Public registration refuses the `ADMIN` role. For local development only, promote an existing account after it has been created through normal registration:

```powershell
$env:ALLOW_LOCAL_ADMIN_BOOTSTRAP = 'yes'
$env:ADMIN_BOOTSTRAP_PHONE = '<existing local account phone>'
pnpm --filter @chargeshare/api provision:local-admin
Remove-Item Env:ALLOW_LOCAL_ADMIN_BOOTSTRAP
Remove-Item Env:ADMIN_BOOTSTRAP_PHONE
```

The script refuses to run when `NODE_ENV=production`; it does not create an account or approve any verification. The selected account signs in normally to receive an ADMIN access token. Production administrator provisioning remains an operator responsibility and must use a separately approved secure deployment procedure.

The script loads `apps/api/.env` when run through the API package. It refuses non-loopback database hosts. The bootstrap phone is an account selector, not a password or token.

For an existing local synthetic host whose password is unavailable, `reset:local-host-password` accepts `ALLOW_LOCAL_HOST_PASSWORD_RESET=yes`, the exact `HOST_PROFILE_ID`, and a temporary `HOST_BOOTSTRAP_PASSWORD`. It only changes that HOST user's password hash, refuses production and non-loopback database hosts, and leaves roles and verification statuses unchanged. Clear the temporary environment variables after use.

## Review API

All routes below require a valid access token with the `ADMIN` role:

- `GET /v1/admin/verifications/hosts` lists pending host profiles and safe document metadata.
- `GET /v1/admin/verifications/hosts/:profileId` shows a selected host's verification and charger eligibility state, including the stored account phone so an operator can identify the correct host login. This route is ADMIN-only.
- `GET /v1/admin/verifications/host-documents/:documentId` streams the private document from object storage.
- `PATCH /v1/admin/verifications/hosts/:profileId` with `{ "decision": "VERIFIED" }` or `{ "decision": "REJECTED" }` reviews a host. Approval requires at least one submitted pending document. The host profile, user verification status, and pending document statuses change in one transaction.
- `GET /v1/admin/verifications/chargers` lists pending chargers, including private location details for review.
- `PATCH /v1/admin/verifications/chargers/:chargerId` with the same decision shape reviews a charger. Only a pending charger can be changed.

After charger approval the charger remains in its existing lifecycle status. The host must activate it through the host charger flow and confirm availability before emergency discovery can offer it.

Emergency candidate discovery and acceptance require a verified host account, verified host profile, and verified charger. Revoking host verification after an offer was created prevents the host from accepting that offer.

## Limitations

The current schema does not record an administrator identity, decision reason, or append-only review history. Status and `updatedAt` show the current outcome only. Add an audit model and migration before using this workflow for production compliance or multi-reviewer operations. No admin web dashboard is included; the authenticated API is the review interface for this milestone.
