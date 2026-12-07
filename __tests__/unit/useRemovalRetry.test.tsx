import { AppState } from 'react-native';
import { renderHook } from '@testing-library/react-native';

// useRemovalRetry on its own, with the music provider stubbed: it follows
// the retry function the provider hands it.
const mockProvider = { retryFailedRemovals: jest.fn(() => Promise.resolve()) };
jest.mock('../../src/hooks/useMusicProvider', () => ({ useMusicProvider: () => mockProvider }));

import { useRemovalRetry } from '../../src/hooks/useRemovalRetry';

test('a new retry function retries at once, and the app coming back uses it', async () => {
  const listeners: ((state: string) => void)[] = [];
  const remove = jest.fn();
  const add = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener as (state: string) => void);
    return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  const first = mockProvider.retryFailedRemovals;
  try {
    const { rerender } = await renderHook(() => useRemovalRetry());
    expect(first).toHaveBeenCalledTimes(1);
    const next = jest.fn(() => Promise.resolve());
    mockProvider.retryFailedRemovals = next;
    await rerender({});
    expect(next).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    listeners.at(-1)?.('active');
    expect(next).toHaveBeenCalledTimes(2);
    expect(first).toHaveBeenCalledTimes(1);
  } finally {
    mockProvider.retryFailedRemovals = first;
    add.mockRestore();
  }
});
