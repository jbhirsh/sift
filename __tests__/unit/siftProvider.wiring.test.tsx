import React from 'react';
import { AppState } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import * as Sentry from '@sentry/react-native';
import { SiftProvider, useSift } from '../../src/context/SiftContext';
import { clearSession, saveSession } from '../../src/services/SessionStore';
import { trace } from '../../src/services/trace';
import type { SiftSource, Track } from '../../src/types';

// What SiftProvider does around its reducer: when the autosave writes (and
// what), the Sentry context and breadcrumbs, and the work it drops when a
// session is discarded or it unmounts.

import 'expo';

jest.mock('../../src/services/SessionStore', () => ({
  saveSession: jest.fn(() => Promise.resolve()),
  clearSession: jest.fn(() => Promise.resolve()),
}));
jest.mock('@sentry/react-native', () => ({
  setTag: jest.fn(),
  setContext: jest.fn(),
  addBreadcrumb: jest.fn(),
}));
// A build that doesn't trace (any but the E2E one).
jest.mock('../../src/services/trace', () => ({
  tracing: false,
  trace: jest.fn(),
}));

const trackA: Track = {
  id: '1',
  name: 'Track A',
  artist: 'Artist A',
  album: 'Album A',
  duration: 200,
  playCount: 10,
  dateAdded: '2020-01-01T00:00:00.000Z',
};
const trackB: Track = { ...trackA, id: '2', name: 'Track B', playCount: 20 };

const library: SiftSource = { type: 'library' };
const p1: SiftSource = { type: 'playlist', playlist: { id: 'p1', name: 'One', trackCount: 2 } };
const p2: SiftSource = { type: 'playlist', playlist: { id: 'p2', name: 'Two', trackCount: 2 } };

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SiftProvider>{children}</SiftProvider>
);

async function provider() {
  const view = await renderHook(() => useSift(), { wrapper });
  const sift = () => view.result.current;
  const send = async (...actions: Parameters<ReturnType<typeof sift>['dispatch']>[0][]) => {
    await act(async () => {
      for (const action of actions) sift().dispatch(action);
    });
  };
  return { view, sift, send };
}

async function wait(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('autosave', () => {
  // A sift loaded from `from`, backed out to Setup now showing `showing`.
  async function backedOut(from: SiftSource, showing: SiftSource) {
    const { send } = await provider();
    await send(
      { type: 'SET_SOURCE', source: from },
      { type: 'LOAD_TRACKS', tracks: [trackA, trackB] },
    );
    await wait(600);
    jest.mocked(saveSession).mockClear();
    await send(
      { type: 'SET_PHASE', phase: 'setup' },
      { type: 'SET_SOURCE', source: showing },
      { type: 'ADD_REMOVAL_ERROR', error: 'x' },
    );
    await wait(600);
    return jest.mocked(saveSession).mock.calls.length;
  }

  it.each([
    ['the library', library, library],
    ['the same playlist', p1, p1],
  ])('saves a sift backed out of while Setup shows %s', async (_, from, showing) => {
    expect(await backedOut(from, showing)).toBe(1);
  });

  it.each([
    ['another playlist', p1, p2],
    ['the library', p1, library],
    ['a playlist', library, p1],
  ])("doesn't save a sift backed out of while Setup shows %s", async (_, from, showing) => {
    expect(await backedOut(from, showing)).toBe(0);
  });

  it("doesn't save while a new sift loads, nor a sift with no cards", async () => {
    const { send } = await provider();
    await send({ type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    await send({ type: 'SET_PHASE', phase: 'loading' });
    await wait(600);
    expect(saveSession).not.toHaveBeenCalled();
    await send({ type: 'RESET_TO_SETUP' }, { type: 'SET_PHASE', phase: 'sifting' });
    await wait(600);
    expect(saveSession).not.toHaveBeenCalled();
  });

  it('saves the source the cards came from, not the one Setup shows next', async () => {
    const { send } = await provider();
    await send({ type: 'SET_SOURCE', source: p1 }, { type: 'LOAD_TRACKS', tracks: [trackA] });
    await send({ type: 'SET_SOURCE', source: p2 });
    await wait(600);
    expect(saveSession).toHaveBeenLastCalledWith(expect.objectContaining({ source: p1 }));
  });

  it('writes once for changes that come within the debounce', async () => {
    const { send } = await provider();
    await send({ type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    await wait(200);
    await send({ type: 'ADD_REMOVAL_ERROR', error: 'x' });
    await wait(600);
    expect(saveSession).toHaveBeenCalledTimes(1);
  });

  it.each(['startFresh', 'resetToSetup'] as const)(
    '%s drops a write still waiting, even while the session is being cleared',
    async (method) => {
      let cleared!: () => void;
      jest.mocked(clearSession).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          cleared = resolve;
        }),
      );
      const { send, sift } = await provider();
      await send({ type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
      await act(async () => {
        sift()[method]();
      });
      await wait(600);
      expect(saveSession).not.toHaveBeenCalled();
      await act(async () => cleared());
    },
  );

  it('stops listening for the app leaving when it unmounts', async () => {
    const remove = jest.fn();
    // jest-expo's AppState is a mock already: one answer, nothing to restore.
    const listen = jest.mocked(AppState.addEventListener);
    listen.mockReturnValueOnce({ remove });
    const { view } = await provider();
    expect(listen).toHaveBeenCalledWith('change', expect.any(Function));
    await view.unmount();
    expect(remove).toHaveBeenCalled();
  });
});

describe('Sentry and the trace', () => {
  it('keeps the Sentry tags and sift context up to date', async () => {
    const { send, sift } = await provider();
    await send({ type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    expect(Sentry.setTag).toHaveBeenCalledWith('provider', 'apple-music');
    expect(Sentry.setTag).toHaveBeenCalledWith('phase', 'sifting');
    await act(async () => {
      sift().decide('keep');
    });
    expect(Sentry.setContext).toHaveBeenLastCalledWith('sift_session', {
      trackCount: 2,
      cursor: 1,
      kept: 1,
      removed: 0,
      skipped: 0,
      sortOrder: 'least-played',
    });
  });

  it('a decision leaves a breadcrumb of the card, and returns the decision', async () => {
    const { send, sift } = await provider();
    await send({ type: 'LOAD_TRACKS', tracks: [trackA, trackB] });
    let held: ReturnType<ReturnType<typeof sift>['decide']> = null;
    await act(async () => {
      held = sift().decide('remove');
    });
    expect(held).toEqual({ trackId: '1', decision: 'remove', at: expect.any(Number) });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'user-action',
      message: 'Decision: remove on card 1 of 2',
      level: 'info',
    });
  });

  it('Start Over and the chorus setting leave breadcrumbs', async () => {
    const { sift } = await provider();
    await act(async () => {
      sift().resetToSetup();
      sift().setStartAtChorus(true);
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'user-action',
      message: 'Reset to setup',
      level: 'info',
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'user-action',
      message: 'Start at chorus: true',
      level: 'info',
    });
  });

  it('writes no trace lines in a build that does not trace', async () => {
    const { send } = await provider();
    await send({ type: 'SET_PHASE', phase: 'loading' });
    expect(trace).not.toHaveBeenCalled();
  });
});
