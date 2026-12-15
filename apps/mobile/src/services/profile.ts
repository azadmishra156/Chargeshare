import { useQuery } from '@tanstack/react-query';

import { api } from '@/services/api';
import type { AuthUser } from '@/services/auth/types';

/** Cache key of the signed-in driver's profile. Cleared on sign-out. */
export const profileQueryKey = ['profile', 'me'] as const;

/** The signed-in user, from `GET /v1/users/me`. */
export function fetchProfile(): Promise<AuthUser> {
  return api.get<AuthUser>('/users/me');
}

export function useProfile() {
  return useQuery({ queryKey: profileQueryKey, queryFn: fetchProfile });
}
