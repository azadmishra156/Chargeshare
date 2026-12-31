import * as SecureStore from 'expo-secure-store';

/** The only place where the refresh token is kept between app launches. */
export interface RefreshTokenStorage {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
  getLogoutIntents(): Promise<string[]>;
  setLogoutIntents(tokens: string[]): Promise<void>;
}

const KEY = 'chargeshare.refreshToken';
const INTENTS_KEY = 'chargeshare.logoutIntents';

const options: SecureStore.SecureStoreOptions = {
  // Never restored from a backup onto another device. On Android, the
  // expo-secure-store config plugin keeps it out of backups as well.
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** Keychain on iOS, Keystore-encrypted storage on Android. */
export const refreshTokenStorage: RefreshTokenStorage = {
  get: () => SecureStore.getItemAsync(KEY, options),
  set: (token) => SecureStore.setItemAsync(KEY, token, options),
  clear: () => SecureStore.deleteItemAsync(KEY, options),
  async getLogoutIntents() {
    const value = await SecureStore.getItemAsync(INTENTS_KEY, options);
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || !parsed.every((token) => typeof token === 'string')) {
      throw new Error('Invalid logout intent');
    }
    return parsed;
  },
  setLogoutIntents: (tokens) => SecureStore.setItemAsync(INTENTS_KEY, JSON.stringify(tokens), options),
};
