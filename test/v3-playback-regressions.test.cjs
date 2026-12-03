const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

function loadTypeScript(path, modules = {}, timers = globalThis) {
  const source = readFileSync(join(__dirname, "..", path), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  });
  const module = { exports: {} };
  const resolve = name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected test dependency: ${name}`);
    return modules[name];
  };
  new Function("module", "exports", "require", "setTimeout", "clearTimeout", outputText)(
    module, module.exports, resolve, timers.setTimeout, timers.clearTimeout,
  );
  return module.exports;
}

function createHookHarness() {
  const slots = [];
  const pending = new Map();
  let cursor = 0;
  let timerId = 0;
  const changed = (slot, deps) => !slot || deps.some((value, index) => !Object.is(slot.deps[index], value));
  const memo = (factory, deps) => {
    const index = cursor++;
    if (changed(slots[index], deps)) slots[index] = { deps, value: factory() };
    return slots[index].value;
  };
  const effect = (effectBody, deps) => {
    const index = cursor++;
    if (!changed(slots[index], deps)) return;
    slots[index]?.cleanup?.();
    slots[index] = { deps, cleanup: effectBody() };
  };
  return {
    react: {
      useMemo: memo,
      useCallback: (callback, deps) => memo(() => callback, deps),
      useRef(current) {
        const index = cursor++;
        slots[index] ??= { current };
        return slots[index];
      },
      useState(initial) {
        const index = cursor++;
        slots[index] ??= { value: initial };
        const slot = slots[index];
        return [slot.value, update => {
          slot.value = typeof update === "function" ? update(slot.value) : update;
        }];
      },
      useLayoutEffect: effect,
      useEffect: effect,
    },
    timers: {
      setTimeout(callback) {
        pending.set(++timerId, callback);
        return timerId;
      },
      clearTimeout(id) { pending.delete(id); },
    },
    render(hook) {
      cursor = 0;
      return hook();
    },
    async flush() {
      const callbacks = [...pending.values()];
      pending.clear();
      await Promise.all(callbacks.map(callback => callback()));
    },
    unmount() { for (const slot of slots) slot.cleanup?.(); },
  };
}

const activeApp = { currentState: "active", addEventListener: () => ({ remove() {} }) };

test("seek commands use engine units and ignore invalid targets", () => {
  const { createPlaybackCommands, createVlcCommands } = loadTypeScript("features/playback/engines/playbackCommands.ts");
  const media3 = [];
  const vlc = [];
  for (const seconds of [-1, 1.25, NaN, Infinity]) {
    createPlaybackCommands(value => media3.push(value)).seek(seconds);
    createVlcCommands(value => vlc.push(value)).seek(seconds);
  }
  assert.deepEqual(media3, [0, 1.25]);
  assert.deepEqual(vlc, [0, 1250]);
});

test("old source and decoder callbacks lose ownership", () => {
  const harness = createHookHarness();
  const { usePlaybackSessionGuard } = loadTypeScript("features/playback/hooks/usePlaybackSessionGuard.ts", { react: harness.react });
  const first = harness.render(() => usePlaybackSessionGuard("first:libvlc"));
  assert.equal(first(), true);
  const fallback = harness.render(() => usePlaybackSessionGuard("first:media3"));
  assert.equal(first(), false);
  assert.equal(fallback(), true);
  const second = harness.render(() => usePlaybackSessionGuard("second:media3"));
  assert.equal(fallback(), false);
  harness.unmount();
  assert.equal(second(), false);
});

test("edge taps coalesce and a source change discards an unfinished seek", async () => {
  const harness = createHookHarness();
  const { usePlaybackTaps } = loadTypeScript("features/playback/hooks/usePlaybackTaps.ts", {
    react: harness.react, "react-native": { AppState: activeApp },
  }, harness.timers);
  const seeks = [];
  let toggles = 0;
  const render = session => harness.render(() => usePlaybackTaps({
    session, enabled: true, position: 80, duration: 100, interval: 15,
    onToggleControls: () => toggles++, onPreview: () => {}, onSeek: target => seeks.push(target),
  }));
  const { tap } = render("first");
  tap("right");
  tap("right");
  tap("right");
  assert.deepEqual(seeks, []);
  await harness.flush();
  assert.deepEqual(seeks, [100]);
  assert.equal(toggles, 0);
  tap("left");
  tap("left");
  render("second");
  await harness.flush();
  assert.deepEqual(seeks, [100]);
  harness.unmount();
});

test("zoom remains within the media frame", () => {
  const { anchorVideoPinch, boundVideoZoom, getVideoFrame, RESET_VIDEO_ZOOM } = loadTypeScript("features/playback/videoZoom.ts");
  const viewport = { width: 400, height: 300 };
  const frame = getVideoFrame(viewport, "contain", 16 / 9);
  assert.deepEqual(frame, { width: 400, height: 225 });
  const transform = anchorVideoPinch(RESET_VIDEO_ZOOM, { x: 250, y: 125 }, { x: 265, y: 135 }, 2, viewport, frame);
  assert.deepEqual(transform, { scale: 2, x: -35, y: 35 });
  assert.deepEqual(boundVideoZoom({ scale: 2, x: 900, y: -900 }, viewport, frame), { scale: 2, x: 200, y: -75 });
});

test("preview frames remain local, bounded, and owned by their source", async () => {
  const harness = createHookHarness();
  const requests = [];
  const removed = [];
  const { useSeekPreviewFrame } = loadTypeScript("features/playback/hooks/useSeekPreviewFrame.ts", {
    react: harness.react,
    "react-native": { AppState: activeApp, Platform: { OS: "android", Version: 34 } },
    "react-native-create-thumbnail": {
      async createThumbnail({ timeStamp }) {
        requests.push(timeStamp);
        return { path: `/cache/${timeStamp}.jpg` };
      },
    },
    "react-native-fs": { default: { async unlink(path) { removed.push(path); } } },
  }, harness.timers);
  const render = (uri, seconds) => harness.render(() => useSeekPreviewFrame(uri, seconds));
  render("https://example.invalid/video.mp4", 5);
  await harness.flush();
  assert.deepEqual(requests, []);
  const source = "file:///videos/first.mp4";
  render(source, 1);
  render(source, 6);
  await harness.flush();
  assert.deepEqual(requests, [5000]);
  assert.equal(render(source, 7), "file:///cache/5000.jpg");
  for (let bucket = 2; bucket <= 13; bucket++) {
    render(source, bucket * 5);
    await harness.flush();
  }
  assert.deepEqual(removed, ["/cache/5000.jpg"]);
  assert.equal(render("file:///videos/second.mp4", 65), null);
  assert.equal(removed.length, 13);
  harness.unmount();
});

test("queue filters private and failed items and handles large repeat-all wraps", () => {
  const { nextQueuedVideo, orderVideoQueue } = loadTypeScript("features/playback/videoQueue.ts");
  const items = [
    { id: "current", mediaType: "video", folder: "Public" },
    { id: "private", mediaType: "video", folder: "Private" },
    { id: "failed", mediaType: "video", folder: "Public" },
    { id: "next", mediaType: "video", folder: "Public" },
  ];
  const queue = orderVideoQueue(items, new Set(["Private"]), []);
  assert.deepEqual(queue.map(item => item.id), ["current", "failed", "next"]);
  assert.equal(nextQueuedVideo(queue, "current", false, new Set(["failed"])).id, "next");
  assert.equal(nextQueuedVideo(queue, "next", true, new Set(["current", "failed"])), null);
  const largeQueue = Array.from({ length: 160000 }, (_, index) => ({ id: String(index) }));
  assert.strictEqual(nextQueuedVideo(largeQueue, "159999", true, new Set()), largeQueue[0]);
});

test("picture-in-picture keeps one owner and pauses on background dismissal", async () => {
  const harness = createHookHarness();
  const AppState = { ...activeApp };
  const { useVideoPictureInPicture } = loadTypeScript("features/playback/hooks/useVideoPictureInPicture.ts", {
    react: harness.react, "react-native": { AppState },
  }, harness.timers);
  let entries = 0;
  const restored = [];
  const pip = harness.render(() => useVideoPictureInPicture({
    session: "first", canEnter: true, playing: true, buffering: false,
    prepare: async () => {},
    enter: async () => { entries++; },
    onRestore: playing => restored.push(playing),
    onUnavailable: () => assert.fail("The ready surface should enter PiP"),
  }));
  await Promise.all([pip.enter(), pip.enter()]);
  assert.equal(entries, 1);
  assert.equal(pip.ownsBackground("first"), true);
  pip.onStatus(true);
  AppState.currentState = "background";
  pip.onStatus(false);
  assert.equal(pip.ownsBackground("first"), true);
  await harness.flush();
  assert.deepEqual(restored, [false]);
  assert.equal(pip.ownsBackground("first"), false);
  harness.unmount();
});

test("LibVLC picture-in-picture rejects entry promptly and respects a pause before return", async () => {
  const harness = createHookHarness();
  const AppState = { ...activeApp };
  const { useVideoPictureInPicture } = loadTypeScript("features/playback/hooks/useVideoPictureInPicture.ts", {
    react: harness.react, "react-native": { AppState },
  }, harness.timers);
  const restored = [];
  let rejected = 0;
  const render = playing => harness.render(() => useVideoPictureInPicture({
    session: "vlc", canEnter: true, playing, buffering: false, playbackControlledByReact: true,
    prepare: async () => {},
    enter: async () => {},
    onRestore: value => restored.push(value),
    onUnavailable: () => { rejected++; },
  }));

  const pip = render(true);
  await pip.enter();
  pip.onEntryRejected();
  assert.equal(pip.ownsBackground("vlc"), false);
  await harness.flush();
  assert.equal(rejected, 1);

  await pip.enter();
  pip.onStatus(true);
  pip.onEntryRejected();
  assert.equal(pip.ownsBackground("vlc"), true);
  render(false).onStatus(false);
  assert.deepEqual(restored, [false]);
  assert.equal(rejected, 1);
  harness.unmount();
});
