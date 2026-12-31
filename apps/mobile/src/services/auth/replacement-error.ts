/** Fixed public message; never includes credentials or server error text. */
export class ReplacementFailureError extends Error {
  override name = 'ReplacementFailureError';
  constructor() {
    super('Account replacement was stopped. The previous account could not be securely signed out and may restore after restart. Please try again when secure storage and the connection are available.');
  }
}
