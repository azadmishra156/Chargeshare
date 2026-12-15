import Ionicons from '@react-native-vector-icons/ionicons/fonts/Ionicons.ttf';
import * as Font from 'expo-font';
import { useEffect } from 'react';

import { warnAboutEnvironment } from '@/lib/env';
import { useAppStore } from '@/store/app-store';

/** Work that must finish before the first screen. M9.2 restores the session here. */
async function runStartupTasks(): Promise<void> {
  warnAboutEnvironment();
  await Font.loadAsync({ Ionicons });
}

export function useAppStartup(): void {
  const markReady = useAppStore((state) => state.markReady);

  useEffect(() => {
    runStartupTasks()
      // Missing icons must not keep the driver out of the app.
      .catch((error: unknown) => console.warn('A startup task failed.', error))
      .finally(markReady);
  }, [markReady]);
}
