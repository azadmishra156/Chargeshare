import * as Location from 'expo-location';
import { AppState, Linking } from 'react-native';

export interface DriverLocation {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

export class LocationAccessError extends Error {
  override name = 'LocationAccessError';
  constructor(message: string, readonly canOpenSettings = false) {
    super(message);
  }
}

/** One foreground update, with a deadline even if native subscription setup stalls. */
function watchOnePosition(): Promise<Location.LocationObject> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let subscription: Location.LocationSubscription | undefined;
    const finish = (position?: Location.LocationObject) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      appState.remove();
      subscription?.remove();
      if (position) resolve(position);
      else reject(new Error('location_watch_unavailable'));
    };
    const timer = setTimeout(() => finish(), 10_000);
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') finish();
    });
    if (AppState.currentState !== 'active') { finish(); return; }
    void Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 1_000, distanceInterval: 0 },
      (position) => finish(position),
      () => finish(),
    ).then((watch) => {
      if (settled) watch.remove();
      else subscription = watch;
    }).catch(() => finish());
  });
}

/** Reads a single foreground fix. The app never subscribes to background updates. */
export async function getDriverLocation(): Promise<DriverLocation> {
  if (!(await Location.hasServicesEnabledAsync())) {
    throw new LocationAccessError('Turn on Location Services, then try again.');
  }

  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (!permission.granted) {
    throw new LocationAccessError(
      permission.canAskAgain
        ? 'Location permission is needed to find nearby chargers.'
        : 'Location access is disabled for ChargeShare. Enable it in Settings to find nearby chargers.',
      !permission.canAskAgain,
    );
  }

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('location_timeout')), 15_000);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'location_timeout') {
      try {
        let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
        const cached = await Promise.race([
          Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 2_000 }),
          new Promise<null>((resolve) => { fallbackTimer = setTimeout(() => resolve(null), 2_000); }),
        ]).finally(() => { if (fallbackTimer) clearTimeout(fallbackTimer); });
        if (cached && Date.now() - cached.timestamp >= 0 && Date.now() - cached.timestamp <= 60_000 &&
            cached.coords.accuracy != null && cached.coords.accuracy >= 0 && cached.coords.accuracy <= 2_000) {
          return { latitude: cached.coords.latitude, longitude: cached.coords.longitude, accuracy: cached.coords.accuracy };
        }
      } catch {
        // Report the original timeout if the cached fix is unavailable.
      }
      try {
        const position = await watchOnePosition();
        return { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy };
      } catch {
        // The foreground watch also failed or timed out.
      }
      throw new LocationAccessError('Getting your location timed out. Check GPS and try again.');
    }
    throw new LocationAccessError('Could not get your location. Check GPS and try again.');
  }
}

export function openLocationSettings(): Promise<void> {
  return Linking.openSettings();
}
