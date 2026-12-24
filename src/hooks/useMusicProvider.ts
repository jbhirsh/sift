import { useEffect, useRef, useCallback } from 'react';
import { Alert, Linking } from 'react-native';
import * as Sentry from '@sentry/react-native';
import { useSift } from '../context/SiftContext';
import { useMusicProviderService } from '../context/MusicProviderContext';
import { forgetRemovals, logRemoval, loadHistory, removeFromHistory } from '../services/RemovalHistoryStore';
import { sortTracks } from '../utils/sorting';
import { TrackIndex } from '../utils/trackIdentity';
import { APPLE_REMOVED_PLAYLIST, collectedRemovalIds, collectsRemovals } from '../utils/libraryRemovals';
import { ledgerKey } from '../utils/reviewedLedger';
import { AddShortfallError, batches } from '../utils/musicKit';
import { ACCESS_REQUIRED, keptSaveRetryable, loadFailureMessage, siftedPlaylistName } from '../utils/sessionCopy';
import { matchesFilter } from '../utils/trackFilter';
import { withoutIds } from '../utils/withoutIds';
import { loadReviewedIds, markReviewed, unmarkReviewed } from '../services/ReviewedLedgerStore';
import { importSiftedKeeps } from '../services/SiftedImport';
import { deletedInMusicCount } from '../services/DeletedInMusic';
import { loadPlaylistTracksOnce } from '../services/playlistLoads';
import { trace } from '../services/trace';
import { mark } from '../services/e2eMarks';
import type { MusicProvider, Playlist, SiftSource, Track } from '../types';

const SKIP_SECONDS = 15;

// Done's save adds songs this many per batch. Each is a queued write with its own stall timeout. So
// large saves don't time out, and timed-out batches leave little landing.
export const KEPT_SAVE_BATCH = 10;

// How long a save waits for earlier library writes to finish before it
// reads "<name> - Sifted". One that timed out may still be adding songs; a
// save that read the playlist meanwhile would add them again.
export const KEPT_SAVE_SETTLE_MS = 15000;

export const STILL_FINISHING = 'Music is still finishing an earlier change. Try again in a moment.';

// One kept-songs save at a time launch-wide, or two would add duplicates or create playlists twice.
// Module-scoped, as remounting makes a new hook. Links never reject.
let keptSaveQueue: Promise<unknown> = Promise.resolve();
// "<name> - Sifted" playlists made this launch: preferred among several. Without findPlaylists,
// used even before the library lists them.
const createdKeptPlaylists = new Map<string, string>();

/** Forget the playlists saves made, as a fresh launch would. For tests. */
export function resetKeptSaves(): void {
  createdKeptPlaylists.clear();
  keptSaveQueue = Promise.resolve();
}

/** What a kept-songs save did (Done's message says it). */
export interface KeptSaveResult {
  /** The "<name> - Sifted" playlist saved to. */
  playlistName: string;
  /** The playlist sifted. */
  sourceName: string;
  /** Songs remembered as kept that are still in the source playlist. */
  kept: number;
  /** How many of them this save added. */
  added: number;
  /** How many had no song for Music to add (couldn't be found): not worth retrying. */
  notAdded: number;
  /** Songs remembered as kept that are no longer in the source playlist. */
  leftOut: number;
}

/** Whether the promise settles within ms; the timer never outlives it. */
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Max retries per song per launch (#151), so unremovable songs don't retry forever.
export const MAX_REMOVAL_RETRIES = 3;
// Launch-wide: retries from any screen mustn't overlap or reset.
const removalRetryAttempts = new Map<string, number>();
// The retry under way, if any. A Restore waits for it, so a retry's remove
// can't land after the song was restored.
let removalRetryInFlight: Promise<void> | null = null;
// Songs a Restore is undoing right now: a retry leaves them alone.
const restoringIds = new Set<string>();
// Removals under way. Restore waits, or the last card's still-running Remove would undo it.
const removalsInFlight = new Map<string, Promise<void>>();
// Restores under way: a second joins the first, avoiding double adds.
const restoresInFlight = new Map<string, Promise<boolean>>();
// Which load counts (#177). Only the latest dispatches; Cancel advances it. Launch-wide: new loads
// supersede older ones.
let loadGeneration = 0;

/** Forget the retry bookkeeping, as a fresh launch would. Exported for tests. */
export function resetRemovalRetries(): void {
  removalRetryAttempts.clear();
  removalRetryInFlight = null;
  restoringIds.clear();
  removalsInFlight.clear();
  restoresInFlight.clear();
}

/** Whether a restore of this song is running (from Done or the decisions list). */
function restoreUnderWay(trackId: string): boolean {
  return restoresInFlight.has(trackId);
}

/**
 * The music provider's operations, wired to SiftContext. The provider itself
 * and the playback poller are shared, owned by MusicProviderHost (#144).
 */
export function useMusicProvider() {
  const { state, dispatch } = useSift();
  const providerRef = useMusicProviderService();

  // The load this instance has under way (its generation), if any.
  const loadingInProgressRef = useRef<number | null>(null);
  // What a removal retry needs, read when it runs rather than when it was
  // scheduled. The source is the one the removed songs came from.
  const removalState = {
    failedRemovalIds: state.failedRemovalIds,
    removed: state.removed,
    source: state.activeSource ?? state.source,
    provider: state.provider,
  };
  const removalStateRef = useRef(removalState);
  useEffect(() => {
    removalStateRef.current = removalState;
  });

  // ── Provider methods ──────────────────────────────────

  /** Whether the provider is already authorized (no prompt). */
  const isAuthorized = useCallback(async (): Promise<boolean> => {
    return providerRef.current.isAuthorized();
  }, [providerRef]);

  /**
   * Prompt for authorization and mirror the result into connectionStatus.
   * Only call this when {@link isAuthorized} is false — it opens the provider's
   * consent flow (e.g. Apple Music's permission prompt).
   */
  const authorize = useCallback(async (): Promise<boolean> => {
    dispatch({ type: 'SET_CONNECTION_STATUS', status: 'checking' });
    try {
      const granted = await providerRef.current.requestAuthorization();
      dispatch({
        type: 'SET_CONNECTION_STATUS',
        status: granted ? 'connected' : 'disconnected',
      });
      return granted;
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'authorize' } });
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'disconnected' });
      return false;
    }
  }, [providerRef, dispatch]);

  /** Ensure library access, asking if needed. On refusal, offer Settings: iOS asks only once. */
  const ensureAccess = useCallback(
    async (stillWanted: () => boolean = () => true): Promise<boolean> => {
      // Either way access is granted, say so: Settings shows connectionStatus,
      // which otherwise stays "Not checked" for the whole launch.
      if ((await providerRef.current.isAuthorized()) || (await providerRef.current.requestAuthorization())) {
        dispatch({ type: 'SET_CONNECTION_STATUS', status: 'connected' });
        return true;
      }
      // Asked for by a load that was cancelled since: say nothing.
      if (!stillWanted()) return false;
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'disconnected' });
      Alert.alert('Music Access Required', 'Sift needs access to your music library. Please enable it in Settings.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
      return false;
    },
    [providerRef, dispatch],
  );

  const play = useCallback(
    async (trackID: string, position?: number) => {
      try {
        await providerRef.current.play(trackID, position);
        dispatch({ type: 'SET_PLAYBACK_FAILED', trackId: null });
        dispatch({ type: 'SET_IS_PLAYING', isPlaying: true });
        dispatch({ type: 'SET_PLAYBACK_POSITION', position: position ?? 0 });
      } catch (err) {
        Sentry.addBreadcrumb({
          category: 'playback',
          message: `Play failed: ${err}`,
          level: 'warning',
        });
        // The player says so, rather than sitting at 0:00.
        dispatch({ type: 'SET_PLAYBACK_FAILED', trackId: trackID });
      }
    },
    [providerRef, dispatch],
  );

  const pause = useCallback(async () => {
    try {
      await providerRef.current.pause();
      dispatch({ type: 'SET_IS_PLAYING', isPlaying: false });
    } catch (err) {
      Sentry.addBreadcrumb({
        category: 'playback',
        message: `Pause failed: ${err}`,
        level: 'warning',
      });
    }
  }, [providerRef, dispatch]);

  /** Pause and reset the position: the current track is being replaced. */
  const stop = useCallback(async () => {
    await pause();
    dispatch({ type: 'SET_PLAYBACK_POSITION', position: 0 });
  }, [pause, dispatch]);

  const resume = useCallback(async () => {
    try {
      await providerRef.current.resume();
      dispatch({ type: 'SET_IS_PLAYING', isPlaying: true });
    } catch (err) {
      Sentry.addBreadcrumb({
        category: 'playback',
        message: `Resume failed: ${err}`,
        level: 'warning',
      });
    }
  }, [providerRef, dispatch]);

  const seek = useCallback(
    (position: number) => {
      providerRef.current.seek(position);
      dispatch({ type: 'SET_PLAYBACK_POSITION', position });
    },
    [providerRef, dispatch],
  );

  /** Where a track's preview sits in the full track (a chorus hint); null when unknown. */
  const previewOffset = useCallback(
    async (trackID: string): Promise<number | null> => (await providerRef.current.previewOffset?.(trackID)) ?? null,
    [providerRef],
  );

  const togglePlayPause = useCallback(async () => {
    if (state.isPlaying) {
      await pause();
    } else {
      await resume();
    }
  }, [state.isPlaying, pause, resume]);

  const skipForward = useCallback(() => {
    const currentTrack = state.tracks[state.cursor];
    if (!currentTrack) return;
    const { position } = providerRef.current.getPlaybackState();
    const newPos = Math.min(currentTrack.duration, position + SKIP_SECONDS);
    providerRef.current.seek(newPos);
    dispatch({ type: 'SET_PLAYBACK_POSITION', position: newPos });
  }, [providerRef, state.tracks, state.cursor, dispatch]);

  const skipBackward = useCallback(() => {
    const { position } = providerRef.current.getPlaybackState();
    const newPos = Math.max(0, position - SKIP_SECONDS);
    providerRef.current.seek(newPos);
    dispatch({ type: 'SET_PLAYBACK_POSITION', position: newPos });
  }, [providerRef, dispatch]);

  const loadPlaylists = useCallback(async (): Promise<Playlist[]> => {
    try {
      const isAuth = await providerRef.current.isAuthorized();
      if (!isAuth) {
        const granted = await providerRef.current.requestAuthorization();
        if (!granted) return [];
      }
      const playlists = await providerRef.current.loadPlaylists?.();
      return playlists ?? [];
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'load-playlists' } });
      return [];
    }
  }, [providerRef]);

  const loadTracks = useCallback(
    async (options?: { skipFiltering?: boolean }) => {
      if (loadingInProgressRef.current !== null) {
        Sentry.addBreadcrumb({
          category: 'music-provider',
          message: 'loadTracks skipped — already in progress',
          level: 'debug',
        });
        return;
      }
      loadGeneration += 1;
      const generation = loadGeneration;
      loadingInProgressRef.current = generation;
      // Dispatch via send: after Cancel or a newer load, nothing changes.
      const current = () => generation === loadGeneration;
      // A late answer to a cancelled load, dropped: in the E2E trace, and
      // marked for flow 26 (services/e2eMarks).
      const dropped = (type: string) => {
        trace('load-dropped', { type });
        mark('load-discarded');
      };
      const send: typeof dispatch = (action) => {
        if (current()) dispatch(action);
        else dropped(action.type);
      };

      const shouldFilter = !options?.skipFiltering;
      const source = state.source;
      const filter = state.filter;
      const label = source.type === 'playlist' ? `"${source.playlist.name}"` : 'library';

      send({ type: 'SET_LOAD_PROGRESS', progress: 0, message: `Loading ${label}…` });
      send({ type: 'SET_PHASE', phase: 'loading' });

      try {
        if (!(await ensureAccess(current))) {
          send({ type: 'SET_LOAD_ERROR', error: ACCESS_REQUIRED });
          return;
        }
        if (!current()) {
          dropped('access');
          return;
        }

        send({ type: 'SET_LOAD_PROGRESS', progress: 0.3, message: 'Fetching tracks…' });

        let tracks: Track[];
        let unfilteredCount: number;
        // Drop counts per filter, so the empty message distinguishes "sifted" from "removed".
        let filteredAsRemoved = 0;
        let filteredAsReviewed = 0;
        if (source.type === 'playlist') {
          // Shared with Setup's "- Sifted" import of it, if that's loading
          // it now (#179): the playlist is fetched once.
          const result = await loadPlaylistTracksOnce(providerRef.current, source.playlist.id);
          if (!result) throw new Error('This provider does not support playlist loading');
          tracks = result;
          unfilteredCount = tracks.length;
          // Cancelled while it loaded: leave the rest (the import included).
          if (!current()) {
            dropped('playlist-tracks');
            return;
          }
          // Keeps an older build saved to "<name> - Sifted", into the ledger
          // first (once per playlist), so the filter below counts them.
          await importSiftedKeeps(providerRef.current, state.provider, source, result);

          if (shouldFilter) {
            // Leave out songs kept in this playlist's earlier sifts (#143). By id: keeps came from
            // this same load.
            const reviewedIds = await loadReviewedIds(ledgerKey(state.provider, source));
            ({ tracks, dropped: filteredAsReviewed } = withoutIds(tracks, reviewedIds));

            if (!collectsRemovals(state.provider)) {
              // Exclude tracks previously removed from this playlist
              const history = await loadHistory();
              const removedIds = new Set(
                history
                  .filter((r) => r.source.type === 'playlist' && r.source.playlist.id === source.playlist.id)
                  .map((r) => r.track.id),
              );
              ({ tracks, dropped: filteredAsRemoved } = withoutIds(tracks, removedIds));
            }
          }
          if (collectsRemovals(state.provider)) {
            // Skip previously removed songs, waiting in "Sift — Removed". Applies even with
            // skipFiltering: Start Over un-removes nothing.
            const removedIds = collectedRemovalIds(await loadHistory(), state.provider);
            ({ tracks, dropped: filteredAsRemoved } = withoutIds(tracks, removedIds));
          }
        } else {
          tracks = await providerRef.current.loadLibrary();
          unfilteredCount = tracks.length;
          if (collectsRemovals(state.provider)) {
            // Skip earlier removals (#139). Apple Music never removes from the library, so they'd
            // reappear. Applies with skipFiltering. A truly deleting provider wouldn't need this.
            const removedIds = collectedRemovalIds(await loadHistory(), state.provider);
            ({ tracks, dropped: filteredAsRemoved } = withoutIds(tracks, removedIds));
          }
          if (shouldFilter) {
            // Leave out songs kept in earlier library sifts (#143), by id. Skips come back.
            // "Include songs I've already sifted" passes skipFiltering.
            const reviewedIds = await loadReviewedIds(ledgerKey(state.provider, source));
            ({ tracks, dropped: filteredAsReviewed } = withoutIds(tracks, reviewedIds));
          }
        }

        // Setup's Plays and Added limits, after the rest: the messages below
        // blame these only for what they themselves left out.
        // (With no limits set, every song matches.)
        const now = new Date();
        const beforeLimits = tracks.length;
        tracks = tracks.filter((t) => matchesFilter(t, filter, now));
        const limitsLeftOut = tracks.length < beforeLimits;

        Sentry.addBreadcrumb({
          category: 'music-provider',
          // Not the playlist's name (#147).
          message: `Loaded ${tracks.length} tracks from ${source.type === 'playlist' ? 'a playlist' : 'the library'}`,
          level: 'info',
        });

        // Never sift zero tracks: no card, no way out. Say whether filters emptied it (and which)
        // or the source is empty.
        if (tracks.length === 0) {
          const error = limitsLeftOut
            ? `No songs ${source.type === 'playlist' ? 'in this playlist ' : ''}match your Plays and Added choices.`
            : // Nothing else empties a playlist that had songs: without
              // shouldFilter only the removal filter runs.
              source.type === 'playlist' && unfilteredCount > 0
              ? filteredAsRemoved === 0
                ? 'You\u2019ve sifted every song in this playlist. Turn on \u201cInclude songs I\u2019ve already sifted\u201d to go through them again.'
                : filteredAsReviewed === 0
                  ? 'All tracks in this playlist were removed in a previous sift.'
                  : 'All tracks in this playlist have already been sifted or removed.'
              : source.type === 'playlist'
                ? 'This playlist has no tracks to sift.'
                : filteredAsReviewed > 0
                  ? 'You\u2019ve sifted every song in your library. Turn on \u201cInclude songs I\u2019ve already sifted\u201d to go through them again.'
                  : filteredAsRemoved > 0
                    ? 'Every song in your library was removed in a previous sift.'
                    : 'Your library has no tracks to sift.';
          send({ type: 'SET_LOAD_ERROR', error });
          return;
        }

        send({ type: 'SET_LOAD_PROGRESS', progress: 0.9, message: 'Sorting tracks…' });
        send({ type: 'LOAD_TRACKS', tracks: sortTracks(tracks, state.sortOrder) });
      } catch (err) {
        // The raw error goes to Sentry; the user gets plain words (#174).
        Sentry.captureException(err, { tags: { flow: 'load-tracks' } });
        send({ type: 'SET_LOAD_ERROR', error: loadFailureMessage(source, err) });
      } finally {
        if (loadingInProgressRef.current === generation) loadingInProgressRef.current = null;
      }
    },
    [providerRef, dispatch, ensureAccess, state.source, state.sortOrder, state.provider, state.filter],
  );

  /** Loading's Cancel (#177): back to Setup; the running load's result is dropped. */
  const cancelLoad = useCallback(() => {
    loadGeneration += 1;
    loadingInProgressRef.current = null;
    dispatch({ type: 'CANCEL_LOAD' });
    providerRef.current.loadCancelled?.();
  }, [dispatch, providerRef]);

  /**
   * Retry failed removals (#151). Check each first: one may have landed, and repeating would
   * duplicate in "Sift — Removed". Failures stay, up to MAX_REMOVAL_RETRIES.
   */
  const retryFailedRemovals = useCallback(async (): Promise<void> => {
    if (removalRetryInFlight) return;
    const { failedRemovalIds, removed, source, provider } = removalStateRef.current;
    const service = providerRef.current;
    const collecting = collectsRemovals(provider);
    const remove =
      source.type === 'playlist' && !collecting
        ? async (id: string) => {
            await service.removeFromPlaylist(source.playlist.id, [id]);
          }
        : (id: string) => service.removeFromLibrary([id]);
    const due = removed.filter(
      (track) => failedRemovalIds.includes(track.id) && (removalRetryAttempts.get(track.id) ?? 0) < MAX_REMOVAL_RETRIES,
    );
    // Nothing due: don't hold the in-flight slot, which would turn away
    // another screen's retry that has work.
    if (due.length === 0) return;
    // Still removed and failed, read now: a Restore or other retry may have settled it.
    const stillDue = (id: string) =>
      !restoringIds.has(id) &&
      removalStateRef.current.failedRemovalIds.includes(id) &&
      removalStateRef.current.removed.some((t) => t.id === id);
    const run = async () => {
      for (const track of due) {
        if (!stillDue(track.id)) continue;
        const attempt = (removalRetryAttempts.get(track.id) ?? 0) + 1;
        removalRetryAttempts.set(track.id, attempt);
        try {
          const landed = await service.removalLanded(source, track.id);
          if (!landed) await remove(track.id);
          // The failed removal dropped its record; now landed, record it again.
          if (collecting) {
            await logRemoval({
              track,
              source,
              provider,
              removedAt: new Date().toISOString(),
              collected: true,
            });
          }
          dispatch({ type: 'CLEAR_REMOVAL_FAILURE', trackId: track.id, error: track.name });
        } catch (err) {
          Sentry.addBreadcrumb({
            category: 'music-provider',
            message: `retryFailedRemovals: ${track.id} still failing (attempt ${attempt} of ${MAX_REMOVAL_RETRIES}): ${err instanceof Error ? err.message : String(err)}`,
            level: 'warning',
          });
        }
      }
    };
    removalRetryInFlight = run();
    try {
      await removalRetryInFlight;
    } finally {
      removalRetryInFlight = null;
    }
  }, [providerRef, dispatch]);

  const removeNow = useCallback(
    // report: whether this removal belongs to the sift in state, whose
    // failures it shows and retries.
    async (track: Track, source: SiftSource, provider: MusicProvider, report: boolean) => {
      const collecting = collectsRemovals(provider);
      // Already in "Sift — Removed"; removing again would duplicate it (#139).
      if (collecting && collectedRemovalIds(await loadHistory(), provider).has(track.id)) return;
      // Log the removal before attempting it — the user's intent is what
      // matters, and a playlist's failed removal stays filtered out.
      await logRemoval({
        track,
        source,
        provider,
        removedAt: new Date().toISOString(),
        ...(collecting ? { collected: true } : {}),
      });
      try {
        if (source.type === 'playlist' && !collecting) {
          await providerRef.current.removeFromPlaylist(source.playlist.id, [track.id]);
        } else {
          await providerRef.current.removeFromLibrary([track.id]);
        }
      } catch (err) {
        Sentry.captureException(err, { tags: { flow: 'remove-track' } });
        if (report) dispatch({ type: 'ADD_REMOVAL_ERROR', error: track.name, failedRemovalId: track.id });
        // A failed removal left the song in place: drop its record so it's offered again.
        if (collecting) await removeFromHistory(track.id, source);
        return;
      }
      // This one landed, so the connection works: retry any that failed.
      if (report) await retryFailedRemovals();
    },
    [providerRef, dispatch, retryFailedRemovals],
  );

  /**
   * Remove from the sifted source, or `from` (a discarded session's source), whose failure goes to
   * Sentry only.
   */
  const removeTrack = useCallback(
    (track: Track, from?: { source: SiftSource; provider: MusicProvider }): Promise<void> => {
      const run = from
        ? removeNow(track, from.source, from.provider, false)
        : removeNow(track, state.source, state.provider, true);
      const settled = run.finally(() => {
        if (removalsInFlight.get(track.id) === settled) removalsInFlight.delete(track.id);
      });
      removalsInFlight.set(track.id, settled);
      return settled;
    },
    [removeNow, state.source, state.provider],
  );

  /** Undo a song's removal. Resolves to whether it worked; a failure is shown as a removal error. */
  const restoreNow = useCallback(
    async (track: Track): Promise<boolean> => {
      // A retry (#151) mustn't land after the restore: wait it out, block new ones.
      restoringIds.add(track.id);
      try {
        await removalRetryInFlight;
        await removalsInFlight.get(track.id);
        const source = state.source;
        const service = providerRef.current;
        if (collectsRemovals(state.provider)) {
          // Apple Music Remove only adds to "Sift — Removed"; Restore takes it out (#139). Nothing
          // coming out is fine if removal failed. If it's still there (unmatched id), Restore fails
          // and says so.
          const out = await service.restoreRemoved([track.id]);
          if (out === 0 && (await service.removalLanded(source, track.id))) {
            throw new Error(`Couldn\u2019t take it out of "${APPLE_REMOVED_PLAYLIST}". Try again.`);
          }
          // Removed in any sift, it's restored for every sift.
          await forgetRemovals(track.id, state.provider);
        } else {
          // A failed playlist removal may not have happened: then re-adding would duplicate, so
          // only forget. Ask the service: one can fail after taking effect, or not be in state yet.
          if (source.type === 'playlist') {
            const stillThere = !(await service.removalLanded(source, track.id));
            if (!stillThere) await service.addToPlaylist(source.playlist.id, [track.id]);
          } else {
            await service.addToLibrary([track.id]);
          }
          // Purge the history record so the track isn't filtered; Done's Restore then records it
          // kept.
          await removeFromHistory(track.id, source);
        }
        // Nothing left to retry: the song is back where it was.
        dispatch({ type: 'CLEAR_REMOVAL_FAILURE', trackId: track.id, error: track.name });
        dispatch({ type: 'RESTORE_TRACK', trackId: track.id });
        return true;
      } catch (err) {
        Sentry.captureException(err, { tags: { flow: 'restore-track' } });
        const message = err instanceof Error ? err.message : 'Failed to restore track';
        dispatch({ type: 'ADD_REMOVAL_ERROR', error: `${track.name}: ${message}` });
        return false;
      } finally {
        restoringIds.delete(track.id);
      }
    },
    [providerRef, dispatch, state.source, state.provider],
  );

  const restoreTrack = useCallback(
    (track: Track): Promise<boolean> => {
      const running = restoresInFlight.get(track.id);
      if (running) return running;
      const run = restoreNow(track).finally(() => restoresInFlight.delete(track.id));
      restoresInFlight.set(track.id, run);
      return run;
    },
    [restoreNow],
  );

  /**
   * Done's "Save kept songs as a playlist": ledger-kept songs still in the playlist go into "<name>
   * - Sifted" (found or created). Adds only missing ones, batched and serialized, after
   * writesSettled. One save at a time. Retries add the rest.
   */
  const saveKeptPlaylist = useCallback((): Promise<KeptSaveResult> => {
    const source = state.activeSource ?? state.source;
    const provider = state.provider;
    if (source.type !== 'playlist') {
      return Promise.reject(new Error('Only a playlist sift saves its kept songs as a playlist'));
    }
    const run = keptSaveQueue.then(async (): Promise<KeptSaveResult> => {
      const playlistName = siftedPlaylistName(source.playlist.name);
      const sourceName = source.playlist.name;
      try {
        const service = providerRef.current;
        // An earlier timed-out write may still be landing; wait before reading.
        if (service.writesSettled && !(await settlesWithin(service.writesSettled(), KEPT_SAVE_SETTLE_MS))) {
          throw new Error(STILL_FINISHING);
        }
        // Read after the queue: keeps recorded while an earlier save ran count.
        const remembered = [...(await loadReviewedIds(ledgerKey(provider, source)))];
        if (remembered.length === 0) return { playlistName, sourceName, kept: 0, added: 0, notAdded: 0, leftOut: 0 };
        // Only songs still in the playlist: ledger ids from removed songs can't be matched.
        const loadPlaylistTracks = service.loadPlaylistTracks?.bind(service);
        if (!loadPlaylistTracks) throw new Error('This provider does not support playlist loading');
        const sourceTracks = await loadPlaylistTracks(source.playlist.id);
        if (!sourceTracks) throw new Error('This provider does not support playlist loading');
        const inSource = new Map(sourceTracks.map((t) => [t.id, t]));
        const kept = remembered.flatMap((id) => inSource.get(id) ?? []);
        const leftOut = remembered.length - kept.length;
        if (kept.length === 0) return { playlistName, sourceName, kept: 0, added: 0, notAdded: 0, leftOut };
        const addToPlaylist = service.addToPlaylist.bind(service);

        const listed = service.findPlaylists
          ? await service.findPlaylists(playlistName)
          : ((await service.loadPlaylists?.())?.filter((p) => p.name === playlistName).map((p) => p.id) ?? []);
        const mine = createdKeptPlaylists.get(playlistName);
        let playlistId = mine != null && (listed.includes(mine) || !service.findPlaylists) ? mine : listed[0];
        let missing: string[];
        if (playlistId == null) {
          playlistId = await service.createPlaylist(playlistName);
          createdKeptPlaylists.set(playlistName, playlistId);
          missing = kept.map((t) => t.id);
        } else {
          // Apple Music gives new ids in playlists: compare by name, artist, duration.
          const present = new TrackIndex(await loadPlaylistTracks(playlistId));
          missing = kept.filter((t) => !present.has(t)).map((t) => t.id);
        }
        // Try every batch. Unresolved songs are counted: retrying won't find them. Refused ones
        // fail the save for Retry. A QueueStallError batch may still add; the next save waits
        // (writesSettled), avoiding duplicates.
        let added = 0;
        let notAdded = 0;
        let refused = 0;
        let failure: unknown = null;
        for (const batch of batches(missing, KEPT_SAVE_BATCH)) {
          try {
            await addToPlaylist(playlistId, batch);
            added += batch.length;
          } catch (err) {
            if (err instanceof AddShortfallError) {
              added += err.added;
              notAdded += err.unresolved;
              refused += err.failed;
            } else {
              failure ??= err;
            }
          }
        }
        if (failure != null) throw failure;
        if (refused > 0) throw new Error(keptSaveRetryable({ added, refused, notAdded }));
        return { playlistName, sourceName, kept: kept.length, added, notAdded, leftOut };
      } catch (err) {
        Sentry.captureException(err, { tags: { flow: 'save-kept-playlist' } });
        throw err;
      }
    });
    keptSaveQueue = run.catch(() => undefined);
    return run;
  }, [providerRef, state.activeSource, state.source, state.provider]);

  /**
   * Keep a song: it stays, and the ledger remembers it per source, excluding it later (#143).
   * Nothing is written to Music; Done can copy keeps.
   */
  const keepTrack = useCallback(
    (track: Track): Promise<void> =>
      markReviewed(ledgerKey(state.provider, state.activeSource ?? state.source), track.id),
    [state.provider, state.activeSource, state.source],
  );

  /**
   * Undo a sent keep in the ledger. Resolves true, as the ledger reports its own failures. A song
   * already in "<name> - Sifted" stays.
   */
  const unkeepTrack = useCallback(
    async (track: Track): Promise<boolean> => {
      await unmarkReviewed(ledgerKey(state.provider, state.activeSource ?? state.source), track.id);
      return true;
    },
    [state.provider, state.activeSource, state.source],
  );

  /**
   * Setup's count of a playlist's keeps, including older "<name> - Sifted" ones
   * (services/SiftedImport). Never rejects.
   */
  const rememberSiftedKeeps = useCallback(
    (source: SiftSource): Promise<void> => importSiftedKeeps(providerRef.current, state.provider, source),
    [providerRef, state.provider],
  );

  /**
   * Count of collected songs the user since deleted in Music (#183), until Setup shows it. Never
   * rejects.
   */
  const deletedInMusic = useCallback(
    (): Promise<number> => deletedInMusicCount(providerRef.current, state.provider),
    [providerRef, state.provider],
  );

  const warmCache = useCallback(
    async (trackIDs: string[], playlistID?: string): Promise<void> => {
      try {
        const isAuth = await providerRef.current.isAuthorized();
        if (!isAuth) {
          const granted = await providerRef.current.requestAuthorization();
          if (!granted) return;
        }
        const resolved = await providerRef.current.warmSongCache?.(trackIDs, playlistID);
        // The warm-up tolerates per-id failures, so breadcrumb shortfalls: those lack
        // playback/artwork until re-resolved.
        if ((resolved ?? trackIDs.length) < trackIDs.length) {
          Sentry.addBreadcrumb({
            category: 'music-provider',
            message: `warmCache: ${trackIDs.length - (resolved ?? 0)} of ${trackIDs.length} ids unresolved`,
            level: 'warning',
          });
        }
      } catch (err) {
        Sentry.captureException(err, { tags: { flow: 'warm-cache' } });
      }
    },
    [providerRef],
  );

  return {
    authorize,
    isAuthorized,
    ensureAccess,
    loadPlaylists,
    loadTracks,
    cancelLoad,
    play,
    pause,
    stop,
    resume,
    seek,
    togglePlayPause,
    skipForward,
    skipBackward,
    saveKeptPlaylist,
    rememberSiftedKeeps,
    deletedInMusic,
    keepTrack,
    unkeepTrack,
    removeTrack,
    retryFailedRemovals,
    restoreTrack,
    restoreUnderWay,
    warmCache,
    previewOffset,
  };
}
