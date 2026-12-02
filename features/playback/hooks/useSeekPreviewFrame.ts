import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { createThumbnail } from "react-native-create-thumbnail";
import RNFS from "react-native-fs";

const FRAME_INTERVAL_MS = 5000;
const PREVIEW_DELAY_MS = 250;
const MAX_FRAMES = 12;
// The Android thumbnail module converts milliseconds to microseconds using int arithmetic.
const MAX_NATIVE_TIMESTAMP_MS = Math.floor(2147483647 / 1000);

function isLocalVideo(uri: string) {
  return /^file:\/\/\//i.test(uri) || /^content:\/\/media\/(?:external(?:_primary)?|internal)\/video\/media\/\d+$/i.test(uri);
}

function removeFrame(uri: string) {
  void RNFS.unlink(uri.replace(/^file:\/\//, "")).catch(() => undefined);
}

export function useSeekPreviewFrame(source: string | null | undefined, seconds: number | null) {
  const eligible = Platform.OS === "android" && Number(Platform.Version) >= 27 && !!source && isLocalVideo(source);
  const timestamp = seconds !== null && Number.isFinite(seconds) && seconds >= 0
    ? Math.floor(seconds * 1000 / FRAME_INTERVAL_MS) * FRAME_INTERVAL_MS
    : null;
  const cache = useMemo(() => ({
    frames: new Map<number, string>(),
    closed: false,
    failed: false,
  }), [source]);
  const activeCache = useRef(cache);
  activeCache.current = cache;
  const inFlight = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    cache.closed = false;
    return () => {
      cache.closed = true;
      for (const uri of cache.frames.values()) if (uri) removeFrame(uri);
      cache.frames.clear();
    };
  }, [cache]);

  useEffect(() => {
    if (!eligible || !source || timestamp === null || timestamp > MAX_NATIVE_TIMESTAMP_MS ||
        cache.failed || cache.frames.has(timestamp)) return;
    const timeout = setTimeout(async () => {
      if (cache.closed || inFlight.current || AppState.currentState !== "active") return;
      inFlight.current = true;
      let frame: string | null = null;
      try {
        const result = await createThumbnail({
          url: source,
          timeStamp: timestamp,
          maxWidth: 224,
          maxHeight: 126,
          format: "jpeg",
        });
        if (result.path) frame = result.path.startsWith("file://") ? result.path : `file://${result.path}`;
      } catch {
        // The timestamp remains available when frame extraction fails.
      } finally {
        if (cache.closed) {
          if (frame) removeFrame(frame);
        } else if (!frame) {
          cache.failed = true;
        } else {
          cache.frames.set(timestamp, frame);
          if (cache.frames.size > MAX_FRAMES) {
            const oldest = cache.frames.keys().next().value;
            if (oldest !== undefined) {
              const evicted = cache.frames.get(oldest);
              cache.frames.delete(oldest);
              if (evicted) removeFrame(evicted);
            }
          }
        }
        inFlight.current = false;
        if (!activeCache.current.closed) setRevision(current => current + 1);
      }
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [cache, eligible, revision, source, timestamp]);

  return eligible && timestamp !== null ? cache.frames.get(timestamp) ?? null : null;
}
