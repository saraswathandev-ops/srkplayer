# SRKPlayer V2 — Remaining work and release checklist
2026-12-02. Baseline feature/srkplayer-ui-v2 at 882ec6e. PR #27. Source changes committed through V2-08.5; exact-head CI failed (run 46849283454, TypeScript missing clearAllVideos export); a restoration fix accompanies this document. Build verification pending. No device verification recorded.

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

## Carry-over gaps from partially completed phases
- V2-05: external subtitle sidecar discovery, font/position, Media3 support only where native capability verified.
- V2-07.4: validate duration units, other formats, exact counts and large-library search latency; current legacy normalization heuristic can misclassify long items.
- V2-07.5: background metadata extraction for unplayed videos; codec/container facts, dimensions on both engines; currently playback-derived.
- V2-07.6: safe rename/move via Android scoped storage, external MediaStore consent and failure recovery; currently app-owned physical delete only. Test partial failure, recycle/restore, shared clip sources.
- V2-08.1: database-side grouping beyond 5,000 songs, full audio-only favorites/recent/most-played queries, full queue pagination.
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
