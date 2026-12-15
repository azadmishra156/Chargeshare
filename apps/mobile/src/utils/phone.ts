const INDIAN_MOBILE = /^(?:\+?91|0)?([6-9]\d{9})$/;

/**
 * Converts an Indian mobile number to the E.164 form the API requires, such as
 * +919876543210. Returns null when it is not one.
 */
export function toIndianE164(input: string): string | null {
  const match = INDIAN_MOBILE.exec(input.replace(/[\s()-]/g, ''));
  return match ? `+91${match[1]}` : null;
}
