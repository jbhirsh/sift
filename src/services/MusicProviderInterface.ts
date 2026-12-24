import { Playlist, SiftSource, Track } from '../types';

/**
 * Music provider interface: Apple Music and the mock implement it, so the UI is provider-agnostic
 * (Spotify was removed, #140).
 */
export interface MusicProviderService {
  /** Request authorization from the user. Returns true if granted. */
  requestAuthorization(): Promise<boolean>;

  /** Check whether the provider is currently authorized. */
  isAuthorized(): Promise<boolean>;

  /** Load the user's full music library. */
  loadLibrary(): Promise<Track[]>;

  /** Start playback of a track, optionally from a position in seconds. */
  play(trackID: string, position?: number): Promise<void>;

  /** Pause playback. */
  pause(): Promise<void>;

  /** Resume playback after a pause. */
  resume(): Promise<void>;

  /** Seek to a position in seconds within the current track. */
  seek(position: number): void;

  /** Get the current playback position and playing state. */
  getPlaybackState(): { position: number; isPlaying: boolean };

  /** Create an empty playlist, resolving its id for immediate adds (listing may lag). */
  createPlaylist(name: string): Promise<string>;

  /**
   * Ids of every playlist with this exact name, counting one created this
   * launch that the library may not list yet.
   */
  findPlaylists?(name: string): Promise<string[]>;

  /** Resolves once every queued write finished, timed-out ones included. */
  writesSettled?(): Promise<void>;

  /** Remove from library. Apple Music collects them in "Sift — Removed" (utils/libraryRemovals). */
  removeFromLibrary(trackIDs: string[]): Promise<void>;

  /**
   * Remove tracks from a playlist (does not delete from library); resolves
   * to how many entries came out. Apple Music edits only playlists Sift
   * created.
   */
  removeFromPlaylist(playlistID: string, trackIDs: string[]): Promise<number>;

  /** Restore: take tracks out of "Sift — Removed"; resolves how many came out. */
  restoreRemoved(trackIDs: string[]): Promise<number>;

  /**
   * Of collected songs, ids the user has since deleted in Music (#183): gone from "Sift — Removed"
   * and the library. Playlist-only removals and failed lookups don't count.
   */
  deletedFromLibrary?(tracks: Track[]): Promise<string[]>;

  /**
   * Whether a removal already landed, for safe retries (#151): repeating could add twice.
   * Collecting providers check "Sift — Removed", whatever the source.
   */
  removalLanded(source: SiftSource, trackID: string): Promise<boolean>;

  /** Add tracks back to the user's music library. */
  addToLibrary(trackIDs: string[]): Promise<void>;

  /**
   * Add tracks to a playlist. When only some land, rejects with an
   * AddShortfallError (utils/musicKit) carrying the counts.
   */
  addToPlaylist(playlistID: string, trackIDs: string[]): Promise<void>;

  /** List the user's playlists. Optional — not all providers support it yet. */
  loadPlaylists?(): Promise<Playlist[]>;

  /** Load all tracks from a specific playlist. */
  loadPlaylistTracks?(playlistID: string): Promise<Track[]>;

  /** Loading's Cancel (#177). E2E mock only: its slow playlist answers at once. */
  loadCancelled?(): void;

  /**
   * Warm the native cache for resume. `playlistID`: the sifted playlist, whose entries (music
   * videos too) need a playlist load. Resolves how many ids are playable.
   */
  warmSongCache?(trackIDs: string[], playlistID?: string): Promise<number>;

  /**
   * Where the track's 30-second preview starts within the full track, in
   * seconds, or null when unknown (no preview, no match). Used as a chorus
   * hint by "Start at chorus"; Apple Music only.
   */
  previewOffset?(trackID: string): Promise<number | null>;
}
