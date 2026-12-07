import { renderHook, act } from '@testing-library/react-native';
import type { Decision, PendingDecision, Track } from '../../src/types';

// useReviseDecision on its own, with SiftContext and the music provider
// stubbed: what it asks of each, and what it sends.
const track = (id: string): Track => ({
  id,
  name: id,
  artist: 'A',
  album: 'B',
  duration: 200,
  playCount: 1,
  dateAdded: '2020-01-01T00:00:00.000Z',
});

const mockSift = {
  state: {
    kept: [] as Track[],
    removed: [] as Track[],
    skipped: [] as Track[],
    pending: null as PendingDecision | null,
  },
  dispatch: jest.fn(),
};
const mockProvider = {
  restoreTrack: jest.fn((_track: Track) => Promise.resolve(true)),
  unkeepTrack: jest.fn((_track: Track) => Promise.resolve(true)),
};

jest.mock('../../src/context/SiftContext', () => ({ useSift: () => mockSift }));
jest.mock('../../src/hooks/useMusicProvider', () => ({ useMusicProvider: () => mockProvider }));

import { useReviseDecision } from '../../src/hooks/useReviseDecision';

beforeEach(() => {
  jest.clearAllMocks();
  mockSift.state = { kept: [], removed: [], skipped: [], pending: null };
});

async function revise(t: Track, decision: Decision, send = jest.fn()) {
  const { result } = await renderHook(() => useReviseDecision(send));
  let changed: boolean | undefined;
  await act(async () => {
    changed = await result.current(t, decision);
  });
  return { changed, send };
}

test('a sent Skip changed to Keep takes nothing back, and goes out stamped now', async () => {
  mockSift.state.skipped = [track('s')];
  const now = jest.spyOn(Date, 'now').mockReturnValue(2_000_000_000_000);
  try {
    const { changed, send } = await revise(track('s'), 'keep');
    expect(changed).toBe(true);
    expect(mockProvider.restoreTrack).not.toHaveBeenCalled();
    expect(mockProvider.unkeepTrack).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith({ trackId: 's', decision: 'keep', at: 2_000_000_000_000 });
  } finally {
    now.mockRestore();
  }
});

test("a Keep that can't be taken out of the ledger changes nothing", async () => {
  mockSift.state.kept = [track('k')];
  mockProvider.unkeepTrack.mockResolvedValueOnce(false);
  const { changed, send } = await revise(track('k'), 'remove');
  expect(changed).toBe(false);
  expect(mockProvider.unkeepTrack).toHaveBeenCalledWith(track('k'));
  expect(mockProvider.restoreTrack).not.toHaveBeenCalled();
  expect(mockSift.dispatch).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
