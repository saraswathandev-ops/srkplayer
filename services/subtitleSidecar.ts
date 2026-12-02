import RNFS from "react-native-fs";

const EXTENSIONS = ["srt", "ass", "ssa", "vtt"];
const MAX_SUBTITLE_BYTES = 10 * 1024 * 1024;

export function canFindSubtitleSidecar(uri: string): boolean {
  return uri.startsWith("file:///") || uri.startsWith("/");
}

export async function findSubtitleSidecar(uri: string) {
  if (!canFindSubtitleSidecar(uri)) return null;

  const sourcePath = uri.startsWith("file://")
    ? decodeURIComponent(uri.slice("file://".length))
    : uri;
  const extensionStart = sourcePath.lastIndexOf(".");
  if (extensionStart <= sourcePath.lastIndexOf("/") + 1) return null;
  const basename = sourcePath.slice(0, extensionStart);

  for (const extension of EXTENSIONS) {
    if (sourcePath.slice(extensionStart + 1).toLowerCase() === extension) continue;
    for (const suffix of [extension, extension.toUpperCase()]) {
      const path = `${basename}.${suffix}`;
      const info = await RNFS.stat(path).catch(() => null);
      if (!info?.isFile() || info.size <= 0 || info.size > MAX_SUBTITLE_BYTES) continue;
      return {
        file: `file://${path.split("/").map(encodeURIComponent).join("/")}`,
        name: path.slice(path.lastIndexOf("/") + 1),
      };
    }
  }
  return null;
}
