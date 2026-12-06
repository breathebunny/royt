# Reverse engineering RoYT

This document records how the original `mustafakalash/royt` extension works,
what broke, and what the replacement does instead. It is both a map of the old
code and a record of the live probes used to design the fix.

## 1. The original repository

`mustafakalash/royt` v2.4.5 is a Firefox WebExtension (Manifest V2) that inserts
a Reddit comment section above YouTube's comments.

| File | Lines | Purpose |
| --- | ---: | --- |
| `manifest.json` | 40 | MV2 manifest, permissions only `https://api.reddit.com/` + `storage` |
| `royt/script.js` | 2,339 | everything: application, HTTP, prefs, UI, Reddit API |
| `royt/templates.html` | 261 | Handlebars templates and inline SVG assets |
| `royt/style.css` | 828 | comment-section styling |
| `royt/handlebars-v4.7.7.js` | 352 KB | template compiler (templates contain no Handlebars expressions) |
| `royt/snuownd.js` | 100 KB | Reddit-flavoured markdown renderer |
| `options/*` | — | settings UI |
| `_locales/*` | — | 87 localisation keys |

### Runtime structure

```
royt_initialise()                         (script.js:2330)
└─ new RoYT.Application()                 (script.js:14)
   ├─ Preferences.initialise()            storage.sync, async but not awaited
   ├─ new LocalisationManager(callback)   browser.i18n; callback via rAF
   ├─ MutationObserver(ytd-app)           watches YouTube SPA navigation
   ├─ getCurrentVideoId()                 parses ?v= from location.search
   └─ new CommentSection(videoId)         (script.js:411)
      ├─ getExtensionTemplates()          XHR moz-extension://.../templates.html
      ├─ LoadingScreen
      ├─ Reddit.Request(search)           api.reddit.com/search.json
      ├─ validateItemFromResultSet()      checks domain + v= parameter
      ├─ group by subreddit → tabs
      ├─ Reddit.Request(thread)           api.reddit.com/r/sub/comments/id.json
      └─ new CommentThread()              (script.js:946)
         ├─ post header, score, sort, save, report
         ├─ new Comment() for each child  (script.js:1398, recursive)
         ├─ new LoadMore()                (script.js:1699)
         ├─ new CommentField()            replies/edits with markdown preview
         └─ vote/save/report HTTP calls   with `uh` modhash
```

The user's Reddit session was reused through `XMLHttpRequest` with
`withCredentials = true` and the `uh` (modhash) parameter, not OAuth.

### Original request flow

1. Search Reddit for posts whose URL points at the video:
   `https://api.reddit.com/search.json?syntax=cloudsearch&q=(url:<id>) AND (site:youtube.com OR site:youtu.be)`
2. Validate each result by parsing the `v=` parameter (or the `youtu.be` path)
   and comparing it to the current video id.
3. Drop six-month-old posts with zero comments.
4. Group by subreddit, sort groups by score, render one tab per subreddit.
5. Download `https://api.reddit.com/r/<sub>/comments/<id>.json?sort=<sort>`.
6. Read `modhash` from the post listing and use it for write requests:
   `/api/vote`, `/api/save`, `/api/unsave`, `/api/comment`,
   `/api/editusertext`, `/api/del`, `/api/report`, `/api/morechildren`.
7. "Load more" uses the per-child comment endpoint
   `/r/<sub>/comments/<id>/z/<child>.json`.

## 2. What broke

### 2.1 API host and endpoints

Live probes on 2026-12-06 (Chrome session, signed in as the test account)
showed:

| Request | Result |
| --- | --- |
| `https://api.reddit.com/search.json?...` | **403** HTML "You've been blocked by network security" |
| `https://www.reddit.com/search.json?q=url:"dQw4w9WgXcQ"` | **403** HTML block page |
| `https://old.reddit.com/search.json?...` | **403** / 302 to login |
| `https://oauth.reddit.com/search?...` (no token) | **403** |
| `https://www.reddit.com/r/teenagers/comments/1xqxqxj.json` (anonymous) | **403** HTML block page |
| same request with session cookies | **200**, 12 KB JSON, `modhash` present |
| `https://www.reddit.com/search/?q=url:"dQw4w9WgXcQ"` with session | **200**, 100 server-rendered results |
| same search anonymous | **302** to `/login/?reason=lor2` |
| `https://old.reddit.com/search?...` from extension background | **403** |
| `https://www.reddit.com/api/me.json` with session | **200** |
| `POST https://www.reddit.com/api/vote` with session + `uh` | **200** (`{}`) |
| `POST .../api/vote` on an archived post | **400** `{"message":"This thing is archived and may no longer be voted on"}` |
| `POST .../api/morechildren.json` | **403** block page |
| `POST .../api/morechildren` | **200** (legacy rendered `content` HTML for old-Reddit sessions) |
| `GET .../r/<sub>/comments/<id>/z/<child>.json` | **200** normal JSON listing |

The original extension only had permission for `https://api.reddit.com/`, used
`api.reddit.com` for every request, and used the retired
`syntax=cloudsearch` search dialect. Even with the host fixed, anonymous
searches still return a block page; the working search path is the
server-rendered old-Reddit search page, and the working read path for threads is
the `.json` endpoint **with the user's session**.

### 2.2 Search syntax

Reddit's search grammar treats `-` as a negation operator. A video id such as
`-2--8j4JRcI` returns zero results with `q=url:-2--8j4JRcI` but works with
`q=url:"-2--8j4JRcI"`. The fixed client always quotes the id and validates the
returned link with a real URL parser.

### 2.3 Comment loading

`/api/morechildren.json` is blocked by Reddit's edge when called from an
extension origin, but `/api/morechildren` (no suffix) is allowed. For accounts
that use old Reddit, that endpoint returns **rendered HTML** in `content`
instead of the usual `body`/`author` fields. The fixed client handles both
shapes and falls back to `/r/<sub>/comments/<id>/z/<child>.json`, which returns
normal JSON.

### 2.4 YouTube DOM

The old selectors still mostly exist (`ytd-comments#comments`,
`ytd-item-section-renderer#sections`), but the channel-name selector is no
longer reliable:

- Old: `ytd-channel-name.ytd-video-owner-renderer div:nth-child(1)`.
- Current: `#owner ytd-video-owner-renderer` containing `#owner-name` and
  `ytd-channel-name`; `#attributed-channel-name` is another fallback.
- `ytd-app` is still the SPA root, and `yt-navigate-finish` fires on navigation.

The old code also treated `RoYT.Utilities.isVideoPage` (a function) as a
boolean:

```js
if (RoYT.Utilities.isVideoPage) { ... }   // always true
```

so it attempted to start a comment section on non-video pages and depended on a
null video id to bail out later.

### 2.5 Original defects reproduced

`npm run test:legacy` loads the unmodified `legacy/original/script.js` in jsdom
and prints:

```
parseHTML output: <p>hello</p><script>window.__legacy_pwned = 1;</script><iframe ...></iframe><style>...</style>
script survived parseHTML: true
iframe survived parseHTML: true
style survived parseHTML: true
typeof Utilities.isVideoPage: function
bare isVideoPage is truthy: true
resource path for redditbroken.svg: moz-extension://test-id/redditbroken.svg
typeof Preferences.getString: undefined
manifest_version: 2
permissions: ["https://api.reddit.com/","storage"]
```

More static defects:

| Location | Defect |
| --- | --- |
| `Utilities.parseHTML` (274–314) | Every removal loop uses `bodies.length`; after the first loop that value is 0, so `<style>`, `<script>`, `<head>`, `<title>` and `<iframe>` are never removed. The sanitiser is a no-op. |
| `Utilities.isVideoPage` (265) / uses at 30, 70 | Function used as a truthy value. |
| `Application.getExtensionRessourcePath` (138) | Returns `browser.extension.getURL(path)`; callers pass `"redditbroken.svg"` (1902/1910/1919/1926) while the file is at `royt/redditbroken.svg`, so error images are broken. |
| `CommentThread` (964) | `threadData[0].data.modhash.length` throws when Reddit returns `null` (anonymous or certain sessions). |
| `RetreiveUsernameRequest` (2320) | Calls `RoYT.Preferences.getString("username")`; that method does not exist. |
| `HttpRequest.acceptableResponseTypes` (238) | Treats HTTP `0`, `301` and `302` as success, so block/redirect responses reach `JSON.parse` and are reported as parse errors. |
| `Request.onRequestError` (2056) | Retries every non-404 status up to four times with no backoff, including 401/403/429. |
| `Request.onSuccess` (2039) | Calls `this.loadingScreen.updateProgress(...)`; write requests pass no loading screen, so a failed write throws a second error. |
| `Preferences.initialise` (342) | Fired without awaiting; `Preferences.get` can read defaults after the UI already rendered. |
| `Preferences` onError (356) | `console.error('${error}')` logs the literal string. |
| `CommentSection.set` (554) | `commentsContainer.removeChild(previousRedditInstance)` assumes the previous node is still a child of that container. |
| `CommentSection.getCurrentChannelName` (97) | `querySelector("div:nth-child(1)")` can return `null`. |
| `Comment.parentLink` (1477) | `parent_id.substring(3)` throws when `parent_id` is missing. |
| `LoadMore.onLoadMoreClick` (1718) | Removes the loading node on the first response while other requests are still running; the UI loses its status. |
| `Report` (2165) | Uses global `document.querySelector("label[for=...]")` and `document.querySelector("header .info")`, so multiple threads can target the wrong node. |
| `CommentField` (1277) | `new TypeError(...)` constructs an error but does not throw it. |
| `LoadingScreen` (1854) | `delete this` is a no-op for the instance. |
| `manifest.json` | MV2 only; no host permission for www.reddit.com, mirrors, or the assets; Chrome has not loaded MV2 extensions since 2024. |

## 3. Reddit web internals discovered

These are the behaviours the fixed client relies on.

1. **Thread JSON works with cookies.** `GET /r/<sub>/comments/<id>.json` returns
   `[postListing, commentListing]`. The post listing contains the `modhash`
   used for writes.
2. **Search JSON is blocked.** `www.reddit.com/search.json`, `old.reddit.com`
   and `oauth.reddit.com` all return a 403 block page without a token. The HTML
   search page still works for signed-in users and uses the old Reddit markup
   (`.search-result-link[data-fullname]`, `.search-title`,
   `.search-comment`, `.search-score`, `time[datetime]`,
   `.search-subreddit-link`, `.search-result-footer a.search-link`).
3. **Write APIs accept the cookie session + `uh`.** `/api/vote`, `/api/save`,
   `/api/comment`, `/api/editusertext`, `/api/del` and `/api/report` work from
   the extension background. No OAuth token is needed.
4. **Archived posts reject votes with HTTP 400 and a JSON message.** The fixed
   UI disables voting/replying for `archived` posts (or posts older than six
   months when the flag is absent) and surfaces Reddit's message for other 400s.
5. **`morechildren.json` is blocked; `morechildren` is not.** The latter may
   return legacy HTML (`content`) instead of JSON objects.
6. **The `/z/<child>.json` route works** and returns normal JSON; it is the
   reliable way to expand an individual "more" item.
7. **Modhash can be read from `/api/me.json`** (`data.modhash`) or from a thread
   listing. It is cached for five minutes and refreshed before writes.

## 4. Public mirrors

### Arctic Shift

Base: `https://arctic-shift.photon-reddit.com`

| Endpoint | Use |
| --- | --- |
| `/api/posts/search?url=<encoded>&limit=100&sort=desc&fields=...` | find threads by link URL (prefix match) |
| `/api/posts/ids?ids=<id>&fields=...` | post metadata |
| `/api/comments/tree?link_id=t3_<id>&limit=500&start_breadth=50&start_depth=20` | full comment tree in Reddit's listing shape |

Observed behaviour:

- Works without login and sends `Access-Control-Allow-Origin: *`.
- `fields` accepts a restricted set. `name`, `permalink`, `domain` and
  `removed_by_category` are rejected with HTTP 400 (`'x' is not a valid field`),
  so the client requests only `id,subreddit,title,author,score,num_comments,created_utc,url,over_18,spoiler,link_flair_text,selftext`.
- Rate limits are dynamic. Bursts produced HTTP **422** with
  `Retry-After`/`X-RateLimit-Reset` and `"Timeout. Maybe slow down a bit"`;
  single requests after a pause succeeded. The background worker serialises
  requests per host and applies a cooldown after 422/429.
- Comment trees can be large (`limit=500`); the client caps the rendered tree
  at 700 comments and depth 12.

### PullPush

Base: `https://api.pullpush.io`

- `url=` is **not** an exact-URL filter. A query for the Rick Astley video
  returned ten unrelated submissions, so PullPush is not used for search.
- `/reddit/search/comment/?link_id=<id>` works but returned an empty archive for
  the threads tested. It remains the last-resort comment source.
- CORS is `*`.

### ueddit.com / Redlib

`ueddit.com` is a redirector, not an API. A request to
`https://www.ueddit.com/r/<sub>/comments/<id>` returns an HTML interstitial
whose title is "Redirecting to Redlib — Ueddit.com"; the listed Redlib
instances answered with:

| Instance | Response |
| --- | --- |
| `redlib.nerdvpn.de` | 307 |
| `redlib.privacyredirect.com` | 403 "Gandalf" |
| `redlib.nadeko.net` | 418 Anubis check |
| `redlib.catsarch.com` | 429 |
| `red.artemislena.eu` | 200 Anubis "not a bot" challenge |
| `redlib.cow.rip`, `redlib.freedit.eu` | Cloudflare challenge |

Because these are JS proof-of-work / bot walls, a content script cannot use
them as a reliable JSON source. RoYT therefore uses ueddit as the human-facing
mirror: every thread, the empty state and the error panel link to the
corresponding `ueddit.com` page. This satisfies the "use ueddit if needed"
requirement without shipping a fragile, ethically dubious bot-wall solver.

## 5. The fixed architecture

```
manifest.json                  Chrome/Chromium MV3 (manifest.firefox.json for Firefox)
background.js                  network worker + cache + rate limiting + diagnostics
royt/util.js                   pure helpers: URL ids, normalisation, sorting, sanitising
royt/api.js                    source selection, failover, write API
royt/ui.js                     DOM rendering, forms, dialogs, toasts
royt/main.js                   SPA lifecycle, preferences, actions, state machine
royt/style.css                 scoped UI
royt/snuownd.js                markdown (vendored)
options/                       settings
_locales/                      existing translations + English fallbacks
```

### Network protocol

Content script → background:

- `{ type: "royt:http", spec: { url, method, body, headers, credentials, timeoutMs, attempts, cacheTtlMs, noCache } }`
- `{ type: "royt:identity" }` → `{ user: { name, modhash } }`
- `{ type: "royt:diag" }` / `{ type: "royt:clear-cache" }`

The worker returns `{ ok, status, headers, body, finalUrl, fromCache, attempts }`
or `{ ok: false, error: { code, message, status, retryAfterMs, bodySnippet, attempts } }`.

Error codes: `BLOCKED`, `AUTH`, `NOT_FOUND`, `RATE_LIMIT`, `SERVER`, `TIMEOUT`,
`NETWORK`, `PARSE`, `EMPTY`, `FORBIDDEN_HOST`, `TOO_LARGE`, `WORKER_DOWN`.

### UI state machine

`idle → loading-search → loading-thread → ready`
with `empty` and `error` states at any point. The `<section id="royt">` element
exposes test/debug attributes:

```
data-royt-state, data-royt-video-id, data-royt-source, data-royt-threads,
data-royt-comments, data-royt-error, data-royt-signed-in,
data-royt-version, data-royt-truncated, data-royt-modhash
```

These are what the Playwright suite asserts on.

### Source selection

```js
// search (signed in, default)
reddit-search → arctic → empty/error
// search (signed out, or preferMirror)
arctic → reddit-search (skipped with AUTH when signed out)
// thread (signed in)
reddit → arctic → pullpush
// thread (signed out)
arctic → reddit → pullpush
```

Failures are collected per source and shown in "What RoYT tried" in the error
panel; a request never fails silently.

## 6. Security review

- Remote HTML is never assigned to `innerHTML`. Comment markdown goes through
  SnuOwnd, then `sanitizeHTML` (DOMParser → tag allow-list → attribute
  allow-list → URL scheme checks).
- Disallowed tags (`script`, `style`, `iframe`, `object`, `embed`, form
  controls, media, SVG/MathML) are removed; unknown harmless tags are unwrapped.
- `on*` attributes, `style`, `id`, `class`, `srcset` and `formaction` are
  removed. Links are restricted to http(s), forced to `_blank` with
  `rel="noopener noreferrer nofollow"`. Images must have an http(s) URL.
- `redditUrl()` rejects non-Reddit or non-http(s) URLs, so a malicious post
  `permalink` cannot inject `javascript:`.
- The background worker only fetches allow-listed hosts derived from the
  configured endpoints (`reddit.com`, `arctic-shift`, `pullpush`, `ueddit`,
  `youtube.com`, localhost for tests).
- Reddit cookies are only attached by the worker to reddit.com requests and are
  never stored or logged.
- `chrome.storage.sync` holds preferences only; `chrome.storage.local` holds a
  bounded HTTP cache.

## 7. Reproduce the investigation

```bash
git clone https://github.com/mustafakalash/royt legacy/upstream   # if needed
npm test
npm run test:e2e
npm run test:legacy
npm run build
npm run lint:firefox
```

The original source snapshot used by `test:legacy` is in
`legacy/original/script.js`; it is excluded from both extension packages.

Raw observations are in:

- `evidence/legacy-bugs.txt`
- `evidence/api-matrix.txt`
- `evidence/unit-tests.txt`
- `evidence/e2e-report.json`
- `evidence/live-*.json`
- `evidence/build.txt`
- `evidence/firefox-lint.txt`
