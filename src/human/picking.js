// The picking hand: how it holds the pick, and where it is at every moment.
// Everything is in the guitar's own axes and depends on nothing but the time.
import * as THREE from "three";
import { FRET_H, boardZ } from "./craft.js";
import { lastIndex, smooth } from "./timeline.js";
const V = THREE.Vector3,
  Q = THREE.Quaternion,
  D = Math.PI / 180,
  clamp = THREE.MathUtils.clamp;
const mix = (a, b, t) => a + (b - a) * t;
// Degrees for the first to the little finger: sideways, then its three joints
const curl = (...rows) =>
  rows.map((r) =>
    Object.fromEntries(["phi", "t1", "t2", "t3"].map((k, i) => [k, r[i] * D])),
  );

// The pad of the thumb lies flat on one face of the pick and the side of the
// first finger behind the other. The rest curl up clear of the strings. Fitted
// to the skin of the hand, so a new hand model needs a new fit.
const HOLD = {
  // where the thumb side of the hand and its fingers point
  turn: [
    [0.414, 0.9, 0.137],
    [0.864, -0.436, 0.251],
  ],
  fingers: curl(
    [-3.7, 43.9, 56.5, 54.4],
    [1.3, 35.3, 86.3, 38.1],
    [-1.1, 39.9, 84.7, 37.6],
    [-1.7, 41.4, 71.2, 33.3],
  ),
  thumb: [0.3, 10.9, 13.1, 32.8, -17.2],
  // The pick's tip as seen from the wrist (metres), the way up from the tip
  // and the face under the thumb
  tip: [0.1264, -0.0046, -0.0298],
  up: [0.072, 0.025, 0.997],
  face: [0.196, 0.98, -0.039],
};
// The tapping finger reaches down past the pick.
const TAP = {
  turn: [
    [0.8, 0.52, 0.2],
    [0.42, -0.62, -0.66],
  ],
  fingers: curl(
    [-3.7, 43.9, 56.5, 54.4],
    [0, 22, 40, 22],
    [-2, 44, 52, 26],
    [-5, 46, 52, 26],
  ),
};
// Two fingers that take turns on a bass, with the thumb on the next string
const PLUCK = {
  turn: [
    [0.821, 0.46, -0.338],
    [0.53, -0.834, 0.153],
  ],
  fingers: curl(
    [-12.6, 37.6, 29.1, 18.5],
    [7.8, 42.5, 48.3, 2.9],
    [-0.7, 50.5, 41.7, 25.2],
    [0.4, 56.5, 26.1, 20],
  ),
  thumb: [-6.5, -0.2, -14.3, 5.5, 12],
  // the string as seen from the wrist
  tip: [0.073, -0.099, -0.069],
};
// The pick is this far past the string when a stroke is over, and gets there
// in this time.
const PAST = 0.0042,
  LEAD = 38;
// Where the pick meets the strings, from the saddles
const PLACE = { electric: 0.098, acoustic: 0.135, bass: 0.1 },
  MUTED = 0.106,
  PINCH = 0.05;

export class Picking {
  constructor(hand, neck, wood, arm) {
    Object.assign(this, { hand, neck, wood, arm });
    this.place = PLACE[neck.kind];
    const H = hand,
      pose = ({ turn: [side, ahead], fingers, thumb }) => ({
        q: H.basisQ(new V(...side), new V(...ahead)),
        ang: fingers,
        thumb: thumb && {
          R: H.thumbTurns(
            thumb.map((v) => v * D),
            [new Q(), new Q(), new Q()],
          ),
        },
      });
    this.hold = {
      ...pose(HOLD),
      ...{ tip: new V(...HOLD.tip), up: new V(...HOLD.up) },
      face: new V(...HOLD.face),
    };
    this.tapping = pose(TAP);
    this.tapping.tip = H.point(1, this.tapping.ang[1], 3).sub(H.W0);
    this.plucking = pose(PLUCK);
    this.plucking.tip = new V(...PLUCK.tip).applyQuaternion(
      this.plucking.q.clone().invert(),
    );
    // Everything the pick does, as turned with the hand
    const back = this.hold.q.clone().invert();
    for (const k of ["tip", "up", "face"])
      this.hold[k + 0] = this.hold[k].clone().applyQuaternion(back);
    this.#rest();
    this.#elbow();
    this.load([], []);
  }
  load(frames, events) {
    this.picks = frames.filter((f) => f[1].strokes.length);
    this.taps = events.filter((e) => e[5]?.a === "tapping");
  }
  // Muting with the palm: for each string, how the hand leans back until its
  // heel lies on that string by the bridge and the fingers still clear the rest.
  #rest() {
    const n = this.neck,
      H = this.hand,
      { q, tip0, ang } = this.hold,
      from = (p) => p.clone().sub(H.W0).sub(tip0),
      heel = H.heel.map(from),
      // the curled fingers, each a ball at the tip and one at the last joint
      tips = [1, 2, 3].flatMap((i) => [
        { p: from(H.point(i, ang[i], 5)), r: H.fingers[i].r },
        { p: from(H.point(i, ang[i], 2)), r: 0.0085 },
      ]),
      at = new V(),
      turn = new Q(),
      euler = new THREE.Euler();
    this.lean = [...Array(n.n).keys()].map((s) => {
      const y0 = n.stringY(s, MUTED),
        // how far below the tops of the strings, if over them at all
        below = (p) => {
          at.copy(p).applyQuaternion(turn);
          const x = MUTED + at.x,
            y = y0 + at.y,
            half = n.span(x) / 2;
          if (x < -0.016 || Math.abs(y) > half + 0.004) return -1;
          const k = Math.round(((half - y) / (2 * half)) * (n.n - 1));
          return n.stringZ(clamp(k, 0, n.n - 1), x) - at.z;
        },
        tilt = (a, b) =>
          turn.setFromEuler(euler.set(b * D, -a * D, 0)).multiply(q),
        look = (a, b) => {
          tilt(a, b);
          let on = -1,
            deep = 0;
          for (const p of heel) {
            const d = below(p);
            deep = Math.max(deep, d);
            if (MUTED + at.x > 0.001 && Math.abs(at.y) < 0.012)
              on = Math.max(on, d);
          }
          return [on, deep];
        };
      let best = [Infinity];
      for (let b = -18; b <= 18; b += 2) {
        let lo = 0,
          hi = 16;
        for (let k = 0; k < 9; k++) {
          const a = (lo + hi) / 2;
          look(a, b)[0] < 0.0006 ? (lo = a) : (hi = a);
        }
        const [on, deep] = look(hi, b),
          hit = tips.reduce(
            (sum, { p, r }) => sum + Math.max(0, below(p) + r + 0.001),
            0,
          ),
          cost =
            Math.abs(on - 0.0006) * 2000 +
            Math.max(0, deep - 0.0012) * 2500 +
            hit * 1500 +
            hi * 0.06 +
            Math.abs(b) * 0.04;
        if (cost < best[0]) best = [cost, hi, b, on, deep, hit];
      }
      return tilt(best[1], best[2]).clone();
    });
  }
  // The elbow swings out until the forearm lies on the body, not in it.
  #elbow() {
    const { S, L1, L2, pole } = this.arm,
      n = this.neck,
      x = this.place,
      wrists = [0, n.n - 1].map((s) =>
        new V(x, n.stringY(s, x), n.stringZ(s, x)).sub(this.hold.tip),
      ),
      p = new V();
    this.pole = pole.clone();
    for (let a = 0; a <= 70; a += 2) {
      let gap = 1;
      for (const W of wrists) {
        const dir = W.clone().sub(S),
          d = Math.min(dir.length(), (L1 + L2) * 0.9995);
        dir.normalize();
        const along = (L1 ** 2 + d * d - L2 ** 2) / (2 * d),
          out = pole
            .clone()
            .addScaledVector(dir, -pole.dot(dir))
            .normalize()
            .applyAxisAngle(dir, -a * D),
          E = S.clone()
            .addScaledVector(dir, along)
            .addScaledVector(out, Math.sqrt(Math.max(0, L1 ** 2 - along ** 2)));
        for (let t = 0.04; t < 1; t += 0.04) {
          p.lerpVectors(E, W, t);
          gap = Math.min(
            gap,
            this.wood.bodyGap(p.x, p.y, p.z) - mix(0.05, 0.026, t),
          );
        }
        this.pole.copy(out);
      }
      if (gap > -0.001) break;
    }
  }
  // A value that belongs to each stroke, eased from one stroke to the next
  #ease(t, value, wide = 70) {
    const { picks } = this,
      since = t + LEAD,
      i = Math.max(
        0,
        lastIndex(picks, since - wide, (p) => p[0]),
      );
    if (!picks.length) return value(null);
    let v = value(picks[i][1]);
    for (let k = i + 1; k < picks.length; k++) {
      const u = (since - picks[k][0] + wide) / (2 * wide);
      if (u <= 0) break;
      v = mix(v, value(picks[k][1]), smooth(u));
    }
    return v;
  }
  // How far from the saddles the pick meets the strings
  #along(t) {
    const own = PLACE[this.neck.kind];
    return this.#ease(t, (f) =>
      !f ? own : f.hit[5]?.h === "PH" ? PINCH : f.hit[4] < 0 ? MUTED : own,
    );
  }
  // The tip of the pick during one stroke. It is at its quickest on the strings
  // and swings out past them, further after a quick strum.
  #stroke(f, t, x) {
    const n = this.neck,
      s0 = f.strokes[0][2],
      s1 = f.strokes.at(-1)[2],
      y0 = n.stringY(s0, x),
      y1 = n.stringY(s1, x),
      a = t - f.hit[0],
      { spread } = f,
      speed = Math.abs(y1 - y0) / Math.max(1, spread),
      // A hand that mutes stays on the strings.
      most = f.hit[4] < 0 ? 0.008 : 0.004 + 0.45 * Math.abs(y1 - y0),
      past = s0 === s1 ? PAST : clamp((speed * LEAD) / 2.4, 0.006, most),
      slope = s0 === s1 ? 1.6 : Math.min(3, (speed * LEAD) / past),
      swing = (u) => u * (slope + u * (3 - 2 * slope + u * (slope - 2))),
      trill = f.hit[5]?.r;
    let y,
      out = 0;
    if (trill && a > 0 && a < f.hit[1])
      y =
        y0 -
        f.stroke *
          past *
          0.8 *
          Math.sin((a / Math.max(32, f.hit[1] * trill * 0.01)) * Math.PI);
    else if (a < 0) {
      out = past * swing(Math.min(1, -a / LEAD));
      y = y0 + f.stroke * out;
    } else if (a < spread) y = mix(y0, y1, a / spread);
    else {
      out = past * swing(Math.min(1, (a - spread) / LEAD));
      y = y1 - f.stroke * out;
    }
    const s = mix(s0, s1, clamp(a / Math.max(1, spread), 0, 1));
    return new V(
      x,
      y,
      n.stringZ(Math.round(s), x) - 0.0012 + Math.max(0, out - PAST) * 0.35,
    );
  }
  // The tip of the pick at any time: strokes, and the ways between them
  #tip(t) {
    const x = this.#along(t),
      n = this.neck,
      i = lastIndex(this.picks, t, (p) => p[0]),
      A = this.picks[i]?.[1],
      B = this.picks[i + 1]?.[1],
      rest = new V(x, n.stringY(n.n - 3, 0.1), 0.012),
      end = A
        ? A.hit[0] + Math.max(A.spread, A.hit[5]?.r ? A.hit[1] : 0) + LEAD
        : -1e9,
      start = B ? B.hit[0] - LEAD : 1e9;
    if (A && t <= end && t < start) return this.#stroke(A, t, x);
    if (B && t >= start) return this.#stroke(B, t, x);
    const a = A ? this.#stroke(A, end, x) : rest.clone(),
      b = B ? this.#stroke(B, start, x) : rest.clone(),
      gap = start - Math.max(end, 0);
    let k;
    if (!B) k = smooth((t - end) / 500);
    else if (gap > 900) {
      const m = rest.clone();
      m.y = (a.y + b.y) / 2;
      if (t < start - 350) {
        b.copy(m);
        k = smooth((t - end) / 350);
      } else {
        a.copy(m);
        k = smooth((t - start + 350) / 350);
      }
    } else k = smooth((t - end) / Math.max(1, gap));
    const tip = a.clone().lerp(b, k);
    // Hop over the string on the way back to another stroke the same way.
    tip.z += Math.sin(k * Math.PI) * clamp(Math.abs(b.y - a.y) * 0.6, 0, 0.007);
    return tip;
  }
  // Where the arm holds the hand: level with the strings in use, so that a
  // single stroke comes from the wrist alone. The arm takes part in a strum.
  #calm(t, tip) {
    const n = this.neck,
      { x } = tip,
      from = (f) => (f ? f.strokes[0][2] : n.n - 3),
      to = (f) => (f ? f.strokes.at(-1)[2] : n.n - 3),
      s = this.#ease(t, (f) => (from(f) + to(f)) / 2, 130),
      wide = this.#ease(t, (f) => Math.abs(from(f) - to(f)) / (n.n - 1), 130),
      mute = this.#ease(t, (f) => (f?.hit[4] < 0 ? 1 : 0), 110),
      i = Math.floor(s),
      level = (get) => mix(get(i), get(Math.min(n.n - 1, i + 1)), s - i),
      y = level((k) => n.stringY(k, x)),
      z = level((k) => n.stringZ(k, x)) - 0.0012;
    return {
      at: new V(
        x,
        mix(y, tip.y, 0.5 * smooth(wide * 1.6)),
        mix(z, tip.z, 0.3 * (1 - mute)),
      ),
      mute,
    };
  }
  // The whole hand at time t: wrist, turn, joints, pick and the note it taps
  at(t, pluck = false) {
    const n = this.neck,
      { hold } = this,
      tip = this.#tip(t),
      { at, mute } = this.#calm(t, tip),
      base = pluck ? this.plucking : hold,
      local = pluck ? base.tip : hold.tip0;
    let q = base.q.clone(),
      ang = base.ang.map((o) => ({ ...o })),
      thumb = base.thumb;
    if (mute && !pluck) {
      const half = n.stringY(0, at.x),
        s = clamp(((half - at.y) / (2 * half)) * (n.n - 1), 0, n.n - 1.001),
        i = Math.floor(s);
      q.slerp(
        this.lean[i].clone().slerp(this.lean[i + 1], s - i),
        smooth(mute),
      );
    }
    // Long strokes roll the forearm, then the wrist takes the pick to its place.
    // Upwards it rolls little: the other fingers are over the strings.
    const wrist = at.clone().sub(local.clone().applyQuaternion(q)),
      ahead = this.hand.F0.clone().applyQuaternion(q),
      roll = pluck
        ? 0
        : clamp((tip.y - at.y) * 7, -0.35, 0.05) * (1 - 0.7 * mute);
    q.premultiply(new Q().setFromAxisAngle(ahead, roll));
    if (pluck) {
      // One finger pulls through the string while the other waits over it.
      const i = lastIndex(this.picks, t + 25, (p) => p[0]),
        A = this.picks[i]?.[1],
        f = (A?.pickNo || 0) % 2,
        a = A ? t + 25 - A.hit[0] : 999,
        k = smooth(a / 50) * (1 - smooth((a - 80) / 160));
      tip.copy(at);
      tip.z += 0.0012;
      ang[f].t1 += 0.1 * k;
      ang[f].t2 += 0.32 * k;
      ang[1 - f].t1 -= 0.09;
    } else {
      const from = local.clone().applyQuaternion(q),
        to = tip.clone().sub(wrist);
      q.premultiply(
        new Q().setFromUnitVectors(from.normalize(), to.normalize()),
      );
    }
    let p = tip.clone().sub(local.clone().applyQuaternion(q));
    const tap = this.#tap(t);
    if (tap.w > 0) {
      const T = this.tapping,
        turn = q.clone().slerp(T.q, tap.w);
      p.lerp(tap.at.clone().sub(T.tip.clone().applyQuaternion(turn)), tap.w);
      q = turn;
      ang = ang.map((o, k) =>
        Object.fromEntries(
          Object.keys(o).map((f) => [f, mix(o[f], T.ang[k][f], tap.w)]),
        ),
      );
      if (tap.w > 0.6) thumb = hold.thumb;
    }
    const up = hold.up0.clone().applyQuaternion(q),
      face = hold.face0.clone().applyQuaternion(q);
    face.addScaledVector(up, -face.dot(up)).normalize();
    return {
      ...{ p, q, ang, thumb },
      tap: tap.on,
      pick: pluck
        ? null
        : { at: hold.tip0.clone().applyQuaternion(q).add(p), up, face },
    };
  }
  // Two-handed tapping: how far the hand has gone over to it, and to where
  #tap(t) {
    const j = lastIndex(this.taps, t, (e) => e[0]),
      a = this.taps[j],
      b = this.taps[j + 1],
      wa = a ? 1 - smooth((t - a[0] - a[1] - 120) / 240) : 0,
      wb = b ? smooth(1 - (b[0] - t - 60) / 260) : 0,
      w = Math.max(wa, wb);
    if (!w) return { w, on: null };
    const n = this.neck,
      e = wb > wa || !a ? b : b && b[0] - t < 90 ? b : a,
      down = a && t < a[0] + a[1] ? 1 : 0,
      near = b ? smooth(1 - (b[0] - t) / 70) : 0,
      x = n.pressX(e[3]),
      y = n.stringY(e[2], x);
    return {
      ...{ w, on: down ? a : null },
      at: new V(
        ...[x, y],
        boardZ(y) + FRET_H + 0.0006 + 0.011 * (1 - Math.max(down, near)),
      ),
    };
  }
}
