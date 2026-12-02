import Feather from 'react-native-vector-icons/Feather';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { useIsFocused } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import ReactNativeHapticFeedback from "react-native-haptic-feedback";
import React, { useEffect, useState, useCallback, useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState } from "@/components/EmptyState";
import { ScreenHeader } from "@/components/layout/ScreenHeader";
import { SearchBar } from "@/components/SearchBar";
import { VideoCard } from "@/components/VideoCard";
import { MultiSelectActionBar } from "@/components/MultiSelectActionBar";
import { VideoItem, usePlayer } from "@/context/PlayerContext";
import { useAppTheme } from "@/hooks/useAppTheme";

export default function RecycleBinScreen() {
  const { colors } = useAppTheme();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { getDeletedVideos, restoreVideo, restoreVideos, emptyRecycleBin, reloadVideos, removeVideos } = usePlayer();
  const [deletedVideos, setDeletedVideos] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");

  // Selection state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadDeletedVideos = useCallback(async () => {
    try {
      const videos = await getDeletedVideos();
      setDeletedVideos(videos);
    } finally {
      setLoading(false);
    }
  }, [getDeletedVideos]);

  useEffect(() => {
    if (isFocused) {
      void loadDeletedVideos();
    }
  }, [isFocused, loadDeletedVideos]);

  const filteredVideos = useMemo(() => {
    if (!query.trim()) return deletedVideos;
    const normalizedQuery = query.trim().toLowerCase();
    return deletedVideos.filter((item) =>
      item.title.toLowerCase().includes(normalizedQuery)
    );
  }, [deletedVideos, query]);

  const toggleSelection = useCallback((videoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) {
        next.delete(videoId);
        if (next.size === 0) setSelectionMode(false);
      } else {
        next.add(videoId);
      }
      return next;
    });
  }, []);

  const handleLongPress = useCallback((video: VideoItem) => {
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger('impactMedium');
    }
    setSelectionMode(true);
    setSelectedIds(new Set([video.id]));
  }, []);

  const handleCancelSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedIds(new Set(filteredVideos.map((item) => item.id)));
  }, [filteredVideos]);

  const handleRestoreSelected = useCallback(async () => {
    const ids = Array.from(selectedIds);
    const count = ids.length;
    Alert.alert("Restore Items", `Restore ${count} selected items?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Restore",
        onPress: async () => {
          handleCancelSelection();
          setLoading(true);
          try {
            await restoreVideos(ids);
            await reloadVideos();
          } catch (error) {
            Alert.alert("Restore failed", error instanceof Error ? error.message : "Please retry.");
          } finally {
            await loadDeletedVideos();
          }
        },
      },
    ]);
  }, [selectedIds, restoreVideos, reloadVideos, loadDeletedVideos, handleCancelSelection]);

  const handleDeleteSelected = useCallback(async () => {
    const ids = Array.from(selectedIds);
    const count = ids.length;
    Alert.alert(
      "Permanent Delete",
      `Remove ${count} library entries permanently? Files inside app storage will also be deleted. Other original files are retained. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Permanently",
          style: "destructive",
          onPress: async () => {
            handleCancelSelection();
            setLoading(true);
            try {
              await removeVideos(ids, "permanent");
            } catch (error) {
              Alert.alert("Removal incomplete", error instanceof Error ? error.message : "Please retry.");
            } finally {
              await loadDeletedVideos();
            }
          },
        },
      ]
    );
  }, [selectedIds, removeVideos, loadDeletedVideos, handleCancelSelection]);

  const handleEmptyBin = useCallback(() => {
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger('notificationWarning');
    }
    Alert.alert(
      "Empty Recycle Bin",
      "Remove all recycled library entries permanently? App-owned files will also be deleted; external originals are retained. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Empty Bin",
          style: "destructive",
          onPress: async () => {
            setLoading(true);
            try {
              await emptyRecycleBin();
            } catch (error) {
              Alert.alert("Removal incomplete", error instanceof Error ? error.message : "Please retry.");
            } finally {
              await loadDeletedVideos();
            }
          },
        },
      ]
    );
  }, [emptyRecycleBin, loadDeletedVideos]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingTop: insets.top + 8, paddingHorizontal: 16 }}>
        <Pressable
          onPress={() => (selectionMode ? handleCancelSelection() : navigation.goBack())}
          style={({ pressed }) => [
            styles.headerBtn,
            {
              backgroundColor: pressed ? colors.backgroundTertiary : "transparent",
              marginRight: 8,
            },
          ]}
        >
          <Feather name={selectionMode ? "x" : "arrow-left"} size={24} color={colors.text} />
        </Pressable>
      </View>
      <ScreenHeader
        title={selectionMode ? `${selectedIds.size} Selected` : "Recycle Bin"}
        topPad={0}
        right={
          selectionMode ? (
            <Pressable
              onPress={handleSelectAll}
              style={({ pressed }) => [
                styles.headerBtnSecondary,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Feather name="check-square" size={20} color={colors.primary} />
            </Pressable>
          ) : deletedVideos.length > 0 ? (
            <Pressable
              onPress={handleEmptyBin}
              style={({ pressed }) => [
                styles.headerBtnSecondary,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Feather name="trash" size={20} color={colors.error} />
            </Pressable>
          ) : undefined
        }
      />

      <View style={styles.content}>
        <View style={styles.searchWrap}>
          <SearchBar
            value={query}
            onChangeText={setQuery}
            placeholder="Search deleted items..."
          />
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <FlatList
            data={filteredVideos}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: selectionMode ? 160 : insets.bottom + 20 },
            ]}
            ListEmptyComponent={
              <EmptyState
                icon="trash-2"
                title="Recycle Bin is Empty"
                subtitle="Items removed from your library appear here. Original files stay in storage until explicitly deleted where supported."
              />
            }
            renderItem={({ item }) => (
              <View style={styles.cardWrap}>
                <VideoCard
                  video={item}
                  compact
                  selectionMode={selectionMode}
                  selected={selectedIds.has(item.id)}
                  onPress={selectionMode ? () => toggleSelection(item.id) : () => {
                    Alert.alert("Restore item?", item.title, [
                      { text: "Cancel", style: "cancel" },
                      { text: "Restore", onPress: async () => {
                        setLoading(true);
                        try { await restoreVideo(item.id); }
                        catch (error) { Alert.alert("Restore failed", error instanceof Error ? error.message : "Please retry."); }
                        finally { await loadDeletedVideos(); }
                      } },
                    ]);
                  }}
                  onLongPress={handleLongPress}
                  trailing={
                    selectionMode ? undefined : (
                      <View style={styles.restoreIcon}>
                        <Ionicons name="refresh-circle-outline" size={24} color={colors.primary} />
                      </View>
                    )
                  }
                />
              </View>
            )}
            extraData={selectedIds}
            maxToRenderPerBatch={8}
            windowSize={11}
          />
        )}
      </View>

      <MultiSelectActionBar
        visible={selectionMode}
        selectedCount={selectedIds.size}
        onCancel={handleCancelSelection}
        onSelectAll={handleSelectAll}
        actions={[
          {
            icon: "rotate-ccw",
            label: "Restore",
            onPress: handleRestoreSelected,
          },
          {
            icon: "trash-2",
            label: "Delete",
            onPress: handleDeleteSelected,
            destructive: true,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1 },
  searchWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 12,
  },
  cardWrap: {
    opacity: 0.85,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  headerBtnSecondary: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  restoreIcon: {
    padding: 8,
  },
});
