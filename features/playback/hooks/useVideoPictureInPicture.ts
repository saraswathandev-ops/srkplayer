import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";

type Options = {
  session: string;
  canEnter: boolean;
  playing: boolean;
  buffering: boolean;
  playbackControlledByReact?: boolean;
  prepare: () => Promise<void>;
  enter: () => Promise<void>;
  onRestore: (playing: boolean) => void;
  onUnavailable: () => void;
};

type Attempt = {
  session: string;
  phase: "entering" | "active" | "leaving";
  playing: boolean;
  buffering: boolean;
};

const ENTRY_TIMEOUT_MS = 2000;
const RETURN_GRACE_MS = 250;

export function useVideoPictureInPicture(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const attempt = useRef<Attempt | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [engaged, setEngaged] = useState(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useLayoutEffect(() => {
    setEngaged(false);
    return () => {
      clearTimer();
      attempt.current = null;
    };
  }, [clearTimer, options.session]);

  const finish = useCallback((current: Attempt, unavailable: boolean) => {
    if (attempt.current !== current || latest.current.session !== current.session) return;
    clearTimer();
    attempt.current = null;
    setEngaged(false);
    if (AppState.currentState !== "active") {
      latest.current.onRestore(false);
    } else if (unavailable) {
      latest.current.onUnavailable();
    } else {
      const { playbackControlledByReact, playing, onRestore } = latest.current;
      onRestore(playbackControlledByReact || current.buffering ? playing : current.playing);
    }
  }, [clearTimer]);

  const enter = useCallback(async () => {
    const initial = latest.current;
    if (attempt.current || !initial.canEnter || AppState.currentState !== "active") return;
    const current: Attempt = { session: initial.session, phase: "entering", playing: initial.playing, buffering: initial.buffering };
    attempt.current = current;
    setEngaged(true);
    timer.current = setTimeout(() => finish(current, true), ENTRY_TIMEOUT_MS);

    try {
      await initial.prepare();
      if (attempt.current !== current || latest.current.session !== current.session) return;
      if (!latest.current.canEnter || AppState.currentState !== "active") {
        finish(current, true);
        return;
      }
      await latest.current.enter();
    } catch {
      finish(current, true);
    }
  }, [finish]);

  const onStatus = useCallback((isActive: boolean) => {
    const current = attempt.current;
    if (!current || current.session !== latest.current.session) return;
    if (isActive) {
      if (current.phase !== "entering") return;
      clearTimer();
      current.phase = "active";
    } else if (current.phase === "active") {
      current.phase = "leaving";
      if (AppState.currentState === "active") finish(current, false);
      else timer.current = setTimeout(() => finish(current, false), RETURN_GRACE_MS);
    }
  }, [clearTimer, finish]);

  const onEntryRejected = useCallback(() => {
    const current = attempt.current;
    if (current?.phase === "entering") finish(current, true);
  }, [finish]);

  const onBuffering = useCallback((buffering: boolean) => {
    if (attempt.current) attempt.current.buffering = buffering;
  }, []);

  const onPlaying = useCallback((playing: boolean) => {
    const current = attempt.current;
    if (current?.phase === "active" && (playing || !current.buffering)) current.playing = playing;
  }, []);

  const ownsBackground = useCallback((session: string) => attempt.current?.session === session, []);

  return { engaged, enter, onStatus, onEntryRejected, onBuffering, onPlaying, ownsBackground };
}
