import test from "node:test";
import assert from "node:assert/strict";
import { pluck } from "../src/pitch.mjs";
import { Follower, written } from "../src/follow.mjs";

const RATE = 48000,
  TUNE = [40, 45, 50, 55, 59, 64];
// A tab as lines of [ms, length, string, fret, effects]
const tab = (...lines) =>
  lines.map(([t, d, string, fret, fx]) => [t, d, string, fret, 10, fx]);
const chord = (t, shape, d = 550) =>
  [...shape].flatMap((c, s) => (c === "x" ? [] : tab([t, d, s, +c])));
const LEAD = 0.5;
const plan = (events) =>
  written(events, TUNE, [0, 1e6]).map((g) => ({
    ...g,
    ...{ at: LEAD + g.t / 1000, long: g.d / 1000 },
  }));
// Somebody plays these events. `late` in seconds, for all or for each.
function play(events, { late = 0, seconds, noise = 0, rate = RATE } = {}) {
  const voices = events
    .filter((e) => e[3] >= 0)
    .map((e, i) => {
      const f = e[5] || {},
        bend = f.b,
        long = e[1] / 1000;
      return {
        at: LEAD + e[0] / 1000 + (Array.isArray(late) ? late[i] : late),
        ...{ long, soft: !!f.j },
        midi: (t) =>
          TUNE[e[2]] +
          e[3] +
          (bend ? Math.min(1, t / long / 0.3) * (bend.at(-1) / 2) : 0),
      };
    });
  const pcm = pluck(
    voices,
    seconds ?? LEAD + (events.at(-1)[0] + events.at(-1)[1]) / 1000 + 0.5,
    rate,
  );
  let s = 9;
  if (noise)
    for (let i = 0; i < pcm.length; i++)
      pcm[i] += ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * noise;
  return pcm;
}
function follow(events, pcm, { free = false, rate = RATE } = {}) {
  const f = new Follower(rate, { low: 75 }),
    out = [];
  f.plan(plan(events), { free });
  for (let i = 0; i + 512 <= pcm.length; i += 512)
    out.push(...f.feed(i / rate, pcm.subarray(i, i + 512)));
  return out;
}
const hits = (out) => out.filter((v) => v.hit).map((v) => v.i);

const run = tab(
  ...[0, 3, 5, 3, 5, 7, 5, 8].map((fret, i) => [
    i * 220,
    210,
    3 + (i % 2),
    fret,
  ]),
);

test("every right note of a run is heard, early or late", () => {
  const late = [0, 0.03, -0.03, 0.05, 0, -0.04, 0.02, 0],
    out = follow(run, play(run, { late }));
  assert.deepEqual(hits(out), [0, 1, 2, 3, 4, 5, 6, 7]);
  out.forEach((v, i) =>
    assert(
      Math.abs(v.late - late[i]) < 0.015,
      `note ${i} came ${v.late.toFixed(3)} s late, not ${late[i]}`,
    ),
  );
});

test("a loop goes on without a seam", () => {
  const round = plan(run),
    long = 1.9,
    f = new Follower(RATE, { low: 75 }),
    again = [0, 1, 2].flatMap((n) =>
      run.map((e) => [e[0] + n * long * 1000, ...e.slice(1)]),
    ),
    pcm = play(again),
    out = [];
  f.plan(round);
  // Every round is added while the one before it is still being played.
  let rounds = 1;
  for (let i = 0; i + 512 <= pcm.length; i += 512) {
    if (rounds < 3 && i / RATE > LEAD + rounds * long - 0.4) {
      f.add(round.map((g) => ({ ...g, at: g.at + rounds * long })));
      rounds++;
    }
    out.push(...f.feed(i / RATE, pcm.subarray(i, i + 512)));
  }
  assert.deepEqual(
    hits(out),
    Array.from({ length: 24 }, (_, i) => i),
  );
});

test("a wrong note is not let through, but named", () => {
  for (const by of [-2, -1, 1, 2, 5]) {
    const wrong = run.map((e, i) =>
        i === 3 ? [...e.slice(0, 3), e[3] + by, ...e.slice(4)] : e,
      ),
      out = follow(run, play(wrong));
    assert.deepEqual(hits(out), [0, 1, 2, 4, 5, 6, 7], by + " frets off");
    const { heard } = out.find((v) => v.i === 3);
    assert(Math.abs(heard - (TUNE[4] + 3 + by)) < 0.3, "heard " + heard);
  }
});

test("a note left out is noticed, and nothing is taken for it", () => {
  const out = follow(run, play(run.filter((_, i) => i !== 4)));
  assert.deepEqual(hits(out), [0, 1, 2, 3, 5, 6, 7]);
  assert.equal(out.find((v) => v.i === 4).heard, undefined);
});

test("the end of a note is no stroke", () => {
  // The middle one is left out, right when the first one stops.
  const three = tab([0, 326, 1, 9], [326, 326, 2, 9], [652, 326, 3, 8]);
  for (const late of [0, 0.004, 0.008, 0.012])
    assert.deepEqual(
      hits(follow(three, play([three[0], three[2]], { late }))),
      [0, 2],
    );
});

test("neither silence nor noise plays anything", () => {
  const silence = new Float32Array(RATE * 3),
    hiss = play([[0, 10, 0, -1, 1]], { seconds: 3, noise: 0.4 });
  for (const pcm of [silence, hiss])
    for (const free of [false, true])
      assert.deepEqual(hits(follow(run, pcm, { free })), []);
});

test("a noise gate that opens is no stroke", () => {
  const dead = tab([0, 200, 0, -1], [600, 200, 0, -1]),
    pcm = play(dead, { seconds: 3 }).map((v, i) =>
      (i / RATE) % 0.6 < 0.3 ? 0 : v,
    );
  for (const free of [false, true])
    assert.deepEqual(hits(follow(dead, pcm, { free })), []);
});

const am = [...chord(0, "x02210"), ...chord(600, "x02210")];

test("a chord passes when it is right", () => {
  const out = follow(am, play(am));
  assert.deepEqual(hits(out), [0, 1]);
  assert(out.every((v) => !v.strings));
});

test("one finger on the wrong fret is found in a chord", () => {
  // A major where A minor is written: the B string is a fret too high.
  const out = follow(
    am,
    play([...chord(0, "x02220"), ...chord(600, "x02220")]),
  );
  for (const v of out)
    assert.deepEqual(v.strings, [{ string: 4, heard: TUNE[4] + 2 }]);
});

test("a string that does not ring is found in a chord", () => {
  const out = follow(
    am,
    play([...chord(0, "x0221x"), ...chord(600, "x022x0")]),
  );
  assert.deepEqual(out[1].strings, [{ string: 4, heard: null }]);
});

test("every sample rate will do", () => {
  for (const rate of [44100, 96000, 192000]) {
    assert.deepEqual(
      hits(follow(run, play(run, { rate }), { rate })),
      [0, 1, 2, 3, 4, 5, 6, 7],
    );
    const major = play([...chord(0, "x02220"), ...chord(600, "x02210")], {
        rate,
      }),
      out = follow(am, major, { rate });
    assert.deepEqual(out[0].strings, [{ string: 4, heard: TUNE[4] + 2 }]);
    assert.equal(out[1].strings, undefined);
  }
});

test("a chord two frets off is told by how far", () => {
  const f = chord(0, "133211"),
    out = follow(f, play(chord(0, "355433")));
  assert.equal(out[0].hit, false);
  assert.equal(out[0].by, 2);
});

test("slurs count without a stroke, and have no timing of their own", () => {
  const slurs = tab(
      ...[
        [0, 290, 3, 5],
        [300, 290, 3, 7, { j: "H" }],
        [600, 290, 3, 5, { j: "P" }],
        [900, 400, 4, 5],
      ],
    ),
    out = follow(slurs, play(slurs));
  assert.deepEqual(hits(out), [0, 1, 2, 3]);
  assert.equal(out[1].late, null);
});

const bend = tab(
  ...[
    [0, 900, 3, 7, { b: [0, 0, 300, 4, 1000, 4] }],
    [950, 400, 4, 5],
  ],
);

test("a bend is told by how far it got", () => {
  for (const [steps, off] of [
    [4, 0],
    [2, -1],
  ]) {
    const played = bend.map((e) =>
        e[5] ? [...e.slice(0, 5), { b: [0, 0, 300, steps, 1000, steps] }] : e,
      ),
      out = follow(bend, play(played)),
      told = out.find((v) => v.bend != null);
    assert.deepEqual(hits(out), [0, 1]);
    assert(Math.abs(told.bend - off) < 0.2, `bend ends ${told.bend} off`);
  }
});

test("waiting goes on with every right note, however long it takes", () => {
  const slow = run.map((e, i) => [i * 700, 600, ...e.slice(2)]),
    out = follow(run, play(slow), { free: true });
  assert.deepEqual(hits(out), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert(out.every((v) => !v.wrong));
});

test("waiting stays put on a wrong note and says what it was", () => {
  // The second note, first a fret too low, then right
  const played = tab(
      ...[
        [0, 400, 3, 0],
        [500, 400, 4, 2],
        [1000, 400, 4, 3],
        [1500, 400, 3, 5],
      ],
    ),
    out = follow(run, play(played), { free: true });
  assert.deepEqual(hits(out), [0, 1, 2]);
  const wrong = out.filter((v) => v.wrong);
  assert.equal(wrong.length, 1);
  assert.equal(wrong[0].i, 1);
  assert(Math.abs(wrong[0].heard - (TUNE[4] + 2)) < 0.3);
});

test("waiting holds up a chord with a wrong finger, but not for ever", () => {
  const major = [0, 700, 1400, 2100].flatMap((t) => chord(t, "x02220")),
    out = follow(am, play(major), { free: true });
  assert.deepEqual(
    out.map((v) => (v.wrong ? "no" : v.i)),
    ["no", "no", 0, "no"],
  );
  assert.deepEqual(out[0].strings, [{ string: 4, heard: TUNE[4] + 2 }]);
});

test("waiting asks for the whole bend", () => {
  const played = [
      ...tab([0, 700, 3, 7, { b: [0, 0, 300, 2, 1000, 2] }]),
      ...bend.map((e) => [e[0] + 1000, ...e.slice(1)]),
    ],
    out = follow(bend, play(played), { free: true });
  assert.deepEqual(hits(out), [0, 1]);
  const [short] = out;
  assert(short.wrong && Math.abs(short.bend + 1) < 0.25, "bend " + short.bend);
});

test("waiting says so when a wrong note is the next one already", () => {
  // The right notes are 3, 5, 3. Fret 5 comes instead, and nothing after it.
  const line = tab([0, 300, 3, 3], [300, 300, 3, 5], [600, 300, 3, 3]),
    out = follow(line, play(tab([0, 500, 3, 5]), { seconds: 2.5 }), {
      free: true,
    });
  assert.equal(out.length, 1);
  assert(out[0].wrong && out[0].i === 0);
  assert.equal(Math.round(out[0].heard), TUNE[3] + 5);
  // Trying that again and again is no playing on either.
  const again = tab([0, 280, 3, 5], [300, 280, 3, 5], [600, 280, 3, 5]);
  assert.deepEqual(hits(follow(line, play(again), { free: true })), []);
});

test("waiting forgets a wrong note, however long the pause", () => {
  // Right pitch as before, but not a note that could be meant now
  const line = tab([0, 300, 3, 3], [300, 300, 4, 3], [600, 300, 3, 7]),
    out = follow(line, play(tab([0, 400, 5, 9]), { seconds: 9 }), {
      free: true,
    });
  assert.equal(out.length, 1);
  assert(out[0].wrong);
});

test("waiting takes a quick bend for one note", () => {
  const line = tab(
      [0, 600, 4, 6, { b: [0, 0, 300, 4, 1000, 4] }],
      [600, 200, 3, 4],
      [800, 200, 5, 3],
    ),
    out = follow(line, play(line), { free: true });
  assert.deepEqual(hits(out), [0, 1, 2]);
  assert.deepEqual(
    out.filter((v) => v.wrong),
    [],
  );
});

test("waiting can be told to go somewhere else", () => {
  const f = new Follower(RATE, { low: 75 });
  f.plan(plan(run), { free: true });
  f.go(2);
  assert.equal(f.due, 2);
  const pcm = play(run.slice(2)),
    done = [];
  for (let i = 0; i + 512 <= pcm.length; i += 512)
    done.push(...f.feed(i / RATE, pcm.subarray(i, i + 512)));
  assert.deepEqual(hits(done), [2, 3, 4, 5, 6, 7]);
  assert.equal(f.due, null);
});

test("what is written becomes groups with bends, slurs and harmonics", () => {
  const events = [
      ...chord(0, "022xxx"),
      ...tab(
        [600, 200, 3, 7, { b: [0, 0, 50, 4] }],
        [800, 200, 3, 9, { j: "H" }],
        [1000, 200, 0, 12, { h: "NH" }],
        [1200, 200, 0, -1],
      ),
    ],
    list = written(events, TUNE, [0, 1300], (e) => (e[3] === 12 ? 1 : 2));
  assert.deepEqual(
    list.map((g) => g.notes.map((n) => n.midi)),
    [[40, 47, 52], [62], [64], [52], [40]],
  );
  assert.deepEqual(list[1].notes[0].bend, [0, 2]);
  assert(list[2].notes[0].leg && list[4].notes[0].dead);
  assert.equal(written(events, TUNE, [600, 1000]).length, 2);
});
