// Plays a crowded solo and checks the sound itself: no pile-up of finished
// notes, no clipping, and an audio clock that keeps up with real time.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const chrome = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  args: [
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
  ],
});
try {
  const page = await chrome.newPage({ viewport: { width: 1320, height: 890 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const { connect, disconnect } = AudioNode.prototype;
    const wired = new Set();
    window.probe = { wired };
    // Listen to exactly what would reach the speakers.
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        probe.ac = this;
        probe.out = this.createAnalyser();
        probe.out.fftSize = 8192;
        connect.call(probe.out, super.destination);
      }
      get destination() {
        return probe.out ?? super.destination;
      }
    };
    AudioNode.prototype.connect = function (...to) {
      if (this instanceof StereoPannerNode) wired.add(this);
      return connect.apply(this, to);
    };
    AudioNode.prototype.disconnect = function (...from) {
      wired.delete(this);
      return disconnect.apply(this, from);
    };
  });
  await page.goto(pathToFileURL(resolve("dist/Stage-Live.html")).href);
  await page.waitForSelector("main:not([inert])");
  // Eight lead guitars on one line, louder than any real band.
  const from = await page.evaluate(() => {
    const { tracks } = songsData[3],
      lead = tracks.find((t) => /lead/i.test(t[0]));
    for (let i = 0; i < 7; i++) {
      const copy = structuredClone(lead);
      copy[0] += " " + (i + 2);
      tracks.push(copy);
    }
    let best = 0,
      most = 0;
    for (const [t] of lead[3]) {
      const n = lead[3].filter((e) => e[0] >= t && e[0] < t + 7000).length;
      if (n > most) [best, most] = [t, n];
    }
    return best;
  });
  // The guitarist beside the close-up is the most there is to draw.
  await page.click("[data-to=player]");
  await page.click("#songsBtn");
  await page.locator("#list button").nth(3).click();
  await page.locator("#seek").evaluate((el, t) => {
    el.value = t;
    el.dispatchEvent(new Event("input"));
  }, from);
  await page.click("#play");
  await page.waitForTimeout(1200);
  const heard = await page.evaluate(async () => {
    const { ac, out, wired } = probe,
      data = new Float32Array(out.fftSize),
      at = () => +document.querySelector("#seek").value,
      wall = performance.now(),
      clock = ac.currentTime,
      before = wired.size,
      start = at();
    let peak = 0;
    while (performance.now() - wall < 5000) {
      await new Promise((r) => setTimeout(r, 100));
      out.getFloatTimeDomainData(data);
      for (const x of data) peak = Math.max(peak, Math.abs(x));
    }
    const end = at();
    return {
      peak,
      pace: (ac.currentTime - clock) / ((performance.now() - wall) / 1000),
      left: wired.size - before,
      notes: songsData[3].tracks
        .flatMap((t) => t[3])
        .filter((e) => e[0] >= start && e[0] < end).length,
    };
  });
  await page.click("#play");
  console.log(
    `${heard.notes} notes, ${heard.left} still wired, peak ${heard.peak.toFixed(2)}, pace ${heard.pace.toFixed(3)}`,
  );
  assert(heard.notes > 60, "the passage is busy enough to mean something");
  assert(heard.left < heard.notes / 4, "finished notes are unplugged");
  assert(heard.peak > 0.2 && heard.peak < 1, "loud, but never clipped");
  assert(heard.pace > 0.97, "the audio clock keeps up");
  assert.deepEqual(errors, []);
  console.log("Audio checks passed.");
} finally {
  await chrome.close();
}
