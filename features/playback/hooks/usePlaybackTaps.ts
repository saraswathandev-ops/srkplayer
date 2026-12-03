import { useCallback, useLayoutEffect, useRef } from "react";
import { AppState } from "react-native";

export type PlaybackTapZone = "left" | "center" | "right";

type Options = {
  session: string;
  enabled: boolean;
  doubleTapEnabled?: boolean;
  position: number;
  duration: number;
  interval: number;
  onToggleControls: () => void;
  onPreview: (target: number, offset: number) => void;
  onSeek: (target: number) => void;
};

type Burst = {
  zone: PlaybackTapZone;
  base: number;
  target: number | null;
  timer: ReturnType<typeof setTimeout>;
};

const TAP_WINDOW_MS = 280;

export function usePlaybackTaps(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const burst = useRef<Burst | null>(null);

  const cancelTaps = useCallback(() => {
    if (burst.current) clearTimeout(burst.current.timer);
    burst.current = null;
  }, []);

  useLayoutEffect(() => cancelTaps, [cancelTaps, options.doubleTapEnabled, options.enabled, options.interval, options.session]);
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") cancelTaps();
    });
    return () => subscription.remove();
  }, [cancelTaps]);

  const tap = useCallback((zone: PlaybackTapZone) => {
    const current = latest.current;
    if (!current.enabled) return;
    if (current.doubleTapEnabled === false) {
      cancelTaps();
      current.onToggleControls();
      return;
    }

    const previous = burst.current;
    cancelTaps();
    const canSeek = zone !== "center" && Number.isFinite(current.duration) && current.duration > 0;
    const continues = canSeek && previous?.zone === zone;
    const position = Number.isFinite(current.position) ? current.position : 0;
    const base = continues ? previous.base : position;
    let target: number | null = null;
    if (continues) {
      const direction = zone === "left" ? -1 : 1;
      target = Math.max(0, Math.min(current.duration, (previous.target ?? base) + direction * current.interval));
      current.onPreview(target, target - base);
    } else if (previous?.target != null) {
      current.onSeek(previous.target);
    }

    const pending = { zone, base, target, timer: setTimeout(() => {
      if (burst.current !== pending) return;
      burst.current = null;
      const active = latest.current;
      if (!active.enabled || active.session !== current.session) return;
      if (pending.target === null) active.onToggleControls();
      else active.onSeek(pending.target);
    }, TAP_WINDOW_MS) };
    burst.current = pending;
  }, [cancelTaps]);

  return { tap, cancelTaps };
}
