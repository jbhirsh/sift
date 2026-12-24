import * as Sentry from '@sentry/react-native';
import { File, Paths } from 'expo-file-system';
import { MusicProvider, RemovalRecord, SiftSource } from '../types';
import { isLegacyLocalFileRecord, isRemovalRecord } from '../utils/validators';

const HISTORY_NAME = 'removal-history.json';
// Rewrites go here then move over, so a kill can't truncate history, which would re-offer removed
// songs.
const NEXT_NAME = 'removal-history.next.json';
const historyFile = new File(Paths.document, HISTORY_NAME);

async function writeHistory(records: RemovalRecord[]): Promise<void> {
  const next = new File(Paths.document, NEXT_NAME);
  // Awaited: write() returns a promise since expo-file-system 58, and the
  // move must not start before the copy is complete.
  await next.write(JSON.stringify(records));
  await next.move(new File(Paths.document, HISTORY_NAME), { overwrite: true });
}

/** A complete newer copy from a killed rewrite: move deletes first, so only this may remain. */
async function interruptedRewrite(): Promise<unknown[] | null> {
  const next = new File(Paths.document, NEXT_NAME);
  if (!next.exists) return null;
  try {
    const parsed: unknown = JSON.parse(await next.text());
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Cut short: the history itself is still the latest.
  }
  return null;
}

type HistoryRead =
  | {
      readable: true;
      records: RemovalRecord[];
      /** Entries left out of `records`; a rewrite would lose them. */
      dropped: number;
      /** How many of `dropped` are legacy local-file records (null id). */
      legacy: number;
    }
  | { readable: false; error: Error };

/**
 * Read and validate history. Arrays keep usable records, counting dropped ones; unparseable files
 * are unreadable. Mutations back up first. I/O errors propagate.
 */
async function readHistory(): Promise<HistoryRead> {
  let parsed: unknown = await interruptedRewrite();
  if (parsed == null) {
    if (!historyFile.exists) return { readable: true, records: [], dropped: 0, legacy: 0 };
    const json = await historyFile.text();
    try {
      parsed = JSON.parse(json);
    } catch (err) {
      return { readable: false, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }
  if (!Array.isArray(parsed)) {
    return { readable: false, error: new Error('Removal history is not an array') };
  }
  const records = parsed.filter(isRemovalRecord);
  const dropped = parsed.length - records.length;
  // Never more than `dropped`: a legacy record (null id) is never a valid one.
  const legacy = parsed.filter(isLegacyLocalFileRecord).length;
  return { readable: true, records, dropped, legacy };
}

interface MutationBase {
  records: RemovalRecord[];
  /** True when the file was backed up and must be rewritten from `records`. */
  reset: boolean;
}

/**
 * The history mutations build on. A file a rewrite would lose data from is copied aside first
 * (failure aborts). Corruption goes to Sentry; dropped local-file records leave a breadcrumb.
 * `reset` forces a write, avoiding repeat backups.
 */
async function loadForMutation(): Promise<MutationBase> {
  const result = await readHistory();
  if (result.readable && result.dropped === 0) {
    return { records: result.records, reset: false };
  }
  const backupName = `removal-history.corrupt-${Date.now()}.json`;
  await historyFile.copy(new File(Paths.document, backupName));
  if (!result.readable) {
    Sentry.captureException(result.error, {
      tags: { flow: 'removal-history-backup' },
      extra: { backup: backupName },
    });
    return { records: [], reset: true };
  }
  const malformed = result.dropped - result.legacy;
  if (malformed > 0) {
    Sentry.captureException(new Error(`Dropped ${malformed} malformed removal-history record(s)`), {
      tags: { flow: 'removal-history-backup' },
      extra: { backup: backupName, legacy: result.legacy },
    });
  } else {
    Sentry.addBreadcrumb({
      category: 'removal-history',
      message: `Dropped ${result.legacy} legacy local-file record(s); backup ${backupName}`,
      level: 'info',
    });
  }
  return { records: result.records, reset: true };
}

// Mutations are read-filter-write on one file. Overlaps would resurrect removed records from stale
// snapshots, so chain them. Links never reject.
let mutationQueue: Promise<unknown> = Promise.resolve();

function enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
  const run = mutationQueue.then(operation);
  // Defensive: operations catch internally, but a rejected link must never
  // block every future mutation.
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function logRemoval(record: RemovalRecord): Promise<void> {
  return enqueueMutation(async () => {
    try {
      const { records: history } = await loadForMutation();
      history.push(record);
      await writeHistory(history);
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'removal-history-log' } });
    }
  });
}

/**
 * Drop a playlist source's records (Start Over), except collected ones, never un-removed. Returns
 * false on failed rewrite so callers surface it.
 */
export function clearHistoryForSource(playlistId: string): Promise<boolean> {
  return enqueueMutation(async () => {
    try {
      const { records: history } = await loadForMutation();
      const filtered = history.filter(
        (r) => r.collected === true || !(r.source.type === 'playlist' && r.source.playlist.id === playlistId),
      );
      await writeHistory(filtered);
      return true;
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'removal-history-clear' } });
      return false;
    }
  });
}

/**
 * Validated history for reading. Drops are quiet (mutations report), to avoid an event per load.
 * Unreadable reads empty and reports.
 */
export async function loadHistory(): Promise<RemovalRecord[]> {
  try {
    const result = await readHistory();
    if (result.readable) return result.records;
    Sentry.captureException(result.error, { tags: { flow: 'removal-history-load' } });
    return [];
  } catch (err) {
    Sentry.captureException(err, { tags: { flow: 'removal-history-load' } });
    return [];
  }
}

/** Drop a restored track's records for a source. Best-effort; writes only if changed or reset. */
export function removeFromHistory(trackId: string, source: SiftSource): Promise<void> {
  return enqueueMutation(async () => {
    try {
      const { records: history, reset } = await loadForMutation();
      const filtered = history.filter((r) => !(r.track.id === trackId && sameSource(r.source, source)));
      // After a reset, rewrite even without matches, or each Restore re-backs up.
      if (reset || filtered.length !== history.length) {
        await writeHistory(filtered);
      }
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'removal-history-remove' } });
    }
  });
}

/** Drop a track's records across sifts, for Restore with collecting providers. Best-effort. */
export function forgetRemovals(trackId: string, provider: MusicProvider): Promise<void> {
  return enqueueMutation(async () => {
    try {
      const { records: history, reset } = await loadForMutation();
      const filtered = history.filter((r) => !(r.track.id === trackId && r.provider === provider));
      if (reset || filtered.length !== history.length) {
        await writeHistory(filtered);
      }
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'removal-history-remove' } });
    }
  });
}

/** Two sources match when their type (and, for playlists, their id) are equal. */
function sameSource(a: SiftSource, b: SiftSource): boolean {
  if (a.type === 'playlist' && b.type === 'playlist') {
    return a.playlist.id === b.playlist.id;
  }
  return a.type === b.type;
}
