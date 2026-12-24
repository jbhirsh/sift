import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useMusicProvider } from './useMusicProvider';

/**
 * Retry failed removals (#151) when Sift or Done opens and on foreground. Success retries others;
 * nothing failed returns at once.
 */
export function useRemovalRetry(): void {
  // Stable: it reads the removal state when it runs, not when it was made.
  const { retryFailedRemovals } = useMusicProvider();
  useEffect(() => {
    void retryFailedRemovals();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void retryFailedRemovals();
    });
    return () => subscription.remove();
  }, [retryFailedRemovals]);
}
