import type { ReactNode } from 'react';

/**
 * A react-native-gesture-handler stand-in for whole-screen tests: detectors render children, and
 * any gesture builder chain works. Usage:
 *
 *   jest.mock('react-native-gesture-handler', () =>
 *     jest.requireActual('../helpers/gestureHandlerMock').gestureHandlerMock(),
 *   );
 *
 * Tests driving gesture callbacks keep their own capturing mock.
 */
export function gestureHandlerMock() {
  const passThrough = ({ children }: { children: ReactNode }) => children;
  const gesture = (): unknown => new Proxy({}, { get: () => gesture });
  return {
    GestureHandlerRootView: passThrough,
    GestureDetector: passThrough,
    Gesture: { Pan: gesture, Tap: gesture, Race: gesture },
  };
}
