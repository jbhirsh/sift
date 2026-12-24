/**
 * One decision at a time on Sift.
 *
 * Presses are judged by finger-lift time. By the clock, touches queued in a stall look like
 * double taps (flow 21 lost two Skips). Too-soon presses are refused. Before the last
 * decision shows, only a Skip waits.
 *
 * No timers or disabled buttons: both run late. Everything that decides or leaves asks.
 */
type PressVerdict = { verdict: 'go' } | { verdict: 'wait' } | { verdict: 'busy'; sinceMs: number };

export interface DecisionGuard {
  /**
   * A decision pressed at `atMs`, holding off the next for `holdMs`. One
   * that `canWait` waits for the decision before it to show; any other is
   * turned away until then.
   */
  press(atMs: number, holdMs: number, canWait: boolean): PressVerdict;
  /** A decision is on screen. True when another is waiting to go. */
  shown(): boolean;
  /** For Finish, Undo and the list: a press at `atMs` lands mid-decision or in its hold. */
  busy(atMs: number): boolean;
  /** A decision is pressed but not on screen yet. */
  underWay(): boolean;
}

export function createDecisionGuard(): DecisionGuard {
  let lastPress = 0;
  let until = -Infinity;
  // Accepted decisions not on screen yet: the one under way, then any
  // waiting behind it.
  let unshown = 0;
  return {
    press(atMs, holdMs, canWait) {
      if (atMs < until || (unshown > 0 && !canWait)) return { verdict: 'busy', sinceMs: atMs - lastPress };
      lastPress = atMs;
      until = atMs + holdMs;
      unshown += 1;
      return unshown === 1 ? { verdict: 'go' } : { verdict: 'wait' };
    },
    shown() {
      if (unshown > 0) unshown -= 1;
      return unshown > 0;
    },
    busy(atMs) {
      return unshown > 0 || atMs < until;
    },
    underWay() {
      return unshown > 0;
    },
  };
}
