import { AxiosHeaders, create, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { API_PREFIX, API_TIMEOUT_MS } from '@/constants/api';
import { getApiOrigin } from '@/lib/env';

import { toApiError } from './errors';

export interface ApiClientOptions {
  origin: string;
  /** The current access token, or null while signed out. */
  getAccessToken?: () => string | null;
  /**
   * Gets a usable access token after a 401, or null when the session has ended.
   * Receives the token that was refused, so that a request that raced a
   * refresh can reuse the new token instead of rotating again.
   */
  refreshAccessToken?: (refusedToken: string) => Promise<string | null>;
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
      const sentToken = readBearer(config);

      // Only a 401 for a request that carried a token can be fixed by a refresh.
      if (status === 401 && sentToken && config && !config[RETRIED] && options.refreshAccessToken) {
        const token = await options.refreshAccessToken(sentToken).catch(() => null);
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

function readBearer(config: AxiosRequestConfig | undefined): string | null {
  if (!config?.headers) return null;
  const value = AxiosHeaders.from(config.headers as AxiosHeaders).get('Authorization');
  return typeof value === 'string' && value.startsWith('Bearer ') ? value.slice('Bearer '.length) : null;
}

let authClient: AxiosInstance | undefined;

/** For the auth routes only: it never sends tokens and never refreshes. */
export function getAuthClient(): AxiosInstance {
  authClient ??= createApiClient({ origin: getApiOrigin() });
  return authClient;
}
