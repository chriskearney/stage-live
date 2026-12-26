// The metronome, to the millisecond: when does every click really sound, and
// where is the beat? With a count-in, through loops that get faster, on a page
// that is busy, with a tempo that changes inside a bar, and with headphones that
// are late. And does the band come out together with it?
import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const safari = process.env.BROWSER === "webkit",
  browser = safari
    ? await webkit.launch()
    : await chromium.launch({
        channel: process.env.BROWSER_CHANNEL || "chrome",
        args: ["--enable-unsafe-swiftshader", "--mute-audio"],
      }),
  errors = [];
// Writes down when each click and each note of the band is to sound.
function listen({ late, busy, record }) {
  const log = (window.log = { clicks: [], notes: [] }),
    { start, stop } = AudioScheduledSourceNode.prototype,
    osc = OscillatorNode.prototype,
    note = AudioBufferSourceNode.prototype,
    startNote = note.start;
  osc.start = function (when) {
    const f = this.frequency.value;
    if (Math.abs(f - 1760) < 1 || Math.abs(f - 1175) < 1)
      log.clicks.push({ node: this, when, strong: f > 1500 });
    log.ac = this.context;
    return start.call(this, when);
  };
  // A click that is taken back before it sounds is none.
  osc.stop = function (...when) {
    const i = log.clicks.findIndex((c) => c.node === this);
    if (i >= 0 && !when.length && log.clicks[i].when > this.context.currentTime)
      log.clicks.splice(i, 1);
    return stop.apply(this, when);
  };
  note.start = function (when, ...more) {
    log.ac = this.context;
    log.notes.push({ when, spare: when - this.context.currentTime });
    return startNote.call(this, when, ...more);
  };
  // Keeps what goes to the speakers, too.
  if (record)
    window.AudioContext = class extends AudioContext {
      constructor() {
        super();
        const code = `registerProcessor("keep", class extends AudioWorkletProcessor {
          process([x]) { if (x[0]) this.port.postMessage([currentTime, x[0].slice()]); return true }
        })`;
        const out = this.createGain(),
          speakers = super.destination;
        out.connect(speakers);
        this.out = out;
        this.audioWorklet
          .addModule("data:text/javascript;base64," + btoa(code))
          .then(() => {
            const keep = new AudioWorkletNode(this, "keep", {
              numberOfOutputs: 0,
            });
            log.heard = [];
            keep.port.onmessage = ({ data }) => log.heard.push(data);
            out.connect(keep);
          });
      }
      get destination() {
        return this.out ?? super.destination;
      }
    };
  if (late)
    Object.defineProperty(AudioContext.prototype, "outputLatency", {
      get: () => late,
    });
  if (busy)
    setInterval(() => {
      const from = performance.now();
      while (performance.now() - from < busy);
    }, 700);
}
async function open(how = {}) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(listen, how);
  await page.goto(pathToFileURL(resolve("dist/Stage-Live.html")).href);
  await page.waitForSelector("main:not([inert])");
  await page.waitForFunction(() => !document.querySelector("#curtain"));
  const press = (id, more = {}) =>
    page
      .locator("#" + id)
      .evaluate((el, more) => el.dispatchEvent(new MouseEvent("click", more)), {
        bubbles: true,
        ...more,
      });
  // Waits by the clock of the sound. On a slow computer that one is late, too.
  const pass = (seconds) =>
    page.evaluate(async (seconds) => {
      const wait = () => new Promise((r) => setTimeout(r, 20));
      while (!log.ac) await wait();
      const until = log.ac.currentTime + seconds;
      while (log.ac.currentTime < until) await wait();
    }, seconds);
  return Object.assign(page, {
    press,
    pass,
    set: (id, value) =>
      page.locator("#" + id).evaluate((el, value) => {
        el.value = value;
        for (const type of ["input", "change"])
          el.dispatchEvent(new Event(type, { bubbles: true }));
      }, value),
    // Plays for some seconds and returns what sounded until then.
    listen: async (seconds) => {
      await page.click("#play");
      await pass(seconds);
      const heard = await page.evaluate(() => {
        const { ac, clicks, notes } = log,
          now = ac.currentTime;
        return {
          clicks: clicks
            .filter((c) => c.when < now)
            .map(({ when, strong }) => ({ when, strong }))
            .sort((a, b) => a.when - b.when),
          notes: notes.filter((n) => n.when < now),
          now,
        };
      });
      await page.click("#play");
      return heard;
    },
  });
}
// The beats of a song: [ms, the first of its bar]
const beats = ({ bars, dur }) =>
  bars.flatMap(([start, n, , , , own], i) => {
    const gap = ((bars[i + 1]?.[0] ?? dur) - start) / n,
      all = own || Array.from({ length: n }, (_, b) => start + b * gap);
    return all.map((t, b) => [t, all.length - b === n]);
  });
const song = (page, i) =>
  page.evaluate((i) => {
    const { bars, dur, tracks } = songsData[i];
    return { bars, dur, drums: tracks.find((t) => t[1] === 2)[3] };
  }, i);
// Every click where it belongs, none missing and none too many
function same(name, clicks, wanted, now) {
  const due = wanted.filter(([when]) => when < now - 0.02),
    off = due.map(([when], i) => (clicks[i]?.when ?? Infinity) - when),
    worst = Math.max(...off.map(Math.abs)),
    bad = off.findIndex((v) => Math.abs(v) >= 0.002);
  assert(due.length > 3, name + ": enough beats to tell");
  assert(
    bad < 0,
    `${name}: click ${bad + 1} of ${due.length} is ${(off[bad] * 1000).toFixed(1)} ms off`,
  );
  assert(clicks.length - due.length < 2, name + ": no click too many");
  assert.deepEqual(
    clicks.slice(0, due.length).map((c) => c.strong),
    due.map(([, strong]) => strong),
    name + ": the first beat of a bar is the strong one",
  );
  console.log(
    `${name}: ${due.length} clicks, at most ${(worst * 1000).toFixed(2)} ms off`,
  );
}
// Every drum hit where it belongs as well, given when a moment of the song sounds
function together(name, notes, drums, when, now) {
  const due = drums.map((e) => when(e[0])).filter((t) => t && t < now - 0.05);
  const off = due.map((t) =>
    Math.min(...notes.map((n) => Math.abs(n.when - t))),
  );
  assert(due.length > 20, name + ": enough hits to tell");
  assert(
    Math.max(...off) < 0.002,
    `${name}: a drum is ${(Math.max(...off) * 1000).toFixed(1)} ms off`,
  );
}

const checks = {
  async "straight through"(name) {
    const page = await open(),
      { bars, dur, drums } = await song(page, 0);
    await page.press("click");
    const { clicks, notes, now } = await page.listen(6),
      // The drums start on the first beat.
      zero = Math.min(...notes.map((n) => n.when)),
      when = (t) => zero + t / 1000;
    same(
      name,
      clicks,
      beats({ bars, dur }).map(([t, one]) => [when(t), one]),
      now,
    );
    together(name, notes, drums, when, now);
  },
  async "count-in into the middle of a bar, slowly"(name) {
    const page = await open(),
      { bars, dur } = await song(page, 0),
      [start, n] = bars[2],
      beat = (bars[3][0] - start) / n,
      at = start + 2.5 * beat;
    await page.press("click");
    await page.press("countIn");
    await page.set("speed", 0.7);
    await page.set("seek", at);
    const { clicks, now } = await page.listen(8),
      gap = beat / 700,
      // A bar and the two beats until the music starts, then its own beats
      count = Array.from({ length: n + 3 }, (_, i) => [i, i % n === 0]),
      rest = beats({ bars, dur })
        .filter(([t]) => t > at)
        .map(([t, one]) => [n + (t - start) / beat, one]);
    same(
      name,
      clicks,
      [...count, ...rest].map(([i, one]) => [clicks[0].when + i * gap, one]),
      now,
    );
  },
  async "a loop that gets faster, on a busy page"(name) {
    const page = await open({ busy: 260 }),
      { bars, dur, drums } = await song(page, 0);
    await page.press("click");
    for (const [i, shiftKey] of [
      [2, false],
      [2, true],
    ])
      await page
        .locator("#bars button")
        .nth(i)
        .evaluate(
          (b, shiftKey) =>
            b.dispatchEvent(new MouseEvent("click", { shiftKey })),
          shiftKey,
        );
    await page.press("ramp");
    await page.set("speed", 0.9);
    const from = await page.evaluate(() => (log.notes.length = 0)),
      { clicks, notes, now } = await page.listen(9),
      [lo, hi] = [bars[2][0], bars[3][0]],
      passes = [];
    let at = clicks[0].when;
    for (let v = 0.9; at < now; v = Math.min(1, v + 0.05)) {
      passes.push([at, v]);
      at += (hi - lo) / 1000 / v;
    }
    assert(passes.length > 3 && !from, name + ": enough passes to tell");
    const inside = beats({ bars, dur }).filter(([t]) => t >= lo && t < hi - 1);
    same(
      name,
      clicks,
      passes.flatMap(([at, v]) =>
        inside.map(([t, one]) => [at + (t - lo) / 1000 / v, one]),
      ),
      now,
    );
    const hits = drums.filter((e) => e[0] >= lo && e[0] < hi - 1);
    for (const [at, v] of passes)
      for (const [t] of hits) {
        const when = at + (t - lo) / 1000 / v;
        if (when < now - 0.05)
          assert(
            notes.some((n) => Math.abs(n.when - when) < 0.002),
            name + ": a drum is missing or late",
          );
      }
  },
  async "a tempo that changes inside a bar"(name) {
    const page = await open(),
      { bars, dur } = await song(page, 1),
      uneven = [0, 0.2, 0.45, 0.8].map(
        (u) => bars[1][0] + u * (bars[2][0] - bars[1][0]),
      );
    bars[1][5] = uneven;
    // And a pickup, of which only the last beat is there
    bars[0][5] = [bars[1][0] - 250];
    await page.evaluate(
      (own) => {
        own.forEach((list, i) => (songsData[1].bars[i][5] = list));
      },
      [bars[0][5], uneven],
    );
    await page.set("songs", 1);
    await page.press("click");
    const { clicks, now } = await page.listen(6),
      all = beats({ bars, dur }),
      zero = clicks[0].when - all[0][0] / 1000;
    same(
      name,
      clicks,
      all.map(([t, one]) => [zero + t / 1000, one]),
      now,
    );
  },
  async "switched on and off while it plays"(name) {
    const page = await open(),
      { bars, dur } = await song(page, 0);
    await page.click("#play");
    await page.pass(1.3);
    // Says when it was pressed.
    const toggle = () =>
        page.evaluate(() => {
          const { currentTime } = log.ac;
          document.querySelector("#click").click();
          return currentTime;
        }),
      on = await toggle();
    await page.pass(2.5);
    const off = await toggle();
    await page.pass(1.5);
    const zero = await page.evaluate(() =>
      Math.min(...log.notes.map((n) => n.when)),
    );
    const clicks = await page.evaluate(() =>
      log.clicks.map(({ when, strong }) => ({ when, strong })),
    );
    await page.click("#play");
    same(
      name,
      clicks,
      beats({ bars, dur })
        .map(([t, one]) => [zero + t / 1000, one])
        .filter(([when]) => when > clicks[0].when - 0.01),
      off,
    );
    const gap = (bars[1][0] - bars[0][0]) / bars[0][1] / 1000;
    assert(
      clicks[0].when > on - 0.01 && clicks[0].when < on + gap + 0.05,
      name + ": the very next beat clicks",
    );
    assert(clicks.at(-1).when < off + 0.06, name + ": silent at once");
  },
  async "click and band together"(name) {
    const page = await open({ record: true }),
      beat = 500,
      pick = (string, fret) => [string, fret, 12, 0],
      hit = (pad) => [pad, 0, 12, 0],
      // The same note over and over, then others. Every sample has its own start.
      parts = [
        ["Lead guitar", 0, [2, 2, 2, 2, 0, 1, 3, 4].map((s) => pick(s, 2))],
        ["Acoustic guitar", 0, [0, 1, 2, 3, 4, 5].map((s) => pick(s, 3))],
        ["Bass", 1, [0, 1, 2, 3].map((s) => pick(s, 2))],
        ["Drums", 2, [36, 38, 42, 46].map(hit)],
      ];
    await page.evaluate(
      ([parts, beat]) => {
        const tunings = {
          0: [40, 45, 50, 55, 59, 64],
          1: [28, 33, 38, 43],
          2: [],
        };
        let n = 0;
        const tracks = parts.map(([name, kind, notes]) => [
          name,
          kind,
          tunings[kind],
          notes.map((note) => [++n * beat, 220, ...note]),
        ]);
        Object.assign(songsData[1], {
          tracks,
          dur: (n + 3) * beat,
          bars: Array.from({ length: Math.ceil((n + 3) / 4) }, (_, i) => [
            ...[i * 4 * beat, 4, 4, 60000 / beat, ""],
          ]),
        });
      },
      [parts, beat],
    );
    await page.set("songs", 1);
    // How long after its time each sound rises, in ms
    const rises = async (seconds, times) => {
      await page.click("#play");
      await page.pass(seconds);
      await page.click("#play");
      return page.evaluate((what) => {
        const { heard, ac } = log,
          times = log[what].map((n) => n.when),
          rate = ac.sampleRate,
          from = heard[0][0],
          all = new Float32Array(
            Math.round((heard.at(-1)[0] - from) * rate) + 128,
          );
        for (const [t, x] of heard) all.set(x, Math.round((t - from) * rate));
        const loudest = (a, b) => {
          let top = 0;
          for (let i = Math.round(a * rate); i < b * rate; i++)
            top = Math.max(top, Math.abs(all[i] || 0));
          return top;
        };
        return [...new Set(times)]
          .map((t) => t - from)
          .filter((t) => t > 0.05 && t < all.length / rate - 0.15)
          .map((t) => {
            const top = loudest(t, t + 0.12);
            for (let d = 0; d < 0.12; d += 0.0005)
              if (loudest(t + d, t + d + 0.0005) > top * 0.3) return d * 1000;
          });
      }, times);
    };
    // The band alone, then the click alone
    const band = await rises((22 * beat + 600) / 1000, "notes");
    await page
      .locator("#mix button")
      .evaluateAll((all) => all.forEach((b) => b.click()));
    await page.press("click");
    await page.evaluate(() => (log.heard = []));
    await page.set("seek", 0);
    const clicks = await rises(2.5, "clicks"),
      [first, last] = [Math.min(...band), Math.max(...band)],
      click = clicks.sort((a, b) => a - b)[clicks.length >> 1];
    assert(
      band.length > 20 && clicks.length > 3,
      `${name}: ${band.length} notes and ${clicks.length} clicks are too few to tell`,
    );
    assert(
      last - click < 7 && click - first < 4,
      `${name}: the band is ${(first - click).toFixed(1)} to ${(last - click).toFixed(1)} ms behind the click`,
    );
    console.log(
      `${name}: every note starts within ${Math.max(last - click, click - first).toFixed(1)} ms of the click`,
    );
  },
  async "wireless headphones"(name) {
    const page = await open({ late: 0.2 }),
      { bars } = await song(page, 0),
      [lo, hi] = [bars[1][0], bars[2][0]];
    await page.press("countIn");
    for (const shiftKey of [false, true])
      await page
        .locator("#bars button")
        .nth(1)
        .evaluate(
          (b, shiftKey) =>
            b.dispatchEvent(new MouseEvent("click", { shiftKey })),
          shiftKey,
        );
    await page.evaluate(() => (log.notes.length = 0));
    await page.click("#play");
    const seen = await page.evaluate(async () => {
      const list = [],
        from = performance.now();
      while (performance.now() - from < 7000) {
        await new Promise(requestAnimationFrame);
        list.push([
          log.ac.currentTime,
          +document.querySelector("#seek").value,
          document.querySelector("#count").textContent,
          log.ac.baseLatency || 0,
        ]);
      }
      return { list, notes: log.notes.map((n) => n.when), clicks: log.clicks };
    });
    await page.click("#play");
    const start = Math.min(...seen.notes),
      long = (hi - lo) / 1000,
      off = seen.list.map(([now, pos, , base]) => {
        const heard = now - 0.2 - base - start,
          want = heard < 0 ? lo : lo + (heard % long) * 1000,
          d = pos - want;
        // Around the turn of the loop, a moment to either side is as near.
        return Math.min(...[d, d + hi - lo, d - hi + lo].map(Math.abs));
      }),
      typical = off.sort((a, b) => a - b)[Math.floor(off.length * 0.95)];
    // A picture takes a while to show, too: up to 25 ms, and one picture more.
    assert(typical < 60, `${name}: the picture is ${typical} ms off`);
    // The count is seen with its click. The first is there as soon as you press.
    for (const [i, { when }] of seen.clicks.entries()) {
      if (!i) continue;
      const shown = seen.list.find(([, , say]) => say === String(i + 1));
      assert(
        Math.abs(shown[0] - shown[3] - 0.2 - when) < 0.06,
        `${name}: count ${i + 1} is not with its click`,
      );
    }
    console.log(
      `${name}: the picture is within ${typical.toFixed(0)} ms of what is heard`,
    );
  },
};
try {
  const all = await Promise.allSettled(
    Object.entries(checks).map(([name, run]) => run(name)),
  );
  for (const { reason } of all) if (reason) console.log(reason.message);
  assert(!all.some((r) => r.reason));
  assert.deepEqual(errors, []);
  console.log("Clock checks passed.");
} finally {
  await browser.close();
}
