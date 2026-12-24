import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { resetAppData, resetRequested } from '../services/e2eReset';
import { trace } from '../services/trace';

// One reset per launch, even if the gate is ever mounted again.
let resetDone = false;

type GateState = 'ready' | 'resetting' | { error: string };

/**
 * Holds the app until an E2E reset (services/e2eReset) clears saved data. Other launches render
 * straight through. A failed reset shows why (reset-failed).
 */
export default function ResetGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>(() => (resetRequested && !resetDone ? 'resetting' : 'ready'));
  useEffect(() => {
    if (state !== 'resetting') return;
    resetAppData().then(
      () => {
        resetDone = true;
        setState('ready');
      },
      (err: unknown) => {
        trace('reset-failed', { error: String(err) });
        setState({ error: String(err) });
      },
    );
  }, [state]);
  if (state === 'ready') return <>{children}</>;
  if (state === 'resetting') return null;
  return (
    <View style={styles.failed}>
      <Text testID="reset-failed">The E2E reset failed: {state.error}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  failed: { flex: 1, justifyContent: 'center', padding: 24 },
});
