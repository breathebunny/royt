# Privacy Policy — RoYT Reloaded 3.1.0

RoYT Reloaded is a browser extension that displays publicly available Reddit
comments on YouTube watch pages. It is a community fork of the original RoYT
extension and is not affiliated with Reddit or YouTube.

## What RoYT Reloaded stores

RoYT Reloaded does not create an account and does not collect analytics,
telemetry, advertising identifiers or browsing history for its developer.

The extension stores only local preferences in `chrome.storage.sync`:

- score thresholds;
- excluded subreddits;
- default sort and display preference;
- per-channel display overrides;
- whether request diagnostics are shown.

It also keeps a small, expiring cache of HTTP responses in
`chrome.storage.local` so repeated visits do not hammer Reddit or the public
archives. The cache contains public post/comment data and is cleared by the
"Clear cached threads" button in the options page.

## Data transmitted

RoYT Reloaded sends the current YouTube video id or URL to Reddit or a public
Reddit archive so it can find threads that link to the video.

When you are signed in to Reddit, the extension's background worker reuses the
browser's existing Reddit session cookie for Reddit requests
(`credentials: "include"`). The cookie is:

- sent **only** to `https://www.reddit.com`;
- never read, copied, logged or stored by RoYT Reloaded;
- never sent to Arctic Shift, PullPush, ueddit or any other host.

Public Reddit threads and comments that are returned are rendered locally and
may be cached briefly. RoYT Reloaded never asks for or stores a Reddit password.

For Firefox's built-in data collection consent, this is declared as:

```json
"data_collection_permissions": {
  "required": ["browsingActivity", "websiteContent"]
}
```

- **Browsing activity** — the current YouTube video id is transmitted to Reddit
  or the public archives.
- **Website content** — the existing Reddit session cookie is transmitted to
  Reddit with the request; the returned public comment content is processed
  locally.

No data is sold, used for advertising, or used to build a profile.

## Network requests

RoYT Reloaded requests only:

- `https://www.reddit.com` — search, thread JSON and actions you explicitly
  request (vote, save, reply, edit, delete, report);
- `https://arctic-shift.photon-reddit.com` and `https://api.pullpush.io` —
  read-only public Reddit archives used when Reddit is unavailable or you are
  signed out;
- `https://www.ueddit.com` and Redlib instances — only if you click a mirror
  link. The extension does not fetch ueddit pages for data.

No request is made to advertising, analytics or tracking services.

## Third parties

Reddit, Arctic Shift, PullPush and ueddit/Redlib are independent services with
their own privacy policies. RoYT Reloaded merely requests public content from
them.

## Children's privacy

RoYT Reloaded does not knowingly collect information from anyone, including
children under 13.

## Changes

This policy may be updated when the extension's data flows change. The current
version is kept in this file in the source repository.

## Contact

- Email: info@breathebunny.com
- Repository: https://github.com/breathebunny/royt
- Issues: https://github.com/breathebunny/royt/issues

Last updated: 2026-12-07.
