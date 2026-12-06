# Changelog

## 3.0.0 — 2026-12-06

A ground-up repair of RoYT 2.4.5 for the current Reddit and YouTube.

### Fixed

- Replaced the retired `api.reddit.com` request paths.
- Replaced the dead `search.json?syntax=cloudsearch` search with Reddit's
  server-rendered search page (signed in) and Arctic Shift (signed out).
- Quoted search ids so video ids containing `-` work.
- Added a background network worker: host allow-list, cookies, timeouts,
  retries with backoff, per-host rate limiting, cooldowns, caching and
  diagnostics.
- Comment loading now falls back from Reddit JSON to Arctic Shift to PullPush.
- Repaired "load more": `/api/morechildren` (no `.json`), legacy rendered
  responses and `/z/<child>.json` fallback.
- Added archived-thread detection; voting/replying are disabled with an
  explanation, and Reddit's error message is shown.
- Replaced the no-op HTML sanitiser with an allow-list sanitiser over an inert
  document.
- Fixed the `modhash` null crash and the missing `Preferences.getString` call.
- Rebuilt YouTube DOM handling with selector fallbacks, debounced SPA
  observation, stale-request cancellation, clean unmount/re-mount.
- Rebuilt the options page and added mirror preference, diagnostics, cache
  reset and per-channel overrides.
- Added ueddit.com mirror links throughout.
- Added Chrome MV3 and Firefox MV3 builds, packaging and hashes.

### Added

- 18 unit tests, 18 deterministic Playwright scenarios and a live test harness.
- `docs/REVERSE_ENGINEERING.md`, `docs/FIXES.md`, `docs/TESTING.md` and
  `evidence/` captures.
- `npm run build`, `npm run lint:firefox`, `npm run test:legacy`.

### Removed

- Handlebars runtime (templates contained no Handlebars expressions; the UI is
  built with DOM APIs instead).
- `api.reddit.com`, `syntax=cloudsearch`, MV2-only entry points.
- Broken global-selector report/preview code paths.
