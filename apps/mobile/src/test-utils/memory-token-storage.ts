import type { RefreshTokenStorage } from '@/services/auth/refresh-token-storage';

let value: string | null = null;
let intents: string[] = [];

/** Stand-in for SecureStore in tests. It records every call. */
export const memoryTokenStorage: RefreshTokenStorage & {
  peek(): string | null;
  reset(initial?: string | null): void;
} = {
  get: jest.fn(async () => value),
  set: jest.fn(async (token: string) => {
    value = token;
  }),
  clear: jest.fn(async () => {
    value = null;
  }),
  getLogoutIntents: jest.fn(async () => [...intents]),
  setLogoutIntents: jest.fn(async (tokens: string[]) => { intents = [...tokens]; }),
  peek: () => value,
  reset: (initial = null) => {
    value = initial;
    intents = [];
  },
};
