# ChargeShare driver app

Expo SDK 58 / React Native app for EV drivers. Milestone 9.1 is the foundation: startup, welcome, login and registration screens, and the session layer for signing in. The screens check the form on the device and then say that login and registration are not available yet; M9.2 connects them to `src/services/auth`.

## Run it

From the repository root, with Node 22.13 or later:

```powershell
corepack pnpm install
Copy-Item apps/mobile/.env.example apps/mobile/.env.development.local
corepack pnpm dev:mobile
```

Scan the QR code with Expo Go for SDK 58, or press `a` for an Android emulator or `i` for an iOS simulator (macOS only). The screens of this milestone also open without an API URL; the terminal then shows a warning.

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
| `src/services/auth/` | `login`, `register`, `signOut` and the session: refresh token in SecureStore, access token in memory |
| `src/lib/` | Environment and TanStack Query configuration |
| `src/store/` | Zustand, only for state that the device owns |
| `src/hooks/`, `src/utils/`, `src/types/`, `src/constants/` | Shared helpers |

- Data from the API belongs in TanStack Query, never in Zustand. Tokens belong to the auth session only: never put them in Zustand, AsyncStorage, logs or error messages.
- The app uses the native auth routes (`/v1/auth/native/...`). Each refresh rotates the refresh token; the session sends one refresh at a time and stores the new token before using it, because reusing an old token ends the session. A request that gets a 401 is repeated once after a refresh.
- `(driver)` has **no access control yet**. M9.2 adds it in `app/(driver)/_layout.tsx`.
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
