# RoYT Reloaded — store listing copy

## Shared

- **Name:** RoYT Reloaded
- **Homepage:** https://github.com/breathebunny/royt
- **Support email:** info@breathebunny.com
- **Privacy policy:** https://github.com/breathebunny/royt/blob/master/PRIVACY.md
- **License:** BSD-3-Clause
- **Category:** Social & Communication
- **Tags/keywords:** reddit, youtube, comments, social

## Summary (Chrome Web Store, max 132 characters)

Read Reddit comments on YouTube videos. Works signed in or signed out with public archive fallbacks.

## Short description (AMO / general)

Adds the Reddit discussion of a YouTube video to the watch page, with public-archive fallbacks and clear error handling.

## Detailed description

RoYT Reloaded brings the Reddit conversation about a YouTube video into the
video page.

- Finds every Reddit thread that links to the current video.
- Groups threads by subreddit, with a compact picker for very popular videos.
- Renders the full comment tree with scores, flair, awards, edited markers,
  NSFW/spoiler/archived badges, sorting and collapse/expand.
- Works signed in for voting, saving, replying, editing, deleting and
  reporting.
- Works signed out in read-only mode using public Reddit archives.
- Detects archived threads and explains why they are read-only.
- Links every thread to Reddit and to the ueddit.com mirror.
- No analytics, telemetry or advertising.

This is a community-maintained fork of the original RoYT extension. It has been
rebuilt for the current Reddit and YouTube APIs; it is not affiliated with
Reddit or YouTube.

## AMO reviewer notes

- The extension is a **community fork** of mustafakalash/royt with a new add-on
  ID (`royt-reloaded@breathebunny.com`), a distinct name, and a substantially
  rewritten background/data/UI layer.
- Permissions:
  - `https://www.reddit.com/*`: read threads, search Reddit, and perform
    user-requested vote/save/comment/edit/delete/report actions.
  - `https://arctic-shift.photon-reddit.com/*`, `https://api.pullpush.io/*`:
    read-only public Reddit archive fallbacks used when Reddit blocks the
    request or the user is signed out.
  - `https://*.youtube.com/*`: inject the comment section and react to YouTube
    SPA navigation.
  - `storage`: preferences and a small expiring response cache.
- No remote code; all JavaScript is packaged. SnuOwnd is vendored for Markdown.
- The extension does not read, store, log or transmit cookies to any host other
  than Reddit. It reuses the browser's existing Reddit session for Reddit
  requests, like the original extension.
- Test video: https://www.youtube.com/watch?v=dQw4w9WgXcQ (older, archived
  threads) or https://www.youtube.com/watch?v=-2--8j4JRcI (recent, active
  threads). Scroll to the comments.
- Signed-out mode never requires a Reddit login.

## Data collection declaration

Firefox manifest:

```json
"data_collection_permissions": {
  "required": ["browsingActivity", "websiteContent"]
}
```

- **Browsing activity:** the current YouTube video id is sent to Reddit or the
  public archives to find matching threads.
- **Website content:** the existing Reddit session cookie is transmitted only to
  Reddit with the request; public Reddit response content is rendered locally.
  Nothing is sold, profiled or used for advertising.
