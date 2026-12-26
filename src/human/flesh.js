// How thick a hand is, measured on its skin: a round tip and three tapered bones
// per finger, and points all over the palm. The solver keeps these out of the
// wood, off the open strings and out of the other fingers.
import * as THREE from "three";
const V = THREE.Vector3;

// The ball that fits points best (least squares on |p|² = 2c·p + k)
function ball(points) {
  const mid = points
      .reduce((a, p) => a.add(p), new V())
      .divideScalar(points.length),
    M = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0]);
  for (const q of points) {
    const p = q.clone().sub(mid).multiplyScalar(1000),
      r = [2 * p.x, 2 * p.y, 2 * p.z, 1, p.lengthSq()];
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 5; j++) M[i][j] += r[i] * r[j];
  }
  for (let i = 0; i < 4; i++) {
    let top = i;
    for (let k = i + 1; k < 4; k++)
      if (Math.abs(M[k][i]) > Math.abs(M[top][i])) top = k;
    [M[i], M[top]] = [M[top], M[i]];
    for (let k = 0; k < 4; k++) {
      if (k === i) continue;
      const f = M[k][i] / M[i][i];
      for (let j = i; j < 5; j++) M[k][j] -= f * M[i][j];
    }
  }
  const [x, y, z, k] = M.map((r, i) => r[4] / r[i]),
    c = new V(x, y, z);
  return {
    r: Math.sqrt(k + c.lengthSq()) / 1000,
    c: c.divideScalar(1000).add(mid),
  };
}

// `skin`: count, at(i) -> rest position, weight(i, bone) -> 0..1
export function fleshOut(hand, rest, skin) {
  const { side } = hand,
    all = Array.from({ length: skin.count }, (_, i) => i),
    near = (bone, least) =>
      all.filter((i) => skin.weight(i, bone) > least).map((i) => skin.at(i));
  // One bone from a to b: how far the skin reaches to the palm side (n), the
  // back and both sides, at its two ends
  const limb = (bone, a, b, n0) => {
    const u = b.clone().sub(a),
      len = u.length();
    u.divideScalar(len);
    const n = n0.clone().addScaledVector(u, -n0.dot(u)).normalize(),
      s = new V().crossVectors(u, n),
      rows = near(bone, 0.5).map((p) => {
        const d = p.sub(a);
        return [d.dot(u) / len, d.dot(n), d.dot(s)];
      }),
      end = (lo, hi) => {
        const r = rows.filter(([t]) => t > lo && t < hi),
          most = (k) => Math.max(...r.map((v) => v[k])),
          least = (k) => Math.min(...r.map((v) => v[k])),
          [p, q, c, d] = [most(1), least(1), most(2), least(2)];
        return {
          lift: (p + q) / 2,
          thick: (p - q) / 2,
          shift: (c + d) / 2,
          wide: (c - d) / 2,
        };
      };
    return { u, n, s, len, a: end(0.02, 0.35), b: end(0.6, 0.92) };
  };
  hand.fingers.forEach((g, i) => {
    const name = (j) => `finger${i + 2}-${j}${side}`,
      world = ([x, y, z]) =>
        g.p1
          .clone()
          .addScaledVector(g.f, x)
          .addScaledVector(g.n, y)
          .addScaledVector(g.a, z),
      own = (p) => {
        const d = p.clone().sub(g.p1);
        return [d.dot(g.f), d.dot(g.n), d.dot(g.a)];
      },
      joints = [rest[name(1)], rest[name(2)], rest[name(3)], world(g.T)],
      d = joints[3].clone().sub(joints[2]),
      len = d.length();
    d.divideScalar(len);
    const n = g.n.clone().addScaledVector(d, -g.n.dot(d)).normalize(),
      tip = ball(
        near(name(3), 0.5).filter((p) => {
          const q = p.clone().sub(joints[2]);
          return q.dot(d) > len * 0.7 && q.dot(n) > -0.002;
        }),
      );
    g.S = own(tip.c);
    g.r = tip.r;
    g.limbs = [1, 2, 3].map((j) =>
      limb(name(j), joints[j - 1], joints[j], g.n),
    );
    // The middle of the nail, and which way it faces
    const back = n.clone().negate(),
      across = new V().crossVectors(d, back);
    let high = 0,
      nail = joints[3];
    for (const p of near(name(3), 0.9)) {
      const q = p.clone().sub(joints[2]);
      if (
        Math.abs(q.dot(d) / len - 0.72) < 0.08 &&
        Math.abs(q.dot(across)) < 0.0035 &&
        q.dot(back) > high
      )
        ((high = q.dot(back)), (nail = p));
    }
    g.nail = { p: nail, n: back };
  });
  const t = hand.thumb,
    d = t.tip.clone().sub(t.j[2]),
    len = d.length(),
    bone = (j) => `finger1-${j}${side}`;
  d.divideScalar(len);
  const n = t.c.clone().sub(t.j[2]);
  n.addScaledVector(d, -n.dot(d)).normalize();
  const tip = ball(
    near(bone(3), 0.5).filter((p) => {
      const q = p.clone().sub(t.j[2]);
      return q.dot(d) > len * 0.6 && q.dot(n) > -0.002;
    }),
  );
  t.S = tip.c;
  t.r = tip.r;
  t.pad = n;
  t.limbs = [
    null,
    limb(bone(2), t.j[1], t.j[2], n),
    limb(bone(3), t.j[2], t.tip, n),
  ];
  // Points far apart from each other, all over the palm (moved by the wrist
  // alone) and over the ball and web of the thumb (moved by several bones)
  const palm = [
      `wrist${side}`,
      ...[1, 2, 3, 4].map((k) => `metacarpal${k}${side}`),
    ],
    share = (i, bones) => bones.reduce((sum, b) => sum + skin.weight(i, b), 0),
    spread = (list, n) => {
      const at = list.map((i) => skin.at(i)),
        far = at.map(() => Infinity),
        out = [0];
      while (out.length < Math.min(n, list.length)) {
        const last = at[out.at(-1)];
        let best = 0;
        at.forEach((p, i) => {
          far[i] = Math.min(far[i], p.distanceTo(last));
          if (far[i] > far[best]) best = i;
        });
        out.push(best);
      }
      return out.map((k) => list[k]);
    },
    past = (i, d) => skin.at(i).sub(hand.W0).dot(hand.F0) > d,
    thumbs = (i) => share(i, [bone(1), bone(2)]);
  hand.skin = spread(
    all.filter((i) => share(i, palm) > 0.85 && past(i, 0.02)),
    36,
  ).map((i) => skin.at(i));
  // The back of the hand, which reaches into the cutaway at the highest frets
  hand.back = spread(
    all.filter((i) => {
      const d = skin.at(i).sub(hand.W0),
        far = d.dot(hand.F0);
      return (
        far > 0.03 &&
        far < 0.085 &&
        d.dot(hand.radial0) < 0.014 &&
        d.dot(hand.N0) < 0.017 &&
        share(i, palm) > 0.85
      );
    }),
    34,
  ).map((i) => skin.at(i));
  // Its edge below the little finger, which the horn of the body touches
  hand.edge = spread(
    all.filter((i) => {
      const d = skin.at(i).sub(hand.W0),
        far = d.dot(hand.F0);
      return (
        far > 0.022 &&
        far < 0.09 &&
        d.dot(hand.radial0) < -0.018 &&
        share(i, palm) > 0.85
      );
    }),
    36,
  ).map((i) => skin.at(i));
  // The heel of the hand with the ball of the thumb, which rests on the strings
  // to mute them, and on the body beside them
  hand.heel = spread(
    all.filter((i) => {
      const d = skin.at(i).sub(hand.W0),
        far = d.dot(hand.F0);
      return (
        far > 0.004 &&
        far < 0.05 &&
        d.dot(hand.N0) > 0.004 &&
        share(i, [...palm, bone(1)]) > 0.55
      );
    }),
    60,
  ).map((i) => ({ p: skin.at(i), w: skin.weight(i, bone(1)) }));
  // The base of the first finger, where the neck rests: how far along the
  // finger, towards the palm and to the side, and how much moves with the finger
  const first = hand.fingers[0],
    from = (i) => {
      const d = skin.at(i).sub(first.p1);
      return [d.dot(first.f), d.dot(first.n), d.dot(first.a)];
    },
    own = (i) => skin.weight(i, `finger2-1${side}`);
  hand.seat = spread(
    all.filter((i) => {
      const [u, n, s] = from(i);
      return (
        u > -0.02 &&
        u < 0.026 &&
        s < 0.006 &&
        (n > 0.006 || s < -0.006) &&
        share(i, palm) + own(i) > 0.9
      );
    }),
    30,
  ).map((i) => ({ p: skin.at(i), at: from(i), w: own(i) }));
  // The web between thumb and first finger is a thin ridge that rides right
  // under the neck, so it gets points of its own.
  const web = all.filter(
      (i) =>
        thumbs(i) > 0.12 && thumbs(i) + share(i, palm) > 0.9 && past(i, 0.02),
    ),
    ridge = web.filter((i) => past(i, 0.055));
  hand.web = [...spread(web, 18), ...spread(ridge, 22)].map((i) => ({
    p: skin.at(i),
    w: [share(i, palm), skin.weight(i, bone(1)), skin.weight(i, bone(2))],
  }));
}
