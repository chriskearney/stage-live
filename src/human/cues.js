// What a teacher would say about the arm and the hand at a moment: what it is
// about, and one thing to do. It comes from what the hand in the picture does,
// or is about to do.
import { lastIndex } from "./timeline.js";
const SOON = 1000, // ms ahead that a change of place is announced
  SET = 250, // and a barre, a bend or a vibrato
  LEFT = 700, // ms after which a hand that holds nothing counts as free
  FAR = 2.2, // frets from which the arm takes the hand there
  LONG = 300, // ms that a note with vibrato lasts to be worth a word
  [LOW, HIGH] = [5, 12]; // frets where the forearm opens, and lies across

// `rests`: the first finger's base touches the neck
export function cue({ keys, neck: { bass }, line: { lanes } }, t, rests) {
  const before = (when) =>
      lanes
        .map((lane) => lane[lastIndex(lane, when, (c) => c.down)])
        .filter(Boolean),
    at = lastIndex(keys, t, (k) => k.t);
  if (!before(t + SOON).some((c) => c.up > t - LEFT))
    return ["Picking arm", "Forearm across the body, shoulder loose"];
  const home = keys[Math.max(0, at)].home,
    to = keys
      .slice(at + 1, at + 40)
      .find((k) => k.t < t + SOON && Math.abs(k.home - home) > FAR);
  if (to)
    return [
      "Shift to fret " + Math.round(to.home),
      // The neck of a bass is too long for the forearm alone.
      bass
        ? "The whole arm moves, the thumb goes along"
        : `Elbow stays, the forearm swings ${to.home > home ? "in" : "out"}`,
    ];
  const on = before(t + SET).filter((c) => c.up > t && !c.helps),
    barre = on.find((c) => c.high - c.low > 2),
    does = (fx) =>
      on.some(
        ({ lead: [from, long, , , , how] }) =>
          how?.[fx] &&
          t < from + long &&
          t > from - SET &&
          (fx === "b" || long > LONG),
      ),
    way = rests ? " around the first finger's base" : ", not just the finger";
  if (barre)
    return [
      "Barre at fret " + barre.fret,
      "Pull back with the arm, don't squeeze",
    ];
  if (does("b")) return ["Bend", "Turn the forearm" + way];
  if (does("v")) return ["Vibrato", "Rock the forearm" + way];
  return home < LOW
    ? [
        "Low frets",
        bass
          ? "Arm open like a welcome, shoulder loose"
          : "Elbow in, forearm open like a welcome",
      ]
    : home < HIGH
      ? [
          "Middle of the neck",
          bass ? "Elbow in, shoulder loose" : "Elbow in, wrist nearly straight",
        ]
      : ["High frets", "Elbow in, forearm across your stomach"];
}
