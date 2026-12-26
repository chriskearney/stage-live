// The guitar: full-size geometry, string physics, and the meshes built from both.
// Local axes (metres): +X bridge -> headstock, +Y treble -> bass string, +Z out of the fretboard.
// Origin: bridge saddle line, centre of the neck, at the crown of the fretboard.
import * as THREE from "three";
import {
  FRET_H,
  boardZ,
  box,
  canvasTex,
  cyl,
  dice,
  grain,
  mm,
  noise,
  paintOnce,
  planarUV,
  rosewood,
  roundRim,
  roundedPlate,
  smooth,
} from "./craft.js";
import { bassHead, folkHead } from "./heads.js";
import { Strat } from "./strat.js";
import { Wood } from "./wood.js";
export { FRET_H, boardZ };

// Steel core diameter (mm), used for the stretch physics, and outside diameter for drawing.
const GAUGES = {
  6: [
    [0.254, 0.254],
    [0.33, 0.33],
    [0.432, 0.432],
    [0.41, 0.66],
    [0.42, 0.914],
    [0.46, 1.17],
  ],
  4: [
    [0.6, 1.14],
    [0.7, 1.65],
    [0.8, 2.16],
    [0.95, 2.67],
    [1.0, 3.3],
  ],
};
const E_STEEL = 200e9,
  RHO = 7850;

export class Neck {
  constructor(tuning, kind = "electric", frets = 24) {
    // tuning: midi per string, lowest first (as in score.mjs)
    this.frets = frets;
    const bass = kind === "bass";
    this.tuning = tuning;
    this.n = tuning.length;
    this.kind = kind;
    this.bass = bass;
    this.scale = bass ? 0.8636 : kind === "acoustic" ? 0.6452 : 0.6477;
    const g = bass ? GAUGES[4] : GAUGES[6],
      n = this.n;
    this.gauge = tuning.map((_, s) => {
      const i = n - 1 - s,
        g0 = g[i] || [0.5, 1.17 + 0.25 * (i - 5)];
      return kind === "acoustic"
        ? [Math.min(g0[0] * 1.2, 0.5), g0[1] * 1.2]
        : g0;
    });
    const gaps = n - 1;
    this.nutSpan = bass ? mm(n > 4 ? 9.4 : 10.4) * gaps : mm(7.1) * gaps;
    this.brSpan = bass ? mm(17.5) * gaps : mm(10.5) * gaps;
    this.nutW = this.width(this.scale);
    this.core = this.gauge.map(([c]) => Math.PI * (mm(c) / 2) ** 2);
    this.T0 = tuning.map((m, i) => {
      const [c, od] = this.gauge[i],
        A = Math.PI * (mm(od) / 2) ** 2,
        wound = od > c + 0.01;
      const mu = RHO * (wound ? this.core[i] + (A - this.core[i]) * 0.78 : A);
      return mu * (2 * this.scale * 440 * 2 ** ((m - 69) / 12)) ** 2;
    });
  }
  fretX(f) {
    return this.scale * 2 ** (-f / 12);
  } // distance from the saddle
  pressX(f) {
    // a fingertip sits just behind the wire
    if (f <= 0) return this.scale;
    const a = this.fretX(f),
      w = this.fretX(Math.max(0, f - 1)) - a;
    return a + Math.min(Math.max(w * 0.3, 0.0042), 0.0085);
  }
  span(x) {
    return this.brSpan + (this.nutSpan - this.brSpan) * (x / this.scale);
  }
  width(x) {
    return this.span(x) + mm(7);
  }
  depth(x) {
    const u = Math.min(
      1.2,
      Math.max(0, (this.scale - x) / (this.scale - this.fretX(17))),
    );
    return mm(20.5) + mm(3) * u;
  }
  stringY(s, x) {
    return this.span(x) * (0.5 - s / (this.n - 1));
  } // low string on the +Y side
  stringZ(s, x) {
    // open string height
    const nz = FRET_H + mm(0.35),
      bz = mm(5.4);
    return (
      boardZ(this.stringY(s, x)) +
      nz +
      (bz - nz) * (1 - x / this.scale) +
      this.gauge[s][1] / 2000
    );
  }
  // Sideways push (m) needed at `fret` to raise pitch by `semis`. Tension rises as the string is
  // stretched into a V; ratio^2 = (T/T0) * (Lvib0/Lvib)^2. Solved by bisection.
  bendPush(s, fret, semis) {
    if (semis <= 0) return 0;
    const b = this.fretX(fret),
      a = this.scale - b,
      slack = 0.09; // string beyond nut and saddle stretches too
    const EA = E_STEEL * this.core[s],
      r2 = 2 ** (semis / 6);
    let lo = 0,
      hi = 0.045;
    for (let i = 0; i < 26; i++) {
      const d = (lo + hi) / 2,
        vib = Math.hypot(b, d);
      const dL = Math.hypot(Math.max(a, 0.02), d) - Math.max(a, 0.02) + vib - b;
      const T = this.T0[s] + (EA * dL) / (this.scale + slack);
      (T / this.T0[s]) * (b / vib) ** 2 < r2 ? (lo = d) : (hi = d);
    }
    return hi;
  }
  tensionAt(s, fret, push) {
    const b = this.fretX(fret),
      a = Math.max(this.scale - b, 0.02);
    const dL = Math.hypot(a, push) - a + Math.hypot(b, push) - b;
    return this.T0[s] + (E_STEEL * this.core[s] * dL) / (this.scale + 0.09);
  }
  bendDir(s) {
    return s >= this.n / 2 ? 1 : -1;
  } // thin strings are pushed up, thick ones pulled down
}

/* ---------- meshes ---------- */
const BODY = [
  [-160, 0],
  [-157, 52],
  [-140, 105],
  [-103, 146],
  [-52, 161],
  [0, 152],
  [50, 125],
  [95, 110],
  [140, 117],
  [185, 135],
  [230, 146],
  [272, 139],
  [300, 117],
  [304, 99],
  [290, 87],
  [262, 77],
  [232, 61],
  [210, 43],
  [199, 29.5],
  [184, 29.3],
  [184, -29.3],
  [198, -29.5],
  [207, -40],
  [218, -60],
  [236, -82],
  [248, -101],
  [243, -118],
  [224, -131],
  [190, -138],
  [148, -130],
  [108, -113],
  [72, -108],
  [36, -118],
  [-2, -141],
  [-50, -160],
  [-92, -155],
  [-130, -127],
  [-152, -75],
];
// Flamed maple: ripples across the grain, book-matched along the centre line.
function flame(g, W, H, wide, high, dark, light) {
  const w = W >> 1,
    h = H >> 1,
    n = noise(11),
    fine = noise(29),
    img = g.createImageData(w, h),
    d = img.data;
  for (let j = 0; j < h; j++) {
    const y = Math.abs(j / h - 0.5) * high;
    for (let i = 0; i < w; i++) {
      const x = (i / w) * wide,
        bend = n(x * 14, y * 26) * 0.021 + n(x * 40, y * 60) * 0.004,
        wave = Math.sin(((x + y * 0.34 + bend) * 6.283) / 0.0112),
        depth = 0.35 + 0.65 * n(x * 22 + 9, y * 16 + 4),
        thread = fine(x * 60, y * 2600) - 0.5,
        k = 0.56 + 0.34 * wave * depth + 0.16 * thread,
        o = (j * w + i) * 4;
      for (let c = 0; c < 3; c++) d[o + c] = dark[c] + (light[c] - dark[c]) * k;
      d[o + 3] = 255;
    }
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").putImageData(img, 0, 0);
  g.drawImage(c, 0, 0, W, H);
}
// A sunburst darkens towards the edge. Safari has no canvas blur, so it is laid
// on in many thin coats, each a little narrower than the last.
function burst(g, path, coats) {
  g.save();
  g.globalCompositeOperation = "multiply";
  g.lineJoin = "round";
  for (const [color, wide, strength, coat = 26] of coats) {
    g.strokeStyle = color;
    g.globalAlpha = strength / coat;
    for (let i = 0; i < coat; i++) {
      g.lineWidth = 2 * wide * ((i + 1) / coat) ** 1.25;
      path(g);
      g.stroke();
    }
  }
  g.restore();
}
const tortoise = () =>
  canvasTex(1024, 768, (g, w, h) => {
    const r = dice(5);
    g.fillStyle = "#3b140b";
    g.fillRect(0, 0, w, h);
    const shades = [
      "122,42,14",
      "168,74,24",
      "24,8,6",
      "92,28,12",
      "196,104,40",
    ];
    for (let i = 0; i < 420; i++) {
      const x = r() * w,
        y = r() * h,
        a = 18 + r() * 74,
        c = shades[Math.floor(r() * shades.length)],
        b = g.createRadialGradient(0, 0, 0, 0, 0, a);
      b.addColorStop(0, `rgba(${c},${0.2 + r() * 0.36})`);
      b.addColorStop(0.55, `rgba(${c},${0.12 + r() * 0.16})`);
      b.addColorStop(1, `rgba(${c},0)`);
      g.save();
      g.translate(x, y);
      g.rotate(r() * 3.14);
      g.scale(1.5, 0.55 + r() * 0.4);
      g.fillStyle = b;
      g.beginPath();
      g.arc(0, 0, a, 0, 7);
      g.fill();
      g.restore();
    }
  });
const pearl = () =>
  canvasTex(512, 256, (g, w, h) => {
    const n = noise(71),
      img = g.createImageData(w, h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const a = n(i / 34 + n(i / 60, j / 40) * 5, j / 19),
          b = n(i / 11 + 7, j / 9 + a * 3),
          k = 0.7 + 0.42 * Math.abs(a - 0.42) + 0.16 * b,
          o = (j * w + i) * 4;
        img.data[o] = 255 * Math.min(1, k * 1.03);
        img.data[o + 1] = 252 * Math.min(1, k * (0.98 + 0.04 * b));
        img.data[o + 2] = 244 * Math.min(1, k * (0.93 + 0.14 * a));
        img.data[o + 3] = 255;
      }
    g.putImageData(img, 0, 0);
  });
export const BODY_TOP = -0.0098,
  BODY_BACK = -0.0535;

export class GuitarModel {
  constructor(neck) {
    this.neck = neck;
    this.group = new THREE.Group();
    this.mat = {
      steel: new THREE.MeshStandardMaterial({
        color: 0xd9dadb,
        metalness: 1,
        roughness: 0.24,
      }),
      fret: new THREE.MeshStandardMaterial({
        color: 0xe4e2da,
        metalness: 1,
        roughness: 0.2,
      }),
      bone: new THREE.MeshStandardMaterial({
        color: 0xe9e0c9,
        roughness: 0.45,
      }),
      black: new THREE.MeshStandardMaterial({
        color: 0x141414,
        roughness: 0.42,
      }),
      cream: new THREE.MeshPhysicalMaterial({
        color: 0xece3ca,
        roughness: 0.35,
        clearcoat: 0.5,
      }),
      guard: new THREE.MeshPhysicalMaterial({
        map: paintOnce("tortoise", tortoise),
        roughness: 0.28,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
      }),
      pearl: new THREE.MeshPhysicalMaterial({
        map: paintOnce("pearl", pearl),
        roughness: 0.24,
        clearcoat: 0.8,
        clearcoatRoughness: 0.12,
      }),
    };
    if (neck.kind === "electric") {
      const s = new Strat(neck, this.mat);
      this.group.add(s.group);
      for (const k of [
        "outline",
        "backZ",
        "strapEnds",
        "headEnd",
        "posts",
        "pegs",
      ])
        this[k] = s[k];
      this.wood = new Wood(neck, s.solid);
      // where each string runs past the nut and behind the saddle
      this.runs = s.runs;
      this.ends = s.ends;
      this.dress = (flat, shine) => s.dress(flat, shine);
      this.held = [s.m.maple, s.m.board, s.m.paint];
    } else {
      neck.kind === "acoustic" ? this.#acoustic() : this.#body();
      this.#neckMesh();
      this.#head();
      neck.kind === "acoustic" ? this.#pinBridge() : this.#hardware();
      this.held = [this.maple, this.boardMat, this.body.material];
      const front = BODY_TOP + (neck.kind === "acoustic" ? 0.0035 : 0);
      this.wood = new Wood(neck, {
        // without the notch for the neck
        outline: this.outline.filter(
          (p) => p.x < 0.183 || Math.abs(p.y) > 0.0292,
        ),
        front: () => front,
        back: () => this.backZ,
        edge: neck.kind === "acoustic" ? 0.003 : 0.0105,
      });
    }
    this.#strings();
    // The headstock with its buttons, for the close-up in the tuner
    this.headBox = new THREE.Box3().setFromPoints(
      this.pegs.map((p) => p.mesh.position),
    );
    this.headBox.expandByScalar(0.0125);
    const [tip, low] = this.headEnd;
    this.headBox.max.x = Math.max(this.headBox.max.x, tip);
    this.headBox.min.y = Math.min(this.headBox.min.y, low);
    // From the end of the body to the tip of the headstock
    this.span = [Math.min(...this.outline.map((p) => p.x)), this.headBox.max.x];
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = true;
      }
    });
    for (const s of this.strings) s.mesh.castShadow = false;
  }
  // Whether the body lies under a point, seen from the front
  covers(x, y) {
    let inside = false;
    const p = this.outline;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++)
      if (
        p[i].y > y !== p[j].y > y &&
        x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x
      )
        inside = !inside;
    return inside;
  }
  #body() {
    const pts = (this.outline = smooth(BODY, true, 360)),
      sh = new THREE.Shape(pts),
      bev = 0.0105;
    const depth = BODY_TOP - BODY_BACK - 2 * bev;
    const geo = new THREE.ExtrudeGeometry(sh, {
      depth,
      bevelEnabled: true,
      bevelThickness: bev,
      bevelSize: bev,
      bevelOffset: -bev,
      bevelSegments: 10,
      curveSegments: 4,
    });
    planarUV(geo, -0.165, -0.165, 0.475, 0.33);
    roundRim(geo, depth, bev);
    const W = 1900,
      H = 1320,
      X = (x) => ((x + 0.165) / 0.475) * W,
      Y = (y) => H - ((y + 0.165) / 0.33) * H;
    const path = (g, k = 1) => {
      g.beginPath();
      pts.forEach((p, i) => g[i ? "lineTo" : "moveTo"](X(p.x * k), Y(p.y * k)));
      g.closePath();
    };
    const tex = paintOnce("burst", () =>
      canvasTex(W, H, (g) => {
        flame(g, W, H, 0.475, 0.33, [150, 72, 16], [246, 170, 62]);
        // honey, then cherry, then nearly black at the edge
        burst(g, path, [
          ["#f0902c", 300, 1.5],
          ["#c2461a", 170, 2.6],
          ["#6e2410", 100, 3.4],
          ["#170805", 52, 5],
        ]);
      }),
    );
    const paint = new THREE.MeshPhysicalMaterial({
      map: tex,
      roughness: 0.32,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    });
    const b = new THREE.Mesh(geo, paint);
    b.position.z = BODY_BACK + bev;
    this.group.add(b);
    this.body = b;
    // smooth the flat top against the rounded edge
    const top = BODY_TOP;
    const pg = smooth(
      [
        [176, 31],
        [150, 48],
        [110, 62],
        [62, 60],
        [24, 52],
        [8, 44],
        [4, 20],
        [4, -34],
        [-24, -50],
        [-60, -70],
        [-92, -100],
        [-104, -126],
        [-84, -138],
        [-48, -134],
        [0, -118],
        [46, -96],
        [86, -90],
        [126, -100],
        [160, -116],
        [190, -122],
        [218, -116],
        [226, -98],
        [212, -78],
        [200, -58],
        [190, -36],
        [182, -30.5],
        [179, 0],
      ],
      true,
      260,
    );
    const gs = new THREE.Shape(pg),
      ply = (depth, edge) => {
        const g = new THREE.ExtrudeGeometry(gs, {
          depth,
          bevelEnabled: true,
          bevelSize: edge,
          bevelThickness: 0.0005,
          bevelSegments: 2,
        });
        planarUV(g, -0.12, -0.15, 0.36, 0.24);
        return g;
      };
    const under = new THREE.Mesh(ply(0.0008, 0.0011), this.mat.cream),
      guard = new THREE.Mesh(ply(0.0017, 0.0001), this.mat.guard);
    under.position.z = guard.position.z = top + 0.0002;
    this.group.add(under, guard);
    for (const [x, y] of [
      [170, 40],
      [104, 59],
      [30, 50],
      [8, -30],
      [-55, -73],
      [-94, -124],
      [-10, -117],
      [84, -86],
      [160, -112],
      [214, -108],
    ])
      this.group.add(
        cyl(0.0022, 0.001, this.mat.steel, mm(x), mm(y), top + 0.0028),
      );
  }
  #acoustic() {
    // Dreadnought: 100 mm deep, neck joint at the 14th fret, X = saddle at 0
    const O = [
      [-150, 0],
      [-147, 70],
      [-125, 135],
      [-75, 184],
      [-10, 196],
      [55, 176],
      [105, 146],
      [150, 139],
      [195, 146],
      [240, 146],
      [272, 126],
      [287, 80],
      [288, 0],
    ];
    const pts = smooth(
        [
          ...O,
          ...O.slice(1, -1)
            .reverse()
            .map(([x, y]) => [x, -y]),
        ],
        true,
        300,
      ),
      top = BODY_TOP + 0.0035;
    this.outline = pts;
    const W = 1800,
      H = 1640,
      X = (x) => ((x + 0.155) / 0.45) * W,
      Y = (y) => H - ((y + 0.205) / 0.41) * H;
    const path = (g) => {
      g.beginPath();
      pts.forEach((p, i) => g[i ? "lineTo" : "moveTo"](X(p.x), Y(p.y)));
      g.closePath();
    };
    const spruce = canvasTex(W, H, (g) => {
      grain(g, W, H, "#dda55c", "#8a5a22", 520);
      g.strokeStyle = "#1a0f0a";
      g.lineWidth = 22;
      path(g);
      g.stroke();
      g.strokeStyle = "#efe4c8";
      g.lineWidth = 9;
      path(g);
      g.stroke();
      for (const [r, w, c] of [
        [0.0565, 14, "#1a0f0a"],
        [0.0565, 8, "#e9dcc0"],
        [0.0605, 5, "#3a1d10"],
        [0.063, 5, "#e9dcc0"],
      ]) {
        g.strokeStyle = c;
        g.lineWidth = w;
        g.beginPath();
        g.arc(X(0.158), Y(0), (r / 0.45) * W, 0, 7);
        g.stroke();
      }
    });
    const plate = new THREE.Shape(pts),
      hole = new THREE.Path();
    hole.absarc(0.158, 0, 0.0505, 0, Math.PI * 2, true);
    plate.holes.push(hole);
    const tg = new THREE.ExtrudeGeometry(plate, {
      depth: 0.003,
      bevelEnabled: false,
      curveSegments: 48,
    });
    planarUV(tg, -0.155, -0.205, 0.45, 0.41);
    const tm = new THREE.Mesh(
      tg,
      new THREE.MeshPhysicalMaterial({
        map: spruce,
        roughness: 0.4,
        clearcoat: 0.6,
        clearcoatRoughness: 0.2,
      }),
    );
    tm.position.z = top - 0.003;
    this.group.add(tm);
    this.body = tm;
    const side = canvasTex(1024, 512, (g, w, h) =>
        grain(g, w, h, "#5a2a17", "#1c0a05", 420),
      ),
      sm = new THREE.MeshPhysicalMaterial({
        map: side,
        roughness: 0.35,
        clearcoat: 0.7,
        side: THREE.DoubleSide,
      });
    const D = 0.1,
      P = [],
      U = [],
      I = [],
      n = pts.length;
    pts.forEach((p, i) => {
      P.push(p.x, p.y, top - 0.0005, p.x, p.y, top - D);
      U.push((i / n) * 4, 1, (i / n) * 4, 0);
    });
    for (let i = 0; i < n - 1; i++)
      I.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    rg.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    rg.setIndex(I);
    rg.computeVertexNormals();
    this.group.add(new THREE.Mesh(rg, sm));
    const back = new THREE.ShapeGeometry(new THREE.Shape(pts));
    planarUV(back, -0.155, -0.205, 0.45, 0.41);
    const bk = new THREE.Mesh(back, sm);
    bk.position.z = top - D;
    this.group.add(bk);
    const pg = smooth(
        [
          [108, -20],
          [96, -50],
          [104, -92],
          [140, -112],
          [186, -92],
          [206, -56],
          [190, -50],
          [158, -57],
          [126, -46],
        ],
        true,
        90,
      ),
      g2 = new THREE.Mesh(
        new THREE.ExtrudeGeometry(new THREE.Shape(pg), {
          depth: 0.0006,
          bevelEnabled: false,
        }),
        new THREE.MeshPhysicalMaterial({
          color: 0x2a120b,
          roughness: 0.2,
          clearcoat: 1,
        }),
      );
    g2.position.z = top;
    this.group.add(g2);
    this.backZ = top - D;
    this.group.add(
      cyl(0.0062, 0.009, this.mat.steel, 0.2925, 0.052, top - 0.05, "x"),
      cyl(0.0062, 0.009, this.mat.steel, -0.1545, 0, top - 0.05, "x"),
    );
    // Deep as it is, the strap goes round its back edge to the button.
    this.strapEnds = [
      [
        new THREE.Vector3(0.2925, 0.052, top - 0.05),
        new THREE.Vector3(1, 0, 0),
      ],
      [
        new THREE.Vector3(-0.1525, 0.004, this.backZ - 0.004),
        new THREE.Vector3(-1, 0, -1),
      ],
      [new THREE.Vector3(-0.1545, 0, top - 0.05), new THREE.Vector3(-1, 0, 0)],
    ];
  }
  #pinBridge() {
    const { neck } = this,
      z = BODY_TOP + 0.0035,
      rose = new THREE.MeshStandardMaterial({
        color: 0x33180d,
        roughness: 0.5,
      });
    this.group.add(
      roundedPlate(0.03, 0.158, 0.0075, 0.006, rose, -0.006, 0, z),
    );
    this.group.add(
      box(0.003, neck.brSpan + 0.018, 0.008, this.mat.bone, 0, 0, z + 0.0108),
    );
    for (let s = 0; s < neck.n; s++) {
      const y = neck.stringY(s, 0);
      this.group.add(cyl(0.0034, 0.004, this.mat.bone, -0.013, y, z + 0.0098));
      const l = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.LineCurve3(
            new THREE.Vector3(-0.013, y, z + 0.009),
            new THREE.Vector3(0, y, neck.stringZ(s, 0)),
          ),
          1,
          neck.gauge[s][1] / 2000,
          6,
        ),
        this.mat.steel,
      );
      this.group.add(l);
    }
  }
  #neckMesh() {
    const { neck } = this,
      nutX = neck.scale,
      end = neck.fretX(neck.frets) - 0.005,
      N = 60,
      R = 26,
      pos = [],
      idx = [],
      uv = [];
    for (let i = 0; i <= N; i++) {
      // C-profile back
      const x = end + ((nutX - end) * i) / N,
        w = neck.width(x) / 2,
        d = neck.depth(x);
      for (let j = 0; j <= R; j++) {
        const a = (Math.PI * j) / R,
          c = Math.cos(a),
          s = Math.max(0, Math.sin(a));
        pos.push(
          x,
          w * Math.sign(c) * Math.abs(c) ** 0.82,
          -0.0055 - (d - 0.0055) * Math.pow(s, 0.86),
        );
        uv.push((i / N) * 3, j / R);
      }
    }
    for (let i = 0; i < N; i++)
      for (let j = 0; j < R; j++) {
        const a = i * (R + 1) + j,
          b = a + R + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const folk = neck.kind === "acoustic", // mahogany; the bass has maple
      maple = (this.maple = new THREE.MeshPhysicalMaterial({
        map: paintOnce(folk ? "mahogany" : "maple", () =>
          canvasTex(1024, 256, (c, w, h) =>
            folk
              ? grain(c, w, h, "#7d4228", "#2c1109", 260)
              : grain(c, w, h, "#dba868", "#8a5423", 120),
          ),
        ),
        roughness: 0.38,
        clearcoat: 0.5,
        clearcoatRoughness: 0.3,
        side: THREE.DoubleSide,
      }));
    this.group.add(new THREE.Mesh(g, maple));
    // cambered fretboard slab
    const P = [],
      I = [],
      U = [],
      K = 14;
    for (let i = 0; i <= N; i++) {
      const x = end + ((nutX - end) * i) / N,
        w = neck.width(x) / 2;
      for (let j = 0; j <= K; j++) {
        const y = w * ((2 * j) / K - 1);
        P.push(x, y, boardZ(y));
        U.push(i / N, j / K);
      }
      P.push(x, -w, -0.0056, x, w, -0.0056);
      U.push(i / N, 0, i / N, 1);
    }
    const q = K + 3;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < K; j++) {
        const a = i * q + j,
          b = a + q;
        I.push(a, b, a + 1, b, b + 1, a + 1);
      }
    for (let i = 0; i < N; i++) {
      const a = i * q,
        b = a + q;
      I.push(
        a,
        a + K + 1,
        b,
        b,
        a + K + 1,
        b + K + 1,
        a + K,
        b + K,
        a + K + 2,
        b + K,
        b + K + 2,
        a + K + 2,
      );
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    bg.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    bg.setIndex(I);
    const flat = bg.toNonIndexed();
    flat.computeVertexNormals();
    this.boardMat = new THREE.MeshStandardMaterial({
      map: rosewood(),
      roughness: 0.62,
      envMapIntensity: 0.6,
      side: THREE.DoubleSide,
    });
    this.group.add(new THREE.Mesh(flat, this.boardMat));
    this.group.add(
      box(0.0015, neck.width(end), 0.006, this.boardMat, end, 0, -0.0032),
    );
    for (const side of [-1, 1]) this.group.add(this.#binding(end, nutX, side));
    // frets, inlays
    for (let f = 1; f <= neck.frets; f++) {
      const x = neck.fretX(f),
        w = neck.width(x) / 2 - 0.0006,
        c = new THREE.CatmullRomCurve3(
          [...Array(9)].map((_, i) => {
            const y = w * (i / 4 - 1);
            return new THREE.Vector3(x, y, boardZ(y));
          }),
        );
      const t = new THREE.Mesh(
        new THREE.TubeGeometry(c, 16, 0.0012, 8),
        this.mat.fret,
      );
      this.group.add(t);
      if ([3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f)) {
        const gap = neck.fretX(f - 1) - neck.fretX(f),
          xm = neck.fretX(f) + gap / 2,
          w = neck.width(xm),
          octave = f % 12 === 0;
        // One pearl block, or a pair at the octaves.
        for (const at of octave ? [-0.225, 0.225] : [0])
          this.group.add(
            this.#inlay(xm, at * w, gap * 0.46, w * (octave ? 0.3 : 0.56)),
          );
        for (const dx of octave ? [-0.003, 0.003] : [0])
          this.group.add(
            cyl(
              ...[0.0011, 0.0006, this.mat.black],
              ...[xm + dx, w / 2 - 0.00015, -0.0032, "y"],
            ),
          );
      }
    }
    const nw = neck.nutW;
    this.group.add(
      box(0.0034, nw, 0.0075, this.mat.bone, nutX + 0.0017, 0, -0.0022),
    );
  }
  // Cream edge along the fretboard
  #binding(from, to, side) {
    const P = [],
      I = [],
      N = 40;
    for (let i = 0; i <= N; i++) {
      const x = from + ((to - from) * i) / N,
        w = this.neck.width(x) / 2 + 0.0001,
        y = side * w,
        inner = w - 0.0016;
      P.push(
        ...[x, side * inner, boardZ(inner) + 0.00012],
        ...[x, y, boardZ(w) + 0.00008],
        ...[x, y, -0.0056],
      );
      if (i < N)
        for (const k of [0, 1]) {
          const a = i * 3 + k,
            b = a + 3;
          I.push(a, b, a + 1, b, b + 1, a + 1);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(I);
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    this.edge ??= new THREE.MeshPhysicalMaterial({
      color: 0xe9ddc2,
      roughness: 0.4,
      clearcoat: 0.4,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(flat, this.edge);
  }
  // A thin plate that follows the curve of the board
  #inlay(x, y, w, h) {
    const g = new THREE.PlaneGeometry(w, h, 1, 10),
      p = g.attributes.position,
      uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      p.setZ(i, boardZ(p.getY(i) + y) + 0.00008);
      uv.setXY(i, uv.getX(i) * 0.3 + ((x * 7) % 0.7), uv.getY(i) * 0.9);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.mat.pearl);
    m.position.set(x, y, 0);
    return m;
  }
  #head() {
    const { neck, mat } = this,
      parts = { ...mat, neckWood: this.maple },
      head =
        neck.kind === "acoustic"
          ? folkHead(neck, parts, rosewood())
          : bassHead(neck, parts);
    this.group.add(head.group);
    Object.assign(this, { posts: head.posts, pegs: head.pegs });
    this.runs = head.runs;
    this.headEnd = head.end;
  }
  #hardware() {
    const { neck } = this,
      n = neck.n,
      z = BODY_TOP + 0.0022;
    const cover = (x, rot, slant) => {
      const c = roundedPlate(
        0.0165,
        neck.brSpan + 0.024,
        0.0045,
        0.008,
        this.mat.cream,
        x,
        0,
        z,
      );
      c.rotation.z = rot;
      this.group.add(c);
      for (let s = 0; s < n; s++) {
        const y = neck.stringY(s, x);
        this.group.add(
          cyl(
            0.0024,
            0.0014,
            this.mat.steel,
            x - Math.tan(rot) * y,
            y,
            z + 0.0058,
          ),
        );
      }
    };
    if (neck.bass) {
      cover(0.15, 0);
      cover(0.055, 0);
    } else {
      cover(0.136, 0);
      cover(0.087, 0);
      cover(0.037, -0.16);
    }
    this.group.add(
      roundedPlate(
        0.036,
        0.084,
        0.0022,
        0.002,
        this.mat.steel,
        -0.004,
        0,
        BODY_TOP + 0.0002,
      ),
    );
    this.saddle = [];
    for (let s = 0; s < n; s++) {
      const y = neck.stringY(s, 0),
        top = neck.stringZ(s, 0) - neck.gauge[s][1] / 2000;
      const sd = box(
        0.017,
        Math.min(0.0098, (neck.brSpan / (n - 1)) * 0.93),
        0.003,
        this.mat.steel,
        -0.0065,
        y,
        top - 0.0024,
      );
      this.group.add(sd);
      this.group.add(
        cyl(
          0.0014,
          (neck.brSpan / (n - 1)) * 0.8,
          this.mat.steel,
          0,
          y,
          top - 0.0013,
          "y",
        ),
        cyl(
          0.0009,
          top - BODY_TOP - 0.002,
          this.mat.steel,
          -0.002,
          y + 0.003,
          (top + BODY_TOP) / 2,
        ),
        cyl(0.0011, 0.016, this.mat.steel, -0.017, y, top - 0.0028, "x"),
      );
    }
    const knob = (x, y) => {
      this.group.add(
        cyl(0.0125, 0.005, this.mat.cream, x, y, z + 0.003),
        cyl(0.0092, 0.012, this.mat.cream, x, y, z + 0.0105, "z", 0.0085),
      );
    };
    knob(-0.008, -0.066);
    knob(-0.045, -0.085);
    knob(-0.078, -0.108);
    const sw = box(
      0.034,
      0.003,
      0.001,
      this.mat.black,
      0.058,
      -0.07,
      z + 0.0006,
    );
    sw.rotation.z = 0.5;
    this.group.add(
      sw,
      cyl(0.0022, 0.012, this.mat.cream, 0.062, -0.068, z + 0.006),
    );
    // tremolo arm, parked
    if (!neck.bass) {
      const arm = new THREE.CatmullRomCurve3(
        [
          [-0.004, -0.034, BODY_TOP + 0.003],
          [0.0, -0.036, 0.006],
          [0.018, -0.045, 0.014],
          [0.09, -0.074, 0.016],
          [0.13, -0.09, 0.015],
        ].map((p) => new THREE.Vector3(...p)),
      );
      this.group.add(
        new THREE.Mesh(
          new THREE.TubeGeometry(arm, 40, 0.0021, 10),
          this.mat.steel,
        ),
      );
      const tip = cyl(
        0.0042,
        0.022,
        this.mat.cream,
        0.135,
        -0.092,
        0.015,
        "x",
        0.0036,
      );
      tip.rotation.z = Math.PI / 2 - 0.39;
      this.group.add(tip);
    }
    this.group.add(
      cyl(0.0062, 0.009, this.mat.steel, 0.297, 0.1115, -0.032, "x"),
      cyl(0.0062, 0.009, this.mat.steel, -0.1635, 0, -0.032, "x"),
    );
    this.backZ = BODY_BACK;
    this.strapEnds = [
      [new THREE.Vector3(0.298, 0.1115, -0.032), new THREE.Vector3(1, 0, 0)],
      [new THREE.Vector3(-0.1645, 0, -0.032), new THREE.Vector3(-1, 0, 0)],
    ];
  }
  #strings() {
    const SEG = 96,
      RAD = 7,
      nutX = this.neck.scale;
    this.strings = this.neck.tuning.map((_, s) => {
      const [c, od] = this.neck.gauge[s],
        wound = od > c + 0.01,
        r = od / 2000;
      const count = (SEG + 1) * (RAD + 1),
        pos = new Float32Array(count * 3),
        nor = new Float32Array(count * 3),
        uv = new Float32Array(count * 2),
        idx = [];
      for (let i = 0; i <= SEG; i++)
        for (let j = 0; j <= RAD; j++) {
          uv[2 * (i * (RAD + 1) + j)] = i / SEG;
          uv[2 * (i * (RAD + 1) + j) + 1] = j / RAD;
        }
      for (let i = 0; i < SEG; i++)
        for (let j = 0; j < RAD; j++) {
          const a = i * (RAD + 1) + j,
            b = a + RAD + 1;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute(
        "position",
        new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage),
      );
      g.setAttribute(
        "normal",
        new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage),
      );
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      const m = new THREE.MeshStandardMaterial({
        color: wound ? 0xcfc9bd : 0xe8e8ea,
        metalness: 0.95,
        roughness: wound ? 0.38 : 0.22,
        emissive: 0xff3b1f,
        emissiveIntensity: 0,
        side: THREE.DoubleSide,
      });
      if (wound) {
        const t = canvasTex(
          8,
          8,
          (q) => {
            const gr = q.createLinearGradient(0, 0, 8, 0);
            gr.addColorStop(0, "#000");
            gr.addColorStop(0.5, "#fff");
            gr.addColorStop(1, "#000");
            q.fillStyle = gr;
            q.fillRect(0, 0, 8, 8);
          },
          false,
        );
        t.wrapS = THREE.RepeatWrapping;
        t.repeat.x = nutX / (mm(od - c) * 0.62);
        m.bumpMap = t;
        m.bumpScale = 0.25;
      }
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      // from the nut to its tuning post, straight unless the head says otherwise
      const V = THREE.Vector3,
        nut = new V(
          nutX,
          this.neck.stringY(s, nutX),
          this.neck.stringZ(s, nutX),
        ),
        run = this.runs?.[s];
      let c2 = new THREE.LineCurve3(nut, this.posts[s]),
        bits = 1;
      if (run) {
        // straight to the post (or under the string tree), then round it
        const turns = run.findIndex(
          (p, i) => i && p.distanceTo(run[i - 1]) < 0.004,
        );
        c2 = new THREE.CurvePath();
        [nut, ...run.slice(0, turns)].reduce((a, b) => {
          c2.add(new THREE.LineCurve3(a, b));
          return b;
        });
        c2.add(new THREE.CatmullRomCurve3(run.slice(turns - 1)));
        bits = Math.ceil(c2.getLength() / 0.0011);
      }
      this.group.add(new THREE.Mesh(new THREE.TubeGeometry(c2, bits, r, 8), m));
      if (this.ends)
        this.group.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(
              new THREE.CatmullRomCurve3([
                ...this.ends[s],
                new V(0.0002, this.neck.stringY(s, 0), this.neck.stringZ(s, 0)),
              ]),
              14,
              r,
              8,
            ),
            m,
          ),
        );
      return { mesh, pos, nor, r, SEG, RAD, geo: g };
    });
    for (let s = 0; s < this.neck.n; s++)
      this.setString(s, { fret: 0, press: 0, push: 0, amp: 0, phase: 0 });
  }
  // Deform one string. contact: {fret, press 0..1, push (m, +Y), x?} ; vibration drawn on the sounding part only.
  setString(s, st) {
    const { neck } = this,
      nutX = neck.scale,
      S = this.strings[s],
      { SEG, RAD, pos, nor } = S,
      r = S.r,
      thick = r + (this.fat || 0);
    const f = st.fret,
      press = f > 0 ? st.press : 0;
    const xF = f > 0 ? neck.fretX(f) : nutX,
      xP = f > 0 ? neck.pressX(f) : nutX;
    const nip = Math.max(xP - xF, 0.002);
    for (let i = 0; i <= SEG; i++) {
      // sample finely round the finger
      const u = i / SEG;
      let x;
      if (press > 0) {
        const iF = Math.round(SEG * 0.62),
          iP = iF + 14;
        x =
          i <= iF
            ? (xF * i) / iF
            : i <= iP
              ? xF + (nip * 1.9 * (i - iF)) / 14
              : xF +
                nip * 1.9 +
                ((nutX - xF - nip * 1.9) * (i - iP)) / (SEG - iP);
      } else x = nutX * u;
      const y0 = neck.stringY(s, x);
      let y = y0,
        z = neck.stringZ(s, x),
        vib = 0;
      if (press > 0) {
        const yF = neck.stringY(s, xF) + st.push,
          crown = boardZ(yF) + FRET_H + r;
        let zp, yp;
        if (x <= xF) {
          const k = x / xF;
          yp = y0 + st.push * k;
          zp = THREE.MathUtils.lerp(neck.stringZ(s, 0), crown, k);
          vib = Math.sin(Math.PI * k);
        } else if (x <= xP) {
          yp = y0 + st.push;
          zp = crown - (0.0006 * (x - xF)) / nip;
        } else {
          const k = (x - xP) / Math.max(nutX - xP, 0.001);
          yp = y0 + st.push * (1 - k);
          zp = THREE.MathUtils.lerp(crown - 0.0006, neck.stringZ(s, nutX), k);
          if (k > 0.02) zp = Math.max(zp, boardZ(yp) + FRET_H + r);
        }
        y = yp;
        z = z + (zp - z) * press;
      } else {
        y +=
          (st.push || 0) *
          (x < xP
            ? x / Math.max(xP, 0.01)
            : (nutX - x) / Math.max(nutX - xP, 0.01));
        vib = Math.sin(((Math.PI * x) / nutX) * (st.node || 1));
      }
      z += this.fat || 0;
      const a = st.amp * vib,
        vy = a * Math.cos(st.phase),
        vz = a * 0.35 * Math.sin(st.phase * 1.013);
      y += vy;
      z += vz;
      for (let j = 0; j <= RAD; j++) {
        const t = (j / RAD) * Math.PI * 2,
          c = Math.cos(t),
          q = Math.sin(t),
          o = (i * (RAD + 1) + j) * 3;
        pos[o] = x;
        pos[o + 1] = y + c * thick;
        pos[o + 2] = z + q * thick;
        nor[o] = 0;
        nor[o + 1] = c;
        nor[o + 2] = q;
      }
    }
    S.geo.attributes.position.needsUpdate =
      S.geo.attributes.normal.needsUpdate = true;
  }
}
