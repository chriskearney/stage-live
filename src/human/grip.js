// How a hand holds a set of notes. Wrist, every joint and the thumb are found
// together: the fingertips stay on their strings, and what is left is spent on
// comfort, on arching over the other strings, and on keeping flesh out of the
// neck, the body and the other fingers.
import * as THREE from "three";
import { boardZ } from "./craft.js";
import { THICK } from "./hand.js";
const V = THREE.Vector3,
  Q = THREE.Quaternion,
  RAD = 180 / Math.PI,
  { hypot, sin, cos, atan2, sqrt, abs, min, max, acos } = Math;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  over = (v, m) => (v > m ? v - m : 0),
  under = (v, m) => (v < m ? m - v : 0),
  wrap = (a) =>
    a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;

/* ---- one finger, closed form ---- */
export const SPREAD = 28 / RAD, // how far a finger moves sideways
  CURL = [-10 / RAD, 108 / RAD]; // and its middle joint
// The joint angles that bring the round tip to a point (dx, dy, dz from the
// knuckle), for a given bend of the last joint. A tip straight below its knuckle
// can be reached from any side, so there `hint` decides which way the finger
// points: without it, a moving finger would flip over.
export function bendTo(g, dx, dy, dz, t3, out, hint) {
  const { f, n, a, S, P2, P3, mid } = g,
    tu = dx * f.x + dy * f.y + dz * f.z,
    tv = dx * n.x + dy * n.y + dz * n.z,
    ta = dx * a.x + dy * a.y + dz * a.z,
    s = S[2],
    away = hypot(tu, ta);
  let u = sqrt(max(away * away - s * s, 1e-8)),
    phi = wrap(atan2(ta, tu) - atan2(s, u));
  if (abs(phi) > Math.PI / 2) {
    u = -u;
    phi = wrap(atan2(ta, tu) - atan2(s, u));
  }
  const wide = abs(phi - mid) - SPREAD;
  phi = clamp(phi, mid - SPREAD, mid + SPREAD);
  if (hint !== undefined) {
    const k = min(1, away / 0.016);
    phi = hint + (phi - hint) * k * k * (3 - 2 * k);
    u = tu * cos(phi) + ta * sin(phi);
  }
  // Two links: knuckle to middle joint, and from there to the tip
  const c3 = cos(t3),
    s3 = sin(t3),
    ex = P3[0] - P2[0] + (S[0] - P3[0]) * c3 - (S[1] - P3[1]) * s3,
    ey = P3[1] - P2[1] + (S[0] - P3[0]) * s3 + (S[1] - P3[1]) * c3,
    E = hypot(ex, ey),
    L = P2[0],
    want = hypot(u, tv),
    c = (want * want - L * L - E * E) / (2 * L * E),
    t2 = clamp(acos(clamp(c, -1, 1)) - atan2(ey, ex), CURL[0], CURL[1]),
    c2 = cos(t2),
    s2 = sin(t2),
    cx = L + ex * c2 - ey * s2,
    cy = ex * s2 + ey * c2,
    free = wrap(atan2(tv, u) - atan2(cy, cx)),
    t1 = clamp(free, -0.7, 1.7);
  out.phi = phi;
  out.t1 = t1;
  out.t2 = t2;
  out.t3 = t3;
  out.u = u;
  out.far = want - hypot(cx, cy); // too far away, or (below 0) too near
  out.err =
    abs(hypot(cx, cy) - want) +
    (hint !== undefined
      ? abs(ta * cos(phi) - tu * sin(phi) - s)
      : wide > 0
        ? wide * want
        : 0) +
    abs(free - t1) * want;
  return out;
}

// Which way one bone's flesh lies, and how thick it is that way
const BONE = 15; // numbers kept per bone: a, b, along, palm, side
class Chain {
  constructor() {
    this.at = new Float64Array(3 * BONE);
    this.joint = new Float64Array(15); // knuckle, middle, last, ball, end
    this.ang = { phi: 0, t1: 0, t2: 0, t3: 0, err: 0 };
  }
}

// The way of a relaxed hand along the neck, from the body to the nut. For each
// place (mm from the saddles): where the middle knuckles are, along the neck from
// there, across it and out of it (mm), and how the hand is turned (degrees).
// It follows the forearm, and near the body it goes round the horn.
const PATH = [
    [177, 35, -67, 56, -4, -9, 45],
    [199, 44, -62, 42, 3, -3, 48],
    [213, 40, -62, 26, 12, 0, 42],
    [228, 29, -62, 18, 21, 12, 28],
    [243, 22, -62, 11, 28, 18, 19],
    [265, 15, -60, 11, 30, 20, 12],
    [298, 14, -59, 10, 32, 22, 11],
    [334, 14, -59, 12, 32, 24, 8],
    [375, 8, -57, 11, 34, 26, -1],
    [446, 7, -55, 15, 31, 33, -5],
    [530, 7, -53, 23, 26, 39, -12],
    [562, 10, -53, 24, 24, 40, -13],
  ],
  FLESH = 1300, // per metre of palm inside the wood
  STEADY = 0.03, // per mm the hand is off its usual height
  AROUND = 0.2, // the same for its way round the horn, once it is further off
  TOUCH = 0.22, // and per mm that the first finger's base is off the neck
  FIRM = 0.8, // with this much more for the last few of them
  NEAR = 3,
  SLOTS = 44, // residuals of one finger
  PAIR = 9, // and of two beside each other
  SIDE = 5, // what it costs a free finger to make way to the side
  RISE = 0.05, // and how far it lifts for each mm there is no room for
  LEVER = 0.055, // from its knuckle to where it meets the board (m)
  // where that is looked for: bone, and how far along it
  INSIDE = [
    [1, 0.4],
    [1, 0.95],
    [2, 0.1],
    [2, 0.5],
    [2, 1],
  ],
  VARS = 27,
  THUMB = 60,
  // Wrist and forearm: metres from the wrist joint, and how thick they are there
  ARM = [
    [0, 0.024],
    [0.03, 0.026],
    [0.065, 0.029],
    [0.11, 0.032],
    [0.16, 0.036],
  ],
  PAIRS = [
    [0, 1],
    [1, 2],
    [2, 3],
    [0, 2],
    [1, 3],
  ];

export class GripSolver {
  constructor(hand, neck, wood, arm) {
    this.h = hand;
    this.neck = neck;
    this.wood = wood;
    this.arm = arm;
    this.cache = new Map();
    const rel = (v) => {
      const d = v.clone().sub(hand.W0);
      return [d.x, d.y, d.z];
    };
    this.c = [0, 1, 2, 3].map(() => new Chain());
    this.palmAt = 4 * SLOTS + PAIRS.length * PAIR + THUMB;
    this.skin = [...hand.skin, ...hand.back, ...hand.edge].map(rel);
    this.size = this.palmAt + this.skin.length + 14 + ARM.length;
    this.r = new Float64Array(this.size);
    this.R = new Float64Array(9);
    this.p = new Float64Array(3);
    this.thumbAt = new Float64Array(12);
    this.g = hand.fingers.map((g) => ({
      ...g,
      at: rel(g.p1),
      F: [g.f.x, g.f.y, g.f.z],
      N: [g.n.x, g.n.y, g.n.z],
      A: [g.a.x, g.a.y, g.a.z],
      tilt: [
        0,
        atan2(g.P3[1] - g.P2[1], g.P3[0] - g.P2[0]),
        atan2(g.T[1] - g.P3[1], g.T[0] - g.P3[0]),
      ],
    }));
    this.web = hand.web.map(({ p, w }) => {
      const at = rel(p),
        from = (j) => rel(hand.thumb.j[j]).map((v, i) => at[i] - v);
      return { at, a: from(0), b: from(1), w };
    });
    this.seat = hand.seat.map(({ p, at, w }) => ({ palm: rel(p), at, w }));
    this.axes = [hand.radial0, hand.F0, hand.N0].map((v) => [v.x, v.y, v.z]);
    this.pivot = rel(hand.mcp[1].clone().lerp(hand.mcp[2], 0.5));
    if (arm) {
      const f = arm.f0,
        d = this.axes.map((a) => a[0] * f.x + a[1] * f.y + a[2] * f.z);
      this.wrist0 = [atan2(d[2], d[1]), Math.asin(d[0])];
    }
    const t = hand.thumb;
    this.t = {
      j: t.j.map(rel),
      S: [t.S.x - t.j[2].x, t.S.y - t.j[2].y, t.S.z - t.j[2].z],
      pad: [t.pad.x, t.pad.y, t.pad.z],
    };
  }
  // A relaxed hand with its first finger at fret `pos`, `y` across the strings.
  base(pos, y = 0, hook = 0) {
    const n = this.neck,
      x = (n.fretX(pos + 0.4) + n.fretX(pos + 2.6)) / 2,
      i = clamp(
        PATH.findIndex((r) => r[0] >= x * 1000),
        1,
        PATH.length - 1,
      ),
      [a, b] = [PATH[i - 1], PATH[i]],
      k = clamp((x * 1000 - a[0]) / (b[0] - a[0]), 0, 1),
      [, dx, dy, dz, ...turn] = a.map((v, j) => v + (b[j] - v) * k),
      by = new V(...turn),
      angle = by.length(),
      q = this.h
        .basisQ(
          new V(0.96, 0.1 + 0.22 * hook, 0.2),
          new V(-0.06 - 0.24 * hook, 0.62, 0.72),
        )
        .premultiply(
          new Q().setFromAxisAngle(by.divideScalar(angle || 1), angle / RAD),
        );
    return {
      p: new V(
        x + 0.02 * hook + dx / 1000,
        0.7 * y + dy / 1000,
        0.006 * hook + dz / 1000,
      ).sub(new V(...this.pivot).applyQuaternion(q)),
      q,
      // how much the body is in the way
      up: clamp((0.3 - x) / 0.12, 0, 1),
    };
  }
  /* ---- geometry for one set of variables ---- */
  // x: 0-2 shift (cm), 3-5 turn (rad), 6+3f a finger, 18-22 the thumb,
  // 23-26 how far each tip has moved back from its wire (cm)
  #place(x) {
    const { R, p, pivot } = this,
      s = this.start,
      a = hypot(x[3], x[4], x[5]),
      q = this.q || (this.q = new Q()),
      k = a > 1e-9 ? sin(a / 2) / a : 0.5;
    q.set(x[3] * k, x[4] * k, x[5] * k, cos(a / 2)).multiply(s.q);
    const { x: X, y: Y, z: Z, w: W } = q;
    R[0] = 1 - 2 * (Y * Y + Z * Z);
    R[1] = 2 * (X * Y - Z * W);
    R[2] = 2 * (X * Z + Y * W);
    R[3] = 2 * (X * Y + Z * W);
    R[4] = 1 - 2 * (X * X + Z * Z);
    R[5] = 2 * (Y * Z - X * W);
    R[6] = 2 * (X * Z - Y * W);
    R[7] = 2 * (Y * Z + X * W);
    R[8] = 1 - 2 * (X * X + Y * Y);
    // turned about the knuckles, so that the fingertips stay near their notes
    for (let i = 0; i < 3; i++)
      p[i] =
        s.knuckle[i] +
        x[i] * 0.01 -
        (R[3 * i] * pivot[0] +
          R[3 * i + 1] * pivot[1] +
          R[3 * i + 2] * pivot[2]);
  }
  #out(v, o, k) {
    const { R, p } = this;
    for (let i = 0; i < 3; i++)
      o[k + i] =
        R[3 * i] * v[0] + R[3 * i + 1] * v[1] + R[3 * i + 2] * v[2] + p[i];
  }
  #turn(v) {
    const { R } = this;
    return [
      R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
      R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
      R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
    ];
  }
  // Joints and flesh of finger i for the angles in its chain
  #chain(i) {
    const g = this.g[i],
      c = this.c[i],
      { phi, t1, t2, t3 } = c.ang,
      F = this.#turn(g.F),
      N = this.#turn(g.N),
      A = this.#turn(g.A),
      cp = cos(phi),
      sp = sin(phi),
      J = c.joint,
      B = c.at;
    this.#out(g.at, J, 0);
    const put = (o, k, u, w, a) => {
      const U = u * cp - a * sp,
        L = u * sp + a * cp;
      for (let m = 0; m < 3; m++)
        o[k + m] = J[m] + F[m] * U + A[m] * L + N[m] * w;
    };
    const t12 = t1 + t2,
      t123 = t12 + t3,
      ux = g.P2[0] * cos(t1),
      uy = g.P2[0] * sin(t1),
      dx = g.P3[0] - g.P2[0],
      dy = g.P3[1] - g.P2[1],
      vx = ux + dx * cos(t12) - dy * sin(t12),
      vy = uy + dx * sin(t12) + dy * cos(t12),
      far = (E, k) => {
        const ex = E[0] - g.P3[0],
          ey = E[1] - g.P3[1];
        put(
          J,
          k,
          vx + ex * cos(t123) - ey * sin(t123),
          vy + ex * sin(t123) + ey * cos(t123),
          E[2],
        );
      };
    put(J, 3, ux, uy, g.P2[2]);
    put(J, 6, vx, vy, g.P3[2]);
    far(g.S, 9);
    far(g.T, 12);
    const turn = [t1, t12, t123];
    for (let j = 0; j < 3; j++) {
      const l = g.limbs[j],
        a = turn[j] + g.tilt[j],
        ca = cos(a),
        sa = sin(a),
        k = j * BONE;
      for (let m = 0; m < 3; m++) {
        const Fm = F[m] * cp + A[m] * sp,
          along = Fm * ca + N[m] * sa,
          palm = N[m] * ca - Fm * sa,
          side = A[m] * cp - F[m] * sp;
        B[k + 6 + m] = along;
        B[k + 9 + m] = palm;
        B[k + 12 + m] = side;
        B[k + m] = J[3 * j + m] + palm * l.a.lift + side * l.a.shift;
        B[k + 3 + m] =
          j < 2
            ? J[3 * j + 3 + m] + palm * l.b.lift + side * l.b.shift
            : J[9 + m];
      }
    }
  }
  #finger(i, x) {
    const { r, neck, wood } = this,
      T = this.T[i],
      c = this.c[i],
      g = this.g[i],
      J = c.joint,
      B = c.at,
      a = c.ang;
    let k = i * SLOTS;
    const end = k + SLOTS,
      on = T.p.x + x[23 + i] * 0.01;
    if (T.on) {
      const at = this.c[i].from || (this.c[i].from = new Float64Array(3));
      this.#out(g.at, at, 0);
      const { R } = this,
        dx = on - at[0],
        dy = T.p.y - at[1],
        dz = T.p.z - at[2];
      bendTo(
        g,
        R[0] * dx + R[3] * dy + R[6] * dz,
        R[1] * dx + R[4] * dy + R[7] * dz,
        R[2] * dx + R[5] * dy + R[8] * dz,
        x[6 + 3 * i],
        a,
      );
    } else {
      a.phi = x[6 + 3 * i];
      a.t1 = x[7 + 3 * i];
      a.t2 = x[8 + 3 * i];
      a.t3 = 0.62 * a.t2;
      a.err = 0;
    }
    this.#chain(i);
    const t1 = a.t1 * RAD,
      t2 = a.t2 * RAD,
      t3 = a.t3 * RAD,
      phi = a.phi * RAD,
      dirX = B[2 * BONE + 6],
      dirY = B[2 * BONE + 7],
      dirZ = B[2 * BONE + 8];
    // joints
    const aside = phi - g.mid * RAD;
    r[k++] = 0.04 * aside;
    r[k++] = 0.12 * over(abs(aside), 15);
    r[k++] = 0.012 * (t1 - 24);
    // (a relaxed knuckle does not bend backwards)
    r[k++] = 0.07 * over(t1, 72) + 0.2 * under(t1, -5);
    r[k++] = (T.barre ? 0.03 : 0.018) * (t2 - (T.barre ? 12 : 48));
    r[k++] = 0.09 * (over(t2, 92) + under(t2, 6));
    if (T.on) {
      r[k++] = this.strict * (T.soft ? 0.3 : 1) * a.err * 1000;
      // Straight below its knuckle a finger has no side to come from.
      r[k++] = 0.2 * under(a.u * 1000, 16);
      const lean = Math.asin(clamp(-dirZ, -1, 1)) * RAD;
      if (T.barre) {
        r[k++] = 0.025 * (t3 - 6);
        r[k++] = 0.1 * (under(t3, -12) + over(t3, 45));
        // flat, straight across, and touching every string it covers
        r[k++] = 0.05 * (lean - 5);
        r[k++] = 2.4 * (dirX + 0.05);
        for (let s = T.low + 1; s <= T.high; s++)
          r[k++] = 0.5 * this.#clear(B, s, on, T.top) * 1000;
      } else {
        r[k++] = 0.03 * (t3 - 0.6 * t2);
        r[k++] = 0.1 * (under(t3, -6) + over(t3, 66));
        r[k++] = 0.03 * (lean - T.lean);
        r[k++] = 0.16 * (over(lean, 74) + under(lean, 34));
        // pointing across the neck, a little towards the bridge
        r[k++] = 2 * (dirX + 0.62 * sin(T.slant));
        r[k++] = 5 * under(dirY, 0.12);
        for (let s = 0; s < neck.n; s++) {
          if (s === T.low) continue;
          const gap =
            this.#clear(B, s, on, neck.stringZ(s, on)) * 1000 -
            (500 * neck.gauge[s][1]) / 1000;
          r[k++] = (T.ring?.has(s) ? 0.9 : 0.4) * under(gap, 0.5);
        }
        // It stays where it is, if there is room.
        r[k++] = 2 * x[23 + i];
      }
    } else {
      // Ready above its own fret, or closer above a note it has to play soon,
      // and clear of the strings
      const X = J[9],
        Y = J[10],
        high = (J[11] - g.r - boardZ(Y)) * 1000,
        keen = T.keen || 1;
      r[k++] = 0.045 * keen * (X - T.p.x) * 1000;
      r[k++] = 0.03 * keen * (Y - T.p.y) * 1000;
      r[k++] = 0.05 * (high - 11);
      r[k++] = 0.6 * under(high, 5.5);
      r[k++] = 3 * under(dirY, 0.05);
      r[k++] = 0.05 * under(Math.asin(clamp(-dirZ, -1, 1)) * RAD, 20);
    }
    // out of the wood
    for (let j = 0; j < 3; j++) {
      const l = g.limbs[j],
        o = j * BONE;
      for (const u of j === 2 ? [0.1, 0.5] : [0.4, 0.95]) {
        const px = B[o] + (B[o + 3] - B[o]) * u,
          py = B[o + 1] + (B[o + 4] - B[o + 1]) * u,
          pz = B[o + 2] + (B[o + 5] - B[o + 2]) * u,
          fat = l.a.thick + (l.b.thick - l.a.thick) * u;
        r[k++] =
          0.8 *
          under((wood.gap(px, py, pz) - fat) * 1000, T.barre ? -0.5 : 0.4);
      }
    }
    while (k < end) r[k++] = 0;
  }
  // How deep the last two bones of finger i are in the wood (m)
  #deep(i) {
    const { limbs } = this.g[i],
      B = this.c[i].at;
    let most = 0;
    for (const [j, u] of INSIDE) {
      const { a, b } = limbs[j],
        o = j * BONE,
        at = (m) => B[o + m] + (B[o + m + 3] - B[o + m]) * u;
      most = max(
        most,
        a.thick + (b.thick - a.thick) * u - this.wood.gap(at(0), at(1), at(2)),
      );
    }
    return most;
  }
  // Room between a string and a finger, seen along the string
  #clear(B, s, x, z) {
    const y = this.neck.stringY(s, x);
    let best = 1;
    for (let j = 0; j < 3; j++) {
      const o = j * BONE,
        ay = B[o + 1],
        az = B[o + 2],
        by = B[o + 4] - ay,
        bz = B[o + 5] - az,
        u = clamp(
          ((y - ay) * by + (z - az) * bz) / (by * by + bz * bz + 1e-12),
          0,
          1,
        ),
        l = this.g[this.i].limbs[j],
        fat =
          j === 2 && u > 0.6
            ? this.g[this.i].r
            : l.a.thick + (l.b.thick - l.a.thick) * u;
      best = min(best, hypot(ay + by * u - y, az + bz * u - z) - fat);
    }
    return best;
  }
  // Two neighbouring fingers side by side
  #pair(m) {
    const { r } = this,
      [i, j] = PAIRS[m];
    let k = 4 * SLOTS + m * PAIR;
    const end = k + PAIR;
    const both =
      m < 3
        ? [
            [2, 2],
            [2, 1],
            [1, 2],
            [1, 1],
            [0, 1],
            [1, 0],
            [0, 2],
            [2, 0],
            [0, 0],
          ]
        : [
            [2, 2],
            [1, 1],
            [2, 1],
            [1, 2],
          ];
    for (const [p, q] of both)
      r[k++] =
        this.push *
        over(
          this.#inside(i, p, j, q) * 1000,
          // the tips are wider than they look from their bones, and between
          // the knuckles there is skin
          this.slack - (p + q > 3 ? 0.6 : p + q ? 0 : -1),
        );
    while (k < end) r[k++] = 0;
  }
  // The shortest way from one limb to another (m), and where on both it is
  #nearest(A, a, B, b) {
    const ux = A[a + 3] - A[a],
      uy = A[a + 4] - A[a + 1],
      uz = A[a + 5] - A[a + 2],
      vx = B[b + 3] - B[b],
      vy = B[b + 4] - B[b + 1],
      vz = B[b + 5] - B[b + 2],
      wx = A[a] - B[b],
      wy = A[a + 1] - B[b + 1],
      wz = A[a + 2] - B[b + 2],
      uu = ux * ux + uy * uy + uz * uz,
      vv = vx * vx + vy * vy + vz * vz,
      uv = ux * vx + uy * vy + uz * vz,
      uw = ux * wx + uy * wy + uz * wz,
      vw = vx * wx + vy * wy + vz * wz,
      den = uu * vv - uv * uv;
    let s = den > 1e-14 ? clamp((uv * vw - vv * uw) / den, 0, 1) : 0.5,
      t = clamp((uv * s + vw) / vv, 0, 1);
    s = clamp((uv * t - uw) / uu, 0, 1);
    const o = this.way || (this.way = {});
    o.s = s;
    o.t = t;
    o.dx = -(wx + ux * s - vx * t);
    o.dy = -(wy + uy * s - vy * t);
    o.dz = -(wz + uz * s - vz * t);
    o.d = hypot(o.dx, o.dy, o.dz) || 1e-9;
    return o;
  }
  // How thick two limbs are together where they are nearest, that way
  #fat(i, A, p, j, B, q, { s, t, dx, dy, dz, d }) {
    const one = (g, M, o, l, u) => {
      const L = g.limbs[l],
        thick = L.a.thick + (L.b.thick - L.a.thick) * u,
        wide = L.a.wide + (L.b.wide - L.a.wide) * u;
      return hypot(
        thick * (dx * M[o + 9] + dy * M[o + 10] + dz * M[o + 11]),
        wide * (dx * M[o + 12] + dy * M[o + 13] + dz * M[o + 14]),
      );
    };
    return (
      (one(this.g[i], A, p * BONE, p, s) + one(this.g[j], B, q * BONE, q, t)) /
      d
    );
  }
  // Limb a of finger i beside limb b of finger j, which belongs on its far side:
  // how far that is to the side, how far it should be, and (0 to 1) whether they
  // are on one level at all. Fingers may pass over each other.
  #gap(i, a, j, b) {
    const e = this.across,
      A = this.c[i].at,
      B = this.c[j].at,
      o = this.#nearest(A, a * BONE, B, b * BONE),
      R = this.#fat(i, A, a, j, B, b, o),
      side = o.dx * e[0] + o.dy * e[1] + o.dz * e[2],
      h = sqrt(max(0, o.d * o.d - side * side)),
      u = clamp((R - h) / (0.35 * R), 0, 1);
    o.side = side;
    o.need = h < R ? sqrt(R * R - h * h) : 0;
    o.near = u * u * (3 - 2 * u);
    return o;
  }
  // How deep they are in each other (m)
  #inside(i, a, j, b) {
    const { side, need, near } = this.#gap(i, a, j, b);
    return max(0, need - side) * near;
  }
  #thumb(x) {
    const { r, t, h, wood, thumbAt: P } = this,
      T = this.T.thumb;
    let k = 4 * SLOTS + PAIRS.length * PAIR;
    const end = k + THUMB,
      q = [x[18], x[19], x[20], x[21], x[22]],
      R = h.thumbTurns(
        q,
        this.turns || (this.turns = [new Q(), new Q(), new Q()]),
      ),
      v = this.v || (this.v = new V()),
      tmp =
        this.tmp ||
        (this.tmp = [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ]);
    let [ax, ay, az] = t.j[0];
    tmp[0][0] = ax;
    tmp[0][1] = ay;
    tmp[0][2] = az;
    for (let i = 0; i < 3; i++) {
      const to = i < 2 ? t.j[i + 1] : null;
      if (to) v.set(to[0] - t.j[i][0], to[1] - t.j[i][1], to[2] - t.j[i][2]);
      else v.set(t.S[0], t.S[1], t.S[2]);
      v.applyQuaternion(R[i]);
      ax += v.x;
      ay += v.y;
      az += v.z;
      const o = tmp[i + 1];
      o[0] = ax;
      o[1] = ay;
      o[2] = az;
    }
    for (let i = 0; i < 4; i++) this.#out(tmp[i], P, 3 * i);
    v.set(t.pad[0], t.pad[1], t.pad[2]).applyQuaternion(R[2]);
    const pad = this.#turn([v.x, v.y, v.z]),
      gap = wood.gap(P[9], P[10], P[11]) - h.thumb.r;
    r[k++] = 0.9 * (gap * 1000 + 0.6);
    r[k++] = 0.05 * (P[9] - T.x) * 1000;
    r[k++] = (0.09 + 0.12 * T.firm) * (P[10] - T.y) * 1000;
    r[k++] = (0.07 + 0.14 * T.firm) * (P[11] - T.z) * 1000;
    // beside the board or under it, never on top of the strings
    r[k++] = 0.5 * over(P[11] * 1000, -7);
    r[k++] = 0.35 * over(P[8] * 1000, 0);
    // the pad faces the wood
    r[k++] = 1.1 * (pad[0] - T.n[0]);
    r[k++] = 1.1 * (pad[1] - T.n[1]);
    r[k++] = 1.1 * (pad[2] - T.n[2]);
    for (const [i, u, fat] of THICK) {
      const a = 3 * i,
        b = a + 3;
      r[k++] =
        0.6 *
        under(
          (wood.gap(
            P[a] + (P[b] - P[a]) * u,
            P[a + 1] + (P[b + 1] - P[a + 1]) * u,
            P[a + 2] + (P[b + 2] - P[a + 2]) * u,
          ) -
            fat) *
            1000,
          0,
        );
    }
    for (let i = 0; i < 5; i++) r[k++] = (i < 3 ? 1.3 : 0.9) * (q[i] - REST[i]);
    // the ball of the thumb and the web beside it
    const u = this.u || (this.u = new V()),
      W = this.w || (this.w = new Float64Array(3)),
      { R: M, p } = this;
    for (const s of this.web) {
      v.set(...s.a).applyQuaternion(R[0]);
      u.set(...s.b).applyQuaternion(R[1]);
      const [w0, w1, w2] = s.w,
        all = w0 + w1 + w2;
      W[0] =
        (w0 * s.at[0] + w1 * (t.j[0][0] + v.x) + w2 * (tmp[1][0] + u.x)) / all;
      W[1] =
        (w0 * s.at[1] + w1 * (t.j[0][1] + v.y) + w2 * (tmp[1][1] + u.y)) / all;
      W[2] =
        (w0 * s.at[2] + w1 * (t.j[0][2] + v.z) + w2 * (tmp[1][2] + u.z)) / all;
      r[k++] =
        FLESH *
        wood.palmIn(
          M[0] * W[0] + M[1] * W[1] + M[2] * W[2] + p[0],
          M[3] * W[0] + M[4] * W[1] + M[5] * W[2] + p[1],
          M[6] * W[0] + M[7] * W[1] + M[8] * W[2] + p[2],
        );
    }
    while (k < end) r[k++] = 0;
  }
  /* ---- fingers in the air ---- */
  // The same fingers for a hand at { p, q }, but those that are free make way
  // for the others. `free`: 0 for a finger on a string
  // to 1 for one that can go anywhere.
  part({ p, q }, ang, free) {
    if (!free.some((v) => v > 0)) return ang;
    const { x: X, y: Y, z: Z, w: W } = q,
      { R } = this;
    R[0] = 1 - 2 * (Y * Y + Z * Z);
    R[1] = 2 * (X * Y - Z * W);
    R[2] = 2 * (X * Z + Y * W);
    R[3] = 2 * (X * Y + Z * W);
    R[4] = 1 - 2 * (X * X + Z * Z);
    R[5] = 2 * (Y * Z - X * W);
    R[6] = 2 * (X * Z - Y * W);
    R[7] = 2 * (Y * Z + X * W);
    R[8] = 1 - 2 * (X * X + Y * Y);
    ((this.p[0] = p.x), (this.p[1] = p.y), (this.p[2] = p.z));
    const e = this.#turn(this.axes[0]);
    this.across = [-e[0], -e[1], -e[2]];
    const n = PAIRS.length * 9,
      x = [0, 0, 0, 0], // how far each one goes to the side
      up = [0, 0, 0, 0],
      go = [0, 1, 2, 3].filter((i) => free[i] > 0),
      s = new Float64Array(n), // how far limbs are apart to the side (mm)
      lack = new Float64Array(n), // how much more that should be
      near = new Float64Array(n), // and how much that matters
      J = go.map(() => new Float64Array(n)),
      put = (i) => {
        const a = this.c[i].ang,
          o = ang[i];
        a.phi = o.phi + x[i] * free[i];
        a.t1 = o.t1 - up[i] * free[i];
        a.t2 = o.t2;
        a.t3 = o.t3;
        this.#chain(i);
      },
      each = (f, see) =>
        PAIRS.forEach(([i, j], k) => {
          if (f !== undefined && i !== f && j !== f) return;
          for (let a = 0; a < 3; a++)
            for (let b = 0; b < 3; b++)
              see(9 * k + 3 * a + b, this.#gap(i, a, j, b), a + b ? 0.5 : 1.5);
        }),
      look = () => {
        let most = 0;
        each(undefined, (k, o, slack) => {
          s[k] = o.side * 1000;
          lack[k] = (o.need - o.side) * 1000 - slack;
          near[k] = o.near;
          most = max(most, near[k] * lack[k]);
        });
        return most;
      };
    for (let i = 0; i < 4; i++) put(i);
    // What each one can do about it, taken as straight lines. That makes it a
    // problem with one answer, so the hand never jumps from one to another.
    for (let turn = look() > 0 ? 0 : 2; turn < 2; turn++) {
      go.forEach((f, c) => {
        J[c].fill(0);
        x[f] += 0.002;
        put(f);
        each(f, (k, o) => {
          if (near[k]) J[c][k] = (o.side * 1000 - s[k]) / 0.002;
        });
        x[f] -= 0.002;
        put(f);
      });
      for (let round = 0; round < 24; round++)
        go.forEach((f, c) => {
          const a = J[c];
          for (let go = 0; go < 3; go++) {
            let g = SIDE * x[f],
              h = SIDE;
            for (let k = 0; k < n; k++)
              if (a[k] && lack[k] > 0) {
                const w = near[k] * near[k] * a[k];
                g -= w * lack[k];
                h += w * a[k];
              }
            const d = clamp(x[f] - g / h, -0.45, 0.45) - x[f];
            if (abs(d) < 1e-5) break;
            x[f] += d;
            for (let k = 0; k < n; k++) lack[k] -= a[k] * d;
          }
        });
      go.forEach(put);
      look();
    }
    // Where there is no room beside the others it goes up.
    PAIRS.forEach(([i, j], k) => {
      for (let m = 9 * k; m < 9 * k + 9; m++) {
        const v = near[m] * over(lack[m], 0) * RISE;
        if (v > up[i]) up[i] = v;
        if (v > up[j]) up[j] = v;
      }
    });
    go.forEach((f) => {
      up[f] = min(up[f], 0.5);
      put(f);
      // and higher where it would go into the board
      const { ang: a } = this.c[f];
      for (let n = 0; n < 4; n++) {
        const deep = this.#deep(f);
        if (deep < 1e-4) break;
        a.t1 -= (deep / LEVER) * min(1, 5 * free[f]);
        this.#chain(f);
      }
    });
    return this.c.map((c, i) =>
      free[i] > 0 ? { ...ang[i], ...c.ang } : ang[i],
    );
  }
  #palm(x) {
    const { r, R, p, wood, skin } = this,
      { hold } = this.start;
    let k = this.palmAt;
    for (const s of skin) {
      const X = R[0] * s[0] + R[1] * s[1] + R[2] * s[2] + p[0],
        Y = R[3] * s[0] + R[4] * s[1] + R[5] * s[2] + p[1],
        Z = R[6] * s[0] + R[7] * s[1] + R[8] * s[2] + p[2];
      r[k++] = FLESH * wood.palmIn(X, Y, Z);
    }
    // near the pose a relaxed hand would take here
    r[k++] = 0.05 * hold * over(abs(x[0] * 10), 6);
    r[k++] = STEADY * hold * x[1] * 10;
    r[k++] = STEADY * hold * x[2] * 10;
    // There are two ways to the highest frets, round the front of the horn and
    // behind it. A hand that changed between them would have to go through it.
    const { up, p: b } = this.relaxed;
    r[k++] = AROUND * up * over(abs(p[2] - b.z) * 1000, 12);
    r[k++] = 0.9 * hold * x[3];
    r[k++] = 0.9 * hold * x[4];
    r[k++] = 0.9 * hold * x[5];
    // The base of the first finger rests against the neck: the hand feels where
    // it is, and has something to push from. A barre needs it clear of the wood,
    // a chord holds the hand by itself, and round the horn the body does.
    const gap = this.#seat() * 1000,
      off = over(gap, 0.3),
      few = this.T.filter((g) => g.on && !g.soft).length < 3;
    r[k++] =
      gap < 0
        ? 0.001 * FLESH * gap
        : this.T.some((g) => g.barre)
          ? 0
          : (1 - up) * off * (TOUCH + (few ? FIRM / (1 + off / NEAR) : 0));
    if (this.arm) {
      const hand = this.#turn(this.axes[1]),
        E = this.arm.elbow(...p, ...hand),
        qx = p[0] - E.x,
        qy = p[1] - E.y,
        qz = p[2] - E.z,
        fl = hypot(qx, qy, qz),
        // the forearm as the hand sees it
        w = this.axes.map((a) => {
          const [ax, ay, az] = this.#turn(a);
          return (ax * qx + ay * qy + az * qz) / fl;
        }),
        flex = wrap(this.wrist0[0] - atan2(w[2], w[1])) * RAD,
        dev = (this.wrist0[1] - Math.asin(clamp(w[0], -1, 1))) * RAD;
      this.bend = [flex, dev];
      // A wrist is at ease when it is about straight.
      r[k++] = 0.03 * (flex - 5);
      r[k++] = 0.1 * (over(flex, 30) + under(flex, -38));
      r[k++] = 0.3 * over(flex, 80);
      r[k++] = 0.03 * (dev + 4);
      r[k++] = 0.12 * (over(dev, 10) + under(dev, -16));
      r[k++] = 60 * over(this.arm.reach(p[0], p[1], p[2]), -0.008);
      // round the horn of the body, not through it
      this.deep = 0;
      for (const [s, fat] of ARM) {
        const X = p[0] - (qx / fl) * s,
          deep =
            X < 0.36
              ? over(
                  fat,
                  wood.bodyGap(X, p[1] - (qy / fl) * s, p[2] - (qz / fl) * s),
                )
              : 0;
        this.deep = max(this.deep, deep);
        r[k++] = FLESH * deep;
      }
    }
    while (k < this.size) r[k++] = 0;
  }
  // How far the skin at the base of the first finger is from the neck
  #seat() {
    const { R, p, wood } = this,
      g = this.g[0],
      { joint: J, ang } = this.c[0],
      [F, N, A] = [g.F, g.N, g.A].map((v) => this.#turn(v)),
      cp = cos(ang.phi),
      sp = sin(ang.phi),
      ct = cos(ang.t1),
      st = sin(ang.t1);
    let gap = 1;
    for (const { palm, at, w } of this.seat) {
      const u = at[0] * ct - at[1] * st,
        n = at[0] * st + at[1] * ct,
        along = u * cp - at[2] * sp,
        side = u * sp + at[2] * cp,
        // part of it moves with the finger, the rest with the palm
        on = (m) =>
          w * (J[m] + F[m] * along + A[m] * side + N[m] * n) +
          (1 - w) *
            (R[3 * m] * palm[0] +
              R[3 * m + 1] * palm[1] +
              R[3 * m + 2] * palm[2] +
              p[m]);
      gap = min(gap, wood.neckGap(on(0), on(1), on(2)));
    }
    return gap;
  }
  #all(x) {
    this.#place(x);
    const e = this.#turn(this.axes[0]);
    this.across = [-e[0], -e[1], -e[2]];
    for (let i = 0; i < 4; i++) {
      this.i = i;
      this.#finger(i, x);
    }
    for (let m = 0; m < PAIRS.length; m++) this.#pair(m);
    this.#thumb(x);
    this.#palm(x);
    return this.#sum();
  }
  #sum() {
    let s = 0;
    const { r } = this;
    for (let i = 0; i < r.length; i++) s += r[i] * r[i];
    return s;
  }
  /* ---- damped least squares ---- */
  *#descend(x, rounds) {
    const vars = [0, 1, 2, 3, 4, 5],
      { size } = this,
      lo = new Float64Array(VARS).fill(-9),
      hi = new Float64Array(VARS).fill(9);
    for (let i = 0; i < 4; i++) {
      const k = 6 + 3 * i;
      vars.push(k);
      if (this.T[i].on) {
        ((lo[k] = this.T[i].barre ? -0.35 : -0.15), (hi[k] = 1.25));
        const { room } = this.T[i];
        if (room) (vars.push(23 + i), ([lo[23 + i], hi[23 + i]] = room));
      } else {
        vars.push(k + 1, k + 2);
        ((lo[k] = this.g[i].mid - 0.35), (hi[k] = this.g[i].mid + 0.35));
        ((lo[k + 1] = -0.45), (hi[k + 1] = 1.3));
        ((lo[k + 2] = 0), (hi[k + 2] = 1.75));
      }
    }
    for (let i = 0; i < 5; i++) {
      vars.push(18 + i);
      [lo[18 + i], hi[18 + i]] = LIMIT[i];
    }
    const n = vars.length,
      both = 4 * SLOTS,
      thumb = both + PAIRS.length * PAIR,
      // The residuals that a variable has a say in: the wrist in all of them, a
      // finger in its own and those beside others. The rest stay zero.
      says = vars.map((k) => {
        if (k < 6) return [[0, size]];
        if (k > 17 && k < 23) return [[thumb, this.palmAt]];
        const at = SLOTS * (k > 22 ? k - 23 : ((k - 6) / 3) | 0);
        return [
          [at, at + SLOTS],
          [both, thumb],
        ];
      }),
      J = Array.from({ length: n }, () => new Float64Array(size)),
      M = Array.from({ length: n }, () => new Float64Array(n + 1)),
      g = new Float64Array(n),
      A = new Float64Array(n * n);
    let cost = this.#all(x),
      base = Float64Array.from(this.r),
      damp = 0.02;
    for (let round = 0; round < rounds; round++) {
      yield;
      for (let v = 0; v < n; v++) {
        const k = vars[v],
          was = x[k],
          step = k < 3 ? 0.004 : 0.0006,
          j = J[v];
        x[k] = was + step;
        if (k < 6) this.#all(x);
        else {
          this.r.set(base);
          if (k > 17 && k < 23) this.#thumb(x);
          else {
            const f = k > 22 ? k - 23 : ((k - 6) / 3) | 0;
            this.i = f;
            this.#finger(f, x);
            for (let m = 0; m < PAIRS.length; m++)
              if (PAIRS[m][0] === f || PAIRS[m][1] === f) this.#pair(m);
          }
        }
        const { r } = this;
        for (const [from, to] of says[v])
          for (let i = from; i < to; i++) j[i] = (r[i] - base[i]) / step;
        x[k] = was;
        // put the other parts back for the next variable
        if (k === 5) this.#all(x);
        else if ((k > 5 && k < 18) || k > 22) {
          this.i = k > 22 ? k - 23 : ((k - 6) / 3) | 0;
          this.#finger(this.i, x);
        }
      }
      for (let a = 0; a < n; a++) {
        const p = J[a],
          sum = (q) => {
            let t = 0;
            for (const [from, to] of says[a])
              for (let i = from; i < to; i++) t += p[i] * q[i];
            return t;
          };
        g[a] = sum(base);
        for (let b = 0; b <= a; b++) A[a * n + b] = A[b * n + a] = sum(J[b]);
      }
      let better = false,
        gain = 0;
      for (let go = 0; go < 6; go++) {
        for (let a = 0; a < n; a++) {
          for (let b = 0; b < n; b++) M[a][b] = A[a * n + b];
          M[a][a] += damp * (A[a * n + a] + 0.02);
          M[a][n] = -g[a];
        }
        const d = solve(M, n),
          y = Float64Array.from(x);
        for (let v = 0; v < n; v++) {
          const k = vars[v];
          y[k] = clamp(x[k] + clamp(d[v], -0.8, 0.8), lo[k], hi[k]);
        }
        const c = this.#all(y);
        if (c < cost) {
          gain = cost - c;
          x.set(y);
          cost = c;
          base = Float64Array.from(this.r);
          damp = max(1e-4, damp * 0.35);
          better = true;
          break;
        }
        damp *= 4;
      }
      if (!better) {
        this.#all(x);
        break;
      }
      if (gain < 1e-3 * cost + 1e-5) break;
    }
    return cost;
  }
  // `T`: per finger { p, on, soft, barre, low, high, ... }; a soft one may miss a
  // little. `near`: a pose to stay close to
  solve(...grip) {
    const steps = this.steps(...grip);
    let s;
    do s = steps.next();
    while (!s.done);
    return s.value;
  }
  // The same in small steps of about a millisecond, to spread the work
  *steps(key, pos, T, near, hook = 0) {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const relaxed = this.#aim(pos, T, hook);
    let best = null,
      tries = 0;
    for (const turn of near ? [null] : this.starts || STARTS) {
      const from = { ...(near || relaxed) };
      if (turn)
        from.q = from.q
          .clone()
          .premultiply(
            new Q().setFromEuler(new THREE.Euler(turn[0], turn[1], turn[2])),
          );
      const pose = yield* this.#from(from, from, T, relaxed.up, hook, !near);
      if (!best || pose.cost < best.cost) best = pose;
      if (best.cost < 12 || (best.cost < 26 && ++tries > 3)) break;
    }
    return this.#keep(key, best);
  }
  // The same grip again, now close to the place `ref`. `own` is the pose it would
  // have on its own.
  *settle(key, pos, T, own, ref) {
    const round = (v, n) => Math.round(v * n),
      { p, q } = ref;
    key +=
      "@" +
      [
        ...p.toArray().map((v) => round(v, 700)),
        ...q.toArray().map((v) => round(v, 60)),
      ];
    const hit = this.cache.get(key);
    if (hit) return hit;
    const { up } = this.#aim(pos, T),
      firm = this.firm ?? 6,
      far = own.p.distanceTo(p) * 1000 + own.q.angleTo(q) * RAD;
    let best = yield* this.#from(own, ref, T, up, 0, false, firm);
    if (far > 14) {
      const other = yield* this.#from(
        { ...own, p, q },
        ref,
        T,
        up,
        0,
        false,
        firm,
      );
      if (other.cost < best.cost) best = other;
    }
    return this.#keep(key, best);
  }
  #keep(key, pose) {
    pose.id ??= this.cache.size;
    this.cache.set(key, pose);
    return pose;
  }
  // A relaxed hand for these targets, and how its fingers lie
  #aim(pos, T, hook = 0) {
    const held = T.filter((g) => g.on),
      y = held.reduce((a, g) => a + g.p.y, 0) / (held.length || 1),
      relaxed = (this.relaxed = this.base(pos, y, hook));
    T.forEach((g, i) => {
      g.lean = 54 - 10 * hook;
      g.slant = ([3, 6, 9, 14][i] + 16 * hook + 30 * relaxed.up) / RAD;
      if (g.barre) g.top = g.p.z - this.g[i].r;
    });
    return relaxed;
  }
  // The best hand for targets `T` near pose `b` that stays close to pose `ref`
  *#from(b, ref, T, up, hook, afresh, firm = 1) {
    const { neck, pivot } = this,
      at = (o) => new V(...pivot).applyQuaternion(o.q).add(o.p),
      k = at(ref);
    this.start = { q: ref.q.clone(), knuckle: [k.x, k.y, k.z], hold: firm };
    const mid = k.x,
      w = neck.width(mid) / 2,
      d = neck.depth(mid);
    // Behind the neck, or over its edge when the hand hangs on to bend. Where
    // the body is in the way it goes round to the side of the neck.
    const side = clamp((0.27 - mid) / 0.05, 0, 1),
      r = this.h.thumb.r,
      X = max(mid + 0.012, 0.272),
      off = (0.001 - 0.008 * up) * (1 - side),
      [Y, Z] = [-sin((side * Math.PI) / 2), -cos((side * Math.PI) / 2)];
    let far = 0.03;
    for (let n = 0; n < 6; n++)
      far += r - this.wood.neckGap(X, off + far * Y, far * Z - 0.011);
    T.thumb = {
      // (and there it has one place only: on the corner of a neck a thumb could
      // slip to either side)
      firm: min(1, 4 * side),
      x: X,
      y: off + far * Y + (w - 0.004) * hook * (1 - side),
      z: far * Z - 0.011 + (d * 0.75 + 0.002) * hook * (1 - side),
      n: [
        0,
        (-hook * 0.8 + 0.4 * up) * (1 - side) + 0.96 * side,
        0.92 * (1 - side) + 0.1 * side,
      ],
    };
    this.T = T;
    const x = new Float64Array(VARS);
    if (b !== ref) {
      const o = at(b).sub(k),
        turn = b.q.clone().multiply(ref.q.clone().invert());
      if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      const a = 2 * acos(min(1, turn.w)),
        s = a > 1e-6 ? a / sin(a / 2) : 2;
      x.set([
        o.x * 100,
        o.y * 100,
        o.z * 100,
        turn.x * s,
        turn.y * s,
        turn.z * s,
      ]);
    }
    for (let i = 0; i < 4; i++) {
      const a = b.ang?.[i];
      if (T[i].on) x[6 + 3 * i] = a ? a.t3 : T[i].barre ? 0.1 : 0.45;
      else
        x.set(a ? [a.phi, a.t1, a.t2] : [this.g[i].mid, 0.35, 0.75], 6 + 3 * i);
    }
    x.set(b.thumb || REST, 18);
    if (b.back) x.set(b.back, 23);
    // First a hand that is clear of the wood, then one that plays the notes.
    // Its fingers slip past each other on the way there, and keep apart at last.
    this.push = 0.6;
    this.slack = 1.6;
    if (afresh) {
      this.strict = 0.4;
      yield* this.#descend(x, 8);
    }
    this.strict = 2;
    yield* this.#descend(x, 12);
    this.strict = 9;
    this.push = 1.6;
    this.slack = 0.6;
    const cost = yield* this.#descend(x, 10);
    return this.#result(x, cost);
  }
  #result(x, cost) {
    this.#all(x);
    const P = this.thumbAt;
    return {
      p: new V(...this.p),
      q: this.q.clone(),
      ang: this.c.map((c) => ({ ...c.ang })),
      // where every round tip is
      tips: this.c.map((c) => new V(c.joint[9], c.joint[10], c.joint[11])),
      thumb: [...x.slice(18, 23)],
      back: [...x.slice(23)],
      thumbTip: new V(P[9], P[10], P[11]),
      err: max(
        0,
        ...this.c.map((c, i) => {
          const { on, soft } = this.T[i];
          return on && !soft ? c.ang.err : 0;
        }),
      ),
      wrist: this.bend,
      arm: this.deep,
      cost,
      parts: this.debug ? this.#parts() : null,
    };
  }
  #parts() {
    const s = (a, b) => this.r.slice(a, b).reduce((t, v) => t + v * v, 0);
    const o = {};
    for (let i = 0; i < 4; i++)
      o["f" + (i + 1)] = +s(i * SLOTS, (i + 1) * SLOTS).toFixed(2);
    PAIRS.forEach(
      (p, m) =>
        (o["x" + (p[0] + 1) + (p[1] + 1)] = +s(
          4 * SLOTS + m * PAIR,
          4 * SLOTS + (m + 1) * PAIR,
        ).toFixed(2)),
    );
    const t = 4 * SLOTS + PAIRS.length * PAIR;
    o.thumb = +s(t, t + THUMB).toFixed(2);
    o.palm = +s(this.palmAt, this.palmAt + this.skin.length).toFixed(2);
    o.rest = +s(this.palmAt + this.skin.length, this.size).toFixed(2);
    return o;
  }
}
// Turns of the hand to begin from. Awkward grips have several near-solutions.
const STARTS = [
  [0, 0, 0],
  [0.55, 0.15, 0.3],
  [0, 0, 0.3],
  [0.67, 0.2, -0.2],
  [0.4, 0.65, 0.55],
  [0, 0, -0.3],
  [0.65, 0.55, 0.6],
  [-0.3, 0, 0],
  [0, -0.35, 0],
  [0.3, -0.3, -0.4],
];
export const REST = [0, 0, 0, 0.15, 0.3],
  LIMIT = [
    [-0.9, 0.9],
    [-0.9, 0.9],
    [-0.7, 0.7],
    [-0.25, 0.9],
    [-0.3, 1.2],
  ];
// Gauss with pivoting; the matrices are small.
function solve(M, n) {
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (abs(M[k][i]) > abs(M[p][i])) p = k;
    if (p !== i) [M[i], M[p]] = [M[p], M[i]];
    const d = M[i][i] || 1e-12;
    for (let k = i + 1; k < n; k++) {
      const f = M[k][i] / d;
      if (f) for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / (M[i][i] || 1e-12);
  }
  return x;
}
