# Testing and evidence

## Environment

| Component | Version |
| --- | --- |
| macOS (Apple silicon) | 14.x |
| Node.js | 24.15.0 |
| Playwright | 1.65.2 |
| Chromium used by Playwright | 1255 (Chrome for Testing) |
| Firefox | 157.0 |
| web-ext | 10.9.0 |
| Reddit session | a live Reddit session (cookies exported to `/tmp`; never committed) |

## Automated tests

### Unit tests — 18/18

```bash
npm test
```

Coverage:

- YouTube video id parsing for `watch`, `youtu.be`, `shorts`, `embed`, `live`,
  extra parameters and invalid input.
- URL/link matching, including rejecting a different video.
- Post normalisation and validation.
- Comment tree normalisation (nested replies, `more` markers, malformed rows,
  caps, truncation, orphan handling).
- Sorting (`top`, `new`, `old`, `controversial`, `confidence`).
- old-Reddit search HTML parsing (entities, scores, comments, dates, login
  wall, wrong-video filtering).
- HTML sanitising (script, iframe, style, `on*`, `javascript:`, `<font>`
  unwrapping, relative link rewriting).
- Relative time formatting, epoch conversion.
- Reddit thread JSON parsing and rejection of malformed payloads.
- Grouping/sorting by subreddit and ueddit URL construction.

Output saved in `evidence/unit-tests.txt`.

### Deterministic browser tests — 18/18

```bash
npm run test:e2e
```

The suite launches the real unpacked extension in Chromium and intercepts
`youtube.com/watch*` with a fixture page. The extension's endpoints are pointed
at a local mock Reddit server (`tests/mock-server.mjs`) through the same
`royt:endpoints` storage key used by the production code, so the real network
worker, parsers, renderer and event handlers are exercised.

Scenarios:

1. Happy path renders two subreddit tabs and the full comment tree.
2. Comment HTML is sanitised (no script/iframe/`on*`; `window.__royt_xss`
   undefined).
3. Mirror fallback when Reddit is signed out and blocking.
4. Empty state when no thread links to the video.
5. Error state when every search source fails.
6. Thread error with per-source attempt details.
7. Malformed Reddit JSON falls back to the mirror.
8. "Load more" appends replies (`c9`).
9. Reply form posts a comment, edits it and deletes it.
10. Vote and save round-trips send `dir=1`, `dir=0`, `/api/save` and
    `/api/unsave`.
11. SPA navigation tears down and reloads for a new video (ready → empty →
    ready).
12. Switching to YouTube comments shows YouTube and the return pill; clicking
    the pill restores Reddit.
13. Per-channel toggle persists `channelDisplayActions` and hides Reddit.
14. `preferMirror` uses Arctic Shift even when signed in and makes no Reddit
    search request.
15. Report dialog sends exactly one report with the selected reason.
16. Settings gear opens the options page.
17. Options page renders, saves settings and clears the cache.
18. No uncaught page errors during the suite.

`evidence/e2e-report.json` contains the machine-readable results. The same
suite was run against the packaged Chrome build:

```bash
npm run build
ROYT_EXT_SOURCE=dist/chrome node tests/e2e/run.mjs
```

Both runs pass 18/18 (`evidence/e2e-report-source.json`,
`evidence/e2e-report-dist-chrome.json`). The test runner adds localhost host
permission to a temporary copy of the manifest; the shipped manifests do not
request it.

## Live tests

Live tests use real YouTube and Reddit. They require a signed-in Reddit session
for the authenticated cases. Cookies are exported to a local JSON file and read
through `ROYT_COOKIES` (default `/tmp/reddit-cookies.json`); no cookie values
are written to this repository.

```bash
# ready state, signed in, recent Star Wars trailer (46 threads, 499 comments)
node tests/e2e/live-shot.mjs --video=-2--8j4JRcI --mode=auth \
  --shot=evidence/live-auth-starwars.png --json=evidence/live-auth-starwars.json

# ready state, signed out, Rick Astley video served by Arctic Shift
node tests/e2e/live-shot.mjs --video=dQw4w9WgXcQ --mode=anon \
  --shot=evidence/live-anon-mirror.png --json=evidence/live-anon-mirror.json

# archived thread (read-only)
node tests/e2e/live-shot.mjs --video=dQw4w9WgXcQ --mode=auth \
  --shot=evidence/live-archived.png --json=evidence/live-archived.json

# write round-trips on a recent thread
node tests/e2e/live-write.mjs --video=-2--8j4JRcI \
  --shot=evidence/live-write-starwars.png --json=evidence/live-write-starwars.json

# archived thread: votes disabled, save/load-more still work
node tests/e2e/live-write.mjs --video=dQw4w9WgXcQ \
  --shot=evidence/live-write-archived.png --json=evidence/live-write-archived.json

# post, edit and delete a real comment in r/test (immediately cleaned up)
node tests/e2e/live-comment.mjs --shot=evidence/live-comment-posted.png \
  --json=evidence/live-comment.json

# error handling: point every source at a dead local port
node tests/e2e/live-shot.mjs --video=dQw4w9WgXcQ --mode=anon \
  --endpoints=http://127.0.0.1:9 --shot=evidence/live-error.png \
  --json=evidence/live-error.json
```

### Live results

| Run | State | Source | Threads | Comments | Notes |
| --- | --- | --- | ---: | ---: | --- |
| `live-auth-starwars` | ready | reddit | 46 | 499 | signed in, not archived |
| `live-anon-mirror` | ready | arctic | 65 | 368 | signed out, archived thread |
| `live-archived` | ready | reddit | 65 | 476 | archived notice, votes disabled |
| `live-error` | error | — | 0 | 0 | `UNAVAILABLE`, all sources attempted |
| `live-write-starwars` | ready | reddit | — | 499 → 500 | vote 1→2→1, save/unsave, load-more |
| `live-write-archived` | ready | reddit | — | 476 → 477 | 952/952 votes disabled, save/unsave, load-more |
| `live-comment` | ready | reddit | 3 | 2 → 3 → 2 | posted a real comment to r/test, edited it ("Comment updated."), deleted it ("Comment deleted.") |
| `live-packaged-chrome` | ready | reddit | 46 | 499 | same result using the packaged `dist/chrome` build, not the source tree |

`evidence/live-error.json` shows the deliberate failure; the page still renders
a usable panel with retry, Reddit search, ueddit mirror and YouTube comment
buttons.

## Firefox

```bash
npm run build
npx web-ext lint --source-dir dist/firefox --self-hosted
npx web-ext run --source-dir dist/firefox \
  --firefox=/Applications/Firefox.app/Contents/MacOS/firefox \
  --args=-headless --no-reload --start-url about:blank
```

- Lint: **0 errors, 0 notices, 0 warnings** (`evidence/firefox-lint.txt`).
- Load: `Installed ... as a temporary add-on` (`evidence/firefox-web-ext.txt`).

The extension content script itself was exercised in Chromium. Firefox was
verified to install the same codebase; its MV3 event page uses
`background.scripts` rather than `service_worker`.

## Screenshots

| File | What it shows |
| --- | --- |
| `evidence/live-auth-starwars.png` | signed-in live YouTube page, 46 subreddits, 499 comments |
| `evidence/live-anon-mirror.png` | signed-out live page served by Arctic Shift |
| `evidence/live-archived.png` | archived thread notice and disabled voting |
| `evidence/live-write-starwars.png` | recent thread after write round-trips |
| `evidence/live-error.png` | live error panel with source attempts |
| `evidence/live-comment-posted.png` | a real comment posted and edited through RoYT, then deleted |
| `evidence/live-packaged-chrome.png` | the packaged Chrome build running on live YouTube |
| `evidence/mock-happy.png` | deterministic happy path (`r/testsub`, nested replies) |
| `evidence/mock-mirror.png` | mirror fallback |
| `evidence/mock-empty.png` | no-threads state |
| `evidence/mock-error.png` | all-sources-failed state |
| `evidence/options.png` | settings page |

## Reproducing the original defects

```bash
npm run test:legacy
```

This evaluates the unmodified `legacy/original/script.js` in jsdom and asserts
that the old `parseHTML` leaves `<script>`, `<iframe>` and `<style>` intact, that
`isVideoPage` is a truthy function reference, and that the extension-resource
path is missing the `royt/` prefix. Output: `evidence/legacy-bugs.txt`.

## Caveats

- Reddit's block page and rate limits depend on IP, account and time. A live run
  can legitimately produce the error state; the retry and mirror paths are part
  of the design. The deterministic suite is the stable regression gate.
- Arctic Shift is a free service with dynamic limits; when it answers 422/429
  the UI explains the cooldown instead of hanging.
- The mock server is test-only and is never packaged.
- Cookie export is intentionally manual; no credentials or session tokens are
  stored in the repository or the extension.
