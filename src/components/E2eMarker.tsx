import React from 'react';
import { StyleSheet, View } from 'react-native';
import { tracing } from '../services/trace';

/**
 * E2E only: a hidden on-screen element with testID `id` while `when` holds, for Maestro or the
 * audit (services/e2eMarks). No touch or layout effect.
 */
export default function E2eMarker({ id, when }: { id: string; when: boolean }) {
  if (!tracing || !when) return null;
  return <View testID={id} style={styles.marker} pointerEvents="none" />;
}

const styles = StyleSheet.create({
  marker: { position: 'absolute', top: 0, left: 0, width: 1, height: 1 },
});
