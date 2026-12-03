import type { VideoItem } from "@/types/player";

export function orderVideoQueue(items: VideoItem[], privateFolders: ReadonlySet<string>, order: readonly string[]) {
  const eligible = items.filter(item => item.mediaType !== "audio" && !privateFolders.has(item.folder ?? ""));
  const byId = new Map(eligible.map(item => [item.id, item]));
  const result: VideoItem[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (item) result.push(item);
    byId.delete(id);
  }
  return [...result, ...byId.values()];
}

export function nextQueuedVideo(queue: VideoItem[], currentId: string, wrap: boolean, failed: ReadonlySet<string>) {
  const index = queue.findIndex(item => item.id === currentId);
  if (index < 0) return null;
  const count = wrap ? queue.length - 1 : queue.length - index - 1;
  for (let offset = 1; offset <= count; offset++) {
    const item = queue[(index + offset) % queue.length];
    if (!failed.has(item.id)) return item;
  }
  return null;
}

export function moveUpcomingVideo(queue: VideoItem[], currentIndex: number, id: string, offset: -1 | 1) {
  const index = queue.findIndex(item => item.id === id);
  const destination = index + offset;
  if (currentIndex < 0 || index <= currentIndex || destination <= currentIndex || destination >= queue.length) return null;
  const order = queue.map(item => item.id);
  [order[index], order[destination]] = [order[destination], order[index]];
  return order;
}
