type Point = { x: number; y: number };
type Size = { width: number; height: number };

export type VideoZoomTransform = Point & { scale: number };
export type VideoFitMode = "contain" | "cover" | "fill" | "original";

export const RESET_VIDEO_ZOOM: VideoZoomTransform = { scale: 1, x: 0, y: 0 };
export const MAX_VIDEO_ZOOM = 3;

export function getVideoFrame(
  viewport: Size,
  mode: VideoFitMode,
  aspectRatio: number | null,
  originalHeight?: number,
): Size {
  if (!aspectRatio || mode === "cover" || mode === "fill") return viewport;
  const height = mode === "original" && originalHeight
    ? originalHeight
    : Math.min(viewport.height, viewport.width / aspectRatio);
  return { width: height * aspectRatio, height };
}

export function boundVideoZoom(
  transform: VideoZoomTransform,
  viewport: Size,
  frame: Size,
): VideoZoomTransform {
  const scale = Math.max(1, Math.min(MAX_VIDEO_ZOOM, transform.scale));
  const limitX = Math.max(0, (frame.width * scale - viewport.width) / 2);
  const limitY = Math.max(0, (frame.height * scale - viewport.height) / 2);
  return {
    scale,
    x: Math.max(-limitX, Math.min(limitX, transform.x)),
    y: Math.max(-limitY, Math.min(limitY, transform.y)),
  };
}

export function anchorVideoPinch(
  start: VideoZoomTransform,
  startFocal: Point,
  focal: Point,
  gestureScale: number,
  viewport: Size,
  frame: Size,
): VideoZoomTransform {
  const scale = Math.max(1, Math.min(MAX_VIDEO_ZOOM, start.scale * gestureScale));
  if (scale === 1) return RESET_VIDEO_ZOOM;
  const ratio = scale / start.scale;
  return boundVideoZoom({
    scale,
    x: focal.x - viewport.width / 2 - (startFocal.x - viewport.width / 2 - start.x) * ratio,
    y: focal.y - viewport.height / 2 - (startFocal.y - viewport.height / 2 - start.y) * ratio,
  }, viewport, frame);
}
