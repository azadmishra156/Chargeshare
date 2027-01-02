import type { ConfigContext, ExpoConfig } from 'expo/config';
import appJson from './app.json';

/** Adds an Android Maps SDK key only at native config time; it is never stored in app.json. */
export default ({ config }: ConfigContext): ExpoConfig => {
  const apiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  const plugins = [...(config.plugins ?? [])];

  plugins.push('./plugins/with-short-cmake-staging');

  if (apiKey) {
    plugins.push(['react-native-maps', { androidGoogleMapsApiKey: apiKey }]);
  }

  return {
    ...config,
    name: config.name ?? appJson.expo.name,
    slug: config.slug ?? appJson.expo.slug,
    plugins,
  };
};
