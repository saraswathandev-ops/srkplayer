import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "@playback_diagnostics_v1";
const MAX_EVENTS = 100;

type Engine = "media3" | "libvlc";
type Outcome = "loaded" | "retry-software" | "retry-media3" | "failed";
let pendingWrite = Promise.resolve();

function codecFamily(codec?: string) {
  const family = codec?.toLowerCase().split(".")[0];
  switch (family) {
    case "avc1": case "avc3": case "h264": return "H.264";
    case "hev1": case "hvc1": case "hevc": return "HEVC";
    case "av01": case "av1": return "AV1";
    case "vp09": case "vp9": return "VP9";
    case "vp08": case "vp8": return "VP8";
    default: return "unknown";
  }
}

async function readEvents(): Promise<string[]> {
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  return stored ? stored.split("\n").slice(-MAX_EVENTS) : [];
}

export function recordPlaybackDiagnostic(engine: Engine, outcome: Outcome, codec?: string) {
  // Store only fixed categories. Decoder messages can contain paths or URL credentials.
  const event = `${new Date().toISOString()} · ${engine} · ${outcome}${outcome === "loaded" ? ` · codec ${codecFamily(codec)}` : ""}`;
  pendingWrite = pendingWrite.then(async () => {
    const events = await readEvents();
    events.push(event);
    await AsyncStorage.setItem(STORAGE_KEY, events.slice(-MAX_EVENTS).join("\n"));
  }).catch(() => {});
}

export async function getPlaybackDiagnostics() {
  await pendingWrite;
  return (await readEvents()).join("\n");
}

export function clearPlaybackDiagnostics() {
  const clear = pendingWrite.then(() => AsyncStorage.removeItem(STORAGE_KEY));
  pendingWrite = clear.catch(() => {});
  return clear;
}
