import { ApiError } from '@/services/api/errors';

import { shouldRetry } from '../query-client';

describe('shouldRetry', () => {
  it('repeats connection problems and server errors, at most twice', () => {
    const network = new ApiError('network', 'x');
    expect(shouldRetry(0, network)).toBe(true);
    expect(shouldRetry(1, network)).toBe(true);
    expect(shouldRetry(2, network)).toBe(false);
    expect(shouldRetry(0, new ApiError('http', 'x', { status: 503 }))).toBe(true);
  });

  it.each([400, 401, 404, 409, 429])('does not repeat a %i', (status) => {
    expect(shouldRetry(0, new ApiError('http', 'x', { status }))).toBe(false);
  });

  it('does not repeat programming errors', () => {
    expect(shouldRetry(0, new TypeError('x'))).toBe(false);
  });
});
