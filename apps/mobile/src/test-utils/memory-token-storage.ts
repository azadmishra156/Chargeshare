import type { RefreshTokenStorage } from '@/services/auth/refresh-token-storage';

let value: string | null = null;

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
  peek: () => value,
  reset: (initial = null) => {
    value = initial;
  },
};
