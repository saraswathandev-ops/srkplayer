import React from "react";
import { StyleSheet, Text, View } from "react-native";

import { useAppTheme } from "@/hooks/useAppTheme";
import { useFontScale } from "@/hooks/useFontScale";

type Props = {
  title: string;
  topPad: number;
  right?: React.ReactNode;
  bottomSpacing?: number;
};

export function ScreenHeader({
  title,
  topPad,
  right,
  bottomSpacing = 8,
}: Props) {
  const { colors, isDark } = useAppTheme();
  const { apply } = useFontScale();

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: topPad + 8,
          paddingBottom: bottomSpacing,
          backgroundColor: isDark ? 'rgba(20, 24, 34, 0.76)' : 'rgba(255, 255, 255, 0.78)',
          borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(20, 24, 34, 0.09)',
        },
      ]}
    >
      <View style={styles.titleGroup}>
        <View style={[styles.accent, { backgroundColor: colors.primary }]} />
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text, fontSize: apply(28), lineHeight: apply(34) }]}>{title}</Text>
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  accent: {
    width: 4,
    height: 24,
    borderRadius: 2,
  },
  title: {
    flex: 1,
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: -0.8,
    fontFamily: "Inter_700Bold",
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
});
