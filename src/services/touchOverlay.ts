import { Settings } from 'react-native';
import { NO_MARKS, prune, touchDown, touchFollow, touchMove, touchUp, type TouchMarks } from '../utils/touchMarks';
import { launchFlagOn } from '../utils/launchArgs';
import { tracing } from './trace';

// The touches a PR GIF shows. Drawn only in E2E builds launched with SiftShowTouches
// (e2e/gifs/*.yaml), read via Settings. Suite, audit and screenshots never pass it.

function launchedWithTouches(): boolean {
  try {
    return launchFlagOn(Settings.get('SiftShowTouches'));
  } catch {
    return false;
  }
}

/** Whether this launch draws touches. */
export const showTouches = tracing && launchedWithTouches();

type Listener = (marks: TouchMarks) => void;

export interface TouchMarkStore {
  get(): TouchMarks;
  down(x: number, y: number, now: number): void;
  move(x: number, y: number, now: number): void;
  up(x: number, y: number, now: number): void;
  /** A native gesture's update (utils/touchMarks `touchFollow`). */
  follow(x: number, y: number, now: number): void;
  /** Drops what has faded by `now`; returns what's left. */
  tick(now: number): TouchMarks;
  subscribe(listener: Listener): () => void;
  /** A Modal's overlay draws while up, avoiding double marks. Returns how to give it back. */
  claimLayer(layer: string): () => void;
  /** The newest Modal overlay's layer, or null when the root's draws. */
  topLayer(): string | null;
}

export function createTouchMarkStore(): TouchMarkStore {
  let marks = NO_MARKS;
  const listeners = new Set<Listener>();
  const notify = () => listeners.forEach((listener) => listener(marks));
  const set = (next: TouchMarks) => {
    if (next === marks) return;
    marks = next;
    notify();
  };
  let layers: string[] = [];
  return {
    get: () => marks,
    down: (x, y, now) => set(touchDown(marks, x, y, now)),
    move: (x, y, now) => set(touchMove(marks, x, y, now)),
    up: (x, y, now) => set(touchUp(marks, x, y, now)),
    follow: (x, y, now) => set(touchFollow(marks, x, y, now)),
    tick(now) {
      set(prune(marks, now));
      return marks;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    claimLayer(layer) {
      layers = [...layers, layer];
      notify();
      return () => {
        layers = layers.filter((l) => l !== layer);
        notify();
      };
    },
    topLayer: () => layers[layers.length - 1] ?? null,
  };
}

/** The one store: the root view feeds it, every overlay draws from it. */
export const touchMarks = createTouchMarkStore();

/**
 * For gesture callbacks (runOnJS, `showTouches` only). React Native cancels a touch when a pan
 * takes over, so swipes and seeks feed the trail here.
 */
export function followTouch(x: number, y: number): void {
  touchMarks.follow(x, y, performance.now());
}

export function liftTouch(x: number, y: number): void {
  touchMarks.up(x, y, performance.now());
}
