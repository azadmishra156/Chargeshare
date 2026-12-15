import { useRouter } from 'expo-router';

/** Goes back, or to the welcome screen when there is no history. */
export function useBackToWelcome(): () => void {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace('/welcome'));
}
