import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { Neck } from "../src/human/guitar.js";
import { fingerTimeline, stagger } from "../src/human/timeline.js";
import { drape } from "../src/human/strap.js";

const planTrack = new Function(
  "microSong",
  "clamp",
  readFileSync("src/fingering.js", "utf8") + ";return planTrack",
)(
  () => false,
  (x, low, high) => Math.min(high, Math.max(low, x)),
);
const neck = new Neck([40, 45, 50, 55, 59, 64], "electric", 22),
  WIDE = [0.0132, 0.0138, 0.0132, 0.0118];
// What the fingers do for a list of [start, length, string, fret, velocity, fx]
const fingers = (events) => {
  const part = ["Guitar", 0, neck.tuning, events];
  planTrack(part);
  const line = fingerTimeline(
    part[3],
    (e) => Math.max(e[1], e[5]?.o || 0),
    (f) => neck.pressX(f),
  );
  stagger(line, neck, WIDE);
  return line;
};
const tip = (c) => {
  const x = neck.pressX(c.fret) + c.dx;
  return [x, neck.stringY(c.low, x)];
};

test("fingertips that are down together have room beside each other", () => {
  for (const [name, frets] of Object.entries({
    A: [null, 0, 2, 2, 2, 0],
    E: [0, 2, 2, 1, 0, 0],
    "power chord": [5, 7, 7, null, null, null],
    "high power chord": [17, 19, 19, null, null, null],
  })) {
    const { all } = fingers(
      frets.map((f, s) => f != null && [0, 900, s, f, 11]).filter(Boolean),
    );
    for (const a of all) {
      const room = neck.fretX(a.fret - 1) - neck.fretX(a.fret);
      assert(a.dx >= 0 && a.dx < room * 0.8, name + ": between its wires");
      for (const b of all) {
        if (a.finger >= b.finger) continue;
        const [p, q] = [tip(a), tip(b)],
          apart = Math.hypot(p[0] - q[0], p[1] - q[1]),
          need = (WIDE[a.finger] + WIDE[b.finger]) / 2;
        // Tips give way a little, and more on high frets, which are narrow.
        assert(
          apart > need - (a.fret > 12 ? 0.004 : 0.002),
          `${name}: ${(apart * 1000).toFixed(1)} of ${(need * 1000).toFixed(1)} mm`,
        );
      }
    }
  }
});

test("a line lets go of one string just before the next", () => {
  const { all } = fingers([
      [0, 150, 1, 5, 11],
      [150, 150, 2, 7, 11],
      [300, 150, 3, 6, 11],
      [450, 150, 4, 8, 11],
    ]),
    row = [...all].sort((a, b) => a.start - b.start);
  row.slice(0, -1).forEach((c, i) => {
    const gap = row[i + 1].down - c.up;
    assert(gap > 10 && gap <= 40, "a gap of " + gap + " ms");
  });
});

test("a finger that slides stays down until it arrives", () => {
  const { lanes } = fingers([
      [0, 300, 4, 5, 11, { s: 1, d: 4 }],
      [300, 300, 4, 9, 11],
    ]),
    [from, to] = lanes.flat();
  assert.equal(from.finger, to.finger);
  assert.equal(from.goes, to);
  assert.equal(from.up, to.start);
});

test("free fingers line up behind the one that bends", () => {
  const { all } = fingers([[0, 800, 3, 9, 11, { b: [0, 0, 1, 4] }]]),
    bend = all.find((c) => !c.helps),
    help = all.filter((c) => c.helps);
  assert.equal(help.length, bend.finger);
  for (const c of help) {
    assert.equal(c.low, bend.low, "on the same string");
    assert.equal(c.fret, bend.fret - (bend.finger - c.finger));
  }
});

test("at the top of the neck one finger helps with a bend, not two", () => {
  const helpers = (fret) =>
    fingers([[0, 600, 4, fret, 11, { b: [0, 0, 500, 4] }]]).all.filter(
      (c) => c.helps,
    );
  for (const fret of [20, 21, 22]) {
    const [one, ...more] = helpers(fret);
    assert.equal(more.length, 0, "helpers at fret " + fret);
    if (one) assert.equal(one.finger, one.helps.finger - 1);
  }
  const low = helpers(12);
  assert.equal(low.length, low[0].helps.finger);
});

test("a strap goes round the body and never through it", () => {
  // An egg for a body, 40 cm wide, 24 cm deep and 70 cm tall
  const egg = new THREE.SphereGeometry(1, 40, 28)
      .toNonIndexed()
      .scale(0.2, 0.35, 0.12)
      .translate(0, 1.2, 0).attributes.position,
    V = THREE.Vector3,
    front = new V(0.16, 1.25, 0.2),
    back = new V(-0.24, 1.02, 0.12),
    rows = drape(
      [new Float32Array(egg.array)],
      [],
      [
        { at: front, out: new V(1, 0, 0) },
        { at: back, out: new V(-1, 0, 0) },
      ],
      new V(0.1, 1.5, 0),
    );
  assert(rows[0].at[3].distanceTo(front) < 0.02, "starts at the front button");
  assert(rows.at(-1).at[3].distanceTo(back) < 0.02, "ends at the back one");
  let lies = 0;
  for (const { at } of rows)
    for (const p of at) {
      const deep = Math.hypot(p.x / 0.2, (p.y - 1.2) / 0.35, p.z / 0.12);
      assert(deep > 0.999, "clear of the body");
      if (deep < 1.04) lies++;
    }
  assert(lies > rows.length * 7 * 0.35, "and rests on it for a good part");
  const behind = rows.filter((r) => r.at[3].z < -0.05);
  assert(behind.length > 10, "round the back");
  for (let i = 1; i < rows.length; i++)
    assert(
      rows[i].side.dot(rows[i - 1].side) > 0.9,
      "without a sudden twist at row " + i,
    );
});
