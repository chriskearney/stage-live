import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Neck } from "../src/human/guitar.js";
import { fingerTimeline } from "../src/human/timeline.js";

// The planner is a shared-scope browser script, so evaluate it with its helpers.
const planTrack = new Function(
  "microSong",
  "clamp",
  readFileSync("src/fingering.js", "utf8") + ";return planTrack",
)(
  () => false,
  (x, low, high) => Math.min(high, Math.max(low, x)),
);
const ring = (e) => Math.max(e[1], e[5]?.o || 0);
const plan = (events) => {
  const part = ["Guitar", 0, [40, 45, 50, 55, 59, 64], events];
  planTrack(part);
  return part;
};
// Frets low to high, null for strings that are not played.
const chord = (frets, t = 0) =>
  frets.map((f, s) => f != null && [t, 900, s, f, 11]).filter(Boolean);
const grip = (frets) => {
  const out = [null, null, null, null, null, null];
  for (const e of plan(chord(frets))[3]) if (e[3] > 0) out[e[2]] = e.finger;
  return out.map((f) => f ?? "-").join("");
};

test("open and barre chords use the fingers a teacher would", () => {
  assert.equal(grip([1, 3, 3, 2, 1, 1]), "134211"); // F
  assert.equal(grip([null, 3, 2, 0, 1, 0]), "-32-1-"); // C
  assert.equal(grip([null, null, 0, 2, 3, 2]), "---132"); // D
  assert.equal(grip([null, 0, 2, 2, 2, 0]), "--123-"); // A
  assert.equal(grip([5, 7, 7, null, null, null]), "134---"); // power chord
  assert.equal(grip([null, null, null, null, 5, 5]), "----11"); // double stop
  // A flat finger would silence the open strings of these.
  assert.equal(grip([0, 2, 2, 0, 0, 0]), "-12---"); // Em
  assert.equal(grip([null, 2, 1, 2, 0, 2]), "-213-4"); // B7
  // And saves a finger in these.
  assert.equal(grip([null, null, 3, 2, 1, 1]), "--3211"); // small F
  assert.equal(grip([null, null, 0, 2, 1, 1]), "---211"); // Dm7
  assert.equal(grip([null, 2, 4, 4, 3, 2]), "-13421"); // Bm
  assert.equal(grip([5, 5, 5, null, null, null]), "111---"); // drop D power chord
  // Three tips do not fit behind one fret, so one finger takes neighbours.
  assert.equal(grip([null, 2, 4, 4, 4, null]), "-1333-"); // B
  assert.equal(grip([3, 1, 3, 3, null, null]), "3144--"); // Gm7
  assert.equal(grip([null, 3, 5, 5, 5, 3]), "-12341"); // unless it mutes one
});

// One [ms, frets] per stroke, each cut short well before the next.
const strums = (list, long = 200) =>
  plan(
    list.flatMap(([t, frets]) =>
      chord(frets, t).map(([at, , s, f, v]) => [at, long, s, f, v]),
    ),
  );
const G = [3, 5, 5, 4, 3, 3],
  C = [null, 3, 5, 5, 5, 3],
  only = (frets, ...strings) =>
    frets.map((f, s) => (strings.includes(s) ? f : null));

test("a chord picked one string at a time keeps its shape", () => {
  const order = [0, 2, 3, 4, 5, 4, 3, 2, 1],
    notes = order.map((s, i) => [i * 220, 220, s, G[s], 11, { o: 900 }]),
    part = plan(notes);
  assert.equal(part[3].map((e) => e.finger).join(""), "142111243");
  const [first] = part.frames[0][1].grip.slots;
  assert.deepEqual(
    first.a.map((e) => e[2]),
    [0, 4, 5],
    "the first finger lies across from the start",
  );
  assert.equal(new Set(part.frames.map((f) => f[1].grip)).size, 1);
});

test("a chord stays down between strums and comes back the same", () => {
  const part = strums([
      ...[0, 500, 1000].map((t) => [t, G]),
      ...[1500, 2000].map((t) => [t, C]),
      ...[2500, 3000].map((t) => [t, only(G, 0, 1, 2)]),
      ...[3500, 4000].map((t) => [t, G]),
    ]),
    grips = part.frames.map((f) => f[1].grip);
  assert.equal(grips[0], grips[2]);
  assert.notEqual(grips[2], grips[3]);
  assert.deepEqual(
    [grips[0].from, grips[0].last, grips[0].to],
    [0, 1000, 1500],
  );
  // The last one rings out a moment longer than its notes.
  assert(grips.at(-1).to > 4200 && grips.at(-1).to < 5500);
  const fingers = part.frames.map(([, f]) =>
    f.incoming.map((e) => e.finger).join(""),
  );
  assert.equal(fingers[0], "134211");
  assert.equal(fingers[5], "134", "the same fingers for part of the chord");
  assert.equal(fingers[8], fingers[0]);
  // Also right after a bend at the same fret
  const bend = [0, 500, 3, 7, 11, { b: [0, 0, 500, 4, 1000, 0], o: 900 }],
    after = [500, 900].flatMap((t) => chord([5, 7, 7, null, null, null], t));
  assert.equal(
    plan([bend, ...after])[3]
      .map((e) => e.finger)
      .join(""),
    "3134134",
  );

  // The finger of a grip is down from its first stroke to its last.
  const { all } = fingerTimeline(part[3], ring, (f) => neck.pressX(f));
  assert.equal(all.length, new Set(all).size);
  for (const c of all) {
    assert(c.down <= c.grip.from && c.up > c.grip.last, "a finger lets go");
    assert(c.up <= c.grip.to + 1 || all.some((o) => o.stay));
  }
});

test("a note out of reach is left out, and the chord keeps its fingers", () => {
  // The end of a solo on the first beat of the riff
  const [first] = plan([
    ...chord([null, 4, 6, 6, null, 12]),
    ...chord([null, 4, 6, 6, null, null], 1000),
  ]).frames;
  assert.deepEqual(
    first[1].incoming.map((e) => e.finger),
    [1, 3, 4, null],
  );
  assert.equal(grip([1, null, null, null, null, 6]), "1----4", "a big stretch");
});

test("two fingertips do not squeeze in behind one high fret", () => {
  // The same fret on two strings, one after the other, as part of a chord
  const together = (f) =>
    plan([
      [0, 200, 3, f - 2, 11, { o: 900 }],
      [200, 200, 2, f, 11, { o: 700 }],
      [400, 200, 1, f, 11, { o: 500 }],
    ]).frames.some(([, { grip }]) => grip?.all.length === 3);
  assert(together(7), "there is room lower down");
  assert(!together(17), "but not up here");
  assert.equal(grip([null, 17, 17, 15, null, null]), "-341--", "unless struck");
});

test("a melody is not mistaken for a chord", () => {
  // Up and down a pentatonic box, then the same bend four times
  const up = [3, 4, 5].flatMap((s) => [
      [s, 5],
      [s, s === 3 ? 7 : 8],
    ]),
    line = [...up, ...up.toReversed()].map(([s, f], i) => [
      ...[i * 150, 150, s, f, 11],
    ]),
    bend = { b: [0, 0, 300, 4, 1000, 4] },
    lick = [0, 1, 2, 3].map((i) => [i * 300, 300, 3, 7, 11, bend]);
  for (const notes of [line, lick])
    assert(plan(notes).frames.every(([, f]) => !f.grip));
});
const neck = new Neck([40, 45, 50, 55, 59, 64]);
test("string tension and bend distance follow the physics of a real set", () => {
  // Published figure for a .010 E4 at 25.5 in is 16.2 lb, or 72 N.
  assert(Math.abs(neck.T0[5] - 72) < 2, String(neck.T0[5]));
  const push = neck.bendPush(4, 12, 2);
  assert(push > 0.01 && push < 0.022, String(push));
  // Solving back from the push gives the requested pitch.
  const b = neck.fretX(12),
    ratio =
      Math.sqrt(neck.tensionAt(4, 12, push) / neck.T0[4]) *
      (b / Math.hypot(b, push));
  assert(Math.abs(12 * Math.log2(ratio) - 2) < 0.05, String(ratio));
  // The short side near the nut stretches sooner, so the finger travels less.
  assert(neck.bendPush(5, 1, 2) < neck.bendPush(5, 12, 2));
  assert.equal(neck.bendDir(5), 1);
  assert.equal(neck.bendDir(0), -1);
});
test("pull-offs land early and fingers never double up", () => {
  const part = plan([
    [0, 300, 4, 8, 11],
    [300, 300, 4, 5, 11, { j: "P" }],
    [600, 300, 3, 7, 11, { b: [0, 0, 500, 4, 1000, 4] }],
    [900, 300, 5, 15, 11],
  ]);
  const { lanes, all } = fingerTimeline(part[3], ring, (f) => neck.pressX(f));
  const pulled = all.find((c) => c.fret === 5 && !c.helps);
  assert(pulled.down < pulled.start);
  assert(
    all.some((c) => c.helps?.fret === 7),
    "a bend gets a supporting finger",
  );
  for (const lane of lanes)
    for (let i = 1; i < lane.length; i++)
      assert(lane[i - 1].up <= lane[i].down + 1, "one finger, one place");
});

test("bend licks keep one fingering: ring bends, pinky takes the next string", () => {
  const bend = { b: [0, 0, 300, 4, 1000, 4] },
    lick = [];
  for (let i = 0; i < 8; i++)
    lick.push(
      i % 2 ? [i * 200, 200, 5, 18, 11] : [i * 200, 200, 4, 18, 11, bend],
    );
  assert.equal(
    plan(lick)[3]
      .map((e) => e.finger)
      .join(""),
    "34343434",
  );
  const box = [
    [0, 200, 4, 18, 11, bend],
    [200, 200, 5, 15, 11],
    [400, 200, 4, 18, 11, bend],
    [600, 200, 4, 18, 11],
    [800, 200, 4, 15, 11],
  ];
  assert.equal(
    plan(box)[3]
      .map((e) => e.finger)
      .join(""),
    "31331",
  );
});

test("index and ring play a unison bend, also between chords", () => {
  const riff = plan([
    ...chord([4, 4, 6, 6, null, null]),
    [1000, 800, 3, 7, 11, { b: [0, 0, 500, 4, 1000, 4] }],
    [1000, 200, 4, 5, 11],
    ...chord([4, 6, 6, null, null, null], 2000),
  ])[3];
  assert.deepEqual(
    riff.slice(4, 6).map((e) => e.finger),
    [3, 1],
  );
});

test("power chords keep their grip when they cross strings", () => {
  const chord = (at, low, fret) => [
    [at, 200, low, fret, 11],
    [at, 200, low + 1, fret + 2, 11],
    [at, 200, low + 2, fret + 2, 11],
  ];
  const riff = [chord(0, 0, 5), chord(200, 1, 5), chord(400, 0, 5)].flat();
  assert.equal(
    plan(riff)[3]
      .map((e) => e.finger)
      .join(""),
    "134134134",
  );
});
