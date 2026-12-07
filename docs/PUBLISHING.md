# Publishing RoYT Reloaded

This is the release checklist for the Firefox and Chrome stores. It records the
exact account, listing and data-declaration details used for the public release.

## Identity used for publishing

| Field | Value |
| --- | --- |
| Publisher / username | `breathebunny` |
| Support email | `info@breathebunny.com` |
| Repository | https://github.com/breathebunny/royt |
| Firefox add-on ID | `royt-reloaded@breathebunny.com` |
| Extension name | RoYT Reloaded |
| Licence | BSD-3-Clause |
| Privacy policy | https://github.com/breathebunny/royt/blob/master/PRIVACY.md |

Do not use a personal/legal name in public listing fields, screenshots or
support text.

## Build

```bash
npm ci
npm test
npm run test:e2e
npm run build
npm run lint:firefox
```

Artifacts:

- `dist/royt-reloaded-chrome-3.1.0.zip` — Chrome Web Store upload.
- `dist/royt-reloaded-firefox-3.1.0.zip` — AMO upload (unsigned).
- `royt-reloaded-firefox-3.1.0.xpi` — signed output from `web-ext sign` or the
  AMO listing; attach to the GitHub release.

## Firefox Add-ons (AMO)

### Accounts and 2FA

AMO submissions require the Mozilla account to be at **AAL2** (two-step
authentication). Sign in at <https://addons.mozilla.org/developers/> and enable
2FA before submitting. The developer profile display name must be
`breathebunny`.

### Unlisted signing (self-distribution)

Use this to get a permanent, signed XPI quickly:

```bash
npx web-ext sign \
  --channel unlisted \
  --source-dir dist/firefox \
  --artifacts-dir artifacts \
  --api-key "$WEB_EXT_API_KEY" \
  --api-secret "$WEB_EXT_API_SECRET"
```

Or use the GitHub Actions workflow `.github/workflows/sign-firefox.yml`; add
`WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` repository secrets. It signs on every
published release and attaches the XPI.

The signed XPI can be installed through **Add-ons and themes → Install Add-on
From File**. It survives restarts. Unlisted add-ons do not auto-update unless an
update manifest is hosted and referenced with
`browser_specific_settings.gecko.update_url`.

### Listed submission

1. Open <https://addons.mozilla.org/developers/addon/submit/agreement>.
2. Upload `dist/royt-reloaded-firefox-3.1.0.zip`.
3. Choose **On AMO** (listed).
4. Fill listing:
   - Name: `RoYT Reloaded`
   - Summary/description: see `store-assets/listing.md`.
   - Category: Social & Communication.
   - Licence: BSD-3-Clause.
   - Privacy policy: the URL above.
   - Support email: `info@breathebunny.com`.
   - Screenshot: `store-assets/screenshot-1.png` (1280×800).
   - Icon: `store-assets/icon-128.png`.
5. Reviewer notes: use the AMO reviewer notes in `store-assets/listing.md`.
6. Submit.

AMO's documented timing: automated validation before signing; **up to 24 hours**
to sign and publish, or longer if selected for manual review. A new extension
with host permissions and cookie-based requests should be expected to receive
manual review.

## Chrome Web Store

1. Register a Chrome Web Store developer account (one-time fee) at
   <https://chrome.google.com/webstore/devconsole>.
2. Set the public publisher name to `breathebunny` and contact email to
   `info@breathebunny.com`.
3. Upload `dist/royt-reloaded-chrome-3.1.0.zip`.
4. Listing:
   - Name: `RoYT Reloaded`
   - Summary: the 132-character summary in `store-assets/listing.md`.
   - Category: Social & Communication.
   - Language: English (United States).
   - Screenshot: `store-assets/screenshot-1.png`.
   - Icon: `store-assets/icon-128.png`.
   - Homepage: the repository URL.
   - Support email: `info@breathebunny.com`.
5. Privacy practices:
   - Single purpose: add Reddit comments to YouTube watch pages.
   - Host permission justification: Reddit for threads/writes, Arctic Shift and
     PullPush for public archive fallback, YouTube for the content script.
   - Remote code: **No**.
   - Data usage: website content (public Reddit comments), web history/browsing
     activity (video id), authentication information (existing Reddit session
     cookie used only for Reddit requests).
   - Certify the data is not sold, not used for advertising, and not used for
     creditworthiness.
   - Privacy policy URL: the URL above.
6. Provide test instructions:
   - Open https://www.youtube.com/watch?v=dQw4w9WgXcQ and scroll to comments.
   - Signed out: Arctic Shift mirror data should appear.
   - Signed in to Reddit: Reddit data and write controls should appear.
7. Submit for review.

Google's documented timing: most reviews finish in a few days, but can take up
to a few weeks, especially for new extensions and broad host permissions.

## Post-approval

- Add the live AMO URL and Chrome Web Store URL to `README.md`, replace the
  "until the listing is live" text, and publish a fresh GitHub release note.
- Download the signed AMO XPI and attach it to the GitHub release if the Actions
  workflow did not.
- Verify the installed extension's name, version, permissions and store links.

## Name-leak checklist

- [ ] GitHub profile/repo metadata uses `breathebunny`.
- [ ] AMO display name is `breathebunny`; account email is private.
- [ ] Chrome publisher name is `breathebunny`; public contact email is
      `info@breathebunny.com`.
- [ ] No personal/legal name in listing text, screenshots, commit authors or
      support text.
- [ ] Screenshots are redacted (`ROYT_REDACT_USERNAME`).
