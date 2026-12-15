import type { AxiosInstance, AxiosRequestConfig } from 'axios';

import { getApiOrigin } from '@/lib/env';
import { getAuthSession } from '@/services/auth';

import { createApiClient } from './client';

export { ApiError, getUserMessage, type ApiErrorKind } from './errors';

let sharedClient: AxiosInstance | undefined;

function getClient(): AxiosInstance {
  sharedClient ??= createApiClient({
    origin: getApiOrigin(),
    getAccessToken: () => getAuthSession().getAccessToken(),
    refreshAccessToken: () => getAuthSession().refresh(),
  });
  return sharedClient;
}

type RequestConfig = Omit<AxiosRequestConfig, 'url' | 'method' | 'data' | 'baseURL'>;

/**
 * Typed access to the ChargeShare API. Paths are relative to the API prefix,
 * such as `/vehicles`. `T` states the expected body; it is not checked at run time.
 * After a 401 the request is repeated once with a refreshed access token.
 */
export const api = {
  get: async <T>(path: string, config?: RequestConfig): Promise<T> =>
    (await getClient().get<T>(path, config)).data,
  post: async <T>(path: string, body?: unknown, config?: RequestConfig): Promise<T> =>
    (await getClient().post<T>(path, body, config)).data,
  patch: async <T>(path: string, body?: unknown, config?: RequestConfig): Promise<T> =>
    (await getClient().patch<T>(path, body, config)).data,
  delete: async <T>(path: string, config?: RequestConfig): Promise<T> =>
    (await getClient().delete<T>(path, config)).data,
};
