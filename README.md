# RoYT Reloaded

**Read the Reddit discussion of a YouTube video without leaving YouTube.**

RoYT Reloaded is a community-maintained fork of
[Mustafa Kalash's original RoYT extension](https://github.com/mustafakalash/royt).
The original stopped working after Reddit changed its APIs and began blocking
unauthenticated JSON access. RoYT Reloaded is rebuilt for the current Reddit and
YouTube, works signed in or signed out, and tells you exactly what failed when a
source does not answer.

![RoYT Reloaded showing Reddit comments on a YouTube page](evidence/live-auth-starwars-3.1.1.png)

## Features

- Finds every Reddit thread that links to the current YouTube video.
- Groups threads by subreddit, with a compact picker for popular videos and a
  thread selector when a subreddit has several posts.
- Full comment tree with scores, author flair, awards, edited markers,
  NSFW/spoiler/archived badges and collapse/expand.
- Sort by confidence, top, new, controversial, old or Q&A.
- Signed in: vote, save, reply, edit, delete and report using your existing
  Reddit session.
- Signed out: read-only comments from public Reddit archives.
- "Load more comments" support.
- Archived threads are detected and explained rather than silently failing.
- Per-channel display preference for Reddit vs YouTube comments.
- Links every thread to Reddit and to the
  [ueddit.com](https://www.ueddit.com/) Redlib mirror.
- No telemetry, no analytics, no advertising.

## Install

> Firefox is available from Mozilla Add-ons (listing in review) and as a signed
> XPI release asset. Chrome/Edge/Brave use the unpacked release; RoYT Reloaded
> is not published on the Chrome Web Store.

### Firefox (142 or newer)

**After the Mozilla Add-ons listing is approved:** install in one click from
[addons.mozilla.org](https://addons.mozilla.org/firefox/addon/royt-reloaded/).

**Permanent install from the release:**

1. Download **`royt-reloaded-firefox-3.1.1.xpi`** from the
   [latest release](https://github.com/breathebunny/royt/releases/latest).
   If the signed `.xpi` is not attached yet, use the temporary method below.
2. Open Firefox's **Add-ons and themes** (`Ctrl+Shift+A` / `Cmd+Shift+A`).
3. Click the gear icon and choose **Install Add-on From File…**.
4. Select the `.xpi` and confirm.

**Temporary fallback (no permanent install):**

1. Download and unzip **`royt-reloaded-firefox-3.1.1.zip`**.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `manifest.json`.
4. The extension is removed when Firefox restarts.

The Firefox build is unsigned until it is signed by Mozilla. A permanent,
signed installation requires the signed XPI from the release or the AMO
listing.

### Chrome, Edge or Brave

RoYT Reloaded is distributed for Chrome as an unpacked extension. There is no
Chrome Web Store listing.

**Install:**

1. Download **`royt-reloaded-chrome-3.1.1.zip`** from the
   [latest release](https://github.com/breathebunny/royt/releases/latest).
2. Unzip it. The folder must contain `manifest.json`.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Turn on **Developer mode**.
5. Click **Load unpacked** and select the unzipped folder.
6. Open any YouTube video and scroll to the comments.

Chrome does not install ZIP files directly. If you prefer a one-click install,
use Firefox and the Mozilla Add-ons listing.

## Usage

- **Subreddit tabs / picker** — switch between communities discussing the video.
- **Thread selector** — switch between multiple Reddit posts in a subreddit.
- **Sort** — re-sorts the loaded comments; use Refresh to fetch the thread again.
- **Reddit / Mirror** — open the current thread on Reddit or on ueddit.com.
- **YouTube comments** — switch back to YouTube's own comments and back.
- **On this channel** — remember whether to show Reddit comments by default for
  the current channel.
- **Settings** — score thresholds, excluded subreddits, default sort, mirror
  preference and request diagnostics.

## How it works

```
YouTube page
  └─ content script
       ├─ watches YouTube SPA navigation
       ├─ finds the comments container
       └─ renders #royt above YouTube's comments

MV3 background worker
  ├─ host allow-list, cookies, timeouts, retries, rate limits, cache
  ├─ search: Reddit search HTML → Arctic Shift
  ├─ thread: Reddit JSON → Arctic Shift → PullPush
  └─ writes: Reddit cookie session (vote, save, comment, edit, delete, report)
```

Reading is attempted in this order:

1. **Reddit search page** (`https://www.reddit.com/search/?q=url:"<videoId>"`)
   when a Reddit session is available. Reddit's `search.json` endpoint returns
   a block page, but the server-rendered search page still works.
2. **Arctic Shift** (`arctic-shift.photon-reddit.com`) when signed out, when
   Reddit blocks the request, or when the user prefers mirrors.

A thread is read from Reddit JSON first when signed in, then Arctic Shift, then
PullPush. Signed-out readers start with Arctic Shift. If every source fails, the
UI names each source it tried and offers retry, Reddit search, ueddit mirror and
YouTube-comments actions.

## Permissions and privacy

RoYT Reloaded requests only:

- `https://www.reddit.com/*` — search, thread JSON and write actions.
- `https://arctic-shift.photon-reddit.com/*` and `https://api.pullpush.io/*` —
  public Reddit archives.
- `https://*.youtube.com/*` — where the content script runs.

The ueddit mirror opens in a normal tab and does not require an extension
permission. No request is made to advertising, analytics or tracking services.

If you are signed in to Reddit, the background worker reuses the browser's
existing Reddit session cookie for Reddit requests. It never reads, stores or
logs the cookie and never sends it to another host. No password is requested.
Preferences live in `chrome.storage.sync`; a small expiring response cache lives
in `chrome.storage.local` and can be cleared from settings.

Firefox's built-in data collection consent declares `browsingActivity` and
`websiteContent` because the video id is sent to Reddit/archives and the Reddit
session cookie is sent to Reddit. See [PRIVACY.md](PRIVACY.md).

## Building from source

```bash
git clone https://github.com/breathebunny/royt.git
cd royt
npm install
npm run build
```

Outputs:

```
dist/chrome/                                  unpacked Chrome/Chromium extension
dist/firefox/                                 unpacked Firefox extension
dist/royt-reloaded-chrome-3.1.1.zip           Chrome release archive
dist/royt-reloaded-firefox-3.1.1.zip          Firefox release archive
```

`npm run build` also writes `evidence/build.txt` with sizes and SHA-256 hashes.
The Firefox signing workflow uses `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`
repository secrets and attaches a signed XPI to the release.

## Testing

```bash
npm test              # 18 unit tests
npm run test:e2e      # 18 deterministic Playwright scenarios
npm run test:legacy   # reproduces the original extension's defects
npm run lint:firefox  # web-ext lint
```

The browser suite runs the real extension against a local mock Reddit server and
a mock YouTube page. It uses a temporary copy of the manifest with localhost
host permission added; the shipped manifests do not request localhost. See
[docs/TESTING.md](docs/TESTING.md).

## Troubleshooting

- **"No Reddit threads found"** — the video may never have been posted to
  Reddit. Try the Reddit search or ueddit search buttons in the panel.
- **Signed out / read-only** — sign in at reddit.com and reload the YouTube tab.
  Reddit's search page requires a session, so RoYT Reloaded falls back to Arctic
  Shift.
- **"Reddit is rate limiting RoYT"** — Arctic Shift has dynamic limits. Wait a
  minute and press Retry.
- **Voting/replying is disabled** — the thread is archived on Reddit; that is
  read-only by Reddit's own rules.
- **The mirror page shows a bot check** — Redlib instances behind ueddit.com use
  anti-bot challenges. Open the thread on Reddit instead.
- **YouTube changed its comment area** — RoYT Reloaded has selector fallbacks
  and re-mounts after SPA navigation, but a major redesign may require an
  update.

## Known limitations

- Reddit search HTML works best for signed-in sessions; signed-out search is
  served by the Arctic Shift archive.
- Reddit sometimes blocks extension-origin API routes. RoYT Reloaded avoids the
  blocked `.json` suffix for `morechildren` and falls back to per-comment
  endpoints.
- ueddit.com is a human-facing mirror link, not a machine data source.
- The extension does not use OAuth; it relies on the existing Reddit browser
  session, which is also what makes writes work without a separate login flow.
- Firefox temporary installs do not survive a restart; permanent installation
  requires the signed XPI or the AMO listing.
- Chrome installation requires Load unpacked; RoYT Reloaded is not published on
  the Chrome Web Store.

## Credits and licence

- Original extension and UI: [Mustafa Kalash](https://github.com/mustafakalash/royt), BSD-3-Clause.
- Markdown: [SnuOwnd](https://github.com/gamefreak/snuownd).
- Public archives: [Arctic Shift](https://arctic-shift.photon-reddit.com),
  [PullPush](https://api.pullpush.io).
- Mirror: [ueddit.com](https://www.ueddit.com/), built on Redlib.

This project is not affiliated with Reddit or YouTube. Licensed under the
BSD 3-Clause licence; see [LICENSE.md](LICENSE.md). Changelog:
[CHANGELOG.md](CHANGELOG.md).
