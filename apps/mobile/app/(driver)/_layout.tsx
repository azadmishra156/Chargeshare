import { Stack } from 'expo-router';

import { colors } from '@/theme';

/**
 * Screens for signed-in drivers. There is no access control yet: M9.2 adds it
 * here, based on the restored session. Keep private data out until then.
 */
export default function DriverLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
    />
  );
}
