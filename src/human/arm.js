// An arm as the guitar sees it, from the shoulder to the wrist. A relaxed elbow
// hangs: straight down, or beside the ribs where they are in the way. A wrist
// that is bent too far takes it along to the side. Everything is in the guitar's
// own axes (metres), and depends on nothing but where the hand is.
import * as THREE from "three";
const V = THREE.Vector3,
  { hypot, min, max, cos, sin, sqrt, acos, atan2 } = Math;
// The trunk is an upright oval, seen from above: half its width and depth with
// the flesh of the elbow, and how far its middle is in front of the spine
const TRUNK = { wide: 0.222, deep: 0.17, mid: 0 },
  PULL = 1.2, // how hard a bent wrist pulls at the elbow, against its weight
  EASY = 0.7, // from this bend on (radians)
  HARD = 1.3; // and fully from this one
const smooth = (u) => ((u = max(0, min(1, u))), u * u * (3 - 2 * u));

export class Arm {
  // `S`: the shoulder, `L1`, `L2`: how long the bones are, `f0`: which way the
  // forearm points at rest. `G`: where the guitar is in the world.
  constructor(side, { S, L1, L2, f0, G }) {
    const back = G.clone().invert(),
      way = (x, y, z) => new V(x, y, z).transformDirection(back);
    Object.assign(this, { L1, L2, f0 });
    this.S = S.clone().applyMatrix4(back);
    this.down = way(0, -1, 0);
    this.side = way(side === "L" ? 1 : -1, 0, 0);
    this.front = way(0, 0, 1);
    // From the middle of the trunk to the shoulder
    this.at = [Math.abs(S.x), S.z - TRUNK.mid];
    // How far the elbow swings out at least (radians)
    this.least = 0;
    this.E = new V();
  }
  // How long the way to a wrist is, against the length of the arm
  reach(x, y, z) {
    return hypot(x - this.S.x, y - this.S.y, z - this.S.z) - this.L1 - this.L2;
  }
  // Where the elbow is for a wrist at (x, y, z) and, if it is to go along with
  // the hand, for one that points to (hx, hy, hz). The same vector every time.
  elbow(x, y, z, hx, hy, hz) {
    const { S, L1, L2, E, down, side, front, at } = this;
    let dx = x - S.x,
      dy = y - S.y,
      dz = z - S.z;
    const far = hypot(dx, dy, dz),
      d = min(far, (L1 + L2) * 0.9995);
    ((dx /= far), (dy /= far), (dz /= far));
    // It lies on a circle around the line from the shoulder to the wrist.
    const along = max(-L1, min(L1, (L1 * L1 + d * d - L2 * L2) / (2 * d))),
      h = sqrt(L1 * L1 - along * along),
      k = down.x * dx + down.y * dy + down.z * dz;
    let ux = down.x - k * dx,
      uy = down.y - k * dy,
      uz = down.z - k * dz;
    const u = hypot(ux, uy, uz) || 1;
    ((ux /= u), (uy /= u), (uz /= u));
    // across both: out to the side
    let vx = dy * uz - dz * uy,
      vy = dz * ux - dx * uz,
      vz = dx * uy - dy * ux;
    if (vx * side.x + vy * side.y + vz * side.z < 0)
      ((vx = -vx), (vy = -vy), (vz = -vz));
    let a = this.least;
    if (hx !== undefined) {
      // the bend of the wrist while the elbow hangs
      const k0 = (d - along) * (dx * hx + dy * hy + dz * hz),
        k1 = h * (ux * hx + uy * hy + uz * hz),
        k2 = h * (vx * hx + vy * hy + vz * hz),
        bend = acos(max(-1, min(1, (k0 - k1 * cos(a) - k2 * sin(a)) / L2))),
        pull = (PULL * smooth((bend - EASY) / (HARD - EASY))) / L2;
      if (pull) a = max(a, atan2(-pull * k2, 1 - pull * k1));
    }
    const X = (a) =>
        at[0] +
        along * (dx * side.x + dy * side.y + dz * side.z) +
        h * cos(a) * (ux * side.x + uy * side.y + uz * side.z) +
        h * sin(a) * (vx * side.x + vy * side.y + vz * side.z),
      Z = (a) =>
        at[1] +
        along * (dx * front.x + dy * front.y + dz * front.z) +
        h * cos(a) * (ux * front.x + uy * front.y + uz * front.z) +
        h * sin(a) * (vx * front.x + vy * front.y + vz * front.z),
      free = (a) => hypot(X(a) / TRUNK.wide, Z(a) / TRUNK.deep) >= 1;
    if (!free(a)) {
      let lo = a,
        hi = 1.7;
      for (let i = 0; i < 26; i++) {
        const m = (lo + hi) / 2;
        if (free(m)) hi = m;
        else lo = m;
      }
      a = hi;
    }
    this.swing = a;
    const c = h * cos(a),
      s = h * sin(a);
    return E.set(
      S.x + dx * along + ux * c + vx * s,
      S.y + dy * along + uy * c + vy * s,
      S.z + dz * along + uz * c + vz * s,
    );
  }
}
