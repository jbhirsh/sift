// How long Undo can take back the latest decision (#152).

/** The undo window, in milliseconds: what the app ships with. */
export const DEFAULT_UNDO_WINDOW_MS = 5000;

/**
 * The undo window with a build override. Only E2E sets one (EXPO_PUBLIC_UNDO_WINDOW_MS), as slow
 * simulators can exceed 5 s. Non-positive-integers ignored.
 */
export function undoWindowMs(override: string | undefined): number {
  // Number(undefined) is NaN: no override, or one that isn't all digits,
  // falls back like zero does.
  const ms = Number(override?.trim().match(/^\d+$/)?.[0]);
  return ms > 0 ? ms : DEFAULT_UNDO_WINDOW_MS;
}
