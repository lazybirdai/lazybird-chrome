// Sends a version to the Chrome Web Store through its API (v2), no browser needed.
//   node store/publish.mjs status
//   node store/publish.mjs submit store/lazybird-chrome-<version>.zip
// CHROME_STORE_CREDENTIALS is the path of a JSON file, kept out of this repo: Google's OAuth client
// file (`installed`) with `refresh_token`, `publisher_id` and `extension_id` added.
import fs from "node:fs";

const [command, zip] = process.argv.slice(2);
const file = process.env.CHROME_STORE_CREDENTIALS;
if (!file || !(command === "status" || (command === "submit" && zip))) {
  console.error("CHROME_STORE_CREDENTIALS=<file> node store/publish.mjs status | submit <zip>");
  process.exit(2);
}
const { installed, refresh_token, publisher_id, extension_id } = JSON.parse(fs.readFileSync(file, "utf8"));
const item = `v2/publishers/${publisher_id}/items/${extension_id}`;

async function call(url, init = {}) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { error, error_description } = body;
    throw new Error(`${response.status} ${error?.message ?? error_description ?? error ?? ""}`);
  }
  return body;
}

const { access_token } = await call("https://oauth2.googleapis.com/token", {
  method: "POST",
  body: new URLSearchParams({
    client_id: installed.client_id,
    client_secret: installed.client_secret,
    refresh_token,
    grant_type: "refresh_token",
  }),
});
const store = (path, init = {}) =>
  call(`https://chromewebstore.googleapis.com/${path}`, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${access_token}` },
  });
const status = () => store(`${item}:fetchStatus`);

if (command === "submit") {
  const sent = await store(`upload/${item}:upload`, { method: "POST", body: fs.readFileSync(zip) });
  let state = sent.uploadState;
  for (let tries = 0; /IN_PROGRESS$/.test(state) && tries < 30; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    state = (await status()).lastAsyncUploadState;
  }
  if (state !== "SUCCEEDED") throw new Error(`The upload ended as ${state}`);
  // Goes live by itself once Google approves it.
  await store(`${item}:publish`, { method: "POST" });
}

const now = await status();
const say = (name, revision) =>
  revision &&
  console.log(`${name}: ${revision.distributionChannels?.[0]?.crxVersion ?? "?"} ${revision.state}`);
say("Live", now.publishedItemRevisionStatus);
say("Sent", now.submittedItemRevisionStatus);
