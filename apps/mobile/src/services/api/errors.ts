import { isAxiosError, isCancel } from 'axios';

import type { ApiErrorBody } from '@/types/api';

export type ApiErrorKind = 'network' | 'timeout' | 'cancelled' | 'http' | 'unknown';

interface ApiErrorOptions {
  status?: number;
  details?: string[];
}

/**
 * The only error type that callers of the API client need to handle. It keeps
 * no reference to the request, whose headers and body can hold tokens.
 */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly kind: ApiErrorKind;
  /** HTTP status, when the server answered. */
  readonly status: number | undefined;
  /** Messages from the server. Useful for debugging; not written for users. */
  readonly details: string[];

  constructor(kind: ApiErrorKind, message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.kind = kind;
    this.status = options.status;
    this.details = options.details ?? [];
  }
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  if (isCancel(error)) {
    return new ApiError('cancelled', 'The request was cancelled.');
  }

  if (isAxiosError(error)) {
    if (error.response) {
      const { status, data } = error.response;
      const details = readDetails(data);
      return new ApiError('http', details[0] ?? `Request failed with status ${status}.`, {
        status,
        details,
      });
    }
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return new ApiError('timeout', 'The request timed out.');
    }
    if (error.code === 'ERR_NETWORK') {
      return new ApiError('network', 'The server could not be reached.');
    }
  }

  // Not the original message: it can come from code that saw a token.
  return new ApiError('unknown', 'The request failed.');
}

/** A short text that is safe to show. Screens can override it per status. */
export function getUserMessage(error: unknown): string {
  const { kind, status } = toApiError(error);

  if (kind === 'network') return 'We can’t reach ChargeShare. Check your connection and try again.';
  if (kind === 'timeout') return 'This is taking too long. Please try again.';
  if (status === 401) return 'Please log in to continue.';
  if (status === 403) return 'You don’t have access to this.';
  if (status === 404) return 'We couldn’t find what you were looking for.';
  if (status === 429) return 'Too many attempts. Please wait a moment and try again.';
  return 'Something went wrong. Please try again.';
}

/** The body can be anything when a proxy answers instead of the API. */
function readDetails(body: unknown): string[] {
  if (typeof body !== 'object' || body === null) return [];
  const { message } = body as Partial<ApiErrorBody>;
  const messages: unknown[] = Array.isArray(message) ? message : [message];
  return messages.filter((item): item is string => typeof item === 'string' && item.length > 0);
}
