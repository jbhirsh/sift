import { useEffect, useLayoutEffect, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { currentScreen, enterScreen, trace, traceTouch, tracing } from '../services/trace';
import { showTouches, touchMarks } from '../services/touchOverlay';
import { STALL_TICK_MS, stallGap } from '../utils/trace';

/**
 * Traces a screen or sheet (`screen name=… at=render|commit|up|down`), the name touches carry on
 * top.
 *
 * `render` is draw start, `commit` before paint, `up` after effects. Tap-to-`render` shows a busy
 * thread. `render` to `commit` is drawing; `commit` to `up` is effects. After taps nothing else
 * runs; after animations queued work may. A stall with no work is the thread held (#172).
 */
export function useTraceScreen(name: string): void {
  useState(() => trace('screen', { name, at: 'render' }));
  useLayoutEffect(() => {
    trace('screen', { name, at: 'commit' });
  }, [name]);
  useEffect(() => {
    trace('screen', { name, at: 'up' });
    const leave = enterScreen(name);
    return () => {
      leave();
      trace('screen', { name, at: 'down' });
    };
  }, [name]);
}

type TouchHandler = (event: GestureResponderEvent) => void;
type TouchTraceProps = {
  onTouchStartCapture?: TouchHandler;
  onTouchMoveCapture?: TouchHandler;
  onTouchEndCapture?: TouchHandler;
  onTouchCancelCapture?: TouchHandler;
};

// What a touch phase does to the drawn marks of a PR GIF (TouchOverlay).
const markPhase = {
  start: touchMarks.down,
  move: touchMarks.move,
  end: touchMarks.up,
  cancel: touchMarks.up,
};

const touchHandler =
  (phase: keyof typeof markPhase): TouchHandler =>
  (event) => {
    const { pageX, pageY, timestamp } = event.nativeEvent;
    // Moves would bury the trace; only the overlay wants them.
    if (phase !== 'move') traceTouch(phase, pageX, pageY, timestamp);
    if (showTouches) markPhase[phase](pageX, pageY, performance.now());
  };

/**
 * Root capture handlers for every touch JavaScript sees (Modals too), with place and delay.
 * Disabled buttons count, so no line means unseen. Capture only watches. Draws GIF touches when
 * asked. Nothing outside tracing builds.
 */
export const touchTraceProps: TouchTraceProps = tracing
  ? {
      onTouchStartCapture: touchHandler('start'),
      // Only a GIF recording follows the finger (services/touchOverlay).
      ...(showTouches && { onTouchMoveCapture: touchHandler('move') }),
      onTouchEndCapture: touchHandler('end'),
      onTouchCancelCapture: touchHandler('cancel'),
    }
  : {};

/** Heartbeat logging `js-stall gap=…` for gaps of a second or more. E2E only. */
export function useJsStallWatch(): void {
  useEffect(() => {
    if (!tracing) return undefined;
    let previous = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const gap = stallGap(previous, now);
      if (gap != null) trace('js-stall', { gap, screen: currentScreen() });
      previous = now;
    }, STALL_TICK_MS);
    return () => clearInterval(timer);
  }, []);
}
