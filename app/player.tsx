import Feather from 'react-native-vector-icons/Feather';
import Ionicons from 'react-native-vector-icons/Ionicons';
import ReactNativeHapticFeedback from "react-native-haptic-feedback";
import FastImage from "react-native-fast-image";
import RNFS from "react-native-fs";
import DocumentPicker from "react-native-document-picker";
import { CameraRoll } from "@react-native-camera-roll/camera-roll";
import { createThumbnail } from "react-native-create-thumbnail";
import { SelectedTrackType, ViewType } from "react-native-video";
import VideoSurface, { isVlcVideoAvailable, type SubtitleTrack, type VideoChapter, type VideoSurfaceRef } from "@/components/player/VideoSurface";
import LinearGradient from "react-native-linear-gradient";
import ReAnimated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { useNavigation, useRoute } from "@react-navigation/native";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  Animated,
  BackHandler,
  FlatList,
  useWindowDimensions,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from "react-native";

import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { PlayerControlSheet } from "@/components/player/PlayerControlSheet";
import { PlayerGestureLayer } from "@/components/player/PlayerGestureLayer";
import { usePlayerGestures } from "@/hooks/usePlayerGestures";
import { usePlaybackSessionGuard } from "@/features/playback/hooks/usePlaybackSessionGuard";
import { usePlaybackControls } from "@/features/playback/hooks/usePlaybackControls";
import { usePlaybackTaps, type PlaybackTapZone } from "@/features/playback/hooks/usePlaybackTaps";
import { useVideoPictureInPicture } from "@/features/playback/hooks/useVideoPictureInPicture";
import { boundVideoZoom, getVideoFrame, RESET_VIDEO_ZOOM, type VideoFitMode, type VideoZoomTransform } from "@/features/playback/videoZoom";
import { getGestureSeekInterval } from "@/features/playback/gesturePreferences";
import { usePlaybackRecovery } from "@/features/playback/hooks/usePlaybackRecovery";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import TrackPlayer, { Capability, Event, State } from "react-native-track-player";
import SystemNavigationBar from "react-native-system-navigation-bar";
import Orientation from 'react-native-orientation-locker';
import {
  isAudioPlayInFlight,
  isTrackPlayerAvailable,
  isTrackPlayerReady,
  resetSetupFlag,
  useSafeTrackPlayerEvents,
} from "@/services/trackPlayerService";

import { VideoPlayerControls } from "@/components/VideoPlayerControls";
import { PlayerGestureHud } from "@/components/player/PlayerGestureHud";
import { VideoToAudioModal } from "@/components/VideoToAudioModal";
import { PlayerManager } from "@/services/PlayerManager";
import { usePlayer } from "@/context/PlayerContext";
import {
  consumeFreshVideoSession,
  releasePlayerSession,
  setPlayerSession,
} from "@/services/playerSession";
import { useTrackPlayer } from "@/context/TrackPlayerContext";
import { type VideoItem } from "@/types/player";
import { formatDuration } from "@/utils/formatters";
import { recordPlaybackDiagnostic } from "@/services/playbackDiagnostics";
import { getThumbnailUri } from "@/utils/thumbnailSource";
import { log } from "@/utils/logger";
import { parseHttpsStreamUrl } from "@/services/networkStream";
import {
  getPlayerBrightness,
  resetBrightnessGestureThrottle,
  restorePlayerBrightness,
  setPlayerBrightness,
  setPlayerBrightnessForGesture,
} from "@/services/deviceBrightness";
import {
  resetVolumeGestureThrottle,
  setDeviceVolumeForGesture,
} from "@/services/deviceVolume";
import {
  MIN_RESUME_POSITION_SECONDS,
} from "@/services/playbackProgressService";
import { getPrivateFolderNames } from "@/services/folderService";
import { moveUpcomingVideo, nextQueuedVideo, orderVideoQueue } from "@/features/playback/videoQueue";
import { getMedia3SubtitleSelector, getPlaybackCapabilities, parsePlaybackSpeed } from "@/features/playback/playbackSettings";
import { getVideosByFolder, saveVideoDimensions } from "@/services/videoService";
import { canFindSubtitleSidecar, findSubtitleSidecar } from "@/services/subtitleSidecar";
import { cancelVideoToAudioConversion, convertVideoToAudio, type AudioConversionFormat } from "@/services/videoAudioConversion";

const L = log('VideoPlayer');
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const VOLUME_BOOST_LEVELS = [1, 1.25, 1.5, 2];
const CONTROL_TIMEOUT = 3000;
const STREAM_STARTUP_TIMEOUT = 20000;
const RESUME_COUNTDOWN_SEC = 3;
const HUD_TIMEOUT = 1000;
const SCREENSHOT_PREVIEW_TIMEOUT = 3000;
const DOUBLE_TAP_EDGE_RATIO = 0.32;
const GESTURE_ACTIVATION_DISTANCE = 12;
const VERTICAL_GESTURE_SENSITIVITY_PX = 260;
const QUEUE_ITEM_LAYOUT_HEIGHT = 76;
const UP_NEXT_SEPARATOR_HEIGHT = 8;
const UP_NEXT_PAGE_SIZE = 10;
const UP_NEXT_LANDSCAPE_PAGE_SIZE = 4;
const APP_ICON_SOURCE = require("../assets/images/icon.png");
const VIDEO_BUFFER_CONFIG = {
  minBufferMs: 15000,
  maxBufferMs: 50000,
  bufferForPlaybackMs: 2500,
  bufferForPlaybackAfterRebufferMs: 5000,
};
const VIDEO_RELOAD_LOOP_WINDOW_MS = 2500;
const VIDEO_RELOAD_LOOP_THRESHOLD = 3;

type GestureMode = "volume" | "brightness" | "seek" | "zoom";
type VideoNaturalSize = { width: number; height: number };
type DecoderMode = "hwPlus" | "hw" | "sw";
type PlaybackSheet = "decoder" | "audio" | "subtitles" | "chapters" | "speed" | "sleep";
type PlayerAudioTrack = {
  index: number;
  title?: string;
  language?: string;
  bitrate?: number;
  selected?: boolean;
};

// Local player shim backed by react-native-video's ref.
type VideoThumbnail = { uri: string };

type VideoPlayerShim = {
  _setCurrentTime: (time: number) => void;
  _setDuration: (duration: number) => void;
  play: () => void;
  pause: () => void;
  release: () => void;
  replaceAsync: (uri: string) => Promise<void>;
  generateThumbnailsAsync: (times: number[], opts?: { maxWidth?: number }) => Promise<VideoThumbnail[]>;
  currentTime: number;
  duration: number;
  playing: boolean;
  loop: boolean;
  playbackRate: number;
  volume: number;
  muted: boolean;
  audioMixingMode: string;
  staysActiveInBackground: boolean;
  showNowPlayingNotification: boolean;
  keepScreenOnWhilePlaying: boolean;
};

function createVideoPlayerShim(videoRef: React.RefObject<VideoSurfaceRef | null>): VideoPlayerShim {
  let _playing = false;
  let _currentTime = 0;
  let _duration = 0;
  let _loop = false;
  let _playbackRate = 1;
  let _volume = 1;
  let _muted = false;


  return {
    get playing() { return _playing; },
    get currentTime() { return _currentTime; },
    set currentTime(v: number) {
      if (!Number.isFinite(v)) return;
      _currentTime = Math.max(0, v);
      videoRef.current?.seek(_currentTime);
    },
    get duration() { return _duration; },
    get loop() { return _loop; },
    set loop(v: boolean) { _loop = v; },
    get playbackRate() { return _playbackRate; },
    set playbackRate(v: number) { _playbackRate = v; },
    get volume() { return _volume; },
    set volume(v: number) { _volume = v; },
    get muted() { return _muted; },
    set muted(v: boolean) { _muted = v; },
    audioMixingMode: "doNotMix",
    staysActiveInBackground: false,
    showNowPlayingNotification: false,
    keepScreenOnWhilePlaying: true,
    play() { _playing = true; },
    pause() { _playing = false; },
    release() { _playing = false; },
    async replaceAsync(uri: string) {
      // react-native-video re-renders when `source` prop changes — just update state
      _currentTime = 0;
      _playing = false;
    },
    async generateThumbnailsAsync(_times: number[]): Promise<VideoThumbnail[]> {
      // Thumbnail generation is handled separately by react-native-create-thumbnail.
      return [];
    },
    // Internal setters used by the polling interval
    _setPlaying(v: boolean) { _playing = v; },
    _setCurrentTime(v: number) { _currentTime = v; },
    _setDuration(v: number) { _duration = v; },
  } as unknown as VideoPlayerShim;
}
function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clamp01(value: number) {
  return clamp(value, 0, 1);
}

function applyGestureCurve(value: number, exponent = 1.08) {
  const safeValue = clamp(value, -1, 1);
  return Math.sign(safeValue) * Math.pow(Math.abs(safeValue), exponent);
}

// Returns a delta value (positive = up = increase) for relative gesture control
function resolveVerticalGestureDelta(options: {
  dy: number;
  viewportHeight: number;
}) {
  return clamp(-options.dy / VERTICAL_GESTURE_SENSITIVITY_PX, -1, 1);
}

function resolveEdgeVerticalControlMode(options: {
  x: number;
  viewportWidth: number;
  isAudioMode: boolean;
  swipeBrightness: boolean;
  swipeVolume: boolean;
}): "brightness" | "volume" | null {
  const safeWidth = Math.max(options.viewportWidth || 1, 1);
  const zoneWidth = safeWidth * DOUBLE_TAP_EDGE_RATIO;

  if (
    !options.isAudioMode &&
    options.swipeBrightness &&
    options.x <= zoneWidth
  ) {
    return "brightness";
  }

  if (
    options.swipeVolume &&
    options.x >= safeWidth - zoneWidth
  ) {
    return "volume";
  }

  return null;
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "Unknown";

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = size;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

const FIT_MODES = ["contain", "cover", "original", "fill"] as const;
const FIT_LABELS: Record<VideoFitMode, string> = {
  contain: "Fit",
  cover: "Fill screen",
  original: "Original size",
  fill: "Stretch",
};

function fitFromSetting(mode: typeof settingsFitModes[number]): VideoFitMode {
  if (mode === "expand") return "cover";
  if (mode === "stretch") return "fill";
  return mode === "original" ? "original" : "contain";
}

const settingsFitModes = ["fit", "expand", "original", "stretch"] as const;

function settingFromFit(mode: VideoFitMode) {
  return settingsFitModes[FIT_MODES.indexOf(mode)];
}

function parseAspectRatio(ratio: string | null) {
  if (!ratio) return null;
  const [widthText, heightText] = ratio.split(":");
  const width = Number(widthText);
  const height = Number(heightText);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return width / height;
}

function getAudioTrackLabel(track?: PlayerAudioTrack | null) {
  if (!track) return "Audio";
  return track.title || track.language?.toUpperCase() || `Track ${track.index + 1}`;
}

function getDecoderModeLabel(mode: DecoderMode) {
  if (mode === "hwPlus") return "HW+";
  if (mode === "hw") return "HW";
  return "SW";
}

function applyPlayerAudioState(
  player: VideoPlayerShim,
  options: {
    volume: number;
    volumeBoost?: number;
    isMuted: boolean;
    backgroundPlay: boolean;
  }
) {
  const safeVolume = clamp01(options.volume);
  const boost = Math.max(options.volumeBoost ?? 1, 1);
  player.audioMixingMode = "doNotMix";
  // Always keep audio alive in background when the setting is enabled.
  // When TrackPlayer is available it handles the notification; when not, show system one.
  player.staysActiveInBackground = options.backgroundPlay;
  player.showNowPlayingNotification = options.backgroundPlay && !isTrackPlayerAvailable;
  player.volume = safeVolume * boost;
  player.muted = options.isMuted || safeVolume <= 0.001;
}

function getPlaybackUri(video?: {
  uri: string;
  sourceUri?: string;
  isClip?: boolean;
} | null) {
  if (!video) return null;
  if (video.isClip || video.uri.startsWith("mxclip://")) {
    return video.sourceUri || null;
  }
  return video.uri || video.sourceUri || null;
}

function buildHandoffQueue(
  videoQueue: VideoItem[],
  fallback: VideoItem,
  fallbackUri: string | null,
  currentIndex: number,
): { queue: (VideoItem & { uri: string; mediaType: "video" })[]; index: number } {
  const queue = videoQueue.map((item) => ({
    ...item,
    uri: getPlaybackUri(item) ?? item.uri,
    mediaType: "video" as const,
  }));
  const matchingIndex = queue.findIndex((item) => item.id === fallback.id);
  if (matchingIndex >= 0) {
    if (fallbackUri) queue[matchingIndex] = { ...queue[matchingIndex], uri: fallbackUri };
    return { queue, index: matchingIndex };
  }
  // The current video may not yet be in a refreshed queue.
  const index = Number.isInteger(currentIndex)
    ? Math.max(0, Math.min(currentIndex, queue.length))
    : 0;
  queue.splice(index, 0, { ...fallback, uri: fallbackUri ?? fallback.uri, mediaType: "video" as const });
  return { queue, index };
}

function safeDecodeFilePath(uri: string) {
  const path = uri.replace(/^file:\/\//, "");
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function getLocalFilePath(uri: string) {
  if (uri.startsWith("file://")) return safeDecodeFilePath(uri);
  if (uri.startsWith("/")) return safeDecodeFilePath(uri);
  return null;
}

function encodeLocalFileUri(path: string) {
  const normalizedPath = path.replace(/\\/g, "/");
  const encodedPath = normalizedPath
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `file://${encodedPath}`;
}

function normalizePlaybackUri(uri: string) {
  const localPath = getLocalFilePath(uri);
  if (!localPath) return uri;
  return encodeLocalFileUri(localPath);
}

function getClipStartOffset(video?: {
  isClip?: boolean;
  clipStart?: number;
} | null) {
  return video?.isClip ? Math.max(video.clipStart ?? 0, 0) : 0;
}

function getClipEndPosition(video?: {
  isClip?: boolean;
  clipStart?: number;
  clipEnd?: number;
} | null) {
  if (!video?.isClip) return null;
  const clipStart = getClipStartOffset(video);
  if (!Number.isFinite(video.clipEnd)) return null;
  return Math.max(video.clipEnd ?? clipStart, clipStart);
}

function getPlayableDuration(
  video: {
    duration: number;
    isClip?: boolean;
    clipStart?: number;
    clipEnd?: number;
  } | null | undefined,
  sourceDuration: number
) {
  if (!video?.isClip) return Math.max(sourceDuration, 0);
  const clipStart = getClipStartOffset(video);
  const clipEnd = getClipEndPosition(video);
  if (clipEnd === null) return Math.max(video.duration || sourceDuration, 0);
  return Math.max((sourceDuration > 0 ? Math.min(clipEnd, sourceDuration) : clipEnd) - clipStart, 0);
}

function getRelativePlaybackPosition(
  video: {
    duration: number;
    isClip?: boolean;
    clipStart?: number;
    clipEnd?: number;
  } | null | undefined,
  absolutePosition: number,
  sourceDuration: number
) {
  const clipStart = getClipStartOffset(video);
  const playableDuration = getPlayableDuration(video, sourceDuration);
  return clamp(absolutePosition - clipStart, 0, playableDuration);
}

function getAbsolutePlaybackPosition(
  video: {
    duration: number;
    isClip?: boolean;
    clipStart?: number;
    clipEnd?: number;
  } | null | undefined,
  relativePosition: number,
  sourceDuration: number
) {
  return (
    getClipStartOffset(video) +
    clamp(relativePosition, 0, getPlayableDuration(video, sourceDuration))
  );
}

export default function PlayerScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { id, folder: routeFolder, streamUrl: routeStreamUrl } = route.params ?? {};
  const routeVideoId = Array.isArray(id) ? id[0] : id;
  const streamVideo = useMemo<VideoItem | null>(() => {
    if (typeof routeStreamUrl !== "string" || typeof routeVideoId !== "string") return null;
    const uri = parseHttpsStreamUrl(routeStreamUrl);
    return uri ? {
      id: routeVideoId, uri, title: "Network Stream", mediaType: "video",
      duration: 0, size: 0, dateAdded: Date.now(), isFavorite: false, playCount: 0,
    } : null;
  }, [routeStreamUrl, routeVideoId]);
  const {
    videos,
    settings,
    updateLastPosition,
    updateMediaDuration,
    incrementPlayCount,
    saveTrimmedClip,
    setCurrentVideo,
    currentVideo,
    fetchVideoById,
    getPlaybackProgress,
    clearPlaybackProgress,
    updateSettings,
    removeVideo,
    addVideo,
  } = usePlayer();
  const backgroundPlay = settings.backgroundPlay && !streamVideo;
  const rememberPosition = settings.rememberPosition && !streamVideo;
  const { playAudio, stopPlayer: stopAudioSession } = useTrackPlayer();
  const insets = useSafeAreaInsets();

  const [activeVideoId, setActiveVideoId] = useState(routeVideoId);
  const [isPlaying, setIsPlaying] = useState(Boolean(streamVideo) || settings.autoPlay);
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [position, setPosition] = useState(0);
  const [abRepeat, setAbRepeat] = useState<{ session: string; a: number; b: number | null } | null>(null);
  const abRepeatRef = useRef<typeof abRepeat>(null);
  const abJumpRef = useRef({ lastJump: 0, attempts: 0 });
  const updateAbRepeat = useCallback((next: typeof abRepeat) => {
    abRepeatRef.current = next;
    abJumpRef.current = { lastJump: 0, attempts: 0 };
    setAbRepeat(next);
  }, []);
  const [duration, setDuration] = useState(0);
  const [sourceDuration, setSourceDuration] = useState(0);
  const [seekPreviewPosition, setSeekPreviewPosition] = useState<number | null>(null);
  const [speed, setSpeed] = useState(settings.speed);
  const [volume, setVolume] = useState(clamp01(settings.defaultVolume));
  const [brightnessLevel, setBrightnessLevel] = useState(0.5);
  const [isMuted, setIsMuted] = useState(clamp01(settings.defaultVolume) <= 0.001);
  const [loopMode, setLoopMode] = useState<"none" | "one" | "all">(settings.loopMode);
  const [contentFitMode, setContentFitMode] = useState<VideoFitMode>(
    fitFromSetting(settings.videoSizeMode)
  );
  const [zoomScale, setZoomScale] = useState(1);
  const zoomTransform = useSharedValue(RESET_VIDEO_ZOOM);
  const zoomTransformRef = useRef(RESET_VIDEO_ZOOM);
  const zoomStyle = useAnimatedStyle((): ViewStyle => {
    const { x, y, scale } = zoomTransform.value;
    return { transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });
  const updateZoomTransform = useCallback((next: VideoZoomTransform) => {
    const previous = zoomTransformRef.current;
    if (next.scale === previous.scale && next.x === previous.x && next.y === previous.y) return;
    zoomTransformRef.current = next;
    zoomTransform.value = next;
  }, [zoomTransform]);
  const resetZoom = useCallback(() => {
    updateZoomTransform(RESET_VIDEO_ZOOM);
    setZoomScale(1);
  }, [updateZoomTransform]);
  const [utilityRailExpanded, setUtilityRailExpanded] = useState(false);
  const [quickActionsExpanded, setQuickActionsExpanded] = useState(false);
  const [propertiesPanelVisible, setPropertiesPanelVisible] = useState(false);
  const [trimPanelVisible, setTrimPanelVisible] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [trimTitle, setTrimTitle] = useState("");
  const [isSavingTrim, setIsSavingTrim] = useState(false);
  const [audioConversionVisible, setAudioConversionVisible] = useState(false);
  const [audioConversionFormat, setAudioConversionFormat] = useState<AudioConversionFormat>("mp3");
  const [audioConversionProgress, setAudioConversionProgress] = useState(0);
  const [audioConversionElapsed, setAudioConversionElapsed] = useState(0);
  const [isConvertingAudio, setIsConvertingAudio] = useState(false);
  const [upNextVisibleCount, setUpNextVisibleCount] = useState(UP_NEXT_PAGE_SIZE + 1);
  const [upNextLandscapePage, setUpNextLandscapePage] = useState(0);
  const [isLocked, setIsLocked] = useState(false);
  const [nightMode, setNightMode] = useState(false);
  const [orientationMode, setOrientationMode] = useState<"default" | "portrait" | "landscape">("default");
  const [gestureHud, setGestureHud] = useState<{
    mode: GestureMode;
    label: string;
    progress: number;
    direction?: "forward" | "rewind";
  } | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const effectiveViewportWidth = viewport.width > 0 ? viewport.width : screenWidth;
  const effectiveViewportHeight = viewport.height > 0 ? viewport.height : screenHeight;
  const [transitionMeta, setTransitionMeta] = useState<{
    title: string;
    direction: "next" | "prev";
  } | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<VideoThumbnail | null>(null);
  const [sleepTimerRemaining, setSleepTimerRemaining] = useState<number | null>(null);
  const [showUpNextPopup, setShowUpNextPopup] = useState(false);
  const [showDiscoveryHints, setShowDiscoveryHints] = useState(false);
  const [autoPlayCountdown, setAutoPlayCountdown] = useState<number | null>(null);
  const [holdSpeedSession, setHoldSpeedSession] = useState<string | null>(null);
  const [activeGestureMode, setActiveGestureMode] = useState<GestureMode | null>(null);
  const gestureBarHideRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [forcedAspectRatio, setForcedAspectRatio] = useState<string | null>(null);
  const [videoNaturalSize, setVideoNaturalSize] = useState<VideoNaturalSize | null>(null);
  const [subtitleMetadata, setSubtitleMetadata] = useState<{ session: string; tracks: SubtitleTrack[] }>();
  const [chapterMetadata, setChapterMetadata] = useState<{ session: string; chapters: VideoChapter[] } | null>(null);
  const [subtitleSelection, setSubtitleSelection] = useState<{ session: string; track?: number }>();
  const [externalSubtitle, setExternalSubtitle] = useState<{ uri: string; file: string; name: string }>();
  const subtitleRequestRef = useRef(0);
  const [subtitleDelay, setSubtitleDelay] = useState<{ key: string; milliseconds: number } | null>(null);
  const [subtitleDelayRejected, setSubtitleDelayRejected] = useState(false);
  const [audioDelay, setAudioDelay] = useState<{ key: string; milliseconds: number } | null>(null);
  const [audioDelayRejected, setAudioDelayRejected] = useState(false);
  const [trackSheet, setTrackSheet] = useState<{ kind: PlaybackSheet; session: string } | null>(null);
  const [speedInput, setSpeedInput] = useState("");
  const customSpeed = parsePlaybackSpeed(speedInput);
  const [decoderMode, setDecoderMode] = useState<DecoderMode>("hwPlus");
  const [volumeBoost, setVolumeBoost] = useState(1);
  const [audioTracks, setAudioTracks] = useState<PlayerAudioTrack[]>([]);
  const [selectedAudioTrackIndex, setSelectedAudioTrackIndex] = useState<number | null>(null);
  const [validatedPlaybackUri, setValidatedPlaybackUri] = useState<string | null>(null);
  const [playbackStartupError, setPlaybackStartupError] = useState<string | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [pipReadySession, setPipReadySession] = useState<string | null>(null);
  const [storedVideo, setStoredVideo] = useState<VideoItem | null>(null);
  const [resumeCheckPending, setResumeCheckPending] = useState(false);
  const [resumePrompt, setResumePrompt] = useState<{
    position: number;
    duration: number;
  } | null>(null);

  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenshotTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumePersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumePromptTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureFrame = useRef<number | null>(null);
  const lastAudibleVolume = useRef(clamp01(settings.defaultVolume) > 0.001 ? clamp01(settings.defaultVolume) : 1);
  const pendingGestureUpdate = useRef<| { mode: "seek"; value: number; duration: number; direction: "forward" | "rewind" } | null>(null);
  const seekPreviewPositionRef = useRef<number | null>(null);
  const hasRestoredPosition = useRef(false);
  const isMounted = useRef(true);
  const backgroundPlayRef = useRef(backgroundPlay);
  const backgroundHandoffRef = useRef<{ videoId: string; active: boolean } | null>(null);
  const lastSavedPosition = useRef(0);
  const completionHandledVideoId = useRef<string | null>(null);
  const playbackErrorHandledVideoId = useRef<string | null>(null);
  const autoPlayCountdownActiveRef = useRef(false);
  const videoRef = useRef<VideoSurfaceRef | null>(null);
  const playerRef = useRef<VideoPlayerShim | null>(null);
  const queueListRef = useRef<FlatList<(typeof videos)[number]> | null>(null);
  const orientationManagedRef = useRef(false);
  const [queueOrder, setQueueOrder] = useState<string[]>([]);
  const [privateFolders, setPrivateFolders] = useState<Set<string> | null>(null);
  const failedQueueIds = useRef(new Set<string>());
  const advancingQueue = useRef(false);
  const requestedQueueItem = useRef<string | null>(null);
  const autoAdvanceEnabled = settings.videoAutoAdvance ?? settings.autoPlay;
  const discoveryHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideDiscoveryHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backgroundHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeBoostRef = useRef(1);
  const currentIndexRef = useRef(-1);
  const videoQueueRef = useRef<VideoItem[]>([]);
  const [folderQueue, setFolderQueue] = useState<{ folder: string; items: VideoItem[] } | null>(null);
  const pendingSeekAbsoluteRef = useRef<number | null>(null);
  const panOffsetRef = useRef({ x: 0, y: 0 });
  const navigateToVideoRef = useRef<((item: VideoItem, direction: "next" | "prev", automatic?: boolean) => void) | null>(null);
  const validatedPlaybackUriRef = useRef<string | null>(null);
  const transitionProgress = useRef(new Animated.Value(1)).current;

  const volumeHudOpacitySV = useSharedValue(0);
  const brightnessHudOpacitySV = useSharedValue(0);
  const seekHudOpacitySV = useSharedValue(0);
  const sideGestureMessageOpacitySV = useSharedValue(0);
  const volumeHudTranslateSV = useSharedValue(90);
  const brightnessHudTranslateSV = useSharedValue(-90);
  const volumeHudHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brightnessHudHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sideGestureMessageHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeHudAnimStyle = useAnimatedStyle(() => ({ opacity: volumeHudOpacitySV.value, transform: [{ translateX: volumeHudTranslateSV.value }] }));
  const brightnessHudAnimStyle = useAnimatedStyle(() => ({ opacity: brightnessHudOpacitySV.value, transform: [{ translateX: brightnessHudTranslateSV.value }] }));
  const seekHudAnimStyle = useAnimatedStyle(() => ({ opacity: seekHudOpacitySV.value }));
  const sideGestureMessageAnimStyle = useAnimatedStyle(() => ({ opacity: sideGestureMessageOpacitySV.value }));
  const [volumeHudPercent, setVolumeHudPercent] = useState(0);
  const [brightnessHudPercent, setBrightnessHudPercent] = useState(0);
  const [sideGestureMessage, setSideGestureMessage] = useState<{ label: string; tone: "volume" | "brightness" } | null>(null);
  const [volumeDirection, setVolumeDirection] = useState<'up' | 'down' | null>(null);
  const [brightnessDirection, setBrightnessDirection] = useState<'up' | 'down' | null>(null);
  const prevVolumePercentRef = useRef(0);
  const prevBrightnessPercentRef = useRef(0);
  const nightModeRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const [timelineScrubbing, setTimelineScrubbing] = useState(false);
  const [screenReaderEnabled, setScreenReaderEnabled] = useState(false);
  useEffect(() => {
    if (Platform.OS === "web") return;
    let current = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", enabled => {
      receivedChange = true;
      setScreenReaderEnabled(enabled);
    });
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => {
      if (current && !receivedChange) setScreenReaderEnabled(enabled);
    }).catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  const brightnessSavedRef = useRef(false);
  const brightnessRestoredRef = useRef(false);
  const brightnessLifecycleRef = useRef({
    appState: AppState.currentState,
    leaving: false,
    disposed: false,
    generation: 0,
  });
  const sessionIdRef = useRef<number>(Date.now());
  const loadLoopTrackerRef = useRef<{
    key: string | null;
    firstAt: number;
    lastAt: number;
    starts: number;
    loads: number;
    warned: boolean;
  }>({
    key: null,
    firstAt: 0,
    lastAt: 0,
    starts: 0,
    loads: 0,
    warned: false,
  });

  const gestureRef = useRef<{ mode: GestureMode | null; startX: number; startPosition: number; startVolume: number; startBrightness: number }>({
    mode: null,
    startX: 0,
    startPosition: 0,
    startVolume: 1,
    startBrightness: 0.5,
  });
  nightModeRef.current = nightMode;
  const videoWrapperProps = Platform.OS === "web" ? {} : { pointerEvents: "none" as const };

  const showHud = useCallback((mode: GestureMode, label: string, progress: number, direction?: "forward" | "rewind") => {
    setGestureHud({ mode, label, progress: clamp01(progress), direction });
    seekHudOpacitySV.value = withTiming(1, { duration: 80 });
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => {
      seekHudOpacitySV.value = withTiming(0, { duration: 280 });
      setGestureHud(null);
    }, HUD_TIMEOUT);
  }, [seekHudOpacitySV]);

  const showVolumeHud = useCallback((progress: number) => {
    const newPct = Math.round(clamp01(progress) * 100);
    setVolumeDirection(newPct > prevVolumePercentRef.current ? 'up' : newPct < prevVolumePercentRef.current ? 'down' : null);
    prevVolumePercentRef.current = newPct;
    setVolumeHudPercent(newPct);
    setSideGestureMessage({ label: `Volume ${newPct}%`, tone: "volume" });
    sideGestureMessageOpacitySV.value = withTiming(1, { duration: 80 });
    if (sideGestureMessageHideTimer.current) clearTimeout(sideGestureMessageHideTimer.current);
    sideGestureMessageHideTimer.current = setTimeout(() => {
      sideGestureMessageOpacitySV.value = withTiming(0, { duration: 240 });
      setSideGestureMessage(null);
    }, HUD_TIMEOUT);
    volumeHudOpacitySV.value = withTiming(1, { duration: 120 });
    volumeHudTranslateSV.value = withTiming(0, { duration: 200 });
    if (volumeHudHideTimer.current) clearTimeout(volumeHudHideTimer.current);
    volumeHudHideTimer.current = setTimeout(() => {
      volumeHudOpacitySV.value = withTiming(0, { duration: 320 });
      volumeHudTranslateSV.value = withTiming(90, { duration: 320 });
      setVolumeDirection(null);
    }, HUD_TIMEOUT);
  }, [sideGestureMessageOpacitySV, volumeHudOpacitySV, volumeHudTranslateSV]);

  const showBrightnessHud = useCallback((progress: number) => {
    const newPct = Math.round(clamp01(progress) * 100);
    setBrightnessDirection(newPct > prevBrightnessPercentRef.current ? 'up' : newPct < prevBrightnessPercentRef.current ? 'down' : null);
    prevBrightnessPercentRef.current = newPct;
    setBrightnessHudPercent(newPct);
    setSideGestureMessage({ label: `Brightness ${newPct}%`, tone: "brightness" });
    sideGestureMessageOpacitySV.value = withTiming(1, { duration: 80 });
    if (sideGestureMessageHideTimer.current) clearTimeout(sideGestureMessageHideTimer.current);
    sideGestureMessageHideTimer.current = setTimeout(() => {
      sideGestureMessageOpacitySV.value = withTiming(0, { duration: 240 });
      setSideGestureMessage(null);
    }, HUD_TIMEOUT);
    brightnessHudOpacitySV.value = withTiming(1, { duration: 120 });
    brightnessHudTranslateSV.value = withTiming(0, { duration: 200 });
    if (brightnessHudHideTimer.current) clearTimeout(brightnessHudHideTimer.current);
    brightnessHudHideTimer.current = setTimeout(() => {
      brightnessHudOpacitySV.value = withTiming(0, { duration: 320 });
      brightnessHudTranslateSV.value = withTiming(-90, { duration: 320 });
      setBrightnessDirection(null);
    }, HUD_TIMEOUT);
  }, [brightnessHudOpacitySV, brightnessHudTranslateSV, sideGestureMessageOpacitySV]);

  const showVolumeHudRef = useRef(showVolumeHud);
  showVolumeHudRef.current = showVolumeHud;

  useEffect(() => {
    L.player('mounted', { routeVideoId });
    return () => {
      isMounted.current = false;
      L.player('unmounted', { routeVideoId });
      try {
        playerRef.current?.pause();
      } catch {}
    };
  }, []);

  useEffect(() => {
    if (routeVideoId) {
      setActiveVideoId(routeVideoId);
    }
  }, [routeVideoId]);

  useEffect(() => {
    let cancelled = false;

    async function loadStoredVideo() {
      if (!activeVideoId || streamVideo) {
        setStoredVideo(null);
        return;
      }

      if (
        videos.some((item) => item.id === activeVideoId) ||
        currentVideo?.id === activeVideoId
      ) {
        setStoredVideo(null);
        return;
      }

      const found = await fetchVideoById(activeVideoId);
      if (!cancelled) {
        setStoredVideo(found);
      }
    }

    void loadStoredVideo();

    return () => {
      cancelled = true;
    };
  }, [activeVideoId, currentVideo, fetchVideoById, streamVideo, videos]);

  const video = useMemo(() => {
    if (streamVideo) return streamVideo;
    const listedVideo = videos.find((item) => item.id === activeVideoId);
    if (listedVideo) return listedVideo;
    if (currentVideo?.id === activeVideoId) return currentVideo;
    if (storedVideo?.id === activeVideoId) return storedVideo;
    return null;
  }, [activeVideoId, currentVideo, storedVideo, streamVideo, videos]);
  const hydratedVideos = useMemo(() => {
    if (!video || videos.some((item) => item.id === video.id)) return videos;
    return [video, ...videos];
  }, [video, videos]);
  useEffect(() => {
    let current = true;
    setFolderQueue(null);
    setQueueOrder([]);
    if (routeFolder) {
      void getVideosByFolder(routeFolder).then(items => {
        if (current) setFolderQueue({ folder: routeFolder, items });
      }).catch(() => undefined);
    }
    return () => { current = false; };
  }, [routeFolder]);

  useEffect(() => {
    let generation = 0;
    const refreshPrivacy = () => {
      const request = ++generation;
      setPrivateFolders(null);
      void getPrivateFolderNames().then(folders => {
        if (request === generation) setPrivateFolders(folders);
      }).catch(() => undefined);
    };
    refreshPrivacy();
    const unsubscribe = navigation.addListener("focus", refreshPrivacy);
    return () => {
      generation += 1;
      unsubscribe();
    };
  }, [navigation]);

  const videoQueue = useMemo(() => {
    if (streamVideo) return [streamVideo];
    if (!privateFolders || privateFolders.has(video?.folder ?? "")) return [];
    const items = routeFolder ? (folderQueue?.folder === routeFolder ? folderQueue.items : []) : hydratedVideos;
    return orderVideoQueue(items, privateFolders, queueOrder);
  }, [folderQueue, hydratedVideos, privateFolders, queueOrder, routeFolder, streamVideo, video?.folder]);
  const audioQueue = useMemo(() => hydratedVideos.filter((item) => item.mediaType === "audio"), [hydratedVideos]);
  const mediaType = video?.mediaType ?? "video";
  const isAudioMode = mediaType === "audio";
  const effectiveOrientationMode = isAudioMode ? "portrait" : orientationMode;
  const playbackUri = getPlaybackUri(video);
  const clipStartOffset = getClipStartOffset(video);
  const clipEndPosition = getClipEndPosition(video);
  const videoId = video?.id;
  const currentIndex = videoId ? videoQueue.findIndex((item) => item.id === videoId) : -1;
  const isLandscapeLayout = viewport.width > viewport.height;
  const previousVideo = currentIndex > 0 ? videoQueue[currentIndex - 1] : null;
  const nextVideo = currentIndex >= 0 && currentIndex < videoQueue.length - 1 ? videoQueue[currentIndex + 1] : null;
  const autoplayTarget = autoPlayCountdown !== null && videoId
    ? nextQueuedVideo(videoQueue, videoId, loopMode === "all", failedQueueIds.current)
    : null;
  const recoveryQueueTarget = playbackStartupError && videoId
    ? nextQueuedVideo(videoQueue, videoId, loopMode === "all", failedQueueIds.current)
    : null;
  const portraitUpNextTotalCount = videoQueue.length;
  const defaultUpNextLandscapePage = currentIndex >= 0 ? Math.floor(currentIndex / UP_NEXT_LANDSCAPE_PAGE_SIZE) : 0;
  const landscapeUpNextPageCount = Math.ceil(videoQueue.length / UP_NEXT_LANDSCAPE_PAGE_SIZE);
  const activeUpNextLandscapePage = landscapeUpNextPageCount > 0 ? Math.min(upNextLandscapePage, landscapeUpNextPageCount - 1) : 0;
  const queueStartIndex = isLandscapeLayout ? activeUpNextLandscapePage * UP_NEXT_LANDSCAPE_PAGE_SIZE : 0;
  const queueVideos = useMemo(
    () => videoQueue.slice(queueStartIndex, queueStartIndex + (isLandscapeLayout ? UP_NEXT_LANDSCAPE_PAGE_SIZE : Math.max(upNextVisibleCount, 1))),
    [isLandscapeLayout, queueStartIndex, upNextVisibleCount, videoQueue]
  );
  const canLoadMoreUpNext = !isLandscapeLayout && queueVideos.length < portraitUpNextTotalCount;
  const canScrollUpNextPrev = isLandscapeLayout && activeUpNextLandscapePage > 0;
  const canScrollUpNextNext = isLandscapeLayout && activeUpNextLandscapePage < landscapeUpNextPageCount - 1;
  const naturalAspectRatio = videoNaturalSize && videoNaturalSize.width > 0 && videoNaturalSize.height > 0 ? videoNaturalSize.width / videoNaturalSize.height : null;
  const activeAspectRatio = forcedAspectRatio ? parseAspectRatio(forcedAspectRatio) : naturalAspectRatio;
  const selectedAudioTrack = selectedAudioTrackIndex === null
    ? audioTracks.find((track) => track.selected) ?? audioTracks[0] ?? null
    : audioTracks.find((track) => track.index === selectedAudioTrackIndex)
      ?? audioTracks.find((track) => track.selected) ?? audioTracks[0] ?? null;
  const safeSelectedAudioTrackIndex = selectedAudioTrack?.index ?? null;
  const audioTrackLabel = audioTracks.length > 1 ? getAudioTrackLabel(selectedAudioTrack) : "Audio";
  const { useLibVlc, effectiveSoftwareDecoding, recover, forceMedia3, resetRecovery } = usePlaybackRecovery(
    videoId, validatedPlaybackUri, !streamVideo && isVlcVideoAvailable && settings.videoEngine === "libvlc", decoderMode === "sw"
  );
  const trackSheetSession = JSON.stringify([videoId, validatedPlaybackUri, useLibVlc, effectiveSoftwareDecoding, streamAttempt]);
  const isCurrentPlaybackSession = usePlaybackSessionGuard(trackSheetSession);
  const holdSpeedActive = holdSpeedSession === trackSheetSession && !isLocked;
  useLayoutEffect(() => {
    pendingSeekAbsoluteRef.current = null;
  }, [playbackUri, videoId]);
  const streamStartupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopStreamStartupTimer = useCallback(() => {
    if (streamStartupTimer.current) clearTimeout(streamStartupTimer.current);
    streamStartupTimer.current = null;
  }, []);
  const failStream = useCallback((message: string) => {
    stopStreamStartupTimer();
    playerRef.current?.pause();
    setIsPlaying(false);
    setIsBuffering(false);
    setPlaybackStartupError(message);
  }, [stopStreamStartupTimer]);
  useLayoutEffect(() => {
    if (!streamVideo || !validatedPlaybackUri) return;
    streamStartupTimer.current = setTimeout(
      () => failStream("The stream took too long to open. Check the connection and try again."),
      STREAM_STARTUP_TIMEOUT
    );
    return stopStreamStartupTimer;
  }, [failStream, stopStreamStartupTimer, streamAttempt, streamVideo, validatedPlaybackUri]);
  const abSupported = !isAudioMode && !video?.isClip && !!validatedPlaybackUri &&
    /^(file|content):/i.test(validatedPlaybackUri) && Number.isFinite(duration) && duration >= 3;
  const currentAb = abSupported && abRepeat?.session === trackSheetSession ? abRepeat : null;
  const abActive = currentAb?.b != null;
  useEffect(() => {
    if (abRepeatRef.current && abRepeatRef.current.session !== trackSheetSession) updateAbRepeat(null);
  }, [trackSheetSession, updateAbRepeat]);
  const activeTrackSheet = !isLocked && validatedPlaybackUri && trackSheet?.session === trackSheetSession
    ? trackSheet.kind
    : null;
  const chapters = useLibVlc && !isAudioMode && !video?.isClip && chapterMetadata?.session === trackSheetSession
    ? chapterMetadata.chapters : [];
  const currentChapter = chapters.reduce<VideoChapter | undefined>((selected, chapter) => chapter.startMs / 1000 <= position && (!selected || chapter.startMs > selected.startMs) ? chapter : selected, undefined);
  // Recovery can force software decoding even when hardware is still the user's preference.
  const softwareFallbackActive = useLibVlc && effectiveSoftwareDecoding && decoderMode !== "sw";
  const actualDecoderLabel = useLibVlc ? (effectiveSoftwareDecoding ? "LibVLC · Software" : "LibVLC · Hardware requested") : "Media3 · Auto";
  const capabilities = getPlaybackCapabilities({
    hasSource: !!validatedPlaybackUri, useLibVlc, android: Platform.OS === "android",
    hasChapters: chapters.length > 0, hasAbRepeat: abSupported,
  });
  const subtitleTracks = subtitleMetadata?.session === trackSheetSession ? subtitleMetadata.tracks : [];
  const subtitleTrack = subtitleSelection?.session === trackSheetSession
    ? subtitleSelection?.track
    : settings.defaultSubtitles ? undefined : -1;
  const media3Subtitles = !useLibVlc && !capabilities.subtitles;
  const subtitleSelector = media3Subtitles && subtitleTrack !== undefined && subtitleTrack >= 0
    ? getMedia3SubtitleSelector(subtitleTracks, subtitleTrack)
    : null;
  const selectedTextTrack = useMemo(() => {
    if (!media3Subtitles) return undefined;
    if (subtitleTrack === -1) return { type: SelectedTrackType.DISABLED };
    if (!subtitleSelector) return { type: SelectedTrackType.SYSTEM };
    return {
      type: subtitleSelector.type === "title" ? SelectedTrackType.TITLE : SelectedTrackType.LANGUAGE,
      value: subtitleSelector.value,
    };
  }, [media3Subtitles, subtitleSelector?.type, subtitleSelector?.value, subtitleTrack]);

  const subtitleDelayKey = JSON.stringify([videoId, validatedPlaybackUri]);
  const subtitleDelayMs = subtitleDelay?.key === subtitleDelayKey ? subtitleDelay.milliseconds : 0;
  const adjustSubtitleDelay = (milliseconds: number) => {
    if (!useLibVlc || !validatedPlaybackUri || isLocked || !isCurrentPlaybackSession()) return;
    setSubtitleDelayRejected(false);
    setSubtitleDelay({ key: subtitleDelayKey, milliseconds: Math.max(-10000, Math.min(10000, milliseconds)) });
  };
  const audioDelayMs = audioDelay?.key === subtitleDelayKey ? audioDelay.milliseconds : 0;
  const adjustAudioDelay = (milliseconds: number) => {
    if (!useLibVlc || !validatedPlaybackUri || isLocked || !isCurrentPlaybackSession()) return;
    const next = Math.max(-10000, Math.min(10000, milliseconds));
    if (next === audioDelayMs) return;
    setAudioDelayRejected(false);
    setAudioDelay({ key: subtitleDelayKey, milliseconds: next });
  };
  const chooseSubtitle = (track?: number) => {
    if (!isCurrentPlaybackSession() || isLocked || capabilities.subtitles) return;
    if (media3Subtitles && track !== undefined && track >= 0 && !getMedia3SubtitleSelector(subtitleTracks, track)) return;
    subtitleRequestRef.current += 1;
    setSubtitleSelection({ session: trackSheetSession, track });
    setTrackSheet(null);
  };
  const importSubtitle = async (findMatchingFile = false) => {
    setTrackSheet(null);
    if (!useLibVlc || !validatedPlaybackUri || isLocked || !isCurrentPlaybackSession()) return;
    const request = ++subtitleRequestRef.current;
    const isCurrentRequest = () => isCurrentPlaybackSession() && request === subtitleRequestRef.current;
    try {
      const subtitle = findMatchingFile
        ? await findSubtitleSidecar(validatedPlaybackUri)
        : await DocumentPicker.pickSingle({ copyTo: "cachesDirectory" }).then(file => {
          if (!file.fileCopyUri) throw new Error("Subtitle could not be copied");
          return { file: file.fileCopyUri, name: file.name || "External subtitle" };
        });
      if (!isCurrentRequest()) return;
      if (!subtitle) {
        Alert.alert("No matching subtitle found", "You can choose a subtitle file manually.");
        return;
      }
      setSubtitleSelection({ session: trackSheetSession });
      setExternalSubtitle({ uri: validatedPlaybackUri, ...subtitle });
    } catch (error) {
      if (isCurrentRequest() && !DocumentPicker.isCancel(error)) {
        Alert.alert("Could not open subtitles", "Select an accessible subtitle file and try again.");
      }
    }
  };
  const decoderViewType = Platform.OS === "android" ? ViewType.TEXTURE : undefined;
  currentIndexRef.current = currentIndex;
  videoQueueRef.current = videoQueue;
  const videoFrame = getVideoFrame(
    { width: effectiveViewportWidth, height: effectiveViewportHeight },
    contentFitMode,
    isAudioMode ? null : activeAspectRatio,
    videoNaturalSize ? videoNaturalSize.height / PixelRatio.get() : undefined,
  );
  useLayoutEffect(resetZoom, [
    resetZoom, videoId, playbackUri, contentFitMode, forcedAspectRatio, videoFrame.width, videoFrame.height,
    effectiveViewportWidth, effectiveViewportHeight,
  ]);

  useEffect(() => {
    if (!video || !isAudioMode) return;
    const startIndex = Math.max(0, audioQueue.findIndex((item) => item.id === video.id));
    void playAudio(audioQueue.length > 0 ? audioQueue : [video], startIndex);
    navigation.replace("audio-player");
  }, [audioQueue, isAudioMode, navigation, playAudio, video]);

  if (!playerRef.current && playbackUri && !isAudioMode) {
    const instance = createVideoPlayerShim(videoRef);
    instance.loop = Boolean(!video?.isClip && (settings.loopMode === "one" || (settings.loopMode === "all" && videoQueue.length <= 1)));
    instance.playbackRate = settings.speed;
    applyPlayerAudioState(instance, { volume, volumeBoost, isMuted, backgroundPlay });
    if (streamVideo || settings.autoPlay) instance.play();
    playerRef.current = instance;
  }

  const player = playerRef.current;
  useLayoutEffect(() => {
    if (!player) return;
    setPlayerSession(player, null);
    return () => releasePlayerSession(player);
  }, [player]);
  const clearReleasedPlayer = useCallback((candidate?: VideoPlayerShim | null) => {
    if (candidate && playerRef.current !== candidate) return;
    if (playerRef.current) releasePlayerSession(playerRef.current);
    playerRef.current = null;
    setIsPlaying(false);
    setDuration(0);
    setSourceDuration(0);
  }, []);

  useEffect(() => {
    if (!player) return;
    try {
      player.loop = Boolean(!video?.isClip && (settings.loopMode === "one" || (settings.loopMode === "all" && videoQueue.length <= 1)));
      player.playbackRate = settings.speed;
      applyPlayerAudioState(player, {
        volume,
        volumeBoost,
        isMuted,
        backgroundPlay,
      });
    } catch {
      clearReleasedPlayer(player);
    }
  }, [
    isMuted,
    player,
    backgroundPlay,
    settings.loopMode,
    settings.speed,
    volume,
    volumeBoost,
    video?.isClip,
    videoQueue.length,
    clearReleasedPlayer,
  ]);

  useEffect(() => {
    setSpeed(settings.speed);
  }, [settings.speed]);

  useEffect(() => {
    setLoopMode(settings.loopMode);
  }, [settings.loopMode]);

  useEffect(() => {
    setContentFitMode(fitFromSetting(settings.videoSizeMode));
  }, [settings.videoSizeMode]);

  useEffect(() => {
    setVideoNaturalSize(null);
    setSubtitleMetadata(undefined);
    setChapterMetadata(null);
    setSubtitleDelay(null);
    setSubtitleDelayRejected(false);
    setAudioDelay(null);
    setAudioDelayRejected(false);
    updateAbRepeat(null);
    setTrackSheet(null);
    setAudioTracks([]);
    setSelectedAudioTrackIndex(null);
    validatedPlaybackUriRef.current = null;
    setValidatedPlaybackUri(null);
    setPlaybackStartupError(null);
    setResumePrompt(null);
    setResumeCheckPending(Boolean(videoId && rememberPosition));
    hasRestoredPosition.current = false;
    lastSavedPosition.current = 0;
  }, [rememberPosition, updateAbRepeat, videoId]);

  useEffect(() => {
    let cancelled = false;

    async function primeResumeState() {
      // Don't re-run if the user has already made a resume/start-over choice.
      if (hasRestoredPosition.current) {
        setResumeCheckPending(false);
        return;
      }

      if (!videoId || !rememberPosition) {
        setResumeCheckPending(false);
        return;
      }

      const progress = await getPlaybackProgress(videoId);
      if (cancelled) return;

      const knownDuration = progress?.durationSeconds || video?.duration || 0;
      const nearEndThreshold = knownDuration > 0 ? Math.max(knownDuration - 5, 0) : Infinity;

      if (
        progress &&
        !progress.completed &&
        progress.positionSeconds >= MIN_RESUME_POSITION_SECONDS &&
        progress.positionSeconds < nearEndThreshold
      ) {
        setResumePrompt({
          position: progress.positionSeconds,
          duration: progress.durationSeconds,
        });
      } else if (
        video &&
        Number.isFinite(video.lastPosition) &&
        (video.lastPosition ?? 0) >= MIN_RESUME_POSITION_SECONDS
      ) {
        const playableDuration = getPlayableDuration(
          video,
          video.duration || 0
        );
        const fallbackPosition = clamp(
          video.lastPosition ?? 0,
          0,
          playableDuration || (video.lastPosition ?? 0)
        );
        const fallbackNearEnd = playableDuration > 0 ? playableDuration - 5 : Infinity;
        if (fallbackPosition < fallbackNearEnd) {
          setResumePrompt({
            position: fallbackPosition,
            duration: playableDuration || video.duration || 0,
          });
        } else {
          setResumePrompt(null);
        }
      } else {
        setResumePrompt(null);
      }

      setResumeCheckPending(false);
    }

    void primeResumeState();

    return () => {
      cancelled = true;
    };
  }, [
    getPlaybackProgress,
    rememberPosition,
    video,
    videoId,
  ]);

  useEffect(() => {
    if (video && !playbackUri) {
      setPlaybackStartupError("This library item does not have a playable media path.");
    }
  }, [playbackUri, video]);

  useEffect(() => {
    let cancelled = false;

    async function validatePlaybackSource() {
      if (!video) {
        validatedPlaybackUriRef.current = null;
        setValidatedPlaybackUri(null);
        setPlaybackStartupError(null);
        return;
      }

      if (!playbackUri) {
        validatedPlaybackUriRef.current = null;
        setValidatedPlaybackUri(null);
        setPlaybackStartupError("This library item does not have a playable media path.");
        return;
      }

      const normalizedUri = normalizePlaybackUri(playbackUri);
      if (validatedPlaybackUriRef.current !== normalizedUri) {
        setValidatedPlaybackUri(null);
      }
      setPlaybackStartupError(null);

      const localPath = getLocalFilePath(playbackUri);
      if (localPath) {
        try {
          const exists = await RNFS.exists(localPath);
          if (cancelled) return;
          if (!exists) {
            validatedPlaybackUriRef.current = null;
            setValidatedPlaybackUri(null);
            setPlaybackStartupError("Media file not found on storage. Rescan the library or remove this unavailable item.");
            return;
          }
        } catch {
          if (cancelled) return;
          validatedPlaybackUriRef.current = null;
          setValidatedPlaybackUri(null);
          setPlaybackStartupError("Cannot access this media file. Check storage permission and rescan the library.");
          return;
        }
      }

      if (!cancelled) {
        validatedPlaybackUriRef.current = normalizedUri;
        setValidatedPlaybackUri((current) => (current === normalizedUri ? current : normalizedUri));
      }
    }

    void validatePlaybackSource();

    return () => {
      cancelled = true;
    };
  }, [playbackUri, videoId]);

  useEffect(() => {
    setTrimStart(0);
    setTrimEnd(Math.max(video?.duration ?? 0, 0));
    setTrimTitle(video ? `${video.title} Clip` : "");
    setTrimPanelVisible(false);
  }, [video?.duration, video?.title, videoId]);

  useEffect(() => {
    backgroundPlayRef.current = backgroundPlay;
  }, [backgroundPlay]);

  useEffect(() => {
    const nextVolume = clamp01(settings.defaultVolume);
    resetVolumeGestureThrottle(nextVolume);
    if (nextVolume > 0.001) {
      lastAudibleVolume.current = nextVolume;
    }
    setVolume(nextVolume);
    setIsMuted(nextVolume <= 0.001);
  }, [settings.defaultVolume]);

  useEffect(() => {
    if (!player) return;
    if (!video || streamVideo || hasRestoredPosition.current || resumeCheckPending) {
      return;
    }

    // consumeFreshVideoSession() returns true when this session was opened after a
    // type-switch (audio→video).  In that case always start from position 0 —
    // never restore the last saved position.
    const isFreshSwitch = consumeFreshVideoSession();

    if (!isFreshSwitch && resumePrompt) {
      try {
        const absolutePosition = getAbsolutePlaybackPosition(
          video,
          resumePrompt.position,
          sourceDuration || player.duration || duration || video.duration || resumePrompt.position
        );
        pendingSeekAbsoluteRef.current = absolutePosition;
        player.currentTime = absolutePosition;
        setPosition(resumePrompt.position);
      } catch {
        clearReleasedPlayer(player);
      }
      hasRestoredPosition.current = true;
      return;
    }

    if (isFreshSwitch) {
      setResumePrompt(null);
    }

    try {
      const absolutePosition = getAbsolutePlaybackPosition(video, 0, sourceDuration || video.duration);
      pendingSeekAbsoluteRef.current = absolutePosition;
      player.currentTime = absolutePosition;
      setPosition(0);
    } catch {
      clearReleasedPlayer(player);
    }

    hasRestoredPosition.current = true;
  }, [player, resumeCheckPending, resumePrompt, sourceDuration, streamVideo, video, clearReleasedPlayer]);

  useEffect(() => {
    if (sleepTimerRemaining === null || sleepTimerRemaining <= 0) return;

    const interval = setInterval(() => {
      setSleepTimerRemaining((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(interval);
          if (playerRef.current) {
            playerRef.current.pause();
            setIsPlaying(false);
          }
          Alert.alert("Sleep Timer", "Playback has been stopped by the sleep timer.");
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [sleepTimerRemaining]);

  // Continuous play countdown
  useEffect(() => {
    autoPlayCountdownActiveRef.current = autoPlayCountdown !== null;
    if (autoPlayCountdown === null) return;
    if (!autoAdvanceEnabled || !autoplayTarget || autoPlayCountdown <= 0) {
      if (autoAdvanceEnabled && autoplayTarget && autoPlayCountdown <= 0 && AppState.currentState === "active") {
        navigateToVideoRef.current?.(autoplayTarget, "next", true);
      }
      setAutoPlayCountdown(null);
      return;
    }
    const timer = setTimeout(() => {
      setAutoPlayCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [autoAdvanceEnabled, autoPlayCountdown, autoplayTarget]);

  useEffect(() => {
    if (!nextVideo || isAudioMode || !isPlaying) {
      setShowUpNextPopup(false);
      return;
    }

    const remaining = duration - position;
    if (remaining > 0 && remaining <= 8) {
      setShowUpNextPopup(true);
    } else {
      setShowUpNextPopup(false);
    }
  }, [duration, isAudioMode, isPlaying, nextVideo, position]);

  useEffect(() => {
    discoveryHintTimerRef.current = setTimeout(() => {
      if (!isMounted.current) return;
      setShowDiscoveryHints(true);
      hideDiscoveryHintTimerRef.current = setTimeout(() => {
        if (isMounted.current) setShowDiscoveryHints(false);
      }, 5000);
    }, 1500);
    return () => {
      if (discoveryHintTimerRef.current) clearTimeout(discoveryHintTimerRef.current);
      if (hideDiscoveryHintTimerRef.current) clearTimeout(hideDiscoveryHintTimerRef.current);
    };
  }, []);

  const handleSetSleepTimer = useCallback((minutes: number | null) => {
    if (minutes === null) {
      setSleepTimerRemaining(null);
      showHud("seek", "Sleep timer off", 0.1);
    } else {
      const seconds = minutes * 60;
      setSleepTimerRemaining(seconds);
      showHud("seek", `Sleep timer set for ${minutes}m`, 0.8);
    }
  }, [showHud]);

  const handleResumeChoice = useCallback(
    async (mode: "resume" | "startOver") => {
      if (!player || !video) return;

      const resolvedDuration = getPlayableDuration(
        video,
        sourceDuration || player.duration || duration || video.duration || 0
      );
      const targetPosition =
        mode === "resume" && resumePrompt
          ? clamp(resumePrompt.position, 0, resolvedDuration || resumePrompt.position)
          : 0;

      if (mode === "startOver" && videoId) {
        await clearPlaybackProgress(videoId);
        if (!isCurrentPlaybackSession()) return;
      }

      try {
        const absolutePosition = getAbsolutePlaybackPosition(
          video,
          targetPosition,
          sourceDuration || player.duration || duration || video.duration || targetPosition
        );
        pendingSeekAbsoluteRef.current = absolutePosition;
        player.currentTime = absolutePosition;
        setPosition(targetPosition);
        setResumePrompt(null);
        hasRestoredPosition.current = true;

        if (settings.autoPlay) {
          player.play();
          setIsPlaying(true);
        } else {
          player.pause();
          setIsPlaying(false);
        }
      } catch {
        clearReleasedPlayer(player);
      }
    },
    [
      clearPlaybackProgress,
      clearReleasedPlayer,
      duration,
      isCurrentPlaybackSession,
      player,
      resumePrompt,
      settings.autoPlay,
      sourceDuration,
      video,
      videoId,
    ]
  );

  useEffect(() => {
    if (!resumePrompt) {
      if (resumePromptTimer.current) {
        clearTimeout(resumePromptTimer.current);
        resumePromptTimer.current = null;
      }
      return;
    }

    resumePromptTimer.current = setTimeout(() => {
      if (!isMounted.current) return;
      setResumePrompt(null);
    }, RESUME_COUNTDOWN_SEC * 1000);

    return () => {
      if (resumePromptTimer.current) {
        clearTimeout(resumePromptTimer.current);
        resumePromptTimer.current = null;
      }
    };
  }, [resumePrompt]);

  const pipAndroidAvailable = Platform.OS === "android" && Number(Platform.Version) >= 26;
  const pipReady = pipAndroidAvailable && !isAudioMode && !streamVideo &&
    pipReadySession === trackSheetSession && Boolean(validatedPlaybackUri) && !playbackStartupError;
  const pip = useVideoPictureInPicture({
    session: trackSheetSession,
    canEnter: pipReady && !isLocked && !backgroundHandoffRef.current?.active,
    playing: isPlaying,
    buffering: isBuffering,
    playbackControlledByReact: useLibVlc,
    prepare: async () => {
      closeControlPanels();
      autoPlayCountdownActiveRef.current = false;
      setAutoPlayCountdown(null);
      await PlayerManager.playVideo();
    },
    enter: async () => {
      const surface = videoRef.current;
      if (!surface?.enterPictureInPicture || !isCurrentPlaybackSession()) throw new Error("Picture-in-picture unavailable");
      await surface.enterPictureInPicture();
    },
    onRestore: playing => {
      if (player) {
        if (playing) player.play();
        else player.pause();
      }
      setIsPlaying(playing);
      setControlsVisible(true);
    },
    onUnavailable: () => showHud("seek", "Picture-in-picture unavailable. Check Android settings.", 0.1),
  });
  const ownsPictureInPictureBackground = pip.ownsBackground;

  useEffect(() => {
    if (!player) return;
    if (!videoId) return;

    const isBackground = () => AppState.currentState === "background" || AppState.currentState === "inactive";

    const subscription = AppState.addEventListener("change", async (nextState) => {
      let nextPosition = position;
      try {
        nextPosition = Number.isFinite(player.currentTime)
          ? getRelativePlaybackPosition(
            video,
            player.currentTime,
            sourceDuration || player.duration || duration || video?.duration || 0
          )
          : position;
      } catch {
        // player might be gone
      }

      if (nextState === "background" || nextState === "inactive") {
        if (abRepeatRef.current) updateAbRepeat(null);
        if (rememberPosition && nextPosition > 0) {
          void updateLastPosition(
            videoId,
            nextPosition,
            getPlayableDuration(video, sourceDuration || player.duration || duration || video?.duration || 0)
          );
        }

        if (ownsPictureInPictureBackground(trackSheetSession)) return;

        if (backgroundPlay && playbackUri && player.playing && isTrackPlayerAvailable && !backgroundHandoffRef.current?.active) {
          try {
            const { queue, index } = buildHandoffQueue(videoQueue, video, playbackUri, currentIndex);
            backgroundHandoffRef.current = { videoId, active: true };
            await playAudio(queue, index);
            if (!isBackground() || backgroundHandoffRef.current?.videoId !== videoId || !backgroundHandoffRef.current.active) return;
            await TrackPlayer.seekTo(player.currentTime);
            if (backgroundHandoffTimerRef.current) {
              clearTimeout(backgroundHandoffTimerRef.current);
            }
            backgroundHandoffTimerRef.current = setTimeout(async () => {
              if (!isBackground() || backgroundHandoffRef.current?.videoId !== videoId || !backgroundHandoffRef.current.active) return;
              try {
                player.pause();
                await TrackPlayer.play();
              } catch (e) { }
            }, 100);
          } catch (e) {
            if (backgroundHandoffRef.current?.videoId === videoId) backgroundHandoffRef.current = null;
            console.log("TrackPlayer background handoff failed", e);
          }
        } else if (!backgroundPlay) {
          try {
            player.pause();
            setIsPlaying(false);
          } catch {
            clearReleasedPlayer(player);
          }
        }
        // If backgroundPlay is true but TrackPlayer unavailable, the native
        // player continues via playInBackground={true} on the Video component.
      } else if (nextState === "active") {
        // Restore from TrackPlayer
        if (backgroundHandoffTimerRef.current) {
          clearTimeout(backgroundHandoffTimerRef.current);
          backgroundHandoffTimerRef.current = null;
        }
        if (backgroundHandoffRef.current?.active && backgroundHandoffRef.current.videoId === videoId && isTrackPlayerAvailable && isTrackPlayerReady()) {
          try {
            const currentTrackIndex = await TrackPlayer.getActiveTrackIndex();
            const trackPlayerPosition = await TrackPlayer.getPosition();
            const trackPlayerState = await TrackPlayer.getPlaybackState();
            await TrackPlayer.pause();
            backgroundHandoffRef.current = null;

            if (currentTrackIndex !== null && currentTrackIndex !== currentIndex) {
              const newTrack = await TrackPlayer.getTrack(currentTrackIndex);
              if (newTrack?.id && newTrack.id !== videoId) {
                setActiveVideoId(newTrack.id as string);
                return; // Navigation will trigger a fresh load
              }
            }

            if (Number.isFinite(trackPlayerPosition) && trackPlayerPosition > 0) {
              player.currentTime = trackPlayerPosition;
              setPosition(getRelativePlaybackPosition(video, trackPlayerPosition, sourceDuration || duration));
            }
            if (trackPlayerState.state === State.Playing) {
              setPlayerSession(player, videoId);
              player.play();
              setIsPlaying(true);
            }
          } catch (e) {
            console.log("TrackPlayer foreground restore failed", e);
          }
        }
      }
    });

    return () => subscription.remove();
  }, [updateAbRepeat, 
    player,
    position,
    sourceDuration,
    backgroundPlay,
    rememberPosition,
    playbackUri,
    playAudio,
    updateLastPosition,
    video,
    videoId,
    currentIndex,
    duration,
    clearReleasedPlayer,
    videoQueue,
    ownsPictureInPictureBackground,
    trackSheetSession,
  ]);

  // Brightness overrides belong to this player session only. The generation
  // counter invalidates delayed setup/reapply work when the app backgrounds or
  // navigation starts, so an old async call cannot re-apply brightness later.
  const restoreBrightnessOnce = useCallback(() => {
    const lifecycle = brightnessLifecycleRef.current;
    if (!brightnessSavedRef.current || brightnessRestoredRef.current) return;

    brightnessRestoredRef.current = true;
    lifecycle.generation += 1;
    void restorePlayerBrightness().catch((e) => {
      L.error("restore brightness failed", { error: e });
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    const setupBrightness = async () => {
      const setupGeneration = brightnessLifecycleRef.current.generation;
      const initial = await getPlayerBrightness();
      const lifecycle = brightnessLifecycleRef.current;

      if (
        cancelled ||
        lifecycle.disposed ||
        lifecycle.leaving ||
        lifecycle.generation !== setupGeneration
      ) {
        return;
      }

      brightnessSavedRef.current = true;
      setBrightnessLevel(initial);

      // If the initial read completed while backgrounded, defer the override
      // until the next active transition. No brightness change has been made yet.
      if (lifecycle.appState !== "active") {
        brightnessRestoredRef.current = true;
        return;
      }

      brightnessRestoredRef.current = false;
      resetBrightnessGestureThrottle(initial);
      const applyGeneration = ++lifecycle.generation;

      try {
        await setPlayerBrightness(initial);
        const current = brightnessLifecycleRef.current;
        if (
          cancelled ||
          current.disposed ||
          current.leaving ||
          current.appState !== "active" ||
          current.generation !== applyGeneration
        ) {
          await restorePlayerBrightness();
          brightnessRestoredRef.current = true;
        }
      } catch (e) {
        L.error("set app brightness failed", { error: e });
      }
    };

    void setupBrightness().catch((e) => {
      L.error("read app brightness failed", { error: e });
    });

    return () => {
      cancelled = true;
      const lifecycle = brightnessLifecycleRef.current;
      lifecycle.disposed = true;
      lifecycle.generation += 1;
      restoreBrightnessOnce();
    };
  }, [restoreBrightnessOnce]);

  useEffect(() => {
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      const lifecycle = brightnessLifecycleRef.current;
      lifecycle.appState = nextState;

      if (nextState === "background" || nextState === "inactive") {
        restoreBrightnessOnce();
        return;
      }

      if (
        nextState === "active" &&
        brightnessSavedRef.current &&
        brightnessRestoredRef.current &&
        !lifecycle.leaving &&
        !lifecycle.disposed
      ) {
        const applyGeneration = ++lifecycle.generation;
        brightnessRestoredRef.current = false;
        resetBrightnessGestureThrottle(brightnessLevel);

        void setPlayerBrightness(brightnessLevel)
          .then(() => {
            const current = brightnessLifecycleRef.current;
            if (
              current.generation !== applyGeneration ||
              current.appState !== "active" ||
              current.leaving ||
              current.disposed
            ) {
              void restorePlayerBrightness();
              brightnessRestoredRef.current = true;
            }
          })
          .catch((e) => {
            L.error("set app brightness failed", { error: e });
          });
      }
    });

    const navigationSubscription = navigation.addListener("beforeRemove", () => {
      brightnessLifecycleRef.current.leaving = true;
      restoreBrightnessOnce();
    });

    return () => {
      appStateSubscription.remove();
      navigationSubscription();
    };
  }, [brightnessLevel, navigation, restoreBrightnessOnce]);

  useEffect(() => {
    if (Platform.OS === "android") {
      SystemNavigationBar.stickyImmersive().catch(() => {});
    }
    StatusBar.setHidden(true);

    return () => {
      if (Platform.OS === "android") {
        SystemNavigationBar.stickyImmersive().catch(() => {});
      }
      StatusBar.setHidden(true);
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    
    try {
      if (effectiveOrientationMode === "landscape") {
        Orientation.lockToLandscape();
      } else if (effectiveOrientationMode === "portrait") {
        Orientation.lockToPortrait();
      } else {
        Orientation.unlockAllOrientations();
      }
    } catch (e) {
      console.warn("Orientation lock failed:", e);
    }
  }, [effectiveOrientationMode]);

  useEffect(() => {
    return () => {
      try {
        Orientation.unlockAllOrientations();
      } catch (e) {}
    };
  }, []);



  const scheduleVolumeSettingSave = useCallback(
    (nextVolume: number) => {
      if (volumePersistTimer.current) {
        clearTimeout(volumePersistTimer.current);
      }
      volumePersistTimer.current = setTimeout(() => {
        void updateSettings({ defaultVolume: nextVolume });
      }, 140);
    },
    [updateSettings]
  );

  const closeControlPanels = useCallback(() => {
    setUtilityRailExpanded(false);
    setQuickActionsExpanded(false);
    setPropertiesPanelVisible(false);
    setTrimPanelVisible(false);
    setTrackSheet(null);
  }, []);
  const { controlsVisible, setControlsVisible, hideAllControls, scheduleHideControls } = usePlaybackControls({
    isPlaying,
    holdVisible: !isPlaying || isLocked || screenReaderEnabled || timelineScrubbing || Boolean(resumePrompt) || utilityRailExpanded ||
      quickActionsExpanded || propertiesPanelVisible || trimPanelVisible || Boolean(activeTrackSheet),
    timeout: CONTROL_TIMEOUT,
    onHide: closeControlPanels,
  });

  useEffect(() => {
    return () => {
      if (hudTimer.current) clearTimeout(hudTimer.current);
      if (gestureBarHideRef.current) clearTimeout(gestureBarHideRef.current);
      if (screenshotTimer.current) clearTimeout(screenshotTimer.current);
      if (resumePromptTimer.current) clearTimeout(resumePromptTimer.current);
      if (gestureFrame.current !== null) {
        cancelAnimationFrame(gestureFrame.current);
        gestureFrame.current = null;
      }
    };
  }, []);

  const showScreenshotPreview = useCallback((frame: VideoThumbnail) => {
    setScreenshotPreview(frame);
    if (screenshotTimer.current) clearTimeout(screenshotTimer.current);
    screenshotTimer.current = setTimeout(() => {
      if (isMounted.current) {
        setScreenshotPreview(null);
      }
    }, SCREENSHOT_PREVIEW_TIMEOUT);
  }, []);

  const toggleControls = useCallback(() => {
    if (screenshotPreview) {
      setScreenshotPreview(null);
      return;
    }

    setControlsVisible((previous) => {
      if (!previous) {
        if (!isLocked) {
          scheduleHideControls();
        }
        return true;
      }

      hideAllControls();
      return false;
    });
  }, [
    hideAllControls,
    isLocked,
    scheduleHideControls,
    screenshotPreview,
  ]);

  const getTapZone = useCallback(
    (locationX: number): PlaybackTapZone => {
      if (!Number.isFinite(locationX)) return "center";
      const w = effectiveViewportWidth;
      const edgeWidth = w * DOUBLE_TAP_EDGE_RATIO;
      if (locationX <= edgeWidth) return "left";
      if (locationX >= w - edgeWidth) return "right";
      return "center";
    },
    [effectiveViewportWidth]
  );

  const handlePlayPause = useCallback(() => {
    try {
      if (!player || isLocked) return;
      if (Platform.OS !== "web") {
        ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
      }

      const nextPlaying = !isPlaying;
      setIsPlaying(nextPlaying);
      if (nextPlaying) {
        autoPlayCountdownActiveRef.current = false;
        setAutoPlayCountdown(null);
        if (videoId && completionHandledVideoId.current === videoId) {
          completionHandledVideoId.current = null;
          pendingSeekAbsoluteRef.current = clipStartOffset;
          player.currentTime = clipStartOffset;
          setPosition(0);
        }
        setPlayerSession(player, videoId ?? null);
        void PlayerManager.playVideo();
        player.play();
      } else {
        player.pause();
      }
    } catch (e) {
      console.error("Play/Pause failed:", e);
    }
  }, [clipStartOffset, isLocked, player, isPlaying, videoId]);

  const clearSeekPreview = useCallback(() => {
    if (gestureFrame.current !== null) {
      cancelAnimationFrame(gestureFrame.current);
      gestureFrame.current = null;
    }
    pendingGestureUpdate.current = null;
    seekPreviewPositionRef.current = null;
    setSeekPreviewPosition(null);
  }, []);

  const handleSeek = useCallback(
    (nextPosition: number) => {
      clearSeekPreview();
      if (!player || !isCurrentPlaybackSession() || !Number.isFinite(nextPosition)) return;
      const safeDuration = duration > 0 ? duration : Math.max(nextPosition, 0);
      const clamped = clamp(nextPosition, 0, safeDuration || 0);
      const range = abRepeatRef.current;
      if (range?.b != null && (clamped < range.a || clamped >= range.b)) updateAbRepeat(null);
      const absolutePosition = getAbsolutePlaybackPosition(
        video,
        clamped,
        sourceDuration || duration || video?.duration || clamped
      );
      pendingSeekAbsoluteRef.current = absolutePosition;
      try {
        player.currentTime = absolutePosition;
      } catch (error) {
        console.warn("Native seek failed, queued for retry:", error);
      }
      setPosition(clamped);
    },
    [clearSeekPreview, duration, isCurrentPlaybackSession, player, sourceDuration, updateAbRepeat, video]
  );

  const markAbPoint = (point: "a" | "b") => {
    if (!abSupported || !isCurrentPlaybackSession() || isLocked || !player || AppState.currentState !== "active" || autoPlayCountdownActiveRef.current) return;
    const time = clamp(player.currentTime, 0, duration);
    if (!Number.isFinite(time)) return;
    if (point === "a") {
      if (time > duration - 3) {
        Alert.alert("Choose an earlier start", "Leave at least three seconds before the end of the video.");
        return;
      }
      updateAbRepeat({ session: trackSheetSession, a: time, b: null });
      setQuickActionsExpanded(false);
      return;
    }
    const range = abRepeatRef.current;
    if (!range || range.session !== trackSheetSession) return;
    if (time < range.a + 1 || time > duration - 2) {
      Alert.alert("Invalid repeat range", "Point B must be at least one second after A and two seconds before the video ends.");
      return;
    }
    updateAbRepeat({ ...range, b: time });
    setQuickActionsExpanded(false);
    handleSeek(range.a);
  };

  const handleScrubbingChange = useCallback((isScrubbing: boolean) => {
    isScrubbingRef.current = isScrubbing;
    setTimelineScrubbing(isScrubbing);
    if (isScrubbing) {
      gestureRef.current.mode = null;
      clearSeekPreview();
    }
  }, [clearSeekPreview]);

  // Each completed double-tap is a fixed 10-second seek.
  // Repeated double-taps do not accumulate into larger jumps.
  const tapInterval = getGestureSeekInterval(settings.doubleTapSeek);
  const { tap, cancelTaps } = usePlaybackTaps({
    session: trackSheetSession,
    enabled: !isLocked && !timelineScrubbing && !screenReaderEnabled,
    doubleTapEnabled: settings.doubleTapSeekEnabled,
    position: seekPreviewPosition ?? position,
    duration,
    interval: tapInterval,
    onToggleControls: toggleControls,
    onSeek: handleSeek,
    onPreview: (target, offset) => {
      if (Platform.OS !== "web") {
        ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
      }
      const direction = offset < 0 ? "rewind" : "forward";
      const label = offset === 0 ? formatDuration(target) : `${offset > 0 ? "+" : "−"}${Math.round(Math.abs(offset))}s`;
      showHud("seek", label, target / duration, direction);
    },
  });

  const handleSpeedChange = useCallback((nextSpeed: number) => {
    if (!player || isLocked || !isCurrentPlaybackSession()) return;
    setTrackSheet(null);
    setSpeed(nextSpeed);
    player.playbackRate = nextSpeed;
    void updateSettings({ speed: nextSpeed });
    showHud("seek", `${nextSpeed}x playback`, nextSpeed / 2);
  }, [isCurrentPlaybackSession, isLocked, player, showHud, updateSettings]);

  const handleSetVolume = useCallback(
    (nextVolume: number) => {
      const clampedVolume = clamp01(nextVolume);
      if (clampedVolume > 0.001) {
        lastAudibleVolume.current = clampedVolume;
      }
      setVolume(clampedVolume);
      const nextMuted = clampedVolume <= 0.001;
      setIsMuted(nextMuted);

      void setDeviceVolumeForGesture(clampedVolume);

      const nextStep = Math.round(clampedVolume * 10);
      const isGestureDriven =
        activeGestureMode === "volume";
      if (isGestureDriven && nextStep !== prevVolumePercentRef.current) {
        if (Platform.OS !== "web") {
          ReactNativeHapticFeedback.trigger("selection", { enableVibrateFallback: true });
        }
        prevVolumePercentRef.current = nextStep;
      }

      if (player) {
        applyPlayerAudioState(player, {
          volume: clampedVolume,
          volumeBoost,
          isMuted: nextMuted,
          backgroundPlay,
        });
      }
      scheduleVolumeSettingSave(clampedVolume);
      showVolumeHud(clampedVolume);
    },
    [activeGestureMode, player, scheduleVolumeSettingSave, backgroundPlay, showVolumeHud, volumeBoost]
  );

  const handleSetBrightness = useCallback(
    (nextBrightness: number) => {
      const clampedBrightness = clamp01(nextBrightness);
      setBrightnessLevel(clampedBrightness);

      void setPlayerBrightnessForGesture(clampedBrightness);

      const nextStep = Math.round(clampedBrightness * 10);
      const isGestureDriven =
        activeGestureMode === "brightness";
      if (isGestureDriven && nextStep !== prevBrightnessPercentRef.current) {
        if (Platform.OS !== "web") {
          ReactNativeHapticFeedback.trigger("selection", { enableVibrateFallback: true });
        }
        prevBrightnessPercentRef.current = nextStep;
      }

      // Auto-sync night mode: very dark → enable; recovered → disable
      if (clampedBrightness <= 0.12 && !nightModeRef.current) {
        setNightMode(true);
      } else if (clampedBrightness > 0.35 && nightModeRef.current) {
        setNightMode(false);
      }

      showBrightnessHud(clampedBrightness);
    },
    [activeGestureMode, showBrightnessHud]
  );

  const flushGestureUpdate = useCallback(() => {
    gestureFrame.current = null;
    const pending = pendingGestureUpdate.current;
    pendingGestureUpdate.current = null;

    if (!pending) return;

    seekPreviewPositionRef.current = pending.value;
    setSeekPreviewPosition(pending.value);
    showHud(
      "seek",
      `${formatDuration(pending.value)} / ${formatDuration(pending.duration)}`,
      pending.duration > 0 ? pending.value / pending.duration : 0,
      pending.direction
    );
  }, [showHud]);

  const scheduleSeekGestureUpdate = useCallback(
    (update: { mode: "seek"; value: number; duration: number; direction: "forward" | "rewind" }) => {
      pendingGestureUpdate.current = update;
      seekPreviewPositionRef.current = update.value;
      if (gestureFrame.current !== null) return;
      gestureFrame.current = requestAnimationFrame(flushGestureUpdate);
    },
    [flushGestureUpdate]
  );

  const handleToggleMute = useCallback(() => {
    const targetVolume = isMuted ? lastAudibleVolume.current : 0;
    setVolume(targetVolume);
    setIsMuted(targetVolume <= 0.001);
    if (player) {
      applyPlayerAudioState(player, {
        volume: targetVolume,
        volumeBoost,
        isMuted: targetVolume <= 0.001,
        backgroundPlay,
      });
    }
    scheduleVolumeSettingSave(targetVolume);
    showVolumeHud(targetVolume);
  }, [isMuted, player, scheduleVolumeSettingSave, backgroundPlay, showVolumeHud, volumeBoost]);

  const handleToggleLoop = useCallback(() => {
    if (!player) return;
    if (abRepeatRef.current) updateAbRepeat(null);
    const modes: ("none" | "one" | "all")[] = ["none", "one", "all"];
    const currentIndex = modes.indexOf(loopMode);
    const nextMode = modes[(currentIndex + 1) % modes.length];
    setLoopMode(nextMode);
    player.loop = Boolean(!video?.isClip && (nextMode === "one" || (nextMode === "all" && videoQueueRef.current.length <= 1)));
    void updateSettings({ loopMode: nextMode });
  }, [loopMode, player, updateAbRepeat, updateSettings, video?.isClip]);

  const handleToggleContentFit = useCallback(() => {
    if (isAudioMode) {
      showHud("seek", "Audio mode", 0.2);
      return;
    }

    const nextMode = FIT_MODES[(FIT_MODES.indexOf(contentFitMode) + 1) % FIT_MODES.length];
    setContentFitMode(nextMode);
    void updateSettings({ videoSizeMode: settingFromFit(nextMode) });
    showHud("seek", FIT_LABELS[nextMode], 0.5);
  }, [contentFitMode, isAudioMode, showHud, updateSettings]);

  const handleZoomAction = useCallback(() => {
    if (zoomTransformRef.current.scale > 1) {
      resetZoom();
      showHud("zoom", "Zoom reset", 0);
      return;
    }

    updateZoomTransform({ scale: 2, x: 0, y: 0 });
    setZoomScale(2);
    showHud("zoom", "Zoom 2×", 0.5);
  }, [resetZoom, showHud, updateZoomTransform]);

  const handlePanZoom = (x: number, y: number) => {
    const current = zoomTransformRef.current;
    if (current.scale <= 1 || isLocked) return;
    updateZoomTransform(boundVideoZoom({
      scale: current.scale, x: current.x + x * 48, y: current.y + y * 48,
    }, { width: effectiveViewportWidth, height: effectiveViewportHeight }, videoFrame));
  };

  const handleToggleUtilityRail = useCallback(() => {
    if (isLocked) return;
    setUtilityRailExpanded((current) => {
      const nextExpanded = !current;
      setQuickActionsExpanded(false);
      setPropertiesPanelVisible(false);
      setTrimPanelVisible(false);
      return nextExpanded;
    });
    setControlsVisible(true);
  }, [isLocked]);

  const handleHideUpNext = useCallback(() => {
    setUtilityRailExpanded(false);
    setControlsVisible(true);
  }, []);

  const handleToggleQuickActions = useCallback(() => {
    if (isLocked) return;
    setQuickActionsExpanded((current) => {
      const nextExpanded = !current;
      setUtilityRailExpanded(false);
      setPropertiesPanelVisible(false);
      setTrimPanelVisible(false);
      return nextExpanded;
    });
    setControlsVisible(true);
  }, [isLocked]);

  const handleTogglePropertiesPanel = useCallback(() => {
    if (isLocked) return;
    setUtilityRailExpanded(false);
    setQuickActionsExpanded(false);
    setTrimPanelVisible(false);
    setPropertiesPanelVisible((current) => !current);
    setControlsVisible(true);
  }, [isLocked]);

  const handleOpenAudioConversion = useCallback(() => {
    if (isLocked || !video || isAudioMode) return;
    setUtilityRailExpanded(false);
    setPropertiesPanelVisible(false);
    setQuickActionsExpanded(false);
    setAudioConversionFormat("mp3");
    setAudioConversionProgress(0);
    setAudioConversionElapsed(0);
    setAudioConversionVisible(true);
    setControlsVisible(true);
  }, [isAudioMode, isLocked, video]);

  const handleCancelAudioConversion = useCallback(() => {
    if (isConvertingAudio) {
      cancelVideoToAudioConversion();
      return;
    }
    setAudioConversionVisible(false);
  }, [isConvertingAudio]);

  const handleConvertAudio = useCallback(async () => {
    if (!video || isConvertingAudio) return;
    setIsConvertingAudio(true);
    setAudioConversionProgress(0);
    setAudioConversionElapsed(0);
    try {
      const result = await convertVideoToAudio(video, audioConversionFormat, (progress) => {
        if (!isMounted.current) return;
        setAudioConversionProgress(progress.progress);
        setAudioConversionElapsed(progress.elapsedSeconds);
      });
      await addVideo({
        title: video.title,
        uri: result.outputUri,
        sourceUri: video.uri,
        sourceVideoId: video.id,
        duration: video.duration,
        size: result.size,
        dateAdded: Date.now(),
        thumbnail: video.thumbnail,
        thumbnailHash: video.thumbnailHash,
        mimeType: result.format === "mp3" ? "audio/mpeg" : result.format === "m4a" ? "audio/mp4" : "audio/aac",
        folder: "Converted Audio",
        artist: video.artist,
        album: video.album,
        mediaType: "audio",
      });
      setAudioConversionVisible(false);
      setAudioConversionProgress(1);
      showHud("seek", "Audio saved to library", 1);
    } catch (error) {
      if (isMounted.current) {
        const message = error instanceof Error ? error.message : "Unable to convert this video.";
        if (!message.toLowerCase().includes("cancelled")) Alert.alert("Audio Conversion Failed", message);
        setAudioConversionVisible(false);
      }
    } finally {
      if (isMounted.current) setIsConvertingAudio(false);
    }
  }, [addVideo, audioConversionFormat, isConvertingAudio, showHud, video]);

  const handleOpenTrimPanel = useCallback(() => {
    if (isLocked || !video || isAudioMode) return;
    setUtilityRailExpanded(false);
    setPropertiesPanelVisible(false);
    setQuickActionsExpanded(false);
    setTrimStart((current) => clamp(current, 0, Math.max(duration, 0)));
    setTrimEnd((current) => {
      const maxDuration = Math.max(duration, 0);
      const fallback = maxDuration > 0 ? maxDuration : video.duration;
      return clamp(current || fallback, 0, maxDuration || fallback);
    });
    setTrimTitle((current) => current || `${video.title} Clip`);
    setTrimPanelVisible(true);
    setControlsVisible(true);
  }, [duration, isAudioMode, isLocked, video]);

  const handleMarkTrimStart = useCallback(() => {
    const nextStart = clamp(position, 0, trimEnd);
    setTrimStart(nextStart);
    showHud("seek", `Trim start ${formatDuration(nextStart)}`, duration > 0 ? nextStart / duration : 0);
  }, [duration, position, showHud, trimEnd]);

  const handleMarkTrimEnd = useCallback(() => {
    const nextEnd = clamp(position, trimStart, duration || position);
    setTrimEnd(nextEnd);
    showHud("seek", `Trim end ${formatDuration(nextEnd)}`, duration > 0 ? nextEnd / duration : 1);
  }, [duration, position, showHud, trimStart]);

  const handleResetTrim = useCallback(() => {
    setTrimStart(0);
    setTrimEnd(duration);
    showHud("seek", "Trim reset", 0.02);
  }, [duration, showHud]);

  const handlePreviewTrimStart = useCallback(() => {
    handleSeek(trimStart);
  }, [handleSeek, trimStart]);

  const handlePreviewTrimEnd = useCallback(() => {
    handleSeek(trimEnd);
  }, [handleSeek, trimEnd]);

  const handleSaveTrim = useCallback(async () => {
    if (!video || isSavingTrim) return;
    const nextStart = clamp(trimStart, 0, duration);
    const nextEnd = clamp(trimEnd, nextStart, duration);

    if (nextEnd - nextStart < 1) {
      showHud("seek", "Trim must be at least 1s", 0.08);
      return;
    }

    setIsSavingTrim(true);
    try {
      const savedClip = await saveTrimmedClip({
        video,
        clipStart: nextStart,
        clipEnd: nextEnd,
        title: trimTitle,
      });
      setTrimPanelVisible(false);
      showHud("seek", `Saved ${savedClip.title}`, 1);
    } catch {
      Alert.alert("Trim Save Failed", "Unable to save this clip right now.");
    } finally {
      if (isMounted.current) {
        setIsSavingTrim(false);
      }
    }
  }, [
    duration,
    isSavingTrim,
    saveTrimmedClip,
    showHud,
    trimEnd,
    trimStart,
    trimTitle,
    video,
  ]);

  const handleToggleLockMode = useCallback(() => {
    const nextLocked = !isLocked;
    if (nextLocked) subtitleRequestRef.current += 1;
    setIsLocked(nextLocked);
    setControlsVisible(true);
    if (nextLocked) {
      cancelTaps();
      gestureRef.current.mode = null;
      setActiveGestureMode(null);
      setUtilityRailExpanded(false);
      setQuickActionsExpanded(false);
      setPropertiesPanelVisible(false);
      setTrimPanelVisible(false);
    }
  }, [cancelTaps, isLocked, setControlsVisible]);

  const showLockedScreenAlert = useCallback(() => {
    return;
  }, []);

  const handleToggleNightMode = useCallback(() => {
    const nextNightMode = !nightMode;
    setNightMode(nextNightMode);
    showBrightnessHud(nextNightMode ? 0.8 : brightnessLevel);
  }, [brightnessLevel, nightMode, showBrightnessHud]);

  const handleToggleBackgroundPlay = useCallback(() => {
    const nextBackgroundPlay = !backgroundPlayRef.current;
    backgroundPlayRef.current = nextBackgroundPlay;
    void updateSettings({ backgroundPlay: nextBackgroundPlay });

    if (player) {
      applyPlayerAudioState(player, {
        volume,
        volumeBoost,
        isMuted,
        backgroundPlay: nextBackgroundPlay,
      });

      if (!nextBackgroundPlay) player.pause();
    }

    showHud(
      "seek",
      nextBackgroundPlay ? "Background audio on" : "Background audio off",
      nextBackgroundPlay ? 1 : 0.18
    );
  }, [isMuted, player, showHud, updateSettings, volume, volumeBoost]);

  const openTrackSheet = useCallback((kind: PlaybackSheet) => {
    if (isLocked || !validatedPlaybackUri || !isCurrentPlaybackSession()) return;
    if (kind === "speed") setSpeedInput(String(speed));
    setQuickActionsExpanded(false);
    setTrackSheet({ kind, session: trackSheetSession });
  }, [isCurrentPlaybackSession, isLocked, speed, trackSheetSession, validatedPlaybackUri]);

  const chooseDecoder = (nextMode: DecoderMode) => {
    if (!isCurrentPlaybackSession() || isLocked || !useLibVlc) return;
    if (nextMode === "hw" || (softwareFallbackActive && nextMode !== "sw")) return;
    setTrackSheet(null);
    if ((nextMode === "sw") === effectiveSoftwareDecoding) return;
    const currentTime = playerRef.current?.currentTime ?? 0;
    pendingSeekAbsoluteRef.current = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    setDecoderMode(nextMode);
    showHud("seek", `${getDecoderModeLabel(nextMode)} decoder`, nextMode === "sw" ? 0.65 : 1);
  };

  const choosePlaybackEngine = (engine: "media3" | "libvlc") => {
    if (!isCurrentPlaybackSession() || isLocked || (engine === "libvlc" && !isVlcVideoAvailable)) return;
    setTrackSheet(null);
    if (engine === (useLibVlc ? "libvlc" : "media3")) return;
    const currentTime = playerRef.current?.currentTime ?? 0;
    pendingSeekAbsoluteRef.current = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    setAudioTracks([]);
    setSelectedAudioTrackIndex(null);
    resetRecovery();
    void updateSettings({ videoEngine: engine });
  };

  const handleCycleVolumeBoost = useCallback(() => {
    const currentIndex = VOLUME_BOOST_LEVELS.indexOf(volumeBoost);
    const nextBoost = VOLUME_BOOST_LEVELS[(currentIndex + 1) % VOLUME_BOOST_LEVELS.length];
    setVolumeBoost(nextBoost);

    if (player) {
      applyPlayerAudioState(player, {
        volume,
        volumeBoost: nextBoost,
        isMuted,
        backgroundPlay,
      });
    }

    showVolumeHud(clamp01((volume * nextBoost) / 2));
  }, [isMuted, player, backgroundPlay, showVolumeHud, volume, volumeBoost]);

  const chooseAudioTrack = (trackIndex: number) => {
    if (!isCurrentPlaybackSession() || isLocked) return;
    const track = audioTracks.find(item => item.index === trackIndex);
    if (!track) return;
    setSelectedAudioTrackIndex(track.index);
    setTrackSheet(null);
    showHud("seek", `Audio ${getAudioTrackLabel(track)}`, 1);
  };

  const handleCycleOrientation = useCallback(() => {
    if (isAudioMode) {
      showHud("seek", "Audio mode", 0.2);
      return;
    }

    const modes: ("default" | "landscape" | "portrait")[] = [
      "default",
      "landscape",
      "portrait",
    ];
    const currentIndex = modes.indexOf(orientationMode);
    const nextMode = modes[(currentIndex + 1) % modes.length];
    setOrientationMode(nextMode);
    showHud(
      "seek",
      nextMode === "default"
        ? "Auto rotate"
        : nextMode === "landscape"
          ? "Landscape lock"
          : "Portrait lock",
      nextMode === "default" ? 0.33 : nextMode === "landscape" ? 0.66 : 1
    );
  }, [isAudioMode, orientationMode, showHud]);

  const handleSetForcedAspectRatio = useCallback((ratio: string | null) => {
    setForcedAspectRatio(ratio);
    showHud("seek", ratio ? `Aspect ratio ${ratio}` : "Auto aspect ratio", 0.5);
  }, [showHud]);

  const handleCancelAutoPlay = useCallback(() => {
    advancingQueue.current = false;
    autoPlayCountdownActiveRef.current = false;
    setAutoPlayCountdown(null);
  }, []);

  const handleScreenshot = useCallback(async () => {
    if (!player) return;
    if (isAudioMode) {
      showHud("seek", "Screenshots only work for video", 0.12);
      return;
    }
    if (Platform.OS === "web") {
      showHud("seek", "Screenshot preview unavailable on web", 0.2);
      return;
    }

    try {
      const sourceUri = validatedPlaybackUri ?? playbackUri;
      if (!sourceUri) {
        showHud("seek", "Video source unavailable", 0.1);
        return;
      }

      const absoluteTimeSeconds = Number.isFinite(player.currentTime)
        ? player.currentTime
        : getAbsolutePlaybackPosition(video, position, sourceDuration || duration || 0);
      const generated = await createThumbnail({
        url: sourceUri,
        timeStamp: Math.max(absoluteTimeSeconds, 0) * 1000,
        format: "jpeg",
        maxWidth: 720,
      });
      const frameUri = generated.path;
      if (!frameUri) {
        showHud("seek", "Screenshot capture failed", 0.1);
        return;
      }

      const galleryUri = frameUri.startsWith("file://") ? frameUri : `file://${frameUri}`;
      await CameraRoll.save(galleryUri, { type: "photo", album: "SRKPlayer" });
      showScreenshotPreview({ uri: galleryUri });
      setControlsVisible(true);
      showHud("seek", "Frame saved to SRKPlayer", 0.85);
    } catch {
      showHud("seek", "Screenshot capture failed", 0.1);
    }
  }, [
    duration,
    isAudioMode,
    playbackUri,
    player,
    position,
    showHud,
    showScreenshotPreview,
    sourceDuration,
    validatedPlaybackUri,
    video,
  ]);

  const runTransition = useCallback((title: string, direction: "next" | "prev") => {
    setTransitionMeta({ title, direction });
    transitionProgress.setValue(0);
    Animated.timing(transitionProgress, {
      toValue: 1,
      duration: 280,
      useNativeDriver: Platform.OS !== "web",
    }).start(() => {
      if (isMounted.current) setTransitionMeta(null);
    });
  }, [transitionProgress]);

  const handleNavigateToVideo = useCallback(
    (targetVideo: typeof video, direction: "next" | "prev", automatic = false) => {
      if (!targetVideo || !videoId || !player || targetVideo.id === videoId || requestedQueueItem.current ||
          !videoQueueRef.current.some(item => item.id === targetVideo.id)) return;
      requestedQueueItem.current = targetVideo.id;
      if (!automatic) failedQueueIds.current.clear();
      advancingQueue.current = automatic;
      autoPlayCountdownActiveRef.current = false;
      setAutoPlayCountdown(null);

      const currentPosition = Number.isFinite(player.currentTime)
        ? getRelativePlaybackPosition(
          video,
          player.currentTime,
          sourceDuration || player.duration || duration || video?.duration || 0
        )
        : position;

      if (rememberPosition && currentPosition > 0 && completionHandledVideoId.current !== videoId) {
        void updateLastPosition(
          videoId,
          currentPosition,
          getPlayableDuration(video, sourceDuration || player.duration || duration || video?.duration || 0)
        );
      }

      runTransition(targetVideo.title, direction);
      const shouldPlay = automatic || player.playing || settings.autoPlay;
      player.pause();
      player._setCurrentTime(0);
      player._setDuration(0);
      setValidatedPlaybackUri(null);
      setPlaybackStartupError(null);
      setResumePrompt(null);
      setResumeCheckPending(settings.rememberPosition);
      setIsPlaying(shouldPlay);
      if (shouldPlay) player.play();
      hasRestoredPosition.current = false;
      lastSavedPosition.current = 0;
      setPosition(0);
      setDuration(0);
      setSourceDuration(0);
      setSeekPreviewPosition(null);
      setControlsVisible(true);
      setUtilityRailExpanded(false);
      setQuickActionsExpanded(false);
      setPropertiesPanelVisible(false);
      setTrimPanelVisible(false);
      setScreenshotPreview(null);
      if (screenshotTimer.current) clearTimeout(screenshotTimer.current);
      setStoredVideo(targetVideo);
      setActiveVideoId(targetVideo.id);
    },
    [
      player,
      settings.autoPlay,
      position,
      sourceDuration,
      duration,
      runTransition,
      rememberPosition,
      updateLastPosition,
      video,
      videoId,
    ]
  );
  useLayoutEffect(() => {
    requestedQueueItem.current = null;
    completionHandledVideoId.current = null;
    playbackErrorHandledVideoId.current = null;
    autoPlayCountdownActiveRef.current = false;
    setAutoPlayCountdown(null);
  }, [videoId]);

  const completeQueuedVideo = useCallback(() => {
    if (!videoId || !player || completionHandledVideoId.current === videoId) return;
    completionHandledVideoId.current = videoId;
    player.pause();
    setIsPlaying(false);
    lastSavedPosition.current = 0;
    if (rememberPosition) void clearPlaybackProgress(videoId);
    if (!autoAdvanceEnabled || AppState.currentState !== "active" ||
        ownsPictureInPictureBackground(trackSheetSession)) return;
    const target = nextQueuedVideo(videoQueueRef.current, videoId, loopMode === "all", failedQueueIds.current);
    if (!target) return;
    autoPlayCountdownActiveRef.current = true;
    setAutoPlayCountdown(5);
  }, [autoAdvanceEnabled, clearPlaybackProgress, loopMode, ownsPictureInPictureBackground, player, rememberPosition, trackSheetSession, videoId]);

  useEffect(() => {
    if (!playbackStartupError || !advancingQueue.current || !videoId) return;
    advancingQueue.current = false;
    failedQueueIds.current.add(videoId);
    if (!autoAdvanceEnabled || AppState.currentState !== "active" ||
        ownsPictureInPictureBackground(trackSheetSession)) return;
    const target = nextQueuedVideo(videoQueueRef.current, videoId, loopMode === "all", failedQueueIds.current);
    if (!target) return;
    showHud("seek", "Skipped an unavailable video", 0.1);
    autoPlayCountdownActiveRef.current = true;
    setAutoPlayCountdown(2);
  }, [autoAdvanceEnabled, loopMode, ownsPictureInPictureBackground, playbackStartupError, showHud, trackSheetSession, videoId]);

  // Keep the stable ref in sync so the countdown effect can call this safely
  navigateToVideoRef.current = handleNavigateToVideo;

  const handlePrev = useCallback(() => {
    if (!previousVideo) return;
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
    }
    handleNavigateToVideo(previousVideo, "prev");
  }, [handleNavigateToVideo, previousVideo]);

  const handleNext = useCallback(() => {
    const target = nextVideo ?? (loopMode === "all" && videoQueueRef.current.length > 1 ? videoQueueRef.current[0] : null);
    if (!target) return;
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
    }
    handleNavigateToVideo(target, "next");
  }, [handleNavigateToVideo, loopMode, nextVideo]);

  useSafeTrackPlayerEvents([Event.RemoteNext, Event.RemotePrevious, Event.RemotePlay, Event.RemotePause, Event.PlaybackQueueEnded], (event: any) => {
    try {
      if (event.type === Event.RemoteNext) {
        if (nextVideo) handleNavigateToVideo(nextVideo, "next");
      } else if (event.type === Event.RemotePrevious) {
        if (previousVideo) handleNavigateToVideo(previousVideo, "prev");
      } else if (event.type === Event.RemotePlay) {
        if (player) {
          void PlayerManager.playVideo();
          player.play();
          setIsPlaying(true);
        }
      } else if (event.type === Event.RemotePause) {
        if (player) {
          player.pause();
          setIsPlaying(false);
        }
      } else if (event.type === Event.PlaybackQueueEnded && backgroundPlay) {
        // Background auto-play next track
        if (nextVideo) handleNavigateToVideo(nextVideo, "next");
      }
    } catch (e) {
      console.error("Remote event handling failed:", e);
    }
  });

  const handlePickUpcomingVideo = useCallback(
    (targetVideo: typeof video) => {
      if (!targetVideo || !videoId) return;
      if (Platform.OS !== "web") {
        ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
      }
      const targetIndex = videoQueue.findIndex((item) => item.id === targetVideo.id);
      const direction =
        targetIndex >= currentIndex ? ("next" as const) : ("prev" as const);
      handleNavigateToVideo(targetVideo, direction);
    },
    [currentIndex, handleNavigateToVideo, videoId, videoQueue]
  );

  useEffect(() => {
    if (!utilityRailExpanded) return;

    setUpNextVisibleCount(Math.max(UP_NEXT_PAGE_SIZE + 1, currentIndex + 1, 1));
    setUpNextLandscapePage(defaultUpNextLandscapePage);
  }, [
    currentIndex,
    defaultUpNextLandscapePage,
    isLandscapeLayout,
    utilityRailExpanded,
  ]);

  useEffect(() => {
    if (!utilityRailExpanded || !queueListRef.current) return;

    const timer = setTimeout(() => {
      if (isLandscapeLayout) {
        queueListRef.current?.scrollToOffset({ offset: 0, animated: false });
        return;
      }

      if (currentIndex >= 0 && currentIndex < queueVideos.length) {
        queueListRef.current?.scrollToIndex({
          index: currentIndex,
          animated: false,
          viewPosition: currentIndex > 0 ? 0.18 : 0,
        });
        return;
      }

      queueListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }, 40);

    return () => clearTimeout(timer);
  }, [
    activeUpNextLandscapePage,
    currentIndex,
    isLandscapeLayout,
    queueVideos.length,
    utilityRailExpanded,
  ]);

  const handleScrollUpNextPrev = useCallback(() => {
    if (!canScrollUpNextPrev) return;
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
    }
    setUpNextLandscapePage((current) => Math.max(current - 1, 0));
    setControlsVisible(true);
  }, [canScrollUpNextPrev]);

  const handleScrollUpNextNext = useCallback(() => {
    if (!canScrollUpNextNext) return;
    if (Platform.OS !== "web") {
      ReactNativeHapticFeedback.trigger("impactLight", { enableVibrateFallback: true });
    }
    setUpNextLandscapePage((current) =>
      Math.min(current + 1, Math.max(landscapeUpNextPageCount - 1, 0))
    );
    setControlsVisible(true);
  }, [canScrollUpNextNext, landscapeUpNextPageCount]);

  const renderUpNextItem = useCallback(
    ({
      item,
      index,
    }: {
      item: (typeof queueVideos)[number];
      index: number;
    }) => {
      const absoluteIndex = queueStartIndex + index;
      const isActive = item.id === videoId;

      return (
        <View style={[styles.upNextItem, isActive && styles.upNextItemActive]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isActive, selected: isActive }}
            onPress={() => handlePickUpcomingVideo(item)}
            style={({ pressed }) => [styles.queueItemButton, pressed && styles.upNextItemPressed]}
            disabled={isActive}
          >
            <View style={styles.upNextIndex}>
              <Text style={styles.upNextIndexText}>{absoluteIndex + 1}</Text>
            </View>
            <View style={styles.upNextTextBlock}>
              <Text style={styles.upNextItemTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.upNextItemMeta} numberOfLines={1}>
                {isActive ? "Now Playing" : item.folder || "Unknown folder"}  |  {formatDuration(item.duration)}
              </Text>
            </View>
          </Pressable>
          {currentIndex >= 0 && absoluteIndex > currentIndex ? (
            <View style={styles.queueReorderButtons}>
              {([-1, 1] as const).map(offset => {
                const disabled = absoluteIndex + offset <= currentIndex || absoluteIndex + offset >= videoQueue.length;
                return (
                  <Pressable
                    key={offset}
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${item.title} ${offset < 0 ? "up" : "down"}`}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={() => {
                      const order = moveUpcomingVideo(videoQueue, currentIndex, item.id, offset);
                      if (order) setQueueOrder(order);
                    }}
                    style={styles.queueReorderButton}
                  >
                    <Feather name={offset < 0 ? "chevron-up" : "chevron-down"} size={18} color={disabled ? "#637181" : "#EAF6FF"} />
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      );
    },
    [currentIndex, handlePickUpcomingVideo, queueStartIndex, videoId, videoQueue]
  );

  const handleClose = useCallback(() => {
    if (isLocked) {
      showLockedScreenAlert();
      return;
    }
    if (!player) {
      navigation.goBack();
      return;
    }
    const nextPosition = Number.isFinite(player.currentTime)
      ? getRelativePlaybackPosition(video, player.currentTime, sourceDuration || player.duration || duration)
      : position;

    if (videoId && rememberPosition && nextPosition > 0 && completionHandledVideoId.current !== videoId) {
      void updateLastPosition(
        videoId,
        nextPosition,
        getPlayableDuration(video, sourceDuration || player.duration || duration || video?.duration || 0)
      );
    }
    if (backgroundPlay && isTrackPlayerAvailable && player.playing) {
      const { queue, index } = buildHandoffQueue(videoQueue, video, playbackUri, currentIndex);
      void (async () => {
        try {
          await playAudio(queue, index);
          await TrackPlayer.seekTo(player.currentTime).catch(() => undefined);
          player.pause();
        } catch {
          // Fallback to local pause behavior when TrackPlayer handoff fails.
        }
      })();
    } else if (!backgroundPlay) {
      player.pause();
    }
    navigation.goBack();
  }, [
    currentIndex,
    isLocked,
    playbackUri,
    playAudio,
    player,
    position,
    backgroundPlay,
    rememberPosition,
    showLockedScreenAlert,
    sourceDuration,
    updateLastPosition,
    video,
    videoQueue,
    videoId,
  ]);

  useEffect(() => {
    if (Platform.OS !== "android") return;

    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (isLocked) {
        showLockedScreenAlert();
        return true;
      }
      if (propertiesPanelVisible) {
        setPropertiesPanelVisible(false);
        return true;
      }
      if (trimPanelVisible) {
        setTrimPanelVisible(false);
        return true;
      }
      if (quickActionsExpanded) {
        setQuickActionsExpanded(false);
        return true;
      }
      if (utilityRailExpanded) {
        setUtilityRailExpanded(false);
        return true;
      }
      handleClose();
      return true;
    });

    return () => subscription.remove();
  }, [
    handleClose,
    isLocked,
    propertiesPanelVisible,
    quickActionsExpanded,
    showLockedScreenAlert,
    trimPanelVisible,
    utilityRailExpanded,
  ]);

  useEffect(() => {
    if (!player) return;

    const interval = setInterval(() => {
      if (!isMounted.current) return;

      try {
        const nextAbsolutePosition = Number.isFinite(player.currentTime)
          ? player.currentTime
          : 0;
        const nextSourceDuration = Number.isFinite(player.duration) ? player.duration : 0;
        const nextDuration = getPlayableDuration(
          video,
          nextSourceDuration || video?.duration || 0
        );
        const nextPosition = getRelativePlaybackPosition(
          video,
          nextAbsolutePosition,
          nextSourceDuration || video?.duration || 0
        );
        const nextIsPlaying = player.playing;

        // Keep precise values for persistence and clip boundaries below.
        // Only suppress insignificant changes in the displayed timeline.
        if (seekPreviewPosition === null) {
          setPosition(previous =>
            nextPosition === 0 || nextPosition >= nextDuration ||
            Math.abs(previous - nextPosition) >= 0.05 ? nextPosition : previous
          );
        }
        setDuration(previous => previous === nextDuration ? previous : nextDuration);
        setSourceDuration(previous => previous === nextSourceDuration ? previous : nextSourceDuration);
        setIsPlaying(previous => previous === nextIsPlaying ? previous : nextIsPlaying);

        if (videoId && rememberPosition && nextPosition > 0 && completionHandledVideoId.current !== videoId) {
          if (Math.abs(nextPosition - lastSavedPosition.current) >= 2) {
            lastSavedPosition.current = nextPosition;
            void updateLastPosition(videoId, nextPosition, nextDuration);
          }
        }

        const activeRange = abRepeatRef.current;
        if (activeRange?.b != null && activeRange.session === trackSheetSession && AppState.currentState === "active") {
          return; // A–B repeat owns completion while active.
        }

        const clipReachedEnd =
          clipEndPosition !== null &&
          nextAbsolutePosition >= Math.max(clipEndPosition - 0.2, clipStartOffset);
        if (video?.isClip && clipReachedEnd && (settings.loopMode === "one" || (settings.loopMode === "all" && videoQueueRef.current.length <= 1))) {
          player.currentTime = clipStartOffset;
          if (!player.playing) {
            player.play();
          }
          setPosition(0);
          setIsPlaying(true);
          completionHandledVideoId.current = null;
          return;
        }

        if (
          videoId &&
          clipReachedEnd &&
          completionHandledVideoId.current !== videoId &&
          !autoPlayCountdownActiveRef.current
        ) {
          completeQueuedVideo();
        }

      } catch {
        clearReleasedPlayer(player);
        // Ignore transient player read errors while the source is mounting.
      }
    }, 500);

    return () => clearInterval(interval);
  }, [
    completeQueuedVideo,
    player,
    trackSheetSession,
    seekPreviewPosition,
    clipEndPosition,
    clipStartOffset,
    settings.loopMode,
    rememberPosition,
    updateLastPosition,
    video,
    videoId,
    clearReleasedPlayer,
  ]);

  const playerGesture = usePlayerGestures({
    sessionKey: JSON.stringify([trackSheetSession, contentFitMode, forcedAspectRatio]),
    enabled: !timelineScrubbing && !pip.engaged && !screenReaderEnabled,
    locked: isLocked,
    isAudioMode,
    viewportWidth: effectiveViewportWidth,
    viewportHeight: effectiveViewportHeight,
    duration,
    position: seekPreviewPosition ?? position,
    volume,
    brightness: brightnessLevel,
    frameWidth: videoFrame.width,
    frameHeight: videoFrame.height,
    activationDistance: GESTURE_ACTIVATION_DISTANCE,
    edgeRatio: DOUBLE_TAP_EDGE_RATIO,
    verticalSensitivityPx: VERTICAL_GESTURE_SENSITIVITY_PX,
    settings: {
      swipeBrightness: settings.swipeBrightness,
      swipeVolume: settings.swipeVolume,
      swipeSeek: settings.swipeSeek ?? true,
      swipeLeftAction: settings.swipeLeftAction,
      swipeRightAction: settings.swipeRightAction,
      swipeHorizontalAction: settings.swipeHorizontalAction,
      pinchZoomEnabled: settings.pinchZoomEnabled,
      holdSpeedEnabled: settings.holdSpeedEnabled,
      swipeBrightnessSensitivity: settings.swipeBrightnessSensitivity ?? 1,
      swipeVolumeSensitivity: settings.swipeVolumeSensitivity ?? 1,
      swipeSeekSensitivity: settings.swipeSeekSensitivity ?? 1,
      invertVerticalSwipe: settings.invertVerticalSwipe ?? false,
    },
    onTap: (locationX) => tap(getTapZone(locationX)),
    onSeek: handleSeek,
    onSeekCancel: clearSeekPreview,
    onSeekPreview: (nextPosition, direction) => {
      scheduleSeekGestureUpdate({
        mode: "seek",
        value: nextPosition,
        duration,
        direction,
      });
    },
    onVolumeChange: handleSetVolume,
    onBrightnessChange: handleSetBrightness,
    getZoomTransform: () => zoomTransformRef.current,
    onZoomChange: updateZoomTransform,
    onZoomEnd: () => setZoomScale(zoomTransformRef.current.scale),
    onMinimize: pipReady && settings.swipeToMinimizeEnabled !== false ? () => void pip.enter() : undefined,
    onModeChange: (mode) => {
      gestureRef.current.mode = mode === "minimize" ? null : mode;
      if (gestureBarHideRef.current) {
        clearTimeout(gestureBarHideRef.current);
        gestureBarHideRef.current = null;
      }
      if (mode !== null) cancelTaps();
      if (mode === "volume" || mode === "brightness") {
        setActiveGestureMode(mode);
      } else if (mode === null) {
        gestureBarHideRef.current = setTimeout(() => {
          gestureBarHideRef.current = null;
          setActiveGestureMode(null);
        }, 800);
      }
    },
    onHoldSpeedChange: active => {
      if (!active) {
        setHoldSpeedSession(null);
      } else if (validatedPlaybackUri && isCurrentPlaybackSession()) {
        cancelTaps();
        setHoldSpeedSession(trackSheetSession);
      }
    },
  });

const displayedPosition = seekPreviewPosition ?? position;
  const showCenterInfoPanel =
    controlsVisible &&
    !isLocked &&
    !screenshotPreview &&
    !utilityRailExpanded &&
    !trimPanelVisible &&
    propertiesPanelVisible;
  const showTrimPanel =
    controlsVisible &&
    !isLocked &&
    !screenshotPreview &&
    !utilityRailExpanded &&
    trimPanelVisible;
  const transitionTranslateX = transitionProgress.interpolate({
    inputRange: [0, 1],
    outputRange: transitionMeta?.direction === "prev" ? [-90, 0] : [90, 0],
  });
  const transitionOpacity = transitionProgress.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 1, 0],
  });
  const videoSource = useMemo(
    () => (playbackUri && validatedPlaybackUri === normalizePlaybackUri(playbackUri) && !(streamVideo && playbackStartupError)
      ? { uri: validatedPlaybackUri }
      : undefined),
    [playbackStartupError, playbackUri, streamVideo, validatedPlaybackUri]
  );
  const selectedAudioTrackSource = useMemo(
    () =>
      safeSelectedAudioTrackIndex === null
        ? undefined
        : { type: SelectedTrackType.INDEX, value: safeSelectedAudioTrackIndex },
    [safeSelectedAudioTrackIndex]
  );
  const logVideoLoadEvent = useCallback(
    (phase: "loadStart" | "loaded", extra: Record<string, unknown> = {}) => {
      const now = Date.now();
      const key = `${videoId ?? "unknown"}:${validatedPlaybackUri ?? "no-uri"}`;
      const tracker = loadLoopTrackerRef.current;
      const isSameWindow =
        tracker.key === key &&
        now - tracker.firstAt <= VIDEO_RELOAD_LOOP_WINDOW_MS;

      if (!isSameWindow) {
        loadLoopTrackerRef.current = {
          key,
          firstAt: now,
          lastAt: now,
          starts: phase === "loadStart" ? 1 : 0,
          loads: phase === "loaded" ? 1 : 0,
          warned: false,
        };
      } else {
        tracker.lastAt = now;
        if (phase === "loadStart") tracker.starts += 1;
        if (phase === "loaded") tracker.loads += 1;
      }

      const nextTracker = loadLoopTrackerRef.current;
      const payload = {
        id: videoId,
        title: video?.title,
        sourceStable: videoSource?.uri === validatedPlaybackUri,
        paused: !isPlaying || !validatedPlaybackUri || Boolean(playbackStartupError),
        isPlaying,
        startupError: playbackStartupError,
        startsInWindow: nextTracker.starts,
        loadsInWindow: nextTracker.loads,
        windowMs: now - nextTracker.firstAt,
        ...extra,
      };

      if (
        !nextTracker.warned &&
        nextTracker.starts >= VIDEO_RELOAD_LOOP_THRESHOLD
      ) {
        nextTracker.warned = true;
        L.error("video reload loop detected", payload);
        return;
      }

      L.player(phase, payload);
    },
    [
      isPlaying,
      playbackStartupError,
      validatedPlaybackUri,
      video?.title,
      videoId,
      videoSource?.uri,
    ]
  );

  if (!video) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <Feather name="alert-circle" size={48} color="#fff" />
        <Text style={styles.errorText}>Media not found</Text>
        <Pressable onPress={() => navigation.goBack()} style={styles.closeBtn}>
          <Text style={styles.closeBtnText}>Go Back</Text>
        </Pressable>
      </View>
    );
  }

  if (isAudioMode) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#4BA3FF" />
        <Text style={styles.errorText}>Opening audio player...</Text>
      </View>
    );
  }

  if (!player) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <Text style={styles.errorText}>Loading player...</Text>
      </View>
    );
  }

  const isPreparingPlayback = Boolean(playbackUri && !validatedPlaybackUri && !playbackStartupError);

  const progressPercent =
    duration > 0
      ? `${Math.round((displayedPosition / duration) * 100)}% ${isAudioMode ? "played" : "watched"
      }`
      : "Starting";
  const trimLength = Math.max(trimEnd - trimStart, 0);
  const detailItems = [
    { label: "Type", value: isAudioMode ? "Audio" : "Video" },
    { label: "Folder", value: video.folder || "Unknown folder" },
    { label: "Length", value: formatDuration(video.duration || duration) },
    ...(video.isClip
      ? [
        { label: "Clip In", value: formatDuration(Math.max(video.clipStart ?? 0, 0)) },
        { label: "Clip Out", value: formatDuration(Math.max(video.clipEnd ?? 0, 0)) },
      ]
      : []),
    { label: "Size", value: formatFileSize(video.size) },
    { label: "Format", value: video.mimeType || "Unknown format" },
    { label: "Played", value: `${video.playCount} time${video.playCount === 1 ? "" : "s"}` },
    {
      label: "Resume",
      value:
        video.lastPosition && video.lastPosition > 0
          ? formatDuration(video.lastPosition)
          : "Not saved",
    },
  ];
  const featureChips = [
    `${speed}x speed`,
    ...(isAudioMode
      ? ["Audio mode"]
      : [
        video.isClip ? "Saved clip" : "Full source",
        zoomScale > 1
          ? `Zoom ${zoomScale.toFixed(2)}x`
          : "Pinch zoom ready",
        contentFitMode === "contain"
          ? "Fit mode"
          : contentFitMode === "cover"
            ? "Expand mode"
            : "Stretch mode",
        `${actualDecoderLabel} decoder`,
        effectiveOrientationMode === "default"
          ? "Auto rotate"
          : effectiveOrientationMode === "landscape"
            ? "Landscape lock"
            : "Portrait lock",
      ]),
    isMuted
      ? "Muted"
      : `Volume ${Math.round(volume * 100)}%${volumeBoost > 1 ? ` + boost ${Math.round(volumeBoost * 100)}%` : ""}`,
    audioTracks.length > 1 ? `Audio ${audioTrackLabel}` : "Single audio",
    nightMode ? "Night mode on" : "Night mode off",
    backgroundPlay ? "Background audio on" : "Background audio off",
  ];

  return (
    <View
      style={styles.container}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setViewport({ width, height });
      }}
    >
      <StatusBar hidden />
      <PlayerGestureLayer gesture={playerGesture}>
        <View style={StyleSheet.absoluteFill}>
          <PlayerGestureHud
            mode={activeGestureMode}
            visible={activeGestureMode !== null}
            value={
              activeGestureMode === "volume"
                ? volume
                : activeGestureMode === "brightness"
                  ? brightnessLevel
                  : activeGestureMode === "zoom"
                    ? zoomScale
                    : 0
            }
            label={
              activeGestureMode === "seek"
                ? seekPreviewPosition !== null
                  ? `${formatDuration(seekPreviewPosition ?? 0)} / ${formatDuration(duration)}`
                  : "Seek"
                : undefined
            }
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.videoViewport,
              Platform.OS === "web" ? { pointerEvents: "none" } : null,
            ]}
            {...videoWrapperProps}
          >
          <ReAnimated.View style={[styles.videoFrame, videoFrame, zoomStyle]}>
            {videoSource ? <VideoSurface
              key={trackSheetSession}
              engine={useLibVlc ? "libvlc" : "media3"}
              sessionId={videoId}
              softwareDecoding={effectiveSoftwareDecoding}
              subtitleTrack={subtitleTrack}
              subtitleDelayMs={subtitleDelayMs}
              audioDelayMs={audioDelayMs}
              onAudioDelayError={() => { if (isCurrentPlaybackSession()) setAudioDelayRejected(true); }}
              onSubtitleDelayError={() => { if (isCurrentPlaybackSession()) setSubtitleDelayRejected(true); }}
              subtitleFile={externalSubtitle?.uri === validatedPlaybackUri ? externalSubtitle?.file : undefined}
              onSubtitleError={() => { if (isCurrentPlaybackSession()) Alert.alert("Could not load subtitles", "Try an SRT or another supported subtitle file."); }}
              onSubtitleTracks={(tracks) => {
                if (isCurrentPlaybackSession()) setSubtitleMetadata({ session: trackSheetSession, tracks });
              }}
              selectedTextTrack={selectedTextTrack}
              onTextTracks={({ textTracks }) => {
                if (!useLibVlc && isCurrentPlaybackSession()) setSubtitleMetadata({ session: trackSheetSession, tracks: textTracks });
              }}
              onChapters={(items) => {
                if (!isCurrentPlaybackSession()) return;
                const valid = items.filter(item => Number.isFinite(item.startMs) && item.startMs >= 0).sort((a, b) => a.startMs - b.startMs);
                setChapterMetadata({ session: trackSheetSession, chapters: valid });
              }}
              ref={videoRef}
              source={videoSource}
              style={[
                StyleSheet.absoluteFill,
                isAudioMode ? styles.hiddenMediaView : null,
              ]}
              resizeMode={contentFitMode === "cover" ? "cover" : contentFitMode === "fill" || forcedAspectRatio ? "stretch" : "contain"}
              controls={false}
              fullscreen={false}
              paused={
                !isPlaying ||
                !validatedPlaybackUri ||
                Boolean(playbackStartupError) ||
                resumeCheckPending
              }
              playInBackground={backgroundPlay}
              playWhenInactive={backgroundPlay}
              ignoreSilentSwitch="ignore"
              repeat={!abActive && (player?.loop ?? false)}
              rate={holdSpeedActive ? 2 : speed}
              volume={player?.volume ?? 1}
              muted={player?.muted ?? false}
              viewType={decoderViewType}
              selectedAudioTrack={selectedAudioTrackSource}
              bufferConfig={VIDEO_BUFFER_CONFIG}
              onBuffer={({ isBuffering }) => {
                if (!isCurrentPlaybackSession()) return;
                pip.onBuffering(isBuffering);
                setIsBuffering(isBuffering);
              }}
              onPictureInPictureStatusChanged={({ isActive }) => {
                if (isCurrentPlaybackSession()) pip.onStatus(isActive);
              }}
              onPictureInPictureRejected={() => {
                if (isCurrentPlaybackSession()) pip.onEntryRejected();
              }}
              onPlaybackStateChanged={({ isPlaying: nativePlaying }) => {
                if (isCurrentPlaybackSession()) pip.onPlaying(nativePlaying);
              }}
              onLoadStart={() => {
                if (!isCurrentPlaybackSession()) return;
                logVideoLoadEvent("loadStart");
                setIsBuffering(true);
              }}
              onReadyForDisplay={() => {
                if (!isCurrentPlaybackSession()) return;
                setPipReadySession(trackSheetSession);
                setIsBuffering(false);
              }}
              onProgress={(data) => {
                if (!isCurrentPlaybackSession()) return;
                if (data.currentTime > 0) {
                  if (advancingQueue.current) advancingQueue.current = false;
                  if (videoId) failedQueueIds.current.delete(videoId);
                }
                try {
                  const shim = playerRef.current as any;
                  if (shim) {
                    shim._setCurrentTime?.(data.currentTime);
                    shim._setDuration?.(data.seekableDuration);
                  }
                  if (
                    pendingSeekAbsoluteRef.current !== null &&
                    Math.abs(data.currentTime - pendingSeekAbsoluteRef.current) < 0.75
                  ) {
                    pendingSeekAbsoluteRef.current = null;
                  }
                  const range = abRepeatRef.current;
                  if (range?.b != null && range.session === trackSheetSession &&
                      AppState.currentState === "active" && playerRef.current?.playing &&
                      !isScrubbingRef.current && gestureRef.current.mode !== "seek" &&
                      Number.isFinite(data.currentTime)) {
                    const jump = abJumpRef.current;
                    if (data.currentTime < range.b) {
                      if (data.currentTime <= range.a + 0.75) jump.attempts = 0;
                    } else if (Date.now() - jump.lastJump >= 1200) {
                      if (jump.attempts >= 3) {
                        updateAbRepeat(null);
                        showHud("seek", "A–B repeat stopped: seek not confirmed", 0.1);
                      } else {
                        jump.lastJump = Date.now();
                        jump.attempts += 1;
                        pendingSeekAbsoluteRef.current = range.a;
                        playerRef.current.currentTime = range.a;
                        setPosition(range.a);
                      }
                    }
                  }
                } catch (e) {
                  console.error("Progress update failed:", e);
                }
              }}
              onSeek={(data) => {
                if (!isCurrentPlaybackSession()) return;
                const seekTime = Number(data.currentTime ?? data.seekTime);
                const pending = pendingSeekAbsoluteRef.current;
                if (!Number.isFinite(seekTime) || (pending !== null && Math.abs(seekTime - pending) >= 0.75)) return;
                const shim = playerRef.current as any;
                shim?._setCurrentTime?.(seekTime);
                pendingSeekAbsoluteRef.current = null;
              }}
              onError={(error) => {
                if (!isCurrentPlaybackSession()) return;
                if (streamVideo) {
                  failStream("The stream could not be played. Check the link and connection, then try again.");
                  return;
                }
                const recovery = useLibVlc && ownsPictureInPictureBackground(trackSheetSession) ? "terminal" : recover();
                if (recovery === "ignored") return;
                if (settings.playbackDiagnostics) {
                  const outcome = recovery === "software" ? "retry-software" :
                    recovery === "media3" ? "retry-media3" : "failed";
                  recordPlaybackDiagnostic(useLibVlc ? "libvlc" : "media3", outcome);
                }
                L.error('playback error', { id: videoId, error });
                if (recovery === "software" || recovery === "media3") {
                  const position = playerRef.current?.currentTime ?? 0;
                  pendingSeekAbsoluteRef.current = Number.isFinite(position) ? Math.max(0, position) : 0;
                  playbackErrorHandledVideoId.current = null;
                  setPlaybackStartupError(null);
                  setIsBuffering(true);
                  if (recovery === "software") {
                    showHud("seek", "Switching to software decoder", 0.1);
                  } else {
                    showHud("seek", "Switching to Media3", 0.1);
                  }
                  return;
                }
                if (videoId && playbackErrorHandledVideoId.current === videoId) return;
                playbackErrorHandledVideoId.current = videoId ?? null;
                try {
                  player.pause();
                } catch {
                  // Ignore player teardown races.
                }
                setIsPlaying(false);
                setPlaybackStartupError(useLibVlc
                  ? "libVLC could not play this file. Try opening it with Media3."
                  : "This media could not be played. Try rescanning the library or removing the unavailable item.");
                showHud("seek", "Cannot play this file", 0.1);
              }}
              onEnd={() => {
                if (!isCurrentPlaybackSession()) return;
                if (abRepeatRef.current?.b != null && abRepeatRef.current.session === trackSheetSession) {
                  updateAbRepeat(null);
                  completionHandledVideoId.current = videoId ?? null;
                  playerRef.current?.pause();
                  setIsPlaying(false);
                  showHud("seek", "A–B repeat stopped at end of media", 0.1);
                  return;
                }
                if (loopMode === "one" || (loopMode === "all" && videoQueueRef.current.length <= 1)) return;
                completeQueuedVideo();
              }}
              onLoad={(data) => {
                if (!isCurrentPlaybackSession()) return;
                stopStreamStartupTimer();
                try {
                  logVideoLoadEvent("loaded", {
                    duration: data.duration,
                    naturalSize: data.naturalSize,
                    audioTracks: data.audioTracks?.length ?? 0,
                  });
                  if (settings.playbackDiagnostics) {
                    const tracks = data.videoTracks;
                    const reportedCodec = (tracks?.find(track => track.selected) ?? tracks?.[0])?.codecs;
                    recordPlaybackDiagnostic(useLibVlc ? "libvlc" : "media3", "loaded", reportedCodec);
                  }
                  const shim = playerRef.current as any;
                  if (shim) {
                    shim._setDuration?.(data.duration);
                  }
                  setDuration(data.duration);
                  setSourceDuration(data.duration);
                  if (videoId && !streamVideo && data.duration > 0) {
                    const playableDuration = getPlayableDuration(video, data.duration);
                    if (Math.abs((video?.duration ?? 0) - playableDuration) > 1) {
                      void updateMediaDuration(videoId, playableDuration);
                    }
                  }
                  if (pendingSeekAbsoluteRef.current !== null) {
                    requestAnimationFrame(() => {
                      if (!isCurrentPlaybackSession()) return;
                      const pendingSeek = pendingSeekAbsoluteRef.current;
                      if (pendingSeek === null) return;
                      try {
                        if (playerRef.current) playerRef.current.currentTime = pendingSeek;
                      } catch (error) {
                        console.warn("Pending seek retry failed:", error);
                      }
                    });
                  }
                  if (!useLibVlc) {
                    setSubtitleMetadata({ session: trackSheetSession, tracks: data.textTracks ?? [] });
                  }
                  const nextAudioTracks = data.audioTracks ?? [];
                  setAudioTracks(nextAudioTracks);
                  const selectedTrack = nextAudioTracks.find((track) => track.selected);
                  setSelectedAudioTrackIndex((current) =>
                    current !== null && nextAudioTracks.some((track) => track.index === current)
                      ? current
                      : selectedTrack?.index ?? null
                  );

                  // Auto-detect orientation based on video dimensions
                  if (data.naturalSize) {
                    const { width, height } = data.naturalSize;
                    if (
                      Number.isFinite(width) &&
                      Number.isFinite(height) &&
                      width > 0 &&
                      height > 0
                    ) {
                      setVideoNaturalSize({ width, height });
                      if (videoId && !streamVideo && !isAudioMode && (video?.videoWidth !== width || video?.videoHeight !== height)) {
                        void saveVideoDimensions(videoId, width, height).catch(error => console.warn("Video metadata save failed", error));
                      }
                    }
                  }
                } catch (e) {
                  console.error("Video load failed:", e);
                }
              }}
              onAudioTracks={(data) => {
                if (!isCurrentPlaybackSession()) return;
                const nextAudioTracks = data.audioTracks ?? [];
                setAudioTracks(nextAudioTracks);
                const selectedTrack = nextAudioTracks.find((track) => track.selected);
                setSelectedAudioTrackIndex((current) =>
                  current !== null && nextAudioTracks.some((track) => track.index === current)
                    ? current
                    : selectedTrack?.index ?? null
                );
              }}
            /> : null}
          </ReAnimated.View>
          {/* Native device brightness handles dimming entirely */}
        </View>
        {isAudioMode ? (
          <View pointerEvents="none" style={styles.audioModeCanvas}>
            <View style={styles.audioModeGlow} />
            <View style={styles.audioModeHero}>
              <View style={styles.audioModeDisc}>
                <View style={styles.audioModeDiscInner}>
                  <Feather name="music" size={42} color="#D8EAFF" />
                </View>
              </View>
              <Text style={styles.audioModeEyebrow}>Audio Player</Text>
              <Text style={styles.audioModeTitle} numberOfLines={2}>
                {video.title}
              </Text>
              <Text style={styles.audioModeMeta} numberOfLines={1}>
                {video.folder || "Unknown folder"} | {formatDuration(video.duration || duration)}
              </Text>
            </View>
            <View style={styles.audioWaveRow}>
              {Array.from({ length: 22 }).map((_, index) => (
                <View
                  key={index}
                  style={[
                    styles.audioWaveBar,
                    {
                      height: 16 + ((index * 11) % 48),
                      opacity: 0.28 + ((index % 6) * 0.1),
                    },
                  ]}
                />
              ))}
            </View>
          </View>
        ) : null}
      </View>
      </PlayerGestureLayer>



      {isPreparingPlayback || playbackStartupError ? (
        <View pointerEvents="box-none" style={styles.playerStateOverlay}>
          <View style={styles.playerStateCard}>
            <FastImage source={APP_ICON_SOURCE as any} style={styles.playerStateIcon} />
            <Text style={styles.playerStateTitle}>
              {playbackStartupError ? "Playback unavailable" : "Preparing media"}
            </Text>
            <Text style={styles.playerStateMessage}>
              {playbackStartupError ?? "Checking this library item before opening the player."}
            </Text>
            {streamVideo && playbackStartupError ? (
              <Pressable
                accessibilityRole="button"
                style={styles.playerStateButton}
                onPress={() => {
                  setStreamAttempt(attempt => attempt + 1);
                  setPlaybackStartupError(null);
                  setIsBuffering(true);
                  pendingSeekAbsoluteRef.current = null;
                  setPosition(0);
                  playerRef.current?.play();
                  setIsPlaying(true);
                }}
              >
                <Text style={styles.playerStateButtonText}>Retry stream</Text>
              </Pressable>
            ) : null}
            {playbackStartupError && useLibVlc && validatedPlaybackUri && playbackErrorHandledVideoId.current === videoId ? (
              <Pressable
                accessibilityRole="button"
                style={styles.playerStateButton}
                onPress={() => {
                  pendingSeekAbsoluteRef.current = playerRef.current?.currentTime ?? 0;
                  playbackErrorHandledVideoId.current = null;
                  forceMedia3();
                  setPlaybackStartupError(null);
                  setIsPlaying(true);
                }}
              >
                <Text style={styles.playerStateButtonText}>Try Media3</Text>
              </Pressable>
            ) : null}
            {recoveryQueueTarget && autoPlayCountdown === null ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (videoId) failedQueueIds.current.add(videoId);
                  handleNavigateToVideo(recoveryQueueTarget, "next", true);
                }}
                style={styles.playerStateButton}
              >
                <Text style={styles.playerStateButtonText}>Skip to next video</Text>
              </Pressable>
            ) : null}
            {playbackStartupError ? (
              <Pressable
                onPress={() => navigation.goBack()}
                style={({ pressed }) => [
                  styles.playerStateButton,
                  pressed ? styles.playerStateButtonPressed : null,
                ]}
              >
                <Text style={styles.playerStateButtonText}>Go Back</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {resumePrompt ? (
        <View style={styles.resumePromptOverlay} pointerEvents="box-none">
          <View style={styles.resumePromptStrip}>
            <View style={styles.resumePromptInfo}>
              <Text style={styles.resumePromptLabel}>Resume from</Text>
              <Text style={styles.resumePromptTime} numberOfLines={1}>
                {formatDuration(resumePrompt.position)}
                {resumePrompt.duration > 0 ? ` / ${formatDuration(resumePrompt.duration)}` : ""}
              </Text>
            </View>
            <Pressable
              onPress={() => void handleResumeChoice("startOver")}
              style={({ pressed }) => [styles.resumeStartOverBtn, pressed && styles.resumeBtnPressed]}
            >
              <Text style={styles.resumeStartOverText}>Start Over</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {nightMode ? <View pointerEvents="none" style={styles.nightOverlay} /> : null}

      {/* Lock indicator — visible at all times when screen is locked so user can unlock */}
      {/* Seek / Zoom HUD - centered message without a background card */}
      {gestureHud && (gestureHud.mode === "seek" || gestureHud.mode === "zoom") ? (
        <ReAnimated.View pointerEvents="none" style={[styles.hudWrap, seekHudAnimStyle]}>
          <View style={styles.hud}>
            <View style={styles.hudIconRow}>
              <Feather
                name={
                  gestureHud.mode === "zoom"
                    ? "zoom-in"
                    : (gestureHud.direction ?? (gestureHud.progress >= 0.5 ? "forward" : "rewind")) === "forward"
                      ? "fast-forward"
                      : "rewind"
                }
                size={22}
                color={
                  gestureHud.mode === "zoom"
                    ? "#A78BFA"
                    : (gestureHud.direction ?? (gestureHud.progress >= 0.5 ? "forward" : "rewind")) === "forward"
                      ? "#60A5FA"
                      : "#F87171"
                }
              />
              <Text style={styles.hudTitle}>
                {gestureHud.mode === "zoom"
                  ? "ZOOM"
                  : (gestureHud.direction ?? (gestureHud.progress >= 0.5 ? "forward" : "rewind")) === "forward"
                    ? "FORWARD"
                    : "REWIND"}
              </Text>
            </View>
            <Text style={styles.hudLabel}>{gestureHud.label}</Text>
            <View style={styles.hudTrack}>
              <LinearGradient
                colors={
                  gestureHud.mode === "zoom"
                    ? ["#7C3AED", "#A78BFA"]
                    : (gestureHud.direction ?? (gestureHud.progress >= 0.5 ? "forward" : "rewind")) === "forward"
                      ? ["#1D4ED8", "#60A5FA"]
                      : ["#991B1B", "#F87171"]
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.hudFill, { width: `${gestureHud.progress * 100}%` as const }]}
              />
            </View>
          </View>
        </ReAnimated.View>
      ) : null}

      {/* VLC-style brightness panel — left side */}
      {sideGestureMessage ? (
        <ReAnimated.View
          pointerEvents="none"
          style={[styles.sideGestureMessageWrap, sideGestureMessageAnimStyle]}
        >
          <Text
            style={[
              styles.sideGestureMessageText,
              sideGestureMessage.tone === "brightness" ? styles.sideGestureMessageBrightness : null,
            ]}
          >
            {sideGestureMessage.label}
          </Text>
        </ReAnimated.View>
      ) : null}

      <ReAnimated.View pointerEvents="none" style={[styles.vlcPanel, styles.vlcPanelLeft, brightnessHudAnimStyle]}>
        <View style={styles.vlcContent}>
          {/* Direction indicator */}
          <View style={styles.vlcDirectionRow}>
            <Feather
              name={brightnessDirection === 'up' ? "arrow-up" : brightnessDirection === 'down' ? "arrow-down" : "minus"}
              size={14}
              color={brightnessDirection ? "rgba(253,230,138,0.9)" : "rgba(255,255,255,0.2)"}
            />
          </View>
          {/* Icon */}
          <Feather
            name={brightnessHudPercent <= 10 ? "moon" : "sun"}
            size={28}
            color={brightnessHudPercent <= 10 ? "rgba(253,230,138,0.38)" : "#FDE68A"}
          />
          {/* Vertical bar */}
          <View style={styles.vlcBarTrack}>
            <LinearGradient
              colors={["#78350F", "#D97706", "#FDE68A"]}
              start={{ x: 0, y: 1 }}
              end={{ x: 0, y: 0 }}
              style={[styles.vlcBarFill, { height: `${brightnessHudPercent}%` as any }]}
            />
            {[0.25, 0.5, 0.75].map(t => (
              <View key={t} style={[styles.vlcBarTick, { bottom: `${t * 100}%` as any }]} />
            ))}
          </View>
        </View>
      </ReAnimated.View>

      {/* VLC-style volume panel — right side */}
      <ReAnimated.View pointerEvents="none" style={[styles.vlcPanel, styles.vlcPanelRight, volumeHudAnimStyle]}>
        <View style={styles.vlcContent}>
          {/* Direction indicator */}
          <View style={styles.vlcDirectionRow}>
            <Feather
              name={volumeDirection === 'up' ? "arrow-up" : volumeDirection === 'down' ? "arrow-down" : "minus"}
              size={14}
              color={volumeDirection ? "rgba(147,197,253,0.9)" : "rgba(255,255,255,0.2)"}
            />
          </View>
          {/* Icon */}
          <Feather
            name={volumeHudPercent <= 1 ? "volume-x" : volumeHudPercent < 40 ? "volume-1" : "volume-2"}
            size={28}
            color={volumeHudPercent <= 1 ? "rgba(147,197,253,0.3)" : "#93C5FD"}
          />
          {/* Vertical bar */}
          <View style={styles.vlcBarTrack}>
            <LinearGradient
              colors={["#1E3A8A", "#2563EB", "#93C5FD"]}
              start={{ x: 0, y: 1 }}
              end={{ x: 0, y: 0 }}
              style={[styles.vlcBarFill, { height: `${volumeHudPercent}%` as any }]}
            />
            {[0.25, 0.5, 0.75].map(t => (
              <View key={t} style={[styles.vlcBarTick, { bottom: `${t * 100}%` as any }]} />
            ))}
          </View>
        </View>
      </ReAnimated.View>

      {transitionMeta ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.transitionBanner,
            {
              opacity: transitionOpacity,
              transform: [{ translateX: transitionTranslateX }],
            },
          ]}
        >
          <Text style={styles.transitionLabel}>
            {transitionMeta.direction === "next" ? "Next" : "Previous"}
          </Text>
          <Text style={styles.transitionTitle} numberOfLines={1}>
            {transitionMeta.title}
          </Text>
        </Animated.View>
      ) : null}

      {screenshotPreview ? (
        <View pointerEvents="none" style={styles.screenshotToastWrap}>
          <View style={styles.screenshotToast}>
            <Text style={styles.screenshotToastTitle}>Shot</Text>
            <FastImage source={{ uri: (screenshotPreview as any)?.uri ?? '' }} style={styles.screenshotToastImage} />
            <Text style={styles.screenshotToastHint}>Preview hides in 3s</Text>
          </View>
        </View>
      ) : null}

      {utilityRailExpanded && !isLocked && queueVideos.length > 0 ? (
        <View
          style={[
            styles.upNextWrap,
            isLandscapeLayout ? styles.upNextWrapSide : styles.upNextWrapBottom,
          ]}
        >
          <View style={styles.upNextCard}>
            <View style={styles.upNextHeader}>
              <Text style={styles.upNextTitle}>Queue</Text>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Queue autoplay"
                accessibilityState={{ checked: autoAdvanceEnabled }}
                onPress={() => {
                  if (autoAdvanceEnabled) handleCancelAutoPlay();
                  void updateSettings({ videoAutoAdvance: !autoAdvanceEnabled });
                }}
                style={styles.queueAutoplayButton}
              >
                <Text style={styles.upNextCount}>Autoplay {autoAdvanceEnabled ? "on" : "off"}</Text>
              </Pressable>
            </View>
            <FlatList
              ref={queueListRef}
              data={queueVideos}
              keyExtractor={(item) => item.id}
              renderItem={renderUpNextItem}
              style={[
                styles.upNextScroll,
                isLandscapeLayout ? styles.upNextScrollLandscape : null,
              ]}
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              windowSize={5}
              scrollEnabled={!isLandscapeLayout}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.upNextList}
              onEndReached={() => {
                if (!canLoadMoreUpNext) return;
                setUpNextVisibleCount((current) =>
                  Math.min(portraitUpNextTotalCount, current + UP_NEXT_PAGE_SIZE)
                );
              }}
              onEndReachedThreshold={0.35}
              getItemLayout={(_, index) => ({
                length: QUEUE_ITEM_LAYOUT_HEIGHT,
                offset: (QUEUE_ITEM_LAYOUT_HEIGHT + UP_NEXT_SEPARATOR_HEIGHT) * index,
                index,
              })}
              ItemSeparatorComponent={() => <View style={styles.upNextSeparator} />}
              onScrollToIndexFailed={(info) => {
                queueListRef.current?.scrollToOffset({
                  offset: QUEUE_ITEM_LAYOUT_HEIGHT * info.index,
                  animated: false,
                });
              }}
            />
            {isLandscapeLayout ? (
              <View style={styles.upNextPager}>
                <Pressable
                  onPress={handleScrollUpNextPrev}
                  disabled={!canScrollUpNextPrev}
                  style={({ pressed }) => [
                    styles.upNextPagerBtn,
                    !canScrollUpNextPrev ? styles.upNextPagerBtnDisabled : null,
                    pressed && canScrollUpNextPrev
                      ? styles.upNextPagerBtnPressed
                      : null,
                  ]}
                >
                  <Feather
                    name="chevron-up"
                    size={16}
                    color={canScrollUpNextPrev ? "#EAF6FF" : "rgba(234,246,255,0.35)"}
                  />
                  <Text
                    style={[
                      styles.upNextPagerBtnText,
                      !canScrollUpNextPrev ? styles.upNextPagerBtnTextDisabled : null,
                    ]}
                  >
                    Previous
                  </Text>
                </Pressable>
                <Text style={styles.upNextPagerText}>
                  {landscapeUpNextPageCount > 0
                    ? `${activeUpNextLandscapePage + 1}/${landscapeUpNextPageCount}`
                    : "0/0"}
                </Text>
                <Pressable
                  onPress={handleScrollUpNextNext}
                  disabled={!canScrollUpNextNext}
                  style={({ pressed }) => [
                    styles.upNextPagerBtn,
                    !canScrollUpNextNext ? styles.upNextPagerBtnDisabled : null,
                    pressed && canScrollUpNextNext
                      ? styles.upNextPagerBtnPressed
                      : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.upNextPagerBtnText,
                      !canScrollUpNextNext ? styles.upNextPagerBtnTextDisabled : null,
                    ]}
                  >
                    Next
                  </Text>
                  <Feather
                    name="chevron-down"
                    size={16}
                    color={canScrollUpNextNext ? "#EAF6FF" : "rgba(234,246,255,0.35)"}
                  />
                </Pressable>
              </View>
            ) : null}
            <Pressable
              onPress={handleHideUpNext}
              style={({ pressed }) => [
                styles.upNextActionBtn,
                pressed ? styles.upNextActionBtnPressed : null,
              ]}
            >
              <Feather name="chevrons-down" size={18} color="#EAF6FF" />
              <Text style={styles.upNextActionText}>Hide Up Next</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {showCenterInfoPanel ? (
        <View pointerEvents="box-none" style={styles.centerPanelWrap}>
          <View style={[styles.infoPanel, styles.infoPanelCentered]}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.infoScrollContent}
            >
              <View style={styles.infoHero}>
                <Text style={styles.infoEyebrow}>
                  {isAudioMode ? "Now Playing" : "Now Watching"}
                </Text>
                <Text style={styles.infoTitle} numberOfLines={2}>
                  {video.title}
                </Text>
                <Text style={styles.infoSubtitle}>
                  {progressPercent}
                  {nextVideo ? `  |  Up next: ${nextVideo.title}` : ""}
                </Text>
              </View>

              <View style={styles.infoSection}>
                <Text style={styles.infoSectionTitle}>Properties</Text>
                <View style={styles.infoGrid}>
                  {detailItems.map((item) => (
                    <View key={item.label} style={styles.infoCard}>
                      <Text style={styles.infoCardLabel}>{item.label}</Text>
                      <Text style={styles.infoCardValue} numberOfLines={2}>
                        {item.value}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={styles.infoSection}>
                <Text style={styles.infoSectionTitle}>Current Modes</Text>
                <View style={styles.infoChipWrap}>
                  {featureChips.map((chip) => (
                    <View key={chip} style={styles.infoChip}>
                      <Text style={styles.infoChipText}>{chip}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      ) : null}

      {showTrimPanel ? (
        <View pointerEvents="box-none" style={styles.centerPanelWrap}>
          <View style={[styles.infoPanel, styles.trimPanel]}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.infoScrollContent}
            >
              <View style={styles.infoHero}>
                <Text style={styles.infoEyebrow}>Trim Clip</Text>
                <Text style={styles.infoTitle} numberOfLines={2}>
                  {video.title}
                </Text>
                <Text style={styles.infoSubtitle}>
                  {formatDuration(trimStart)} to {formatDuration(trimEnd)}  |  {formatDuration(trimLength)}
                </Text>
              </View>

              <View style={styles.infoSection}>
                <Text style={styles.infoSectionTitle}>Clip Name</Text>
                <TextInput
                  value={trimTitle}
                  onChangeText={setTrimTitle}
                  placeholder="Save clip name"
                  placeholderTextColor="rgba(214,232,255,0.45)"
                  style={styles.trimTitleInput}
                />
              </View>

              <View style={styles.infoSection}>
                <Text style={styles.infoSectionTitle}>Quick Marks</Text>
                <View style={styles.trimActionGrid}>
                  <Pressable
                    onPress={handleMarkTrimStart}
                    style={({ pressed }) => [
                      styles.trimActionBtn,
                      pressed ? styles.trimActionBtnPressed : null,
                    ]}
                  >
                    <Text style={styles.trimActionTitle}>Mark Start</Text>
                    <Text style={styles.trimActionMeta}>{formatDuration(position)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleMarkTrimEnd}
                    style={({ pressed }) => [
                      styles.trimActionBtn,
                      pressed ? styles.trimActionBtnPressed : null,
                    ]}
                  >
                    <Text style={styles.trimActionTitle}>Mark End</Text>
                    <Text style={styles.trimActionMeta}>{formatDuration(position)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handlePreviewTrimStart}
                    style={({ pressed }) => [
                      styles.trimActionBtn,
                      pressed ? styles.trimActionBtnPressed : null,
                    ]}
                  >
                    <Text style={styles.trimActionTitle}>Preview In</Text>
                    <Text style={styles.trimActionMeta}>{formatDuration(trimStart)}</Text>
                  </Pressable>
                  <Pressable
                    onPress={handlePreviewTrimEnd}
                    style={({ pressed }) => [
                      styles.trimActionBtn,
                      pressed ? styles.trimActionBtnPressed : null,
                    ]}
                  >
                    <Text style={styles.trimActionTitle}>Preview Out</Text>
                    <Text style={styles.trimActionMeta}>{formatDuration(trimEnd)}</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.trimFooter}>
                <Pressable
                  onPress={handleResetTrim}
                  style={({ pressed }) => [
                    styles.trimSecondaryBtn,
                    pressed ? styles.trimSecondaryBtnPressed : null,
                  ]}
                >
                  <Text style={styles.trimSecondaryBtnText}>Reset</Text>
                </Pressable>
                <Pressable
                  onPress={() => setTrimPanelVisible(false)}
                  style={({ pressed }) => [
                    styles.trimSecondaryBtn,
                    pressed ? styles.trimSecondaryBtnPressed : null,
                  ]}
                >
                  <Text style={styles.trimSecondaryBtnText}>Close</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleSaveTrim()}
                  style={({ pressed }) => [
                    styles.trimPrimaryBtn,
                    pressed ? styles.trimPrimaryBtnPressed : null,
                    isSavingTrim ? styles.trimPrimaryBtnDisabled : null,
                  ]}
                  disabled={isSavingTrim}
                >
                  <Text style={styles.trimPrimaryBtnText}>
                    {isSavingTrim ? "Saving..." : "Save Clip"}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      ) : null}

      <VideoToAudioModal
        visible={audioConversionVisible}
        title={video.title}
        format={audioConversionFormat}
        progress={audioConversionProgress}
        elapsedSeconds={audioConversionElapsed}
        busy={isConvertingAudio}
        onFormatChange={setAudioConversionFormat}
        onConvert={() => void handleConvertAudio()}
        onCancel={handleCancelAudioConversion}
      />

      {activeTrackSheet === "subtitles" && !capabilities.subtitles ? (
        <PlayerControlSheet
          visible
          title="Subtitles"
          onClose={() => setTrackSheet(null)}
          actions={[
            ...(!useLibVlc ? [{ key: "auto", section: "Subtitle tracks", title: "System default", active: subtitleTrack === undefined, onPress: () => chooseSubtitle() }] : []),
            { key: "off", section: "Subtitle tracks", title: "Off", active: subtitleTrack === -1, onPress: () => chooseSubtitle(-1) },
            ...(subtitleTracks.length ? [] : [{ key: "empty", section: "Subtitle tracks", title: "No embedded tracks reported", disabled: true, onPress: () => undefined }]),
            ...subtitleTracks.map((track, index) => {
              const available = useLibVlc || getMedia3SubtitleSelector(subtitleTracks, track.index) !== null;
              return {
                key: String(track.index),
                section: "Subtitle tracks",
                title: track.title || `Subtitle ${index + 1}`,
                active: subtitleTrack === track.index,
                disabled: !available,
                value: !available ? "No unique label or language reported" : track.language,
                onPress: () => chooseSubtitle(track.index),
              };
            }),
            { key: "open", section: "External subtitles", title: "Open subtitle file", value: useLibVlc
              ? externalSubtitle?.uri === validatedPlaybackUri ? externalSubtitle.name : "Choose a file from your device"
              : "Available with LibVLC", disabled: !useLibVlc, onPress: () => void importSubtitle() },
            ...(useLibVlc && canFindSubtitleSidecar(validatedPlaybackUri) ? [{ key: "find", section: "External subtitles", title: "Find matching subtitle", onPress: () => void importSubtitle(true) }] : []),
            ...(useLibVlc ? [
              { key: "delay", section: "Synchronization", title: "Requested offset", value: `${subtitleDelayMs > 0 ? "+" : ""}${(subtitleDelayMs / 1000).toFixed(2)} s${subtitleDelayRejected ? " · Not accepted by decoder" : ""}`, disabled: true, onPress: () => undefined },
              { key: "earlier", section: "Synchronization", title: "Show earlier · −0.25 s", disabled: subtitleDelayMs <= -10000, onPress: () => adjustSubtitleDelay(subtitleDelayMs - 250) },
              { key: "later", section: "Synchronization", title: "Show later · +0.25 s", disabled: subtitleDelayMs >= 10000, onPress: () => adjustSubtitleDelay(subtitleDelayMs + 250) },
              { key: "reset-delay", section: "Synchronization", title: "Reset offset", onPress: () => adjustSubtitleDelay(0) },
            ] : [{ key: "delay", section: "Synchronization", title: "Subtitle offset", value: capabilities.synchronization ?? undefined, disabled: true, onPress: () => undefined }]),
          ]}
        />
      ) : null}

      {activeTrackSheet === "decoder" ? (
        <PlayerControlSheet
          visible
          title="Video decoder"
          onClose={() => setTrackSheet(null)}
          actions={[
            { key: "media3", section: "Playback engine", title: "Media3", value: "Automatic decoder selection", active: !useLibVlc, onPress: () => choosePlaybackEngine("media3") },
            { key: "libvlc", section: "Playback engine", title: "LibVLC", value: isVlcVideoAvailable ? undefined : "Unavailable in this build", active: useLibVlc, disabled: !isVlcVideoAvailable, onPress: () => choosePlaybackEngine("libvlc") },
            ...(useLibVlc ? [
              { key: "hwPlus", section: "Decoding", title: "Hardware acceleration", value: softwareFallbackActive ? "Unavailable after recovery; reopen media to retry" : "LibVLC will attempt hardware acceleration", active: !effectiveSoftwareDecoding, disabled: softwareFallbackActive, onPress: () => chooseDecoder("hwPlus") },
              { key: "sw", section: "Decoding", title: "Software decoding", value: softwareFallbackActive ? "Automatic recovery is active" : "CPU decoding", active: effectiveSoftwareDecoding, onPress: () => chooseDecoder("sw") },
            ] : [{ key: "sw", section: "Decoding", title: "Force software decoding", value: "Available with LibVLC", disabled: true, onPress: () => undefined }]),
          ]}
        />
      ) : null}
      {activeTrackSheet === "audio" ? (
        <PlayerControlSheet
          visible
          title="Audio tracks"
          onClose={() => setTrackSheet(null)}
          actions={[
            ...(audioTracks.length ? audioTracks.map(track => ({
            section: "Audio tracks",
            key: String(track.index),
            title: getAudioTrackLabel(track),
            value: [track.language?.toUpperCase(), track.bitrate ? `${Math.round(track.bitrate / 1000)} kbps` : undefined, safeSelectedAudioTrackIndex === track.index ? "Selected" : undefined].filter(Boolean).join(" · ") || undefined,
            active: safeSelectedAudioTrackIndex === track.index,
            onPress: () => chooseAudioTrack(track.index),
          })) : [{ key: "empty", section: "Audio tracks", title: "No audio tracks reported", value: "Tracks may appear when playback loads", disabled: true, onPress: () => undefined }]),
            ...(useLibVlc ? [
              { key: "audio-offset", section: "Audio synchronization", title: "Requested offset", value: `${audioDelayMs > 0 ? "+" : ""}${(audioDelayMs / 1000).toFixed(2)} s${audioDelayRejected ? " · Not accepted by decoder" : ""}`, disabled: true, onPress: () => undefined },
              { key: "audio-earlier", section: "Audio synchronization", title: "Play earlier · −0.10 s", disabled: audioDelayMs <= -10000, onPress: () => adjustAudioDelay(audioDelayMs - 100) },
              { key: "audio-later", section: "Audio synchronization", title: "Play later · +0.10 s", disabled: audioDelayMs >= 10000, onPress: () => adjustAudioDelay(audioDelayMs + 100) },
              { key: "audio-reset", section: "Audio synchronization", title: "Reset offset", disabled: audioDelayMs === 0, onPress: () => adjustAudioDelay(0) },
            ] : [{ key: "audio-sync-unavailable", section: "Audio synchronization", title: "Audio offset unavailable", value: capabilities.synchronization ?? undefined, disabled: true, onPress: () => undefined }]),
          ]}
        />
      ) : null}

      {activeTrackSheet === "chapters" && useLibVlc ? (
        <PlayerControlSheet
          visible
          title="Chapters"
          onClose={() => setTrackSheet(null)}
          actions={chapters.length ? chapters.map(chapter => ({
            key: String(chapter.index),
            title: chapter.title || `Chapter ${chapter.index + 1}`,
            value: formatDuration(chapter.startMs / 1000),
            active: currentChapter?.index === chapter.index,
            onPress: () => {
              if (!isCurrentPlaybackSession() || isLocked || !player || duration <= 0 || chapter.startMs / 1000 >= duration) return;
              updateAbRepeat(null);
              handleSeek(chapter.startMs / 1000);
              setTrackSheet(null);
            },
          })) : [{ key: "empty", title: "No chapters available", disabled: true, onPress: () => undefined }]}
        />
      ) : null}

      {activeTrackSheet === "speed" ? (
        <PlayerControlSheet
          visible
          title="Playback speed"
          onClose={() => setTrackSheet(null)}
          actions={SPEEDS.map(rate => ({
            key: String(rate), title: `${rate}×`, active: speed === rate,
            onPress: () => handleSpeedChange(rate),
          }))}
        >
          <TextInput
            accessibilityLabel="Custom playback speed, 0.5 to 2 times"
            value={speedInput}
            onChangeText={setSpeedInput}
            keyboardType="decimal-pad"
            placeholder="0.50–2.00"
            placeholderTextColor="#ADB7C6"
            style={styles.trimTitleInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: customSpeed === null }}
            disabled={customSpeed === null}
            onPress={() => {
              if (customSpeed !== null) handleSpeedChange(customSpeed);
            }}
            style={styles.playerStateButton}
          >
            <Text style={styles.playerStateButtonText}>Apply custom speed</Text>
          </Pressable>
        </PlayerControlSheet>
      ) : null}

      {activeTrackSheet === "sleep" ? (
        <PlayerControlSheet
          visible
          title="Sleep timer"
          onClose={() => setTrackSheet(null)}
          actions={([15, 30, 45, 60, null] as const).map(minutes => ({
            key: String(minutes), title: minutes === null ? "Off" : `${minutes} minutes`,
            active: minutes === null && sleepTimerRemaining === null,
            onPress: () => {
              if (!isCurrentPlaybackSession()) return;
              handleSetSleepTimer(minutes);
              setTrackSheet(null);
            },
          }))}
        />
      ) : null}

      <VideoPlayerControls
        mediaType={mediaType}
        isPlaying={isPlaying}
        duration={duration}
        seekInterval={tapInterval}
        screenReaderEnabled={screenReaderEnabled}
        position={position}
        speed={speed}
        contentFitMode={contentFitMode}
        utilityRailExpanded={utilityRailExpanded}
        quickActionsExpanded={quickActionsExpanded}
        isLocked={isLocked}
        backgroundPlay={backgroundPlay}
        volume={volume}
        brightness={brightnessLevel}
        onVolumeChange={handleSetVolume}
        onBrightnessChange={handleSetBrightness}
        onPlayPause={handlePlayPause}
        onSeek={handleSeek}
        onScrubbingChange={handleScrubbingChange}
        onSpeedChange={() => openTrackSheet("speed")}
        isMuted={isMuted}
        loopMode={loopMode}
        nightMode={nightMode}
        orientationMode={effectiveOrientationMode}
        decoderMode={actualDecoderLabel}
        resolutionLabel={videoNaturalSize ? `${videoNaturalSize.width} × ${videoNaturalSize.height}` : undefined}
        volumeBoost={volumeBoost}
        audioTrackLabel={audioTrackLabel}
        onToggleMute={handleToggleMute}
        onToggleLoop={handleToggleLoop}
        abStart={currentAb?.a}
        abEnd={currentAb?.b ?? undefined}
        onOpenChapters={chapters.length ? () => openTrackSheet("chapters") : undefined}
        chapterLabel={currentChapter ? currentChapter.title || `Chapter ${currentChapter.index + 1}` : undefined}
        onMarkAbStart={abSupported ? () => markAbPoint("a") : undefined}
        onMarkAbEnd={abSupported && currentAb ? () => markAbPoint("b") : undefined}
        onClearAb={currentAb ? () => updateAbRepeat(null) : undefined}
        onToggleContentFit={handleToggleContentFit}
        fitLabel={FIT_LABELS[contentFitMode]}
        onToggleUtilityRail={handleToggleUtilityRail}
        onToggleQuickActions={handleToggleQuickActions}
        onToggleProperties={handleTogglePropertiesPanel}
        onToggleLockMode={handleToggleLockMode}
        onToggleNightMode={handleToggleNightMode}
        onToggleBackgroundPlay={streamVideo ? undefined : handleToggleBackgroundPlay}
        onCycleOrientation={handleCycleOrientation}
        onCycleDecoderMode={!isAudioMode && !streamVideo && validatedPlaybackUri ? () => openTrackSheet("decoder") : undefined}
        onCycleVolumeBoost={handleCycleVolumeBoost}
        onCycleAudioTrack={validatedPlaybackUri ? () => openTrackSheet("audio") : undefined}
        capabilities={capabilities}
        onPictureInPicture={pipReady ? () => void pip.enter() : undefined}
        pictureInPictureUnavailable={streamVideo ? "Network streams play in the foreground" : !pipAndroidAvailable ? "Requires Android 8 or later" : !pipReady ? "Available once the video is ready" : undefined}
        onOpenSubtitles={!capabilities.subtitles ? () => openTrackSheet("subtitles") : undefined}
        onTrimAction={!isAudioMode && !streamVideo ? handleOpenTrimPanel : undefined}
        onConvertAudioAction={!isAudioMode && !streamVideo ? handleOpenAudioConversion : undefined}
        onScreenshot={streamVideo ? undefined : handleScreenshot}
        trimLabel={video.isClip ? "Trim Again" : "Trim"}
        zoomLabel={zoomScale > 1 ? "Reset zoom" : "Zoom to 2×"}
        onZoomAction={!isAudioMode ? handleZoomAction : undefined}
        onPanZoom={!isAudioMode && zoomScale > 1 ? handlePanZoom : undefined}
        onClose={handleClose}
        onPrev={previousVideo ? handlePrev : undefined}
        onNext={nextVideo || (loopMode === "all" && videoQueue.length > 1) ? handleNext : undefined}
        title={video.title}
        visible={
          controlsVisible &&
          !pip.engaged &&
          !isPreparingPlayback &&
          !playbackStartupError &&
          !(gestureHud?.mode === 'volume' || gestureHud?.mode === 'brightness')
        }
        sleepTimerRemaining={sleepTimerRemaining}
        onOpenSleepTimer={() => openTrackSheet("sleep")}
        seekPreviewPosition={seekPreviewPosition}
        seekPreviewSource={isAudioMode ? undefined : validatedPlaybackUri}
        seekPreviewOffset={clipStartOffset}
        chapters={chapters}
        forcedAspectRatio={forcedAspectRatio}
        onSetAspectRatio={!isAudioMode ? handleSetForcedAspectRatio : undefined}
      />

      {/* MX-style gesture bars — left=brightness, right=volume */}
      {activeGestureMode !== null && !isLocked ? (
        <>
          <VerticalGestureBar
            value={brightnessLevel}
            color="#FBBF24"
            icon="sun"
            side="left"
            onChange={handleSetBrightness}
          />
          <VerticalGestureBar
            value={volume}
            color="#60A5FA"
            icon="volume-2"
            side="right"
            onChange={handleSetVolume}
          />
        </>
      ) : null}

      {/* Continuous play countdown overlay */}
      {autoPlayCountdown !== null && autoplayTarget ? (
        <View pointerEvents="box-none" style={styles.countdownOverlay}>
          <View style={styles.countdownCard}>
            <Text style={styles.countdownLabel}>Playing next in</Text>
            <Text style={styles.countdownNumber}>{autoPlayCountdown}</Text>
            <Text style={styles.countdownTitle} numberOfLines={1}>{autoplayTarget.title}</Text>
            <Pressable
              onPress={() => { handleCancelAutoPlay(); }}
              style={({ pressed }) => [styles.countdownCancelBtn, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.countdownCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Long press 2× speed badge */}
      {holdSpeedActive ? (
        <View pointerEvents="none" style={styles.speedBadge}>
          <Text style={styles.speedBadgeText}>2×</Text>
        </View>
      ) : null}

      {sleepTimerRemaining !== null && (
        <View pointerEvents="none" style={styles.sleepTimerOverlay}>
          <Feather name="moon" size={12} color="#FFC107" />
          <Text style={styles.sleepTimerText}>
            {Math.floor(sleepTimerRemaining / 60)}:{(sleepTimerRemaining % 60).toString().padStart(2, '0')}
          </Text>
        </View>
      )}

      {showUpNextPopup && nextVideo && (
        <Animated.View style={styles.upNextPopup}>
          <View style={styles.upNextPopupContent}>
            <View style={styles.upNextPopupInfo}>
              <Text style={styles.upNextPopupLabel}>Up Next</Text>
              <Text style={styles.upNextPopupTitle} numberOfLines={1}>{nextVideo.title}</Text>
            </View>
            <View style={styles.upNextPopupButtons}>
              <Pressable
                onPress={() => handleSeek(0)}
                style={({ pressed }) => [
                  styles.upNextPopupBtn,
                  styles.upNextPopupBtnRestart,
                  pressed && { opacity: 0.8 }
                ]}
              >
                <Feather name="rotate-ccw" size={16} color="#fff" />
                <Text style={styles.upNextPopupBtnText}>Start Over</Text>
              </Pressable>
              <Pressable
                onPress={handleNext}
                style={({ pressed }) => [
                  styles.upNextPopupBtn,
                  styles.upNextPopupBtnNext,
                  pressed && { opacity: 0.8 }
                ]}
              >
                <Ionicons name="play" size={16} color="#fff" />
                <Text style={styles.upNextPopupBtnText}>Play Now</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      )}
      {/* Gesture HUD rendered inline above — AdaptiveHUD removed to avoid duplicate */}

      {showDiscoveryHints && (
        <View pointerEvents="none" style={styles.discoveryHints}>
          <View style={styles.discoveryHintLeft}>
            <Feather name="sun" size={24} color="rgba(255,255,255,0.4)" />
            <Text style={styles.discoveryHintText}>Brightness</Text>
          </View>
          <View style={styles.discoveryHintRight}>
            <Feather name="volume-2" size={24} color="rgba(255,255,255,0.4)" />
            <Text style={styles.discoveryHintText}>Volume</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  errorContainer: {
    flex: 1,
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
  },
  errorText: {
    color: "#fff",
    fontSize: 18,
    fontFamily: "Inter_500Medium",
  },
  closeBtn: {
    backgroundColor: "#00B4FF",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  closeBtnText: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
  },
  hiddenMediaView: {
    opacity: 0.02,
  },
  videoViewport: {
    overflow: "hidden",
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
  },
  videoFrame: {
    overflow: "hidden",
    backgroundColor: "#000",
  },
  edgeGestureZone: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: `${DOUBLE_TAP_EDGE_RATIO * 100}%`,
  },
  edgeGestureZoneLeft: {
    left: 0,
  },
  edgeGestureZoneRight: {
    right: 0,
  },
  audioModeCanvas: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  audioModeGlow: {
    position: "absolute",
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: "rgba(75,163,255,0.16)",
    shadowColor: "#4BA3FF",
    shadowOpacity: 0.28,
    shadowRadius: 42,
    shadowOffset: { width: 0, height: 10 },
  },
  audioModeHero: {
    width: "100%",
    maxWidth: 380,
    alignItems: "center",
    paddingHorizontal: 22,
    paddingVertical: 28,
    borderRadius: 28,
    backgroundColor: "rgba(8,10,14,0.82)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    gap: 10,
  },
  audioModeDisc: {
    width: 154,
    height: 154,
    borderRadius: 77,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(75,163,255,0.18)",
    borderWidth: 1,
    borderColor: "rgba(127,196,255,0.2)",
  },
  audioModeDiscInner: {
    width: 110,
    height: 110,
    borderRadius: 55,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11,15,24,0.92)",
  },
  audioModeEyebrow: {
    color: "#7FC4FF",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  audioModeTitle: {
    color: "#fff",
    fontSize: 24,
    lineHeight: 30,
    fontFamily: "Inter_700Bold",
    textAlign: "center",
  },
  audioModeMeta: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    textAlign: "center",
  },
  audioWaveRow: {
    position: "absolute",
    left: 28,
    right: 28,
    bottom: 152,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 6,
  },
  audioWaveBar: {
    width: 6,
    borderRadius: 999,
    backgroundColor: "#4BA3FF",
  },
  nightOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.28)",
  },
  lockUnlockBtn: {
    position: "absolute",
    top: 18,
    alignSelf: "center",
    left: "50%",
    transform: [{ translateX: -44 }],
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.62)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  lockUnlockLabel: {
    color: "rgba(255,255,255,0.75)",
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.4,
  },
  playerStateOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  playerStateCard: {
    width: "100%",
    maxWidth: 320,
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 22,
    borderRadius: 24,
    backgroundColor: "rgba(8,10,14,0.88)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  playerStateIcon: {
    width: 58,
    height: 58,
    borderRadius: 14,
    marginBottom: 2,
  },
  playerStateTitle: {
    color: "#fff",
    fontSize: 16,
    fontFamily: "Inter_700Bold",
    textAlign: "center",
  },
  playerStateMessage: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 12,
    lineHeight: 17,
    fontFamily: "Inter_500Medium",
    textAlign: "center",
  },
  playerStateButton: {
    marginTop: 6,
    minHeight: 40,
    paddingHorizontal: 18,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2594FF",
  },
  playerStateButtonPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.98 }],
  },
  playerStateButtonText: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
  },
  resumePromptOverlay: {
    position: "absolute",
    right: 20,
    bottom: 100,
    zIndex: 6,
    width: 240,
  },
  resumePromptStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    backgroundColor: "rgba(10,12,18,0.95)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
  },
  resumePromptInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  resumePromptLabel: {
    color: "#7FC4FF",
    fontSize: 10,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
  },
  resumePromptTime: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },
  resumeStartOverBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  resumeStartOverText: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
  },
  resumeBtnPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.96 }],
  },
  resumeCountdownTrack: {
    height: 3,
    backgroundColor: "rgba(255,255,255,0.15)",
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  resumeCountdownFill: {
    height: "100%",
    backgroundColor: "#2594FF",
    borderBottomLeftRadius: 14,
  },
  hudWrap: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 80,
  },
  hud: {
    minWidth: 190,
    maxWidth: 300,
    width: "68%",
    alignItems: "center",
    gap: 8,
  },
  hudIconRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  hudTitle: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 1.2,
    textShadowColor: "rgba(0,0,0,0.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  hudLabel: {
    color: "#fff",
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    textAlign: "center",
    textShadowColor: "rgba(0,0,0,0.9)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  hudTrack: {
    width: "100%",
    height: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
    overflow: "hidden",
  },
  hudFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#4BA3FF",
  },
  sideGestureMessageWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "48%",
    alignItems: "center",
    zIndex: 4,
  },
  sideGestureMessageText: {
    color: "#93C5FD",
    fontSize: 28,
    fontFamily: "Inter_700Bold",
    letterSpacing: 0,
    textShadowColor: "rgba(0,0,0,0.72)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  sideGestureMessageBrightness: {
    color: "#FDE68A",
  },
  // VLC-style full-height side gesture panels
  vlcPanel: {
    position: "absolute",
    top: "24%",
    bottom: "24%",
    width: 78,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 3,
  },
  vlcPanelLeft: {
    left: 10,
  },
  vlcPanelRight: {
    right: 10,
  },
  vlcContent: {
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
  },
  vlcDirectionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  vlcDirectionLabel: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0,
  },
  vlcDirectionLabelActive: {
    color: "rgba(255,255,255,0.82)",
  },
  vlcBarTrack: {
    width: 8,
    height: 132,
    borderRadius: 999,
    backgroundColor: "rgba(0,0,0,0.32)",
    justifyContent: "flex-end",
    position: "relative",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.24)",
  },
  vlcBarFill: {
    width: "100%",
    borderRadius: 999,
    minHeight: 8,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.38,
    shadowRadius: 3,
  },
  vlcBarTick: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  vlcValue: {
    color: "#93C5FD",
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    letterSpacing: 0,
  },
  vlcValueBrightness: {
    color: "#FDE68A",
  },
  vlcUnit: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0,
  },
  transitionBanner: {
    position: "absolute",
    top: "18%",
    alignSelf: "center",
    borderRadius: 22,
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: "rgba(0,0,0,0.7)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    minWidth: 220,
    maxWidth: "82%",
  },
  transitionLabel: {
    color: "#7FC4FF",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 6,
  },
  transitionTitle: {
    color: "#fff",
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
  },
  screenshotToastWrap: {
    position: "absolute",
    top: "18%",
    right: 16,
    alignItems: "flex-end",
  },
  screenshotToast: {
    width: 180,
    borderRadius: 20,
    backgroundColor: "rgba(10,12,18,0.92)",
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  screenshotToastTitle: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  screenshotToastImage: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: 14,
    backgroundColor: "#111",
  },
  screenshotToastHint: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 11,
    fontFamily: "Inter_400Regular",
  },
  upNextWrap: {
    position: "absolute",
    zIndex: 3,
  },
  upNextWrapSide: {
    top: "50%",
    right: 16,
    maxHeight: "58%",
    transform: [{ translateY: -180 }],
    width: 280,
  },
  upNextWrapBottom: {
    top: 92,
    left: 16,
    right: 16,
    bottom: 183,
  },
  upNextCard: {
    flex: 1,
    borderRadius: 24,
    backgroundColor: "rgba(8,10,14,0.86)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    padding: 14,
    gap: 10,
  },
  upNextHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  upNextTitle: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  upNextCount: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.7,
  },
  upNextScroll: {
    flex: 1,
    minHeight: 0,
  },
  upNextScrollLandscape: {
    flex: 0,
    height:
      QUEUE_ITEM_LAYOUT_HEIGHT * UP_NEXT_LANDSCAPE_PAGE_SIZE -
      UP_NEXT_SEPARATOR_HEIGHT,
  },
  upNextList: {
    paddingBottom: 4,
  },
  upNextSeparator: {
    height: UP_NEXT_SEPARATOR_HEIGHT,
  },
  upNextItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 10,
    minHeight: 68,
    backgroundColor: "rgba(255,255,255,0.05)",
  },
  queueItemButton: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  queueReorderButtons: { flexDirection: "row" },
  queueReorderButton: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  queueAutoplayButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  upNextItemActive: {
    backgroundColor: "rgba(111,96,255,0.22)",
    borderWidth: 1,
    borderColor: "rgba(151,139,255,0.32)",
  },
  upNextItemPressed: {
    backgroundColor: "rgba(75,163,255,0.18)",
    transform: [{ scale: 0.98 }],
  },
  upNextIndex: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(75,163,255,0.2)",
  },
  upNextIndexText: {
    color: "#BFE4FF",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  upNextTextBlock: {
    flex: 1,
    gap: 2,
  },
  upNextItemTitle: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
  },
  upNextItemMeta: {
    color: "rgba(255,255,255,0.66)",
    fontSize: 11,
    fontFamily: "Inter_400Regular",
  },
  upNextActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 16,
    paddingVertical: 12,
    backgroundColor: "rgba(75,163,255,0.18)",
    borderWidth: 1,
    borderColor: "rgba(127,196,255,0.24)",
  },
  upNextActionBtnPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  upNextPager: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  upNextPagerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minWidth: 92,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: "rgba(75,163,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(127,196,255,0.18)",
  },
  upNextPagerBtnPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  upNextPagerBtnDisabled: {
    backgroundColor: "rgba(255,255,255,0.04)",
    borderColor: "rgba(255,255,255,0.08)",
  },
  upNextPagerBtnText: {
    color: "#EAF6FF",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  upNextPagerBtnTextDisabled: {
    color: "rgba(234,246,255,0.35)",
  },
  upNextPagerText: {
    color: "rgba(255,255,255,0.64)",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  upNextActionText: {
    color: "#EAF6FF",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
  },
  centerPanelWrap: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingTop: 86,
    paddingBottom: 132,
  },
  infoPanel: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(8,10,14,0.82)",
    overflow: "hidden",
  },
  infoPanelCentered: {
    width: "100%",
    maxWidth: 760,
    maxHeight: "100%",
  },
  trimPanel: {
    width: "100%",
    maxWidth: 620,
    maxHeight: "100%",
  },
  infoScrollContent: {
    padding: 16,
    gap: 16,
    paddingBottom: 24,
  },
  infoHero: {
    gap: 6,
  },
  infoEyebrow: {
    color: "#7FC4FF",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
    letterSpacing: 0.9,
  },
  infoTitle: {
    color: "#fff",
    fontSize: 20,
    fontFamily: "Inter_700Bold",
  },
  infoSubtitle: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    lineHeight: 18,
  },
  infoSection: {
    gap: 10,
  },
  infoSectionTitle: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Inter_700Bold",
  },
  trimTitleInput: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(127,196,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.05)",
    color: "#fff",
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    fontFamily: "Inter_500Medium",
  },
  infoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  infoCard: {
    minWidth: 120,
    flexGrow: 1,
    flexBasis: "46%",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "rgba(255,255,255,0.06)",
    gap: 4,
  },
  infoCardLabel: {
    color: "rgba(255,255,255,0.56)",
    fontSize: 11,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  infoCardValue: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_500Medium",
  },
  infoChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  trimActionGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  trimActionBtn: {
    minWidth: 120,
    flexGrow: 1,
    flexBasis: "46%",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
    gap: 5,
  },
  trimActionBtnPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  trimActionTitle: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
  },
  trimActionMeta: {
    color: "#7FC4FF",
    fontSize: 12,
    fontFamily: "Inter_500Medium",
  },
  trimFooter: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  trimSecondaryBtn: {
    minHeight: 46,
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  trimSecondaryBtnPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  trimSecondaryBtnText: {
    color: "#EAF6FF",
    fontSize: 13,
    fontFamily: "Inter_700Bold",
  },
  trimPrimaryBtn: {
    minHeight: 46,
    flexGrow: 1,
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2594FF",
  },
  trimPrimaryBtnPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  trimPrimaryBtnDisabled: {
    opacity: 0.55,
  },
  trimPrimaryBtnText: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Inter_700Bold",
  },
  infoChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: "rgba(127,196,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(127,196,255,0.2)",
  },
  infoChipText: {
    color: "#EAF6FF",
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
  },
  sleepTimerOverlay: {
    position: "absolute",
    top: 50,
    right: 70,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    gap: 6,
    zIndex: 10,
  },
  sleepTimerText: {
    color: "#fff",
    fontSize: 12,
    fontFamily: "Inter_700Bold",
  },
  upNextPopup: {
    position: "absolute",
    bottom: 100,
    right: 20,
    backgroundColor: "rgba(10,12,18,0.95)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.15)",
    padding: 12,
    width: 240,
    zIndex: 20,
  },
  upNextPopupContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  upNextPopupInfo: {
    flex: 1,
    gap: 2,
  },
  upNextPopupLabel: {
    color: "#7FC4FF",
    fontSize: 10,
    fontFamily: "Inter_700Bold",
    textTransform: "uppercase",
  },
  upNextPopupTitle: {
    color: "#fff",
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },
  upNextPopupBtn: {
    backgroundColor: "#2594FF",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  upNextPopupBtnText: {
    color: "#fff",
    fontSize: 11,
    fontFamily: "Inter_700Bold",
  },
  upNextPopupButtons: {
    flexDirection: "row",
    gap: 8,
  },
  upNextPopupBtnRestart: {
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  upNextPopupBtnNext: {
    backgroundColor: "#2594FF",
    flex: 1,
  },
  discoveryHints: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 40,
    alignItems: "center",
    zIndex: 5,
  },
  discoveryHintLeft: {
    alignItems: "center",
    gap: 8,
  },
  discoveryHintRight: {
    alignItems: "center",
    gap: 8,
  },
  discoveryHintText: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
  },
  countdownOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 80,
  },
  countdownCard: {
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 28,
    paddingVertical: 24,
    borderRadius: 28,
    backgroundColor: "rgba(0,0,0,0.82)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    minWidth: 220,
  },
  countdownLabel: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
  countdownNumber: {
    color: "#4BA3FF",
    fontSize: 64,
    fontFamily: "Inter_700Bold",
    lineHeight: 72,
  },
  countdownTitle: {
    color: "#fff",
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    maxWidth: 240,
    textAlign: "center",
  },
  countdownCancelBtn: {
    marginTop: 8,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  countdownCancelText: {
    color: "#fff",
    fontSize: 14,
    fontFamily: "Inter_700Bold",
  },
  speedBadge: {
    position: "absolute",
    top: "12%",
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 30,
    backgroundColor: "rgba(37,148,255,0.88)",
    zIndex: 90,
    elevation: 6,
  },
  speedBadgeText: {
    color: "#fff",
    fontSize: 28,
    fontFamily: "Inter_700Bold",
  },
  hudOverlayCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 100,
  },
  hudCardCenter: {
    backgroundColor: "rgba(0,0,0,0.8)",
    paddingHorizontal: 30,
    paddingVertical: 20,
    borderRadius: 24,
    alignItems: "center",
    minWidth: 160,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  hudLabelCenter: {
    color: "#fff",
    fontSize: 16,
    fontFamily: "Inter_700Bold",
    marginBottom: 12,
  },
  hudProgressTrackCenter: {
    width: "100%",
    height: 4,
    backgroundColor: "rgba(255,255,255,0.2)",
    borderRadius: 2,
    overflow: "hidden",
  },
  hudProgressFillCenter: {
    height: "100%",
    backgroundColor: "#4BA3FF",
  },
  hudOverlaySide: {
    position: "absolute",
    top: "20%",
    bottom: "20%",
    width: 44,
    justifyContent: "center",
    zIndex: 100,
  },
  hudAdaptiveContainer: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    borderRadius: 22,
    padding: 4,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  hudAdaptiveTrack: {
    flex: 1,
    width: 6,
    backgroundColor: "rgba(255,255,255,0.15)",
    borderRadius: 3,
    overflow: "hidden",
    justifyContent: "flex-end",
    marginBottom: 8,
    marginTop: 8,
  },
  hudAdaptiveFill: {
    width: "100%",
    backgroundColor: "#fff",
    borderRadius: 3,
  },
  hudAdaptiveIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  gestureBar: {
    position: "absolute",
    top: "20%",
    width: 50,
    height: "55%",
    backgroundColor: "rgba(0,0,0,0.72)",
    borderRadius: 14,
    alignItems: "center",
    paddingVertical: 10,
    gap: 6,
    zIndex: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  gestureBarLeft: {
    left: 8,
  },
  gestureBarRight: {
    right: 8,
  },
  gestureBarTrackWrap: {
    flex: 1,
    width: 10,
    marginBottom: 4,
  },
  gestureBarTrack: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.18)",
    borderRadius: 5,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  gestureBarFill: {
    width: "100%",
    borderRadius: 5,
    minHeight: 4,
  },
  gestureBarPct: {
    fontSize: 10,
    fontFamily: "Inter_700Bold",
  },
});

function VerticalGestureBar({
  value,
  color,
  icon,
  side,
  onChange,
}: {
  value: number;
  color: string;
  icon: string;
  side: "left" | "right";
  onChange?: (v: number) => void;
}) {
  const barHeightRef = useRef(0);
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .onBegin((event) => {
          if (barHeightRef.current > 0) {
            onChange?.(Math.max(0, Math.min(1, 1 - event.y / barHeightRef.current)));
          }
        })
        .onUpdate((event) => {
          if (barHeightRef.current > 0) {
            onChange?.(Math.max(0, Math.min(1, 1 - event.y / barHeightRef.current)));
          }
        }),
    [onChange]
  );

  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[styles.gestureBar, side === "left" ? styles.gestureBarLeft : styles.gestureBarRight]}
        onLayout={(e) => { barHeightRef.current = e.nativeEvent.layout.height; }}
      >
        <View style={styles.gestureBarTrackWrap}>
          <View style={styles.gestureBarTrack}>
            <View style={[styles.gestureBarFill, { height: `${pct}%`, backgroundColor: color }]} />
          </View>
        </View>
        <Feather name={icon as any} size={18} color={color} />
        <Text style={[styles.gestureBarPct, { color }]}>{pct}%</Text>
      </View>
    </GestureDetector>
  );
}
