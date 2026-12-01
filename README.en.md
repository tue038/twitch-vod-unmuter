# VOD Unmuter for Twitch

[![Firefox Add-ons](https://img.shields.io/amo/v/vod-unmuter-for-twitch?label=Firefox%20Add-ons&logo=firefoxbrowser&logoColor=white&color=FF7139)](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)
[![Users](https://img.shields.io/amo/users/vod-unmuter-for-twitch)](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)
![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4?logo=googlechrome&logoColor=white)
![License MPL 2.0](https://img.shields.io/badge/license-MPL%202.0-blue)

A Firefox and Chrome extension that replaces muted segments in Twitch VODs with their original-audio
versions while they are still on Twitch's servers, and highlights the recovered segments on the
player's seekbar. Works on Firefox (desktop and Android) and on Chrome, Edge, Brave, Opera and other
Chromium-based browsers.

**[➜ Get it on Firefox Add-ons](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)** · [Leia em português](README.md)

<p align="center">
  <img src="docs/popup-light.png" alt="Extension popup, light theme" width="340">
  &nbsp;&nbsp;
  <img src="docs/popup-dark.png" alt="Extension popup, dark theme" width="340">
</p>

## Features

- **Automatic unmuting:** before the player receives the VOD's segment list, the extension checks
  which muted segments still have the original on the server and swaps them in.
- **Seekbar highlight:**
  - **green:** recovered, original audio
  - **striped green:** found after playback started (reload to hear it)
  - **red:** still muted, the original is gone
  - **gray:** still checking
- **Badge** showing how many segments were recovered in the tab.
- **Popup** with a summary of the VOD and toggles for unmuting and highlighting.
- **Doesn't break playback if Twitch deletes a segment mid-video:** the player gets the muted
  version of that segment and keeps going.
- English and Portuguese UI.
- **Collects no data.** The only extra requests go to Twitch's own CDN.

## Caveats

- Unmuted segments are sometimes available for up to 24 hours after a stream ends, but Twitch can
  remove them at any time, sometimes within a couple of hours. This varies from VOD to VOD.
- Don't expect anything to be recovered on VODs older than 24 hours.
- The extension doesn't decide which segments are muted. If a segment stays muted, the original
  audio is no longer on Twitch's servers.

## Installation

### From Firefox Add-ons (recommended)

Install it from the official listing:
**[addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch](https://addons.mozilla.org/firefox/addon/vod-unmuter-for-twitch/)**

This is the Mozilla-signed build: it stays installed and updates automatically. Works on
Firefox 140+ for desktop and on Firefox for Android.

The same signed `.xpi` is also attached to each [release](../../releases/latest): drag it into a
Firefox window to install. Updates still arrive through the store.

### Chrome, Edge, Brave and Opera

The Chrome version is not on the Chrome Web Store yet. To install it:

1. From the [Releases](../../releases/latest) page, download `vod_unmuter_for_twitch-chrome-X.Y.Z.zip`
   and unzip it into a folder you will keep.
2. Open `chrome://extensions` (`edge://extensions` on Edge) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder.

It stays installed after restarting the browser, but it doesn't update itself: for a new version,
download the new zip and replace the folder. Requires Chrome 111 or newer.

### From source (for developers)

The code in this repository is unsigned, and regular Firefox only installs Mozilla-signed
extensions permanently. Loading from source is only meant for testing or modifying the extension:

1. Download or clone this repository.
2. In Firefox, open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and pick `manifest.json`.

Temporary add-ons are removed when Firefox closes. For everyday use, install from the store.
For Chrome, run `npm run build:chrome` and load `dist/chrome` with **Load unpacked**.

## How it works

Twitch VODs use **HLS**: the video is split into short segments (`0.ts`, `1.ts`, …) listed in a
playlist file (`.m3u8`). When a segment is muted for copyright, it is renamed `N-muted.ts`, but the
original often stays on the server for a while.

1. **Intercept the playlist** with `webRequest.filterResponseData` before it reaches the player.
2. **Look for originals:** for each `N-muted.ts`, send a `HEAD` request for `N.ts` and
   `N-unmuted.ts` in the same CDN directory (up to 12 in parallel, cached).
3. **Rewrite the playlist** to point at the originals found. If checking takes longer than
   15 seconds, the playlist is released with what has been found so far.
4. **Reuse results** when the player reloads the playlist, answering within 2 seconds.
5. **Safety net:** if a recovered segment disappears during playback (403, 404, 410 or repeated
   network errors), the request is redirected to the muted version.
6. **Draw the result:** the content script paints colored ranges over the seekbar.

**On Chrome**, Manifest V3 doesn't let extensions modify network responses, so step 1 works
differently: `chrome/inject.js` runs in the page's *MAIN world* before the player loads and wraps
the `Worker` constructor. When Twitch's player creates the Web Worker that downloads the video,
the extension's code runs first inside it and swaps `fetch` for one that rewrites the playlist and
applies the safety net. Steps 2–6 are shared logic in `chrome/core.js`, which uses no extension APIs.

## Development

Requires [Node.js](https://nodejs.org) 20+.

```bash
npm install      # installs web-ext (Mozilla's official tool)
npm test         # runs the automated tests
npm run lint     # validates the extension against Mozilla's rules
npm start        # opens a clean Firefox profile with the extension loaded
npm run build    # builds the .zip for the add-on store (web-ext-artifacts/)
npm run build:chrome  # builds the Chrome version in dist/chrome and its zip in dist/
```

Tests use Node's built-in runner (`node:test`). `background.js` runs in an isolated `node:vm`
context with a fake `browser` API and a simulated CDN, covering segment swapping, reload caching
and the safety net without a browser. GitHub Actions runs tests and lint on every push.

## License

[Mozilla Public License 2.0](LICENSE) © 2026 Matheus Henrique Botta Dias Queiroz

Independent project, not affiliated with Twitch or Amazon.
