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

- `dist/royt-reloaded-chrome-3.1.1.zip` — Chrome release archive (manual Load unpacked).
- `dist/royt-reloaded-firefox-3.1.1.zip` — AMO upload (unsigned).
- `royt-reloaded-firefox-3.1.1.xpi` — signed output from `web-ext sign` or the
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
2. Upload `dist/royt-reloaded-firefox-3.1.1.zip`.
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

**Skipped by owner.** The Chrome Web Store charges a one-time developer
registration fee, and the owner chose not to pay it. The Chrome build remains a
manual **Load unpacked** install; do not promise a Chrome Web Store listing in
the README or release notes.

## Submission status (2026-12-07)

- AMO listed version **3.1.1** submitted; status **Awaiting Review**.
- AMO unlisted version **3.1.0** submitted for a signed XPI; status
  **Awaiting Review**.
- GitHub releases: **v3.1.1** with Chrome and Firefox ZIPs.
- Signed Firefox XPI: **pending AMO review/signing**. Download it from the AMO
  Developer Hub and attach it to the v3.1.1 release as
  `royt-reloaded-firefox-3.1.1.xpi` when available.
- Chrome Web Store: **skipped** by owner (one-time developer fee).

## Post-approval

- Add the live AMO URL to `README.md`, replace the "listing in review" text,
  and publish a fresh GitHub release note.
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
