/** How many cards from the current one a resume warms up before the rest. */
export const UP_NEXT_COUNT = 3;

/**
 * Cache warm order for resume: current and next cards, then the rest, then decided (for Undo and
 * Restore).
 */
export function warmUpOrder(trackIDs: readonly string[], cursor: number): { upNext: string[]; rest: string[] } {
  const start = Math.min(Math.max(0, cursor), trackIDs.length);
  const upNextEnd = Math.min(start + UP_NEXT_COUNT, trackIDs.length);
  return {
    upNext: trackIDs.slice(start, upNextEnd),
    rest: [...trackIDs.slice(upNextEnd), ...trackIDs.slice(0, start)],
  };
}
