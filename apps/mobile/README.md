# ChargeShare driver app

Expo SDK 58 / React Native app for EV drivers. Milestone 9.1 laid the foundation (startup, welcome, login and registration screens, session layer); Milestone 9.2 connected them to the API: registration, phone and password login, session restore at startup, protected driver screens, the driver profile and logout. The API contract is in [docs/NATIVE_AUTH.md](../../docs/NATIVE_AUTH.md).

## Run it

From the repository root, with Node 22.13 or later:

```powershell
corepack pnpm install
Copy-Item apps/mobile/.env.example apps/mobile/.env.development.local
corepack pnpm dev:mobile
```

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
- Logout clears the device first (tokens, cached queries), then revokes the session family on the server. If the server cannot be reached, the device is still signed out.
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
