# SRKPlayer V3 — Smart video player modernization
Date: 2026-12-02. Baseline V2 head 882ec6e. Proposal, not implemented or device-certified. Original design inspired by familiar MX Player, YouTube and VLC interactions; no proprietary code/assets.
 
## Objectives
Fast, predictable local video playback with one session owner, original adaptive glass UI and accessible alternatives for every gesture. Preserve existing decoder selection, audio/subtitle tracks, sync offsets, A–B repeat and chapters. Avoid rebuilding working features.

## UX specification
- Top: back, ellipsized title, actual resolution/decoder capability, CC/audio settings, overflow.
- Center: previous, rewind, play/pause, forward, next; hide unavailable actions.
- Bottom: elapsed/remaining, buffered progress, chapter markers, preview bubble, speed, fit/zoom, lock and PiP. In portrait use a bottom sheet; landscape use compact rails; respect insets and 48dp touch targets.
- Auto-hide only during playback when no dialog, drag, TalkBack focus or lock affordance needs visibility. Pause keeps controls visible. Reduced-motion and high contrast support.
- Settings sheet: speed presets and custom rate, fit/fill/original, aspect ratio, audio track, subtitles, decoder, audio/subtitle offset, repeat, chapters, sleep timer and supported enhancements.
- Queue panel: next/previous, current item, autoplay toggle, reorder upcoming items, resume per file; never expose private media.

## Gesture contract
| Gesture | Action | Guard |
|---|---|---|
| Single tap | toggle overlays | wait for double-tap decision; no action on interactive child |
| Double tap L/R | configurable 5/10/15/30s relative seek | accumulate burst with one target and clamped range |
| Horizontal drag | seek preview; commit on release | dead zone, axis lock, cancel restores prior target |
| Left/right vertical drag | brightness/volume | clamp, exclude system edges, coalesce writes |
| Pinch | anchored zoom | two fingers, bounded scale, no simultaneous seek |
| Two-finger pan | translate zoomed content | only zoomed, clamp viewport |
| Hold | temporary 2x | restore prior speed on finalize, cancellation, app state or session change |
| Swipe down center | minimize when supported | disabled in lock/zoom, no accidental dismiss |
| Lock | suppress surface gestures | always show explicit accessible unlock |
| Timeline drag | preview timestamps/chapter/artwork | separate gesture owner; no surface pan |

## Architecture
```mermaid
flowchart TD
  A[Native gesture surface] --> B[Gesture arbitration]
  C[Accessible controls] --> D[Playback command coordinator]
  B --> D
  B --> E[HUD and preview]
  D --> F[Session and capability guard]
  F --> G[VideoSurface VLC or Media3]
  G --> H[Playback state snapshot]
  H --> E
  H --> C
  H --> I[Progress persistence]
```
Reuse hooks/usePlayerGestures.ts, components/player/PlayerGestureLayer.tsx, PlayerGestureHud.tsx, VideoPlayerControls.tsx, VideoSurface.tsx and app/player.tsx. Existing hook uses Exclusive pinch/long press/pan/tap with JS callbacks; audit long press cancellation and native event load first. Move transient preview/animation to UI-thread shared values where safe, coalesce native volume/brightness calls and isolate React progress rendering. Session generation guards all async callbacks. Feature flags for experimental gestures. No new dependency without license and build review.

## Ordered implementation
| ID | Priority | Deliverable | Acceptance |
|---|---|---|---|
| V3-01 | P0 | Baseline audit and playback command arbitration | exact-head build passes; document engines and existing gestures; one active session |
| V3-02 | P0 | Responsive glass overlay and overflow | 320/360/412dp, portrait/landscape, safe areas, 48dp, contrast, font scaling |
| V3-03 | P0 | Single/double tap state machine and accumulated seek | one seek target per burst, no accidental overlay toggles, clamp duration |
| V3-04 | P0 | Directional gesture arbitration and cancellation | 20 repetitions per gesture, zero wrong-axis action in scripted cases |
| V3-05 | P1 | Hold-to-2x and restore | prior speed restored on cancel, lock, background, source switch |
| V3-06 | P1 | Pinch/anchored pan and fit modes | no blank gaps or accidental seek; reset zoom per file |
| V3-07 | P1 | Seek preview and chapters | bounded cache, timestamp fallback, no decoding during every drag; no network fetch for local videos |
| V3-08 | P1 | Smart next/queue, autoplay and resume | preserve exact item/time, autoplay configurable, skip unsupported items with feedback |
| V3-09 | P1 | Capability-aware track/settings sheet | truthful engine labels, CC/audio/sync/AB/chapter controls, unsupported disabled |
| V3-10 | P1 | PiP/minimize transition | depends on V2-09; one media session, no audio duplication |
| V3-11 | P1 | Gesture customization and accessibility | toggles, sensitivity, invert, seek interval, reset, TalkBack alternatives |
| V3-12 | P0 | Performance and regression release gate | compare baseline; APK installed and tested; no critical regression |

## Measurable targets (not measured)
60Hz target frame budget 16.7ms; gesture HUD p95 feedback <=100ms; local seek p95 <=500ms on supported 1080p files; no stale seek after session swap; no unbounded preview cache (max 32 images); no sustained memory growth over 30 minutes; record actual p50/p95 and device/codec/engine. Test low-memory Android and a midrange device, 480p/1080p/4K, MP4/MKV, rotation, lock, interruptions, rapid track changes, malformed media and inaccessible URIs. Never claim frame-perfect decoding without engine support.

## Delivery
Use one scoped branch/PR per phase after V2 release gate, direct ChatGPT GitHub/Notion only. Run npm ci, npm run typecheck, npm run lint, web bundle and Android APK workflow. Keep prior successful APK and rollback via revert. Do not bypass required CI or claim device testing from build logs.

## V3-01 implementation checklist

- [x] Audit the V2 base at `dce203de`. Media3 takes seconds and LibVLC converts to milliseconds at the native boundary. The gesture surface already routes pinch, pan, hold and tap through Gesture Handler. Timeline and surface seeks used a shim plus a duplicate direct native call.
- [x] `70684b6` routes seeks through the shim, clears pending work when the media changes, and gives each mounted source and decoder generation its own guarded surface. A newly mounted player owns its own native ref and replaces the previous shared session.
- [x] Local TypeScript, lint, web bundling and focused session ownership checks passed.
- [x] Exact head `1521f3d` passed Android release APK assembly and upload. [V3-01 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46866141142)
- [ ] Verify on-device seek, resume, decoder fallback and audio handoff. Physical V2 release acceptance remains pending. V3 development started from the committed V2 base as requested.

## V3-02 implementation checklist

- [x] `7ab5769` adds video dimensions and actual decoder metadata to the header. The settings sheet opens at the bottom in portrait and at the side in landscape. Transport uses available actions to size its layout, and hidden controls leave the accessibility tree.
- [x] Keep controls visible while paused, while a screen reader is active, and during timeline scrubbing. Add an accessibility unlock action and honor reduced motion for overlay transitions.
- [x] Local TypeScript, lint and web bundling passed.
- [x] Exact head `bf87e8c` passed Android release APK assembly and upload. [V3-02 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46866663959)
- [ ] Test 320, 360 and 412dp layouts, landscape insets, font scaling, contrast and TalkBack on device.

## V3-03 implementation checklist

- [x] `1393704` defers single-tap toggling, shows seek feedback on a recognized edge burst, and sends one clamped seek after the burst settles. It uses the stored 5, 10, 15 or 30-second interval and drops pending work on lock, another gesture, backgrounding or source change.
- [x] TypeScript, lint, web bundling and focused timer checks for single taps, repeated taps, clamping and cancellation passed.
- [x] Exact head `c93de24` passed Android release APK assembly and upload. [V3-03 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46867074697)
- [ ] Verify gesture responsiveness and interaction with control buttons on device.

## V3-04 implementation checklist

- [x] `5592d36` locks each drag to its first decisive axis. Side and bottom 16dp gutters are reserved for system gestures. Horizontal seek previews commit only on successful release.
- [x] Multiple touches, cancellation, app backgrounding and gesture session replacement discard the seek preview. TypeScript, lint, web bundling and 20 scripted repetitions per case passed, with zero wrong-axis actions.
- [x] The V3-02 through V3-04 stack passed the Android release build against main and merged through PR #37. [Integration CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46882827257)
- [ ] Repeat the gesture matrix on a physical device.

## V3-05 implementation checklist

- [x] `36dae59` applies 2× as a temporary rate for the current playback session. The selected rate remains available for restoration when the gesture ends.
- [x] Release, native cancellation, an added pointer, lock, app backgrounding and source or decoder replacement end the hold. Scripted checks covered base rates of 0.75×, 1×, 1.25× and 2×. TypeScript, lint and web bundling passed.
- [x] Exact head `f075b29` passed Android release APK assembly and upload, then merged through PR #38. [V3-05 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46921741216)
- [ ] Verify hold behavior on a physical Android device.

## V3-06 implementation checklist

- [x] `f899209` anchors pinch zoom at the touch midpoint, clamps two-finger panning to the displayed frame, and resets zoom on file, fit, aspect or viewport changes. The existing fit selector now offers Original size and respects the saved mode after the video loads.
- [x] TypeScript, lint, web build and scripted geometry and gesture checks passed. The script covered fit modes, focal anchoring, translation bounds, pinch priority, extra touches and cancellation of an overlapping seek.
- [x] Exact head `d66a043` passed the Android release build. [V3-06 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46924333384)
- [ ] Verify frame clipping, focal tracking, Media3 TextureView playback performance and LibVLC gesture behavior on a physical Android device.

## V3-07 implementation checklist

- [x] `68e1ba8` adds chapter markers and chapter names to the existing seek bubble. The bubble follows the seek position and always shows the timestamp.
- [x] Eligible local Android sources can show a sampled frame after a short dwell. One decode at a time and a 12-frame cache per source bound work. The timestamp remains available for unsupported sources, failed decodes and timestamps beyond the native decoder limit.
- [x] TypeScript, lint, web bundling and scripted checks for local-only decoding, debounce, eviction and source changes passed.
- [ ] Android APK validation and physical checks for chapter placement, preview images and playback performance remain pending.

## V3-08 implementation checklist

- [x] `dcc736c` adds a queue autoplay switch, reordering for upcoming items, and automatic skip with feedback when an auto-advanced item fails to open. A manual skip action is available on playback errors.
- [x] Filter private folder records out of the queue. Reset the playback snapshot on transition and reuse saved progress for the exact target item.
- [x] TypeScript, lint, web bundling and scripted checks for private-folder filtering, reorder bounds, failure skips, wrapping and queue exhaustion passed.
- [ ] Verify queue transitions, resume position and failure feedback on Android. Workflow monitoring was skipped as requested.

## V3-09 implementation checklist

- [x] `e7eb52f` adds in-player engine selection with position preservation. Labels distinguish Media3 automatic selection from LibVLC software decoding or requested hardware acceleration.
- [x] Android Media3 embedded subtitles can be selected by a unique label or language. Ambiguous tracks are shown disabled. LibVLC keeps external subtitle selection and synchronization controls. The shared settings sheet explains unavailable chapters, synchronization and A–B repeat.
- [x] Add explicit speed presets, custom speeds from 0.50× to 2.00×, and explicit sleep-timer choices. Keep the existing audio, repeat, fit and aspect controls.
- [x] TypeScript, lint, web bundling and scripted checks for capability labels, subtitle selector ambiguity and custom speed parsing passed.
- [ ] Check subtitle selection, audio sync, engine switching, and settings layout on physical Android. APK workflow monitoring was skipped as requested.

## V3-10 implementation checklist

- [x] `1052415` enables Android 8+ picture-in-picture on Media3 through the existing native video surface. Enter from player settings or a deliberate downward swipe in the center when zoom is at 1×. Entry retains the active video and suppresses the TrackPlayer background handoff.
- [x] Reuse native Media3 play and pause actions. Track entry, return and dismissal, guard against duplicate requests, restore playback state, and pause on background dismissal.
- [x] TypeScript, lint, web bundling and scripted lifecycle and swipe eligibility checks passed.
- [x] `e4b4187` enables Android 8+ LibVLC picture-in-picture through the same settings action and downward swipe. The existing native view keeps playback through the activity pause, supplies the video aspect ratio where supported, and releases its PiP listener on exit or teardown. The existing playback owner suppresses background audio handoff and automatic queue advance during PiP.
- [x] TypeScript, lint, web and Android production bundling, and eight scripted playback checks passed for `e4b4187`, including native entry rejection handling and preserving a paused state on return.
- [ ] Validate native entry, return, dismissal, playback position and audio ownership on physical Android for both engines. The local release APK build was blocked by HTTP 403 during BlurView and KotlinAudio dependency resolution. No ADB devices were attached. APK workflow monitoring was skipped as requested.
- [ ] Add native LibVLC play and pause actions and a queue-aware Next action.

## V3-11 implementation checklist

- [x] `c70d7da` applies the configured left, right and horizontal swipe actions, sensitivity and vertical inversion. Playback Gestures settings now include independent gesture toggles, a 5/10/15/30-second seek interval and a gesture-only reset.
- [x] Quick seek and timeline accessibility actions share the configured interval. The player keeps explicit controls for volume, brightness, zoom and panning, speed, PiP, queue and unlock. Surface gestures yield to TalkBack.
- [x] TypeScript, lint, web bundling and scripted gesture checks passed for remapping, inversion, sensitivity bounds, cancellation and disabled shortcuts.
- [ ] Verify gesture and TalkBack interactions on physical Android. APK workflow monitoring was skipped as requested.

## V3-12 implementation checklist

- [x] `47bc999` scans the upcoming queue directly, avoiding temporary arrays and spread argument limits. Seven scripted regressions cover seek conversion, stale sessions, rapid edge taps, zoom bounds, preview cache and cleanup, queue privacy and failure handling, and picture-in-picture ownership and dismissal.
- [x] `node test/v3-playback-regressions.test.cjs`, TypeScript, lint, Vite production build and Android Metro production bundle passed.
- [x] Measured desktop queue lookup against `7637aa2` with Node 24 and synthetic queues. Each result reports p50/p95 in microseconds per lookup after warmup. Device playback timings remain open.

| Queue lookup | Baseline p50/p95 (µs) | Updated p50/p95 (µs) |
| --- | --- | --- |
| 1,000 items, middle | 4.40 / 6.86 | 4.02 / 5.03 |
| 1,000 items, wraparound | 10.84 / 16.16 | 8.14 / 14.91 |
| 10,000 items, middle | 25.25 / 47.47 | 19.22 / 38.76 |
| 10,000 items, wraparound | 68.06 / 246.04 | 39.68 / 80.09 |

- [x] Verified rollback APK from `f7bdc41` with a ZIP integrity check and SHA-256 `f51e87f529161c20de0141a703e52c28f0cae3d7e35cec8ce759a77f5839bc8f`.
- [ ] Build the release APK. Local Gradle `assembleRelease` reached native dependency resolution and was blocked by HTTP 403 from JitPack and Sonatype while loading the pinned BlurView 2.0.4 and KotlinAudio 2.1.0 dependencies. GitHub Actions monitoring was skipped as requested.
- [ ] Install the release APK and verify playback on low-memory and midrange Android devices. No ADB devices were attached. Cover 480p, 1080p and 4K MP4 and MKV on Media3 and LibVLC where supported, plus rotation, locking, interruptions, TalkBack, PiP, rapid track and queue changes, malformed media and inaccessible URIs.
- [ ] Record device, codec and engine for p50/p95 gesture HUD and local seek timings. Verify HUD p95 ≤100 ms, local seek p95 ≤500 ms for supported 1080p files, a 16.7 ms frame budget at 60 Hz, and no sustained memory growth over 30 minutes. Keep the release gate open until the device matrix passes.
