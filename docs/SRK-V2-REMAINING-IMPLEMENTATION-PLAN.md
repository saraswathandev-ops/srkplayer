# SRKPlayer V2 — Remaining work and release checklist
The V2 baseline merged to `main` through PR #27. Follow-up PRs #28–#32 are combined on one branch for integration with the current player. Physical Android verification remains open.

## Current verification

| Task | Source and status | Verification |
|---|---|---|
| Build baseline | `dce203de` restores the `clearAllVideos` export. | Exact-head TypeScript, lint, web build and Android APK passed. [PR #27 CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46849883201) |
| V2-05 sidecar discovery | `904c232` adds LibVLC same-name sidecar lookup for directly accessible files. | APK verified at `ffa527a`. Device playback, appearance controls and Media3 sidecars remain unverified or pending. [PR #28](https://github.com/saraswathandev-ops/srkplayer/pull/28) · [CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46851152423) |
| V2-10.2 network streaming | `f84e141` validates HTTPS input and adds foreground Media3 streaming with retry. `f86b6f0` arms the startup timeout before load callbacks. | The source PR passed the APK build. Device tests for signed URLs, HLS, timeout, retry and redirects remain pending. [PR #30](https://github.com/saraswathandev-ops/srkplayer/pull/30) |
| V2-10.3 diagnostics | `825fd90` adds bounded, opt-in decoder outcome logs and copy/clear controls. | APK verified at `eb43259`. Device acceptance and LibVLC codec reporting remain pending. [PR #29](https://github.com/saraswathandev-ops/srkplayer/pull/29) · [CI](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46851638157) |
| V2-11.4 release | Rollback APK from `f7bdc41` retained. SHA-256 `f51e87f529161c20de0141a703e52c28f0cae3d7e35cec8ce759a77f5839bc8f`. | PR #19 proposes a LibVLC/Kotlin upgrade beyond the working 3.6.0 build. PR #23 adds a separate deployment monitor. Both are still failing drafts. Device smoke test and explicit approval remain pending. [Rollback release](https://github.com/saraswathandev-ops/srkplayer/releases/tag/latest) |

## Remaining roadmap (nine originally planned tasks)
| ID | Priority | Deliverable | Acceptance / dependency |
|---|---|---|---|
| V2-09.1 | P1 | Native Android PiP | inspect MainActivity/manifest, API 26+, aspect ratio, preserve position, no duplicate audio; real-device enter/exit |
| V2-09.2 | P1 | PiP actions/lifecycle | play/pause/next only when valid; lockscreen/background/rotation/return, release resources |
| V2-10.1 | P0 | Private folders | authentication and filter everywhere, app-private storage or encryption threat model; migration/restore; lock icon alone is not protection |
| V2-10.2 | P1 | Network streaming | validate allowed HTTPS schemes and URL input, timeout/retry, redact secrets, no global cleartext enable |
| V2-10.3 | P1 | Diagnostics | local opt-in redacted logs, engine/codec/error info, export user-controlled, no sensitive paths |
| V2-11.1 | P0 | 1k/10k media benchmarks | scan time, first render, paging, scroll frame times, peak RAM and DB query plans, baseline comparison |
| V2-11.2 | P0 | Android regression | exact-head typecheck/lint/web/APK; install and playback on real device; rotation/audio focus/storage permissions |
| V2-11.3 | P0 | UI/gesture acceptance | portrait/landscape, 320/360/412dp, TalkBack, lock, double-tap, swipe, pinch, resume and cancellation |
| V2-11.4 | P0 | Release/merge | reconcile open PRs, successful exact-head CI, APK smoke test, explicit approval, retain rollback artifact |

### V2-10.3 checklist

- [x] Add opt-in local playback diagnostics in `825fd90`. The latest 100 entries contain fixed decoder and outcome labels and available recognized codec families. Settings reuses the existing log viewer, clipboard export and clear action. TypeScript, lint, web bundle, and focused retention, redaction and clear checks passed.
- [ ] Verify the Android APK and device behavior for opt-in, decoder fallback, copying and clearing. LibVLC codec metadata is currently unavailable in the player bridge.

## Carry-over gaps from partially completed phases
- V2-09 includes Android 8+ Media3 PiP with native play and pause controls in `1052415` and LibVLC PiP entry and lifecycle in `e4b4187`. Physical verification, native LibVLC play and pause actions, and a queue-aware Next action remain pending.
- V2-05: check LibVLC sidecar discovery and loading on Android. Subtitle appearance controls and Media3 sidecars remain pending.
- V2-07.4: validate duration units, other formats, exact counts and large-library search latency; current legacy normalization heuristic can misclassify long items.
- V2-07.5: background metadata extraction for unplayed videos; codec/container facts, dimensions on both engines; currently playback-derived.
- V2-07.6: safe rename/move via Android scoped storage, external MediaStore consent and failure recovery; currently app-owned physical delete only. Test partial failure, recycle/restore, shared clip sources.
- V2-08.1
  - [x] `42f7915` applies the audio-only filter and search in SQLite before paging Favorites, Recent and Most Played. TypeScript, lint, web bundling and SQLite checks for filtered pages, sort order, escaped search and existing mixed-media callers passed.
  - [ ] Verify the Android APK and audio navigation on device. Database-side grouping beyond 5,000 songs and full queue pagination remain pending.
- V2-08.2: persist queue IDs/order/index/position/repeat/shuffle with bounded storage, restore only existing media, no auto-start unless user opts in. Native queue edit races require device tests.
- V2-08.3: verify mini-player mounting across actual native navigation; responsive controls and system insets.
- V2-08.4: test notification/headset/focus interruptions, permanent loss, process death, manual pause during focus loss.
- V2-08.5: artwork caching/deduplication, invalidation, embedded artwork limits; local LRC and online lookup device verification.
- V2-01 through 08: all unverified UI/runtime acceptance remains pending.

## V2-07.4 and V2-11.1 SQLite benchmark

- [x] `f02d00f` adds a partial SQLite index that supports the existing media-type filter, descending date order and rowid tie-breaker. The query plan no longer uses a temporary sort for that path. Applying the index twice preserved results for both media types, deleted rows and duplicate timestamps.
- [x] Compared in-memory SQLite 3.53.1 query timings on the Cloud host with 101 runs per case, 30 rows per page and synthetic data. Midpoint page p95 improved from 0.350 to 0.102 ms at 1,000 rows and from 2.734 to 0.241 ms at 10,000 rows. The 10,000-row no-match search p95 rose from 2.022 to 2.185 ms in the same run.
- [ ] Measure on Android with real media. Scan time, first render, scroll frame time, peak memory, duration units and native search latency remain unverified.

## Release policy
Do not interpret a commit as a passing test. Fix CI first; verify exact SHA rather than prior main success. Preserve main and use ordinary PR merge (no force push, no bypass), retain previous APK. If GitHub rejects merge or CI is failed/pending, report accurately. Direct ChatGPT workflows; no Codex/external model API. V3 smart player plan is separate and follows the release gate.

## Implementation and validation checklist

- [x] Restore the `clearAllVideos` export in `dce203de`. The exact PR #27 head passed dependency installation, TypeScript, lint, web bundling, and Android release APK assembly and upload. [CI run 46849883201](https://github.com/saraswathandev-ops/srkplayer/actions/runs/46849883201)
- [x] Implement the V2-05 subtitle sidecar lookup in `904c232`. LibVLC can find a matching SRT, ASS, SSA or VTT next to a directly accessible local video from its subtitle sheet. The manual picker remains available for scoped storage URIs. TypeScript, lint, web bundling, and focused lookup checks passed. [Draft PR #28](https://github.com/saraswathandev-ops/srkplayer/pull/28)
- [ ] Test subtitle loading on a device, including external storage. Subtitle appearance settings and Media3 sidecars remain pending.
- [ ] Complete the remaining PiP actions, private-folder acceptance and V2-07 and V2-08 carry-over work listed above.
- [ ] Run V2-11.1 benchmarks and the physical Android regression and UI acceptance checks for V2-11.2 and V2-11.3. Device results are unverified.
- [x] Combine PRs #28–#32 on current `main`, preserving their source commits. `758e729` fits subtitle sidecar lookup into the current track sheet. `2dac4a8` adapts streaming to the current playback session, and `bf9140d` keeps streams in the foreground.
- [x] TypeScript, lint, web build and Android production bundling passed for integrated code at `bf9140d`.
- [ ] Complete V2-11.4 by verifying the combined release APK and device smoke test. Local Gradle on `bf9140d` stopped at HTTP 403 while resolving the existing BlurView and KotlinAudio artifacts. The previous release artifact is retained.
