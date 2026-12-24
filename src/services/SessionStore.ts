import * as Sentry from '@sentry/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SiftSession, Track } from '../types';
import { fromCompact, toCompact, type TracksSlot } from '../utils/sessionFormat';
import { ledgerKey } from '../utils/reviewedLedger';
import {
  isCompactSession,
  isSiftSession,
  isStoredTracks,
  legacyPendingKeeps,
  legacySiftedPlaylistId,
  migrateLegacySession,
  savedBeforeKeepsRemembered,
} from '../utils/validators';
import { markReviewed } from './ReviewedLedgerStore';
import { rememberSiftedPlaylist } from './SiftedImport';

// The saved session, written after every decision. Tracks are stored in two alternating slots, so
// crashes keep one. Legacy `sift_session` blobs load, then are dropped. Old "- Sifted" sessions
// move sent and unsent keeps (not held ones) to the ledger.

// The compact format (#150): the track list once, under its own key, and a
// small record of ids per decision. See utils/sessionFormat.
const STATE_KEY = 'sift_session_v2';
const tracksKey = (slot: TracksSlot) => `sift_session_v2_tracks_${slot}`;
const ALL_TRACKS_KEYS = [tracksKey('a'), tracksKey('b')];
// The pre-#150 JSON blob. Removed only after a compact save, so migration can't lose the sift.
const LEGACY_KEY = 'sift_session';
// Invalid sessions are set aside, not deleted, so validator bugs are recoverable.
const INVALID_SESSION_KEY = 'sift_session.invalid';

// Last written or loaded track list. Rewritten only when the array changes.
let storedTracks: { tracks: readonly Track[]; version: string; slot: TracksSlot } | null = null;
// The slot the compact record on disk points at. A new list never goes
// there, so the record and its list stay a pair until the record moves.
let committedSlot: TracksSlot | null = null;
// Whether the legacy key may still hold a session.
let legacyMayExist = true;
let versionCounter = 0;

// Saves, loads and clears run serially, so a save can't land after clear, or a load read mid-save.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation);
  queue = run.catch(() => undefined);
  return run;
}

export function saveSession(session: SiftSession): Promise<void> {
  return enqueue(async () => {
    try {
      if (storedTracks?.tracks !== session.tracks) {
        const version = `${Date.now().toString(36)}-${(versionCounter += 1)}`;
        const slot: TracksSlot = committedSlot === 'a' ? 'b' : 'a';
        // Forget the old list first, so a failed write retries.
        storedTracks = null;
        await AsyncStorage.setItem(tracksKey(slot), JSON.stringify({ version, tracks: session.tracks }));
        storedTracks = { tracks: session.tracks, version, slot };
      }
      await AsyncStorage.setItem(STATE_KEY, JSON.stringify(toCompact(session, storedTracks)));
      committedSlot = storedTracks.slot;
      if (legacyMayExist) {
        await AsyncStorage.removeItem(LEGACY_KEY);
        legacyMayExist = false;
      }
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'session-save' } });
    }
  });
}

/**
 * Load, migrate and validate the session. Truncated or foreign ones once crashed Setup. Compact
 * wins, else legacy migrates. Invalid ones are reported and moved aside; failed reads leave storage
 * alone.
 */
export function loadSession(): Promise<SiftSession | null> {
  return enqueue(loadQueued);
}

async function loadQueued(): Promise<SiftSession | null> {
  let stateJson: string | null;
  let tracksJson: string | null;
  try {
    stateJson = await AsyncStorage.getItem(STATE_KEY);
    const slot = slotOf(stateJson);
    tracksJson = slot === null ? null : await AsyncStorage.getItem(tracksKey(slot));
  } catch (err) {
    Sentry.captureException(err, { tags: { flow: 'session-load' } });
    return null;
  }
  if (stateJson !== null) {
    try {
      const compact: unknown = JSON.parse(stateJson);
      const stored: unknown = JSON.parse(tracksJson ?? 'null');
      if (!isCompactSession(compact)) throw new Error('Saved session has an unexpected shape');
      if (!isStoredTracks(stored)) throw new Error('Saved session has no valid track list');
      // Reuse the cached list if disk has its version, so the next save doesn't rewrite it.
      const tracks = storedTracks?.version === stored.version ? (storedTracks.tracks as Track[]) : stored.tracks;
      const session = fromCompact(compact, { version: stored.version, tracks });
      if (!session || !isSiftSession(session)) throw new Error('Saved session does not match its track list');
      storedTracks = { tracks: session.tracks, version: stored.version, slot: compact.tracksSlot };
      committedSlot = compact.tracksSlot;
      rememberLegacyKeeps(session, compact);
      return session;
    } catch (err) {
      await setAside(JSON.stringify({ state: stateJson, tracks: tracksJson }), [STATE_KEY, ...ALL_TRACKS_KEYS]);
      Sentry.captureException(err, { tags: { flow: 'session-load' } });
      // A legacy session still on disk is the one this replaced: offer it.
      return loadLegacySession();
    }
  }
  return loadLegacySession();
}

/**
 * Old playlist sessions hold keeps the ledger lacks (sent or pendingKeeps). Record them, so they
 * aren't lost. Repeats harmlessly. The named "- Sifted" is remembered for import after renames
 * (#179).
 */
function rememberLegacyKeeps(session: SiftSession, stored: unknown, legacy = savedBeforeKeepsRemembered(stored)): void {
  if (session.source?.type !== 'playlist' || !legacy) return;
  const provider = session.provider ?? 'apple-music';
  const key = ledgerKey(provider, session.source);
  const siftedId = legacySiftedPlaylistId(stored);
  if (siftedId) void rememberSiftedPlaylist(provider, session.source, siftedId);
  // A keep still held for Undo isn't sent: Resume sends it, or Undo takes it back.
  const held = session.pending?.trackId;
  const sent = session.kept.filter((track) => track.id !== held);
  for (const track of [...legacyPendingKeeps(stored), ...sent]) void markReviewed(key, track.id);
}

/** The slot a stored record names, or null when there is none or it can't be read. */
function slotOf(stateJson: string | null): TracksSlot | null {
  try {
    // No record parses as JSON null, and reading a field of null throws: no slot.
    const slot: unknown = (JSON.parse(String(stateJson)) as { tracksSlot?: unknown }).tracksSlot;
    return slot === 'a' || slot === 'b' ? slot : null;
  } catch {
    return null;
  }
}

async function loadLegacySession(): Promise<SiftSession | null> {
  let json: string | null;
  try {
    json = await AsyncStorage.getItem(LEGACY_KEY);
  } catch (err) {
    Sentry.captureException(err, { tags: { flow: 'session-load' } });
    return null;
  }
  if (json === null) {
    legacyMayExist = false;
    return null;
  }
  try {
    const parsed = migrateLegacySession(JSON.parse(json));
    if (isSiftSession(parsed)) {
      // Fields this build no longer has stay behind.
      const {
        pendingKeeps: _pendingKeeps,
        siftedPlaylistId: _siftedPlaylistId,
        ...session
      } = parsed as SiftSession & { pendingKeeps?: unknown; siftedPlaylistId?: unknown };
      // Every session saved in this shape predates remembered keeps.
      rememberLegacyKeeps(session, parsed, true);
      return session;
    }
    throw new Error('Saved session has an unexpected shape');
  } catch (err) {
    // Set aside first, so a failure breadcrumbs the one event.
    await setAside(json, [LEGACY_KEY]);
    Sentry.captureException(err, { tags: { flow: 'session-load' } });
    return null;
  }
}

/** Move an invalid session's raw JSON aside; keep it in place if that fails. */
async function setAside(raw: string, keys: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(INVALID_SESSION_KEY, raw);
  } catch (err) {
    Sentry.addBreadcrumb({
      category: 'session',
      message: `Set aside invalid session failed, left in place: ${err}`,
      level: 'warning',
    });
    return;
  }
  await removeKeys(keys);
}

/** Remove keys; false (and a breadcrumb) when one couldn't be removed. */
async function removeKeys(keys: string[]): Promise<boolean> {
  try {
    for (const key of keys) await AsyncStorage.removeItem(key);
    return true;
  } catch (err) {
    Sentry.addBreadcrumb({
      category: 'session',
      message: `Clear session failed: ${err}`,
      level: 'warning',
    });
    return false;
  }
}

export function clearSession(): Promise<void> {
  return enqueue(async () => {
    storedTracks = null;
    committedSlot = null;
    if (await removeKeys([STATE_KEY, ...ALL_TRACKS_KEYS, LEGACY_KEY])) legacyMayExist = false;
  });
}

export async function hasSession(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(STATE_KEY)) !== null || (await AsyncStorage.getItem(LEGACY_KEY)) !== null;
  } catch (err) {
    Sentry.addBreadcrumb({
      category: 'session',
      message: `Check session failed: ${err}`,
      level: 'warning',
    });
    return false;
  }
}
