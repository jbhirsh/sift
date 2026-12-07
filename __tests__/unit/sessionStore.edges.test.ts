import type * as SessionStoreModule from '../../src/services/SessionStore';
import type { SiftSession, Track } from '../../src/types';
import { isSiftSession } from '../../src/utils/validators';

// SessionStore's edges, against an in-memory storage whose calls can be
// checked: which keys a load reads, the exact error each rejected record is
// reported with, when a save still removes the legacy key, and what a legacy
// playlist session hands the reviewed ledger and the "- Sifted" import.

const mockDisk = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockDisk.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => {
    mockDisk.set(key, value);
  }),
  removeItem: jest.fn(async (key: string) => {
    mockDisk.delete(key);
  }),
}));
jest.mock('@sentry/react-native', () => ({
  captureException: jest.fn(),
  addBreadcrumb: jest.fn(),
}));
jest.mock('../../src/services/ReviewedLedgerStore', () => ({
  markReviewed: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/SiftedImport', () => ({
  rememberSiftedPlaylist: jest.fn(async () => undefined),
}));

let store: typeof SessionStoreModule;
let AsyncStorage: { getItem: jest.Mock; setItem: jest.Mock; removeItem: jest.Mock };
let Sentry: { captureException: jest.Mock; addBreadcrumb: jest.Mock };
let markReviewed: jest.Mock;
let rememberSiftedPlaylist: jest.Mock;

const track = (id: string): Track => ({
  id,
  name: `Song ${id}`,
  artist: 'Artist',
  album: 'Album',
  duration: 200,
  playCount: 1,
  dateAdded: '2020-01-01T00:00:00.000Z',
});
const tracks = [track('a'), track('b'), track('c')];
const session: SiftSession = {
  tracks,
  cursor: 1,
  kept: [tracks[0]],
  removed: [],
  skipped: [],
  sortOrder: 'least-played',
  savedAt: '2026-10-10T00:00:00.000Z',
  provider: 'apple-music',
  source: { type: 'library' },
};
const keysRead = () => AsyncStorage.getItem.mock.calls.map(([key]) => key as string);
const keysRemoved = () => AsyncStorage.removeItem.mock.calls.map(([key]) => key as string);
/** The one error reported, with its tags. */
const reported = () => {
  expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  const [err, context] = Sentry.captureException.mock.calls[0] as [Error, unknown];
  expect(context).toStrictEqual({ tags: { flow: 'session-load' } });
  return err;
};

beforeEach(() => {
  mockDisk.clear();
  jest.clearAllMocks();
  jest.resetModules();
  AsyncStorage = require('@react-native-async-storage/async-storage');
  Sentry = require('@sentry/react-native');
  ({ markReviewed } = require('../../src/services/ReviewedLedgerStore'));
  ({ rememberSiftedPlaylist } = require('../../src/services/SiftedImport'));
  store = require('../../src/services/SessionStore');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the list version', () => {
  test('is the time in base 36 and a count of lists written', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(36 ** 3);
    await store.saveSession(session);
    await store.saveSession({ ...session, tracks: [...tracks] });
    expect(JSON.parse(mockDisk.get('sift_session_v2_tracks_a') ?? 'null').version).toBe('1000-1');
    expect(JSON.parse(mockDisk.get('sift_session_v2_tracks_b') ?? 'null').version).toBe('1000-2');
  });
});

describe('what a load reads', () => {
  test('a valid record: the record and the list in its slot, nothing else', async () => {
    await store.saveSession(session);
    AsyncStorage.getItem.mockClear();
    await expect(store.loadSession()).resolves.toEqual(session);
    expect(keysRead()).toEqual(['sift_session_v2', 'sift_session_v2_tracks_a']);
  });

  test('no record: no list, then the legacy key', async () => {
    await expect(store.loadSession()).resolves.toBeNull();
    expect(keysRead()).toEqual(['sift_session_v2', 'sift_session']);
  });

  test.each([
    ['names no known slot', JSON.stringify({ v: 2, tracksSlot: 'c' })],
    ['names a slot that is not a string', JSON.stringify({ v: 2, tracksSlot: 1 })],
    ['is not JSON', 'not json {{{'],
    ['is JSON null', 'null'],
  ])('a record that %s: no list read, then the legacy key', async (_case, record) => {
    mockDisk.set('sift_session_v2', record);
    await expect(store.loadSession()).resolves.toBeNull();
    expect(keysRead()).toEqual(['sift_session_v2', 'sift_session']);
  });
});

describe('the error a rejected record is reported with', () => {
  test('a record whose list is missing', async () => {
    await store.saveSession(session);
    mockDisk.delete('sift_session_v2_tracks_a');
    await expect(store.loadSession()).resolves.toBeNull();
    const err = reported();
    expect(err.constructor).toBe(Error);
    expect(err.message).toBe('Saved session has no valid track list');
  });

  test('a record of the wrong shape', async () => {
    await store.saveSession(session);
    const record = JSON.parse(mockDisk.get('sift_session_v2') ?? 'null');
    mockDisk.set('sift_session_v2', JSON.stringify({ ...record, v: 1 }));
    await expect(store.loadSession()).resolves.toBeNull();
    const err = reported();
    expect(err.constructor).toBe(Error);
    expect(err.message).toBe('Saved session has an unexpected shape');
  });

  test('a record that does not match its list', async () => {
    await store.saveSession(session);
    const record = JSON.parse(mockDisk.get('sift_session_v2') ?? 'null');
    mockDisk.set('sift_session_v2', JSON.stringify({ ...record, keptIds: ['missing'] }));
    await expect(store.loadSession()).resolves.toBeNull();
    const err = reported();
    expect(err.constructor).toBe(Error);
    expect(err.message).toBe('Saved session does not match its track list');
  });

  test('a legacy session of the wrong shape', async () => {
    mockDisk.set('sift_session', JSON.stringify({ ...session, cursor: undefined }));
    await expect(store.loadSession()).resolves.toBeNull();
    const err = reported();
    expect(err.constructor).toBe(Error);
    expect(err.message).toBe('Saved session has an unexpected shape');
  });
});

test('never resumes an invalid session, even when its list comes from memory', async () => {
  // The list on mockDisk is valid (JSON turned the date into a string), but the
  // array this store holds, and would resume with, is not.
  const odd = [{ ...track('a'), dateAdded: new Date(0) as unknown as string }];
  await store.saveSession({ ...session, tracks: odd, cursor: 0, kept: [] });
  const result = await store.loadSession();
  expect(result === null || isSiftSession(result)).toBe(true);
});

test('a failed read of the legacy key is reported and offers no session', async () => {
  const error = new Error('disk');
  AsyncStorage.getItem.mockImplementation(async (key: string) => {
    if (key === 'sift_session') throw error;
    return null;
  });
  await expect(store.loadSession()).resolves.toBeNull();
  expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  expect(Sentry.captureException).toHaveBeenCalledWith(error, {
    tags: { flow: 'session-load' },
  });
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
});

test('a session that cannot be set aside leaves a warning breadcrumb', async () => {
  mockDisk.set('sift_session', 'not json {{{');
  AsyncStorage.setItem.mockRejectedValueOnce(new Error('storage full'));
  await expect(store.loadSession()).resolves.toBeNull();
  expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
  expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
    category: 'session',
    message: 'Set aside invalid session failed, left in place: Error: storage full',
    level: 'warning',
  });
  expect(mockDisk.get('sift_session')).toBe('not json {{{');
});

describe('removing the legacy key after a clear', () => {
  test('a clear that removed everything: the next save leaves the legacy key alone', async () => {
    await store.clearSession();
    AsyncStorage.removeItem.mockClear();
    await store.saveSession(session);
    expect(keysRemoved()).toEqual([]);
  });

  test('a clear that failed: the next save still removes the legacy key', async () => {
    AsyncStorage.removeItem.mockRejectedValueOnce(new Error('remove error'));
    await store.clearSession();
    AsyncStorage.removeItem.mockClear();
    await store.saveSession(session);
    expect(keysRemoved()).toEqual(['sift_session']);
  });
});

test('hasSession finds a compact session with no legacy one', async () => {
  await store.saveSession(session);
  expect(mockDisk.has('sift_session')).toBe(false);
  await expect(store.hasSession()).resolves.toBe(true);
});

describe('a legacy playlist session', () => {
  const source = {
    type: 'playlist' as const,
    playlist: { id: 'p1', name: 'Road Trip', trackCount: 3 },
  };
  const { provider: _provider, ...withoutProvider } = session;
  const legacy = { ...withoutProvider, source, pendingKeeps: [] };

  test('saved without a provider records its keeps under Apple Music', async () => {
    mockDisk.set('sift_session', JSON.stringify(legacy));
    await expect(store.loadSession()).resolves.toMatchObject({ cursor: 1 });
    expect(markReviewed.mock.calls).toEqual([['apple-music:playlist:p1', 'a']]);
  });

  test('naming no "- Sifted" playlist remembers none', async () => {
    mockDisk.set('sift_session', JSON.stringify(legacy));
    await store.loadSession();
    expect(rememberSiftedPlaylist).not.toHaveBeenCalled();
  });

  test('naming its "- Sifted" playlist remembers it', async () => {
    mockDisk.set('sift_session', JSON.stringify({ ...legacy, siftedPlaylistId: 's1' }));
    await store.loadSession();
    expect(rememberSiftedPlaylist.mock.calls).toEqual([['apple-music', source, 's1']]);
  });
});
