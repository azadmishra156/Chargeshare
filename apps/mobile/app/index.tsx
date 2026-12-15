import { Redirect } from 'expo-router';

import { BrandMark } from '@/components/brand-mark';
import { LoadingIndicator } from '@/components/loading-indicator';
import { ScreenContainer } from '@/components/screen-container';
import { useAppStore } from '@/store/app-store';

/** Shown while the startup tasks run. M9.2 decides here where to go next. */
export default function StartupScreen() {
  const isReady = useAppStore((state) => state.isReady);

  if (isReady) return <Redirect href="/welcome" />;

  return (
    <ScreenContainer centered>
      <BrandMark />
      <LoadingIndicator label="Getting things ready" />
    </ScreenContainer>
  );
}
