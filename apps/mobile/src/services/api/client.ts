import { AxiosHeaders, create, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { API_PREFIX, API_TIMEOUT_MS } from '@/constants/api';
import { getApiOrigin } from '@/lib/env';

import { toApiError } from './errors';

export interface ApiClientOptions {
  origin: string;
  /** The current access token, or null while signed out. */
  getAccessToken?: () => string | null;
  getSessionGeneration?: () => number;
  /**
   * Gets a usable access token after a 401, or null when the session has ended.
   * Receives the token that was refused, so that a request that raced a
   * refresh can reuse the new token instead of rotating again.
   */
  refreshAccessToken?: (refusedToken: string, generation?: number) => Promise<string | null>;
  timeoutMs?: number;
}

/** Marks a request that already had a second try after a refresh. */
type RetriableConfig = AxiosRequestConfig & { __chargeShareRetried?: boolean; __chargeShareGeneration?: number };

export function createApiClient(options: ApiClientOptions): AxiosInstance {
  const client = create({
    baseURL: `${options.origin}${API_PREFIX}`,
    timeout: options.timeoutMs ?? API_TIMEOUT_MS,
    headers: { Accept: 'application/json' },
    // Keeps every request, and so every token, on the configured origin.
    allowAbsoluteUrls: false,
  });

  client.interceptors.request.use((config) => {
    const request = config as typeof config & RetriableConfig;
    const generation = options.getSessionGeneration?.();
    if (request.__chargeShareGeneration !== undefined && request.__chargeShareGeneration !== generation) {
      throw new Error('Session changed');
    }
    const token = options.getAccessToken?.();
    if (token && !config.headers.has('Authorization')) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    if (config.headers.has('Authorization') && request.__chargeShareGeneration === undefined) {
      request.__chargeShareGeneration = generation;
    }
    return config;
  }, (error: unknown) => { throw error; }, { synchronous: true });

  client.interceptors.response.use(
    (response) => {
      const request = response.config as RetriableConfig;
      if (request.__chargeShareGeneration !== undefined && request.__chargeShareGeneration !== options.getSessionGeneration?.()) {
        throw toApiError(new Error('Session changed'));
      }
      return response;
    },
    async (error: unknown) => {
      const config = (error as { config?: RetriableConfig }).config;
      const status = (error as { response?: { status?: number } }).response?.status;
      const sentToken = readBearer(config);

      if (config?.__chargeShareGeneration !== undefined && config.__chargeShareGeneration !== options.getSessionGeneration?.()) {
        throw toApiError(new Error('Session changed'));
      }

      // Only a 401 for a request that carried a token can be fixed by a refresh.
      if (status === 401 && sentToken && config && !config.__chargeShareRetried && options.refreshAccessToken &&
          (config.__chargeShareGeneration === undefined || config.__chargeShareGeneration === options.getSessionGeneration?.())) {
        const token = await options.refreshAccessToken(sentToken, config.__chargeShareGeneration).catch(() => null);
        if (config.__chargeShareGeneration !== undefined && config.__chargeShareGeneration !== options.getSessionGeneration?.()) {
          throw toApiError(new Error('Session changed'));
        }
        if (token && (config.__chargeShareGeneration === undefined || config.__chargeShareGeneration === options.getSessionGeneration?.())) {
          const headers = AxiosHeaders.from(config.headers as AxiosHeaders);
          headers.set('Authorization', `Bearer ${token}`);
          const retry: RetriableConfig = { ...config, headers, __chargeShareRetried: true };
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
