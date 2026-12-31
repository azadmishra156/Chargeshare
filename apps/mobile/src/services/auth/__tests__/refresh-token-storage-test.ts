import * as SecureStore from 'expo-secure-store';

import { refreshTokenStorage } from '../refresh-token-storage';

jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void values.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void values.delete(key)),
  };
});

it('keeps the token in SecureStore, on this device only, until it is cleared', async () => {
  expect(await refreshTokenStorage.get()).toBeNull();

  await refreshTokenStorage.set('token');
  expect(await refreshTokenStorage.get()).toBe('token');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('chargeshare.refreshToken', 'token', {
    keychainAccessible: 'this-device-only',
  });

  await refreshTokenStorage.clear();
  expect(await refreshTokenStorage.get()).toBeNull();
});

it('keeps logout intents separately in SecureStore when the active token is cleared', async () => {
  await refreshTokenStorage.set('token');
  await refreshTokenStorage.setLogoutIntents(['token']);
  await refreshTokenStorage.clear();
  expect(await refreshTokenStorage.get()).toBeNull();
  expect(await refreshTokenStorage.getLogoutIntents()).toEqual(['token']);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('chargeshare.logoutIntents', '["token"]', {
    keychainAccessible: 'this-device-only',
  });
  await refreshTokenStorage.setLogoutIntents([]);
});
