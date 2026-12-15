import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppStartup } from '@/hooks/use-app-startup';
import { connectQueryFocusToAppState, createQueryClient } from '@/lib/query-client';
import { colors } from '@/theme';

// Keeps the native splash until the matching startup screen can replace it.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient);

  useAppStartup();
  useEffect(() => SplashScreen.hide(), []);
  useEffect(connectQueryFocusToAppState, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
          }}
        />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
