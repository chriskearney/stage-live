// What a learner has to see: a number on every fingernail, a ring where each
// finger presses, a second one where the next finger goes, and fret numbers.
import * as THREE from "three";
import { inFlats, letter } from "../tuning.mjs";
import { boardZ } from "./craft.js";
import { lastIndex } from "./timeline.js";
const V = THREE.Vector3,
  { min, max, round, abs } = Math;
// The colours of the flat necks: what sounds, what is only held, what is next
const LOOK = {
    sounds: { fill: "#ff784a", edge: "#1a0f0a", ink: "#16100d" },
    held: { fill: "#7d3b22", edge: "#ff9c78", ink: "#ffe9e0" },
    idle: { fill: "#122024", edge: "#5f7f7c", ink: "#d3e6e2" },
    next: { fill: "#122024", edge: "#7ae4ce", ink: "#7ae4ce" },
  },
  INLAYS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24],
  SOON = 1200, // ms ahead for which the next place is shown
  STRUCK = 260; // ms for which a string that was picked stands out

function paint(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  draw(g);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

export class Marks {
  constructor(scene) {
    this.group = new THREE.Group(); // in the guitar's axes
    this.group.matrixAutoUpdate = false;
    scene.add(this.group);
    this.maps = new Map();
    const sprite = (order, depthTest) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          depthTest,
          depthWrite: false,
          transparent: true,
          toneMapped: false,
        }),
      );
      s.renderOrder = order;
      s.visible = false;
      this.group.add(s);
      return s;
    };
    this.nails = [0, 1, 2, 3].map(() => sprite(30, false));
    this.frets = [...Array(24)].map(() => sprite(4, true));
    this.names = [...Array(7)].map(() => sprite(31, false));
    this.arrow = sprite(32, false);
    this.rings = [...Array(12)].map(() => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      m.renderOrder = 3;
      m.visible = false;
      this.group.add(m);
      return m;
    });
  }
  #map(key, make) {
    let m = this.maps.get(key);
    if (!m) this.maps.set(key, (m = make()));
    return m;
  }
  #put(o, map) {
    if (o.material.map === map) return;
    const fresh = !o.material.map;
    o.material.map = map;
    if (fresh) o.material.needsUpdate = true;
  }
  #nail(finger, look) {
    const { fill, edge, ink } = LOOK[look];
    return this.#map(`n${finger}${look}`, () =>
      paint(96, 96, (g) => {
        g.beginPath();
        g.arc(48, 48, 43, 0, 7);
        g.fillStyle = fill;
        g.fill();
        g.strokeStyle = edge;
        g.lineWidth = 5;
        g.stroke();
        g.font = "bold 62px Arial";
        g.fillStyle = ink;
        g.fillText(finger, 48, 70);
      }),
    );
  }
  // A ring around one string, or along several; with a number while no finger
  // is there yet
  #ring(look, long, finger) {
    const { edge, ink, fill } = LOOK[look],
      tall = round(96 * long);
    return this.#map(`r${look}${tall}${finger}`, () =>
      paint(96, tall, (g) => {
        const line = (inset, width, color) => {
          g.beginPath();
          g.roundRect(inset, inset, 96 - 2 * inset, tall - 2 * inset, 48);
          g.strokeStyle = color;
          g.lineWidth = width;
          g.stroke();
        };
        line(9, 15, "#0a0d0fb0");
        line(9, 8, look === "next" ? edge : fill);
        if (!finger) return;
        g.beginPath();
        g.arc(48, tall / 2, 32, 0, 7);
        g.fillStyle = "#0d1719c8";
        g.fill();
        g.font = "bold 50px Arial";
        g.fillStyle = ink;
        g.fillText(finger, 48, tall / 2 + 18);
      }),
    );
  }
  #fret(n, lit) {
    return this.#map(`f${n}${lit}`, () =>
      paint(96, 64, (g) => {
        g.font = `bold ${lit ? 46 : 42}px Arial`;
        if (lit) {
          g.beginPath();
          g.roundRect(n > 9 ? 12 : 22, 5, n > 9 ? 72 : 52, 54, 16);
          g.fillStyle = LOOK.sounds.fill;
          g.fill();
        } else {
          g.lineWidth = 9;
          g.lineJoin = "round";
          g.strokeStyle = "#101416c0";
          g.strokeText(n, 48, 47);
        }
        g.fillStyle = lit ? LOOK.sounds.ink : "#cfd3cf";
        g.fillText(n, 48, 48);
      }),
    );
  }
  #name(text, lit) {
    return this.#map(`s${text}${lit}`, () =>
      paint(96, 96, (g) => {
        g.beginPath();
        g.arc(48, 48, 42, 0, 7);
        g.fillStyle = lit ? LOOK.sounds.fill : "#122024d0";
        g.fill();
        g.font = `bold ${text.length > 1 ? 46 : 54}px "Stage Signs", Arial`;
        g.fillStyle = lit ? LOOK.sounds.ink : "#c9d3d0";
        g.fillText(text, 48, text.length > 1 ? 64 : 67);
      }),
    );
  }
  #way(stroke) {
    return this.#map(`w${stroke}`, () =>
      paint(96, 128, (g) => {
        g.translate(48, 64);
        g.scale(1, stroke);
        g.beginPath();
        for (const [x, y] of [
          ...[
            [-11, -50],
            [11, -50],
            [11, 4],
            [36, 4],
            [0, 50],
            [-36, 4],
          ],
          [-11, 4],
        ])
          g.lineTo(x, y);
        g.closePath();
        g.lineJoin = "round";
        g.lineWidth = 12;
        g.strokeStyle = "#0b2a1c";
        g.stroke();
        g.fillStyle = "#3ee08f";
        g.fill();
      }),
    );
  }
  // The picking hand's side: string names, the ones just struck, which way the
  // pick goes. `frame` is the attack nearest to t, `x` where the names stand.
  strokes(t, { neck, frame, pick, x }) {
    const [at, { strokes = [], stroke = 0, spread = 0 } = {}] = frame || [],
      age = t - at,
      thin = neck.n - 1;
    this.names.forEach((s, k) => {
      s.on = k < neck.n;
      if (!s.on) return;
      const i = strokes.findIndex((e) => e[2] === k),
        due = strokes.length > 1 ? (spread * i) / (strokes.length - 1) : 0,
        lit = i >= 0 && age > due - 12 && age < due + STRUCK,
        name = letter(neck.tuning[k], inFlats(neck.tuning)),
        // the thin E is written small
        text =
          k === thin && neck.tuning[k] % 12 === neck.tuning[0] % 12
            ? name.toLowerCase()
            : name;
      this.#put(s, this.#name(text, lit));
      s.lit = lit;
      s.position.set(x, neck.stringY(k, x), neck.stringZ(k, x) + 0.002);
    });
    this.arrow.on =
      !!pick && !!strokes.length && age > -140 && age < spread + 220;
    if (!this.arrow.on) return;
    this.#put(this.arrow, this.#way(stroke));
    this.arrow.position.copy(pick);
    this.arrow.position.x += 0.03;
    this.arrow.position.z += 0.006;
  }
  hide() {
    this.group.visible = false;
  }
  // `on`: the contact of every finger, `place(c)`: where that is now and how far
  // its string is pushed (metres), `nails`: where they are and which way they face
  update(t, { on, lanes, neck, nails, sounding, place, lands, G }) {
    this.group.visible = true;
    this.group.matrix.copy(G);
    this.group.matrixWorldNeedsUpdate = true;
    const loud = (c) =>
        c.helps
          ? sounding.some((e) => c.helps.notes.includes(e))
          : sounding.some(
              (e) => e[2] >= c.low && e[2] <= c.high && e[3] === c.fret,
            ),
      now = on.filter(Boolean),
      looks = on.map((c) => (c ? (loud(c) ? "sounds" : "held") : "idle"));
    this.nails.forEach((s, f) => {
      const { p, n } = nails[f];
      this.#put(s, this.#nail(f + 1, looks[f]));
      s.position.copy(p).addScaledVector(n, 0.0015);
      s.face = n;
      s.down = !!on[f];
    });
    // where the next finger lands, unless one is there already
    let first = t + SOON;
    const next = [];
    lanes.forEach((lane) => {
      for (let i = lastIndex(lane, t, (c) => c.down) + 1; lane[i]; i++) {
        const c = lane[i];
        if (c.down > first + 8) break;
        if (c.helps) continue;
        if (c.down < first - 8) next.length = 0;
        first = min(first, c.down);
        next.push(c);
        break;
      }
    });
    const there = (c) =>
        now.some(
          (o) => o.fret === c.fret && o.low <= c.low && o.high >= c.high,
        ),
      list = [
        ...now.filter((c) => !c.helps).map((c) => [c, looks[c.finger], 1]),
        ...next.filter((c) => !there(c)).map((c) => [c, "next", 0]),
      ];
    this.rings.forEach((m, i) => {
      const [c, look, down] = list[i] || [];
      m.visible = !!c;
      if (!c) return;
      const { x, push } = down ? place(c) : { x: lands(c), push: 0 },
        a = neck.stringY(c.low, x) + push,
        b = neck.stringY(c.high, x) + push,
        // no wider than its fret where frets are narrow
        r = min(0.0094, (neck.fretX(c.fret - 1) - neck.fretX(c.fret)) * 0.62),
        long = abs(a - b) + 2 * r,
        y = (a + b) / 2;
      this.#put(m, this.#ring(look, long / (2 * r), down ? "" : c.finger + 1));
      m.position.set(x, y, boardZ(y) + 0.0013);
      m.scale.set(2 * r, long, 1);
      m.material.opacity = down
        ? 1
        : min(1, 0.35 + (SOON - (c.down - t)) / SOON);
    });
    const lit = new Set(now.filter((c) => !c.helps).map((c) => c.fret)),
      // a finger on the lowest string would hide the number beside it
      hidden = new Set(now.filter((c) => !c.low).map((c) => c.fret));
    this.frets.forEach((s, i) => {
      const n = i + 1;
      s.on = n <= neck.frets && (lit.has(n) || INLAYS.includes(n));
      if (!s.on) return;
      const x = (neck.fretX(n) + neck.fretX(n - 1)) / 2;
      this.#put(s, this.#fret(n, lit.has(n)));
      const out = hidden.has(n) ? 0.0148 : 0.0082;
      s.position.set(x, neck.width(x) / 2 + out, 0.001);
      s.lit = lit.has(n);
    });
  }
  // Fitted to a camera just before the picture is taken, `h` pixels high
  aim(cam, view, G, h) {
    const eye = cam.position.clone().applyMatrix4(G.clone().invert()),
      close = view > 4,
      to = new V(),
      // Metres that `px` pixels cover at a mark
      least = (s, px) =>
        (px / h) *
        2 *
        eye.distanceTo(s.position) *
        Math.tan((cam.fov * Math.PI) / 360);
    for (const s of this.nails) {
      const facing = to.copy(eye).sub(s.position).normalize().dot(s.face),
        clear = max(0, min(1, (facing + 0.05) / 0.3));
      s.material.opacity = s.down ? max(0.92, clear) : 0.62 * clear;
      s.visible = s.material.opacity > 0.02 && view !== 3 && view !== 2;
      s.scale.setScalar(
        s.down
          ? max(close ? 0.0098 : 0.0118, least(s, 19))
          : max(close ? 0.0078 : 0.0094, least(s, 14)),
      );
    }
    for (const s of this.frets) {
      s.visible = !!s.on && view !== 2 && view !== 3;
      const tall = max(
        (s.lit ? 0.0088 : 0.0072) * (close ? 0.92 : 1.08),
        least(s, s.lit ? 16 : 11),
      );
      s.scale.set(tall * 1.5, tall, 1);
    }
    for (const s of this.names) {
      s.visible = !!s.on && view === 2;
      s.scale.setScalar(
        max(s.lit ? 0.0082 : 0.0064, least(s, s.lit ? 18 : 14)),
      );
    }
    this.arrow.visible = !!this.arrow.on && view === 2;
    this.arrow.scale.set(0.0135, 0.018, 1);
    // The player sees the board from the other side.
    for (const m of this.rings) m.rotation.z = view === 4 ? Math.PI : 0;
  }
}
