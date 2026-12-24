import type { Track } from '../types';
import type { MusicProviderService } from './MusicProviderInterface';

// Loads of a playlist's songs under way, per provider, by playlist id. Only
// while running: a later load asks the service again, for fresh songs.
const running = new WeakMap<MusicProviderService, Map<string, Promise<Track[]>>>();

/**
 * A playlist's songs, sharing any load already under way (#179), as the "- Sifted" import and Start
 * Sifting can overlap. Each gets its own copy. Undefined if unsupported.
 */
export function loadPlaylistTracksOnce(
  service: MusicProviderService,
  playlistId: string,
): Promise<Track[]> | undefined {
  if (!service.loadPlaylistTracks) return undefined;
  let loads = running.get(service);
  if (!loads) {
    loads = new Map();
    running.set(service, loads);
  }
  let load = loads.get(playlistId);
  if (!load) {
    const started = service.loadPlaylistTracks(playlistId);
    // Nothing else replaces or removes this entry while it runs, so it is
    // still `started` when it settles.
    const forget = () => loads.delete(playlistId);
    started.then(forget, forget);
    loads.set(playlistId, started);
    load = started;
  }
  return load.then((tracks) => [...tracks]);
}
