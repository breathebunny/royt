# Reddit on YouTube (RoYT)

**Read the Reddit discussion of a YouTube video without leaving YouTube.**

RoYT is a community-maintained fork of
[Mustafa Kalash's original extension](https://github.com/mustafakalash/royt).
The original stopped working when Reddit changed its APIs and blocked
unauthenticated JSON access. This version has been rebuilt against what Reddit
and YouTube expose today, with public-archive fallbacks for signed-out readers
and an explicit, visible error path for every failure.

![RoYT showing Reddit comments on a YouTube page](evidence/live-auth-starwars.png)

## Features

- Finds every Reddit thread that links to the current YouTube video.
- One tab per subreddit (or a compact subreddit picker for very popular videos),
  plus a thread selector when a subreddit has several posts.
- Full comment tree with scores, author flair, awards, edited markers,
  NSFW/spoiler/archived badges and collapse/expand.
- Sort by confidence, top, new, controversial, old or Q&A.
- Works signed in (Reddit data + voting, saving, replying, editing, deleting and
  reporting) and signed out (read-only via public Reddit archives).
- "Load more comments" support.
- Archived threads are detected and shown as read-only with an explanation.
- Per-channel display preference: show Reddit comments or YouTube comments by
  default on a given channel.
- Links every thread to its Reddit page and to the
  [ueddit.com](https://www.ueddit.com/) Redlib mirror.
- No telemetry, no analytics, no advertising.

## Install

### Chrome, Edge or Brave

1. Download **`royt-chrome-3.0.0.zip`** from the
   [latest release](https://github.com/breathebunny/royt/releases/latest).
2. Unzip it. You should end up with a folder containing `manifest.json`.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Turn on **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the unzipped folder.
6. Open any YouTube video and scroll to the comments.

Chrome does not install ZIP files directly; the extension must be loaded from
the unzipped folder. A Chrome Web Store listing is not currently published.

### Firefox

RoYT is unsigned, so Firefox installs it as a temporary add-on. It stays loaded
until Firefox restarts.

1. Download **`royt-firefox-3.0.0.zip`** from the
   [latest release](https://github.com/breathebunny/royt/releases/latest).
2. Unzip it.
3. Open `about:debugging#/runtime/this-firefox`.
4. Click **Load Temporary Add-on…**.
5. Select the `manifest.json` file inside the unzipped folder.
6. Open a YouTube video and scroll to the comments.

Requires **Firefox 142 or newer**. For a permanent, signed installation, the
build must be signed by Mozilla:

```bash
npx web-ext sign --source-dir dist/firefox \
  --api-key "$WEB_EXT_API_KEY" --api-secret "$WEB_EXT_API_SECRET"
```

Alternatively, use Firefox Developer Edition or Nightly with
`xpinstall.signatures.required` set to `false` in `about:config`.

### After installing

The first visit may show a short loading state while RoYT asks Reddit for the
threads. Click the gear button in the RoYT header to open settings. If you are
signed in to Reddit in the same browser, RoYT can also vote, save and reply;
otherwise it is read-only and uses public archives.

## Usage

- **Subreddit tabs / picker** — switch between communities discussing the video.
- **Thread selector** — switch between multiple Reddit posts in one subreddit.
- **Sort** — re-sorts the loaded comments; use Refresh to fetch the thread again.
- **Reddit / Mirror** — open the current thread on Reddit or on ueddit.com.
- **YouTube comments** — switch back to YouTube's own comment section and back.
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
  └─ writes: Reddit's cookie session (vote, save, comment, edit, delete, report)
```

Reading is attempted in this order:

1. **Reddit search page** (`www.reddit.com/search/?q=url:"<videoId>"`) when a
   Reddit session is available. Reddit's `search.json` endpoint returns a block
   page, but the server-rendered search page still works.
2. **Arctic Shift** (`arctic-shift.photon-reddit.com`) when signed out, when
   Reddit is blocking the request, or when the user prefers mirrors.

A thread is read from Reddit JSON first when signed in, then from Arctic Shift,
then from PullPush. Signed-out readers start with Arctic Shift. If every source
fails, the UI names each source it tried and offers retry, Reddit search,
ueddit mirror and YouTube-comments actions.

## Permissions and privacy

RoYT requests only:

- `*.reddit.com` — search, thread JSON and write actions.
- `arctic-shift.photon-reddit.com` and `api.pullpush.io` — public Reddit
  archives.
- `*.ueddit.com` — only when you click a mirror link; no page is fetched for
  data.
- `*.youtube.com` — where the content script runs.

If you are signed in to Reddit, RoYT's background worker reuses the browser's
existing Reddit session cookie for Reddit requests. It never reads, stores or
logs the cookie, and never sends it to another host. No password is requested.
Preferences live in `chrome.storage.sync`; a small expiring response cache lives
in `chrome.storage.local` and can be cleared from settings.

See [PRIVACY.md](PRIVACY.md) for the full policy.

## Building from source

```bash
git clone https://github.com/breathebunny/royt.git
cd royt
npm install
npm run build
```

Outputs:

```
dist/chrome/                     unpacked Chrome/Chromium extension
dist/firefox/                    unpacked Firefox extension
dist/royt-chrome-3.0.0.zip       Chrome release archive
dist/royt-firefox-3.0.0.zip      Firefox release archive
```

`npm run build` also writes `evidence/build.txt` with byte sizes and SHA-256
hashes.

## Testing

```bash
npm test              # 18 unit tests
npm run test:e2e      # 18 deterministic Playwright scenarios
npm run test:legacy   # reproduces the original extension's defects
npm run lint:firefox  # web-ext lint
```

The browser suite runs the real extension against a local mock Reddit server and
a mock YouTube page. It uses a temporary copy of the manifest with localhost
host permission added; the shipped manifests do **not** request localhost. For
the full test matrix, live-test instructions and captured evidence, see
[docs/TESTING.md](docs/TESTING.md).

## Troubleshooting

- **"No Reddit threads found"** — the video may never have been posted to
  Reddit. Try the Reddit search or ueddit search buttons in the panel.
- **Signed out / read-only** — sign in at reddit.com and reload the YouTube tab.
  Reddit's search page requires a session, so RoYT falls back to Arctic Shift.
- **"Reddit is rate limiting RoYT"** — Arctic Shift has dynamic limits. Wait a
  minute and press Retry.
- **Voting/replying is disabled** — the thread is archived on Reddit; that is
  read-only by Reddit's own rules.
- **The mirror page shows a bot check** — the Redlib instances behind ueddit.com
  use anti-bot challenges. Open the thread on Reddit instead.
- **YouTube changed its comment area** — RoYT has selector fallbacks and will
  re-mount after SPA navigation, but a major YouTube redesign may require an
  update.

## Known limitations

- Reddit search HTML works best for signed-in sessions; signed-out search is
  served by the Arctic Shift archive.
- Reddit sometimes blocks extension-origin API routes. RoYT avoids the blocked
  `.json` suffix for `morechildren` and falls back to per-comment endpoints.
- ueddit.com is a human-facing mirror link, not a machine data source.
- The extension does not use OAuth; it relies on the existing Reddit browser
  session, which is also what makes writes work without a separate login flow.
- Firefox temporary installs do not survive a restart; permanent installation
  requires Mozilla signing.

## Credits and licence

- Original extension and UI: [Mustafa Kalash](https://github.com/mustafakalash/royt), MIT.
- Markdown: [SnuOwnd](https://github.com/gamefreak/snuownd), MIT.
- Public archives: [Arctic Shift](https://arctic-shift.photon-reddit.com),
  [PullPush](https://api.pullpush.io).
- Mirror: [ueddit.com](https://www.ueddit.com/), built on Redlib.

This project is not affiliated with Reddit or YouTube. Licensed under the MIT
licence; see [LICENSE.md](LICENSE.md). Changelog:
[CHANGELOG.md](CHANGELOG.md).
