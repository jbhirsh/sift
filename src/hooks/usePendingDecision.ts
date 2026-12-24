import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useSift } from '../context/SiftContext';
import { useMusicProvider } from './useMusicProvider';
import { markReviewed } from '../services/ReviewedLedgerStore';
import type { PendingDecision, SiftSession } from '../types';
import { ledgerKey } from '../utils/reviewedLedger';
import { undoWindowMs } from '../utils/undoWindow';

// Undo (#152): the latest decision is held in state.pending and sent after the window, the next
// decision, or leaving. UNDO_LAST cancels it. A killed app's goes out on Resume or via
// useSendSavedPending.

/** How long Undo works (#152): 5 s, longer in E2E (utils/undoWindow). */
export const UNDO_WINDOW_MS = undoWindowMs(process.env.EXPO_PUBLIC_UNDO_WINDOW_MS);

// Sent decisions, by track and time: several places can send one, and it must arrive once.
const sent = new Set<string>();

/**
 * A sent decision's key includes the decision: a list change can share the replaced one's
 * millisecond.
 */
function sentKey(pending: PendingDecision): string {
  return `${pending.trackId}@${pending.at}:${pending.decision}`;
}

/** Whether this held decision already went to the service. */
export function wasSent(pending: PendingDecision): boolean {
  return sent.has(sentKey(pending));
}

/**
 * Sends a held-back decision: Remove removes, Keep records the song in the
 * reviewed ledger, Skip has nothing to send. Marks it sent first, so Undo
 * can't take back a decision that is already on its way.
 */
export function useSendPending(): (pending: PendingDecision | null) => void {
  const { state, dispatch, flushPendingSave } = useSift();
  const { keepTrack, removeTrack } = useMusicProvider();
  // Latest values for sends from timers and unmount cleanups.
  const latest = useRef({ tracks: state.tracks, keepTrack, removeTrack });
  useEffect(() => {
    latest.current = { tracks: state.tracks, keepTrack, removeTrack };
  });

  return useCallback(
    (pending: PendingDecision | null) => {
      if (!pending) return;
      const key = sentKey(pending);
      const alreadySent = sent.has(key);
      sent.add(key);
      // On disk before it goes out, so a crash mid-call still knows of it.
      if (!alreadySent) flushPendingSave();
      // Cleared even if already sent: a reloaded session can bring it back, and Undo mustn't offer
      // it.
      dispatch({ type: 'PENDING_SENT', trackId: pending.trackId, at: pending.at });
      if (alreadySent) return;
      const { tracks, keepTrack: keep, removeTrack: remove } = latest.current;
      const track = tracks.find((t) => t.id === pending.trackId);
      if (!track) return;
      if (pending.decision === 'remove') void remove(track);
      if (pending.decision === 'keep') void keep(track);
    },
    [dispatch, flushPendingSave],
  );
}

/**
 * Sends a killed app's held decision for a discarded session (new sift or Start Over), or it's
 * lost. Goes to that session's source; state unchanged.
 */
export function useSendSavedPending(): (session: SiftSession | null) => void {
  const { removeTrack } = useMusicProvider();
  return useCallback(
    (session: SiftSession | null) => {
      const pending = session?.pending;
      if (!session || !pending || !session.source || !session.provider) return;
      const key = sentKey(pending);
      if (sent.has(key)) return;
      sent.add(key);
      const track = session.tracks.find((t) => t.id === pending.trackId);
      if (!track) return;
      const from = { source: session.source, provider: session.provider };
      if (pending.decision === 'remove') void removeTrack(track, from);
      if (pending.decision === 'keep') void markReviewed(ledgerKey(from.provider, from.source), track.id);
    },
    [removeTrack],
  );
}

/** Holds the latest decision for the window then sends; sends at once on leaving. For Sift. */
export function useHoldPendingDecision(sendPending: (pending: PendingDecision | null) => void): void {
  const { state } = useSift();
  const pendingRef = useRef(state.pending);
  useEffect(() => {
    pendingRef.current = state.pending;
  }, [state.pending]);

  useEffect(() => {
    const pending = state.pending;
    if (!pending) return;
    // Already sent (reloaded from before): clear before Undo offers it.
    const delay = wasSent(pending) ? 0 : pending.at + UNDO_WINDOW_MS - Date.now();
    const timer = setTimeout(() => sendPending(pending), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [state.pending, sendPending]);

  useEffect(() => {
    // Only on leaving: Control Center or call banners make it 'inactive' briefly, and Undo
    // shouldn't vanish. The session is saved then anyway.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') sendPending(pendingRef.current);
    });
    return () => {
      subscription.remove();
      // A backstop: Finish, Back and the last card send it while the
      // screen is still mounted.
      sendPending(pendingRef.current);
    };
  }, [sendPending]);
}
