import Feather from 'react-native-vector-icons/Feather';
import Ionicons from 'react-native-vector-icons/Ionicons';
import ReactNativeHapticFeedback from "react-native-haptic-feedback";
import { isAppOwnedFileUri } from "@/utils/FileSystem";
import FastImage from "react-native-fast-image";
import { useNavigation } from "@react-navigation/native";
import React, { memo, type ReactNode, useCallback, useMemo, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { VideoItem, usePlayer } from "@/context/PlayerContext";
import { useAppTheme } from "@/hooks/useAppTheme";
import { convertVideoToAudio } from "@/services/converterService";
import { formatDate, formatDuration, formatFileSize } from "@/utils/formatters";
import { getThumbnailUri } from "@/utils/thumbnailSource";

type Props = {
  video: VideoItem;
  compact?: boolean;
  grid?: boolean;
  onPress?: (video: VideoItem) => void;
  onLongPress?: (video: VideoItem) => void;
  selected?: boolean;
  selectionMode?: boolean;
  hideFavorite?: boolean;
  trailing?: ReactNode;
};

function VideoCardComponent({
  video,
  compact = false,
  grid = false,
  onPress,
  onLongPress,
  selected = false,
  selectionMode = false,
  hideFavorite = false,
  trailing,
}: Props) {
  const { colors, glass } = useAppTheme();
  const glassSurface = glass.card;
  const navigation = useNavigation<any>();
  const { toggleFavorite, removeVideo, setCurrentVideo, addVideo } = usePlayer();
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const isAudio = video.mediaType === "audio";
  const mediaLabel = isAudio ? "SONG" : "MV";
  const mediaIconName = isAudio ? "music" : "film";
  const tagLabel = video.title.toLowerCase().includes("lyric")
    ? "LYRIC"
    : video.title.toLowerCase().includes("film") || video.title.toLowerCase().includes("movie")
      ? "FILM"
      : video.title.toLowerCase().includes("pop")
        ? "POP"
        : mediaLabel;
  const isNew = video.playCount === 0;
  const resolvedTagLabel = video.isClip ? "CLIP" : (isNew ? "NEW" : tagLabel);
  const resolvedThumbnailUri = getThumbnailUri(video.thumbnail);
  const hasImage = Boolean(resolvedThumbnailUri);
  const artworkInitial = (video.artist ?? video.album ?? video.folder ?? video.title ?? "A")
    .trim()
    .charAt(0)
    .toUpperCase();
  const supportsPermanentDelete = !video.isClip && isAppOwnedFileUri(video.uri);

  // Removed on-the-fly ensureVideoThumbnail to improve scroll performance.
  // Thumbnails are now fully generated automatically in the background by PlayerContext.

  const handlePress = useCallback(() => {
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger('impactLight');
    }

    if (onPress) {
      onPress(video);
      return;
    }

    setCurrentVideo(video);
    navigation.navigate("player", { id: video.id, folder: video.folder });
  }, [onPress, setCurrentVideo, video]);

  const handleLongPress = useCallback(() => {
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger('impactMedium');
    }

    if (onLongPress) {
      onLongPress(video);
      return;
    }

    Alert.alert(video.title, "What would you like to do?", [
      {
        text: video.isFavorite ? "Remove from Favorites" : "Add to Favorites",
        onPress: () => toggleFavorite(video.id),
      },
      {
        text: "Temporary Remove",
        onPress: () =>
          Alert.alert("Temporary Remove", "Remove this video from the library only?", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Remove",
              style: "destructive",
              onPress: () => void removeVideo(video.id, "temporary").catch(() => Alert.alert("Could not remove", "Please try again.")),
            },
          ]),
      },
      ...(video.mediaType === "video" && !video.isClip && !video.uri.startsWith("http")
        ? [
          {
            text: "Extract Audio (MP3)",
            onPress: () => {
              Alert.alert("Extracting Audio", "Depending on video size, this may take a few seconds.");
              convertVideoToAudio(video).then((audioUri) => {
                return addVideo({
                  title: `${video.title} (Audio)`,
                  uri: audioUri,
                  duration: video.duration,
                  size: Math.max(Math.round(video.size / 5), 1024),
                  dateAdded: Date.now(),
                  mediaType: "audio",
                  folder: video.folder,
                });
              }).then(() => {
                Alert.alert("Success", "Audio has been extracted and added to your Audio Library!");
              }).catch((err) => {
                Alert.alert("Conversion Failed", err.message || "Unknown error occurred.");
              });
            },
          },
        ]
        : []),
      ...(supportsPermanentDelete
        ? [
          {
            text: "Permanent Delete",
            style: "destructive" as const,
            onPress: () =>
              Alert.alert(
                "Permanent Delete",
                "Delete this item directly. Recycle bin is not available here, so this cannot be undone.",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete",
                    style: "destructive" as const,
                    onPress: () => void removeVideo(video.id, "permanent").catch(() => Alert.alert("Could not delete", "The file could not be removed. Check storage access and retry.")),
                  },
                ]
              ),
          },
        ]
        : []),
      { text: "Cancel", style: "cancel" },
    ]);
  }, [onLongPress, removeVideo, toggleFavorite, video]);

  const handleFavorite = useCallback(
    (event: { stopPropagation: () => void }) => {
      event.stopPropagation();
      if (Platform.OS !== "web") {
        ReactNativeHapticFeedback.trigger('impactLight');
      }
      void toggleFavorite(video.id);
    },
    [toggleFavorite, video.id]
  );

  const durationSeconds =
    video.duration > 10000 ? video.duration / 1000 : video.duration;
  const progress =
    Number.isFinite(durationSeconds) && durationSeconds > 0 && Number.isFinite(video.lastPosition) && video.lastPosition
      ? Math.max(0, Math.min(video.lastPosition / durationSeconds, 1))
      : 0;

  const playbackLabel =
    video.playCount > 0 ? (isAudio ? "PLAYED" : "WATCHED") : undefined;
  const detailItems = useMemo(
    () =>
      [
        {
          icon: "clock",
          label: formatDuration(video.duration > 10000 ? video.duration / 1000 : video.duration),
        },
        {
          icon: "hard-drive",
          label: formatFileSize(video.size),
        },
        {
          icon: "folder",
          label: video.folder ?? (isAudio ? "Unknown folder" : "No folder"),
        },
        {
          icon: isAudio ? "user" : "calendar",
          label: isAudio
            ? video.artist ?? "Unknown artist"
            : video.dateAdded
              ? formatDate(video.dateAdded)
              : "No date",
        },
        ...(isAudio
          ? [
              {
                icon: "disc",
                label: video.album ?? video.folder ?? "Unknown album",
              },
            ]
          : []),
      ].filter((item) => item.label && item.label !== "0 B"),
    [isAudio, video.album, video.artist, video.dateAdded, video.duration, video.folder, video.size]
  );
  const visibleDetailItems = detailsExpanded ? detailItems : detailItems.slice(0, 2);

  const defaultTrailing = selectionMode ? (
    <View
      style={[
        styles.selectionBadge,
        {
          borderColor: selected ? colors.primary : colors.border,
          backgroundColor: selected ? colors.primary : "transparent",
        },
      ]}
    >
      <Feather
        name={selected ? "check" : "circle"}
        size={16}
        color={selected ? "#fff" : colors.textSecondary}
      />
    </View>
  ) : hideFavorite ? null : (
    <Pressable onPress={handleFavorite} style={styles.favoriteBtn} hitSlop={10}>
      <Ionicons
        name={video.isFavorite ? "heart" : "heart-outline"}
        size={compact ? 14 : 16}
        color={video.isFavorite ? colors.accent : colors.textSecondary}
      />
    </Pressable>
  );

  const trailingNode = selectionMode ? defaultTrailing : (trailing ?? defaultTrailing);
  const shortEdge = Math.min(video.videoWidth ?? 0, video.videoHeight ?? 0);
  const resolution = !isAudio && shortEdge > 0 ? (
    shortEdge >= 2160 ? "4K+" : shortEdge >= 1440 ? "1440p" : shortEdge >= 1080 ? "1080p" : shortEdge >= 720 ? "720p" : shortEdge >= 480 ? "480p" : `${shortEdge}p`
  ) : null;

  if (grid) {
    const durationLabel = Number.isFinite(durationSeconds) && durationSeconds > 0 ? formatDuration(durationSeconds) : null;
    const metadata = [video.size > 0 ? formatFileSize(video.size) : null, video.isClip ? "Clip" : null, resolution].filter(Boolean).join(" · ");
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[video.title, durationLabel, metadata].filter(Boolean).join(", ")}
        accessibilityState={selectionMode ? { selected } : undefined}
        onPress={handlePress}
        onLongPress={handleLongPress}
        style={({ pressed }) => [styles.gridCard, {
          backgroundColor: selected ? `${colors.primary}12` : glassSurface,
          borderColor: selected ? colors.primary : colors.border,
          opacity: pressed ? 0.85 : 1,
        }]}
      >
        <View style={[styles.gridThumbnail, { backgroundColor: `${colors.primary}18` }]}>
          {hasImage ? (
            <FastImage source={{ uri: resolvedThumbnailUri ?? undefined }} style={styles.thumbImage} resizeMode={FastImage.resizeMode.cover} />
          ) : (
            <Feather name={mediaIconName} size={28} color={colors.primary} />
          )}
          {durationLabel ? (
            <View style={styles.gridDurationBadge}><Text style={styles.gridDurationText}>{durationLabel}</Text></View>
          ) : null}
          {progress > 0 ? (
            <View style={styles.progressBar}><View style={[styles.progressFill, { width: `${progress * 100}%` as const, backgroundColor: colors.primary }]} /></View>
          ) : null}
        </View>
        <View style={styles.gridInfo}>
          <View style={styles.gridText}>
            <Text numberOfLines={2} style={[styles.gridTitle, { color: colors.text }]}>{video.title}</Text>
            {metadata ? <Text numberOfLines={1} style={[styles.compactMeta, { color: colors.textSecondary }]}>{metadata}</Text> : null}
          </View>
          {trailingNode}
        </View>
      </Pressable>
    );
  }

  if (compact) {
    return (
      <Pressable
        onPress={handlePress}
        onLongPress={handleLongPress}
        style={({ pressed }) => [
          styles.compactCard,
          {
            backgroundColor: selected ? `${colors.primary}12` : glassSurface,
            borderColor: selected ? colors.primary : colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.compactThumb,
            { backgroundColor: `${colors.primary}18` },
          ]}
        >
          {hasImage ? (
            <FastImage
              source={{ uri: resolvedThumbnailUri ?? undefined }}
              style={styles.thumbImage}
              resizeMode={FastImage.resizeMode.cover}
            />
          ) : isAudio ? (
            <View style={[styles.audioArtwork, { backgroundColor: `${colors.primary}22` }]}>
              <Text style={[styles.audioArtworkInitial, { color: colors.primary }]}>
                {artworkInitial}
              </Text>
              <Feather name="music" size={16} color={colors.primary} />
            </View>
          ) : (
            <Feather name={mediaIconName} size={18} color={colors.primary} />
          )}
          {progress > 0 ? (
            <View style={styles.compactProgressBar}>
              <View
                style={[
                  styles.compactProgressFill,
                  {
                    width: `${progress * 100}%` as const,
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            </View>
          ) : null}
        </View>
        <View style={styles.compactInfo}>
          <Text style={[styles.compactTitle, { color: colors.text }]} numberOfLines={1}>
            {video.title}
          </Text>
          <View style={styles.compactMetaRow}>
            {resolution ? <Text style={[styles.compactMeta, { color: colors.primary }]}>{resolution}</Text> : null}
            <View style={[styles.typeBadge, { backgroundColor: isNew ? `${colors.accent}24` : `${colors.primary}24` }]}>
              <Text style={[styles.typeBadgeText, { color: isNew ? colors.accent : colors.primary }]}>
                {resolvedTagLabel}
              </Text>
            </View>
            {video.duration > 0 ? (
              <Text style={[styles.compactMeta, { color: colors.textSecondary }]}>
                {formatDuration(video.duration > 10000 ? video.duration / 1000 : video.duration)}
              </Text>
            ) : null}
            {video.size > 0 ? (
              <Text style={[styles.compactMeta, { color: colors.textTertiary }]}>
                {formatFileSize(video.size)}
              </Text>
            ) : null}
            {playbackLabel ? (
              <View style={[styles.statusBadge, { borderColor: colors.border }]}>
                <Text style={[styles.statusBadgeText, { color: colors.textSecondary }]}>
                  {playbackLabel}
                </Text>
              </View>
            ) : null}
          </View>
          {video.folder ? (
            <View style={styles.compactFolderRow}>
              <Feather name="folder" size={10} color={colors.textTertiary} />
              <Text style={[styles.compactFolderText, { color: colors.textTertiary }]} numberOfLines={1}>
                {video.folder}
              </Text>
            </View>
          ) : null}
        </View>
        {trailingNode}
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={handlePress}
      onLongPress={handleLongPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: selected ? `${colors.primary}12` : glassSurface,
          borderColor: selected ? colors.primary : colors.border,
          opacity: pressed ? 0.9 : 1,
        },
      ]}
    >
      <View style={styles.cardContent}>
        <View
          style={[
            styles.thumbnail,
            { backgroundColor: `${colors.primary}18` },
          ]}
        >
          {hasImage ? (
            <FastImage
              source={{ uri: resolvedThumbnailUri ?? undefined }}
              style={styles.thumbImage}
              resizeMode={FastImage.resizeMode.cover}
            />
          ) : isAudio ? (
            <View style={[styles.audioArtwork, { backgroundColor: `${colors.primary}22` }]}>
              <Text style={[styles.audioArtworkInitial, { color: colors.primary }]}>
                {artworkInitial}
              </Text>
              <Feather name="music" size={20} color={colors.primary} />
            </View>
          ) : (
            <Feather name={mediaIconName} size={24} color={colors.primary} />
          )}
          {progress > 0 ? (
            <View style={styles.progressBar}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${progress * 100}%` as const,
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            </View>
          ) : null}
        </View>

        <View style={styles.infoRow}>
          <View style={styles.textBlock}>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
              {video.title}
            </Text>
            <View style={styles.metaRow}>
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {isAudio ? 'Audio' : 'Video'}
              </Text>
              <View style={[styles.typeBadge, { backgroundColor: isNew ? `${colors.accent}24` : `${colors.primary}24` }]}>
                <Text style={[styles.typeBadgeText, { color: isNew ? colors.accent : colors.primary }]}>
                  {resolvedTagLabel}
                </Text>
              </View>
              {playbackLabel ? (
                <View style={[styles.statusBadge, { borderColor: colors.border }]}>
                  <Text style={[styles.statusBadgeText, { color: colors.textSecondary }]}>
                    {playbackLabel}
                  </Text>
                </View>
              ) : null}
              {video.playCount > 0 ? (
                <>
                  <Text style={[styles.dot, { color: colors.textTertiary }]}>|</Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>
                    {video.playCount}x
                  </Text>
                </>
              ) : null}
            </View>
          </View>
          {trailingNode}
        </View>
      </View>

      <Pressable
        onPress={(event) => {
          event.stopPropagation();
          setDetailsExpanded((value) => !value);
        }}
        style={[styles.detailsPanel, { borderTopColor: colors.border }]}
      >
        <View style={styles.detailsList}>
          {visibleDetailItems.map((item) => (
            <View key={`${item.icon}:${item.label}`} style={styles.detailItem}>
              <Feather name={item.icon as any} size={13} color={colors.textTertiary} />
              <Text style={[styles.detailText, { color: colors.textSecondary }]} numberOfLines={1}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>
        <Feather
          name={detailsExpanded ? "chevron-up" : "chevron-down"}
          size={18}
          color={colors.textSecondary}
        />
      </Pressable>
    </Pressable>
  );
}

export const VideoCard = memo(VideoCardComponent);

const styles = StyleSheet.create({
  gridCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden", marginBottom: 10 },
  gridThumbnail: { width: "100%", aspectRatio: 16 / 9, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  gridDurationBadge: { position: "absolute", right: 6, bottom: 8, backgroundColor: "rgba(0,0,0,0.78)", borderRadius: 5, paddingHorizontal: 6, paddingVertical: 3 },
  gridDurationText: { color: "#fff", fontSize: 11, fontFamily: "Inter_600SemiBold", fontVariant: ["tabular-nums"] },
  gridInfo: { flexDirection: "row", alignItems: "center", padding: 10, gap: 4, minHeight: 66 },
  gridText: { flex: 1, minWidth: 0, gap: 4 },
  gridTitle: { fontSize: 13, lineHeight: 18, fontFamily: "Inter_600SemiBold" },
  card: {
    borderRadius: 20,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
  },
  cardContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  thumbnail: {
    width: 104,
    height: 64,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    overflow: "hidden",
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
  audioArtwork: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  audioArtworkInitial: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
  },
  progressBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  progressFill: {
    height: "100%",
    borderRadius: 2,
  },
  infoRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  textBlock: {
    flex: 1,
  },
  title: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    lineHeight: 16,
    marginBottom: 4,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  meta: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
  },
  typeBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  typeBadgeText: {
    fontSize: 8,
    fontFamily: "Inter_700Bold",
  },
  statusBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  statusBadgeText: {
    fontSize: 8,
    fontFamily: "Inter_700Bold",
    letterSpacing: 0.3,
  },
  dot: {
    fontSize: 11,
  },
  detailsPanel: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  detailsList: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  detailItem: {
    minWidth: 0,
    maxWidth: "48%",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  detailText: {
    minWidth: 0,
    flexShrink: 1,
    fontSize: 9,
    fontFamily: "Inter_400Regular",
  },
  favoriteBtn: {
    padding: 4,
  },
  selectionBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  compactCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 6,
    gap: 10,
    borderWidth: 1,
  },
  compactThumb: {
    width: 80,
    height: 50,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    flexShrink: 0,
  },
  compactProgressBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  compactProgressFill: {
    height: "100%",
  },
  compactInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  compactMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  compactTitle: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    marginBottom: 3,
    lineHeight: 15,
  },
  compactMeta: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
  },
  compactFolderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    marginTop: 2,
  },
  compactFolderText: {
    fontSize: 9,
    fontFamily: "Inter_400Regular",
    flexShrink: 1,
  },
});
