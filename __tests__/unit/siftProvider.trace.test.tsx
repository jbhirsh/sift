import { TouchableOpacity } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

// The E2E build's tracer, recorded rather than written.
const mockTrace = jest.fn();
jest.mock('../../src/services/trace', () => ({
  tracing: true,
  trace: (...args: unknown[]) => mockTrace(...args),
  traceTouch: jest.fn(),
  enterScreen: jest.fn(() => () => {}),
  currentScreen: () => 'sift',
}));
// Automocked, but each save resolves, as SessionStore's own does.
jest.mock('../../src/services/SessionStore', () => ({
  ...jest.createMockFromModule<typeof import('../../src/services/SessionStore')>(
    '../../src/services/SessionStore',
  ),
  saveSession: jest.fn(() => Promise.resolve()),
}));
// Preferences load at once, unless a test holds them back.
const mockLoadPreferences = jest.fn();
jest.mock('../../src/services/PreferencesStore', () => ({
  loadPreferences: () => mockLoadPreferences(),
  updatePreferences: jest.fn(() => Promise.resolve()),
}));
jest.mock('@sentry/react-native', () => ({
  setTag: jest.fn(),
  setContext: jest.fn(),
  addBreadcrumb: jest.fn(),
}));

import { SiftProvider, useSift } from '../../src/context/SiftContext';
import { DEFAULT_PREFERENCES } from '../../src/types';

beforeEach(() => {
  mockLoadPreferences.mockResolvedValue(DEFAULT_PREFERENCES);
});

// React Native's index loads each component the first time it's read, and the
// music provider tries to load expo-musickit on the first render, which first
// loads the whole expo package (expo-asset reads Image): on a cold Jest cache
// that ran the first test past its 5-second timeout on a busy machine. Imported
// and read here, that loading happens once as the file loads, inside no test's
// timeout.
import 'expo';
void [TouchableOpacity];

const seenDispatches = new Set<unknown>();

function Buttons() {
  const { dispatch } = useSift();
  seenDispatches.add(dispatch);
  return (
    <>
      <TouchableOpacity
        testID="decide"
        onPress={() => dispatch({ type: 'DECIDE', decision: 'skip', at: 1 })}
      />
      <TouchableOpacity
        testID="tick"
        onPress={() => dispatch({ type: 'SET_PLAYBACK_POSITION', position: 12 })}
      />
      <TouchableOpacity testID="finish" onPress={() => dispatch({ type: 'FINISH' })} />
    </>
  );
}

const track = {
  id: '1',
  name: 'Track A',
  artist: 'Artist A',
  album: 'Album A',
  duration: 200,
  playCount: 10,
  dateAdded: '2020-01-01T00:00:00.000Z',
};

test("every action the app dispatches is a trace line, but for the poller's ticks", async () => {
  const { getByTestId } = await render(
    <SiftProvider initialTracks={[track]}>
      <Buttons />
    </SiftProvider>,
  );
  mockTrace.mockClear();
  await fireEvent.press(getByTestId('decide'));
  await fireEvent.press(getByTestId('tick'));
  await fireEvent.press(getByTestId('finish'));
  const actions = mockTrace.mock.calls
    .filter(([event]) => event === 'action')
    .map(([, data]) => data);
  expect(actions).toEqual([{ type: 'DECIDE', decision: 'skip' }, { type: 'FINISH' }]);
  // The same dispatch across those renders, as React's own is.
  expect(seenDispatches.size).toBe(1);
});

test('preferences that load after the provider is gone are dropped', async () => {
  let loaded!: (preferences: typeof DEFAULT_PREFERENCES) => void;
  mockLoadPreferences.mockReturnValueOnce(
    new Promise((resolve) => {
      loaded = resolve;
    }),
  );
  const { unmount } = await render(
    <SiftProvider>
      <Buttons />
    </SiftProvider>,
  );
  await unmount();
  mockTrace.mockClear();
  await act(async () => loaded(DEFAULT_PREFERENCES));
  expect(mockTrace).not.toHaveBeenCalled();
});
