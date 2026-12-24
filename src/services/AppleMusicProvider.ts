import { Platform } from 'react-native';
import * as Sentry from '@sentry/react-native';
import type { MusicProviderService } from './MusicProviderInterface';
import type { Playlist, SiftSource, Track } from '../types';
import { APPLE_REMOVED_PLAYLIST } from '../utils/libraryRemovals';
import { createSerialQueue } from '../utils/serialQueue';
import { TrackIndex } from '../utils/trackIdentity';
import {
  AddShortfallError,
  batches,
  bestPreviewCandidate,
  canonicalPairing,
  collectPages,
  countAdded,
  countCached,
  LIBRARY_PAGE_SIZE,
  LOOKUP_BATCH_SIZE,
  NO_TRACKS_FOUND,
  PLAYLISTS_PAGE_SIZE,
  PREVIEW_SEARCH_LIMIT,
  preferSongs,
  toCandidate,
  toPlaylist,
  toTrack,
  uniqueInOrder,
  type CandidateSong,
  type RawTrack,
} from '../utils/musicKit';

// Type-only, which knip follows: the module loads lazily below, as loading outside a dev build
// throws. The native bridge check, not knip, holds the API to Swift.
import type * as MusicKitModule from '../../modules/expo-musickit/src/index';

/** The native module's API, typed from its wrapper so the two can't drift. */
type NativeMusicKit = typeof MusicKitModule;

// Remove collects; it never deletes or edits user playlists (MusicKit can't). Removes add to "Sift
// — Removed"; later sifts skip them. Restore undoes.
//
// Writes are serialized (utils/serialQueue). A stalled write rejects (QueueStallError) but may
// still land.

// How long a write that never settles holds up the next one.
export const WRITE_STALL_MS = 30000;
// How long a new playlist counts unlisted: enough for the library to catch up, short enough to
// forget deletions.
export const RECENT_PLAYLIST_SECONDS = 60;

/**
 * Lazily load the native MusicKit module.
 * Throws a clear error when the module isn't available (Android, web, or
 * Expo Go where native modules aren't linked).
 */
function getNativeModule(): NativeMusicKit {
  if (Platform.OS !== 'ios') {
    throw new Error('AppleMusicProvider is only available on iOS. ' + `Current platform: ${Platform.OS}`);
  }

  const mod: NativeMusicKit | undefined = require('../../modules/expo-musickit/src/index');
  if (!mod) {
    throw new Error(
      'Native MusicKit module is not available. ' +
        'This usually means you are running in Expo Go. ' +
        'Use a development build (EAS Build) to access native modules.',
    );
  }
  return mod as NativeMusicKit;
}

/**
 * Apple Music via a thin native module: one MusicKit question per call. Decisions live here and in
 * utils/musicKit, shipped by EAS Update.
 */
export class AppleMusicProvider implements MusicProviderService {
  private native = getNativeModule();
  // All library writes, serially. Concurrent removals would restore each other's entries, and first
  // Removes would each create "Sift — Removed".
  private writes = createSerialQueue(WRITE_STALL_MS);
  // Whether this launch made "Sift — Removed". Make another only if not, so network failures don't
  // leave empty copies.
  private madeRemovedPlaylist = false;

  async requestAuthorization(): Promise<boolean> {
    return this.native.requestAuthorization();
  }

  async isAuthorized(): Promise<boolean> {
    const status = this.native.getAuthorizationStatus();
    return status === 'authorized';
  }

  async loadLibrary(): Promise<Track[]> {
    const raw = await collectPages((offset, limit) => this.native.loadLibraryPage(offset, limit), LIBRARY_PAGE_SIZE);
    return raw.map(toTrack);
  }

  async play(trackID: string, position?: number): Promise<void> {
    return this.native.play(trackID, position);
  }

  async pause(): Promise<void> {
    return this.native.pause();
  }

  async resume(): Promise<void> {
    return this.native.resume();
  }

  seek(position: number): void {
    this.native.seek(position);
  }

  getPlaybackState(): { position: number; isPlaying: boolean } {
    return this.native.getPlaybackState();
  }

  /** An empty playlist made first, so its id survives a failed add. */
  createPlaylist(name: string): Promise<string> {
    return this.writes.run(() => this.native.createEmptyPlaylist(name));
  }

  /**
   * Every playlist with this name, plus one created here in the last
   * RECENT_PLAYLIST_SECONDS that the library doesn't list yet.
   */
  findPlaylists(name: string): Promise<string[]> {
    return this.native.findPlaylistsByName(name, RECENT_PLAYLIST_SECONDS, PLAYLISTS_PAGE_SIZE);
  }

  /** Once every write queued so far has finished, one that timed out too. */
  writesSettled(): Promise<void> {
    return this.writes.settled();
  }

  /**
   * A Remove: apps can't delete library songs or edit others' playlists, so collect them in "Sift —
   * Removed".
   */
  removeFromLibrary(trackIDs: string[]): Promise<void> {
    return this.writes.run(() => this.removeFromLibraryNow(trackIDs));
  }

  private async removeFromLibraryNow(trackIDs: string[]): Promise<void> {
    await this.lookUpLibrarySongs(trackIDs);
    const kinds = this.native.cachedKinds(trackIDs);
    // A library song, or a playlist-only entry, listed for manual removal. That's a music video,
    // or a song added with Music's playlist-songs-to-library setting off.
    const songIDs = trackIDs.filter((_, i) => kinds[i] != null);
    if (songIDs.length === 0) throw new Error(NO_TRACKS_FOUND);

    // MusicKit edits only Sift's playlists, so a user's namesake takes nothing: try each, then make
    // one.
    let moved = 0;
    const found = await this.native.findPlaylistsByName(
      APPLE_REMOVED_PLAYLIST,
      RECENT_PLAYLIST_SECONDS,
      PLAYLISTS_PAGE_SIZE,
    );
    for (const id of found) {
      moved = countAdded(await this.native.addEachToPlaylist(id, songIDs));
      if (moved > 0) break;
    }
    if (moved === 0 && (found.length === 0 || !this.madeRemovedPlaylist)) {
      this.madeRemovedPlaylist = true;
      const playlistID = await this.native.createEmptyPlaylist(APPLE_REMOVED_PLAYLIST);
      moved = countAdded(await this.native.addEachToPlaylist(playlistID, songIDs));
    }
    if (moved < songIDs.length) {
      throw new Error(
        `${songIDs.length - moved} of ${songIDs.length} songs could not be moved to "${APPLE_REMOVED_PLAYLIST}"`,
      );
    }
  }

  removeFromPlaylist(playlistID: string, trackIDs: string[]): Promise<number> {
    return this.writes.run(() => this.native.removeFromPlaylist(playlistID, trackIDs));
  }

  /**
   * Removes from every "Sift — Removed" (missed lookups can create two). A user's same-named one is
   * skipped; fails only if nothing came out.
   */
  restoreRemoved(trackIDs: string[]): Promise<number> {
    return this.writes.run(async () => {
      let out = 0;
      let failure: unknown = null;
      for (const id of await this.native.findPlaylistsByName(
        APPLE_REMOVED_PLAYLIST,
        RECENT_PLAYLIST_SECONDS,
        PLAYLISTS_PAGE_SIZE,
      )) {
        try {
          out += await this.native.removeFromPlaylist(id, trackIDs);
        } catch (err) {
          failure ??= err;
        }
      }
      if (out === 0 && failure != null) throw failure;
      return out;
    });
  }

  /**
   * Whether removing the track already took effect: whatever the sift, a
   * removed song is in a "Sift — Removed".
   */
  async removalLanded(_source: SiftSource, trackID: string): Promise<boolean> {
    for (const id of await this.native.findPlaylistsByName(
      APPLE_REMOVED_PLAYLIST,
      RECENT_PLAYLIST_SECONDS,
      PLAYLISTS_PAGE_SIZE,
    )) {
      if ((await this.native.loadPlaylistItems(id)).some((item) => item.id === trackID)) return true;
    }
    return false;
  }

  async deletedFromLibrary(tracks: Track[]): Promise<string[]> {
    if (tracks.length === 0) return [];
    // Still in "Sift — Removed" (by id or song, as ids differ): not deleted.
    const listed = new TrackIndex();
    for (const id of await this.native.findPlaylistsByName(
      APPLE_REMOVED_PLAYLIST,
      RECENT_PLAYLIST_SECONDS,
      PLAYLISTS_PAGE_SIZE,
    )) {
      for (const item of await this.native.loadPlaylistItems(id)) listed.add(toTrack(item));
    }
    const unlisted = tracks.filter((track) => !listed.has(track));
    // Gone from the library too: the lookup found no song, and didn't fail.
    const gone = new Set<string>();
    for (const batch of batches(
      unlisted.map((track) => track.id),
      LOOKUP_BATCH_SIZE,
    )) {
      for (const result of await this.native.lookupLibrarySongs(batch)) {
        if (!result.failed && result.song == null) gone.add(result.id);
      }
    }
    return unlisted.filter((track) => gone.has(track.id)).map((track) => track.id);
  }

  addToLibrary(trackIDs: string[]): Promise<void> {
    return this.writes.run(() => this.addToLibraryNow(trackIDs));
  }

  private async addToLibraryNow(trackIDs: string[]): Promise<void> {
    await this.lookUpLibrarySongs(trackIDs);
    // Ids with no library song are skipped; a song MusicKit refuses fails
    // the call.
    const results = await this.native.addEachToLibrary(trackIDs);
    const failed = results.filter((result) => result === 'failed').length;
    if (failed > 0) {
      throw new Error(`${failed} of ${trackIDs.length} tracks could not be added to the library`);
    }
  }

  addToPlaylist(playlistID: string, trackIDs: string[]): Promise<void> {
    return this.writes.run(() => this.addToPlaylistNow(playlistID, trackIDs));
  }

  private async addToPlaylistNow(playlistID: string, trackIDs: string[]): Promise<void> {
    await this.resolveIntoCaches(trackIDs);
    // Shortfall: make it a visible failure with counts, so the caller knows what to retry.
    const shortfall = AddShortfallError.of(await this.native.addEachToPlaylist(playlistID, trackIDs));
    if (shortfall) throw shortfall;
  }

  async loadPlaylists(): Promise<Playlist[]> {
    const raw = await collectPages(
      (offset, limit) => this.native.loadPlaylistsPage(offset, limit),
      PLAYLISTS_PAGE_SIZE,
    );
    return raw.map(toPlaylist);
  }

  async loadPlaylistTracks(playlistID: string): Promise<Track[]> {
    const items = await this.native.loadPlaylistItems(playlistID);
    // Library songs carry play counts and dates added; playlist entries
    // don't. Use the library song where there is one. A failed lookup just
    // keeps the entry.
    const songs = new Map<string, RawTrack>();
    for (const batch of batches(
      items.map((item) => item.id),
      LOOKUP_BATCH_SIZE,
    )) {
      for (const result of await this.native.lookupLibrarySongs(batch)) {
        if (result.song) songs.set(result.id, result.song);
      }
    }
    const merged = preferSongs(items, songs);
    // Observability: entries with no library song have no play count or
    // date added, which can misplace them in least-played/oldest sorts.
    // Breadcrumb only; the tracks themselves are fine.
    const entriesOnly = merged.filter((track) => track.kind === 'track').length;
    if (entriesOnly > 0) {
      Sentry.addBreadcrumb({
        category: 'music-provider',
        message: `loadPlaylistTracks: ${entriesOnly} of ${merged.length} tracks have no library song (no play count or date added) — least-played/oldest sorts may misplace them`,
        level: 'warning',
      });
    }
    return merged.map(toTrack);
  }

  async warmSongCache(trackIDs: string[], playlistID?: string): Promise<number> {
    // Music videos are neither library nor catalog songs, so only loading the playlist restores
    // them (#54). Reload it; if gone, look up the rest.
    if (playlistID != null) {
      try {
        await this.loadPlaylistTracks(playlistID);
      } catch (err) {
        Sentry.addBreadcrumb({
          category: 'music-provider',
          message: `warmSongCache: reloading the playlist failed (${err instanceof Error ? err.message : String(err)})`,
          level: 'warning',
        });
      }
    }
    await this.resolveIntoCaches(trackIDs);
    // How many of the requested ids can now be played or added, so a
    // genuine shortfall can be breadcrumbed.
    return countCached(this.native.cachedKinds(trackIDs));
  }

  /**
   * Where the preview starts in the full track. Library songs usually lack previews, so use the
   * catalog's (ISRC, else closest search hit). Throws until loaded, so the caller retries.
   */
  async previewOffset(trackID: string): Promise<number | null> {
    const info = await this.native.previewInfo(trackID);
    if (!info) return null;
    let url = info.previewURL;
    if (!url && info.isrc) url = await this.native.catalogPreviewForISRC(info.isrc);
    if (!url) {
      const hits = await this.native.searchCatalogSongs(`${info.title} ${info.artist}`, PREVIEW_SEARCH_LIMIT);
      const song = { id: trackID, title: info.title, artist: info.artist, duration: info.duration };
      url = bestPreviewCandidate(song, hits)?.previewURL ?? null;
    }
    return url ? this.native.shazamOffset(url) : null;
  }

  /**
   * Cache library songs for uncached ids; lookup errors fail, so Remove or restore never half-runs.
   * Unknown ids stay empty.
   */
  private async lookUpLibrarySongs(trackIDs: string[]): Promise<void> {
    const kinds = this.native.cachedKinds(trackIDs);
    const missing = uniqueInOrder(trackIDs.filter((_, i) => kinds[i] !== 'song'));
    for (const batch of batches(missing, LOOKUP_BATCH_SIZE)) {
      const failed = (await this.native.lookupLibrarySongs(batch)).filter((result) => result.failed).length;
      if (failed > 0) throw new Error(`Library lookup failed for ${failed} of ${batch.length} songs`);
    }
  }

  /**
   * Cache something playable for uncached ids: library song, else catalog. Failures show as
   * shortfalls. `known` metadata files a catalog answer under the requested id (canonicalPairing);
   * without it, unpaired.
   */
  private async resolveIntoCaches(trackIDs: string[], known?: ReadonlyMap<string, CandidateSong>): Promise<void> {
    const kinds = this.native.cachedKinds(trackIDs);
    const missing = uniqueInOrder(trackIDs.filter((_, i) => kinds[i] == null));
    const notInLibrary: string[] = [];
    for (const batch of batches(missing, LOOKUP_BATCH_SIZE)) {
      for (const result of await this.native.lookupLibrarySongs(batch)) {
        if (!result.song) notInLibrary.push(result.id);
      }
    }
    for (const batch of batches(notInLibrary, LOOKUP_BATCH_SIZE)) {
      let answers: RawTrack[];
      try {
        answers = await this.native.lookupCatalogSongs(batch);
      } catch {
        continue; // offline or no subscription: these stay unresolved
      }
      const requested = new Set(batch);
      const batchKinds = this.native.cachedKinds(batch);
      const unanswered = batch.filter((_, i) => batchKinds[i] == null);
      const unmatched = answers.filter((answer) => !requested.has(answer.id)).map(toCandidate);
      // canonicalPairing pairs only a lone unanswered id, so the metadata
      // looked up for the first is used only then.
      const pairing = canonicalPairing(unanswered, unmatched, known?.get(unanswered[0]));
      if (pairing) this.native.aliasCachedItem(pairing.response.id, pairing.requestID);
    }
  }
}
