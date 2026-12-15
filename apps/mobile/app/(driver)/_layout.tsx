import { Redirect, Stack } from 'expo-router';

import { useAuthStore } from '@/store/auth-store';
import { colors } from '@/theme';

export const unstable_settings = {
  // Where a driver lands after signing in: the root layout redirects to this group.
  initialRouteName: 'home',
};

/**
 * Screens for signed-in drivers. The root layout already closes this group
 * without a session; this check is a second line, so that no driver screen
 * renders even for a moment after the session ends. The API checks every
 * request on its own as well.
 */
export default function DriverLayout() {
  const status = useAuthStore((state) => state.status);

  if (status !== 'signedIn') return <Redirect href="/welcome" />;

  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
    />
  );
}
