import { create } from 'zustand';

interface AppState {
  /** Whether the startup tasks have finished. */
  isReady: boolean;
  markReady: () => void;
}

/**
 * State that only this device owns. Anything that comes from the API belongs
 * in TanStack Query, and tokens belong to the auth session (src/services/auth).
 */
export const useAppStore = create<AppState>()((set) => ({
  isReady: false,
  markReady: () => set({ isReady: true }),
}));
