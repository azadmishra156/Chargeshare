import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppStartup } from '@/hooks/use-app-startup';
import { connectQueryFocusToAppState, getQueryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/auth-store';
import { colors } from '@/theme';

// Keeps the native splash until the matching startup screen can replace it.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const status = useAuthStore((state) => state.status);

  useAppStartup();
  useEffect(() => SplashScreen.hide(), []);
  useEffect(connectQueryFocusToAppState, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={getQueryClient()}>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="index" />
          {/*
            Driver screens exist only while a session is valid. When the status
            changes, the closed group's screens are replaced by the other group:
            the welcome screen after sign-out, the driver home after sign-in.
          */}
          <Stack.Protected guard={status === 'signedIn'} redirectTo={status === 'signingOut' ? 'index' : '(auth)'}>
            <Stack.Screen name="(driver)" />
          </Stack.Protected>
          <Stack.Protected guard={status !== 'signedIn' && status !== 'signingOut'} redirectTo="(driver)">
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
          <Stack.Screen name="+not-found" />
        </Stack>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
