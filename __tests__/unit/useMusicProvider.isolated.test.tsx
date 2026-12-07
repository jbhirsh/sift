import { renderHook, act } from '@testing-library/react-native';
import * as Sentry from '@sentry/react-native';
import {
  useMusicProvider,
  KEPT_SAVE_SETTLE_MS,
  resetKeptSaves,
  resetRemovalRetries,
} from '../../src/hooks/useMusicProvider';
import type { SiftState } from '../../src/context/SiftContext';
import type { MusicProviderService } from '../../src/services/MusicProviderInterface';
import {
  forgetRemovals,
  loadHistory,
  logRemoval,
  removeFromHistory,
} from '../../src/services/RemovalHistoryStore';
import { loadReviewedIds } from '../../src/services/ReviewedLedgerStore';
import { APPLE_REMOVED_PLAYLIST } from '../../src/utils/libraryRemovals';
import { importSiftedKeeps } from '../../src/services/SiftedImport';
import { deletedInMusicCount } from '../../src/services/DeletedInMusic';
import { NO_FILTER, type MusicProvider, type RemovalRecord, type Track } from '../../src/types';

// Companion to useMusicProvider.test.tsx, with stand-ins for the provider ref
// and SiftContext that a test sets (and swaps between renders): each
// callback reaches the provider and state of the render it's called from,
// not a stale one (its useCallback dependencies); what each reports to
// Sentry; and the provider-agnostic paths Apple Music doesn't take (a
// provider whose Remove edits the playlist or library rather than
// collecting songs in "Sift — Removed").

jest.mock('@sentry/react-native', () => ({
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
}));

jest.mock('../../src/services/RemovalHistoryStore', () => ({
  logRemoval: jest.fn(() => Promise.resolve()),
  loadHistory: jest.fn(() => Promise.resolve([])),
  removeFromHistory: jest.fn(() => Promise.resolve()),
  forgetRemovals: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/services/ReviewedLedgerStore', () => ({
  loadReviewedIds: jest.fn(() => Promise.resolve(new Set())),
  markReviewed: jest.fn(() => Promise.resolve()),
  unmarkReviewed: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native/Libraries/Alert/Alert', () => ({
  __esModule: true,
  default: { alert: jest.fn() },
}));

jest.mock('../../src/services/SiftedImport', () => ({
  importSiftedKeeps: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/services/DeletedInMusic', () => ({
  deletedInMusicCount: jest.fn(() => Promise.resolve(0)),
}));

let mockRef: { current: MusicProviderService };
let mockSift: { state: SiftState; dispatch: jest.Mock };

jest.mock('../../src/context/MusicProviderContext', () => ({
  useMusicProviderService: () => mockRef,
}));

jest.mock('../../src/context/SiftContext', () => ({
  useSift: () => mockSift,
}));

const track: Track = {
  id: 't1',
  name: 'Song',
  artist: 'Artist',
  album: 'Album',
  duration: 200,
  playCount: 1,
  dateAdded: '2020-01-01T00:00:00.000Z',
};

function makeProvider(): MusicProviderService {
  return {
    isAuthorized: jest.fn().mockResolvedValue(true),
    requestAuthorization: jest.fn().mockResolvedValue(true),
    loadLibrary: jest.fn().mockResolvedValue([]),
    loadPlaylists: jest.fn().mockResolvedValue([]),
    play: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    resume: jest.fn().mockResolvedValue(undefined),
    seek: jest.fn(),
    previewOffset: jest.fn().mockResolvedValue(5),
    getPlaybackState: jest.fn().mockReturnValue({ position: 30, isPlaying: true }),
    removeFromLibrary: jest.fn().mockResolvedValue(undefined),
    removeFromPlaylist: jest.fn().mockResolvedValue(1),
    addToLibrary: jest.fn().mockResolvedValue(undefined),
    addToPlaylist: jest.fn().mockResolvedValue(undefined),
    restoreRemoved: jest.fn().mockResolvedValue(1),
    removalLanded: jest.fn().mockResolvedValue(false),
    warmSongCache: jest.fn().mockResolvedValue(2),
    loadCancelled: jest.fn(),
  } as unknown as MusicProviderService;
}

function makeState(overrides: Partial<SiftState> = {}): SiftState {
  return {
    source: { type: 'library' },
    activeSource: null,
    provider: 'apple-music',
    tracks: [track],
    cursor: 0,
    isPlaying: false,
    failedRemovalIds: [],
    removed: [],
    sortOrder: 'least-played',
    filter: NO_FILTER,
    ...overrides,
  } as unknown as SiftState;
}

type Hook = ReturnType<typeof useMusicProvider>;

/**
 * Render with provider A, then swap in provider B (a new ref) and a new
 * dispatch, and return the hook as the second render left it.
 */
async function swapped(state: Partial<SiftState> = {}) {
  const a = makeProvider();
  const b = makeProvider();
  mockRef = { current: a };
  mockSift = { state: makeState(state), dispatch: jest.fn() };
  const { result, rerender } = await renderHook(() => useMusicProvider());
  mockRef = { current: b };
  mockSift = { state: makeState(state), dispatch: jest.fn() };
  await rerender({});
  return { a, b, hook: (): Hook => result.current, dispatch: mockSift.dispatch };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadHistory).mockResolvedValue([]);
  jest.mocked(loadReviewedIds).mockResolvedValue(new Set());
  resetRemovalRetries();
  resetKeptSaves();
});

describe('useMusicProvider: callbacks follow the current provider', () => {
  it('isAuthorized', async () => {
    const { a, b, hook } = await swapped();
    await hook().isAuthorized();
    expect(b.isAuthorized).toHaveBeenCalled();
    expect(a.isAuthorized).not.toHaveBeenCalled();
  });

  it('authorize', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      await hook().authorize();
    });
    expect(b.requestAuthorization).toHaveBeenCalled();
    expect(a.requestAuthorization).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', status: 'connected' });
  });

  it('ensureAccess', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      await hook().ensureAccess();
    });
    expect(b.isAuthorized).toHaveBeenCalled();
    expect(a.isAuthorized).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CONNECTION_STATUS', status: 'connected' });
  });

  it('play', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      await hook().play('t1');
    });
    expect(b.play).toHaveBeenCalledWith('t1', undefined);
    expect(a.play).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_IS_PLAYING', isPlaying: true });
  });

  it('pause and stop', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      await hook().pause();
    });
    expect(b.pause).toHaveBeenCalledTimes(1);
    await act(async () => {
      await hook().stop();
    });
    expect(b.pause).toHaveBeenCalledTimes(2);
    expect(a.pause).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_PLAYBACK_POSITION', position: 0 });
  });

  it('resume', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      await hook().resume();
    });
    expect(b.resume).toHaveBeenCalled();
    expect(a.resume).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_IS_PLAYING', isPlaying: true });
  });

  it('seek', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      hook().seek(12);
    });
    expect(b.seek).toHaveBeenCalledWith(12);
    expect(a.seek).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_PLAYBACK_POSITION', position: 12 });
  });

  it('previewOffset', async () => {
    const { a, b, hook } = await swapped();
    await expect(hook().previewOffset('t1')).resolves.toBe(5);
    expect(b.previewOffset).toHaveBeenCalledWith('t1');
    expect(a.previewOffset).not.toHaveBeenCalled();
  });

  it('skipForward and skipBackward', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      hook().skipForward();
    });
    expect(b.seek).toHaveBeenLastCalledWith(45);
    await act(async () => {
      hook().skipBackward();
    });
    expect(b.seek).toHaveBeenLastCalledWith(15);
    expect(a.getPlaybackState).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_PLAYBACK_POSITION', position: 15 });
  });

  it('skipForward reads the current tracks and cursor', async () => {
    mockRef = { current: makeProvider() };
    mockSift = { state: makeState({ tracks: [] }), dispatch: jest.fn() };
    const { result, rerender } = await renderHook(() => useMusicProvider());
    mockSift = {
      state: makeState({ tracks: [track, { ...track, id: 't2', duration: 40 }], cursor: 1 }),
      dispatch: mockSift.dispatch,
    };
    await rerender({});
    await act(async () => {
      result.current.skipForward();
    });
    expect(mockRef.current.seek).toHaveBeenCalledWith(40);
  });

  it('loadPlaylists', async () => {
    const { a, b, hook } = await swapped();
    await hook().loadPlaylists();
    expect(b.loadPlaylists).toHaveBeenCalled();
    expect(a.loadPlaylists).not.toHaveBeenCalled();
  });

  it('cancelLoad', async () => {
    const { a, b, hook, dispatch } = await swapped();
    await act(async () => {
      hook().cancelLoad();
    });
    expect(b.loadCancelled).toHaveBeenCalled();
    expect(a.loadCancelled).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: 'CANCEL_LOAD' });
  });

  it('retryFailedRemovals', async () => {
    const { a, b, hook, dispatch } = await swapped({
      failedRemovalIds: ['t1'],
      removed: [track],
    });
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(b.removeFromLibrary).toHaveBeenCalledWith(['t1']);
    expect(a.removeFromLibrary).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({
      type: 'CLEAR_REMOVAL_FAILURE',
      trackId: 't1',
      error: 'Song',
    });
  });

  it('removeTrack', async () => {
    const { a, b, hook } = await swapped();
    await act(async () => {
      await hook().removeTrack(track);
    });
    expect(b.removeFromLibrary).toHaveBeenCalledWith(['t1']);
    expect(a.removeFromLibrary).not.toHaveBeenCalled();
  });

  it('rememberSiftedKeeps', async () => {
    const { b, hook } = await swapped();
    const source = { type: 'library' } as const;
    await hook().rememberSiftedKeeps(source);
    expect(importSiftedKeeps).toHaveBeenCalledWith(b, 'apple-music', source);
  });

  it('deletedInMusic', async () => {
    const { b, hook } = await swapped();
    await hook().deletedInMusic();
    expect(deletedInMusicCount).toHaveBeenCalledWith(b, 'apple-music');
  });

  it('warmCache', async () => {
    const { a, b, hook } = await swapped();
    await hook().warmCache(['t1', 't2']);
    expect(b.warmSongCache).toHaveBeenCalledWith(['t1', 't2'], undefined);
    expect(a.warmSongCache).not.toHaveBeenCalled();
  });
});

describe('useMusicProvider: playback breadcrumbs', () => {
  it.each([
    ['play', 'Play failed: Error: boom'],
    ['pause', 'Pause failed: Error: boom'],
    ['resume', 'Resume failed: Error: boom'],
  ] as const)('%s failing leaves a warning breadcrumb', async (method, message) => {
    const p = makeProvider();
    (p[method] as jest.Mock).mockRejectedValue(new Error('boom'));
    mockRef = { current: p };
    mockSift = { state: makeState(), dispatch: jest.fn() };
    const { result } = await renderHook(() => useMusicProvider());
    await act(async () => {
      await (result.current[method] as (id?: string) => Promise<void>)('t1');
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'playback',
      message,
      level: 'warning',
    });
    // A failed pause or resume leaves the playing state alone.
    if (method !== 'play') {
      expect(mockSift.dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'SET_IS_PLAYING' }),
      );
    }
  });
});

// A provider whose Remove takes the song out of the playlist or library.
const OTHER = 'other' as MusicProvider;
const playlist = { type: 'playlist', playlist: { id: 'p1', name: 'Mix', trackCount: 3 } } as const;
const song = (id: string): Track => ({ ...track, id, name: `Song ${id}` });

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function rendered(state: Partial<SiftState> = {}, provider = makeProvider()) {
  mockRef = { current: provider };
  mockSift = { state: makeState(state), dispatch: jest.fn() };
  const view = await renderHook(() => useMusicProvider());
  return { provider, dispatch: mockSift.dispatch, hook: () => view.result.current, view };
}

const record = (
  id: string,
  source: RemovalRecord['source'],
  provider: MusicProvider = OTHER,
): RemovalRecord => ({ track: song(id), source, provider, removedAt: '2026-01-01T00:00:00.000Z' });

const loaded = (dispatch: jest.Mock) =>
  dispatch.mock.calls
    .map(([a]) => a)
    .filter((a) => a.type === 'LOAD_TRACKS')
    .map((a) => a.tracks.map((t: Track) => t.id));

describe('useMusicProvider: access and loading', () => {
  it("ensureAccess for a load that's no longer wanted says nothing and is false", async () => {
    const p = makeProvider();
    (p.isAuthorized as jest.Mock).mockResolvedValue(false);
    (p.requestAuthorization as jest.Mock).mockResolvedValue(false);
    const { hook, dispatch } = await rendered({}, p);
    let granted: boolean | undefined;
    await act(async () => {
      granted = await hook().ensureAccess(() => false);
    });
    expect(granted).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a second load while one runs is skipped, with a debug breadcrumb', async () => {
    const p = makeProvider();
    const access = deferred<boolean>();
    (p.isAuthorized as jest.Mock).mockReturnValue(access.promise);
    const { hook } = await rendered({}, p);
    let first: Promise<void> | undefined;
    await act(async () => {
      first = hook().loadTracks();
      await hook().loadTracks();
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'music-provider',
      message: 'loadTracks skipped — already in progress',
      level: 'debug',
    });
    await act(async () => {
      access.resolve(true);
      await first;
    });
  });

  it("a playlist load from a provider that can't load playlists fails, saying why", async () => {
    const p = makeProvider();
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await hook().loadTracks();
    });
    expect(Sentry.captureException).toHaveBeenCalledWith(
      new Error('This provider does not support playlist loading'),
      { tags: { flow: 'load-tracks' } },
    );
  });

  it.each([
    [{ type: 'library' } as const, 'Loaded 2 tracks from the library'],
    [playlist, 'Loaded 2 tracks from a playlist'],
  ])('leaves a breadcrumb of what it loaded (%j)', async (source, message) => {
    const p = makeProvider();
    (p.loadLibrary as jest.Mock).mockResolvedValue([song('a'), song('b')]);
    Object.assign(p, { loadPlaylistTracks: jest.fn().mockResolvedValue([song('a'), song('b')]) });
    const { hook } = await rendered({ source }, p);
    await act(async () => {
      await hook().loadTracks();
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'music-provider',
      message,
      level: 'info',
    });
  });

  it("an empty library under Plays and Added limits is empty, not the limits' doing", async () => {
    const { hook, dispatch } = await rendered({ filter: { maxPlays: 5, addedYearsAgo: null } });
    await act(async () => {
      await hook().loadTracks();
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'SET_LOAD_ERROR',
      error: 'Your library has no tracks to sift.',
    });
  });

  it("a playlist sift leaves out only that playlist's earlier removals, for a provider that doesn't collect them", async () => {
    const p = makeProvider();
    Object.assign(p, {
      loadPlaylistTracks: jest.fn().mockResolvedValue([song('1'), song('2'), song('3')]),
    });
    jest
      .mocked(loadHistory)
      .mockResolvedValue([
        record('1', playlist),
        record('2', { type: 'library' }),
        record('3', { type: 'playlist', playlist: { id: 'p2', name: 'Other', trackCount: 1 } }),
      ]);
    const { hook, dispatch } = await rendered({ source: playlist, provider: OTHER }, p);
    await act(async () => {
      await hook().loadTracks();
    });
    expect(loaded(dispatch)).toEqual([['2', '3']]);
  });

  it("a library sift doesn't leave out earlier removals, for a provider that doesn't collect them", async () => {
    const p = makeProvider();
    (p.loadLibrary as jest.Mock).mockResolvedValue([song('1'), song('2')]);
    jest.mocked(loadHistory).mockResolvedValue([record('1', { type: 'library' })]);
    const { hook, dispatch } = await rendered({ provider: OTHER }, p);
    await act(async () => {
      await hook().loadTracks();
    });
    expect(loaded(dispatch)).toEqual([['1', '2']]);
  });
});

describe('useMusicProvider: removals', () => {
  it("a removal for a provider that doesn't collect takes the song out of the playlist, or the library", async () => {
    const p = makeProvider();
    Object.assign(p, { removeFromPlaylist: jest.fn().mockResolvedValue(undefined) });
    const { hook, view } = await rendered({ source: playlist, provider: OTHER }, p);
    await act(async () => {
      await hook().removeTrack(track);
    });
    expect(p.removeFromPlaylist).toHaveBeenCalledWith('p1', ['t1']);
    expect(p.removeFromLibrary).not.toHaveBeenCalled();
    mockSift = { state: makeState({ provider: OTHER }), dispatch: mockSift.dispatch };
    await view.rerender({});
    await act(async () => {
      await hook().removeTrack(track);
    });
    expect(p.removeFromLibrary).toHaveBeenCalledWith(['t1']);
  });

  it("a failed removal for a provider that doesn't collect keeps its record", async () => {
    const p = makeProvider();
    (p.removeFromLibrary as jest.Mock).mockRejectedValue(new Error('boom'));
    const { hook, dispatch } = await rendered({ provider: OTHER }, p);
    await act(async () => {
      await hook().removeTrack(track);
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'ADD_REMOVAL_ERROR',
      error: 'Song',
      failedRemovalId: 't1',
    });
    expect(removeFromHistory).not.toHaveBeenCalled();
  });

  it('a removal that failed to log no longer holds up a later restore', async () => {
    jest.mocked(logRemoval).mockRejectedValueOnce(new Error('disk full'));
    const { hook } = await rendered();
    await act(async () => {
      await expect(hook().removeTrack(track)).rejects.toThrow('disk full');
    });
    let restored: boolean | undefined;
    await act(async () => {
      restored = await hook().restoreTrack(track);
    });
    expect(restored).toBe(true);
  });

  it("a retry for a provider that doesn't collect takes the song out of the playlist, unlogged", async () => {
    const p = makeProvider();
    Object.assign(p, { removeFromPlaylist: jest.fn().mockResolvedValue(undefined) });
    const { hook, dispatch } = await rendered(
      { source: playlist, provider: OTHER, failedRemovalIds: ['t1'], removed: [track] },
      p,
    );
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(p.removeFromPlaylist).toHaveBeenCalledWith('p1', ['t1']);
    expect(p.removeFromLibrary).not.toHaveBeenCalled();
    expect(logRemoval).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({
      type: 'CLEAR_REMOVAL_FAILURE',
      trackId: 't1',
      error: 'Song',
    });
  });

  it.each([
    ['from a playlist', { source: playlist, provider: OTHER }, 'removeFromPlaylist'],
    ['from the library', {}, 'removeFromLibrary'],
  ] as const)(
    "a Remove the provider can't carry out %s is reported, never counted as done",
    async (_, state, method) => {
      const p = makeProvider();
      Object.assign(p, { [method]: undefined });
      const { hook, dispatch } = await rendered(state, p);
      await act(async () => {
        await hook().removeTrack(track);
      });
      expect(dispatch).toHaveBeenCalledWith({
        type: 'ADD_REMOVAL_ERROR',
        error: 'Song',
        failedRemovalId: 't1',
      });
    },
  );

  it("a library retry for a provider that doesn't collect takes the song out of the library", async () => {
    const p = makeProvider();
    Object.assign(p, { removeFromPlaylist: jest.fn().mockResolvedValue(undefined) });
    const { hook } = await rendered(
      { provider: OTHER, failedRemovalIds: ['t1'], removed: [track] },
      p,
    );
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(p.removeFromLibrary).toHaveBeenCalledWith(['t1']);
    expect(p.removeFromPlaylist).not.toHaveBeenCalled();
  });

  it('a restore waits for the latest removal of the song, not just the first', async () => {
    const p = makeProvider();
    const first = deferred();
    const second = deferred();
    (p.removeFromLibrary as jest.Mock)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    Object.assign(p, { restoreRemoved: jest.fn().mockResolvedValue(1) });
    const { hook } = await rendered({}, p);
    let restore: Promise<boolean> | undefined;
    await act(async () => {
      void hook().removeTrack(track);
      void hook().removeTrack(track);
    });
    await act(async () => {
      first.resolve();
    });
    await act(async () => {
      restore = hook().restoreTrack(track);
    });
    expect(p.restoreRemoved).not.toHaveBeenCalled();
    await act(async () => {
      second.resolve();
      await restore;
    });
    expect(p.restoreRemoved).toHaveBeenCalledWith(['t1']);
  });

  it("a retry with nothing due doesn't turn away another screen's retry", async () => {
    const p = makeProvider();
    mockRef = { current: p };
    mockSift = { state: makeState(), dispatch: jest.fn() };
    const idle = await renderHook(() => useMusicProvider());
    mockSift = {
      state: makeState({ failedRemovalIds: ['t1'], removed: [track] }),
      dispatch: jest.fn(),
    };
    const busy = await renderHook(() => useMusicProvider());
    await act(async () => {
      await Promise.all([
        idle.result.current.retryFailedRemovals(),
        busy.result.current.retryFailedRemovals(),
      ]);
    });
    expect(p.removeFromLibrary).toHaveBeenCalledWith(['t1']);
  });

  it('a retry that fails again leaves a warning breadcrumb', async () => {
    const p = makeProvider();
    (p.removeFromLibrary as jest.Mock).mockRejectedValue(new Error('boom'));
    const { hook } = await rendered({ failedRemovalIds: ['t1'], removed: [track] }, p);
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'music-provider',
      message: 'retryFailedRemovals: t1 still failing (attempt 1 of 3): boom',
      level: 'warning',
    });
  });

  it('a retry skips a song restored while it ran', async () => {
    const p = makeProvider();
    const first = deferred();
    (p.removeFromLibrary as jest.Mock).mockReturnValueOnce(first.promise);
    const t2 = song('t2');
    const { hook, view } = await rendered(
      { failedRemovalIds: ['t1', 't2'], removed: [track, t2] },
      p,
    );
    let retry: Promise<void> | undefined;
    await act(async () => {
      retry = hook().retryFailedRemovals();
    });
    // t2 is restored (no longer removed) but its failure isn't cleared yet.
    mockSift = {
      state: makeState({ failedRemovalIds: ['t1', 't2'], removed: [track] }),
      dispatch: mockSift.dispatch,
    };
    await view.rerender({});
    await act(async () => {
      first.resolve();
      await retry;
    });
    expect(p.removeFromLibrary).toHaveBeenCalledTimes(1);
    expect(p.removeFromLibrary).toHaveBeenCalledWith(['t1']);
  });
});

describe('useMusicProvider: restores', () => {
  it('a collected song still in "Sift — Removed" after the take-out fails to restore, saying so', async () => {
    const p = makeProvider();
    Object.assign(p, { restoreRemoved: jest.fn().mockResolvedValue(0) });
    Object.assign(p, { removalLanded: jest.fn().mockResolvedValue(true) });
    const { hook, dispatch } = await rendered({}, p);
    let restored: boolean | undefined;
    await act(async () => {
      restored = await hook().restoreTrack(track);
    });
    expect(restored).toBe(false);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'ADD_REMOVAL_ERROR',
      error: `Song: Couldn’t take it out of "${APPLE_REMOVED_PLAYLIST}". Try again.`,
    });
  });

  it("a library restore for a provider that doesn't collect adds the song back to the library", async () => {
    const p = makeProvider();
    Object.assign(p, { addToLibrary: jest.fn().mockResolvedValue(undefined) });
    Object.assign(p, { removalLanded: jest.fn().mockResolvedValue(true) });
    const { hook } = await rendered({ provider: OTHER }, p);
    await act(async () => {
      await expect(hook().restoreTrack(track)).resolves.toBe(true);
    });
    expect(p.addToLibrary).toHaveBeenCalledWith(['t1']);
    expect(p.removalLanded).not.toHaveBeenCalled();
    expect(removeFromHistory).toHaveBeenCalledWith('t1', { type: 'library' });
  });

  it.each([
    // Removed from the playlist or library, so the Restore must add it back.
    ['to a playlist', { source: playlist, provider: OTHER }, 'addToPlaylist', true],
    ['to the library', { provider: OTHER }, 'addToLibrary', true],
    // Apple Music: the song isn't in "Sift — Removed" by an id it knows.
    ['out of "Sift — Removed"', {}, 'restoreRemoved', false],
  ] as const)(
    "a Restore the provider can't carry out %s fails, saying so",
    async (_, state, method, landed) => {
      const p = makeProvider();
      (p.removalLanded as jest.Mock).mockResolvedValue(landed);
      Object.assign(p, { [method]: undefined });
      const { hook, dispatch } = await rendered(state, p);
      await act(async () => {
        await expect(hook().restoreTrack(track)).resolves.toBe(false);
      });
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'ADD_REMOVAL_ERROR' }));
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'RESTORE_TRACK', trackId: 't1' });
    },
  );

  it('a song whose restore failed can be retried again', async () => {
    jest.mocked(forgetRemovals).mockRejectedValueOnce(new Error('disk full'));
    const { hook, provider } = await rendered({ failedRemovalIds: ['t1'], removed: [track] });
    await act(async () => {
      await expect(hook().restoreTrack(track)).resolves.toBe(false);
    });
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(provider.removeFromLibrary).toHaveBeenCalledWith(['t1']);
  });

  it('resetRemovalRetries forgets removals and restores under way', async () => {
    const p = makeProvider();
    const hung = deferred();
    (p.removeFromLibrary as jest.Mock).mockReturnValueOnce(hung.promise);
    const { hook } = await rendered({ failedRemovalIds: ['t1'], removed: [track] }, p);
    await act(async () => {
      void hook().removeTrack(track);
      void hook().restoreTrack(track);
    });
    expect(hook().restoreUnderWay('t1')).toBe(true);
    resetRemovalRetries();
    expect(hook().restoreUnderWay('t1')).toBe(false);
    // Neither the restoring song nor the hung removal holds up what's next.
    await act(async () => {
      await hook().retryFailedRemovals();
    });
    expect(p.removeFromLibrary).toHaveBeenCalledTimes(2);
    await act(async () => {
      await expect(hook().restoreTrack(track)).resolves.toBe(true);
    });
    hung.resolve();
  });
});

describe('useMusicProvider: saving kept songs', () => {
  function saving(provider: MusicProviderService) {
    Object.assign(provider, { loadPlaylistTracks: jest.fn().mockResolvedValue([track]) });
    Object.assign(provider, { addToPlaylist: jest.fn().mockResolvedValue(undefined) });
    Object.assign(provider, { createPlaylist: jest.fn().mockResolvedValue('made') });
    jest.mocked(loadReviewedIds).mockResolvedValue(new Set(['t1']));
    return provider;
  }

  it('saves to the "- Sifted" playlist the library already has', async () => {
    const p = saving(makeProvider());
    Object.assign(p, { findPlaylists: jest.fn().mockResolvedValue(['existing']) });
    (p.loadPlaylistTracks as jest.Mock).mockResolvedValueOnce([track]).mockResolvedValueOnce([]);
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await hook().saveKeptPlaylist();
    });
    expect(p.createPlaylist).not.toHaveBeenCalled();
    expect(p.addToPlaylist).toHaveBeenCalledWith('existing', ['t1']);
  });

  it('saves to another "- Sifted" playlist once the one it made is gone', async () => {
    const p = saving(makeProvider());
    const findPlaylists = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(['theirs']);
    Object.assign(p, { findPlaylists });
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await hook().saveKeptPlaylist();
    });
    expect(p.addToPlaylist).toHaveBeenLastCalledWith('made', ['t1']);
    (p.loadPlaylistTracks as jest.Mock).mockResolvedValueOnce([track]).mockResolvedValueOnce([]);
    await act(async () => {
      await hook().saveKeptPlaylist();
    });
    expect(p.addToPlaylist).toHaveBeenLastCalledWith('theirs', ['t1']);
    expect(p.createPlaylist).toHaveBeenCalledTimes(1);
  });

  it("says so when the provider can't read the sifted playlist's songs", async () => {
    const p = saving(makeProvider());
    (p.loadPlaylistTracks as jest.Mock).mockResolvedValueOnce(undefined);
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await expect(hook().saveKeptPlaylist()).rejects.toThrow(
        'This provider does not support playlist loading',
      );
    });
  });

  it('makes the playlist when a provider without a lookup lists no playlists', async () => {
    const p = saving(makeProvider());
    (p.loadPlaylists as jest.Mock).mockResolvedValue(undefined);
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await hook().saveKeptPlaylist();
    });
    expect(p.createPlaylist).toHaveBeenCalledWith('Mix - Sifted');
    expect(p.addToPlaylist).toHaveBeenCalledWith('made', ['t1']);
  });

  it("adds every kept song when the existing playlist's songs can't be read", async () => {
    const p = saving(makeProvider());
    (p.loadPlaylists as jest.Mock).mockResolvedValue([
      { id: 'existing', name: 'Mix - Sifted', trackCount: 1 },
    ]);
    (p.loadPlaylistTracks as jest.Mock)
      .mockResolvedValueOnce([track])
      .mockResolvedValueOnce(undefined);
    const { hook } = await rendered({ source: playlist }, p);
    await act(async () => {
      await hook().saveKeptPlaylist();
    });
    expect(p.addToPlaylist).toHaveBeenCalledWith('existing', ['t1']);
  });

  it('goes ahead once earlier writes have settled, even if one failed, and clears its timer', async () => {
    const setTimer = jest.spyOn(global, 'setTimeout');
    const clearTimer = jest.spyOn(global, 'clearTimeout');
    try {
      const p = saving(makeProvider());
      Object.assign(p, {
        writesSettled: jest.fn().mockRejectedValue(new Error('earlier write failed')),
      });
      const { hook } = await rendered({ source: playlist }, p);
      await act(async () => {
        await hook().saveKeptPlaylist();
      });
      expect(p.addToPlaylist).toHaveBeenCalledWith('made', ['t1']);
      const settle = setTimer.mock.calls.findIndex(([, ms]) => ms === KEPT_SAVE_SETTLE_MS);
      expect(settle).toBeGreaterThanOrEqual(0);
      expect(clearTimer).toHaveBeenCalledWith(setTimer.mock.results[settle].value);
    } finally {
      setTimer.mockRestore();
      clearTimer.mockRestore();
    }
  });
});

describe('useMusicProvider: warmCache', () => {
  it('leaves a breadcrumb only for ids it knows went unresolved', async () => {
    const p = makeProvider();
    (p.warmSongCache as jest.Mock).mockResolvedValueOnce(undefined).mockResolvedValueOnce(1);
    const { hook } = await rendered({}, p);
    await hook().warmCache(['t1', 't2']);
    expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    await hook().warmCache(['t1', 't2']);
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'music-provider',
      message: 'warmCache: 1 of 2 ids unresolved',
      level: 'warning',
    });
  });
});
