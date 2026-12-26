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
    [0.677, 0.732, 0.077],
    [0.705, -0.675, 0.218],
  ],
  fingers: curl(
    [-7.8, 26.9, 71.7, 54.4],
    [1.1, 26.6, 96.5, 38.4],
    [-0.2, 31.2, 92.7, 38.6],
    [-2.6, 39.3, 79.2, 32.8],
  ),
  thumb: [-2.6, 21.1, 14.4, 21, -17.2],
  // The pick's tip as seen from the wrist (metres), the way up from the tip
  // and the face under the thumb
  tip: [0.1224, -0.0481, -0.03],
  up: [0.075, 0.017, 0.997],
  face: [0.556, 0.829, -0.056],
};
// While the palm rests on the strings, the last fingers curl up a little more.
const TUCK = curl([0, 0, 0, 0], [0, 0, 0, 0], [0, 3, 5, 5], [0, 6, 10, 10]);
// The tapping finger reaches down past the pick.
const TAP = {
  turn: [
    [0.488, 0.809, -0.329],
    [0.834, -0.543, -0.098],
  ],
  fingers: curl(
    [-7.8, 26.9, 71.7, 54.4],
    [0.1, 27.7, 32.6, 18.8],
    [-2, 40, 55, 28.8],
    [-4, 42, 55, 28.8],
  ),
};
// Two fingers that take turns on a bass, with the thumb on the next string
const PLUCK = {
  turn: [
    [0.939, 0.272, -0.21],
    [0.334, -0.865, 0.374],
  ],
  fingers: curl(
    [-10.5, 38.7, 23.4, 18.3],
    [4, 35.1, 49.7, 9.4],
    [-1, 44.8, 48.1, 27.8],
    [-0.7, 54.7, 34.7, 23.2],
  ),
  thumb: [0.2, 9.5, -2.5, 10.4, 7.1],
  // the string as seen from the wrist
  tip: [0.0665, -0.121, -0.0368],
};
// The pick is this far past the string when a stroke is over, gets there in this
// time, and goes this deep between the strings.
const PAST = 0.0042,
  LEAD = 38,
  DOWN = 0.0012;
// Where the pick meets the strings, from the saddles
const PLACE = { electric: 0.098, acoustic: 0.135, bass: 0.1 },
  MUTED = 0.106,
  PINCH = 0.05;
// How thick the forearm is, from the elbow (0) to the wrist (1), in metres
const forearm = (t) => clamp(0.0615 - 0.0445 * t, 0.0205, 0.047);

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
    // A resting forearm lies on the edge of the body and does not move from one
    // string to the next: how far the elbow is out for that, with and without
    // the pick.
    const x = this.place;
    this.out = [this.hold, this.plucking].map(({ q, tip0, tip }) =>
      Math.max(
        ...[0, neck.n - 1].map((s) =>
          this.#lie(
            new V(x, neck.stringY(s, x), neck.stringZ(s, x)).sub(
              (tip0 || tip).clone().applyQuaternion(q),
            ),
          ),
        ),
      ),
    );
    this.#rest();
    this.load([], []);
  }
  load(frames, events) {
    this.picks = frames.filter((f) => f[1].strokes.length);
    this.taps = events.filter((e) => e[5]?.a === "tapping");
    // How long the way to the string and the way out are for each stroke. There
    // is less time for them where the next one follows at once.
    const { picks } = this,
      half = (i) =>
        picks[i - 1] && picks[i]
          ? clamp(
              (picks[i][1].hit[0] - this.#over(picks[i - 1][1])) * 0.4,
              1,
              LEAD,
            )
          : LEAD;
    this.lead = picks.map((_, i) => [half(i), half(i + 1)]);
  }
  // When a stroke has left its last string
  #over({ hit, spread }) {
    return hit[0] + Math.max(spread, hit[5]?.r ? hit[1] : 0);
  }
  // Muting with the palm: for each string, how the hand leans back until its
  // heel lies on that string by the bridge. The fingers still clear the rest, and
  // the wrist stays high enough for a forearm that lies on the body.
  #rest() {
    const n = this.neck,
      H = this.hand,
      { q, tip0, ang, thumb } = this.hold,
      from = (p) => p.clone().sub(H.W0).sub(tip0),
      J = H.thumb.j[0],
      heel = H.heel.map(({ p, w }) =>
        from(
          p
            .clone()
            .lerp(p.clone().sub(J).applyQuaternion(thumb.R[0]).add(J), w),
        ),
      ),
      // the curled fingers, each a ball at the tip and one at the last joint
      tips = [1, 2, 3].flatMap((i) => {
        const g = { ...ang[i] };
        for (const k in g) g[k] += TUCK[i][k];
        return [
          { p: from(H.point(i, g, 5)), r: H.fingers[i].r },
          { p: from(H.point(i, g, 2)), r: 0.0085 },
        ];
      }),
      at = new V(),
      turn = new Q(),
      euler = new THREE.Euler(),
      over = (v, limit) => Math.max(0, v - limit);
    this.lean = [...Array(n.n).keys()].map((s) => {
      const y0 = n.stringY(s, MUTED),
        z0 = n.stringZ(s, MUTED) - DOWN,
        tilt = (a, b, c) =>
          turn.setFromEuler(euler.set(b * D, -a * D, c * D)).multiply(q),
        // how far a point is below the tops of the strings, or beside them in
        // the body
        below = (p) => {
          at.copy(p).applyQuaternion(turn);
          const x = MUTED + at.x,
            y = y0 + at.y,
            half = n.span(x) / 2;
          if (x < -0.016 || Math.abs(y) > half + 0.004)
            return [0, -this.wood.bodyGap(x, y, z0 + at.z)];
          const k = Math.round(((half - y) / (2 * half)) * (n.n - 1));
          return [n.stringZ(clamp(k, 0, n.n - 1), x) - z0 - at.z, 0];
        },
        look = (...o) => {
          tilt(...o);
          let on = -1,
            deep = 0,
            wood = 0;
          for (const p of heel) {
            const [d, w] = below(p);
            deep = Math.max(deep, d);
            wood = Math.max(wood, w);
            if (MUTED + at.x > 0.001 && Math.abs(at.y) < 0.008)
              on = Math.max(on, d);
          }
          return [on, deep, wood];
        };
      let best = [Infinity];
      for (const c of [0, 4, 8])
        for (let b = -9; b <= 15; b += 3) {
          let lo = 0,
            hi = 14;
          for (let k = 0; k < 8; k++) {
            const a = (lo + hi) / 2;
            look(a, b, c)[0] < 0.0006 ? (lo = a) : (hi = a);
          }
          const [on, deep, wood] = look(hi, b, c),
            hit = tips.reduce(
              (sum, { p, r }) => sum + over(Math.max(...below(p)) + r, -0.001),
              0,
            ),
            wrist = new V(MUTED, y0, z0).sub(
              at.copy(tip0).applyQuaternion(turn),
            ),
            cost =
              Math.abs(on - 0.0006) * 2000 +
              over(deep, 0.002) * 1500 +
              over(wood, 0) * 3000 +
              over(0, this.#room(wrist, this.out[0] + 0.25)) * 1500 +
              hit * 1500 +
              hi * 0.06 +
              Math.abs(b) * 0.1 +
              c * 0.1;
          if (cost < best[0]) best = [cost, hi, b, c];
        }
      return tilt(...best.slice(1)).clone();
    });
  }
  // How much room there is between the forearm and the body for a wrist at `p`
  // and an elbow that swings out this far
  #room(p, swing) {
    const { arm, wood } = this;
    arm.least = swing;
    const E = arm.elbow(p.x, p.y, p.z);
    let least = 1;
    for (let t = 0.04; t < 1; t += 0.06)
      least = Math.min(
        least,
        wood.bodyGap(mix(E.x, p.x, t), mix(E.y, p.y, t), mix(E.z, p.z, t)) -
          forearm(t),
      );
    return least;
  }
  // Points of the forearm's skin, all the way round, for a wrist at `p`
  skin(p) {
    const { E } = this.arm,
      f = p.clone().sub(E).normalize(),
      a = new V(0, 0, 1).cross(f).normalize(),
      b = f.clone().cross(a);
    return [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].flatMap((t) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
        E.clone()
          .lerp(p, t)
          .addScaledVector(a, forearm(t) * Math.cos((i * Math.PI) / 4))
          .addScaledVector(b, forearm(t) * Math.sin((i * Math.PI) / 4)),
      ),
    );
  }
  // How far the elbow swings out for a wrist at `p`, so that the forearm lies on
  // the edge of the body and not in it
  #lie(p, lo = 0, hi = 2) {
    for (let n = 0; n < 14; n++) {
      const m = (lo + hi) / 2;
      this.#room(p, m) < 0 ? (lo = m) : (hi = m);
    }
    return hi;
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
  #stroke(i, t, x) {
    const n = this.neck,
      f = this.picks[i][1],
      [before, after] = this.lead[i],
      s0 = f.strokes[0][2],
      s1 = f.strokes.at(-1)[2],
      y0 = n.stringY(s0, x),
      y1 = n.stringY(s1, x),
      a = t - f.hit[0],
      { spread } = f,
      speed = Math.abs(y1 - y0) / Math.max(1, spread),
      // A hand that mutes stays on the strings.
      most = f.hit[4] < 0 ? 0.008 : 0.004 + 0.45 * Math.abs(y1 - y0),
      past = s0 === s1 ? PAST : clamp((speed * after) / 2.4, 0.006, most),
      slope = s0 === s1 ? 1.6 : Math.min(3, (speed * after) / past),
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
      out = past * swing(Math.min(1, -a / before));
      y = y0 + f.stroke * out;
    } else if (a < spread) y = mix(y0, y1, a / spread);
    else {
      out = past * swing(Math.min(1, (a - spread) / after));
      y = y1 - f.stroke * out;
    }
    const s = mix(s0, s1, clamp(a / Math.max(1, spread), 0, 1));
    return new V(
      x,
      y,
      n.stringZ(Math.round(s), x) - DOWN + Math.max(0, out - PAST) * 0.35,
    );
  }
  // The tip of the pick at any time: strokes, and the ways between them
  #tip(t) {
    const x = this.#along(t),
      n = this.neck,
      { picks, lead } = this,
      i = lastIndex(picks, t, (p) => p[0]),
      A = picks[i],
      B = picks[i + 1],
      rest = new V(x, n.stringY(n.n - 3, 0.1), 0.012),
      end = A ? this.#over(A[1]) + lead[i][1] : -1e9,
      start = B ? B[1].hit[0] - lead[i + 1][0] : 1e9;
    if (A && t <= end && t < start) return this.#stroke(i, t, x);
    if (B && t >= start) return this.#stroke(i + 1, t, x);
    const a = A ? this.#stroke(i, end, x) : rest.clone(),
      b = B ? this.#stroke(i + 1, start, x) : rest.clone(),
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
      z = level((k) => n.stringZ(k, x)) - DOWN;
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
      ang.forEach((g, i) => {
        for (const k in g) g[k] += TUCK[i][k] * smooth(mute);
      });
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
      tip.z += DOWN;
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
    const out = this.out[+!!pluck];
    this.arm.least = this.#lie(p, out, out + 0.4);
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
