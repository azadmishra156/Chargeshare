# ChargeShare driver app

Expo SDK 58 / React Native app for EV drivers. Milestone 9.1 established startup, welcome, login and registration; Milestone 9.2 connected authentication to the API; Milestone 9 driver workflows are implemented. The API contract audit is in [docs/MILESTONE_9_API_CONTRACT.md](../../docs/MILESTONE_9_API_CONTRACT.md), and native auth details are in [docs/NATIVE_AUTH.md](../../docs/NATIVE_AUTH.md).

## Run it

From the repository root, with Node 22.13 or later:

```powershell
corepack pnpm install
Copy-Item apps/mobile/.env.example apps/mobile/.env.development.local
corepack pnpm dev:mobile
```

On Windows, the workspace uses a project-root `.pnpm` virtual store and the Android config plugin places native staging files under the project-root `.c` directory. These short paths avoid Windows path-length failures in CMake and Ninja. Both directories are generated and ignored by Git. Existing installations made with a different virtual-store path may require pnpm to rebuild the dependency layout; preserve any local changes in dependencies before allowing it to do so. Native folders are generated, so rerun Expo prebuild when changing config plugins. A debug APK still loads its JavaScript from Metro.

Scan the QR code with Expo Go for SDK 58, or press `a` for an Android emulator or `i` for an iOS simulator (macOS only). The welcome, login and registration screens also open without an API URL (the terminal then shows a warning), but logging in needs the API.

## API address

| Variable | Meaning |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | Origin of the API, without `/v1`. Must be `https://` in production |
| `EXPO_PUBLIC_API_URL_ANDROID` | Development only. Replaces the value above on Android |

Use `.env.development.local` for `expo start` and `.env.production.local` for production builds made on this computer. For EAS builds, set the variable in the EAS environment instead. Git ignores the `.local` files. These values end up in the app, where anyone can read them, so they must never be secrets.

`localhost` on a device is the device itself. The right address depends on where the app runs:

| Device | `EXPO_PUBLIC_API_URL` | `EXPO_PUBLIC_API_URL_ANDROID` |
| --- | --- | --- |
| Android emulator | any | `http://10.0.2.2:3000` |
| iOS simulator | `http://localhost:3000` | any |
| Physical phone | `http://<LAN address of the computer>:3000` | empty |
| Android phone over USB | any | `http://localhost:3000`, after `adb reverse tcp:3000 tcp:3000` |

The app warns about `localhost` on Android; with `adb reverse` you can ignore that.

For a physical phone, connect the phone and the computer to the same Wi-Fi. `ipconfig` shows the computer's IPv4 address. Windows Firewall must allow incoming connections to Node.js on private networks, for port 3000 (API) and 8081 (Expo). The API already listens on all interfaces. To check the connection, open `http://<LAN address>:3000/v1/health` in the phone's browser.

After changing a variable, reload the app. If the old value stays, start with `corepack pnpm dev:mobile --clear`.

## Structure

| Path | Content |
| --- | --- |
| `app/` | Routes only (Expo Router). `(auth)` holds welcome, login and registration; `(driver)` is for signed-in screens |
| `src/components/` | Reusable UI. Screens use these and the tokens in `src/theme/` |
| `src/services/api/` | `api.get/post/patch/delete`, and `ApiError` for every failure |
| `src/services/auth/` | The session (refresh token in SecureStore, access token in memory), `register`, and `driver-auth.ts`: sign-in, restore and sign-out for the app |
| `src/services/profile.ts` | The signed-in driver's profile (`GET /v1/users/me`) as a TanStack query |
| `src/lib/` | Environment and TanStack Query configuration |
| `src/store/` | Zustand, only for state that the device owns, such as the auth status (never tokens) |
| `src/hooks/`, `src/utils/`, `src/types/`, `src/constants/` | Shared helpers |

- Data from the API belongs in TanStack Query, never in Zustand. Tokens belong to the auth session only: never put them in Zustand, AsyncStorage, logs or error messages.
- The app uses the native auth routes (`/v1/auth/native/...`). Each refresh rotates the refresh token; the session sends one refresh at a time and stores the new token before using it, because reusing an old token ends the session. A request that gets a 401 is repeated once after a refresh.
- Access: `app/_layout.tsx` opens `(driver)` only while the auth status is `signedIn` and `(auth)` only while it is not (Expo Router `Stack.Protected`); `app/(driver)/_layout.tsx` checks again. The API authorizes every request on its own.
- Startup: `index` waits while the saved refresh token is exchanged. A refused token is deleted and the welcome screen opens; when the API cannot be reached, the token is kept and the app offers to try again.
- Registration does not sign in: the session the API opens for the new account is revoked at once, and the driver is sent to the login screen.
- Logout immediately clears the in-memory session and cached queries. Before deleting the saved refresh token, it attempts to record a token-specific logout intent in SecureStore; server revocation is then attempted separately. An unresolved intent blocks restoration of that token and is retried on a later app start. A later login uses a different token and is not blocked by an older intent. If secure storage cannot save the intent or remove the token and server revocation also fails, persistent logout cannot be guaranteed and the app warns the driver.

## Driver features currently connected

- Home dashboard with the profile, upcoming booking, and links to discovery, emergency charging, vehicles, bookings, notifications, and settings.
- Vehicle garage with add, edit, set default, and confirmed delete actions.
- Nearby discovery with one-shot foreground location, backend-supported power/connector/vehicle/power/price/radius filters, list mode, and pagination.
- Booking preparation with native date/time controls, owned vehicle and compatible connector selection, availability lookup, booking submission, details, and cancellation.
- Emergency request, live request status, host-accepted charger details, cancellation, and early end. It uses one shared authenticated Socket.IO connection and refetches server state after events and foregrounding.
- Paginated notifications inbox with mark-read and booking navigation.
- Profile display/edit and settings shortcuts.

### Map and API limitations

Discovery returns map coordinates rounded to 2 decimal places and a coarse distance band. Radius inclusion, ordering and distance-band calculation use that same rounded public point, so changing search centers or radii cannot refine the stored charger position beyond the marker. The driver API has no separate charger detail route, so charger details show only public fields returned in discovery. Exact address and access instructions remain hidden until booking acceptance. See the contract audit before changing backend privacy behavior.

Hosts must not put private street addresses in public charger titles. The API applies the same conservative pattern check when creating or updating a charger and rejects common numbered street/unit forms, road/street abbreviations with a number, and postal-code-like formats with a clear validation error. Descriptive titles such as “EV Charger Near City Mall” remain valid. This is a heuristic: unusual address wording or an address embedded in another public field may still disclose a location.

Driver emergency offers are presented to hosts. A driver request becomes accepted when a host accepts; there is no driver offer accept/reject API. The driver app restores the current request from the authenticated `GET /v1/emergency/requests/current` endpoint after navigation or app restart. Host-facing mobile screens are not part of this milestone.

### Map provider configuration

Expo Go includes a map provider for development. An Android development or release build needs a Google Maps Android SDK key. Set `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` in the local build environment; `app.config.ts` adds it to native config without storing it in source control. Restrict the key to the Android package and signing certificate in Google Cloud. No API key is included in this repository.
- Tests live in `__tests__` folders outside `app/`, and their names end in `-test.ts` or `-test.tsx`.

## Checks

Run these in `apps/mobile`:

```powershell
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm test
corepack pnpm expo install --check
corepack pnpm dlx expo-doctor
```
