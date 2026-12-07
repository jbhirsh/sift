import { siftReducer, SiftState } from '../../src/context/SiftContext';
import { Track, SiftSource } from '../../src/types';

function makeState(overrides: Partial<SiftState> = {}): SiftState {
  return {
    phase: 'sifting',
    provider: 'apple-music',
    source: { type: 'library' },
    activeSource: null,
    tracks: [],
    cursor: 0,
    kept: [],
    removed: [],
    skipped: [],
    sortOrder: 'least-played',
    loadProgress: 0,
    loadMessage: 'Connecting to Music…',
    loadError: null,
    playbackPosition: 0,
    isPlaying: false,
    removalErrors: [],
    failedRemovalIds: [],
    connectionStatus: 'unknown',
    skipFiltering: false,
    startAtChorus: false,
    pending: null,
    playbackFailedId: null,
    songCacheWarming: false,
    songCacheGeneration: 0,
    filter: { maxPlays: null, addedYearsAgo: null },
    ...overrides,
  };
}

const trackA: Track = {
  id: '1',
  name: 'Track A',
  artist: 'Artist A',
  album: 'Album A',
  duration: 200,
  playCount: 10,
  dateAdded: '2020-01-01T00:00:00.000Z',
};

const trackB: Track = {
  id: '2',
  name: 'Track B',
  artist: 'Artist B',
  album: 'Album B',
  duration: 180,
  playCount: 20,
  dateAdded: '2021-06-15T00:00:00.000Z',
};

const trackC: Track = {
  id: '3',
  name: 'Track C',
  artist: 'Artist C',
  album: 'Album C',
  duration: 240,
  playCount: 5,
  dateAdded: '2019-03-10T00:00:00.000Z',
};

describe('siftReducer', () => {
  test('DECIDE keep moves track to kept[] and advances cursor', () => {
    const state = makeState({ tracks: [trackA, trackB, trackC], cursor: 0 });
    const next = siftReducer(state, { type: 'DECIDE', decision: 'keep' });
    expect(next.kept).toEqual([trackA]);
    expect(next.cursor).toBe(1);
    expect(next.removed).toEqual([]);
    expect(next.skipped).toEqual([]);
  });

  test('DECIDE remove moves track to removed[] and advances cursor', () => {
    const state = makeState({ tracks: [trackA, trackB, trackC], cursor: 0 });
    const next = siftReducer(state, { type: 'DECIDE', decision: 'remove' });
    expect(next.removed).toEqual([trackA]);
    expect(next.cursor).toBe(1);
    expect(next.kept).toEqual([]);
    expect(next.skipped).toEqual([]);
  });

  test('DECIDE skip moves track to skipped[] and advances cursor', () => {
    const state = makeState({ tracks: [trackA, trackB, trackC], cursor: 0 });
    const next = siftReducer(state, { type: 'DECIDE', decision: 'skip' });
    expect(next.skipped).toEqual([trackA]);
    expect(next.cursor).toBe(1);
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([]);
  });

  test('when cursor reaches end of tracks, phase becomes done', () => {
    const state = makeState({ tracks: [trackA], cursor: 0 });
    const next = siftReducer(state, { type: 'DECIDE', decision: 'keep' });
    expect(next.cursor).toBe(1);
    expect(next.phase).toBe('done');
  });

  test('LOAD_TRACKS resets cursor, kept, removed, skipped and sets phase to sifting', () => {
    const state = makeState({
      phase: 'loading',
      cursor: 5,
      kept: [trackA],
      removed: [trackB],
      skipped: [trackC],
    });
    const next = siftReducer(state, { type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    expect(next.tracks).toEqual([trackA, trackB]);
    expect(next.cursor).toBe(0);
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([]);
    expect(next.skipped).toEqual([]);
    expect(next.phase).toBe('sifting');
  });

  test('SET_PHASE changes phase', () => {
    const state = makeState({ phase: 'setup' });
    const next = siftReducer(state, { type: 'SET_PHASE', phase: 'loading' });
    expect(next.phase).toBe('loading');
  });

  test('FINISH ends a sift early at Done, keeping every decision (#142)', () => {
    const state = makeState({
      phase: 'sifting',
      tracks: [trackA, trackB],
      cursor: 1,
      kept: [trackA],
      isPlaying: true,
    });
    const next = siftReducer(state, { type: 'FINISH' });
    expect(next.phase).toBe('done');
    expect(next.isPlaying).toBe(false);
    expect(next.cursor).toBe(1);
    expect(next.kept).toEqual([trackA]);
    expect(next.tracks).toEqual([trackA, trackB]);
  });

  test('FINISH outside a sift does nothing', () => {
    const state = makeState({ phase: 'setup' });
    expect(siftReducer(state, { type: 'FINISH' })).toBe(state);
  });

  test('CONTINUE_SIFTING goes back to the next card while cards remain', () => {
    const state = makeState({ phase: 'done', tracks: [trackA, trackB], cursor: 1 });
    expect(siftReducer(state, { type: 'CONTINUE_SIFTING' }).phase).toBe('sifting');
  });

  test('CONTINUE_SIFTING does nothing when no cards remain or outside Done', () => {
    const finished = makeState({ phase: 'done', tracks: [trackA], cursor: 1 });
    expect(siftReducer(finished, { type: 'CONTINUE_SIFTING' })).toBe(finished);
    const setup = makeState({ phase: 'setup', tracks: [trackA], cursor: 0 });
    expect(siftReducer(setup, { type: 'CONTINUE_SIFTING' })).toBe(setup);
  });

  test('SET_SORT_ORDER changes sortOrder', () => {
    const state = makeState({ sortOrder: 'least-played' });
    const next = siftReducer(state, { type: 'SET_SORT_ORDER', sortOrder: 'newest' });
    expect(next.sortOrder).toBe('newest');
  });

  test('SET_SORT_ORDER mid-sift re-sorts only remaining tracks', () => {
    // trackA=10 plays, trackB=20 plays, trackC=5 plays
    // Current order: least-played → [C(5), A(10), B(20)]
    // Cursor at 1 means C is already decided, A and B remain
    const state = makeState({
      tracks: [trackC, trackA, trackB],
      cursor: 1,
      sortOrder: 'least-played',
    });
    const next = siftReducer(state, { type: 'SET_SORT_ORDER', sortOrder: 'most-played' });
    expect(next.sortOrder).toBe('most-played');
    // Decided track (before cursor) is unchanged
    expect(next.tracks[0]).toBe(trackC);
    // Remaining tracks re-sorted by most-played: B(20) then A(10)
    expect(next.tracks[1]).toBe(trackB);
    expect(next.tracks[2]).toBe(trackA);
    // Cursor unchanged
    expect(next.cursor).toBe(1);
  });

  test('SET_SORT_ORDER with no active tracks does not re-sort', () => {
    const state = makeState({ tracks: [], sortOrder: 'least-played' });
    const next = siftReducer(state, { type: 'SET_SORT_ORDER', sortOrder: 'newest' });
    expect(next.sortOrder).toBe('newest');
    expect(next.tracks).toEqual([]);
  });

  test('DECIDE does nothing when cursor is past tracks array', () => {
    const state = makeState({ tracks: [trackA], cursor: 5 });
    const next = siftReducer(state, { type: 'DECIDE', decision: 'keep' });
    expect(next).toBe(state);
  });

  test('SET_LOAD_PROGRESS only updates loadMessage if provided', () => {
    const state = makeState({ loadProgress: 0, loadMessage: 'Initial' });
    const next = siftReducer(state, { type: 'SET_LOAD_PROGRESS', progress: 0.5 });
    expect(next.loadProgress).toBe(0.5);
    expect(next.loadMessage).toBe('Initial');
  });

  test('SET_LOAD_PROGRESS updates loadMessage when provided', () => {
    const state = makeState({ loadProgress: 0, loadMessage: 'Initial' });
    const next = siftReducer(state, {
      type: 'SET_LOAD_PROGRESS',
      progress: 0.5,
      message: 'Updated',
    });
    expect(next.loadProgress).toBe(0.5);
    expect(next.loadMessage).toBe('Updated');
  });

  test('SET_LOAD_ERROR sets error and phase to setup', () => {
    const state = makeState({ phase: 'loading' });
    const next = siftReducer(state, { type: 'SET_LOAD_ERROR', error: 'Something failed' });
    expect(next.loadError).toBe('Something failed');
    expect(next.phase).toBe('setup');
  });

  test('CANCEL_LOAD goes back to Setup as if the load never began (#177)', () => {
    const state = makeState({
      phase: 'loading',
      loadProgress: 0.3,
      loadMessage: 'Fetching tracks…',
      loadError: 'old',
      skipFiltering: true,
    });
    const next = siftReducer(state, { type: 'CANCEL_LOAD' });
    expect(next).toEqual({
      ...state,
      phase: 'setup',
      loadProgress: 0,
      loadMessage: '',
      loadError: null,
      skipFiltering: false,
    });
  });

  test('CANCEL_LOAD outside Loading changes nothing', () => {
    for (const phase of ['setup', 'sifting', 'done'] as const) {
      const state = makeState({
        phase,
        loadProgress: 1,
        loadMessage: 'Sorting tracks…',
        skipFiltering: true,
      });
      expect(siftReducer(state, { type: 'CANCEL_LOAD' })).toBe(state);
    }
  });

  test('SET_PLAYBACK_POSITION updates playbackPosition', () => {
    const state = makeState({ playbackPosition: 0 });
    const next = siftReducer(state, { type: 'SET_PLAYBACK_POSITION', position: 42 });
    expect(next.playbackPosition).toBe(42);
  });

  test('SET_IS_PLAYING updates isPlaying', () => {
    const state = makeState({ isPlaying: false });
    const next = siftReducer(state, { type: 'SET_IS_PLAYING', isPlaying: true });
    expect(next.isPlaying).toBe(true);
  });

  test('SET_CONNECTION_STATUS updates connectionStatus', () => {
    const state = makeState({ connectionStatus: 'unknown' });
    const next = siftReducer(state, { type: 'SET_CONNECTION_STATUS', status: 'connected' });
    expect(next.connectionStatus).toBe('connected');
  });

  test('RESUME_SESSION merges session state', () => {
    const state = makeState();
    const session = {
      ...state,
      tracks: [trackA, trackB],
      cursor: 1,
      kept: [trackA],
      phase: 'sifting' as const,
    };
    const next = siftReducer(state, { type: 'RESUME_SESSION', session });
    expect(next.tracks).toEqual([trackA, trackB]);
    expect(next.cursor).toBe(1);
    expect(next.phase).toBe('sifting');
  });

  test('RESUME_SESSION defaults to sifting when no phase', () => {
    const state = makeState();
    const session = { ...state, tracks: [trackA] };
    delete (session as Partial<typeof session>).phase;
    const next = siftReducer(state, { type: 'RESUME_SESSION', session: session as typeof session });
    expect(next.phase).toBe('sifting');
  });

  test('SET_START_AT_CHORUS sets the preference, returning the same state when unchanged', () => {
    const state = makeState();
    const on = siftReducer(state, { type: 'SET_START_AT_CHORUS', enabled: true });
    expect(on.startAtChorus).toBe(true);
    expect(siftReducer(on, { type: 'SET_START_AT_CHORUS', enabled: true })).toBe(on);
    expect(siftReducer(on, { type: 'SET_START_AT_CHORUS', enabled: false }).startAtChorus).toBe(
      false,
    );
  });

  describe('APPLY_PREFERENCES (#175)', () => {
    const prefs = {
      startAtChorus: true,
      sortOrder: 'oldest' as const,
      filter: { maxPlays: 5, addedYearsAgo: 3 },
    };

    test('applies the saved Start at chorus, sort and filter', () => {
      const next = siftReducer(makeState({ phase: 'setup' }), {
        type: 'APPLY_PREFERENCES',
        preferences: prefs,
        skip: [],
      });
      expect(next.startAtChorus).toBe(true);
      expect(next.sortOrder).toBe('oldest');
      expect(next.filter).toEqual({ maxPlays: 5, addedYearsAgo: 3 });
    });

    test('leaves alone what the user changed before they loaded', () => {
      const state = makeState({ phase: 'setup', startAtChorus: false, sortOrder: 'random' });
      const next = siftReducer(state, {
        type: 'APPLY_PREFERENCES',
        preferences: prefs,
        skip: ['startAtChorus', 'sortOrder'],
      });
      expect(next.startAtChorus).toBe(false);
      expect(next.sortOrder).toBe('random');
      expect(next.filter).toEqual({ maxPlays: 5, addedYearsAgo: 3 });
      // Plays and Added each on its own.
      const plays = siftReducer(
        makeState({ phase: 'setup', filter: { maxPlays: 20, addedYearsAgo: null } }),
        {
          type: 'APPLY_PREFERENCES',
          preferences: prefs,
          skip: ['maxPlays'],
        },
      );
      expect(plays.filter).toEqual({ maxPlays: 20, addedYearsAgo: 3 });
      expect(plays.sortOrder).toBe('oldest');
      const added = siftReducer(
        makeState({ phase: 'setup', filter: { maxPlays: null, addedYearsAgo: 1 } }),
        {
          type: 'APPLY_PREFERENCES',
          preferences: prefs,
          skip: ['addedYearsAgo'],
        },
      );
      expect(added.filter).toEqual({ maxPlays: 5, addedYearsAgo: 1 });
    });

    test('a sift loading (started before they arrived) keeps the sort and filter it read', () => {
      const state = makeState({ phase: 'loading', sortOrder: 'newest' });
      const next = siftReducer(state, { type: 'APPLY_PREFERENCES', preferences: prefs, skip: [] });
      expect(next.sortOrder).toBe('newest');
      expect(next.filter).toEqual(state.filter);
      expect(next.startAtChorus).toBe(true);
    });

    test('a sift already in hand keeps its sort, filter and track order; Start at chorus still applies', () => {
      const state = makeState({ tracks: [trackA], sortOrder: 'newest' });
      const next = siftReducer(state, { type: 'APPLY_PREFERENCES', preferences: prefs, skip: [] });
      expect(next.sortOrder).toBe('newest');
      expect(next.filter).toEqual(state.filter);
      expect(next.tracks).toBe(state.tracks);
      expect(next.startAtChorus).toBe(true);
    });
  });

  test('RESUME_SESSION never changes the start-at-chorus preference', () => {
    const state = makeState({ startAtChorus: true });
    const session = { ...makeState({ startAtChorus: false }), tracks: [trackA] };
    const next = siftReducer(state, { type: 'RESUME_SESSION', session });
    expect(next.tracks).toEqual([trackA]);
    expect(next.startAtChorus).toBe(true);
  });

  test('unknown action returns same state', () => {
    const state = makeState();
    const next = siftReducer(state, { type: 'UNKNOWN' } as never);
    expect(next).toBe(state);
  });

  test('SET_SOURCE sets source on state', () => {
    const state = makeState();
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'My Playlist', trackCount: 10 },
    };
    const next = siftReducer(state, { type: 'SET_SOURCE', source: playlistSource });
    expect(next.source).toEqual(playlistSource);
    expect(siftReducer(next, { type: 'SET_SOURCE', source: { type: 'library' } }).source).toEqual({
      type: 'library',
    });
  });

  test('START_FRESH preserves selected source', () => {
    const playlistSource = {
      type: 'playlist' as const,
      playlist: { id: 'p1', name: 'My Playlist', trackCount: 10 },
    };
    const state = makeState({ source: playlistSource });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.source).toEqual(playlistSource);
  });

  test('RESUME_SESSION with source preserves it', () => {
    const state = makeState();
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'My Playlist', trackCount: 10 },
    };
    const session = {
      ...state,
      source: playlistSource,
      tracks: [trackA],
      phase: 'sifting' as const,
    };
    const next = siftReducer(state, { type: 'RESUME_SESSION', session });
    expect(next.source).toEqual(playlistSource);
  });

  test('RESUME_SESSION without source defaults to library', () => {
    const state = makeState();
    const session = {
      ...state,
      source: { type: 'library' as const },
      tracks: [trackA],
      phase: 'sifting' as const,
    };
    const next = siftReducer(state, { type: 'RESUME_SESSION', session });
    expect(next.source).toEqual({ type: 'library' });
  });

  test('START_FRESH resets state and sets phase to loading', () => {
    const state = makeState({
      phase: 'done',
      tracks: [trackA, trackB],
      cursor: 2,
      kept: [trackA],
      removed: [trackB],
      skipped: [],
      loadProgress: 1,
      loadError: 'some error',
    });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.phase).toBe('loading');
    expect(next.tracks).toEqual([]);
    expect(next.cursor).toBe(0);
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([]);
    expect(next.skipped).toEqual([]);
    expect(next.loadProgress).toBe(0);
    expect(next.loadError).toBeNull();
    expect(next.removalErrors).toEqual([]);
  });

  test('ADD_REMOVAL_ERROR appends to removalErrors', () => {
    const state = makeState({ removalErrors: ['first error'] });
    const next = siftReducer(state, { type: 'ADD_REMOVAL_ERROR', error: 'second error' });
    expect(next.removalErrors).toEqual(['first error', 'second error']);
  });

  test('ADD_REMOVAL_ERROR records a failed removal by id too', () => {
    const state = makeState({ failedRemovalIds: ['1'] });
    const next = siftReducer(state, {
      type: 'ADD_REMOVAL_ERROR',
      error: 'Intro',
      failedRemovalId: '2',
    });
    expect(next.removalErrors).toEqual(['Intro']);
    expect(next.failedRemovalIds).toEqual(['1', '2']);
    // A restore failure carries no id.
    expect(
      siftReducer(next, { type: 'ADD_REMOVAL_ERROR', error: 'Intro: offline' }).failedRemovalIds,
    ).toEqual(['1', '2']);
  });

  test('ADD_REMOVAL_ERROR on empty array', () => {
    const state = makeState();
    const next = siftReducer(state, { type: 'ADD_REMOVAL_ERROR', error: 'some error' });
    expect(next.removalErrors).toEqual(['some error']);
  });

  test('LOAD_TRACKS resets removalErrors', () => {
    const state = makeState({ removalErrors: ['old error'], failedRemovalIds: ['1'] });
    const next = siftReducer(state, { type: 'LOAD_TRACKS', tracks: [trackA] });
    expect(next.failedRemovalIds).toEqual([]);
    expect(next.removalErrors).toEqual([]);
  });

  test('START_FRESH resets removalErrors', () => {
    const state = makeState({ removalErrors: ['old error'] });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.removalErrors).toEqual([]);
  });

  test('START_FRESH passes skipFiltering into state', () => {
    const state = makeState();
    const next = siftReducer(state, { type: 'START_FRESH', skipFiltering: true });
    expect(next.skipFiltering).toBe(true);
  });

  test('START_FRESH defaults skipFiltering to false', () => {
    const state = makeState({ skipFiltering: true });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.skipFiltering).toBe(false);
  });

  test('LOAD_TRACKS resets skipFiltering', () => {
    const state = makeState({ skipFiltering: true });
    const next = siftReducer(state, { type: 'LOAD_TRACKS', tracks: [trackA] });
    expect(next.skipFiltering).toBe(false);
  });

  test('RESTORE_TRACK moves track from removed to kept', () => {
    const state = makeState({ removed: [trackA, trackB], kept: [] });
    const next = siftReducer(state, { type: 'RESTORE_TRACK', trackId: trackA.id });
    expect(next.removed).toEqual([trackB]);
    expect(next.kept).toEqual([trackA]);
  });

  test('RESTORE_TRACK is a no-op if track not in removed', () => {
    const state = makeState({ removed: [trackA], kept: [] });
    const next = siftReducer(state, { type: 'RESTORE_TRACK', trackId: 'nonexistent' });
    expect(next).toBe(state);
  });

  test('RESET_TO_SETUP resets the full session state back to setup', () => {
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'My Playlist', trackCount: 10 },
    };
    const state = makeState({
      phase: 'done',
      source: playlistSource,
      activeSource: playlistSource,
      tracks: [trackA, trackB],
      cursor: 2,
      kept: [trackA],
      removed: [trackB],
      skipped: [trackC],
      loadProgress: 1,
      loadError: 'some error',
      loadMessage: 'Loading…',
      removalErrors: ['track failed'],
      skipFiltering: true,
      isPlaying: true,
      playbackPosition: 42,
    });
    const next = siftReducer(state, { type: 'RESET_TO_SETUP' });
    expect(next.phase).toBe('setup');
    expect(next.activeSource).toBeNull();
    expect(next.tracks).toEqual([]);
    expect(next.cursor).toBe(0);
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([]);
    expect(next.skipped).toEqual([]);
    expect(next.loadProgress).toBe(0);
    expect(next.loadError).toBeNull();
    expect(next.loadMessage).toBe('');
    expect(next.removalErrors).toEqual([]);
    expect(next.skipFiltering).toBe(false);
    // Playback must not leak into the next session
    expect(next.isPlaying).toBe(false);
    expect(next.playbackPosition).toBe(0);
    // The selected source and provider survive the reset
    expect(next.source).toEqual(playlistSource);
    expect(next.provider).toBe('apple-music');
  });

  test('START_FRESH resets playback', () => {
    const state = makeState({
      isPlaying: true,
      playbackPosition: 42,
    });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.isPlaying).toBe(false);
    expect(next.playbackPosition).toBe(0);
  });

  test('LOAD_TRACKS records the loaded source as activeSource', () => {
    // activeSource drives the inline "Resume Sifting" affordance — a load
    // that forgets to stamp it would silently kill in-memory resume.
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'One', trackCount: 2 },
    };
    const state = makeState({ source: playlistSource, activeSource: null });
    const next = siftReducer(state, { type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    expect(next.activeSource).toEqual(playlistSource);
  });

  test('RESUME_SESSION records the session source as activeSource', () => {
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'One', trackCount: 2 },
    };
    const base = makeState({
      source: playlistSource,
      activeSource: null,
      tracks: [trackA, trackB],
      cursor: 1,
      kept: [trackA],
    });
    const { phase: _phase, ...session } = base;
    const next = siftReducer(makeState({ activeSource: null }), {
      type: 'RESUME_SESSION',
      session,
    });
    expect(next.activeSource).toEqual(playlistSource);
    expect(next.phase).toBe('sifting');
  });

  test('START_FRESH clears activeSource', () => {
    const playlistSource: SiftSource = {
      type: 'playlist',
      playlist: { id: 'p1', name: 'One', trackCount: 2 },
    };
    const state = makeState({ source: playlistSource, activeSource: playlistSource });
    const next = siftReducer(state, { type: 'START_FRESH' });
    expect(next.activeSource).toBeNull();
  });
});

describe('held-back decisions and Undo (#152)', () => {
  const tracks = [trackA, trackB];

  test('a decision is held back with its time', () => {
    const next = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'remove', at: 42 });
    expect(next.pending).toEqual({ trackId: trackA.id, decision: 'remove', at: 42 });
  });

  test('PENDING_SENT clears only the decision it names', () => {
    const held = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'remove', at: 42 });
    expect(siftReducer(held, { type: 'PENDING_SENT', trackId: trackA.id, at: 41 })).toBe(held);
    expect(siftReducer(held, { type: 'PENDING_SENT', trackId: trackB.id, at: 42 })).toBe(held);
    expect(
      siftReducer(held, { type: 'PENDING_SENT', trackId: trackA.id, at: 42 }).pending,
    ).toBeNull();
  });

  test.each(['keep', 'remove', 'skip'] as const)(
    'UNDO_LAST takes back a %s and brings the card back',
    (decision) => {
      const held = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision, at: 1 });
      const undone = siftReducer(held, { type: 'UNDO_LAST' });
      expect(undone.cursor).toBe(0);
      expect(undone.kept).toEqual([]);
      expect(undone.removed).toEqual([]);
      expect(undone.skipped).toEqual([]);
      expect(undone.pending).toBeNull();
    },
  );

  test('UNDO_LAST of the last card goes back to sifting', () => {
    let state = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'keep', at: 1 });
    state = siftReducer(state, { type: 'DECIDE', decision: 'remove', at: 2 });
    expect(state.phase).toBe('done');
    state = siftReducer(state, { type: 'UNDO_LAST' });
    expect(state.phase).toBe('sifting');
    expect(state.cursor).toBe(1);
    expect(state.kept.map((t) => t.id)).toEqual([trackA.id]);
  });

  test('UNDO_LAST finds the song wherever it is now (a Restore moved it to kept)', () => {
    let state = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'remove', at: 1 });
    state = siftReducer(state, { type: 'RESTORE_TRACK', trackId: trackA.id });
    state = siftReducer(state, { type: 'UNDO_LAST' });
    expect(state.cursor).toBe(0);
    expect(state.kept).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  test('nothing to undo once it was sent', () => {
    let state = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'remove', at: 1 });
    state = siftReducer(state, { type: 'PENDING_SENT', trackId: trackA.id, at: 1 });
    expect(siftReducer(state, { type: 'UNDO_LAST' })).toBe(state);
  });

  test.each([
    { type: 'LOAD_TRACKS' as const, tracks },
    { type: 'START_FRESH' as const },
    { type: 'RESET_TO_SETUP' as const },
  ])('$type drops a held decision', (action) => {
    const held = siftReducer(makeState({ tracks }), { type: 'DECIDE', decision: 'keep', at: 1 });
    expect(siftReducer(held, action).pending).toBeNull();
  });
});

describe('CLEAR_REMOVAL_FAILURE', () => {
  test('drops the id and one error entry for that song', () => {
    const state = makeState({
      failedRemovalIds: ['a', 'b'],
      removalErrors: ['Intro', 'Intro', 'Outro'],
    });
    const next = siftReducer(state, {
      type: 'CLEAR_REMOVAL_FAILURE',
      trackId: 'a',
      error: 'Intro',
    });
    expect(next.failedRemovalIds).toEqual(['b']);
    expect(next.removalErrors).toEqual(['Intro', 'Outro']);
  });

  test("an error entry that isn't there is left alone; an id that isn't failed changes nothing", () => {
    const state = makeState({ failedRemovalIds: ['a'], removalErrors: ['Other'] });
    expect(
      siftReducer(state, { type: 'CLEAR_REMOVAL_FAILURE', trackId: 'a', error: 'Intro' }),
    ).toMatchObject({ failedRemovalIds: [], removalErrors: ['Other'] });
    expect(
      siftReducer(state, { type: 'CLEAR_REMOVAL_FAILURE', trackId: 'z', error: 'Other' }),
    ).toBe(state);
  });
});

describe('LOAD_TRACKS with a song listed twice (#56)', () => {
  test('keeps one card per id, in order', () => {
    const t1: Track = { ...trackA, id: 'one' };
    const t2: Track = { ...trackA, id: 'two' };
    const next = siftReducer(makeState(), { type: 'LOAD_TRACKS', tracks: [t1, t2, { ...t1 }] });
    expect(next.tracks).toEqual([t1, t2]);
  });
});

describe('playback failures and the song cache', () => {
  test('SET_PLAYBACK_FAILED names the track that failed, and clears it', () => {
    const failed = siftReducer(makeState(), { type: 'SET_PLAYBACK_FAILED', trackId: '1' });
    expect(failed.playbackFailedId).toBe('1');
    expect(
      siftReducer(failed, { type: 'SET_PLAYBACK_FAILED', trackId: null }).playbackFailedId,
    ).toBeNull();
  });

  test('SET_PLAYBACK_FAILED with no change keeps the same state', () => {
    const state = makeState();
    expect(siftReducer(state, { type: 'SET_PLAYBACK_FAILED', trackId: null })).toBe(state);
  });

  test('a warm-up marks the cache warming, then counts itself finished', () => {
    const warming = siftReducer(makeState({ songCacheGeneration: 2 }), {
      type: 'SONG_CACHE_WARMING',
    });
    expect(warming.songCacheWarming).toBe(true);
    expect(warming.songCacheGeneration).toBe(2);
    const warmed = siftReducer(warming, { type: 'SONG_CACHE_WARMED' });
    expect(warmed.songCacheWarming).toBe(false);
    expect(warmed.songCacheGeneration).toBe(3);
  });

  test("a new sift or going back to Setup isn't held up by an old warm-up", () => {
    const warming = makeState({ songCacheWarming: true });
    expect(siftReducer(warming, { type: 'START_FRESH' }).songCacheWarming).toBe(false);
    expect(siftReducer(warming, { type: 'RESET_TO_SETUP' }).songCacheWarming).toBe(false);
  });

  test('a resumed session starts with no playback failure', () => {
    const {
      phase: _phase,
      startAtChorus: _chorus,
      playbackFailedId: _failed,
      songCacheWarming: _warming,
      songCacheGeneration: _generation,
      filter: _filter,
      ...session
    } = makeState();
    const resumed = siftReducer(makeState({ playbackFailedId: 'old', songCacheGeneration: 4 }), {
      type: 'RESUME_SESSION',
      session,
    });
    expect(resumed.playbackFailedId).toBeNull();
    expect(resumed.songCacheGeneration).toBe(4);
  });
});

describe('SET_FILTER', () => {
  test("sets the next load's filter, and a resume keeps it", () => {
    const filter = { maxPlays: 5, addedYearsAgo: 3 };
    const state = siftReducer(makeState(), { type: 'SET_FILTER', filter });
    expect(state.filter).toEqual(filter);
    const {
      phase: _p,
      startAtChorus: _c,
      playbackFailedId: _f,
      songCacheWarming: _w,
      songCacheGeneration: _g,
      filter: _filter,
      ...session
    } = makeState();
    expect(siftReducer(state, { type: 'RESUME_SESSION', session }).filter).toEqual(filter);
  });
});

describe('REVISE (changing a decided card)', () => {
  const t = (id: string, name = id): Track => ({ ...trackA, id, name });
  const [a, b, c, d] = [t('a'), t('b'), t('c'), t('d')];
  const decided = (over: Partial<SiftState> = {}) =>
    makeState({
      tracks: [a, b, c, d],
      cursor: 3,
      kept: [a],
      removed: [b],
      skipped: [c],
      ...over,
    });

  test('moves a decided card to its new decision', () => {
    const next = siftReducer(decided(), { type: 'REVISE', trackId: 'a', decision: 'remove' });
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([b, a]);
    expect(next.skipped).toEqual([c]);
    expect(next.cursor).toBe(3);
    const skipped = siftReducer(decided(), { type: 'REVISE', trackId: 'b', decision: 'skip' });
    expect(skipped.removed).toEqual([]);
    expect(skipped.skipped).toEqual([c, b]);
    const kept = siftReducer(decided(), { type: 'REVISE', trackId: 'c', decision: 'keep' });
    expect(kept.kept).toEqual([a, c]);
    expect(kept.skipped).toEqual([]);
  });

  test('leaves undecided cards, unknown ones and an unchanged decision alone', () => {
    const state = decided();
    expect(siftReducer(state, { type: 'REVISE', trackId: 'd', decision: 'keep' })).toBe(state);
    expect(siftReducer(state, { type: 'REVISE', trackId: 'zz', decision: 'keep' })).toBe(state);
    expect(siftReducer(state, { type: 'REVISE', trackId: 'a', decision: 'keep' })).toBe(state);
  });

  test('a held decision changes with it, so the new one is what goes out', () => {
    const state = decided({ pending: { trackId: 'c', decision: 'skip', at: 5 } });
    expect(
      siftReducer(state, { type: 'REVISE', trackId: 'c', decision: 'remove' }).pending,
    ).toEqual({ trackId: 'c', decision: 'remove', at: 5 });
    // Another card's change doesn't touch it.
    expect(siftReducer(state, { type: 'REVISE', trackId: 'a', decision: 'skip' }).pending).toBe(
      state.pending,
    );
  });

  test('a failed removal changed to something else is no longer owed', () => {
    const state = decided({ failedRemovalIds: ['b'], removalErrors: ['x', 'b'] });
    const next = siftReducer(state, { type: 'REVISE', trackId: 'b', decision: 'keep' });
    expect(next.failedRemovalIds).toEqual([]);
    expect(next.removalErrors).toEqual(['x']);
    const other = siftReducer(decided({ failedRemovalIds: ['b'], removalErrors: ['b'] }), {
      type: 'REVISE',
      trackId: 'a',
      decision: 'skip',
    });
    expect(other.failedRemovalIds).toEqual(['b']);
    expect(other.removalErrors).toEqual(['b']);
  });

  test('a failure with no message left to drop just goes', () => {
    const next = siftReducer(decided({ failedRemovalIds: ['b'], removalErrors: ['x'] }), {
      type: 'REVISE',
      trackId: 'b',
      decision: 'skip',
    });
    expect(next.failedRemovalIds).toEqual([]);
    expect(next.removalErrors).toEqual(['x']);
  });
});

describe('siftReducer edge cases', () => {
  const pendingOf = (track: Track, decision: 'keep' | 'remove' | 'skip') => ({
    trackId: track.id,
    decision,
    at: 1,
  });

  it('Undo with no card decided changes nothing', () => {
    const state = makeState({ tracks: [trackA], cursor: 0, pending: pendingOf(trackA, 'keep') });
    expect(siftReducer(state, { type: 'UNDO_LAST' })).toBe(state);
  });

  it('Undo takes the song out of its own list only', () => {
    const state = makeState({
      tracks: [trackA, trackC, trackB],
      cursor: 3,
      removed: [trackA, trackC],
      kept: [trackB],
      pending: pendingOf(trackB, 'keep'),
    });
    const next = siftReducer(state, { type: 'UNDO_LAST' });
    expect(next.kept).toEqual([]);
    expect(next.removed).toEqual([trackA, trackC]);
    expect(next.cursor).toBe(2);
  });

  it("Undo changes nothing when the held decision isn't the last card's", () => {
    const state = makeState({
      tracks: [trackA, trackB],
      cursor: 2,
      kept: [trackA, trackB],
      pending: pendingOf(trackA, 'keep'),
    });
    expect(siftReducer(state, { type: 'UNDO_LAST' })).toBe(state);
  });

  it('a failure with a song id records the id', () => {
    const next = siftReducer(makeState({ failedRemovalIds: ['9'] }), {
      type: 'ADD_REMOVAL_ERROR',
      error: 'Track A',
      failedRemovalId: '1',
    });
    expect(next.failedRemovalIds).toEqual(['9', '1']);
  });

  it('Undo from Setup (a sift backed out of) stays on Setup', () => {
    const state = makeState({
      phase: 'setup',
      tracks: [trackA, trackB],
      cursor: 1,
      kept: [trackA],
      pending: pendingOf(trackA, 'keep'),
    });
    expect(siftReducer(state, { type: 'UNDO_LAST' }).phase).toBe('setup');
  });

  it('a new sort with no sift, or a finished one, leaves the tracks as they are', () => {
    const empty = makeState();
    expect(siftReducer(empty, { type: 'SET_SORT_ORDER', sortOrder: 'artist' }).tracks).toBe(
      empty.tracks,
    );
    const finished = makeState({ tracks: [trackB, trackA], cursor: 2 });
    const next = siftReducer(finished, { type: 'SET_SORT_ORDER', sortOrder: 'artist' });
    expect(next.tracks).toBe(finished.tracks);
    expect(next.sortOrder).toBe('artist');
  });

  it('a new sort mid-sift reorders only the cards still to come', () => {
    const state = makeState({ tracks: [trackA, trackB, trackC], cursor: 1 });
    const next = siftReducer(state, { type: 'SET_SORT_ORDER', sortOrder: 'least-played' });
    expect(next.tracks.map((t) => t.id)).toEqual(['1', '3', '2']);
  });

  it('a failure without a song id adds a message only', () => {
    const state = makeState({ failedRemovalIds: ['9'] });
    const next = siftReducer(state, { type: 'ADD_REMOVAL_ERROR', error: 'oops' });
    expect(next.removalErrors).toEqual(['oops']);
    expect(next.failedRemovalIds).toStrictEqual(['9']);
  });

  it('a Plays or Added preference arriving with a sift backed out to Setup leaves it alone', () => {
    const state = makeState({ phase: 'setup', tracks: [trackA], sortOrder: 'artist' });
    const next = siftReducer(state, {
      type: 'APPLY_PREFERENCES',
      preferences: {
        startAtChorus: true,
        sortOrder: 'newest',
        filter: { maxPlays: 5, addedYearsAgo: 1 },
      },
      skip: [],
    });
    expect(next.sortOrder).toBe('artist');
    expect(next.filter).toEqual(state.filter);
    expect(next.startAtChorus).toBe(true);
  });

  it.each([
    [{ type: 'library' } as SiftSource, 'Loading library…'],
    [
      { type: 'playlist', playlist: { id: 'p', name: 'P', trackCount: 1 } } as SiftSource,
      'Loading playlist…',
    ],
  ])('a fresh start says what it loads (%j)', (source, message) => {
    expect(siftReducer(makeState({ source }), { type: 'START_FRESH' }).loadMessage).toBe(message);
  });

  it('going back to Setup forgets failed removals', () => {
    const next = siftReducer(makeState({ failedRemovalIds: ['1'], removalErrors: ['Track A'] }), {
      type: 'RESET_TO_SETUP',
    });
    expect(next.failedRemovalIds).toEqual([]);
    expect(next.removalErrors).toEqual([]);
  });

  describe('REVISE and failed removals', () => {
    it('revising a failed removal clears that failure, and one message by its name', () => {
      const state = makeState({
        tracks: [trackA, trackB],
        cursor: 2,
        removed: [trackA, trackB],
        failedRemovalIds: ['1', '2'],
        removalErrors: ['Track B', 'Track A'],
      });
      const next = siftReducer(state, { type: 'REVISE', trackId: '1', decision: 'keep' });
      expect(next.failedRemovalIds).toEqual(['2']);
      expect(next.removalErrors).toEqual(['Track B']);
    });

    it("revising a song that didn't fail leaves the failures, even one under the same name", () => {
      const state = makeState({
        tracks: [trackA, trackB],
        cursor: 2,
        kept: [trackA],
        removed: [trackB],
        failedRemovalIds: ['2'],
        removalErrors: ['Track B', 'Track A'],
      });
      const next = siftReducer(state, { type: 'REVISE', trackId: '1', decision: 'skip' });
      expect(next.failedRemovalIds).toEqual(['2']);
      expect(next.removalErrors).toEqual(['Track B', 'Track A']);
    });

    it('revising a song to Remove keeps a failure it carries', () => {
      const state = makeState({
        tracks: [trackA],
        cursor: 1,
        kept: [trackA],
        failedRemovalIds: ['1'],
        removalErrors: ['Track A'],
      });
      const next = siftReducer(state, { type: 'REVISE', trackId: '1', decision: 'remove' });
      expect(next.removed).toEqual([trackA]);
      expect(next.failedRemovalIds).toEqual(['1']);
      expect(next.removalErrors).toEqual(['Track A']);
    });
  });
});
