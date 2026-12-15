# Chrome Web Store listing: Lazybird: Natural AI Voice Reader

Version: 1.0.0 · Package: `store/lazybird-chrome-1.0.0.zip` · Icon: `store/icon-128.png` · Promo tile: `store/promo-440x280.png` · Screenshots: `store/screenshots/` (1280×800)

## Name (33 characters, limit 75)

Lazybird: Natural AI Voice Reader

## Short summary (113 characters, limit 132)

Natural, lifelike AI voices for any article, PDF or selection, with a mini player, speed control and 500+ voices.

## Long description

Lazybird reads the web aloud in natural, lifelike AI voices. Select a paragraph, or open an article, and hear it in a voice that sounds human, not like a default screen reader.

- 500+ natural voices: warm narrators, bright hosts, calm storytellers and more, in many accents and languages. Preview them and pick the one you like.
- Read selected text: select text, then right-click and choose "Read with Lazybird", or press Alt+Shift+L.
- Read a whole page: with nothing selected, Alt+Shift+L reads the page's main content. Navigation, ads, footers and sidebars are skipped. One read covers up to 20,000 characters.
- Mini player on the page: play, pause, skip back and forward by part, change speed from 0.75× to 3×, drag it anywhere and close it. Press Alt+Shift+Y to play or pause from the keyboard. Every word is highlighted as it is read.
- Read PDFs: open a PDF in Chrome and press Read to hear it aloud with the words highlighted.
- Read Google Docs: Read page listens to the whole document.
- Select text on any page to get a small Listen button next to it.
- Download an MP3 of the selected text (up to 5,000 characters).
- Sign in with Google or email on lazybird.app (new accounts are free), or with an email code or API key.

Lazybird is free to start, with no credit card needed. Paid plans add more credits and commercial usage rights.

The extension sends only the text you choose to read to Lazybird, to make the audio. Read the privacy policy at https://www.lazybird.app/privacy.

Made by Lazybird. Website: https://www.lazybird.app

## Category

**Chosen: Tools (under the Productivity group; the store has no selectable "Productivity" option).** The extension is a tool for getting work done: it turns the text you pick into audio you can listen to while you read, review or multitask. Lazybird's users are creators, educators and teams, and "Productivity" matches how the product is used.

Alternatives considered:
- **Accessibility**: fits the reading-aid use, but the extension is not a dedicated accessibility product, and the category may draw a closer review.
- **Education** (Speechify's category): Lazybird is not positioned for students, so we would not follow that choice.

## Language

English

## Single-purpose statement

Read selected text, or the main content of the current web page, aloud in Lazybird's natural AI voices.

## Permission justifications

- **activeTab**: gives access to the page you are on only after you act on it (toolbar button, context menu or keyboard shortcut), so the extension can read the selection or page text you asked for.
- **contextMenus**: adds the "Read with Lazybird" and "Read this page with Lazybird" items to the right-click menu.
- **storage**: keeps your Lazybird API key, chosen voice and speed on this device, in `chrome.storage`.
- **scripting**: inserts the mini player into the page you asked to read and reads the selection or main text from it. The extension never runs on pages you have not acted on.
- **offscreen** (reason AUDIO_PLAYBACK): plays the speech in a hidden extension page, so audio keeps playing while you use other tabs, and works on pages with strict content security rules.
- **Host permission `https://api.lazybird.app/*`**: the only server the extension contacts. It sends the text you chose to make audio, and it handles sign-in and account requests (`/me`, voice list).

The extension does not request tabs, history, cookies, all-sites access or tab capture.

## Privacy tab: data usage

Data collected and why:

- **Personally identifiable information**: your email address, used to send the sign-in code and to show your account on the popup. It is sent only to Lazybird.
- **Authentication information**: your Lazybird API key, stored on your device and sent to Lazybird with each request.
- **Website content**: the text you choose to read (the selection, or the main text of the page when you choose Read page), sent to Lazybird to make audio. The extension does not store this text; it is kept only while it plays.

Certifications for the Privacy tab:
- Data is not sold to third parties, apart from the approved use cases.
- Data is not used or transferred for purposes unrelated to the extension's single purpose.
- Data is not used or transferred to determine creditworthiness or for lending purposes.

Before submitting, confirm with the Lazybird team how long the text sent for speech is kept on the server, and say so in the privacy policy.

## URLs

- Privacy policy: https://www.lazybird.app/privacy
- Homepage: https://www.lazybird.app
- Support: https://www.lazybird.app/contact-us

## Screenshots (1280×800, in order)

1. `screenshots/1-mini-player-reading-article.png`: mini player reading an article
2. `screenshots/2-voice-picker.png`: voice picker with search and previews
3. `screenshots/3-context-menu-read.png`: "Read with Lazybird" in the right-click menu
4. `screenshots/4-welcome-first-run.png`: welcome page on first install
5. `screenshots/5-speed-and-settings.png`: speed control and MP3 download in the popup

## Promo tile

`promo-440x280.png`: "Read any page aloud in natural voices" (headline reads "Read any page aloud / in natural voices")
