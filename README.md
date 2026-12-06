# Reddit on YouTube (RoYT) — fixed

RoYT adds a Reddit comment section to YouTube watch pages. This repository is a
reverse-engineered and repaired version of
[`mustafakalash/royt`](https://github.com/mustafakalash/royt) (v2.4.5, Firefox
WebExtension). The original extension no longer worked: its API host was
retired, Reddit blocks anonymous JSON search, several YouTube selectors had
moved, and its HTML "sanitiser" did not remove scripts.

Version 3.0.0 has been rebuilt around what Reddit and YouTube actually expose
today, with public-archive fallbacks and explicit error handling.

![RoYT running on a live YouTube video](evidence/live-auth-starwars.png)

## What works

- Finds Reddit threads that link to the current YouTube video.
- Shows one tab (or a subreddit picker) per subreddit, plus every thread in
  that subreddit.
- Renders the full comment tree with scores, flair, awards, edited markers,
  NSFW/spoiler/archived badges, collapse/expand and sort controls.
- Reads comments from Reddit when the browser is signed in, and from public
  Reddit archives (Arctic Shift, then PullPush) when Reddit is unavailable or
  the user is signed out.
- Keeps Reddit write actions working with the existing Reddit session cookie:
  vote, save/unsave, reply, edit, delete and report.
- Expands "load more comments" placeholders.
- Handles archived threads, rate limits, HTTP 403/404/429/5xx, timeouts,
  malformed JSON, offline networks and YouTube SPA navigation.
- Links every thread to its Reddit page and to the
  [ueddit.com](https://www.ueddit.com/) Redlib mirror.
- Ships Chrome/Chromium and Firefox builds from the same source.

## Install

### Chrome / Edge / Chromium

1. Run `npm run build` (or use the checked-in `dist/` folder).
2. Open `chrome://extensions`, enable **Developer mode**.
3. Choose **Load unpacked** and select `dist/chrome/`.

Or install the packaged `dist/royt-chrome-3.0.0.zip` (unzip first; Chrome
requires an unpacked directory for development builds).

### Firefox

1. Run `npm run build`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Choose **Load Temporary Add-on** and select `dist/firefox/manifest.json`.

The Firefox build uses an event-page background script (Firefox's MV3
implementation) and requires Firefox 142 or newer. `web-ext lint` reports zero
errors and zero warnings for the Firefox build.

## How it works

```
YouTube watch page
  └─ content script (royt/util.js, api.js, ui.js, main.js)
       ├─ watches YouTube SPA navigation, finds the comments container
       ├─ asks the background worker for Reddit data
       └─ renders #royt above YouTube's comment list

MV3 background worker (background.js)
  ├─ host allow-list + request queue + rate limiting + retries + timeouts
  ├─ response cache in chrome.storage.local
  ├─ Reddit session cookies (the user's existing login)
  └─ diagnostics for the error panel
```

Search order:

1. **Reddit search HTML** — `https://www.reddit.com/search/?q=url:"<videoId>"`.
   Works when the browser has a Reddit session. Reddit's `search.json`
   endpoint returns a 403 block page, but the server-rendered search page still
   works and contains the same posts.
2. **Arctic Shift** — `https://arctic-shift.photon-reddit.com/api/posts/search?url=...`.
   No login required. Its `url` filter is a prefix match.
3. **PullPush** — used as a comment fallback; its `url` search filter is not
   honoured, so it is not a search source (see
   [docs/REVERSE_ENGINEERING.md](docs/REVERSE_ENGINEERING.md)).

Thread order:

1. **Reddit JSON** — `/r/<sub>/comments/<id>.json` with the browser's session.
2. **Arctic Shift** — `/api/posts/ids` + `/api/comments/tree`.
3. **PullPush** — `/reddit/search/comment/?link_id=...`.

When the user is signed out, Reddit's JSON endpoints return a 403 HTML block
page, so the archive sources are tried first. This is why RoYT works for
anonymous users even when Reddit itself refuses the request.

## Settings

Open the extension's options page (gear button in the RoYT header) to configure:

- Reddit or YouTube comments by default, with per-channel overrides from the
  header toggle.
- Score thresholds for posts and comments.
- Excluded subreddits.
- Default comment sort.
- Prefer public mirrors even when signed in.
- Show/hide request diagnostics.

## Permissions and privacy

RoYT requests only:

- `*.reddit.com` — thread JSON, search HTML, write APIs.
- `arctic-shift.photon-reddit.com` and `api.pullpush.io` — public archives.
- `*.ueddit.com` — mirror links (opened in a new tab, never fetched for data).
- `*.youtube.com` — where the content script runs.
- `127.0.0.1` / `localhost` — only for the automated test server.

The Reddit session cookie is sent only to Reddit, by the extension background
worker, using `credentials: "include"` and the host allow-list in
`background.js`. No credentials are stored, logged, or sent anywhere else. RoYT
does not collect analytics. See [PRIVACY.md](PRIVACY.md).

## Development

```bash
npm install
npm test              # 18 unit tests (jsdom)
npm run test:e2e      # 18 Playwright scenarios against a mock Reddit + mock YouTube
npm run build         # dist/chrome + dist/firefox + zip files
npm run lint:firefox  # web-ext lint (expects 0 errors / 0 warnings)
npm run test:legacy   # reproduces the original extension's defects
```

Live tests use the browser's real Reddit session. Export cookies to a local
file (never commit it) and point `ROYT_COOKIES` at it:

```bash
ROYT_COOKIES=/tmp/reddit-cookies.json node tests/e2e/live-shot.mjs \
  --video=dQw4w9WgXcQ --mode=auth --shot=/tmp/live.png
```

See [docs/TESTING.md](docs/TESTING.md) for the full test matrix and captured
evidence.

## Known limitations

- Reddit search HTML requires a signed-in Reddit session. Signed-out users
  depend on Arctic Shift, which is a free service with dynamic rate limits.
- Redlib instances behind [ueddit.com](https://www.ueddit.com/) sit behind
  anti-bot challenges (Anubis/Cloudflare), so they are used as human-facing
  mirror links rather than a machine data source.
- Archived Reddit threads are read-only: voting and replying are disabled and
  the UI says so.
- Reddit's legacy `morechildren` endpoint returns rendered HTML for accounts
  using old Reddit; RoYT detects that shape and falls back to
  `/r/<sub>/comments/<id>/z/<child>.json`.
- The extension does not use OAuth. That would require registering a Reddit
  application and storing a client secret; reusing the existing browser session
  avoids that and matches how the original extension worked.
- New Reddit UI can change its DOM without notice; all selectors have
  fallbacks and missing containers produce a visible notice instead of a
  silent failure.

## Credits

- Original extension and UI: [Mustafa Kalash](https://github.com/mustafakalash/royt) (MIT).
- Markdown: [SnuOwnd](https://github.com/gamefreak/snuownd) (MIT).
- Archives: [Arctic Shift](https://arctic-shift.photon-reddit.com),
  [PullPush](https://api.pullpush.io).
- Mirror: [ueddit.com](https://www.ueddit.com/), built on Redlib.

Licensed under the MIT licence; see [LICENSE.md](LICENSE.md).
