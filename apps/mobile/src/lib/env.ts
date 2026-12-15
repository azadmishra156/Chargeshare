import { Platform } from 'react-native';

export class EnvironmentError extends Error {
  override name = 'EnvironmentError';
}

export interface EnvironmentInput {
  apiUrl: string | undefined;
  /** Development only: replaces `apiUrl` on Android, for the emulator. */
  androidApiUrl: string | undefined;
  platform: string;
  isDevelopment: boolean;
}

/** Scheme, host and optional port. No credentials, path, query or fragment. */
const ORIGIN_PATTERN = /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d{1,5})?\/?$/i;

export function resolveApiOrigin(input: EnvironmentInput): string {
  const useAndroidUrl =
    input.isDevelopment && input.platform === 'android' && !!input.androidApiUrl?.trim();
  const name = useAndroidUrl ? 'EXPO_PUBLIC_API_URL_ANDROID' : 'EXPO_PUBLIC_API_URL';
  const value = (useAndroidUrl ? input.androidApiUrl : input.apiUrl)?.trim();

  if (!value) {
    throw new EnvironmentError(`${name} is not set. See apps/mobile/README.md.`);
  }

  const match = ORIGIN_PATTERN.exec(value);
  if (!match) {
    throw new EnvironmentError(
      `${name} must be an origin such as http://192.168.1.20:3000, without a path.`,
    );
  }
  if (!input.isDevelopment && match[1]?.toLowerCase() !== 'https') {
    throw new EnvironmentError(`${name} must use https:// outside development.`);
  }

  return value.replace(/\/$/, '');
}

/**
 * On an Android emulator or phone, localhost is the device itself. It only
 * reaches the computer after `adb reverse`, so this is a hint and not an error.
 */
export function isAndroidLoopback(origin: string, platform: string): boolean {
  return platform === 'android' && /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/i.test(origin);
}

/** Read on first use, so screens that need no API work without configuration. */
export function getApiOrigin(): string {
  // Expo inlines these only when written as static `process.env.NAME` access.
  return resolveApiOrigin({
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    androidApiUrl: process.env.EXPO_PUBLIC_API_URL_ANDROID,
    platform: Platform.OS,
    isDevelopment: __DEV__,
  });
}

/** Reports configuration mistakes early, in development only. */
export function warnAboutEnvironment(): void {
  if (!__DEV__) return;
  try {
    if (isAndroidLoopback(getApiOrigin(), Platform.OS)) {
      console.warn(
        'The API URL points to localhost, which is this Android device. Set EXPO_PUBLIC_API_URL_ANDROID; see apps/mobile/README.md.',
      );
    }
  } catch (error) {
    console.warn(error instanceof Error ? error.message : String(error));
  }
}
