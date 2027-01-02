# Milestone 9 mobile API contract audit

All routes below are under `/v1` and use the existing bearer-token Axios client. Driver-only routes validate the session and role in the API.

| Feature | Contract verified from source | Mobile use |
| --- | --- | --- |
| Profile | `GET /users/me` returns public user fields; `PATCH /users/me` accepts optional `displayName` and `email`. | Profile read/edit. |
| Vehicles | `GET /vehicles`, `POST /vehicles`, `GET /vehicles/:id`, `PATCH /vehicles/:id`, `PATCH /vehicles/:id/default`, `DELETE /vehicles/:id` (204). Create requires brand/model/year/battery/connectors/AC/DC capability. Connector enum values come from Prisma. | Garage, add/edit/default/delete. |
| Discovery | `GET /discovery/chargers/nearby` accepts latitude, longitude, radius, power type, connector, vehicle, minimum power, maximum price, destination and optional start/duration pair. Returns `{ page, pageSize, results }`; results include public text, connector/power/price, `distanceBand` (`UNDER_1_KM`, `1_3_KM`, `3_5_KM`, `5_10_KM`, `OVER_10_KM`) and deliberately rounded `mapLatitude`/`mapLongitude` (2 decimal places). No exact distance or total count. | Location-based list/map, supported filters and explicit offset-style load more. Map and list retain filters while loading additional pages and de-duplicate by charger id. |
| Booking availability | `GET /bookings/chargers/:chargerId/availability` requires vehicle, connector, ISO start with offset and duration. Reasons: `INCOMPATIBLE_CONNECTOR`, `SLOT_TAKEN`, `DRIVER_BUSY`. | Slot check before submit. Server checks again on creation. |
| Bookings | `POST /bookings` requires charger, owned vehicle, connector, future offset date-time and duration. `GET /bookings` accepts status/scope/page/pageSize and returns `{ page, pageSize, total, totalPages, results }`. `GET /bookings/:id`; `POST /bookings/:id/cancel`. Address/access fields are included only after confirmation. | Create, paginated list, details and allowed cancellation. |
| Emergency | `POST /emergency/requests` requires owned vehicle, latitude/longitude, radius, candidate limit, requested minutes and idempotency key. `GET /emergency/requests/current` returns `{ request }`, containing the authenticated driver's active request or `null`; `GET /emergency/requests/:id` returns owned request status/expiry and accepted charger details. A finished accepted reservation is reported as `COMPLETED`; an overdue pending request is reported as `EXPIRED`. `POST /:id/cancel`; `POST /:id/end`. | Recover active requests on screen entry and app restart, poll status, cancel, view accepted location and end accepted session. Concurrent creation reuses an active request at the transaction check; existing reservation conflicts may be rejected earlier. |
| Notifications | `GET /notifications` returns paginated inbox records with `id`, `type`, `recipientRole`, `reservationId`, timestamps and message. `POST /notifications/:id/read`. | Inbox and booking navigation. |
| Socket.IO | Namespace `/emergency`; handshake accepts `auth.token` or Bearer authorization and validates the normal database session. Driver events observed: `emergency.created` and `emergency.accepted` with `{ requestId }`, `emergency.ended` with `{ requestId }`, and `notification.created` with inbox notification data. | One shared authenticated socket; refresh inbox/request from the API after events and foreground reconnect. |

## Discovery privacy contract

- `mapLatitude` and `mapLongitude` are rounded to 2 decimal places before leaving the API. The marker is an approximate public location (each 0.01° latitude step is about 1.1 km; longitude distance varies by latitude), not the stored charger position.
- `distanceBand` is calculated server-side from the rounded public map point. The API does not return exact distance in meters or kilometers.
- Radius inclusion and result ordering also use the rounded public point, never the stored exact charger coordinate. Varying search centers or radii therefore tests the public marker and cannot refine the stored point beyond that marker. The band is also derived only from that public point.
- The existing API-wide Redis rate limit applies to discovery (default 120 requests per minute per source IP, configurable by `API_RATE_LIMIT` and `API_RATE_WINDOW_MS`; it fails closed if Redis is unavailable). No discovery-specific limit was added because spatial query results are now functions of already-public rounded coordinates.
- Discovery results omit exact charger coordinates, address and access fields. Scheduled booking address/access information is returned only for backend-authorized `CONFIRMED` and `IN_PROGRESS` reservations. Emergency address/access information is returned only after a host has accepted the request.

The API still receives the driver's requested search center. The app reads the device location only with foreground permission and a one-time fix; it does not enable background tracking.

## Remaining privacy limitations

- Approximate map coordinates and public metadata (such as title, locality, city, connector and availability status) still identify a public marker and may identify a charger in a sparse area. This is approximate-location protection, not anonymity.
- Exact address/access disclosure after an accepted booking or emergency request is intentional and remains subject to the backend's ownership and state checks.

## Backend gaps that prevent full acceptance

- Discovery returns approximate map coordinates rounded to 2 decimal places and a coarse distance band. Radius inclusion, ordering and band calculation use the same rounded map point; exact charger latitude/longitude, exact distance and addresses remain absent from public projections.
- There is no driver charger detail route. The details screen can show only fields already returned by a discovery result; exact address and access information are intentionally only available after a booking is accepted.
- Public charger titles are host-entered metadata. Create and update reject common explicit address shapes (numbered street/unit formats and common road designators, plus common postal-code formats) with a validation error. This heuristic reduces obvious disclosure but cannot identify every address phrasing or prevent an address being encoded in other public metadata.
- Host and charger verification can be reviewed by an authenticated `ADMIN` using `GET /admin/verifications/hosts`, `GET /admin/verifications/chargers`, and `PATCH /admin/verifications/{hosts,chargers}/:id` with a `VERIFIED` or `REJECTED` decision. Admins can retrieve submitted host documents with `GET /admin/verifications/host-documents/:id`. Host approval updates profile, user, and pending-document states in one transaction; charger approval leaves activation and availability confirmation to the host. Emergency discovery and acceptance require verified user, host profile, and charger states. Local development admin provisioning is documented in [ADMIN_VERIFICATION.md](ADMIN_VERIFICATION.md).
- Emergency offers are issued to hosts through `emergency.candidate`; a host accepts or rejects. There are no driver offer accept/reject endpoints or driver-side offered-candidate payload. A driver sees the request accepted after a host accepts.
- `GET /emergency/requests/current` returns the authenticated driver’s current unexpired pending request or active accepted reservation, with the same driver ownership and privacy rules as the request detail route. The mobile screen calls this endpoint on mount to recover the request after navigation or app restart. There is no emergency inbox notification record type.
- Booking creation returns an estimate, but there is no payment flow, charging telemetry, or actual charging confirmation. The UI reports backend booking/session status only.

The discovery response includes approximate map coordinates and coarse distance bands; the precise distance fields were removed. No database migration was needed, and no database records are changed by discovery.
