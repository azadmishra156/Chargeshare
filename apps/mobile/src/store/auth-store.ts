import { create } from 'zustand';

/**
 * - `restoring`: the app is checking the saved session at startup.
 * - `signedIn`: there is a valid session; the driver screens are open.
 * - `signedOut`: no session; only the welcome, login and registration screens are open.
 * - `unreachable`: a saved session exists but the API could not be reached to check it.
 */
export type AuthStatus = 'restoring' | 'signingOut' | 'signedIn' | 'signedOut' | 'unreachable';

interface AuthState {
  status: AuthStatus;
  setStatus: (status: AuthStatus) => void;
}

/**
 * Whether the driver is signed in. It never holds tokens: the access token
 * lives in memory in the auth session and the refresh token in SecureStore.
 * The profile comes from the API, so it lives in TanStack Query.
 */
export const useAuthStore = create<AuthState>()((set) => ({
  status: 'restoring',
  setStatus: (status) => set({ status }),
}));
