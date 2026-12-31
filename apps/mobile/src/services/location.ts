import * as Location from 'expo-location';
import { Linking } from 'react-native';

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
      throw new LocationAccessError('Getting your location timed out. Check GPS and try again.');
    }
    throw new LocationAccessError('Could not get your location. Check GPS and try again.');
  }
}

export function openLocationSettings(): Promise<void> {
  return Linking.openSettings();
}
