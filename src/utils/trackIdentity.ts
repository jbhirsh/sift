import { Track } from '../types';

/**
 * Same song, for "already there?" checks. Apple Music re-ids songs in playlists, so match exact
 * name and artist, durations within DURATION_TOLERANCE_SECONDS (0 = unknown). Tolerance, not
 * rounding (#55).
 *
 * Trade-off: same-named tracks within a second count as one, the price of not re-adding changed
 * ids.
 */
export function sameSong(a: Track, b: Track): boolean {
  // One rule: TrackIndex is the implementation, this the pairwise view.
  return new TrackIndex([b]).has(a);
}

export const DURATION_TOLERANCE_SECONDS = 1;

function durationsAgree(a: number, b: number): boolean {
  return a === 0 || b === 0 || Math.abs(a - b) <= DURATION_TOLERANCE_SECONDS;
}

// NUL can't occur in track metadata, so the name/artist key is unambiguous.
const nameArtistKey = (t: Track) => `${t.name}\u0000${t.artist}`;

/** A set of tracks answering sameSong membership without a full scan. */
export class TrackIndex {
  private readonly ids = new Set<string>();
  private readonly durations = new Map<string, number[]>();

  constructor(tracks?: readonly Track[]) {
    tracks?.forEach((t) => this.add(t));
  }

  add(track: Track): void {
    this.ids.add(track.id);
    const key = nameArtistKey(track);
    const known = this.durations.get(key);
    if (known) known.push(track.duration);
    else this.durations.set(key, [track.duration]);
  }

  /** Whether a track that is sameSong as this one was added. */
  has(track: Track): boolean {
    if (this.ids.has(track.id)) return true;
    return this.durations.get(nameArtistKey(track))?.some((d) => durationsAgree(d, track.duration)) ?? false;
  }
}

/**
 * Drops repeated ids, first kept (#56). Duplicate playlist entries share an id, so keyed actions
 * would conflate cards. Removing an id removes all entries anyway.
 */
export function uniqueTracks(tracks: readonly Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}
