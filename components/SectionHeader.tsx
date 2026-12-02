import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ui } from "@/constants/ui";
import { useAppTheme } from "@/hooks/useAppTheme";
import { useFontScale } from "@/hooks/useFontScale";

type Props = {
  title: string;
  action?: { label: string; onPress: () => void };
};

export function SectionHeader({ title, action }: Props) {
  const { colors } = useAppTheme();
  const { apply } = useFontScale();

  return (
    <View style={styles.row}>
      <Text style={[styles.title, { color: colors.text, fontSize: apply(ui.type.section) }]}>{title}</Text>
      {action && (
        <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} style={styles.actionButton}>
          <Text style={[styles.action, { color: colors.primary, fontSize: apply(15) }]}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: ui.space.sm,
    gap: ui.space.md,
  },
  title: {
    fontSize: ui.type.section,
    flex: 1,
    fontFamily: "Inter_700Bold",
  },
  actionButton: { minHeight: ui.touch, justifyContent: "center", paddingHorizontal: ui.space.sm },
  action: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
  },
});
