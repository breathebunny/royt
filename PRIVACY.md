# Privacy Policy — RoYT 3.0.0

RoYT is a browser extension that displays publicly available Reddit comments on
YouTube watch pages.

## What RoYT stores

RoYT does not create an account, and it does not collect analytics, telemetry,
advertising identifiers or browsing history.

The extension stores only local preferences in `chrome.storage.sync`:

- score thresholds;
- excluded subreddits;
- default sort and display preference;
- per-channel display overrides;
- whether diagnostics are shown.

It also keeps a small, expiring cache of HTTP responses in
`chrome.storage.local` so repeated visits do not hammer Reddit or the public
mirrors. The cache contains public post/comment data and is cleared by the
"Clear cached threads" button in the options page.

## Network requests

RoYT sends requests only to:

- `*.reddit.com` — to read a thread, search Reddit, and perform actions the user
  explicitly requests (vote, save, reply, edit, delete, report);
- `arctic-shift.photon-reddit.com` and `api.pullpush.io` — public Reddit
  archives used when Reddit is unavailable or the user is signed out;
- `*.ueddit.com` — only when the user clicks a "Mirror" / "Open on ueddit"
  link. RoYT does not fetch ueddit pages for data.

No request is made to advertising, analytics or tracking services.

## Cookies and Reddit session

When the user is signed in to Reddit, the browser already holds a Reddit session
cookie. RoYT's background worker reuses that existing session for Reddit
requests (`credentials: "include"`). The cookie is never read, copied, logged or
sent to any host other than Reddit. RoYT never asks for or stores a Reddit
password.

Signing out of Reddit, or using a browser profile without a Reddit session,
leaves RoYT in read-only mirror mode.

## Third parties

Reddit, Arctic Shift, PullPush and ueddit/Redlib are independent services with
their own privacy policies. RoYT merely requests public content from them. The
extension's own code does not share data with any other party.

## Children's privacy

RoYT does not knowingly collect information from anyone, including children
under 13.

## Changes

This policy may be updated when the extension's data flows change. The current
version is kept in this file in the source repository.

## Contact

This is a community repair of the original RoYT extension by Mustafa Kalash.
For the original project, see <https://github.com/mustafakalash/royt>.

Last updated: 2026-12-06.
