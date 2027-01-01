# Lazybird: Natural AI Voice Reader (Chrome extension)

Read selected text, or the main content of any web page, aloud in natural, lifelike Lazybird AI voices. Manifest V3, plain JavaScript, HTML and CSS: no build step and no frameworks.

## Install (from source)

1. Clone this repository.
2. Open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**.
3. Select the repository folder (the one that contains `manifest.json`).

The welcome page opens on first install and walks you through sign-in.

## Sign in

Open the Lazybird toolbar icon and enter your email. Lazybird sends a 6-digit code; enter it to sign in. The extension stores the API key it gets back on your device.

If you prefer, choose **Paste an API key instead** and paste a key from https://www.lazybird.app/platform (API Keys).

Sign out from the popup footer. That removes the key from this browser.

## Use

| Action | How |
|---|---|
| Read the selection | Select text, then right-click and choose **Read with Lazybird**, or press **Alt+Shift+L** |
| Read the page | With nothing selected, press **Alt+Shift+L**, or use **Read this page with Lazybird** from the right-click menu, or **Read page** in the popup |
| Play or pause | **Alt+Shift+Y**, or the mini player |
| Change speed, voice, or download | Toolbar popup: speed control, **Change** for voices, **Download MP3 of selection** |

Change the shortcuts at `chrome://extensions/shortcuts`.

The mini player stays on the page until you close it. Drag it by its header.

## Limits

- Reads up to 20,000 characters of a page per request; the MP3 download takes up to 5,000 characters of selection.
- Cannot read `chrome://` pages, the Chrome Web Store, PDFs shown in Chrome's viewer, or `file://` pages.
- Speed changes use the browser's playback rate, so changing speed does not spend extra credits.

## Privacy

The extension sends only the text you choose to read, to `https://api.lazybird.app`, to make audio. Your email and API key are sent only to Lazybird. The API key, voice and speed are stored in `chrome.storage.local` on your device. Nothing is sent to any other server. Privacy policy: https://www.lazybird.app/privacy

## Permissions

`activeTab`, `contextMenus`, `storage`, `scripting` and `offscreen` (audio playback), with host access to `https://api.lazybird.app/*` only. See `store/LISTING.md` for the justification of each.

## Tests

The end-to-end checks were run in a throwaway Chromium profile with a test account, using the same code as this repository. Unit checks run with `node` against the chunker and the API error mapping. Test scripts are not part of the package.

## Store package

`store/` holds the Chrome Web Store listing text (`LISTING.md`), the 1280×800 screenshots, the 440×280 promo tile, the 128 px icon, and `lazybird-chrome-1.0.1.zip`. Rebuild the zip from a clean checkout:

```
git archive --format=zip -o store/lazybird-chrome-1.0.1.zip HEAD manifest.json background.js lib offscreen content popup reader welcome icons fonts brand LICENSE
```

## Licence

MIT. See `LICENSE`. Website: https://www.lazybird.app
