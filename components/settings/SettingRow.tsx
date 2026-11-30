import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useAppTheme } from "@/hooks/useAppTheme";
import { useFontScale } from "@/hooks/useFontScale";

type Props = {
  icon: React.ReactNode;
  label: string;
  sublabel?: string;
  right: React.ReactNode;
  onPress?: () => void;
};

export function SettingRow({
  icon,
  label,
  sublabel,
  right,
  onPress,
}: Props) {
  const { colors } = useAppTheme();
  const { apply } = useFontScale();

  return (
    <Pressable
      accessible={!!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          opacity: pressed && onPress ? 0.85 : 1,
        },
      ]}
      disabled={!onPress}
    >
      <View
        style={[
          styles.iconWrap,
          { backgroundColor: colors.backgroundTertiary },
        ]}
      >
        {icon}
      </View>
      <View style={styles.labelWrap}>
        <Text style={[styles.label, { color: colors.text, fontSize: apply(19) }]}>{label}</Text>
        {sublabel ? (
          <Text style={[styles.sublabel, { color: colors.textSecondary, fontSize: apply(15), lineHeight: apply(22) }]}>
            {sublabel}
          </Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 20,
    gap: 16,
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  labelWrap: {
    flex: 1,
    minWidth: 0,
  },
  label: {
    fontSize: 19,
    fontFamily: "Inter_600SemiBold",
  },
  sublabel: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    marginTop: 5,
    lineHeight: 22,
  },
});
