import React from 'react';
import { Pressable, StyleProp, Switch, View, ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

interface SwitchRowProps {
  /** What VoiceOver reads for the row. */
  label: string;
  /** Read after the value: what the switch does, when the row says more. */
  hint?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID: string;
  style?: StyleProp<ViewStyle>;
  /** The row's visible text, before the switch. */
  children: React.ReactNode;
}

/**
 * A row that is one switch; VoiceOver reads one element ("<label>, switch, off").
 *
 * The native switch takes no touches: a UISwitch misses toggles when the main thread stalls (flow
 * 15, #197). React Native's press doesn't.
 */
export default function SwitchRow({ label, hint, value, onValueChange, testID, style, children }: SwitchRowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessible
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => onValueChange(!value)}
      style={style}
    >
      {children}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Switch value={value} trackColor={{ true: colors.accent, false: colors.quaternary }} />
      </View>
    </Pressable>
  );
}
