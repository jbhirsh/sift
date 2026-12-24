import type { Track } from '../types';

/** Tracks not in `ids`, and the count removed: each filter's count tells which emptied the sift. */
export function withoutIds(tracks: readonly Track[], ids: ReadonlySet<string>): { tracks: Track[]; dropped: number } {
  const kept = tracks.filter((t) => !ids.has(t.id));
  return { tracks: kept, dropped: tracks.length - kept.length };
}
