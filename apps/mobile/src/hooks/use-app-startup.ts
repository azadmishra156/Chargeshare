import Ionicons from '@react-native-vector-icons/ionicons/fonts/Ionicons.ttf';
import * as Font from 'expo-font';
import { useEffect } from 'react';

import { warnAboutEnvironment } from '@/lib/env';
import { restoreDriverSession } from '@/services/auth/driver-auth';
import { useAppStore } from '@/store/app-store';

async function loadFonts(): Promise<void> {
  try {
    await Font.loadAsync({ Ionicons });
  } catch (error) {
    // Missing icons must not keep the driver out of the app.
    console.warn('The icon font could not be loaded.', error);
  }
}

/** Work that must finish before the first screen: fonts, and the saved session. */
async function runStartupTasks(): Promise<void> {
  warnAboutEnvironment();
  await Promise.all([loadFonts(), restoreDriverSession()]);
}

export function useAppStartup(): void {
  const markReady = useAppStore((state) => state.markReady);

  useEffect(() => {
    void runStartupTasks().finally(markReady);
  }, [markReady]);
}
