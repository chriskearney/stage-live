// Shared tools for building the instruments: curves, painted textures and simple solids.
import * as THREE from "three";

export const FRET_H = 0.0012,
  BOARD_R = 0.254;
export const mm = (v) => v / 1000;
export const boardZ = (y) => -(y * y) / (2 * BOARD_R); // cambered board
export const smooth = (pts, closed, k) =>
  new THREE.CatmullRomCurve3(
    pts.map((p) => new THREE.Vector3(p[0] / 1000, p[1] / 1000, 0)),
    closed,
    "centripetal",
  )
    .getPoints(k)
    .map((v) => new THREE.Vector2(v.x, v.y));

export function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// Painted once and shared by every guitar the page builds.
const painted = new Map();
export const paintOnce = (name, make) => {
  if (!painted.has(name)) painted.set(name, make());
  return painted.get(name);
};
export const dice = (seed) => () =>
  (seed = (seed * 16807) % 2147483647) / 2147483647;
// Smooth noise on a small wrapping grid, 0 to 1.
export function noise(seed, size = 64) {
  const r = dice(seed),
    a = Float32Array.from({ length: size * size }, r),
    ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = ease(x - i),
      v = ease(y - j),
      at = (p, q) =>
        a[(((q % size) + size) % size) * size + (((p % size) + size) % size)];
    return (
      (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) +
      (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    );
  };
}
export function grain(g, w, h, base, dark, n, along = true, seed = 7) {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    g.strokeStyle = dark;
    g.globalAlpha = 0.03 + r() * 0.13;
    g.lineWidth = 0.5 + r() * 2.2;
    g.beginPath();
    const y = r() * h,
      a = r() * 9,
      f = 1 + r() * 3;
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += 24)
      g.lineTo(x, y + Math.sin((x / w) * f * 6.28 + i) * a);
    g.stroke();
  }
  g.globalAlpha = 1;
}
export function planarUV(geo, x0, y0, w, h) {
  const p = geo.attributes.position,
    uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[2 * i] = (p.getX(i) - x0) / w;
    uv[2 * i + 1] = (p.getY(i) - y0) / h;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}
// ExtrudeGeometry shades each facet flat, which breaks up the reflections in a
// lacquered edge. Give the rounded rim the normals of a true quarter circle.
export function roundRim(geo, depth, bevel) {
  const p = geo.attributes.position,
    n = geo.attributes.normal,
    { start, count } = geo.groups.find((g) => g.materialIndex === 1),
    out = new Map(),
    key = (i) =>
      Math.round(p.getX(i) * 1e6) + "," + Math.round(p.getY(i) * 1e6);
  for (let i = start; i < start + count; i++) {
    const k = key(i),
      o = out.get(k) || [0, 0];
    o[0] += n.getX(i);
    o[1] += n.getY(i);
    out.set(k, o);
  }
  for (let i = start; i < start + count; i++) {
    const [x, y] = out.get(key(i)),
      l = Math.hypot(x, y) || 1,
      z = p.getZ(i),
      rise = z > depth ? (z - depth) / bevel : Math.min(0, z / bevel),
      up = Math.max(-1, Math.min(1, rise)),
      k = Math.sqrt(1 - up * up) / l;
    n.setXYZ(i, x * k, y * k, up);
  }
  return geo;
}
export const box = (w, h, d, m, x, y, z) => {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  return b;
};
export const cyl = (r, h, m, x, y, z, axis = "z", r2 = r, seg = 28) => {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, seg), m);
  if (axis === "z") c.rotation.x = Math.PI / 2;
  if (axis === "x") c.rotation.z = Math.PI / 2;
  c.position.set(x, y, z);
  return c;
};
export function roundedPlate(w, h, d, r, m, x, y, z) {
  const s = new THREE.Shape();
  const a = w / 2,
    b = h / 2;
  s.moveTo(-a + r, -b);
  s.lineTo(a - r, -b);
  s.absarc(a - r, -b + r, r, -Math.PI / 2, 0);
  s.lineTo(a, b - r);
  s.absarc(a - r, b - r, r, 0, Math.PI / 2);
  s.lineTo(-a + r, b);
  s.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI);
  s.lineTo(-a, -b + r);
  s.absarc(-a + r, -b + r, r, Math.PI, 1.5 * Math.PI);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: d,
    bevelEnabled: true,
    bevelSize: 0.0008,
    bevelThickness: 0.0008,
    bevelSegments: 3,
    curveSegments: 12,
  });
  const q = new THREE.Mesh(g, m);
  q.position.set(x, y, z);
  return q;
}

export const rosewood = () =>
  paintOnce("rosewood", () =>
    canvasTex(2048, 256, (c, w, h) => {
      grain(c, w, h, "#2e1a13", "#0b0403", 520);
      // open pores and a few redder streaks
      const r = dice(17);
      for (let i = 0; i < 2600; i++) {
        c.fillStyle = r() < 0.16 ? "#7a4227" : "#080302";
        c.globalAlpha = 0.1 + r() * 0.26;
        c.fillRect(r() * w, r() * h, 6 + r() * 38, 0.6 + r() * 0.9);
      }
      c.globalAlpha = 1;
    }),
  );
