import { AxiosHeaders, create, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { API_PREFIX, API_TIMEOUT_MS } from '@/constants/api';
import { getApiOrigin } from '@/lib/env';

import { toApiError } from './errors';

export interface ApiClientOptions {
  origin: string;
  /** The current access token, or null while signed out. */
  getAccessToken?: () => string | null;
  /** Gets a new access token after a 401, or null when the session has ended. */
  refreshAccessToken?: () => Promise<string | null>;
  timeoutMs?: number;
}

/** Marks a request that already had a second try after a refresh. */
const RETRIED = Symbol('retried');
type RetriableConfig = AxiosRequestConfig & { [RETRIED]?: boolean };

export function createApiClient(options: ApiClientOptions): AxiosInstance {
  const client = create({
    baseURL: `${options.origin}${API_PREFIX}`,
    timeout: options.timeoutMs ?? API_TIMEOUT_MS,
    headers: { Accept: 'application/json' },
    // Keeps every request, and so every token, on the configured origin.
    allowAbsoluteUrls: false,
  });

  client.interceptors.request.use((config) => {
    const token = options.getAccessToken?.();
    if (token && !config.headers.has('Authorization')) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    async (error: unknown) => {
      const config = (error as { config?: RetriableConfig }).config;
      const status = (error as { response?: { status?: number } }).response?.status;
      const sentToken = !!config?.headers && 'Authorization' in config.headers;

      if (status === 401 && sentToken && config && !config[RETRIED] && options.refreshAccessToken) {
        const token = await options.refreshAccessToken().catch(() => null);
        if (token) {
          const headers = AxiosHeaders.from(config.headers as AxiosHeaders);
          headers.set('Authorization', `Bearer ${token}`);
          const retry: RetriableConfig = { ...config, headers, [RETRIED]: true };
          return client.request(retry);
        }
      }
      throw toApiError(error);
    },
  );

  return client;
}

let authClient: AxiosInstance | undefined;

/** For the auth routes only: it never sends tokens and never refreshes. */
export function getAuthClient(): AxiosInstance {
  authClient ??= createApiClient({ origin: getApiOrigin() });
  return authClient;
}
