// Solids for detailed parts. Everything here is in millimetres; Kit turns it into metres.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
const V = THREE.Vector3,
  M = THREE.Matrix4;

// Where to put a part: position, then turns about x, y and z.
export const put = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
  new M().compose(
    new V(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "ZYX")),
    new V(1, 1, 1),
  );

// The button of a tuning machine. It turns about its shaft, which is the z axis
// of `place` (mm). `side` is 1 above the bass strings and -1 below the treble.
export class Peg {
  constructor(mesh, place, rest, side) {
    this.mesh = mesh;
    this.side = side;
    this.rest = rest;
    mesh.geometry.scale(0.001, 0.001, 0.001);
    place.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.position.multiplyScalar(0.001);
    this.still = mesh.quaternion.clone();
    this.turn(0);
  }
  // In radians. Up in pitch is up in angle: the face you see moves towards the
  // tip of the headstock, on either side.
  turn(angle) {
    this.angle = angle;
    this.mesh.quaternion
      .copy(this.still)
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new V(0, 0, 1),
          this.rest + angle * this.side,
        ),
      );
  }
}

// Collects parts and builds one mesh per material, so detail costs few draw calls.
export class Kit {
  parts = new Map();
  add(material, geometry, place) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone(),
      n = g.attributes.position.count;
    for (const name of Object.keys(g.attributes))
      if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv)
      g.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(n * 2), 2),
      );
    g.clearGroups();
    if (place) g.applyMatrix4(place);
    if (!this.parts.has(material)) this.parts.set(material, []);
    this.parts.get(material).push(g);
    return this;
  }
  build(parent) {
    for (const [material, list] of this.parts) {
      const g = mergeGeometries(list);
      list.forEach((o) => o.dispose());
      g.scale(0.001, 0.001, 0.001);
      parent.add(new THREE.Mesh(g, material));
    }
    this.parts.clear();
    return parent;
  }
}

function solid(pos, nor, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/* ---- outlines ---- */
// A curve through the points, as a list no coarser than `step`.
export function curve(points, step = 2, closed = false) {
  const c = new THREE.CatmullRomCurve3(
    points.map(([x, y]) => new V(x, y, 0)),
    closed,
    "centripetal",
  );
  const n = Math.max(2, Math.ceil(c.getLength() / step));
  c.arcLengthDivisions = Math.max(200, n * 4);
  c.updateArcLengths();
  const list = c.getSpacedPoints(n).map((p) => [p.x, p.y]);
  if (closed) list.pop();
  return list;
}
export function line([x0, y0], [x1, y1], step = 6) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
  return Array.from({ length: n + 1 }, (_, i) => [
    x0 + ((x1 - x0) * i) / n,
    y0 + ((y1 - y0) * i) / n,
  ]);
}
// Joins runs end to end and drops repeated points.
export function join(...runs) {
  const out = [];
  for (const p of runs.flat()) {
    const q = out.at(-1);
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
  }
  const [a, b] = [out[0], out.at(-1)];
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3) out.pop();
  return out;
}
// A polygon with an arc of radius r at each corner [x, y, r].
export function corners(list, seg = 6) {
  const out = [],
    n = list.length;
  list.forEach(([x, y, r = 0], i) => {
    const [ax, ay] = list[(i + n - 1) % n],
      [bx, by] = list[(i + 1) % n],
      la = Math.hypot(ax - x, ay - y),
      lb = Math.hypot(bx - x, by - y),
      u = [(ax - x) / la, (ay - y) / la],
      v = [(bx - x) / lb, (by - y) / lb],
      half =
        Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2,
      cut = r / Math.tan(half);
    if (!r) return out.push([x, y]);
    const m = [u[0] + v[0], u[1] + v[1]],
      l = Math.hypot(...m),
      c = [
        x + ((m[0] / l) * r) / Math.sin(half),
        y + ((m[1] / l) * r) / Math.sin(half),
      ],
      p = [x + u[0] * cut - c[0], y + u[1] * cut - c[1]],
      q = [x + v[0] * cut - c[0], y + v[1] * cut - c[1]],
      a = Math.atan2(p[1], p[0]);
    let turn = Math.atan2(q[1], q[0]) - a;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    for (let k = 0; k <= seg; k++) {
      const t = a + (turn * k) / seg;
      out.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
    }
  });
  return join(out);
}
export const plate = (x0, y0, x1, y1, r, seg = 8) =>
  corners(
    [
      [x0, y0, r],
      [x1, y0, r],
      [x1, y1, r],
      [x0, y1, r],
    ],
    seg,
  );
export const ring = (r, n = 32, x = 0, y = 0) =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * 2 * Math.PI;
    return [x + r * Math.cos(t), y + r * Math.sin(t)];
  });
const area = (p) =>
  p.reduce((a, [x, y], i) => {
    const [u, v] = p[(i + 1) % p.length];
    return a + x * v - u * y;
  }, 0) / 2;
const ccw = (p) => (area(p) < 0 ? [...p].reverse() : p);

// Outward normals of an outline that runs counter-clockwise. `k` is how much
// further a corner has to move for its sides to move by one.
function normals(p, open) {
  const n = p.length,
    side = (a, b) => {
      const x = b[0] - a[0],
        y = b[1] - a[1],
        l = Math.hypot(x, y) || 1;
      return [y / l, -x / l];
    };
  return p.map((q, i) => {
    const a = open && !i ? null : side(p[(i + n - 1) % n], q),
      b = open && i === n - 1 ? null : side(q, p[(i + 1) % n]),
      [x, y] = [(a || b)[0] + (b || a)[0], (a || b)[1] + (b || a)[1]],
      l = Math.hypot(x, y) || 1,
      u = [x / l, y / l];
    // The ends of an open outline slide along the straight cut between them.
    if (!a || !b)
      return {
        x: 0,
        y: Math.sign(u[1]) || 1,
        k: 1 / Math.max(0.35, Math.abs(u[1])),
      };
    return {
      x: u[0],
      y: u[1],
      k: 1 / Math.max(0.35, u[0] * a[0] + u[1] * a[1]),
    };
  });
}
// The outline moved inwards by `d`.
export const inset = (p, d, open) => {
  const q = ccw(p);
  return normals(q, open).map((n, i) => [
    q[i][0] - n.x * n.k * d,
    q[i][1] - n.y * n.k * d,
  ]);
};

const within = (p, x, y) => {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (
      p[i][1] > y !== p[j][1] > y &&
      x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]
    )
      inside = !inside;
  return inside;
};
// Square cells well inside an outline, and the loops around them.
function lattice(outer, holes, g) {
  const near = (x, y) => {
      for (const p of [outer, ...holes])
        for (let i = 0; i < p.length; i++) {
          const [ax, ay] = p[i],
            [bx, by] = p[(i + 1) % p.length],
            [dx, dy] = [bx - ax, by - ay],
            t = Math.max(
              0,
              Math.min(
                1,
                ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1),
              ),
            );
          if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < g * 0.4)
            return true;
        }
      return false;
    },
    xs = outer.map((p) => p[0]),
    ys = outer.map((p) => p[1]),
    [x0, y0] = [Math.min(...xs) + g * 0.37, Math.min(...ys) + g * 0.41],
    [w, h] = [
      Math.ceil((Math.max(...xs) - x0) / g),
      Math.ceil((Math.max(...ys) - y0) / g),
    ],
    ok = [];
  for (let j = 0; j <= h; j++)
    for (let i = 0; i <= w; i++) {
      const [x, y] = [x0 + i * g, y0 + j * g];
      ok.push(
        within(outer, x, y) &&
          !holes.some((q) => within(q, x, y)) &&
          !near(x, y),
      );
    }
  const node = (i, j) => ok[j * (w + 1) + i],
    full = new Set();
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (node(i, j) && node(i + 1, j) && node(i, j + 1) && node(i + 1, j + 1))
        full.add(j * w + i);
  const has = (i, j) =>
    i >= 0 && j >= 0 && i < w && j < h && full.has(j * w + i);
  // Cells that meet only at a corner would make the loops cross themselves.
  for (let again = true; again;) {
    again = false;
    for (let j = 1; j < h; j++)
      for (let i = 1; i < w; i++) {
        const [a, b, c, d] = [
          has(i - 1, j - 1),
          has(i, j - 1),
          has(i - 1, j),
          has(i, j),
        ];
        if ((a && d && !b && !c) || (b && c && !a && !d)) {
          full.delete(a ? (j - 1) * w + i - 1 : (j - 1) * w + i);
          again = true;
        }
      }
  }
  const P = (i, j) => [x0 + i * g, y0 + j * g],
    quads = [],
    next = new Map();
  for (const c of full) {
    const i = c % w,
      j = (c - i) / w;
    quads.push([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]);
    for (const [skip, a, b] of [
      [has(i, j - 1), [i, j], [i + 1, j]],
      [has(i + 1, j), [i + 1, j], [i + 1, j + 1]],
      [has(i, j + 1), [i + 1, j + 1], [i, j + 1]],
      [has(i - 1, j), [i, j + 1], [i, j]],
    ])
      if (!skip) next.set(a.join(), b);
  }
  const loops = [];
  while (next.size) {
    const loop = [];
    let k = next.keys().next().value;
    while (next.has(k)) {
      const b = next.get(k);
      next.delete(k);
      loop.push(P(...b));
      k = b.join();
    }
    loops.push(loop);
  }
  return { quads, loops };
}

/* ---- surfaces ---- */
// A face inside an outline, its rounded edge, and the wall down to `base`.
// `z`, `r` and `base` are numbers or functions of (x, y), so the face can be
// carved and the edge can get tighter where the wood gets thinner. Heights and
// normals come from the function itself, which keeps reflections smooth.
export function cap(outline, o) {
  const {
      base,
      r = 0,
      steps = 7,
      down = false,
      open = false,
      holes = [],
      tile = 100,
      bend = 0.07,
      grid = 0,
    } = o,
    fn = (v) => (typeof v === "function" ? v : () => v),
    z = fn(o.z),
    rad = fn(r),
    foot = base == null ? null : fn(base),
    p = ccw(outline),
    N = normals(p, open),
    n = p.length,
    sign = down ? -1 : 1,
    pos = [],
    nor = [],
    uv = [],
    idx = [];
  const lean = (x, y) => {
    const e = 0.04,
      a = (z(x - e, y) - z(x + e, y)) / (2 * e),
      b = (z(x, y - e) - z(x, y + e)) / (2 * e),
      l = Math.hypot(a, b, 1);
    return [(a / l) * sign, (b / l) * sign, sign / l];
  };
  const vert = (x, y, h, m, u, v) => {
    pos.push(x, y, h);
    nor.push(...m);
    uv.push(u / tile, v / tile);
    return pos.length / 3 - 1;
  };
  const tri = (a, b, c) => (down ? idx.push(a, c, b) : idx.push(a, b, c));
  // Edge rings from the flat of the face outwards
  const rs = p.map(([x, y]) => rad(x, y)),
    flat = p.map(([x, y], i) => [
      x - N[i].x * N[i].k * rs[i],
      y - N[i].y * N[i].k * rs[i],
    ]),
    rings = [];
  for (let k = 0; k <= steps; k++) {
    const a = ((Math.PI / 2) * k) / steps,
      c = Math.sin(a), // how far out
      s = Math.cos(a);
    rings.push(
      p.map((q, i) => {
        const m = N[i],
          d = rs[i] * (1 - c),
          x = q[0] - m.x * m.k * d,
          y = q[1] - m.y * m.k * d,
          t = lean(x, y),
          v = [m.x * c + t[0] * s, m.y * c + t[1] * s, t[2] * s],
          l = Math.hypot(...v) || 1,
          far = rs[i] * a;
        return vert(
          x,
          y,
          z(x, y) - sign * rs[i] * (1 - s),
          v.map((w) => w / l),
          flat[i][0] + m.x * far,
          flat[i][1] + m.y * far,
        );
      }),
    );
  }
  if (foot)
    rings.push(
      p.map((q, i) => {
        const h = foot(q[0], q[1], i),
          top = z(q[0], q[1]) - sign * rs[i],
          far = (rs[i] * Math.PI) / 2 + Math.abs(top - h);
        return vert(
          q[0],
          q[1],
          sign > 0 ? Math.min(h, top) : Math.max(h, top),
          [N[i].x, N[i].y, 0],
          flat[i][0] + N[i].x * far,
          flat[i][1] + N[i].y * far,
        );
      }),
    );
  // With no wall, the last ring has nothing to stand on.
  for (let k = 0; k < rings.length - 1; k++)
    for (let i = 0; i < (open ? n - 1 : n); i++) {
      const j = (i + 1) % n,
        [a, b, c, d] = [
          rings[k][i],
          rings[k][j],
          rings[k + 1][i],
          rings[k + 1][j],
        ];
      tri(a, c, d);
      tri(a, d, b);
    }
  /* The face: an even grid inside, stitched to the outline. Where the surface
     bends a lot across a triangle, that triangle is split. */
  const pts = [],
    ids = [],
    slopes = [];
  const at = (x, y, id) => {
      pts.push([x, y]);
      ids.push(id);
      slopes.push(lean(x, y));
      return pts.length - 1;
    },
    fresh = (x, y) => at(x, y, vert(x, y, z(x, y), lean(x, y), x, y));
  const loop = flat.map(([x, y], i) => at(x, y, rings[0][i])),
    inner = holes.map((h) =>
      ccw(h)
        .reverse()
        .map(([x, y]) => fresh(x, y)),
    ),
    vec = (l) => l.map((i) => new THREE.Vector2(...pts[i])),
    fill = (outer, gaps) => {
      const all = [...outer, ...gaps.flat()];
      return THREE.ShapeUtils.triangulateShape(vec(outer), gaps.map(vec)).map(
        (f) => f.map((i) => all[i]),
      );
    },
    cells = grid ? lattice(flat, holes, grid) : { quads: [], loops: [] },
    knots = new Map(),
    knot = ([x, y]) => {
      const key = x.toFixed(3) + "," + y.toFixed(3);
      if (!knots.has(key)) knots.set(key, fresh(x, y));
      return knots.get(key);
    };
  let faces = [];
  for (const q of cells.quads) {
    const [a, b, c, d] = q.map(knot);
    faces.push([a, b, c], [a, c, d]);
  }
  const loops = cells.loops.map((l) => ({ ring: l, ids: l.map(knot) })),
    islands = loops.filter((l) => area(l.ring) > 0),
    ponds = loops.filter((l) => area(l.ring) < 0),
    homes = ponds.map(() => []),
    out = [];
  holes.forEach((h, i) => {
    const k = ponds.findIndex((l) => within(l.ring, ...h[0]));
    (k < 0 ? out : homes[k]).push(inner[i]);
  });
  faces.push(
    ...fill(loop, [...islands.map((l) => [...l.ids].reverse()), ...out]),
  );
  ponds.forEach((l, i) => faces.push(...fill([...l.ids].reverse(), homes[i])));
  const cut = new Map(),
    split = (i, j) => {
      const key = i < j ? i * 1e6 + j : j * 1e6 + i;
      if (cut.has(key)) return cut.get(key);
      const [a, b] = [pts[i], pts[j]],
        l = Math.hypot(a[0] - b[0], a[1] - b[1]);
      let yes = false;
      if (l > 1.2)
        for (const t of [0.25, 0.5, 0.75, 1]) {
          const A = slopes[i],
            m =
              t === 1
                ? slopes[j]
                : lean(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
          if (Math.hypot(m[0] - A[0], m[1] - A[1], m[2] - A[2]) > bend)
            yes = true;
        }
      const id = yes ? fresh((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) : -1;
      cut.set(key, id);
      return id;
    };
  // The outline itself is fine enough; splitting it would leave cracks.
  const fence = (l) =>
    l.forEach((a, i) => {
      if (open && l === loop && i === l.length - 1) return;
      const b = l[(i + 1) % l.length];
      cut.set(a < b ? a * 1e6 + b : b * 1e6 + a, -1);
    });
  fence(loop);
  inner.forEach(fence);
  for (let pass = 0; pass < 9; pass++) {
    const next = [];
    let more = false;
    for (const [a, b, c] of faces) {
      const e = [split(a, b), split(b, c), split(c, a)],
        v = [a, b, c],
        some = e.filter((i) => i >= 0).length;
      if (!some) {
        next.push([a, b, c]);
        continue;
      }
      more = true;
      if (some === 3)
        next.push([a, e[0], e[2]], [e[0], b, e[1]], [e[2], e[1], c], e);
      else if (some === 1) {
        const k = e.findIndex((i) => i >= 0),
          [p0, p1, p2] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]];
        next.push([p0, e[k], p2], [e[k], p1, p2]);
      } else {
        const k = e.findIndex((i) => i < 0), // the side left whole
          [p0, p1, p2] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]],
          m = e[(k + 1) % 3],
          q = e[(k + 2) % 3];
        next.push([m, p2, q], [p0, p1, m], [p0, m, q]);
      }
    }
    faces = next;
    if (!more) break;
  }
  for (const f of faces) tri(...f.map((i) => ids[i]));
  return solid(pos, nor, uv, idx);
}

// Straight strips between copies of an outline, each [inset, height]. Used for
// bevels, where every ply shows as its own band.
export function band(outline, [d0, z0], [d1, z1]) {
  const a = inset(outline, d0),
    b = inset(outline, d1),
    N = normals(ccw(outline)),
    n = a.length,
    l = Math.hypot(d1 - d0, z1 - z0),
    [out, up] = [(z1 - z0) / l, (d1 - d0) / l],
    pos = [],
    nor = [],
    uv = [],
    idx = [];
  for (let i = 0; i < n; i++) {
    pos.push(...a[i], z0, ...b[i], z1);
    for (let k = 0; k < 2; k++) nor.push(N[i].x * out, N[i].y * out, up);
    uv.push(a[i][0] / 100, a[i][1] / 100, b[i][0] / 100, b[i][1] / 100);
    const [p, q] = [2 * i, 2 * ((i + 1) % n)];
    idx.push(p, q, q + 1, p, q + 1, p + 1);
  }
  return solid(pos, nor, uv, idx);
}

// Turned on a lathe about z. Each run is a smooth stretch of [radius, height],
// from the outside up and in; corners fall between runs.
export function lathe(runs, seg = 28, ribs = 0, deep = 0) {
  const pos = [],
    nor = [],
    uv = [],
    idx = [];
  for (const run of runs) {
    const start = pos.length / 3,
      list = run.filter(
        (p, i) =>
          !i || Math.hypot(p[0] - run[i - 1][0], p[1] - run[i - 1][1]) > 1e-6,
      );
    list.forEach(([r, h], i) => {
      const a = list[Math.max(0, i - 1)],
        b = list[Math.min(list.length - 1, i + 1)],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        nr = (b[1] - a[1]) / l,
        nz = -(b[0] - a[0]) / l;
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * 2 * Math.PI,
          q = ribs && r > 0 ? r - deep * (0.5 - 0.5 * Math.cos(t * ribs)) : r;
        pos.push(q * Math.cos(t), q * Math.sin(t), h);
        // The slope of the ribs shows as shading on the side of the part.
        const w = ribs
            ? (deep * ribs * Math.sin(t * ribs)) / (2 * (r || 1))
            : 0,
          m = Math.hypot(nr, nr * w, nz) || 1;
        nor.push(
          (nr * (Math.cos(t) - w * Math.sin(t))) / m,
          (nr * (Math.sin(t) + w * Math.cos(t))) / m,
          nz / m,
        );
        uv.push(k / seg, i / Math.max(1, list.length - 1));
      }
    });
    for (let i = 0; i < list.length - 1; i++)
      for (let k = 0; k < seg; k++) {
        const a = start + i * (seg + 1) + k,
          b = a + seg + 1;
        idx.push(a, a + 1, b + 1, a, b + 1, b);
      }
  }
  return solid(pos, nor, uv, idx);
}

// A skin over cross-sections with the same number of points, all given in the
// same turning direction. Normals are smooth.
export function loft(sections, tile = 100, flip = false) {
  const m = sections[0].length,
    pos = sections.flat(2),
    uv = [],
    idx = [];
  for (const s of sections)
    for (const [x, y, z] of s) uv.push(x / tile, (y + 0.35 * z) / tile);
  for (let i = 0; i < sections.length - 1; i++)
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j,
        b = a + m;
      if (flip) idx.push(a, b, a + 1, b, b + 1, a + 1);
      else idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = solid(pos, new Array(pos.length).fill(0), uv, idx);
  g.computeVertexNormals();
  return g;
}

export function tube(points, r, seg = 8, step = 1.5, curved = true) {
  const v = points.map((p) => new V(...p));
  let c;
  if (curved) c = new THREE.CatmullRomCurve3(v, false, "centripetal");
  else {
    c = new THREE.CurvePath();
    for (let i = 1; i < v.length; i++)
      c.add(new THREE.LineCurve3(v[i - 1], v[i]));
  }
  return new THREE.TubeGeometry(
    c,
    Math.max(1, Math.ceil(c.getLength() / step)),
    r,
    seg,
  );
}
export const block = (w, h, d) => new THREE.BoxGeometry(w, h, d);
