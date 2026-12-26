// Where the wood is: how far a point lies from the surface of the neck and the
// body, negative inside. Metres, in the guitar's own axes.
import { boardZ } from "./craft.js";
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  // A palm is known by some of its points. This far off, those between them do
  // not go into the edge of the body either (m).
  OFF = 0.0025;

export class Wood {
  // `front` and `back` give the height of the body's faces at a point.
  constructor(neck, { outline, front, back, edge = 0.0127 }) {
    this.neck = neck;
    this.front = front;
    this.back = back;
    this.edge = edge;
    const P = 0.004,
      x0 = Math.min(...outline.map((p) => p.x)) - 0.06,
      y0 = Math.min(...outline.map((p) => p.y)) - 0.06,
      nx = Math.ceil((Math.max(...outline.map((p) => p.x)) + 0.06 - x0) / P),
      ny = Math.ceil((Math.max(...outline.map((p) => p.y)) + 0.06 - y0) / P),
      // Coarse enough to be quick, fine enough for a hand
      step = Math.max(1, Math.floor(outline.length / 130)),
      line = outline.filter((_, i) => i % step === 0),
      map = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * P,
          y = y0 + j * P;
        let best = 1,
          inside = false;
        for (let k = 0, l = line.length - 1; k < line.length; l = k++) {
          const a = line[k],
            b = line[l],
            ex = b.x - a.x,
            ey = b.y - a.y,
            wx = x - a.x,
            wy = y - a.y,
            t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0, 1),
            dx = wx - ex * t,
            dy = wy - ey * t;
          best = Math.min(best, dx * dx + dy * dy);
          if (a.y > y !== b.y > y && x < (ex * wy) / ey + a.x) inside = !inside;
        }
        map[j * nx + i] = Math.sqrt(best) * (inside ? -1 : 1);
      }
    this.map = { map, nx, ny, x0, y0, P };
  }
  // The neck: a cambered board, straight sides and a round back
  neckGap(x, y, z) {
    const n = this.neck,
      w = n.width(clamp(x, 0.16, n.scale)) / 2,
      d = n.depth(x),
      r = Math.min(w, d - 0.0065),
      a = Math.abs(y) - (w - r),
      b = r - d - z;
    if (b > 0) return a > 0 ? Math.hypot(a, b) - r : b - r;
    const side = a - r,
      top = z - boardZ(y);
    return side > 0 && top > 0 ? Math.hypot(side, top) : Math.max(side, top);
  }
  // How far the palm is in the way: it stays on the treble side of the neck and
  // under the strings. Points deep in the wood always go back to that side.
  palmIn(x, y, z) {
    const neck = this.neckIn(x, y, z);
    // Beside the body's outline there is nothing in the way.
    return x < 0.36 && this.rim(x, y) < OFF
      ? Math.max(neck, OFF - this.bodyGap(x, y, z))
      : neck;
  }
  neckIn(x, y, z) {
    const n = this.neck,
      w = n.width(clamp(x, 0.16, n.scale)) / 2,
      deep = Math.min(z + n.depth(x), 0.005 - z),
      aside = y + w;
    if (deep <= 0 || aside <= 0) return 0;
    const k = Math.min(1, deep / 0.006);
    return aside * k * k * (3 - 2 * k);
  }
  // Distance to the body's outline, seen from the front
  rim(x, y) {
    const { map, nx, ny, x0, y0, P } = this.map,
      u = clamp((x - x0) / P, 0, nx - 1.001),
      v = clamp((y - y0) / P, 0, ny - 1.001),
      i = u | 0,
      j = v | 0,
      s = u - i,
      t = v - j,
      k = j * nx + i;
    return (
      (map[k] * (1 - s) + map[k + 1] * s) * (1 - t) +
      (map[k + nx] * (1 - s) + map[k + nx + 1] * s) * t
    );
  }
  bodyGap(x, y, z) {
    const r = this.edge,
      a = this.rim(x, y) + r,
      b = Math.max(z - this.front(x, y), this.back(x, y) - z) + r;
    return (
      Math.min(Math.max(a, b), 0) +
      Math.hypot(Math.max(a, 0), Math.max(b, 0)) -
      r
    );
  }
  gap(x, y, z) {
    const n = this.neckGap(x, y, z);
    // The body is only near the high frets.
    return x < 0.36 ? Math.min(n, this.bodyGap(x, y, z)) : n;
  }
}
