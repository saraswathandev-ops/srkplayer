export function getPlaybackCapabilities(options: {
  hasSource: boolean;
  useLibVlc: boolean;
  android: boolean;
  hasChapters: boolean;
  hasAbRepeat: boolean;
}) {
  const { hasSource, useLibVlc, android, hasChapters, hasAbRepeat } = options;
  return {
    subtitles: !hasSource ? "Available once the video opens" :
      useLibVlc || android ? null : "Subtitle controls are unavailable on this platform",
    chapters: !hasSource ? "Available once the video opens" :
      !useLibVlc ? "Available with LibVLC" : hasChapters ? null : "No chapters reported for this video",
    abRepeat: hasAbRepeat ? null : "Requires a local, seekable video at least 3 seconds long",
    synchronization: useLibVlc ? null : "Available with LibVLC",
  };
}

export type PlaybackCapabilities = ReturnType<typeof getPlaybackCapabilities>;

type SubtitleIdentity = { index: number; title?: string; language?: string };

export function getMedia3SubtitleSelector(tracks: SubtitleIdentity[], index: number) {
  const track = tracks.find(item => item.index === index);
  if (!track) return null;
  // The Android adapter reports flattened indexes but resolves selection indexes
  // within each group. A unique native label or language is stable across groups.
  if (track.title && !/^(?:Track|External) \d+$/.test(track.title) &&
      tracks.filter(item => item.title === track.title).length === 1) {
    return { type: "title" as const, value: track.title };
  }
  if (track.language && track.language !== "und" &&
      tracks.filter(item => item.language === track.language).length === 1) {
    return { type: "language" as const, value: track.language };
  }
  return null;
}

export function parsePlaybackSpeed(input: string) {
  const value = input.trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const speed = Number(value);
  return speed >= 0.5 && speed <= 2 ? speed : null;
}
