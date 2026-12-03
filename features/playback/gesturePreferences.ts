import { DEFAULT_PLAYER_SETTINGS, type PlayerSettings } from "@/types/player";

export type SwipeAction = "brightness" | "volume" | "seek" | "none";
export const GESTURE_SEEK_INTERVALS = [5, 10, 15, 30] as const;
export const GESTURE_SENSITIVITIES = [0.5, 1, 1.5, 2] as const;
export const DEFAULT_GESTURE_PREFERENCES = {
  doubleTapSeek: DEFAULT_PLAYER_SETTINGS.doubleTapSeek,
  swipeSeek: DEFAULT_PLAYER_SETTINGS.swipeSeek,
  swipeBrightness: DEFAULT_PLAYER_SETTINGS.swipeBrightness,
  swipeVolume: DEFAULT_PLAYER_SETTINGS.swipeVolume,
  swipeLeftAction: DEFAULT_PLAYER_SETTINGS.swipeLeftAction,
  swipeRightAction: DEFAULT_PLAYER_SETTINGS.swipeRightAction,
  swipeHorizontalAction: DEFAULT_PLAYER_SETTINGS.swipeHorizontalAction,
  swipeSeekSensitivity: DEFAULT_PLAYER_SETTINGS.swipeSeekSensitivity,
  swipeBrightnessSensitivity: DEFAULT_PLAYER_SETTINGS.swipeBrightnessSensitivity,
  swipeVolumeSensitivity: DEFAULT_PLAYER_SETTINGS.swipeVolumeSensitivity,
  invertVerticalSwipe: DEFAULT_PLAYER_SETTINGS.invertVerticalSwipe,
  doubleTapSeekEnabled: true,
  pinchZoomEnabled: true,
  holdSpeedEnabled: true,
  swipeToMinimizeEnabled: true,
} satisfies Partial<PlayerSettings>;

export function getGestureSeekInterval(value: number) {
  return GESTURE_SEEK_INTERVALS.find(interval => interval === value) ?? DEFAULT_GESTURE_PREFERENCES.doubleTapSeek;
}

export function getGestureSensitivity(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(0.5, Math.min(2, value))
    : 1;
}

export function getSwipeAction(
  configured: SwipeAction | undefined,
  fallback: SwipeAction,
  enabled: { swipeBrightness?: boolean; swipeVolume?: boolean; swipeSeek?: boolean },
  isAudioMode: boolean,
  canSeek: boolean,
): SwipeAction {
  const action = configured ?? fallback;
  if (action === "volume" && enabled.swipeVolume !== false) return action;
  if (action === "brightness" && !isAudioMode && enabled.swipeBrightness !== false) return action;
  if (action === "seek" && !isAudioMode && canSeek && enabled.swipeSeek !== false) return action;
  return "none";
}
