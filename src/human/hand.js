// Anatomical hand: finger chains measured from the rigged mesh, and the turns
// that take them to a pose. grip.js finds the pose.
import * as THREE from "three";
const V = THREE.Vector3,
  Q = THREE.Quaternion;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// How thick the thumb is (m): on which of its bones, and how far along it
export const THICK = [
  [1, 0.35, 0.0135],
  [1, 0.75, 0.0115],
  [2, 0.05, 0.0105],
  [2, 0.5, 0.0095],
];

export class Hand {
  // rest: name -> rest world position; pads: per finger pad contact point (rest space), tips: bone end
  constructor(side, rest, pads, tips) {
    this.side = side;
    const p = (n) => rest[n + side].clone();
    this.W0 = p("wrist");
    const mcp = [2, 3, 4, 5].map((i) => p(`finger${i}-1`));
    const F = mcp[1]
      .clone()
      .add(mcp[2])
      .multiplyScalar(0.5)
      .sub(this.W0)
      .normalize();
    const Rr = mcp[0].clone().sub(mcp[3]);
    Rr.addScaledVector(F, -Rr.dot(F)).normalize();
    const N = new V().crossVectors(Rr, F);
    const curl = tips[1]
      .clone()
      .sub(p("finger3-3"))
      .normalize()
      .sub(p("finger3-2").sub(mcp[1]).normalize());
    if (curl.dot(N) < 0) N.negate();
    this.B0 = new THREE.Matrix4().makeBasis(Rr, F, N);
    this.handed = Rr.clone().cross(F).dot(N) > 0 ? 1 : -1;
    this.radial0 = Rr;
    this.F0 = F;
    this.N0 = N;
    this.mcp = mcp;
    this.fingers = [0, 1, 2, 3].map((i) => {
      const k = i + 2,
        p1 = mcp[i],
        p2 = p(`finger${k}-2`),
        p3 = p(`finger${k}-3`),
        c = pads[k - 1],
        tip = tips[k - 2 + 0];
      const f = p2.clone().sub(p1).normalize();
      // flexion axis: across the knuckles, squared to the bone; sign so that + curls towards the palm
      let n = N.clone().addScaledVector(f, -N.dot(f)).normalize();
      const a = new V().crossVectors(f, n);
      const loc = (q) => {
        const d = q.clone().sub(p1);
        return [d.dot(f), d.dot(n), d.dot(a)];
      };
      const P2 = loc(p2),
        P3 = loc(p3),
        C = loc(c),
        T = loc(tip);
      // At rest the fingers fan out; at work they lie nearly side by side.
      const fan = Math.atan2(f.dot(Rr), f.dot(F)),
        mid = 0.72 * fan * (a.dot(Rr) < 0 ? 1 : -1);
      return { p1, f, n, a, P2, P3, C, T, mid, L1: Math.hypot(P2[0], P2[1]) };
    });
    const t1 = p("finger1-1"),
      t2 = p("finger1-2"),
      t3 = p("finger1-3"),
      d2 = t3.clone().sub(t2).normalize(),
      d3 = tips.thumb.clone().sub(t3).normalize();
    let ta = new V().crossVectors(d2, d3);
    if (ta.length() < 0.08) ta.crossVectors(d2, N);
    ta.normalize();
    this.thumb = { j: [t1, t2, t3], c: pads[0], tip: tips.thumb, ax: ta };
  }
  // rest-space position of a point on finger i after angles
  // (level: 1 middle joint, 2 last joint, 3 pad, 4 end, 5 centre of the round tip)
  point(i, g_, level, v = new V()) {
    const g = this.fingers[i];
    let u, w, a;
    const rot = (x, y, t) => [
      x * Math.cos(t) - y * Math.sin(t),
      x * Math.sin(t) + y * Math.cos(t),
    ];
    if (level === 1) (([u, w] = rot(g.P2[0], g.P2[1], g_.t1)), (a = g.P2[2]));
    else {
      const [bx, by] = rot(g.P3[0] - g.P2[0], g.P3[1] - g.P2[1], g_.t2);
      u = g.P2[0] + bx;
      w = g.P2[1] + by;
      a = g.P3[2];
      if (level > 2) {
        const e = level === 3 ? g.C : level === 4 ? g.T : g.S,
          [cx, cy] = rot(e[0] - g.P3[0], e[1] - g.P3[1], g_.t2 + g_.t3);
        u += cx;
        w += cy;
        a = e[2];
      }
      [u, w] = rot(u, w, g_.t1);
    }
    const c = Math.cos(g_.phi),
      s = Math.sin(g_.phi),
      U = u * c - a * s,
      A = u * s + a * c;
    return v.set(
      g.p1.x + U * g.f.x + A * g.a.x + w * g.n.x,
      g.p1.y + U * g.f.y + A * g.a.y + w * g.n.y,
      g.p1.z + U * g.f.z + A * g.a.z + w * g.n.z,
    );
  }
  fingerDeltas(i, g_, D, out) {
    // cumulative world deltas for the three phalanges
    const g = this.fingers[i],
      ab = new Q().setFromAxisAngle(g.n, 0),
      fl = (a) => new Q().setFromAxisAngle(g.a, a);
    // rotation f -> a about -n for this frame (f x n = a)
    ab.setFromAxisAngle(g.n, -g_.phi);
    out[0] = D.clone()
      .multiply(ab)
      .multiply(fl(this.flexSign(i) * g_.t1));
    out[1] = out[0].clone().multiply(fl(this.flexSign(i) * g_.t2));
    out[2] = out[1].clone().multiply(fl(this.flexSign(i) * g_.t3));
    return out;
  }
  // The skin at the first finger's base (`seat`, flesh.js), which moves partly
  // with the finger and partly with the palm
  seatAt(ang) {
    const { p1 } = this.fingers[0],
      [turn] = this.fingerDeltas(0, ang, new Q(), []);
    return this.seat.map(({ p, w }) =>
      p.clone().lerp(p.clone().sub(p1).applyQuaternion(turn).add(p1), w),
    );
  }
  flexSign() {
    return 1;
  } // a = f x n, so +angle about a carries f into n
  // Turns of the thumb's three bones for its five joint angles
  thumbTurns(q, R) {
    const { ax } = this.thumb,
      t = (this.spare ??= new Q());
    R[0]
      .setFromAxisAngle(this.radial0, q[0])
      .multiply(t.setFromAxisAngle(this.N0, q[1]))
      .multiply(t.setFromAxisAngle(this.F0, q[2]));
    R[1].copy(R[0]).multiply(t.setFromAxisAngle(ax, q[3]));
    R[2].copy(R[1]).multiply(t.setFromAxisAngle(ax, q[4]));
    return R;
  }
  // rest-space position of a point on the thumb's last bone after its angles
  thumbAt(q, end) {
    const { j } = this.thumb,
      R = this.thumbTurns(q, (this.spares ??= [new Q(), new Q(), new Q()]));
    return j.reduce(
      (at, from, i) =>
        at.add((j[i + 1] || end).clone().sub(from).applyQuaternion(R[i])),
      j[0].clone(),
    );
  }
  // Some points inside it, and how thick it is around them
  thumbSkin(q) {
    const { j, S } = this.thumb,
      R = this.thumbTurns(q, (this.spares ??= [new Q(), new Q(), new Q()])),
      at = [j[0].clone()];
    for (let i = 0; i < 3; i++)
      at.push(
        (j[i + 1] || S).clone().sub(j[i]).applyQuaternion(R[i]).add(at[i]),
      );
    return THICK.map(([i, u, fat]) => [at[i].clone().lerp(at[i + 1], u), fat]);
  }
  // Thumb: damped least squares over CMC swing (2), CMC twist, MCP and IP flexion.
  // `end` is the point that goes to the target.
  thumbIK(target, st, end = this.thumb.c, iters = 14) {
    const th = this.thumb,
      X = [this.radial0, this.N0, this.F0],
      q = st.q || (st.q = [0, 0, 0, 0.1, 0.25]);
    const rest = st.rest || [0, 0, 0, 0.15, 0.3],
      lim = [
        [-0.9, 0.9],
        [-0.9, 0.9],
        [-0.7, 0.7],
        [-0.25, 0.9],
        [-0.3, 1.2],
      ],
      R = [new Q(), new Q(), new Q()],
      P = [new V(), new V(), new V(), new V()];
    const fk = () => {
      this.thumbTurns(q, R);
      P[0].copy(th.j[0]);
      P[1].subVectors(th.j[1], th.j[0]).applyQuaternion(R[0]).add(P[0]);
      P[2].subVectors(th.j[2], th.j[1]).applyQuaternion(R[1]).add(P[1]);
      P[3].subVectors(end, th.j[2]).applyQuaternion(R[2]).add(P[2]);
    };
    fk();
    for (let k = 0; k < iters; k++) {
      const e = target.clone().sub(P[3]);
      if (e.length() < 2e-4 && k > 3) break;
      if (e.length() > 0.03) e.setLength(0.03);
      const a1 = X[1]
          .clone()
          .applyQuaternion(new Q().setFromAxisAngle(X[0], q[0])),
        a2 = X[2]
          .clone()
          .applyQuaternion(
            new Q()
              .setFromAxisAngle(X[0], q[0])
              .multiply(new Q().setFromAxisAngle(X[1], q[1])),
          );
      const J = [
        X[0].clone().cross(P[3].clone().sub(P[0])),
        a1.cross(P[3].clone().sub(P[0])),
        a2.cross(P[3].clone().sub(P[0])),
        th.ax.clone().applyQuaternion(R[0]).cross(P[3].clone().sub(P[1])),
        th.ax.clone().applyQuaternion(R[1]).cross(P[3].clone().sub(P[2])),
      ];
      const A = new THREE.Matrix3(),
        m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const j of J) {
        const c = [j.x, j.y, j.z];
        for (let r = 0; r < 3; r++)
          for (let s = 0; s < 3; s++) m[r * 3 + s] += c[r] * c[s];
      }
      m[0] += 2e-5;
      m[4] += 2e-5;
      m[8] += 2e-5;
      const y = e.applyMatrix3(A.set(...m).invert());
      for (let j = 0; j < 5; j++)
        q[j] = clamp(
          q[j] + J[j].dot(y) + (rest[j] - q[j]) * 0.02,
          lim[j][0],
          lim[j][1],
        );
      fk();
    }
    st.err = target.distanceTo(P[3]);
    st.R = R;
    return st;
  }
  basisQ(radial, F) {
    // pose quaternion (rest -> pose) from the wanted radial and finger directions
    const f = F.clone().normalize(),
      r = radial.clone().addScaledVector(f, -radial.dot(f)).normalize(),
      n = new V().crossVectors(r, f).multiplyScalar(this.handed);
    const m = new THREE.Matrix4()
      .makeBasis(r, f, n)
      .multiply(this.B0.clone().transpose());
    return new Q().setFromRotationMatrix(m);
  }
}
