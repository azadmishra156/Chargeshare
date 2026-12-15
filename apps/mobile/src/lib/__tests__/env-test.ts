import { isAndroidLoopback, resolveApiOrigin, type EnvironmentInput } from '../env';

const base: EnvironmentInput = {
  apiUrl: 'http://localhost:3000',
  androidApiUrl: 'http://10.0.2.2:3000',
  platform: 'ios',
  isDevelopment: true,
};

const resolve = (changes: Partial<EnvironmentInput> = {}) =>
  resolveApiOrigin({ ...base, ...changes });

describe('resolveApiOrigin', () => {
  it('uses the Android address only on Android in development', () => {
    expect(resolve()).toBe('http://localhost:3000');
    expect(resolve({ platform: 'android' })).toBe('http://10.0.2.2:3000');
    expect(
      resolve({ platform: 'android', isDevelopment: false, apiUrl: 'https://api.example.test' }),
    ).toBe('https://api.example.test');
  });

  it('falls back to the general address when the Android one is empty', () => {
    expect(resolve({ platform: 'android', androidApiUrl: ' ' })).toBe('http://localhost:3000');
  });

  it('removes spaces and a trailing slash', () => {
    expect(resolve({ apiUrl: ' http://192.168.1.20:3000/ ' })).toBe('http://192.168.1.20:3000');
  });

  it.each([undefined, '', '  '])('names the variable when it is %p', (apiUrl) => {
    expect(() => resolve({ apiUrl })).toThrow('EXPO_PUBLIC_API_URL is not set');
  });

  it.each([
    'localhost:3000',
    'ftp://example.test',
    'http://example.test/v1',
    'http://user:secret@example.test',
    'http://example.test?x=1',
  ])('rejects %s', (apiUrl) => {
    expect(() => resolve({ apiUrl })).toThrow('must be an origin');
  });

  it('requires https outside development', () => {
    expect(() => resolve({ isDevelopment: false, apiUrl: 'http://api.example.test' })).toThrow(
      'must use https://',
    );
  });
});

it('recognises localhost on Android', () => {
  expect(isAndroidLoopback('http://localhost:3000', 'android')).toBe(true);
  expect(isAndroidLoopback('http://127.0.0.1', 'android')).toBe(true);
  expect(isAndroidLoopback('http://localhost:3000', 'ios')).toBe(false);
  expect(isAndroidLoopback('http://10.0.2.2:3000', 'android')).toBe(false);
});
