// Google Docs access: the host patterns the optional permission asks for. The service worker reads the
// document's text export with them (background.js readGoogleDoc). Popup and worker both import this.
export const DOC_ORIGINS = ['https://docs.google.com/*', 'https://*.googleusercontent.com/*'];
