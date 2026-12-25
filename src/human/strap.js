// The guitar strap: pulled tight from the front button over the shoulder and
// round the back to the other, resting on the shirt wherever it touches it.
import * as THREE from "three";
import { smooth } from "./timeline.js";
const V = THREE.Vector3,
  { min, max, abs, hypot, round } = Math,
  WIDE = 0.05,
  THICK = 0.0026,
  GAP = 0.0024, // between the middle of the leather and the shirt (m)
  PAST = 0.014, // how far the ends reach over their buttons
  TAB = 0.06, // over which they get narrow
  STEP = 0.0075,
  ACROSS = 7;

// The pieces of the shirt that matter: its front and back, which hang from the
// spine, and the sleeve on the strap's side. Three vertex numbers per triangle.
export function pieces(mesh) {
  const index = mesh.geometry.index.array,
    pos = mesh.geometry.attributes.position,
    up = [...Array(pos.count).keys()],
    top = (a) => {
      while (up[a] !== a) a = up[a] = up[up[a]];
      return a;
    },
    all = new Map(),
    p = new V();
  for (let i = 0; i < index.length; i += 3) {
    up[top(index[i])] = top(index[i + 1]);
    up[top(index[i + 1])] = top(index[i + 2]);
  }
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const o = all.get(top(i)) || { n: 0, x: 0, low: 9 };
    all.set(top(i), o);
    o.n++;
    o.x += p.x;
    o.low = min(o.low, p.y);
  }
  const those = (fits) =>
    index.filter((_, i) => {
      const o = all.get(top(index[i]));
      return fits(o.x / o.n, o.low);
    });
  return {
    trunk: those((x, low) => abs(x) < 0.08 && low > 0.8),
    sleeve: those((x, low) => x > 0.15 && low > 1.1),
  };
}
// Where those triangles are in the pose the skeleton has now, nine numbers each
export function posed(mesh, index) {
  const at = new Map(),
    p = new V(),
    out = new Float32Array(index.length * 3);
  index.forEach((i, k) => {
    let o = at.get(i);
    if (!o) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      at.set(i, (o = p.toArray()));
    }
    out.set(o, k * 3);
  });
  return out;
}

// The way a string takes from a to b when pulled tight over the body, in the
// plane through both and `over`
function taut(tris, a, b, over) {
  const x = b.clone().sub(a).normalize(),
    y = over.clone().sub(a),
    n = new V().crossVectors(x, y).normalize(),
    pts = [];
  y.crossVectors(n, x);
  const p = [new V(), new V(), new V()],
    q = new V(),
    flat = (v) => [q.copy(v).sub(a).dot(x), q.dot(y)];
  for (const T of tris)
    for (let i = 0; i < T.length; i += 9) {
      const d = p.map((v, k) =>
        v
          .fromArray(T, i + 3 * k)
          .sub(a)
          .dot(n),
      );
      for (const [j, k] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ])
        if (d[j] < 0 !== d[k] < 0)
          pts.push(
            [p[j].clone().lerp(p[k], d[j] / (d[j] - d[k]))].map((v) => [
              v.dot(x),
              v.dot(y),
            ])[0],
          );
    }
  const ends = [flat(a), flat(b)],
    // the outline of everything on the far side of the line between the buttons
    all = [...ends, ...pts.filter((v) => v[1] > 0.004)].sort(
      (u, v) => u[0] - v[0] || u[1] - v[1],
    ),
    turn = (o, u, v) =>
      (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0]),
    half = (list) => {
      const h = [];
      for (const v of list) {
        while (h.length > 1 && turn(h.at(-2), h.at(-1), v) <= 0) h.pop();
        h.push(v);
      }
      return h.slice(0, -1);
    },
    hull = [...half(all), ...half([...all].reverse())],
    from = hull.indexOf(ends[1]),
    way = [];
  // counter-clockwise from b over the shoulder to a
  for (let i = 0; i < hull.length; i++) {
    const v = hull[(from + i) % hull.length];
    way.unshift(a.clone().addScaledVector(x, v[0]).addScaledVector(y, v[1]));
    if (v === ends[0]) break;
  }
  return way;
}
// Evenly spaced points along a line of any points
function even(way, step) {
  const at = [0];
  for (let i = 1; i < way.length; i++)
    at.push(at[i - 1] + way[i].distanceTo(way[i - 1]));
  const long = at.at(-1),
    n = round(long / step);
  let k = 0;
  return [...Array(n + 1).keys()].map((i) => {
    const s = (i / n) * long;
    while (k < way.length - 2 && at[k + 1] < s) k++;
    return way[k]
      .clone()
      .lerp(way[k + 1], (s - at[k]) / max(1e-9, at[k + 1] - at[k]));
  });
}

// `tris`: the shirt in every pose it has to clear, `sleeves`: the same for the
// arm beside it, `ends`: from the front button to the back one, where the strap
// is held and the way out from the guitar there, `over`: a point on the
// shoulder. Gives points in rows across the strap, with the way out for each.
export function drape(tris, sleeves, ends, over) {
  const past = (a, b) => a.clone().add(a.clone().sub(b).setLength(PAST)),
    held = ends.map((e) => e.at),
    core = [
      ...taut(tris, held[0], held[1], over),
      ...held.slice(2).map((p) => p.clone()),
    ];
  core[0] = past(core[0], core[1]);
  core.push(past(core.pop(), core.at(-1)));
  const line = even(core, STEP);
  // corners of the outline are not corners of the strap
  for (let turn = 0; turn < 5; turn++)
    line.forEach((p, i) => {
      if (i && i < line.length - 1)
        p.lerp(
          line[i - 1]
            .clone()
            .add(line[i + 1])
            .multiplyScalar(0.5),
          0.5,
        );
    });
  let rows = lay(tris, ends, line);
  // An arm that reaches forward pushes it towards the neck.
  const away = aside(rows, sleeves);
  if (away.some(Boolean)) {
    line.forEach((p, i) => p.addScaledVector(rows[i].side, away[i]));
    rows = lay(tris, ends, line);
  }
  return rows;
}
// How far each row has to move sideways to be clear of the sleeve
function aside(rows, sleeves) {
  const dots = [],
    p = [new V(), new V(), new V()],
    o = new V(),
    n = rows.length;
  for (const T of sleeves)
    for (let i = 0; i < T.length; i += 9) {
      p.forEach((v, k) => v.fromArray(T, i + 3 * k));
      for (let a = 0; a <= 4; a++)
        for (let b = 0; a + b <= 4; b++)
          dots.push(
            new V()
              .addScaledVector(p[0], a / 4)
              .addScaledVector(p[1], b / 4)
              .addScaledVector(p[2], (4 - a - b) / 4),
          );
    }
  const need = rows.map(({ side, up, wide, at }, i) => {
      const c = at[(ACROSS - 1) / 2],
        t = new V().crossVectors(side, up),
        // `side` may point either way: the neck is where x is small
        to = side.x > 0 ? -1 : 1;
      let far = 0;
      for (const d of dots) {
        o.copy(d).sub(c);
        const h = o.dot(up),
          u = o.dot(side) * -to;
        if (abs(o.dot(t)) > 0.012 || h < -0.004 || h > 0.07) continue;
        // its edge has to end up on the near side of this point
        if (u > -wide / 2) far = max(far, wide / 2 + 0.004 - u);
      }
      return i > 6 && i < n - 6 ? min(far, 0.07) * to : 0;
    }),
    grow = need.map((v, i) =>
      need
        .slice(max(0, i - 5), i + 6)
        .reduce((a, b) => (abs(b) > abs(a) ? b : a), v),
    );
  for (let turn = 0; turn < 170; turn++)
    for (let i = 1; i < n - 1; i++) {
      const mean = (grow[i - 1] + grow[i + 1]) / 2;
      grow[i] = abs(mean) > abs(need[i]) ? mean : need[i];
    }
  return grow;
}
// Rows across the strap for a line along its middle
function lay(tris, ends, line) {
  const n = line.length,
    e1 = new V(),
    e2 = new V(),
    o = new V(),
    // the triangles near each point, with their normals
    near = line.map((p) => {
      const list = [];
      for (const T of tris)
        for (let i = 0; i < T.length; i += 9)
          if (
            hypot(T[i] - p.x, T[i + 1] - p.y, T[i + 2] - p.z) < 0.062 ||
            hypot(T[i + 3] - p.x, T[i + 4] - p.y, T[i + 5] - p.z) < 0.062
          ) {
            const a = new V().fromArray(T, i);
            e1.fromArray(T, i + 3).sub(a);
            e2.fromArray(T, i + 6).sub(a);
            list.push({
              ...{ a, u: e1.clone(), v: e2.clone() },
              n: new V().crossVectors(e1, e2),
            });
          }
      return list;
    }),
    // Out from the shirt where the strap lies on it
    out = line.map((p, i) => {
      const s = new V();
      let gap = 1;
      for (const t of near[i]) {
        const d = o.copy(t.a).sub(p).length();
        gap = min(gap, abs(o.dot(t.n) / (t.n.length() || 1)));
        s.addScaledVector(t.n, max(0, 1 - d / 0.05));
      }
      return near[i].length && gap < 0.012 && s.length() > 0
        ? s.normalize()
        : null;
    });
  // and out from the guitar where it is held
  ends.forEach((e, k) => {
    let i = k ? n - 1 : 0;
    if (k && k < ends.length - 1)
      line.forEach((p, j) => {
        if (p.distanceTo(e.at) < line[i].distanceTo(e.at)) i = j;
      });
    out[i] = e.out.clone();
    // (nothing of the shirt matters between two of these)
    if (k === ends.length - 1 && k > 1)
      for (let j = i - 1; j > 0 && line[j].distanceTo(ends[k - 1].at) > STEP;)
        out[j--] = null;
  });
  for (let i = 1, was = 0; i < n; i++)
    if (out[i]) {
      for (let j = was + 1; j < i; j++)
        out[j] = out[was]
          .clone()
          .lerp(out[i], smooth((j - was) / (i - was)))
          .normalize();
      was = i;
    }
  for (let turn = 0; turn < 12; turn++)
    out.forEach((v, i) => {
      if (i && i < n - 1)
        v.add(out[i - 1])
          .add(out[i + 1])
          .normalize();
    });
  const rows = line.map((p, i) => {
      const t = line[min(n - 1, i + 1)]
          .clone()
          .sub(line[max(0, i - 1)])
          .normalize(),
        up = out[i].clone().addScaledVector(t, -out[i].dot(t)).normalize(),
        side = new V().crossVectors(up, t),
        // narrow and round where it is buttoned on
        s = min(i, n - 1 - i) * STEP,
        end = 0.6 + 0.4 * smooth((s - PAST) / TAB),
        wide =
          WIDE * end * Math.sqrt(1 - max(0, 1 - s / (PAST * 0.95)) ** 2 * 0.86);
      return { p, up, side, wide };
    }),
    // How high the shirt stands under every point
    floor = rows.map(({ p, up, side, wide }, i) =>
      [...Array(ACROSS).keys()].map((j) => {
        const from = p
          .clone()
          .addScaledVector(side, wide * (j / (ACROSS - 1) - 0.5))
          .addScaledVector(up, 0.06);
        let best = -1;
        for (const { a, u, v } of near[i]) {
          // Möller and Trumbore, looking down from above
          e1.crossVectors(up, v).negate();
          const det = u.dot(e1);
          if (abs(det) < 1e-12) continue;
          const s = o.copy(from).sub(a),
            k = s.dot(e1) / det;
          if (k < 0 || k > 1) continue;
          e2.crossVectors(s, u);
          const m = -up.dot(e2) / det;
          if (m < 0 || k + m > 1) continue;
          const d = v.dot(e2) / det;
          if (d > 0 && d < 0.12) best = max(best, 0.06 - d);
        }
        return best + GAP;
      }),
    ),
    // Between two of these points it may stand as high as at the next ones.
    above = floor.map((r, i) =>
      r.map((_, j) =>
        max(
          ...[floor[i - 1] || r, r, floor[i + 1] || r].flatMap((q) =>
            q.slice(max(0, j - 1), j + 2),
          ),
        ),
      ),
    ),
    high = above.map((r) => r.map((h) => max(0, h)));
  // Tight along its length and stiff across it
  for (let turn = 0; turn < 90; turn++)
    for (let i = 1; i < n - 1; i++)
      for (let j = 0; j < ACROSS; j++) {
        const r = high[i],
          along = (high[i - 1][j] + high[i + 1][j]) / 2,
          across =
            ((r[j - 1] ?? 2 * r[j] - r[j + 1]) +
              (r[j + 1] ?? 2 * r[j] - r[j - 1])) /
            2;
        r[j] = max(above[i][j], 0.62 * along + 0.38 * across);
      }
  return rows.map(({ p, up, side, wide }, i) => ({
    ...{ up, side, wide },
    at: high[i].map((h, j) =>
      p
        .clone()
        .addScaledVector(side, wide * (j / (ACROSS - 1) - 0.5))
        .addScaledVector(up, h),
    ),
  }));
}

// Leather with a seam along both edges
function leather() {
  const W = 512,
    H = 128,
    make = (draw) => {
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const g = c.getContext("2d");
      let seed = 7;
      draw(g, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    },
    grain = (g, next, many, dark, light) => {
      for (let i = 0; i < many; i++) {
        g.fillStyle = next() < 0.5 ? dark : light;
        g.fillRect(next() * W, next() * H, 1 + next() * 5, 1 + next() * 1.6);
      }
    },
    seams = (g, color, wide) => {
      g.fillStyle = color;
      for (const y of [13, H - 13])
        for (let x = 0; x < W; x += 16)
          g.fillRect(x + 2, y - wide / 2, 10, wide);
    },
    map = make((g, next) => {
      const f = g.createLinearGradient(0, 0, 0, H);
      for (const [at, c] of [
        [0, "#26120a"],
        [0.07, "#4a2614"],
        [0.5, "#5a3019"],
        [0.93, "#4a2614"],
        [1, "#26120a"],
      ])
        f.addColorStop(at, c);
      g.fillStyle = f;
      g.fillRect(0, 0, W, H);
      grain(g, next, 5200, "#2a140a30", "#8a563220");
      seams(g, "#1c0d0780", 6);
      seams(g, "#c9ad86", 3);
    }),
    bump = make((g, next) => {
      g.fillStyle = "#808080";
      g.fillRect(0, 0, W, H);
      grain(g, next, 5200, "#50505070", "#b0b0b060");
      seams(g, "#303030", 7);
      seams(g, "#e0e0e0", 3);
    });
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({
    ...{ map, bumpMap: bump, bumpScale: 1.1, roughness: 0.62 },
    ...{ clearcoat: 0.12, clearcoatRoughness: 0.5 },
  });
}

export function strapMesh(rows) {
  const P = [],
    U = [],
    I = [],
    // one strip of quads, `pick(row)` giving its points across
    strip = (pick, flip) => {
      const base = P.length / 3,
        many = pick(rows[0], 0).length;
      rows.forEach((r, i) => {
        pick(r, i).forEach((v, j) => {
          P.push(v.x, v.y, v.z);
          U.push((i * STEP) / 0.2, many > 2 ? j / (many - 1) : 0.02);
          if (i === rows.length - 1 || j === many - 1) return;
          const a = base + i * many + j,
            b = a + many;
          I.push(
            ...(flip
              ? [a, b, a + 1, a + 1, b, b + 1]
              : [a, a + 1, b, a + 1, b + 1, b]),
          );
        });
      });
    },
    above = (r) => r.at.map((v) => v.clone().addScaledVector(r.up, THICK / 2)),
    below = (r) => r.at.map((v) => v.clone().addScaledVector(r.up, -THICK / 2));
  strip(above, false);
  strip(below, true);
  for (const [k, flip] of [
    [0, false],
    [ACROSS - 1, true],
  ])
    strip((r) => [below(r)[k], above(r)[k]], flip);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, leather());
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
