import * as Location from 'expo-location';
import { AppState } from 'react-native';

import { getDriverLocation, LocationAccessError } from '@/services/location';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  PermissionStatus: { UNDETERMINED: 'undetermined', GRANTED: 'granted', DENIED: 'denied' },
  hasServicesEnabledAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));

const location = jest.mocked(Location);

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  location.watchPositionAsync.mockRejectedValue(new Error('watch unavailable'));
});

describe('foreground driver location', () => {
  it('requests foreground permission and returns one device fix', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getForegroundPermissionsAsync.mockResolvedValue({
      granted: false, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.UNDETERMINED,
    });
    location.requestForegroundPermissionsAsync.mockResolvedValue({
      granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
    });
    location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 18.52, longitude: 73.85, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
      timestamp: 1,
    });

    await expect(getDriverLocation()).resolves.toEqual({ latitude: 18.52, longitude: 73.85, accuracy: 20 });
    expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  });

  it('does not prompt again when permission is permanently denied', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getForegroundPermissionsAsync.mockResolvedValue({
      granted: false, canAskAgain: false, expires: 'never', status: Location.PermissionStatus.DENIED,
    });

    await expect(getDriverLocation()).rejects.toMatchObject({
      name: 'LocationAccessError', canOpenSettings: true,
    });
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('reports disabled location services without requesting permission', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(false);
    await expect(getDriverLocation()).rejects.toBeInstanceOf(LocationAccessError);
    expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it.each([true, false])('uses a cached fix only if it is recent (recent=%s)', async (recent) => {
    jest.useFakeTimers();
    try {
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      location.getForegroundPermissionsAsync.mockResolvedValue({
        granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
      });
      location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
      location.getLastKnownPositionAsync.mockImplementation(async () => ({
        coords: { latitude: 18.52, longitude: 73.85, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
        timestamp: Date.now() - (recent ? 1_000 : 61_000),
      }));
      const result = getDriverLocation();
      const assertion = recent
        ? expect(result).resolves.toMatchObject({ latitude: 18.52, longitude: 73.85 })
        : expect(result).rejects.toThrow('Getting your location timed out');
      await jest.advanceTimersByTimeAsync(15_000);
      await assertion;
    } finally { jest.useRealTimers(); }
  });

  it('removes the foreground watch after the first fix, even when subscription setup resolves later', async () => {
    jest.useFakeTimers();
    try {
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      location.getForegroundPermissionsAsync.mockResolvedValue({
        granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
      });
      location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
      location.getLastKnownPositionAsync.mockResolvedValue(null);
      const remove = jest.fn();
      let finishSetup!: (subscription: Location.LocationSubscription) => void;
      let emit!: Location.LocationCallback;
      location.watchPositionAsync.mockImplementation((_options, callback) => {
        emit = callback;
        return new Promise((resolve) => { finishSetup = resolve; });
      });
      const result = getDriverLocation();
      await jest.advanceTimersByTimeAsync(15_000);
      emit({ coords: { latitude: 23.26, longitude: 77.41, accuracy: 25, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
      finishSetup({ remove });
      await expect(result).resolves.toMatchObject({ latitude: 23.26 });
      await Promise.resolve();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it('removes a foreground watch when its deadline expires', async () => {
    jest.useFakeTimers();
    try {
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      location.getForegroundPermissionsAsync.mockResolvedValue({
        granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
      });
      location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
      location.getLastKnownPositionAsync.mockResolvedValue(null);
      const remove = jest.fn();
      location.watchPositionAsync.mockResolvedValue({ remove });
      const result = getDriverLocation();
      const assertion = expect(result).rejects.toThrow('Getting your location timed out');
      await jest.advanceTimersByTimeAsync(25_000);
      await assertion;
      expect(remove).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it('removes the watch when the app leaves the foreground', async () => {
    jest.useFakeTimers();
    const stateListener = jest.spyOn(AppState, 'addEventListener');
    try {
      let onChange!: (state: string) => void;
      stateListener.mockImplementation((_type, callback) => {
        onChange = callback as (state: string) => void;
        return { remove: jest.fn() };
      });
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      location.getForegroundPermissionsAsync.mockResolvedValue({
        granted: true, canAskAgain: true, expires: 'never', status: Location.PermissionStatus.GRANTED,
      });
      location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
      location.getLastKnownPositionAsync.mockResolvedValue(null);
      const remove = jest.fn();
      location.watchPositionAsync.mockResolvedValue({ remove });
      const result = getDriverLocation();
      const assertion = expect(result).rejects.toThrow('Getting your location timed out');
      await jest.advanceTimersByTimeAsync(15_000);
      onChange('background');
      await assertion;
      expect(remove).toHaveBeenCalledTimes(1);
    } finally { stateListener.mockRestore(); jest.useRealTimers(); }
  });
});
