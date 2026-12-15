import { focusManager, QueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';

import { ApiError } from '@/services/api/errors';

const MAX_RETRIES = 2;

/** Repeats only failures that can pass on their own, never a 4xx answer. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES || !(error instanceof ApiError)) return false;
  if (error.kind === 'network' || error.kind === 'timeout') return true;
  return error.status !== undefined && error.status >= 500;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 30_000 },
      // Repeating a booking or an emergency request is never automatic.
      mutations: { retry: false },
    },
  });
}

let shared: QueryClient | undefined;

/** The app's one query cache. The auth flow clears it when a driver signs out. */
export function getQueryClient(): QueryClient {
  shared ??= createQueryClient();
  return shared;
}

/** Refetches stale queries when the app returns to the foreground. */
export function connectQueryFocusToAppState(): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    focusManager.setFocused(state === 'active');
  });
  return () => subscription.remove();
}
