import { useColorScheme } from "react-native";

import { getThemeColors } from "@/constants/colors";
import { usePlayer } from "@/context/PlayerContext";

export function useAppTheme() {
  const systemColorScheme = useColorScheme();
  const { settings } = usePlayer();
  const colorScheme =
    settings.theme === "system" ? systemColorScheme : settings.theme;
  const isDark = colorScheme !== "light";

  return {
    isDark,
    colorScheme,
    glass: {
      header: isDark ? 'rgba(20,24,34,0.76)' : 'rgba(255,255,255,0.78)',
      card: isDark ? 'rgba(20,24,34,0.88)' : 'rgba(255,255,255,0.92)',
      elevated: isDark ? 'rgba(20,24,34,0.94)' : 'rgba(255,255,255,0.96)',
      dock: isDark ? 'rgba(20,24,34,0.96)' : 'rgba(255,255,255,0.97)',
      subtleBorder: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(20,24,34,0.09)',
    },
    colors: getThemeColors(isDark, settings.themePreset, {
      primary: settings.customThemePrimary,
      accent: settings.customThemeAccent,
    }),
  };
}
