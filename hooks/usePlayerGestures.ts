import { useLayoutEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { anchorVideoPinch, boundVideoZoom, type VideoZoomTransform } from "@/features/playback/videoZoom";

type GestureMode = "volume" | "brightness" | "seek" | "zoom" | "minimize";
type PanMode = Exclude<GestureMode, "zoom">;
type PanState = {
  mode: PanMode | "ignored" | null;
  startX: number;
  startPosition: number;
  startVolume: number;
  startBrightness: number;
};

const SYSTEM_EDGE_GUTTER = 16;
const MINIMIZE_DISTANCE = 72;

type PlayerGestureSettings = {
  swipeBrightness?: boolean;
  swipeVolume?: boolean;
  swipeSeek?: boolean;
  swipeBrightnessSensitivity?: number;
  swipeVolumeSensitivity?: number;
  swipeSeekSensitivity?: number;
  invertVerticalSwipe?: boolean;
};

type UsePlayerGesturesOptions = {
  sessionKey: string;
  enabled: boolean;
  locked: boolean;
  isAudioMode: boolean;
  viewportWidth: number;
  viewportHeight: number;
  duration: number;
  position: number;
  volume: number;
  brightness: number;
  frameWidth: number;
  frameHeight: number;
  activationDistance?: number;
  edgeRatio?: number;
  verticalSensitivityPx?: number;
  settings: PlayerGestureSettings;
  onTap: (locationX: number) => void;
  onSeek: (position: number) => void;
  onSeekCancel?: () => void;
  onSeekPreview?: (position: number, direction: "forward" | "rewind") => void;
  onVolumeChange: (value: number) => void;
  onBrightnessChange: (value: number) => void;
  getZoomTransform: () => VideoZoomTransform;
  onZoomChange: (transform: VideoZoomTransform) => void;
  onZoomEnd: () => void;
  onModeChange?: (mode: GestureMode | null) => void;
  onHoldSpeedChange?: (active: boolean) => void;
  onMinimize?: () => void;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clamp01(value: number) {
  return clamp(value, 0, 1);
}

function curve(value: number) {
  const safe = clamp(value, -1, 1);
  return Math.sign(safe) * Math.pow(Math.abs(safe), 1.35);
}

/**
 * Unified player input layer.
 *
 * One native Gesture Handler surface owns tap, pan, pinch and long-press.
 * The pan locks its axis after classification:
 * - left edge + vertical -> brightness
 * - right edge + vertical -> volume
 * - horizontal -> seek
 * - ambiguous diagonal -> no action
 */
export function usePlayerGestures(options: UsePlayerGesturesOptions) {
  const {
    sessionKey,
    enabled,
    locked,
    isAudioMode,
    viewportWidth,
    viewportHeight,
    frameWidth,
    frameHeight,
    activationDistance = 12,
    edgeRatio = 0.32,
    verticalSensitivityPx = 260,
  } = options;

  const latest = useRef(options);
  latest.current = options;

  const { gesture, startGestureLifecycle } = useMemo(() => {
    let panState: PanState | null = null;
    let pinchStart: { transform: VideoZoomTransform; focal: { x: number; y: number } } | null = null;
    let zoomPanStart: VideoZoomTransform | null = null;
    let holdEligible = false;
    let holdSpeedActive = false;
    let active = false;
    let foreground = false;
    const canPan = () => active && foreground && enabled && !locked;
    const viewport = { width: viewportWidth, height: viewportHeight };
    const frame = { width: frameWidth, height: frameHeight };
    const finishZoom = () => {
      if (!pinchStart && !zoomPanStart) return;
      pinchStart = null;
      zoomPanStart = null;
      latest.current.onZoomEnd();
      latest.current.onModeChange?.(null);
    };
    const finishHold = () => {
      holdEligible = false;
      if (!holdSpeedActive) return;
      holdSpeedActive = false;
      latest.current.onHoldSpeedChange?.(false);
    };
    const isSystemEdge = (x: number, y: number) =>
      x < SYSTEM_EDGE_GUTTER || x > viewportWidth - SYSTEM_EDGE_GUTTER ||
      y > viewportHeight - SYSTEM_EDGE_GUTTER;

    const seekTarget = (state: PanState, translationX: number, current: UsePlayerGesturesOptions) => {
      const sensitivity = current.settings.swipeSeekSensitivity ?? 1;
      const delta = translationX / Math.max(0.001, (viewportWidth / current.duration) / sensitivity);
      return {
        position: clamp(state.startPosition + delta, 0, current.duration),
        direction: delta >= 0 ? "forward" as const : "rewind" as const,
      };
    };

    const finishPan = (commit: boolean, translationX = 0, translationY = 0) => {
      const state = panState;
      panState = null;
      if (!state?.mode || state.mode === "ignored") return;

      const current = latest.current;
      if (state.mode === "seek") {
        if (commit && current.duration > 0 && Number.isFinite(translationX)) {
          current.onSeek(seekTarget(state, translationX, current).position);
        } else {
          current.onSeekCancel?.();
        }
      } else if (state.mode === "minimize" && commit &&
          translationY >= MINIMIZE_DISTANCE && translationY >= Math.abs(translationX) * 1.5 &&
          current.getZoomTransform().scale === 1) current.onMinimize?.();
      current.onModeChange?.(null);
    };

    const tap = Gesture.Tap()
      .enabled(enabled && !locked)
      .maxDuration(280)
      .maxDistance(10)
      .runOnJS(true)
      .onEnd((event, success) => {
        if (success) latest.current.onTap(event.x);
      });

    const pan = Gesture.Pan()
      .enabled(enabled && !locked)
      .hitSlop({ left: -SYSTEM_EDGE_GUTTER, right: -SYSTEM_EDGE_GUTTER, bottom: -SYSTEM_EDGE_GUTTER })
      .minDistance(activationDistance)
      .maxPointers(1)
      .runOnJS(true)
      .onTouchesDown(event => {
        if (event.numberOfTouches > 1) finishPan(false);
      })
      .onBegin((event) => {
        if (!canPan() || isSystemEdge(event.x, event.y)) return;
        const current = latest.current;
        panState = {
          mode: null,
          startX: event.x,
          startPosition: current.position,
          startVolume: current.volume,
          startBrightness: current.brightness,
        };
      })
      .onUpdate((event) => {
        const state = panState;
        if (!canPan() || !state || state.mode === "ignored") return;
        const current = latest.current;

        if (!state.mode) {
          const absDx = Math.abs(event.translationX);
          const absDy = Math.abs(event.translationY);
          if (absDy >= activationDistance && absDy >= absDx * 1.5) {
            const zone = viewportWidth * edgeRatio;
            if (state.startX <= zone && !isAudioMode && current.settings.swipeBrightness !== false) {
              state.mode = "brightness";
            } else if (state.startX >= viewportWidth - zone && current.settings.swipeVolume !== false) {
              state.mode = "volume";
            } else if (!isAudioMode && event.translationY > 0 &&
                state.startX > zone && state.startX < viewportWidth - zone &&
                current.onMinimize && current.getZoomTransform().scale === 1) {
              state.mode = "minimize";
            } else {
              state.mode = "ignored";
            }
          } else if (absDx >= activationDistance && absDx >= absDy * 1.5) {
            state.mode = !isAudioMode && current.settings.swipeSeek !== false && current.duration > 0 ? "seek" : "ignored";
          }

          if (state.mode && state.mode !== "ignored") current.onModeChange?.(state.mode);
        }

        if (state.mode === "volume") {
          const signedDy = current.settings.invertVerticalSwipe ? event.translationY : -event.translationY;
          const raw = clamp(signedDy / Math.max(verticalSensitivityPx, 1), -1, 1);
          const sensitivity = current.settings.swipeVolumeSensitivity ?? 1;
          current.onVolumeChange(clamp01(state.startVolume + curve(raw * sensitivity)));
          return;
        }

        if (state.mode === "brightness") {
          const signedDy = current.settings.invertVerticalSwipe ? event.translationY : -event.translationY;
          const raw = clamp(signedDy / Math.max(verticalSensitivityPx, 1), -1, 1);
          const sensitivity = current.settings.swipeBrightnessSensitivity ?? 1;
          current.onBrightnessChange(clamp01(state.startBrightness + curve(raw * sensitivity)));
          return;
        }

        if (state.mode === "seek" && current.duration > 0) {
          const target = seekTarget(state, event.translationX, current);
          current.onSeekPreview?.(target.position, target.direction);
        }
      })
      .onFinalize((event, success) => finishPan(success && canPan(), event.translationX, event.translationY));

    const pinch = Gesture.Pinch()
      .enabled(enabled && !locked && !isAudioMode)
      .runOnJS(true)
      .onTouchesDown(event => {
        if (pinchStart && event.numberOfTouches > 2) finishZoom();
      })
      .onStart(({ focalX, focalY, numberOfPointers }) => {
        if (!canPan() || numberOfPointers !== 2 || !Number.isFinite(focalX) || !Number.isFinite(focalY)) return;
        finishPan(false);
        finishHold();
        zoomPanStart = null;
        pinchStart = { transform: latest.current.getZoomTransform(), focal: { x: focalX, y: focalY } };
        latest.current.onModeChange?.("zoom");
      })
      .onUpdate(({ focalX, focalY, scale, numberOfPointers }) => {
        if (!canPan() || !pinchStart || numberOfPointers !== 2 ||
            !Number.isFinite(focalX) || !Number.isFinite(focalY) || !Number.isFinite(scale)) return;
        latest.current.onZoomChange(anchorVideoPinch(
          pinchStart.transform, pinchStart.focal, { x: focalX, y: focalY }, scale, viewport, frame,
        ));
      })
      .onFinalize(() => {
        if (pinchStart) finishZoom();
      });

    const zoomPan = Gesture.Pan()
      .enabled(enabled && !locked && !isAudioMode)
      .minPointers(2)
      .maxPointers(2)
      .averageTouches(true)
      .minDistance(activationDistance)
      .runOnJS(true)
      .onTouchesDown(event => {
        if (zoomPanStart && event.numberOfTouches > 2) finishZoom();
      })
      .onStart(() => {
        const transform = latest.current.getZoomTransform();
        if (!canPan() || pinchStart || transform.scale <= 1) return;
        finishPan(false);
        finishHold();
        zoomPanStart = transform;
        latest.current.onModeChange?.("zoom");
      })
      .onUpdate(({ translationX, translationY, numberOfPointers }) => {
        if (!canPan() || !zoomPanStart || numberOfPointers !== 2 ||
            !Number.isFinite(translationX) || !Number.isFinite(translationY)) return;
        latest.current.onZoomChange(boundVideoZoom({
          scale: zoomPanStart.scale,
          x: zoomPanStart.x + translationX,
          y: zoomPanStart.y + translationY,
        }, viewport, frame));
      })
      .onFinalize(() => {
        if (zoomPanStart) finishZoom();
      });

    const longPress = Gesture.LongPress()
      .enabled(enabled && !locked && !isAudioMode)
      .minDuration(650)
      .maxDistance(10)
      .runOnJS(true)
      .onBegin(() => {
        holdEligible = canPan();
      })
      .onTouchesDown(event => {
        if (event.numberOfTouches > 1) finishHold();
      })
      .onStart(event => {
        if (!holdEligible || !canPan() || holdSpeedActive || event.numberOfPointers !== 1) return;
        holdSpeedActive = true;
        latest.current.onHoldSpeedChange?.(true);
      })
      .onFinalize(finishHold);

    // Priority is intentional: pinch -> long press -> directional pan -> tap.
    // This prevents a multi-touch gesture from becoming a seek/volume swipe.
    return {
      gesture: Gesture.Exclusive(Gesture.Simultaneous(pinch, zoomPan), longPress, pan, tap),
      startGestureLifecycle: () => {
        active = true;
        foreground = AppState.currentState !== "background" && AppState.currentState !== "inactive";
        const subscription = AppState.addEventListener("change", state => {
          foreground = state === "active";
          if (!foreground) {
            finishPan(false);
            finishHold();
            finishZoom();
          }
        });
        return () => {
          active = false;
          subscription.remove();
          finishPan(false);
          finishHold();
          finishZoom();
        };
      },
    };
  }, [
    activationDistance,
    edgeRatio,
    enabled,
    isAudioMode,
    locked,
    frameHeight,
    frameWidth,
    sessionKey,
    viewportHeight,
    viewportWidth,
    verticalSensitivityPx,
  ]);

  useLayoutEffect(startGestureLifecycle, [startGestureLifecycle]);
  return gesture;
}
