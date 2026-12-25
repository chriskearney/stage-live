// The headstocks of the acoustic (three pegs a side, tilted back) and of the
// bass (all in line, flat). In millimetres from the far edge of the nut.
import * as THREE from "three";
import { boardZ } from "./craft.js";
import {
  Kit,
  Peg,
  block,
  cap,
  curve,
  inset,
  join,
  lathe,
  loft,
  put,
} from "./shape.js";
const TURN = Math.PI / 2,
  NUT = 3.4, // how long the nut is
  ease = (t) => {
    const u = Math.max(0, Math.min(1, t));
    return u * u * (3 - 2 * u);
  },
  mix = (a, b, t) => a + (b - a) * t;

// A string winds on the side of the post that faces the other pegs, from the
// top down. `side` is 1 for pegs above the bass strings.
function winding(x, y, side, r, g, from, turns) {
  const list = [];
  for (let k = 0; k <= turns * 18; k++) {
    const a = side * (-TURN - 0.02 + (k / 18) * 2 * Math.PI);
    list.push([
      x + r * Math.cos(a),
      y + r * Math.sin(a),
      from - (g * 1.04 * k) / 18,
    ]);
  }
  return list;
}
const toMetres = (list, H) =>
  list.map((p) =>
    new THREE.Vector3(...p).applyMatrix4(H).multiplyScalar(0.001),
  );

/* ---- acoustic ---- */
const TILT = (14 * Math.PI) / 180,
  THICK = 15;
// Half the width along the headstock
const FLARE = [
  [0, 21.2],
  [7, 21.7],
  [15, 24],
  [24, 28.6],
  [33, 32.2],
  [44, 33.8],
  [90, 35.4],
  [140, 37.2],
  [168, 38.2],
];
export function folkHead(neck, { neckWood, steel, black, pearl }, board) {
  const kit = new Kit(),
    group = new THREE.Group(),
    wide = neck.nutW * 500 - 21.25, // more strings, more room
    H = put(neck.scale * 1000 + NUT, 0, -3.4, 0, TILT, 0),
    sideOf = curve(
      FLARE.map(([x, y]) => [x, y + wide]),
      2.5,
    ),
    tip = curve(
      [
        [168, 38.2 + wide],
        [173.5, 37.4 + wide],
        [177, 34 + wide],
        [179.2, 22],
        [180, 0],
        [179.2, -22],
        [177, -34 - wide],
        [173.5, -37.4 - wide],
        [168, -38.2 - wide],
      ],
      2,
    ),
    all = join([...sideOf.map(([x, y]) => [x, -y])], [...tip].reverse(), [
      ...[...sideOf].reverse(),
    ]),
    half = (x) => {
      const i = Math.max(
          1,
          sideOf.findIndex((p) => p[0] >= x),
        ),
        [a, b] = [sideOf[i - 1], sideOf[i]];
      return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
    };
  // Dark veneer inside a cream line, on the wood of the neck
  const cream = new THREE.MeshPhysicalMaterial({
      ...{ color: 0xe9ddc2, roughness: 0.4, clearcoat: 0.6 },
    }),
    veneer = new THREE.MeshPhysicalMaterial({
      ...{ map: board, roughness: 0.36, color: 0xd8c4b8 },
      ...{ clearcoat: 0.9, clearcoatRoughness: 0.12 },
    });
  kit
    .add(cream, cap(all, { z: 0, r: 0.7, base: -2 }), H)
    .add(veneer, cap(inset(all, 1.7), { z: 0.07, r: 0.05, base: -0.2 }), H)
    .add(neckWood, cap(all, { z: -2, base: -THICK }), H)
    .add(
      neckWood,
      cap(all, { z: -THICK, r: 1.4, base: -THICK + 3, down: true }),
      H,
    );
  // A small pearl diamond above the last pegs
  for (const [w, z] of [
    [6.4, 0.12],
    [2.2, 0.2],
  ])
    kit.add(
      w > 3 ? pearl : black,
      cap(
        [
          [154 - w * 1.5, 0],
          [154, -w],
          [154 + w * 1.5, 0],
          [154, w],
        ],
        { z, r: 0.03, base: 0 },
      ),
      H,
    );
  // The round back of the neck runs out into the flat back of the head.
  const rows = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16,
      u = 38 * t,
      e = ease(t),
      x = neck.scale * 1000 - 0.4 + (NUT + 0.4) * Math.min(1, t * 4) + u,
      w = half(Math.max(0.01, u)) - 0.35,
      top = mix(-5.5, -3.4 - 2 - u * Math.tan(TILT), ease(t * 2)),
      deep = mix(
        -20.5,
        -3.4 - THICK / Math.cos(TILT) - u * Math.tan(TILT) + 0.4,
        e,
      ),
      p = mix(0.82, 0.1, e),
      q = mix(0.86, 0.1, e);
    rows.push(
      Array.from({ length: 33 }, (_, j) => {
        const a = (Math.PI * j) / 32,
          c = Math.cos(a),
          s = Math.max(0, Math.sin(a));
        return [
          x,
          w * Math.sign(c) * Math.abs(c) ** p,
          top + (deep - top) * s ** q,
        ];
      }),
    );
  }
  kit.add(neckWood, loft(rows, 100));
  /* Pegs: the bass side from the nut is 6, 5, 4 and the treble side 1, 2, 3 */
  const n = neck.n,
    left = Math.ceil(n / 2),
    posts = [],
    runs = [],
    pegs = [];
  for (let s = 0; s < n; s++) {
    const side = s < left ? 1 : -1,
      row = side > 0 ? s : n - 1 - s,
      x = 43 + row * 38.5,
      y = side * (half(x) - 11.4),
      g = neck.gauge[s][1];
    kit
      .add(
        steel,
        lathe(
          [
            [
              [6.4, 0],
              [6.2, 0.9],
              [5.4, 1.5],
            ],
            [
              [5.4, 1.5],
              [3.6, 1.7],
            ],
            [
              [3.1, 1.5],
              [3.1, 3.2],
              [2.65, 4.4],
              [2.65, 7],
              [3.1, 8.2],
              [3.1, 10.2],
              [2.7, 10.8],
              [0, 11],
            ],
          ],
          26,
        ),
        H.clone().multiply(put(x, y, 0)),
      )
      .add(
        black,
        block(1.5, 5.6, 0.4),
        H.clone().multiply(put(x, y, 10.85, 0, 0, s * 1.9)),
      )
      .add(
        steel,
        cap(
          curve(
            [
              [-8, -7.5],
              [8, -7.5],
              [9, 0],
              [8, 7.5],
              [-8, 7.5],
              [-9, 0],
            ],
            2,
            true,
          ),
          { z: -THICK - 9, r: 2.4, steps: 4, base: -THICK, down: true },
        ),
        H.clone().multiply(put(x, y, 0)),
      );
    const shaft = H.clone().multiply(
      put(x, y + side * 5, -THICK - 4.6, 0, TURN, side * TURN),
    );
    kit.add(
      steel,
      lathe(
        [
          [
            [2.9, 2],
            [2.9, 7],
            [2, 8.4],
            [2, 11.5],
            [2.9, 13.2],
          ],
        ],
        18,
      ),
      shaft,
    );
    const button = new THREE.SphereGeometry(1, 28, 18);
    button.scale(8.6, 3.2, 6.9);
    pegs[s] = new Peg(
      new THREE.Mesh(button, steel),
      shaft.clone().multiply(put(0, 0, 19.4)),
      ...[[0.5, -0.4, 0.2, -0.6, 0.35, -0.15, 0.6][s] ?? 0, side],
    );
    group.add(pegs[s].mesh);
    const list = winding(x, y, side, 2.68 + g / 2, g, 6.6, s < 2 ? 1.9 : 2.7);
    runs[s] = toMetres(list, H);
    posts[s] = toMetres([[x, y, 6]], H)[0];
  }
  kit.build(group);
  return {
    ...{ group, posts, runs, pegs },
    end: [toMetres([[180, 0, 0]], H)[0].x, -(half(160) + 1) / 1000],
  };
}

/* ---- bass ---- */
const FACE = -10.5,
  BACK = -25.5;
// A flat key with three round leaves, standing on its shaft
function clover() {
  const leaf = (x, y, r, from, to) =>
      Array.from({ length: 15 }, (_, i) => {
        const a = mix(from, to, i / 14);
        return [x + r * Math.cos(a), y + r * Math.sin(a)];
      }),
    outline = join(
      [
        [3, 0],
        [4.2, 2.6],
      ],
      leaf(8.4, 8.6, 6.1, -2.2, 1.15),
      leaf(0, 17, 6.3, -0.42, Math.PI + 0.42),
      leaf(-8.4, 8.6, 6.1, Math.PI - 1.15, Math.PI + 2.2),
      [
        [-4.2, 2.6],
        [-3, 0],
      ],
    ),
    half = (down) =>
      cap(outline, {
        ...{ z: down ? -1.7 : 1.7, r: 1.1, steps: 4, base: 0, down },
      });
  return new Kit().add(null, half(false)).add(null, half(true)).parts.get(null);
}
export function bassHead(neck, { neckWood, steel, black }) {
  const kit = new Kit(),
    group = new THREE.Group(),
    n = neck.n,
    h = neck.nutW * 500,
    x0 = neck.scale * 1000 + NUT,
    long = 43.5 * (n - 4), // a fifth string makes it longer
    H = put(x0, 0, 0),
    [sx, sy] = [43.5, -10.7],
    low = h - 19.1,
    post = (s) => [41 + sx * s, 23 + low + sy * s],
    edge = (s) => {
      const [x, y] = post(s);
      return [x, y + 17.5];
    },
    [ax, ay] = edge(0),
    [bx, by] = edge(n - 1),
    treble = curve(
      [
        [0, -h],
        [12, -h - 0.8],
        [27, -h - 7.6],
        [44, -h - 17.8],
        [62, -h - 22.6],
        [82, -h - 19],
        [110, -h - 11.5],
        [146 + long * 0.6, -h - 7.4],
        [178 + long, -h - 9.5],
        [200 + long, -h - 15],
        [215 + long, -h - 14.6],
        [225 + long, -h - 4],
        [225 + long, -h + 9],
        [215 + long, by - 15],
        [bx + 26, by - 6.3],
      ],
      2.4,
    ),
    bass = curve(
      [
        [bx + 26, by - 6.3],
        [bx, by],
        [(ax + bx) / 2, (ay + by) / 2],
        [ax + 6, ay - 0.8],
        [ax - 7, ay + 0.8],
        [ax - 17, ay - 5],
        [ax - 27, h + 4],
        [6, h + 0.8],
        [0, h],
      ],
      2.4,
    ),
    all = join(treble, bass),
    ramp = (x, y) =>
      Math.min(
        boardZ(y / 1000) * 1000 - 0.12,
        mix(
          -0.4,
          FACE,
          Math.sin(Math.min(1, Math.max(0, x / 23)) * TURN) ** 1.5,
        ),
      );
  kit
    .add(
      neckWood,
      cap(all, {
        ...{ z: ramp, r: (x) => 0.3 + 1.3 * ease(x / 20) },
        ...{ base: -18, open: true, grid: 4 },
      }),
      H,
    )
    .add(
      neckWood,
      cap(all, { z: BACK, r: 2, base: -17, open: true, down: true }),
      H,
    );
  const posts = [],
    runs = [],
    pegs = [];
  for (let s = 0; s < n; s++) {
    const [x, y] = post(s),
      g = neck.gauge[s][1];
    kit
      .add(
        steel,
        lathe(
          [
            [
              [8.6, 0],
              [8.4, 1.1],
              [7.2, 1.9],
            ],
            [
              [7.2, 1.9],
              [5.2, 2],
            ],
            [
              [4.9, 1.8],
              [4.9, 4.6],
              [4.2, 6],
              [4.2, 10.4],
              [4.9, 11.8],
              [4.9, 14.6],
              [4.4, 15.2],
            ],
            [
              [4.4, 15.2],
              [0, 15.2],
            ],
          ],
          30,
        ),
        put(x0 + x, y, FACE),
      )
      .add(
        black,
        block(2.7, 8.6, 0.4),
        put(x0 + x, y, FACE + 15.05, 0, 0, s * 2.3 + 0.4),
      )
      .add(
        steel,
        cap(
          curve(
            [
              [-17, -11],
              [17, -11],
              [21, 0],
              [17, 11],
              [-17, 11],
              [-21, 0],
            ],
            3,
            true,
          ),
          { z: BACK - 1.6, r: 0.6, steps: 3, base: BACK, down: true },
        ),
        put(x0 + x, y, 0, 0, 0, Math.atan2(sy, sx)),
      );
    const shaft = put(
      ...[x0 + x + 3, y + 12, BACK - 6],
      ...[0, TURN, TURN + Math.atan2(sy, sx)],
    );
    kit.add(
      steel,
      lathe(
        [
          [
            [3.6, -10],
            [3.6, 6],
            [2.9, 7],
            [2.9, 20],
          ],
        ],
        20,
      ),
      shaft,
    );
    const parts = new Kit();
    for (const g of clover()) parts.add(steel, g);
    const button = parts.build(new THREE.Group()).children[0];
    // Kit made metres of it; Peg wants the leaves in the plane of the shaft.
    button.geometry.rotateX(TURN).scale(1000, 1000, 1000);
    pegs[s] = new Peg(
      button,
      shaft.clone().multiply(put(0, 0, 18)),
      ...[[1.2, 0.8, 1.45, 1, 1.3][s] ?? 1, 1],
    );
    group.add(pegs[s].mesh);
    const list = winding(
      ...[x0 + x, y, 1, 4.25 + g / 2, g],
      ...[FACE + 9.2, s < 2 ? 1.8 : 2.4],
    );
    // The two thinnest strings pass under a round button.
    const held = s >= n - 2;
    if (held) {
      const start = [
          neck.scale * 1000 + NUT,
          neck.stringY(s, neck.scale) * 1000,
        ],
        [px, py] = list[0],
        X = x0 + 58;
      list.unshift([
        X,
        start[1] + ((py - start[1]) * (X - start[0])) / (px - start[0]),
        FACE + 5.2 - g / 2,
      ]);
    }
    runs[s] = toMetres(list, new THREE.Matrix4());
    posts[s] = new THREE.Vector3(x0 + x, y, FACE + 8).multiplyScalar(0.001);
  }
  const between =
    (neck.stringY(n - 1, neck.scale) + neck.stringY(n - 2, neck.scale)) * 500;
  kit.add(
    steel,
    lathe(
      [
        [
          [3, 0],
          [3, 5],
        ],
        [
          [3, 5.1],
          [6.6, 5.2],
          [7, 5.9],
          [6.6, 6.8],
          [4.6, 7.3],
        ],
        [
          [4.6, 7.3],
          [0, 7.3],
        ],
      ],
      26,
    ),
    put(x0 + 58, between, FACE),
  );
  kit.build(group);
  return {
    ...{ group, posts, runs, pegs },
    end: [(x0 + 226 + long) / 1000, (-h - 22.6) / 1000],
  };
}
