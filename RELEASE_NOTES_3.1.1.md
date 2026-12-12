## RoYT Reloaded 3.1.1

RoYT Reloaded adds the Reddit discussion of a YouTube video directly to the
watch page. This release renames the fork, fixes the AMO packaging issues, and is now
published on Mozilla Add-ons. Chrome remains an unpacked release.

### Changed

- Renamed to **RoYT Reloaded**.
- New Firefox add-on ID (`royt-reloaded@breathebunny.com`).
- Corrected the licence metadata to **BSD-3-Clause** (matching `LICENSE.md`).
- Firefox data collection declaration now accurately lists `browsingActivity`
  and `websiteContent` instead of `none`.
- Narrowed host permissions to Reddit, Arctic Shift, PullPush and YouTube;
  removed the unused ueddit permission and test-only localhost permissions.
- Settings, install instructions and store assets updated.

### Install

**Firefox:** [install from Mozilla Add-ons](https://addons.mozilla.org/firefox/addon/royt-reloaded/)
(free, signed, auto-updating), or install the signed
`royt-reloaded-firefox-3.1.1.xpi` attached below via Add-ons and themes →
Install Add-on From File.

**Chrome:** unzip `royt-reloaded-chrome-3.1.1.zip` and use Load unpacked.
There is no Chrome Web Store listing.

### Verification

- 18 unit tests and 18 Playwright scenarios pass against the source and the
  packaged Chrome build.
- Live signed-in and signed-out reads, vote/save/load-more, and a real
  post → edit → delete comment flow were verified.
- `web-ext lint`: 0 errors, 0 warnings.
- Full evidence: https://github.com/breathebunny/royt/tree/master/evidence

RoYT Reloaded is not affiliated with Reddit or YouTube. BSD-3-Clause.
