import test from "node:test";
import assert from "node:assert/strict";
import { cue } from "../src/human/cues.js";

// Holds as [from, to, first finger's fret, string or strings, technique]
const hand = (holds, bass = false) => ({
  neck: { bass },
  keys: holds.map(([t, , home]) => ({ t, home })),
  line: {
    lanes: [
      holds.map(([down, up, fret, [low, high = low] = [2], how]) => ({
        ...{ finger: 0, down, up, fret, low, high },
        lead: [down, up - down, low, fret, 1, how],
      })),
      ...[[], [], []],
    ],
  },
});
const says = (holds, t, rests = true, bass) =>
  cue(hand(holds, bass), t, rests).join(": ");

test("where the hand is, the arm has its place", () => {
  assert.match(says([[0, 4000, 1]], 100), /^Low frets: .*forearm open/);
  assert.match(says([[0, 4000, 7]], 100), /^Middle of the neck: Elbow in/);
  assert.match(says([[0, 4000, 15]], 100), /^High frets: .*across your/);
});
test("a shift is announced, with the way the forearm swings", () => {
  const up = [
      [0, 1900, 3],
      [2000, 4000, 12],
    ],
    down = [
      [0, 1900, 12],
      [2000, 4000, 3],
    ];
  assert.match(says(up, 500), /^Low frets/, "not too early");
  assert.equal(
    says(up, 1200),
    "Shift to fret 12: Elbow stays, the forearm swings in",
  );
  assert.match(says(down, 1990), /^Shift to fret 3: .*swings out/);
  assert.match(says(up, 2001), /^High frets/, "and it is over once it lands");
  // The next fret is a matter for the fingers.
  const near = [
    [0, 1900, 3],
    [2000, 4000, 5],
  ];
  assert.match(says(near, 1500), /^Low frets/);
  assert.match(says(up, 1200, true, true), /The whole arm moves/);
});
test("barres, bends and vibrato, as far as the hand has something to push from", () => {
  assert.match(says([[0, 2000, 1, [0, 5]]], 10), /^Barre at fret 1: Pull back/);
  // Two strings are no barre.
  assert.match(says([[0, 2000, 7, [2, 3]]], 10), /^Middle/);
  const bend = [[1000, 2000, 7, [2], { b: [0, 2] }]];
  assert.match(says(bend, 1500), /^Bend: .*around the first finger's base/);
  assert.match(says(bend, 1500, false), /^Bend: .*not just the finger/);
  assert.match(says(bend, 800), /^Bend/, "a little ahead");
  const shake = (long) => [[0, long, 7, [2], { v: 1 }]];
  assert.match(says(shake(900), 400), /^Vibrato: Rock the forearm/);
  assert.match(says(shake(200), 100), /^Middle/, "too short to rock");
});
test("with nothing to fret it is about the other arm", () => {
  const late = [[5000, 6000, 7]];
  assert.match(says(late, 1000), /^Picking arm/);
  assert.match(says(late, 4500), /^Middle/);
  assert.match(says(late, 9000), /^Picking arm/);
  assert.match(cue(hand([]), 0, false)[0], /^Picking arm/);
});
