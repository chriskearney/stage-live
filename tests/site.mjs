// The web site of `npm run site`, as a phone keeps it on the Home Screen. Only
// this computer can reach the server, and it is gone after a few seconds.
// BROWSER=webkit runs it in the engine of Safari.
import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const TYPES = {
  html: "text/html",
  js: "text/javascript",
  png: "image/png",
  webmanifest: "application/manifest+json",
};
let edition = ""; // set for the build that comes later
const server = createServer((request, answer) => {
  const name =
    new URL(request.url, "http://localhost").pathname.slice(1) || "index.html";
  try {
    let body = readFileSync("dist/site/" + name);
    if (edition && name === "sw.js")
      body = String(body).replace(/stage-live-\w+/, "stage-live-" + edition);
    if (edition && name === "index.html")
      body = String(body).replace("<html", `<html data-edition="${edition}"`);
    // GitHub Pages lets a browser keep every answer for ten minutes, too.
    answer.writeHead(200, {
      "content-type": TYPES[name.split(".").pop()],
      "cache-control": "max-age=600",
    });
    answer.end(body);
  } catch {
    answer.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const safari = process.env.BROWSER === "webkit";
const browser = await (safari ? webkit : chromium).launch(
  safari
    ? {}
    : {
        channel: process.env.BROWSER_CHANNEL || "chrome",
        args: ["--enable-unsafe-swiftshader"],
      },
);
try {
  const page = await browser.newPage({ viewport: { width: 382, height: 580 } }),
    errors = [],
    ready = () =>
      page.waitForFunction(() => window.humanStage, null, { timeout: 30000 });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://localhost:${server.address().port}/`);
  await ready();

  // What a phone needs to know to put it on the Home Screen
  const app = await page.evaluate(async () => {
    const link = document.querySelector("link[rel=manifest]"),
      manifest = await (await fetch(link.href)).json(),
      size = async (src) => {
        const picture = new Image();
        picture.src = src;
        await picture.decode();
        return picture.naturalWidth + "x" + picture.naturalHeight;
      },
      touch = document.querySelector("link[rel=apple-touch-icon]");
    return {
      ...manifest,
      real: await Promise.all(manifest.icons.map((i) => size(i.src))),
      touch: await size(touch.href),
    };
  });
  assert.equal(app.display, "standalone");
  assert.deepEqual(
    app.real,
    app.icons.map((i) => i.sizes),
  );
  assert.equal(app.touch, "180x180");

  // A later build replaces the one that is kept.
  const kept = async (like) => {
    for (let i = 0; ; i++) {
      const [names, active] = await page.evaluate(async () => [
        await caches.keys(),
        (await navigator.serviceWorker.ready).active.state === "activated",
      ]);
      if (active && names.length === 1 && like.test(names[0])) return;
      assert.ok(i < 100, "kept: " + names);
      await page.waitForTimeout(100);
    }
  };
  await kept(/^stage-live-\w{12}$/);
  edition = "later";
  await page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistration()).update(),
  );
  await kept(/^stage-live-later$/);

  // Then there is no network any more, whatever the address says.
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await page.goto(page.url() + "index.html?from=home");
  await ready();
  assert.equal(await page.getAttribute("html", "data-edition"), "later");
  assert.equal(await page.locator("#play").isEnabled(), true);
  assert.deepEqual(errors, []);
  console.log("The site installs, updates and works without a network.");
} finally {
  await browser.close();
  server.close();
}
