// What the fretting hand does at any instant: which string every finger is on,
// how far the hand is on its way from one hold to the next, and every joint.
// It depends on the time alone, so pausing, looping and scrubbing all agree.
import * as THREE from "three";
import { FRET_H, boardZ } from "./guitar.js";
import { GripSolver, bendTo } from "./grip.js";
import { lastIndex, slideTo, smooth } from "./timeline.js";
const V = THREE.Vector3,
  Q = THREE.Quaternion,
  { clamp } = THREE.MathUtils,
  { abs, min, max } = Math,
  mix = (a, b, t) => a + (b - a) * t;
const PRESS = 0.0008, // how far a fingertip gives way to a string (m)
  SOFT = 0.0012, // and the palm to the edge of the neck (m)
  SHIFT = 2.2, // frets from which the hand leaves its place instead of stretching
  MASS = 48, // ms before and after over which its path is averaged
  LEAVE = 90, // ms for a finger to get off a string
  AWAY = 45, // and until it can make way for another one
  FINGER = 0.015, // how wide a finger is (m)
  REACH = 0.02, // how far a single finger gets from its place in the hand (m)
  SOON = 600, // ms ahead for which a finger gets ready
  KEEN = 3, // and how much closer it then waits
  AROUND = 1500, // ms before and after in which the hand keeps to one place
  GOES = 45, // ms before a finger leaves in which the hand may move on
  GRID = 16, // ms between looks at what the planted fingers need from the hand,
  EASE = 64, // over how many ms before and after it gives way,
  TURNS = 3, // and how often that is gone over
  WIDTH = 0.28, // the widest vibrato in the sound (semitones to either side)
  ROCK = 0.0044; // and the furthest a finger rocks for it (m)

// A finger part of the way from one posture to another
const blend = (a, b, k) => ({
  phi: mix(a.phi, b.phi, k),
  t1: mix(a.t1, b.t1, k),
  t2: mix(a.t2, b.t2, k),
  t3: mix(a.t3, b.t3, k),
});
// 1 for a point a finger can reach, 0 for one that is still too far off (m)
const within = (miss) => 1 - smooth((miss - 0.004) / 0.018);

export class Fretting {
  // hand: its anatomy (hand.js), arm: where the shoulder is and how long the
  // bones are, motion(note, 0..1): how far the note is bent and has slid
  constructor(hand, neck, wood, arm, motion) {
    Object.assign(this, { hand, neck, wood, arm, motion });
    this.solver = new GripSolver(hand, neck, wood, arm);
    // a second one works ahead, a little at a time
    this.ahead = new GripSolver(hand, neck, wood, arm);
    this.ahead.cache = this.solver.cache;
    this.palm = [...hand.skin, ...hand.back, ...hand.edge];
    // and the skin beside the neck that moves with it
    this.near = [
      ...hand.skin,
      ...hand.seat.filter((s) => s.w < 0.5).map((s) => s.p),
      ...hand.web.filter((s) => s.w[0] > 0.6).map((s) => s.p),
    ];
  }
  // `line`: what each finger does (timeline.js), `home(t)`: the hand's position
  load(line, home) {
    const starts = line.starts.length ? line.starts : [0],
      { keys } = line;
    line.keys ??= starts.map((t, i) => ({ t, end: starts[i + 1] ?? t + 1500 }));
    line.needs ??= new Map();
    Object.assign(this, { line, home, keys: line.keys, needs: line.needs });
    this.job = null;
    if (keys) return; // it has been here before
    // A finger that is about to leave its string does not hold the hand back:
    // for how many ms before
    for (const lane of line.lanes)
      lane.forEach((c, i) => {
        const next = lane[i + 1],
          stays = next && next.down - c.up < 5 && (next.stay || c.goes);
        c.ease = stays ? 0 : min(GOES, (c.up - c.start) * 0.35);
      });
    this.#settle();
  }
  // Which fingers are down from each key on, and the fret where the hand sits.
  // It stays in its place while the notes of a line are within reach.
  #settle() {
    let place = null,
      was = null;
    for (const k of this.keys) {
      const t = k.t + 0.5;
      k.act = this.line.lanes.map((l) => {
        const c = l[lastIndex(l, t, (x) => x.down)];
        return c && c.up > t ? c : null;
      });
      const any = k.act.filter(Boolean),
        ideal = max(
          1,
          any.length
            ? any.reduce((a, c) => a + c.fret - c.finger, 0) / any.length
            : this.home(t),
        ),
        // Two fingers or more fix the hand, one leaves it some freedom.
        room =
          any.length > 1 || was === null || k.t - was > 2500
            ? 0
            : REACH / (this.neck.fretX(ideal) - this.neck.fretX(ideal + 1));
      place = clamp(place ?? ideal, ideal - room, ideal + room);
      k.home = max(1, Math.round(place * 4) / 4);
      was = k.t;
      // A finger with nothing to do waits over its next note, or stays over the
      // one it has just played, if the hand need not move for that.
      k.wait = this.line.lanes.map((l, f) => {
        if (k.act[f] || !any.length || any.some((c) => c.grip)) return null;
        const j = lastIndex(l, t, (c) => c.down),
          fits = (c) =>
            c &&
            !c.barre &&
            !c.helps &&
            !c.grip &&
            abs(c.fret - f - k.home) < SHIFT &&
            // and not where another finger is, or behind it
            !any.some(
              (o) =>
                (o.fret - c.fret) * (o.finger - f) < 0 ||
                (o.fret === c.fret && o.low <= c.high && o.high >= c.low),
            )
              ? c
              : null,
          was = l[j],
          next = l[j + 1];
        return (
          (next && next.down - t < SOON && fits(next)) ||
          (was && t - was.up < 120 && fits(was)) ||
          null
        );
      });
    }
  }
  // Work out the holds from time t on, for about `ms`. True once all are done.
  prepare(ms = 5, t = 0) {
    const end = performance.now() + ms,
      { keys } = this;
    while (performance.now() < end) {
      if (!this.job) {
        const i = max(
            0,
            lastIndex(keys, t, (k) => k.t),
          ),
          open = (k) => !k.pose,
          next = keys.slice(i).find(open) || keys.find(open);
        if (!next) return true;
        this.job = this.#work(next, this.ahead);
      }
      if (this.job.next().done) this.job = null;
    }
    return false;
  }
  /* ---- fingertips ---- */
  // Where contact c is on its string at time t, and how far that is pushed aside
  string(c, t) {
    const n = this.neck,
      own = c.helps || c,
      // In a grip, the last note this finger was picked on
      e = (own.grip && own.notes.findLast((o) => o[0] <= t)) || own.lead;
    let fret = c.fret,
      push = 0,
      semis = 0;
    if (e) {
      const u = clamp((t - e[0]) / e[1], 0, 1),
        [b, , s] = this.motion(e, t < e[0] ? 0 : u);
      semis = b;
      const d = e[5]?.d,
        go =
          e[5]?.s < 0
            ? // into a short note from nearer by: it gets there in a third of it
              s * min(1, e[1] / 330, own.run / 3)
            : d == null
              ? max(s, 1 - (own.least ?? 1))
              : d
                ? (s * slideTo(e)) / d
                : s,
        dir = n.bendDir(e[2]),
        at = max(1, own.fret);
      fret = c.helps ? c.fret + go : e[3] + go;
      if (e[5]?.b || e[5]?.live) push = dir * n.bendPush(e[2], at, max(0, b));
      // The sound wavers to both sides of the note. A finger can only rock the
      // string to one side and back, and it is still again before it leaves.
      else if (e[5]?.v)
        push =
          dir *
          min(ROCK, n.bendPush(e[2], at, 2 * WIDTH)) *
          smooth((t - e[0]) / 110) *
          smooth((min(own.up, e[0] + e[1]) - t) / 120) *
          clamp((1 + b / WIDTH) / 2, 0, 1);
    }
    if (c.helps)
      push *= (n.scale - n.pressX(c.fret)) / (n.scale - n.pressX(own.fret));
    return { fret: max(0.6, fret), push, semis };
  }
  // The middle of its round tip then
  touch(c, t, v = new V()) {
    const n = this.neck,
      st = this.string(c, t);
    if (c.notes[0]?.[5]?.h === "NH") {
      // only resting on the string, over the wire
      const x = n.fretX(c.fret);
      return v.set(
        x,
        n.stringY(c.low, x) + st.push,
        n.stringZ(c.low, x) +
          n.gauge[c.low][1] / 2000 +
          this.hand.fingers[c.finger].r -
          0.0004,
      );
    }
    let x = n.pressX(st.fret) + this.#back(c, t);
    // A finger that stays for the next hold moves over there: out of the way
    // before the others land, or closer once they have left.
    const at = (o, t) => o.dx + this.#back(o, t),
      { then, was } = c;
    if (then) {
      const far = at(then, then.down) - at(c, c.up);
      if (far > 0)
        x += far * smooth(1 - (c.up - t) / min(180, (c.up - c.start) * 0.7));
    }
    if (was) {
      const far = at(was, was.up) - at(c, c.down);
      if (far > 0) x += far * (1 - smooth((t - c.down) / 180));
    }
    this.#spot(c, x, st.push, v);
    // One that slides on to lie across several strings lies down on the way.
    const { goes } = c;
    if (goes && goes.low !== c.low) {
      const u = smooth(1 - (c.up - t) / min(140, (c.up - c.start) * 0.8));
      if (u) {
        const { y, z } = this.touch(goes, goes.down);
        v.y = mix(v.y, y, u);
        v.z = mix(v.z, z, u);
      }
    }
    return v;
  }
  // Where a finger will press that is yet to land, as far as that is known
  lands(c) {
    const k = this.keys[lastIndex(this.keys, c.down + 0.5, (k) => k.t)],
      back = k?.pose && k.act[c.finger] === c ? k.pose.back[c.finger] : 0;
    return this.neck.pressX(c.fret) + c.dx + back / 100;
  }
  // How much further from its wire the hold wants the tip of contact c. From
  // one hold to the next it moves over.
  #back(c, t) {
    if (c.helps) return 0;
    const { keys } = this,
      i = lastIndex(keys, clamp(t, c.down + 0.5, c.up - 0.5), (k) => k.t),
      own = (k) => (k?.act[c.finger] === c ? this.#key(k).back[c.finger] : 0),
      a = own(keys[i]) / 100,
      b = keys[i + 1];
    if (b?.act[c.finger] !== c) return a;
    const left = (b.t - t) / min(200, (b.t - keys[i].t) * 0.8);
    return mix(a, own(b) / 100, smooth(1 - left));
  }
  #spot(c, x, push, v = new V()) {
    const n = this.neck;
    x += c.dx || 0;
    const y = n.stringY(c.low, x) + push - (c.barre ? 0.0005 : 0);
    return v.set(
      x,
      y,
      boardZ(y) +
        FRET_H +
        (n.gauge[c.low][1] / 1000) * 0.75 +
        this.hand.fingers[c.finger].r -
        PRESS,
    );
  }
  /* ---- holds ---- */
  // The pose for what is held from key k on
  #key(k) {
    if (!k.pose) for (const _ of this.#work(k, this.solver));
    return k.pose;
  }
  // What the hand has to do from key k on: every finger's place, and the lowest
  // and highest point of a bend
  #plan(k) {
    if (k.plan) return k.plan;
    const t = k.t + 0.5,
      n = this.neck,
      { act, home } = k,
      any = act.filter(Boolean),
      y = any.length
        ? any.reduce((a, c) => a + n.stringY(c.low, n.pressX(c.fret)), 0) /
          any.length
        : 0,
      open = any.find((c) => c.grip)?.grip.all.filter((e) => e[3] === 0) || [],
      ring = new Set(open.map((e) => e[2])),
      // An idle finger has its place beside those that press, in their order.
      beside = (i, x) => {
        for (const c of any) {
          const at = n.pressX(c.fret) + c.dx + (c.finger - i) * FINGER;
          x = c.finger > i ? max(x, at) : min(x, at);
        }
        return x;
      },
      id = [home],
      T = act.map((c, i) => {
        if (c) {
          id.push(
            [i, c.low, c.barre ? c.high : "", c.fret, Math.round(c.dx * 2000)] +
              (c.helps ? "h" : ""),
          );
          return {
            p: this.#spot(c, n.pressX(c.fret), 0),
            on: true,
            soft: !!c.helps,
            ...{ barre: c.barre, low: c.low, high: c.high, ring },
            // It may press anywhere from right behind the wire to where the next
            // one begins to be in the way.
            room:
              c.helps || c.barre || c.notes[0]?.[5]?.h === "NH"
                ? null
                : [
                    n.fretX(c.fret) * 0.3 + n.pressX(c.fret) * 0.7,
                    c.spot.x + c.spot.most,
                  ].map((x) => (x - n.pressX(c.fret) - c.dx) * 100),
          };
        }
        const o = k.wait[i];
        if (o) {
          id.push([i, o.low, o.fret, Math.round(o.dx * 2000)] + "~");
          const p = this.#spot(o, n.pressX(o.fret), 0);
          p.x = beside(i, p.x);
          return { p, on: false, keen: KEEN };
        }
        id.push("-");
        const x = beside(i, n.pressX(max(1, home + i)));
        return { p: new V(x, clamp(y - 0.004, -0.02, 0.012), 0), on: false };
      }),
      plan = { T, y, name: [...id, ...ring].join("|"), low: t },
      // The hand turns with a bend, so where it starts and its top are two poses.
      bend = any.find((c) => !c.helps && c.lead[5]?.b);
    if (bend) {
      const end = min(bend.up, k.end),
        seen = [0, 1, 2, 3, 4, 5, 6, 7, 8]
          .map((i) => {
            const when = mix(t, end, i / 8);
            return { when, push: this.string(bend, when).push };
          })
          .sort((a, b) => abs(a.push) - abs(b.push)),
        low = seen[0],
        high = seen.at(-1);
      if (abs(high.push) > 0.0015) {
        Object.assign(k, { bend, low: low.push, top: high.push });
        const two = abs(high.push - low.push) > 0.002;
        plan.low = two ? low.when : high.when;
        if (two) plan.high = high.when;
      }
    }
    return (k.plan = plan);
  }
  // The same fingers with the strings as they are at some instant: a name for
  // it, and the targets
  #targets(k, when) {
    const { T, name } = this.#plan(k),
      push = k.act.map((c) =>
        c ? Math.round(this.string(c, when).push * 1000) / 1000 : 0,
      );
    if (!push.some((v) => abs(v) > 0.0015)) return [name, T];
    return [
      name + "|" + push,
      T.map((g, i) => {
        const c = k.act[i];
        return c
          ? { ...g, p: this.#spot(c, this.neck.pressX(c.fret), push[i]) }
          : { ...g };
      }),
    ];
  }
  // The best pose for key k alone
  *#alone(k, solver) {
    if (!k.alone) {
      const [name, T] = this.#targets(k, this.#plan(k).low);
      k.alone = yield* solver.steps(name, k.home, T);
    }
    return k.alone;
  }
  *#work(k, solver) {
    const { keys } = this,
      i = keys.indexOf(k),
      { low, high, y } = this.#plan(k),
      own = yield* this.#alone(k, solver),
      home = solver.base(k.home, y),
      p = new V(),
      q = new Q(0, 0, 0, 0);
    // A hand moves as little as it can: it stays close to where it is just
    // before and after, as seen from its position on the neck.
    let all = 0;
    for (const go of [-1, 1])
      for (let j = go < 0 ? i : i + 1; keys[j]; j += go) {
        const o = keys[j],
          w =
            (1 - abs(o.t - k.t) / AROUND) / (1 + ((o.home - k.home) / 3) ** 2);
        if (abs(o.t - k.t) >= AROUND) break;
        if (!o.act.some(Boolean)) continue;
        const pose = yield* this.#alone(o, solver),
          b = solver.base(o.home, o.plan.y),
          r = pose.q.clone().multiply(b.q.invert());
        p.addScaledVector(pose.p.clone().sub(b.p), w);
        const s = r.dot(q) < 0 ? -w : w;
        q.set(q.x + s * r.x, q.y + s * r.y, q.z + s * r.z, q.w + s * r.w);
        all += w;
      }
    const [name, T] = this.#targets(k, low),
      ref = all && {
        p: p.divideScalar(all).add(home.p),
        q: q.normalize().multiply(home.q),
      };
    const pose = ref ? yield* solver.settle(name, k.home, T, own, ref) : own;
    if (high !== undefined) {
      const [name, T] = this.#targets(k, high),
        // The tips keep their places on the strings.
        on = T.map((g) => ({ ...g, room: null })),
        at = pose.back.map((v) => Math.round(v * 40));
      // The strings are bent by the fingers and a turn of the wrist: the hand
      // stays where it is.
      k.bent = yield* solver.settle(name + "=" + at, k.home, on, pose, pose);
    }
    k.pose = pose;
  }
  // The hand of key k at one instant: part of the way up a bend, or along a
  // slide. `down`: its fingers on their strings, `free`: the same in the air
  #held(k, t) {
    const a = this.#key(k),
      b = k.bent,
      out = {
        p: a.p.clone(),
        q: a.q.clone(),
        thumb: a.thumb,
        free: this.#ready(a, k.act),
        down: a.ang,
      };
    if (b) {
      const u = clamp(
          (this.string(k.bend, t).push - k.low) / (k.top - k.low),
          -0.1,
          1.1,
        ),
        free = this.#ready(b, k.act);
      out.p.lerp(b.p, u);
      out.q.slerp(b.q, u);
      out.thumb = a.thumb.map((o, i) => mix(o, b.thumb[i], u));
      out.free = out.free.map((o, f) => blend(o, free[f], u));
      out.down = a.ang.map((o, f) => blend(o, b.ang[f], u));
    }
    for (const c of k.act)
      if (c && !c.helps) {
        // still on the way here, or sliding on from here
        const by = t < c.down && c.from ? c.from : c,
          { fret } = this.string(by, min(t, by.up));
        if (abs(fret - c.fret) > 0.02) {
          out.p.x += this.neck.pressX(fret) - this.neck.pressX(c.fret);
          break;
        }
      }
    return out;
  }
  // The same pose with every finger off the strings: those that play in it wait
  // just above their notes.
  #ready(pose, act) {
    return (pose.ready ??= pose.ang.map((o, f) => {
      if (!act[f]) return o;
      const at = pose.tips[f].clone();
      at.y -= 0.002;
      at.z += 0.008;
      return this.#bring(f, at, pose, o.t3 * 0.9, o.phi);
    }));
  }
  /* ---- travel ---- */
  // On the way between two holds
  #between(t) {
    const { keys } = this,
      i = clamp(
        lastIndex(keys, t, (k) => k.t),
        0,
        keys.length - 1,
      ),
      a = keys[i],
      b = keys[i + 1],
      A = this.#held(a, t),
      out = { ...A, p: A.p.clone(), q: A.q.clone(), hold: A, key: a };
    // ms to the nearest moment the hand sets off for, or lands in, a new place
    out.calm = Infinity;
    if (keys[i - 1] && abs(keys[i - 1].home - a.home) > SHIFT)
      out.calm = t - a.t;
    if (!b) return out;
    const B = this.#held(b, t),
      far = abs(a.home - b.home),
      // another finger, or another string, can be a long way as well
      way = max(far, A.p.distanceTo(B.p) / 0.024);
    let win = min((b.t - a.t) * 0.72, clamp(90 + way * 42, 90, 340));
    // It sets off as the last finger lets go. With one finger down, or none, it
    // can lean over earlier.
    const early = far > SHIFT ? 8 : a.act.filter(Boolean).length > 1 ? 30 : 1e3;
    win = min(win, max(40, b.t - this.#leaves(a, b) + early));
    if (far > SHIFT) out.calm = min(out.calm, abs(b.t - win - t), abs(b.t - t));
    const w = smooth(1 - (b.t - t) / win);
    if (w) {
      out.p.lerp(B.p, w);
      out.q.slerp(B.q, w);
      out.free = A.free.map((o, f) => blend(o, B.free[f], w));
      out.down = A.down.map((o, f) => blend(o, B.down[f], w));
      out.thumb = A.thumb.map((o, f) => mix(o, B.thumb[f], w));
    }
    return out;
  }
  #leaves(a, b) {
    return (a.leaves ??= max(
      a.t,
      ...this.line.lanes.map((l) => {
        const j = lastIndex(l, b.t - 1, (c) => c.down),
          c = l[j];
        return c && c.up <= b.t && l[j + 1]?.from !== c ? c.up : 0;
      }),
    ));
  }
  // A hand has mass: its path is averaged over a few hundredths of a second,
  // but it leaves and lands on time.
  #path(t) {
    const o = this.#between(t),
      by = min(MASS, o.calm);
    if (by < 1) return o;
    let sum = 3;
    for (const [d, w] of [
      [-by, 1],
      [-by / 2, 2],
      [by / 2, 2],
      [by, 1],
    ]) {
      const s = this.#between(t + d),
        k = w / (sum += w);
      o.p.lerp(s.p, k);
      o.q.slerp(s.q, k);
      o.free = o.free.map((a, f) => blend(a, s.free[f], k));
      o.down = o.down.map((a, f) => blend(a, s.down[f], k));
      o.thumb = o.thumb.map((a, f) => mix(a, s.thumb[f], k));
    }
    return o;
  }
  /* ---- joints ---- */
  // Angles that bring the tip of finger f to a point while the hand is in a pose
  #bring(f, at, { p, q }, t3, hint) {
    const { hand } = this,
      g = hand.fingers[f],
      d = at
        .clone()
        .sub(p)
        .applyQuaternion(q.clone().invert())
        .add(hand.W0)
        .sub(g.p1);
    return bendTo(g, d.x, d.y, d.z, t3, {}, hint);
  }
  // The finger of contact c on its string at time t, for a hand on its path.
  // One that only helps goes as far as it can.
  #press(c, t, way) {
    const f = c.finger,
      at = this.touch(c, t),
      own = way.down[f],
      bring = (t3) => this.#bring(f, at, way, t3, own.phi);
    let o = bring(own.t3);
    // Too far or too near: its last joint straightens or curls as well.
    if (!c.barre && o.far > 1e-4)
      o = bring(mix(o.t3, min(o.t3, -0.05), smooth(o.far / 0.002)));
    else if (!c.barre && o.far < -1e-4) {
      let lo = o.t3,
        hi = 1.15;
      o = bring(hi);
      for (let n = 0; n < 6 && o.far > -1e-4; n++) {
        const m = bring((lo + hi) / 2);
        if (m.far > -1e-4) ((hi = m.t3), (o = m));
        else lo = m.t3;
      }
    }
    if (!c.helps) return o;
    return { ...blend(way.free[f], o, within(o.err)), err: 0 };
  }
  // Which contact every finger is on at time t
  #down(t) {
    return this.line.lanes.map((lane) => {
      const c = lane[lastIndex(lane, t, (c) => c.down)];
      return c && t < c.up ? c : null;
    });
  }
  // Where the hand is at time t: on its path, and as far from it as the planted
  // fingers need.
  #hand(t, on = this.#down(t), turns = this.passes ?? TURNS) {
    const way = this.#path(t);
    if (turns) this.#give(way, t, turns);
    this.#shake(way, on, t);
    return way;
  }
  // Fingers change at once and a hand cannot. So what they need from it is worked
  // out every few ms and eased in between, then once more from there: with every
  // turn the hand sees a little further what is coming.
  #give(way, t, turns) {
    const p = new V(),
      q = new Q(0, 0, 0, 0),
      ease = this.ease ?? EASE;
    let all = 0;
    for (let i = Math.ceil((t - ease) / GRID); i * GRID < t + ease; i++) {
      const w = (1 - ((t - i * GRID) / ease) ** 2) ** 2,
        o = this.#need(i, turns);
      p.addScaledVector(o.p, w);
      q.set(q.x + w * o.q.x, q.y + w * o.q.y, q.z + w * o.q.z, q.w + w * o.q.w);
      all += w;
    }
    way.p.addScaledVector(p, 1 / all);
    way.q.premultiply(q.normalize());
  }
  #need(i, turns) {
    const id = i * 8 + turns;
    let o = this.needs.get(id);
    if (!o) {
      const t = i * GRID,
        on = this.#down(t),
        path = this.#path(t),
        way = this.#hand(t, on, turns - 1);
      this.#shake(path, on, t);
      this.#clear(way);
      this.#keep(way, on, t);
      o = { p: way.p.sub(path.p), q: way.q.multiply(path.q.invert()) };
      if (o.q.w < 0) o.q.set(-o.q.x, -o.q.y, -o.q.z, -o.q.w);
      if (this.needs.size > 6000) this.needs.clear();
      this.needs.set(id, o);
    }
    return o;
  }
  // Its posture as it lands (or leaves), `off` ms away from that: as it will be
  // in the hand's place then, and right at the string exactly on it
  #near(c, when, off, way) {
    const press = (way) => this.#off(c, when, this.#press(c, when, way), way),
      land = when === c.down ? "lands" : "lifts",
      then = (c[land] ??= press(this.#hand(when)));
    return off > 24 ? then : blend(press(way), then, smooth(off / 24));
  }
  // The hand may already be on its way to the next hold. Before the last finger
  // lies down flat over the edge of the neck to stay where it is, it lets go.
  #off(c, t, o, way) {
    if (!c.ease || c.helps || c.barre || o.t2 > 0) return o;
    const late = 1 - smooth((c.up - t) / c.ease);
    return {
      ...o,
      ...blend(o, way.free[c.finger], late * smooth(-o.t2 / 0.17)),
    };
  }
  // Where the tip of finger f is for its angles
  #tip(f, ang, { p, q }) {
    return this.hand
      .point(f, ang, 5)
      .sub(this.hand.W0)
      .applyQuaternion(q)
      .add(p);
  }
  // Planted fingers stay exactly on their notes, and the hand goes where it has
  // to for that. A finger about to leave has less and less of a say, and least
  // of all in the last correction (`quick`), which is not eased.
  #keep(way, on, t, quick = 1) {
    const say = on.map((c) =>
        c ? (c.ease ? smooth((c.up - t) / c.ease) ** quick : 1) : 0,
      ),
      most = max(...say),
      o = { ...way, p: way.p.clone(), q: way.q.clone() },
      own = say.map((w) => (most ? w / most : 0));
    let r = this.#reach(o, on, t, own);
    if (r.err > 0.0005) r = this.#cling(o, on, t, own, r.err);
    if (most === 1) {
      way.p.copy(o.p);
      way.q.copy(o.q);
      return r;
    }
    way.p.lerp(o.p, most);
    way.q.slerp(o.q, most);
    return {
      ang: on.map((c) => (c ? this.#press(c, t, way) : undefined)),
      err: r.err * most,
    };
  }
  // The whole hand follows a finger that comes up short; the best try wins.
  // `say`: how much every finger matters, 0..1
  #reach(way, on, t, say) {
    const from = way.p.clone(),
      far = [];
    let best = null;
    for (let pass = 0; pass < 6; pass++) {
      const ang = [],
        miss = new V();
      let err = 0,
        all = 0,
        most = 0;
      on.forEach((c, f) => {
        if (!c) return;
        const o = (ang[f] = this.#press(c, t, way)),
          w = say[f];
        far[f] ??= o.err;
        err = max(err, w * (o.err - (1 - w) * far[f]));
        if (o.err < 0.0004 || !w) return;
        miss.addScaledVector(this.touch(c, t).sub(this.#tip(f, o, way)), w);
        all += w;
        most = max(most, w);
      });
      if (!best || err < best.err) best = { ang, err, p: way.p.clone() };
      if (!all) break;
      const back = from.clone().sub(way.p),
        step = pass < 2 ? 1.05 : 0.6;
      way.p
        .addScaledVector(miss, (step * most) / all)
        .addScaledVector(back, step * (1 - most));
    }
    way.p.copy(best.p);
    return best;
  }
  // On its way the palm slides along the neck and goes round the horn of the
  // body, not through them.
  #clear({ p, q }) {
    const { hand, wood } = this,
      e = 0.0005,
      turned = (list) =>
        list.map((s) => s.clone().sub(hand.W0).applyQuaternion(q)),
      near = turned(this.near);
    for (let pass = 0; pass < 3; pass++) {
      const deep = max(
        ...near.map((s) => wood.neckIn(s.x + p.x, s.y + p.y, s.z + p.z)),
      );
      if (deep <= SOFT) break;
      p.y -= deep - SOFT;
    }
    if (p.x > 0.36) return;
    // Out along the surface of the body, the deepest spots first
    const palm = turned(this.palm);
    for (let pass = 0; pass < 6; pass++) {
      const out = new V();
      let all = 0;
      for (const s of palm) {
        const x = s.x + p.x,
          y = s.y + p.y,
          z = s.z + p.z,
          deep = -wood.bodyGap(x, y, z);
        if (deep <= 0) continue;
        const w = (deep * deep * deep) / (2 * e);
        out.x += w * (wood.bodyGap(x + e, y, z) - wood.bodyGap(x - e, y, z));
        out.y += w * (wood.bodyGap(x, y + e, z) - wood.bodyGap(x, y - e, z));
        out.z += w * (wood.bodyGap(x, y, z + e) - wood.bodyGap(x, y, z - e));
        all += deep * deep;
      }
      if (!all) break;
      p.addScaledVector(out, 1 / all);
    }
  }
  // Everything at time t, in the guitar's space
  at(t) {
    const on = this.#down(t),
      way = this.#hand(t, on);
    this.#clear(way);
    const { ang: held, err } = this.#keep(way, on, t, 3),
      free = [0, 0, 0, 0];
    on.forEach((c, f) => {
      if (c) return (held[f] = this.#off(c, t, held[f], way));
      const lane = this.line.lanes[f],
        j = lastIndex(lane, t, (c) => c.down),
        was = lane[j],
        next = lane[j + 1];
      free[f] = smooth(
        min(was ? t - was.up : AWAY, next ? next.down - t : AWAY) / AWAY,
      );
      let o = way.free[f];
      if (was && t - was.up < LEAVE)
        o = blend(
          o,
          this.#near(was, was.up, t - was.up, way),
          1 - smooth((t - was.up) / LEAVE),
        );
      if (next) {
        const left = next.down - t,
          lead = min(130, was ? next.down - was.up : 130);
        if (left < lead)
          o = blend(
            o,
            this.#near(next, next.down, left, way),
            smooth(1 - left / max(8, lead)),
          );
      }
      held[f] = o;
    });
    // While the hand moves on and its strings hold some fingers back, those
    // between them stay with them.
    const lag = held.map((o, f) => (o.phi - way.down[f].phi) * (1 - free[f]));
    free.forEach((v, f) => {
      if (!v) return;
      let sum = 0,
        all = 0.2;
      lag.forEach((d, j) => {
        const w = 1 / (f - j) ** 2;
        if (j !== f) ((sum += w * d), (all += w * (1 - free[j])));
      });
      held[f] = { ...held[f], phi: held[f].phi + (v * sum) / all };
    });
    const { p, q } = way,
      // Those in the air keep out of the way of the others.
      ang = this.solver.part(way, held, free),
      tips = on.map((c, f) =>
        c ? this.touch(c, t) : this.#tip(f, ang[f], way),
      );
    return { p, q, ang, err, on, tips, thumb: this.#thumb(way) };
  }
  // Vibrato comes from the wrist: the hand rocks with the string.
  #shake(way, on, t) {
    let push = 0,
      n = 0;
    for (const c of on) {
      // (the poses take care of bends)
      const s = c && !(c.helps || c).lead[5]?.b ? this.string(c, t).push : 0;
      if (s) {
        push += s;
        n++;
      }
    }
    if (!n) return;
    push /= n;
    const { hand } = this,
      r = new Q().setFromAxisAngle(new V(1, 0, 0), push * 7);
    for (const o of [way, way.hold]) {
      const m = hand.mcp[2].clone().sub(hand.W0).applyQuaternion(o.q);
      o.p.y += push * 0.62;
      o.p.z += abs(push) * 0.12;
      o.q.premultiply(r);
      o.p.add(m).sub(m.applyQuaternion(r));
    }
  }
  // Still short: stay as near the hold as the planted fingers need.
  #cling(way, on, t, say, short) {
    const from = { p: way.p.clone(), q: way.q.clone() },
      at = (k) => {
        const o = {
          ...way,
          p: from.p.clone().lerp(way.hold.p, k),
          q: from.q.clone().slerp(way.hold.q, k),
        };
        return { o, ...this.#reach(o, on, t, say) };
      },
      end = at(1);
    let best = end.err < short ? end : at(0),
      lo = 0,
      hi = 1;
    if (end.err < 0.0005)
      for (let n = 0; n < 7; n++) {
        const m = (lo + hi) / 2,
          c = at(m);
        if (c.err < 0.0005) {
          hi = m;
          best = c;
        } else lo = m;
      }
    way.p.copy(best.o.p);
    way.q.copy(best.o.q);
    return best;
  }
  // The thumb goes along with the hand. Its ball stays on the wood, and none of
  // it goes through.
  #thumb({ p, q, thumb }) {
    const { hand, wood } = this,
      place = (v) => v.sub(hand.W0).applyQuaternion(q).add(p),
      tip = place(hand.thumbAt(thumb, hand.thumb.S)),
      from = tip.clone(),
      e = 0.0004,
      // which way is out of the wood at a point
      out = ({ x, y, z }) =>
        new V(
          wood.gap(x + e, y, z) - wood.gap(x - e, y, z),
          wood.gap(x, y + e, z) - wood.gap(x, y - e, z),
          wood.gap(x, y, z + e) - wood.gap(x, y, z - e),
        ).normalize(),
      reach = () =>
        hand.thumbIK(
          tip.clone().sub(p).applyQuaternion(back).add(hand.W0),
          { q: [...thumb], rest: thumb },
          hand.thumb.S,
        ),
      back = q.clone().invert();
    for (let k = 0; k < 4; k++) {
      const gap = wood.gap(...tip) - hand.thumb.r + 0.0006;
      if (abs(gap) < 5e-5) break;
      tip.addScaledVector(out(tip), -min(gap, 0.004));
    }
    // Beside the body only a small correction: round a corner it has no say.
    tip.lerp(
      from,
      smooth((tip.distanceTo(from) - 0.012) / 0.012) *
        smooth((0.38 - from.x) / 0.03),
    );
    let o = reach();
    for (let k = 0; k < 4; k++) {
      let deep = 0.0004,
        at = null;
      for (const [v, fat] of hand.thumbSkin(o.q)) {
        const d = fat - wood.gap(...place(v));
        if (d > deep) ((deep = d), (at = v));
      }
      if (!at) break;
      tip.addScaledVector(out(at), 1.2 * deep);
      o = reach();
    }
    return o;
  }
}
