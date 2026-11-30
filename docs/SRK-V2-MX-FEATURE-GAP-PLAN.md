# SRK Player V2 — MX Player feature-gap audit and implementation plan

Audit baseline: main f7bdc41771b7884beb59e5362f24caeec14a02bb, successful Android CI https://github.com/saraswathandev-ops/srkplayer/actions/runs/46472586336. V2 work-in-progress ea54d115fda2efab0b1ec883c5ff1636d9878d68; its CI/runtime is unverified. Audit covers selected source paths, not APK reverse engineering, exhaustive repository search or device testing. Preserve current local media and playback architecture. Original UI and code only.

## Evidence and gaps

| Area | Evidence in SRK | Gap / acceptance |
|---|---|---|
| Quick controls | VideoPlayerControls.tsx V2: conditional decoder/subtitle/audio shortcuts, +/-10s, elapsed/total, always-visible speed | Test compact widths, landscape safe areas, TalkBack, overflow fallback, lock/auto-hide; no regression in seek |
| Gesture interaction | hooks/usePlayerGestures.ts and player.tsx | Verify cancellation and precedence; do not rebuild existing gesture engine; benchmark UI/JS frame times |
| Decoder | player.tsx handleCycleDecoderMode, VideoSurface.tsx | LibVLC cycles HW+/SW; non-VLC SW is not supported in this build. Replace ambiguous cycle with truthful capability-aware picker; preserve time/pause on switch, bound recovery |
| Audio tracks | handleCycleAudioTrack | List available tracks with language/title/current selection, no unsupported actions; persist selection per file when feasible |
| Subtitle tracks | player.tsx opens subtitle sheet only for VLC; document picker and VideoSurface native subtitleFile/Track | Audit both engines; embedded and external tracks, sidecar discovery, offset, size/position, subtitle gestures where supported. No unsupported format promises |
| A–B repeat, chapter navigation, audio/subtitle delays, precise/fast seek | Not found in inspected UI/adapter paths | Confirm full source/native APIs before implementation; independently test each supported capability; disable unavailable controls |
| System PiP | AndroidManifest.xml MainActivity lacks supportsPictureInPicture | Android lifecycle, aspect ratio, media controls; distinguish existing in-app mini-player from native PiP |
| Privacy | library.tsx marks folder private and shows lock icon | Verify filtering across search/home/recents/playlists; authentication and actual file protection are separate requirements; never present UI hiding as encryption |
| Network | network-stream.tsx accepts nonempty URL and creates media item | Validate supported URL schemes, errors/reconnect, history, sensitive URL handling; keep cleartext disabled unless explicit review |
| Local library | existing folder/list/grid, sorting, bulk actions, search, playlists | Compact original library UX, watch progress, new badge, metadata sheet, safe rename/move via Android scoped storage; audit existing handlers before adding |
| Audio | Existing TrackPlayer, audio-player and mini-player | Preserve background media session, queue and lyrics; modernize visual hierarchy and unify state |

## Phased plan (new V2 numbering; not a replacement for previous roadmap IDs)

| ID | Priority | Dependency | Deliverable and acceptance criteria |
|---|---|---|---|
| V2-00 | P0 | None | Reconcile open PRs, main head, exact-head builds, existing physical Android validation; review the partial V2 diff; no merge without approval |
| V2-01 | P0 | V2-00 | Design tokens and shared components, theme presets intact, 48dp targets, TalkBack, font scaling; no new library |
| V2-02 | P0 | V2-01 | Home/navigation: resume first, add media, compact dashboard, search/settings reachable; preserve routes and state |
| V2-03 | P0 | V2-01 | MX-style quick video UI: direct HW/subtitle/audio/speed where space permits, bounded +/-10s, timeline time labels, lock/overflow; test 320/360/412dp and landscape |
| V2-04 | P0 | V2-03 | Capability-aware decoder and audio track pickers; selected states, position/pause recovery, session isolation, unsupported controls hidden/disabled |
| V2-05 | P1 | V2-04 | Subtitle manager: inspect embedded/external sidecars and supported formats, font/position and sync controls when supported, scoped access; validate SRT/ASS and bitmap only if supported |
| V2-06 | P1 | V2-04 | Evaluate fast/exact seek, A–B repeat, chapter navigation and A/V delay; capability API first, no false HW+/SW or native support claims |
| V2-07 | P0 | V2-01 | Video library/folders: list/grid, status badges, search/sort/filter, metadata and safe file actions; preserve existing media; compare 1k/10k item benchmarks |
| V2-08 | P1 | V2-07 | Music player, playlists and shared mini-player: queue, artwork, repeat/shuffle, background handoff, audio focus, no duplicate sessions |
| V2-09 | P1 | V2-04,V2-08 | Native Android PiP, media session and lifecycle; preserve play/pause on enter/exit and no duplicate audio; physical-device tests |
| V2-10 | P1 | V2-07 | Network stream UX, privacy and diagnostics; scheme validation and timeout; no misleading privacy promises, test scoped storage and unauthorized access |
| V2-11 | P0 | V2-02..10 | Full regression: typecheck/lint/web/Android CI, APK, real-device startup/playback/gesture/layout/TalkBack, baseline-vs-candidate frame timing/memory/seek latency, approved merge only |

## Reference implementations and licensing

- MX public behavior: https://support.mxplayer.in/support/solutions/folders/43000574902 ; https://support.mxplayer.in/support/solutions/folders/43000574904 ; https://support.mxplayer.in/support/solutions/folders/43000574905
- Google Play local-player feature description: https://play.google.com/store/apps/details?id=com.mxtech.videoplayer.ad
- Just Player (Media3 minimalist controls): https://github.com/moneytoo/Player
- mpv-android (advanced playback settings and gestures): https://github.com/mpv-android/mpv-android
- VLC Android (track selection and native lifecycle): https://github.com/videolan/vlc-android

Use public behavior and original implementation. Review source file licenses, notices, transitive codec/native library licensing and redistribution obligations before copying or adding dependencies. No proprietary APK extraction, assets or branding. Do not claim MX feature equivalence until runtime tests.

## Delivery rules
Direct ChatGPT with GitHub/Notion only; no Codex or external model API. One scoped task at a time, existing V2 branch, draft PR, exact SHA CI. Prior main success does not validate V2. Physical Android acceptance and unresolved CI/PR blockers must be reconciled before further feature work under the existing automation gate. No automatic merge, publish, credentials or workflow changes. All remaining tasks proposed/unapproved until explicitly selected.
