import { Stack } from 'expo-router';

import { colors } from '@/theme';

export const unstable_settings = {
  // Where a driver lands when the session ends: the root layout redirects to this group.
  initialRouteName: 'welcome',
};

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
    />
  );
}
