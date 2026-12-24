import type { MusicProvider, RemovalRecord, Track } from '../types';

/**
 * Where Apple Music Remove puts songs. MusicKit can't delete library songs, edits only app-made
 * playlists. So collect them for the user to delete.
 */
export const APPLE_REMOVED_PLAYLIST = 'Sift — Removed';

/**
 * Opens the Music app, for finishing a Remove there (#173). It can't open
 * "Sift — Removed" itself: Apple's playlist links are for catalog
 * playlists, not ones in the user's library.
 */
export const MUSIC_APP_URL = 'music://';

/**
 * Whether this provider's Remove collects songs in "Sift — Removed" rather
 * than deleting them or editing the playlist being sifted. Such a removal
 * is one per song, whatever sift made it.
 */
export function collectsRemovals(provider: MusicProvider): boolean {
  return provider === 'apple-music';
}

/**
 * Ids this provider's earlier sifts collected: library removals and `collected` playlist removals.
 * Older playlist edits never took effect, so those are re-offered.
 *
 * Id only: library ids are stable, and name matching would catch duplicates or re-added songs.
 */
export function collectedRemovalIds(history: readonly RemovalRecord[], provider: MusicProvider): Set<string> {
  return new Set(
    history
      .filter((r) => r.provider === provider && (r.source.type === 'library' || r.collected === true))
      .map((r) => r.track.id),
  );
}

/**
 * Collected songs to check for deletion (#183): library songs only. Playlist-only entries lack a
 * date added, and a lookup missing them doesn't mean deletion.
 */
export function deletionCandidates(history: readonly RemovalRecord[], provider: MusicProvider): Track[] {
  const ids = collectedRemovalIds(history, provider);
  const byId = new Map<string, Track>();
  for (const record of history) {
    if (ids.has(record.track.id) && record.track.dateAdded !== '') byId.set(record.track.id, record.track);
  }
  return [...byId.values()];
}

/** Setup's note once songs Sift collected were deleted in Music (#183). */
export function deletedInMusicNote(count: number): string {
  return `You deleted ${count} ${count === 1 ? 'song' : 'songs'} from your library in Music.`;
}
