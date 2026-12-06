# Fix log

Every entry names the original behaviour, the replacement, and the evidence
that it works.

## 1. Manifest and background architecture

**Original:** Manifest V2, permissions limited to `https://api.reddit.com/` and
`storage`, all network calls made from the content script (page CORS).

**Fix:** Manifest V3 for Chromium with `background.service_worker`; a separate
`manifest.firefox.json` uses Firefox's MV3 event page. All network calls go
through `background.js`, which has host permissions, cookies and a queue.

**Evidence:** `npm run build`; `evidence/build.txt`; Firefox `web-ext lint`
reports 0 errors/0 warnings (`evidence/firefox-lint.txt`); `web-ext run
--args=-headless` installed the add-on.

## 2. Dead/misconfigured API base

**Original:** Every request uses `https://api.reddit.com/...`.

**Fix:** Use `https://www.reddit.com` for thread JSON, search HTML and write
APIs. `api.reddit.com` is no longer used.

**Evidence:** `evidence/api-matrix.txt`.

## 3. Search

**Original:** `api.reddit.com/search.json?syntax=cloudsearch&q=(url:ID) AND (...)`.

**Fix:** Two sources:
1. signed-in: `https://www.reddit.com/search/?q=url:"<id>"&sort=relevance&t=all&limit=100`,
   parsed from old-Reddit server-rendered markup;
2. signed-out or blocked: Arctic Shift `/api/posts/search?url=...` with a
   `youtu.be` retry.

Every result is re-validated with the URL parser, and ids are quoted to survive
Lucene's `-` negation.

**Evidence:** E2E happy, mirror, empty and error scenarios; live signed-in
search returned 65 subreddits for the Rick Astley video and 46 for the Star
Wars trailer; live anonymous search returned 65 groups from Arctic Shift
(`evidence/live-*.json`).

## 4. Comment loading

**Original:** `/r/<sub>/comments/<id>.json` on `api.reddit.com`.

**Fix:** Reddit JSON when a session is available, Arctic Shift tree
(`/api/comments/tree`) otherwise, PullPush as the final fallback. Every source
is normalised into one schema and sorted locally.

**Evidence:** live `source: "reddit"` and `source: "arctic"` runs;
`evidence/live-auth-starwars.json`, `evidence/live-anon-mirror.json`.

## 5. Session/modhash crash

**Original:** `threadData[0].data.modhash.length` throws when `modhash` is
`null`; `Preferences.getString` does not exist.

**Fix:** `modhash` is optional in the model; identity is fetched from
`/api/me.json`, cached for five minutes, and refreshed before writes.
`Preferences.get` is used correctly.

**Evidence:** unit tests; E2E mirror scenario where `/api/me.json` returns 403
and writes are disabled instead of crashing; live anonymous run.

## 6. "Load more" endpoint

**Original:** per-child `/z/<child>.json` only.

**Fix:** Try `/api/morechildren` (no `.json`), detect Reddit's legacy
rendered-HTML response and resolve missing bodies through
`/r/<sub>/comments/<id>/z/<child>.json`.

**Evidence:** live Star Wars run: 499 → 500 comments after clicking "Load more";
`evidence/live-write-starwars.json`; E2E load-more test.

## 7. Archived threads

**Original:** only the six-month "preserved" flag hid the reply box; vote
buttons stayed active and failed with a generic HTTP error.

**Fix:** `archived`/6-month detection; voting and replying are disabled with an
explanatory notice; save and read still work. Reddit's JSON error message (for
example "This thing is archived...") is surfaced.

**Evidence:** live archived Rick Astley run: 952/952 vote buttons disabled,
notice shown, save and load-more still succeed; `evidence/live-archived.png`.

## 8. XSS / HTML sanitiser

**Original:** `Utilities.parseHTML` removal loops use `bodies.length` for every
tag type, so they remove nothing; the function is used on remote comment
content.

**Fix:** `sanitizeHTML` parses in an inert document, applies a tag allow-list,
an attribute allow-list, strips `on*`, `style`, `id`, `class`, form/media tags,
validates URLs and forces safe link attributes. Remote HTML is never assigned to
`innerHTML`.

**Evidence:** `evidence/legacy-bugs.txt` shows the original script/iframe/style
surviving; unit tests cover script, iframe, javascript: href, onerror, `<font>`
unwrapping and relative links; E2E asserts no script/iframe/on* elements and
`window.__royt_xss === undefined`.

## 9. Error handling

**Original:** no timeouts, no backoff, 403 retried four times, HTTP 0/301/302
treated as success, missing assets, write errors throw again on a missing
loading screen.

**Fix:** per-request timeouts, exponential backoff, retry only on 408/422/429/5xx,
host cooldowns, response cache, structured error codes, per-source attempt log,
`details` in the error panel, retry and mirror buttons.

**Evidence:** E2E error/thread-error/malformed scenarios; live error screenshot
with an unreachable endpoint (`evidence/live-error.png`).

## 10. YouTube DOM and SPA lifecycle

**Original:** brittle channel selector, function-as-boolean, observer without
debounce/teardown, no re-mount after YouTube re-renders.

**Fix:** selector fallbacks (`#owner ytd-channel-name`, `#owner-name a`,
`meta[itemprop=author]`, document title), `isVideoPage()` called correctly,
debounced observers on `yt-navigate-finish`/`yt-page-data-updated`/`popstate`,
generation counter to ignore stale async results, clean unmount before mount,
re-mount when YouTube replaces the comments area.

**Evidence:** E2E SPA navigation test (ready → empty for a new video → ready
when returning) and live console logs showing re-mount + successful reload.

## 11. UI and settings

**Original:** Handlebars (unused templates), global selectors, broken options
page markup (`<ul>` vs `div` selectors), no mirror preference.

**Fix:** DOM-built UI, delegated events, accessible buttons/labels, scoped CSS,
new options page (defaults, thresholds, exclusions, sort, mirror preference,
diagnostics, cache reset), per-channel toggle in the header.

**Evidence:** E2E channel-toggle, switch-to-YouTube and options tests;
`evidence/options.png`.

## 12. ueddit mirror

**Original:** no mirror.

**Fix:** Every thread, empty state and error panel links to the matching
`ueddit.com` page. It is not used as a data API because the Redlib instances
behind it are protected by Anubis/Cloudflare.

**Evidence:** ueddit probe table in `docs/REVERSE_ENGINEERING.md`;
"Open on ueddit" buttons visible in screenshots.

## 13. Comment submission responses

**Original:** assumed every write returned ordinary JSON; no cleanup if the
response shape differed.

**Fix:** `/api/comment` responses are normalised for both modern JSON and the
legacy rendered `content`/`contentText` shape used by old-Reddit sessions. The
new comment is resolved through `/z/<id>.json` when possible; otherwise a safe
local object is built. The live test posts a real comment to r/test, verifies
"Comment posted.", edits it and verifies "Comment updated.", then deletes it
and verifies "Comment deleted."

**Evidence:** `evidence/live-comment.json`, `evidence/live-comment-posted.png`.

## 14. Build and packaging

**Original:** Firefox-only zip assumption.

**Fix:** `npm run build` produces unpacked Chrome and Firefox directories plus
versioned zips with SHA-256 hashes; `web-ext lint` is clean; Firefox loads the
temporary add-on headlessly.

**Evidence:** `evidence/build.txt`, `evidence/firefox-lint.txt`,
`evidence/firefox-web-ext.txt`.
