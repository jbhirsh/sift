import { useCallback, useEffect, useRef, useState } from 'react';
import { useSift } from '../context/SiftContext';
import { useMusicProvider } from './useMusicProvider';
import { wasSent } from './usePendingDecision';
import { decisionFor } from '../utils/decisions';
import type { Decision, PendingDecision, Track } from '../types';

// Time of the last change sent. Sends are keyed by track and time, so same-millisecond changes
// mustn't share one, or the second never sends.
let lastSentAt = 0;

/**
 * Changes a decided card's decision, beyond Undo. A held one just changes. A sent one is reversed
 * first (restore, or ledger), then `send` (useSendPending). Resolves whether it changed; a failed
 * reversal changes nothing.
 */
export function useReviseDecision(
  send: (pending: PendingDecision) => void,
): (track: Track, decision: Decision) => Promise<boolean> {
  const { state, dispatch } = useSift();
  const { restoreTrack, unkeepTrack } = useMusicProvider();
  // Read when it runs: a list row can outlive the render it was made in.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  return useCallback(
    async (track: Track, decision: Decision): Promise<boolean> => {
      const now = latest.current;
      const current = decisionFor(track.id, now);
      if (current == null) return false;
      if (current === decision) return true;
      const held = now.pending;
      if (held?.trackId === track.id && !wasSent(held)) {
        dispatch({ type: 'REVISE', trackId: track.id, decision });
        return true;
      }
      if (current === 'remove' && !(await restoreTrack(track))) return false;
      if (current === 'keep' && !(await unkeepTrack(track))) return false;
      // The replaced held decision already went out: clear it, or REVISE makes it resend (or
      // revives Undo).
      const sentHeld = latest.current.pending;
      if (sentHeld?.trackId === track.id) {
        dispatch({ type: 'PENDING_SENT', trackId: sentHeld.trackId, at: sentHeld.at });
      }
      dispatch({ type: 'REVISE', trackId: track.id, decision });
      lastSentAt = Math.max(Date.now(), lastSentAt + 1);
      send({ trackId: track.id, decision, at: lastSentAt });
      return true;
    },
    [dispatch, restoreTrack, unkeepTrack, send],
  );
}

/**
 * The decisions list as Sift and Done wire it: open state, each card's decision, and changes via
 * `send`.
 */
export function useDecisionsSheet(send: (pending: PendingDecision) => void) {
  const { state } = useSift();
  const revise = useReviseDecision(send);
  const [showDecisions, setShowDecisions] = useState(false);
  const { kept, removed, skipped } = state;
  const decisionOf = useCallback(
    (trackId: string) => decisionFor(trackId, { kept, removed, skipped }),
    [kept, removed, skipped],
  );
  return { revise, showDecisions, setShowDecisions, decisionOf };
}
