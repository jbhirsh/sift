import { useCallback, useEffect } from 'react';
import { useSift } from '../context/SiftContext';
import { chorusFinder, PreviewOffsetLookup } from '../services/ChorusFinder';
import { estimateChorusStart } from '../utils/chorus';
import { Track } from '../types';

/**
 * Max wait for a chorus before the estimate. Prefetch usually resolves early; this bounds the first
 * card and fast swipes.
 */
export const CHORUS_WAIT_MS = 2500;

/**
 * "Start at chorus": where playback begins. Off, or non-Apple Music (needs full tracks): 0:00. On,
 * current and next two resolve ahead.
 *
 * previewOffset comes from the caller, avoiding a second provider and poller.
 */
export function useChorusStart(previewOffset?: PreviewOffsetLookup) {
  const { state, currentTrack, nextTrack, nextNextTrack } = useSift();
  const enabled = state.startAtChorus && state.provider === 'apple-music';
  const generation = state.songCacheGeneration;

  // A finished cache warm-up: what failed before it may work now. Before
  // the prefetch below, which then looks again.
  useEffect(() => {
    if (generation > 0) chorusFinder.forgetFailures();
  }, [generation]);

  useEffect(() => {
    if (!enabled) return;
    for (const track of [currentTrack, nextTrack, nextNextTrack]) {
      if (track) void chorusFinder.find(track, previewOffset);
    }
  }, [enabled, currentTrack, nextTrack, nextNextTrack, previewOffset, generation]);

  const startPositionFor = useCallback(
    async (track: Track): Promise<number> => {
      if (!enabled) return 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const fallback = new Promise<number>((resolve) => {
        timer = setTimeout(() => resolve(estimateChorusStart(track.duration)), CHORUS_WAIT_MS);
      });
      try {
        return await Promise.race([
          chorusFinder.find(track, previewOffset, { urgent: true }).then((start) => start.position),
          fallback,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    [enabled, previewOffset],
  );

  return { enabled, startPositionFor };
}
