import Feather from 'react-native-vector-icons/Feather';
import Ionicons from 'react-native-vector-icons/Ionicons';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useIsFocused } from "@react-navigation/native";
import ReactNativeHapticFeedback from "react-native-haptic-feedback";

import React, { useEffect, useRef, useState } from "react";
import { Alert, Animated, Modal, Platform, ScrollView, StyleSheet, Switch, Text, View, TouchableOpacity } from "react-native";
import { useNavigation } from "@react-navigation/native";

import { isVlcVideoAvailable } from "@/components/player/VideoSurface";
import { ScreenHeader } from "@/components/layout/ScreenHeader";
import { ScreenBackdrop } from "@/components/layout/ScreenBackdrop";
import { SettingRow } from "@/components/settings/SettingRow";
import { PlayerSettings, usePlayer } from "@/context/PlayerContext";
import { useAppTheme } from "@/hooks/useAppTheme";
import { useScreenSpacing } from "@/hooks/useScreenSpacing";
import { useTabSwipeNavigation } from "@/hooks/useTabSwipeNavigation";
import {
  DEFAULT_GESTURE_PREFERENCES, GESTURE_SEEK_INTERVALS, GESTURE_SENSITIVITIES,
  getGestureSeekInterval, getGestureSensitivity,
} from "@/features/playback/gesturePreferences";
import {
  HISTORY_RETENTION_DAYS,
  getStorageDiagnostics,
  type StorageDiagnostics,
} from "@/services/storageMaintenance";
import { getCrashLogs, clearCrashLogs } from "@/services/crashManager";
import { clearPlaybackDiagnostics, getPlaybackDiagnostics } from "@/services/playbackDiagnostics";
import {
  FONT_SIZE_OPTIONS,
  THEME_PRESET_OPTIONS,
  getFontSizeLabel,
  getThemePresetLabel,
  type ThemePreset,
} from "@/types/player";
import { formatDate, formatFileSize } from "@/utils/formatters";
import { log } from "@/utils/logger";

const L = log('SettingsScreen');

const Clipboard = require("react-native/Libraries/Components/Clipboard/Clipboard") as {
  setString: (value: string) => void;
};

const CUSTOM_THEME_SWATCHES = [
  "#6E60FF",
  "#1E88E5",
  "#F46B45",
  "#159A6A",
  "#E34A82",
  "#D8891C",
  "#12B89A",
  "#345CFF",
  "#9A4DFF",
  "#D63852",
  "#596A80",
  "#5BC96B",
] as const;

export default function SettingsScreen() {
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const { colors, glass } = useAppTheme();
  const glassSurface = glass.elevated;
  const { topPad, bottomPad } = useScreenSpacing();
  const { settings, updateSettings, clearOldHistory, clearMediaLibrary } = usePlayer();
  const swipeNavigation = useTabSwipeNavigation("settings");
  const [storageDiagnostics, setStorageDiagnostics] = useState<StorageDiagnostics | null>(
    null
  );
  const [storageBusy, setStorageBusy] = useState(false);
  const [crashLogsVisible, setCrashLogsVisible] = useState(false);
  const [crashLogsContent, setCrashLogsContent] = useState("Loading...");
  const [crashLogsLoading, setCrashLogsLoading] = useState(false);
  const [themeSheetVisible, setThemeSheetVisible] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    L.info('mounted');
    return () => {
      isMountedRef.current = false;
      L.info('unmounted');
    };
  }, []);

  const toggle = (key: keyof PlayerSettings) => {
    const next = !settings[key];
    L.info('setting toggled', { key, value: next });
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
    }
    updateSettings({ [key]: next } as Partial<PlayerSettings>);
  };

  const cycleTabBarLabels = () => {
    const modes: PlayerSettings["tabBarLabels"][] = ["always", "active", "never"];
    const index = modes.indexOf(settings.tabBarLabels);
    updateSettings({ tabBarLabels: modes[(index + 1) % modes.length] });
  };

  const cycleSpeeds = () => {
    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    const index = speeds.indexOf(settings.speed);
    updateSettings({ speed: speeds[(index + 1) % speeds.length] });
  };

  const cycleVideoSizeMode = () => {
    const modes: PlayerSettings["videoSizeMode"][] = ["fit", "expand", "original", "stretch"];
    const index = modes.indexOf(settings.videoSizeMode);
    updateSettings({ videoSizeMode: modes[(index + 1) % modes.length] });
  };

  const cycleTheme = () => {
    const modes: PlayerSettings["theme"][] = ["system", "light", "dark"];
    const index = modes.indexOf(settings.theme);
    updateSettings({ theme: modes[(index + 1) % modes.length] });
  };

  const cycleAppFontSize = () => {
    const index = FONT_SIZE_OPTIONS.indexOf(settings.appFontSize);
    updateSettings({
      appFontSize: FONT_SIZE_OPTIONS[(index + 1) % FONT_SIZE_OPTIONS.length],
    });
  };

  const cycleSubtitleFontSize = () => {
    const index = FONT_SIZE_OPTIONS.indexOf(settings.subtitleFontSize);
    updateSettings({
      subtitleFontSize: FONT_SIZE_OPTIONS[(index + 1) % FONT_SIZE_OPTIONS.length],
    });
  };

  const applyThemePreset = (themePreset: ThemePreset) => {
    updateSettings({ themePreset });
  };

  const cycleLeftAction = () => {
    const actions: ("brightness" | "volume" | "seek" | "none")[] = ["brightness", "volume", "seek", "none"];
    const current = settings.swipeLeftAction ?? "brightness";
    const next = actions[(actions.indexOf(current) + 1) % actions.length];
    updateSettings({ swipeLeftAction: next });
  };

  const cycleRightAction = () => {
    const actions: ("brightness" | "volume" | "seek" | "none")[] = ["volume", "brightness", "seek", "none"];
    const current = settings.swipeRightAction ?? "volume";
    const next = actions[(actions.indexOf(current) + 1) % actions.length];
    updateSettings({ swipeRightAction: next });
  };

  const cycleHorizontalAction = () => {
    const actions: ("seek" | "volume" | "brightness" | "none")[] = ["seek", "volume", "brightness", "none"];
    const current = settings.swipeHorizontalAction ?? "seek";
    const next = actions[(actions.indexOf(current) + 1) % actions.length];
    updateSettings({ swipeHorizontalAction: next });
  };

  const cycleSensitivity = (key: "swipeSeekSensitivity" | "swipeVolumeSensitivity" | "swipeBrightnessSensitivity") => {
    const current = getGestureSensitivity(settings[key]);
    const index = GESTURE_SENSITIVITIES.findIndex(value => value === current);
    void updateSettings({ [key]: GESTURE_SENSITIVITIES[(index + 1) % GESTURE_SENSITIVITIES.length] });
  };

  const cycleSeekInterval = () => {
    const current = getGestureSeekInterval(settings.doubleTapSeek);
    const index = GESTURE_SEEK_INTERVALS.findIndex(value => value === current);
    void updateSettings({ doubleTapSeek: GESTURE_SEEK_INTERVALS[(index + 1) % GESTURE_SEEK_INTERVALS.length] });
  };

  const swapSwipeSides = () => {
    const left = settings.swipeLeftAction ?? "brightness";
    const right = settings.swipeRightAction ?? "volume";
    updateSettings({
      swipeLeftAction: right,
      swipeRightAction: left,
    });
  };

  const applyCustomThemeColor = (
    key: "customThemePrimary" | "customThemeAccent",
    value: string
  ) => {
    updateSettings({
      themePreset: "custom",
      [key]: value,
    } as Partial<PlayerSettings>);
  };

  const handleClearMediaLibrary = () => {
    Alert.alert(
      "Clear Media Library?",
      "This will remove ALL indexed videos and audio files from your app library. It will NOT delete the actual files from your phone's storage.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear Library",
          style: "destructive",
          onPress: async () => {
            if (!isMountedRef.current) return;
            setStorageBusy(true);
            try {
              await clearMediaLibrary();
              if (!isMountedRef.current) return;
              await loadStorageDiagnostics();
              if (!isMountedRef.current) return;
              if (Platform.OS !== "web") {
                ReactNativeHapticFeedback.trigger("notificationSuccess");
              }
            } finally {
              if (isMountedRef.current) setStorageBusy(false);
            }
          }
        }
      ]
    );
  };

  const handleClearOldHistory = () => {
    if (storageBusy) return;
    Alert.alert(
      "Clear old history?",
      `This removes watched history and resume points older than ${HISTORY_RETENTION_DAYS} days.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: () => {
            setStorageBusy(true);
            void clearOldHistory(HISTORY_RETENTION_DAYS)
              .then(async () => {
                await loadStorageDiagnostics();
                if (Platform.OS !== "web") {
                  ReactNativeHapticFeedback.trigger("notificationSuccess");
                }
              })
              .finally(() => setStorageBusy(false));
          },
        },
      ]
    );
  };

  const loadCrashLogs = async () => {
    L.info('loading crash logs');
    setCrashLogsLoading(true);
    try {
      const [crashLogs, playbackLogs] = await Promise.all([getCrashLogs(), getPlaybackDiagnostics()]);
      const logs = playbackLogs ? `Playback diagnostics\n${playbackLogs}\n\nCrash logs\n${crashLogs}` : crashLogs;
      L.info('crash logs loaded', { chars: logs.length });
      if (!isMountedRef.current) return;
      setCrashLogsContent(logs);
    } catch {
      if (!isMountedRef.current) return;
      setCrashLogsContent("Could not load crash logs.");
    } finally {
      if (isMountedRef.current) {
        setCrashLogsLoading(false);
      }
    }
  };

  const handleViewCrashLogs = async () => {
    setCrashLogsVisible(true);
    await loadCrashLogs();
  };

  const handleCopyCrashLogs = () => {
    Clipboard.setString(crashLogsContent);
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("notificationSuccess");
    }
    Alert.alert("Copied", "Diagnostic logs copied to clipboard.");
  };

  const handleClearCrashLogs = () => {
    Alert.alert(
      "Clear diagnostic logs?",
      "This will remove all saved crash and playback log entries.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: async () => {
            try {
              await Promise.all([clearCrashLogs(), clearPlaybackDiagnostics()]);
            } catch {
              Alert.alert("Could not clear diagnostic logs");
              return;
            }
            if (!isMountedRef.current) return;
            setCrashLogsContent("No crash logs found.");
            if (Platform.OS !== "web") {
              ReactNativeHapticFeedback.trigger("notificationSuccess");
            }
          }
        }
      ]
    );
  };

  const loadStorageDiagnostics = async () => {
    const nextDiagnostics = await getStorageDiagnostics();
    setStorageDiagnostics(nextDiagnostics);
  };

  useEffect(() => {
    if (isFocused) loadStorageDiagnostics();
  }, [isFocused]);

  return (
    <Animated.View style={[styles.container, { backgroundColor: colors.background }]} {...swipeNavigation.panHandlers}>
      <Animated.View style={[styles.container, swipeNavigation.animatedStyle]}>
        <ScreenBackdrop />
        <ScreenHeader title="Settings" topPad={topPad} />

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scroll, { paddingBottom: bottomPad }]}>
          <Text style={[styles.sectionLabel, { color: colors.textTertiary }]}>Interface</Text>
          <View style={[styles.group, { backgroundColor: glassSurface, borderColor: colors.border }]}>
            <SettingRow
              icon={<Feather name="moon" size={16} color={colors.primary} />}
              label="App Theme"
              sublabel="Switch light/dark/system"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{settings.theme.toUpperCase()}</Text>}
              onPress={cycleTheme}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="droplet" size={16} color={colors.primary} />}
              label="Theme Preset"
              sublabel="Preset or custom full app colors"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{getThemePresetLabel(settings.themePreset)}</Text>}
              onPress={() => setThemeSheetVisible(true)}
            />
            {settings.themePreset === "custom" ? (
              <>
                <View style={[styles.separator, { backgroundColor: colors.border }]} />
                <SettingRow
                  icon={<Feather name="disc" size={16} color={settings.customThemePrimary} />}
                  label="Primary Color"
                  sublabel={settings.customThemePrimary}
                  right={<View style={[styles.colorPreview, { backgroundColor: settings.customThemePrimary }]} />}
                  onPress={() => setThemeSheetVisible(true)}
                />
                <View style={[styles.separator, { backgroundColor: colors.border }]} />
                <SettingRow
                  icon={<Feather name="aperture" size={16} color={settings.customThemeAccent} />}
                  label="Accent Color"
                  sublabel={settings.customThemeAccent}
                  right={<View style={[styles.colorPreview, { backgroundColor: settings.customThemeAccent }]} />}
                  onPress={() => setThemeSheetVisible(true)}
                />
              </>
            ) : null}
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="layout" size={16} color={colors.primary} />}
              label="Nav Bar Labels"
              sublabel="Control tab bar text visibility"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{settings.tabBarLabels.toUpperCase()}</Text>}
              onPress={cycleTabBarLabels}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="type" size={16} color={colors.primary} />}
              label="App Font Size"
              sublabel="Scale interface text"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{getFontSizeLabel(settings.appFontSize)}</Text>}
              onPress={cycleAppFontSize}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<MaterialCommunityIcons name="subtitles-outline" size={16} color={colors.primary} />}
              label="Subtitle Font Size"
              sublabel="Default subtitle text size"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{getFontSizeLabel(settings.subtitleFontSize)}</Text>}
              onPress={cycleSubtitleFontSize}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="image" size={16} color={colors.primary} />}
              label="Background Art"
              right={
                <Switch
                  accessibilityLabel="Background artwork" value={settings.backgroundArtwork}
                  onValueChange={() => toggle("backgroundArtwork")}
                  trackColor={{ true: colors.primary }}
                  thumbColor="#fff"
                />
              }
            />
          </View>

          <Text style={[styles.sectionLabel, { color: colors.textTertiary }]}>Playback & Gestures</Text>
          <View style={[styles.group, { backgroundColor: glassSurface, borderColor: colors.border }]}>
            {isVlcVideoAvailable ? (
              <>
                <SettingRow
                  icon={<Feather name="film" size={16} color={colors.accent} />}
                  label="Video engine"
                  sublabel="libVLC is available for testing"
                  right={<Text style={[styles.valueText, { color: colors.primary }]}>{settings.videoEngine === "libvlc" ? "libVLC" : "Media3"}</Text>}
                  onPress={() => void updateSettings({ videoEngine: settings.videoEngine === "libvlc" ? "media3" : "libvlc" })}
                />
                <View style={[styles.separator, { backgroundColor: colors.border }]} />
              </>
            ) : null}
            <SettingRow
              icon={<Feather name="fast-forward" size={16} color={colors.accent} />}
              label="Default Speed"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{settings.speed}x</Text>}
              onPress={cycleSpeeds}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="maximize" size={16} color={colors.accent} />}
              label="Video Size"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{settings.videoSizeMode.toUpperCase()}</Text>}
              onPress={cycleVideoSizeMode}
            />
          </View>

          <Text style={[styles.sectionLabel, { color: colors.textTertiary }]}>Playback Gestures</Text>
          <View style={[styles.group, { backgroundColor: glassSurface, borderColor: colors.border }]}>
            <SettingRow
              icon={<Feather name="arrow-up-circle" size={16} color={colors.primary} />}
              label="Left Vertical Swipe"
              sublabel="Swipe up or down near the left side"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{(settings.swipeLeftAction ?? "brightness").toUpperCase()}</Text>}
              onPress={cycleLeftAction}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="arrow-up-circle" size={16} color={colors.primary} />}
              label="Right Vertical Swipe"
              sublabel="Swipe up or down near the right side"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{(settings.swipeRightAction ?? "volume").toUpperCase()}</Text>}
              onPress={cycleRightAction}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="repeat" size={16} color={colors.accent} />}
              label="Swap Left & Right Controls"
              sublabel="Exchange the configured left and right actions"
              onPress={swapSwipeSides}
              right={<Text style={[styles.statusText, { color: colors.primary }]}>Swap</Text>}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="fast-forward" size={16} color={colors.success ?? "#10B981"} />}
              label="Seek interval"
              sublabel="Double tap, quick seek buttons and accessibility adjustments"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{getGestureSeekInterval(settings.doubleTapSeek)} s</Text>}
              onPress={cycleSeekInterval}
            />
            {([
              ["swipeSeekSensitivity", "Seek sensitivity"],
              ["swipeVolumeSensitivity", "Volume sensitivity"],
              ["swipeBrightnessSensitivity", "Brightness sensitivity"],
            ] as const).map(([key, label]) => (
              <React.Fragment key={key}>
                <View style={[styles.separator, { backgroundColor: colors.border }]} />
                <SettingRow
                  icon={<Feather name="sliders" size={16} color={colors.accent} />}
                  label={label}
                  right={<Text style={[styles.valueText, { color: colors.primary }]}>{getGestureSensitivity(settings[key]).toFixed(1)}×</Text>}
                  onPress={() => cycleSensitivity(key)}
                />
              </React.Fragment>
            ))}
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="move" size={16} color={colors.accent} />}
              label="Horizontal Swipe Action"
              sublabel="Timeline scrub or audio adjustment"
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{(settings.swipeHorizontalAction ?? "seek").toUpperCase()}</Text>}
              onPress={cycleHorizontalAction}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            {([
              ["swipeVolume", "Swipe to adjust volume"],
              ["swipeBrightness", "Swipe to adjust brightness"],
              ["swipeSeek", "Swipe to seek"],
              ["doubleTapSeekEnabled", "Double tap to seek"],
              ["pinchZoomEnabled", "Pinch and two-finger pan"],
              ["holdSpeedEnabled", "Hold for 2× speed"],
              ["swipeToMinimizeEnabled", "Swipe down for picture-in-picture"],
            ] as const).map(([key, label]) => (
              <React.Fragment key={key}>
                <SettingRow
                  icon={<Feather name="move" size={16} color={colors.accent} />}
                  label={label}
                  right={<Switch
                    accessibilityLabel={label}
                    value={settings[key] !== false}
                    onValueChange={enabled => void updateSettings({ [key]: enabled })}
                    trackColor={{ true: colors.primary }}
                    thumbColor="#fff"
                  />}
                />
                <View style={[styles.separator, { backgroundColor: colors.border }]} />
              </React.Fragment>
            ))}
            <SettingRow
              icon={<Feather name="refresh-cw" size={16} color={colors.accent} />}
              label="Invert Vertical Swipe"
              sublabel="Swipe down to increase instead of up"
              right={<Switch accessibilityLabel="Invert vertical swipe" value={!!settings.invertVerticalSwipe} onValueChange={() => updateSettings({ invertVerticalSwipe: !settings.invertVerticalSwipe })} trackColor={{ true: colors.primary }} thumbColor="#fff" />}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="rotate-ccw" size={16} color={colors.primary} />}
              label="Reset gesture settings"
              right={<Feather name="chevron-right" size={18} color={colors.textTertiary} />}
              onPress={() => void updateSettings(DEFAULT_GESTURE_PREFERENCES)}
            />
          </View>

          <Text style={[styles.sectionLabel, { color: colors.textTertiary }]}>Media Library</Text>
          <View style={[styles.group, { backgroundColor: glassSurface, borderColor: colors.border }]}>
            <SettingRow
              icon={<Feather name="database" size={16} color={colors.warning} />}
              label="Library Size"
              sublabel={storageDiagnostics ? `${storageDiagnostics.totalVideos} items tracked` : "..."}
              right={<Text style={[styles.valueText, { color: colors.primary }]}>{storageDiagnostics ? formatFileSize(storageDiagnostics.trackedMediaBytes) : "..."}</Text>}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="clock" size={16} color={colors.warning} />}
              label="Watch History"
              sublabel={storageDiagnostics ? `${storageDiagnostics.historyCount} entries` : "..."}
              onPress={handleClearOldHistory}
              right={<Text style={[styles.statusText, { color: colors.error }]}>Purge</Text>}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="trash-2" size={16} color={colors.error} />}
              label="Wipe Library"
              sublabel="Clear all indexed media"
              onPress={handleClearMediaLibrary}
              right={<Text style={[styles.statusText, { color: colors.error }]}>Clear</Text>}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="trash" size={16} color={colors.error} />}
              label="Recycle Bin"
              onPress={() => navigation.navigate("recycle-bin")}
              right={<Feather name="chevron-right" size={18} color={colors.textTertiary} />}
            />
          </View>

          <Text style={[styles.sectionLabel, { color: colors.textTertiary }]}>Diagnostics</Text>
          <View style={[styles.group, { backgroundColor: glassSurface, borderColor: colors.border }]}>
            <SettingRow
              icon={<Feather name="activity" size={16} color={colors.primary} />}
              label="Playback diagnostics"
              sublabel="Save decoder and playback outcomes on this device"
              right={<Switch accessibilityLabel="Playback diagnostics" value={settings.playbackDiagnostics} onValueChange={() => toggle("playbackDiagnostics")} />}
            />
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <SettingRow
              icon={<Feather name="file-text" size={16} color={colors.primary} />}
              label="Diagnostic logs"
              sublabel="View, copy or clear local logs"
              onPress={handleViewCrashLogs}
              right={<Feather name="chevron-right" size={18} color={colors.textTertiary} />}
            />
          </View>

          <View style={[styles.versionBadge, { backgroundColor: colors.card }]}>
            <Feather name="zap" size={14} color={colors.primary} />
            <Text style={[styles.versionText, { color: colors.textSecondary }]}>SRK Player | v1.0.1</Text>
          </View>
          <Text style={[styles.authorText, { color: colors.textSecondary }]}>Author: Saraswathan</Text>
        </ScrollView>

        <Modal
          visible={themeSheetVisible}
          animationType="slide"
          transparent
          onRequestClose={() => setThemeSheetVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={[styles.crashLogsSheet, { backgroundColor: glassSurface, borderColor: colors.border }]}>
              <View style={[styles.sheetHandle, { backgroundColor: colors.textTertiary }]} />
              <View style={styles.crashLogsHeader}>
                <Text style={[styles.crashLogsTitle, { color: colors.text }]}>Theme Colors</Text>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close theme settings" onPress={() => setThemeSheetVisible(false)} style={styles.crashLogsCloseBtn}>
                  <Feather name="x" size={20} color={colors.text} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.themeSectionTitle, { color: colors.textSecondary }]}>Presets</Text>
              <View style={styles.themePresetGrid}>
                {THEME_PRESET_OPTIONS.map((preset) => {
                  const isActive = settings.themePreset === preset;
                  const swatchColor =
                    preset === "custom" ? settings.customThemePrimary : CUSTOM_THEME_SWATCHES[Math.max(THEME_PRESET_OPTIONS.indexOf(preset) - 1, 0)];

                  return (
                    <TouchableOpacity
                      key={preset}
                      onPress={() => applyThemePreset(preset)}
                      style={[
                        styles.themePresetChip,
                        {
                          borderColor: isActive ? colors.primary : colors.border,
                          backgroundColor: isActive ? `${colors.primary}18` : colors.card,
                        },
                      ]}
                    >
                      <View style={[styles.themePresetSwatch, { backgroundColor: swatchColor }]} />
                      <Text style={[styles.themePresetText, { color: isActive ? colors.primary : colors.text }]}>
                        {getThemePresetLabel(preset)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.themeSectionTitle, { color: colors.textSecondary }]}>Custom Primary</Text>
              <View style={styles.themeColorGrid}>
                {CUSTOM_THEME_SWATCHES.map((color) => {
                  const isActive = settings.customThemePrimary === color;
                  return (
                    <TouchableOpacity
                      key={`primary-${color}`}
                      onPress={() => applyCustomThemeColor("customThemePrimary", color)}
                      style={[
                        styles.themeColorSwatch,
                        { backgroundColor: color, borderColor: isActive ? colors.text : "transparent" },
                      ]}
                    >
                      {isActive ? <Feather name="check" size={16} color="#fff" /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.themeSectionTitle, { color: colors.textSecondary }]}>Custom Accent</Text>
              <View style={styles.themeColorGrid}>
                {[...CUSTOM_THEME_SWATCHES].reverse().map((color) => {
                  const isActive = settings.customThemeAccent === color;
                  return (
                    <TouchableOpacity
                      key={`accent-${color}`}
                      onPress={() => applyCustomThemeColor("customThemeAccent", color)}
                      style={[
                        styles.themeColorSwatch,
                        { backgroundColor: color, borderColor: isActive ? colors.text : "transparent" },
                      ]}
                    >
                      {isActive ? <Feather name="check" size={16} color="#fff" /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>

        <Modal
          visible={crashLogsVisible}
          animationType="slide"
          transparent
          onRequestClose={() => setCrashLogsVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={[styles.crashLogsSheet, { backgroundColor: glassSurface, borderColor: colors.border }]}>
              <View style={[styles.sheetHandle, { backgroundColor: colors.textTertiary }]} />
              <View style={styles.crashLogsHeader}>
                <Text style={[styles.crashLogsTitle, { color: colors.text }]}>Diagnostic logs</Text>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close diagnostic logs" onPress={() => setCrashLogsVisible(false)} style={styles.crashLogsCloseBtn}>
                  <Feather name="x" size={20} color={colors.text} />
                </TouchableOpacity>
              </View>

              <View style={styles.crashLogsActions}>
                <TouchableOpacity
                  onPress={() => void loadCrashLogs()}
                  style={[styles.crashLogsActionBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                >
                  <Feather name="rotate-cw" size={16} color={colors.text} />
                  <Text style={[styles.crashLogsActionText, { color: colors.text }]}>Refresh</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleCopyCrashLogs}
                  style={[styles.crashLogsActionBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                >
                  <Feather name="copy" size={16} color={colors.text} />
                  <Text style={[styles.crashLogsActionText, { color: colors.text }]}>Copy</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleClearCrashLogs}
                  style={[styles.crashLogsActionBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
                >
                  <Feather name="trash-2" size={16} color={colors.error} />
                  <Text style={[styles.crashLogsActionText, { color: colors.error }]}>Clear</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                style={[styles.crashLogsScroll, { backgroundColor: colors.card, borderColor: colors.border }]}
                contentContainerStyle={styles.crashLogsScrollContent}
                showsVerticalScrollIndicator={false}
              >
                <Text style={[styles.crashLogsText, { color: colors.textSecondary }]}>
                  {crashLogsLoading ? "Loading crash logs..." : crashLogsContent}
                </Text>
              </ScrollView>
            </View>
          </View>
        </Modal>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: 12 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 1.5,
    marginBottom: 8,
    marginTop: 20,
    paddingLeft: 4,
  },
  group: {
    borderRadius: 24,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.05)",
  },
  valueText: {
    fontSize: 14,
    fontFamily: "Inter_700Bold",
  },
  colorPreview: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  statusText: {
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  separator: {
    height: 1,
    marginLeft: 52,
    opacity: 0.1,
  },
  versionBadge: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 14,
    padding: 14,
    marginTop: 24,
  },
  versionText: {
    fontSize: 11,
    fontFamily: "Inter_500Medium",
  },
  authorText: {
    textAlign: "center",
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    marginTop: 8,
    marginBottom: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  crashLogsSheet: {
    maxHeight: "82%",
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 12,
  },
  crashLogsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  crashLogsTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
  },
  crashLogsCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  crashLogsActions: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  crashLogsActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  crashLogsActionText: {
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  crashLogsScroll: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
  },
  crashLogsScrollContent: {
    padding: 14,
  },
  crashLogsText: {
    fontSize: 12,
    lineHeight: 18,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
  },
  themeSectionTitle: {
    fontSize: 12,
    fontFamily: "Inter_700Bold",
    marginBottom: 10,
    marginTop: 6,
  },
  themePresetGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 16,
  },
  themePresetChip: {
    width: "48%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  themePresetSwatch: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  themePresetText: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },
  themeColorGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 16,
  },
  themeColorSwatch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
