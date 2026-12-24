import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, Paths } from 'expo-file-system';
import { Settings } from 'react-native';
import { launchFlagOn } from '../utils/launchArgs';
import { trace, tracing } from './trace';

// Resets E2E without reinstalling: clearState costs 7-30 s, once 52 s. With SiftResetState, the E2E
// build clears AsyncStorage and documents first. Caches stay, speeding artwork. Real builds never
// clear.

function launchedWithReset(): boolean {
  try {
    return launchFlagOn(Settings.get('SiftResetState'));
  } catch {
    return false;
  }
}

/** Whether this launch starts with nothing saved. */
export const resetRequested = tracing && launchedWithReset();

/** Clears everything the app saves. */
export async function resetAppData(): Promise<void> {
  await AsyncStorage.clear();
  for (const entry of new Directory(Paths.document).list()) entry.delete();
  trace('reset', { cleared: 'storage,documents' });
}
