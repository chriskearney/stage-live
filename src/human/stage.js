// The human view: one scene in metres with a full-size guitar and a rigged player, posed from the score.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Neck, GuitarModel } from "./guitar.js";
import { Arm } from "./arm.js";
import { Fretting } from "./fretting.js";
import { Picking } from "./picking.js";
import { Marks } from "./marks.js";
import { Touch } from "./touch.js";
import { Player } from "./player.js";
import { cue } from "./cues.js";
import { Bench } from "./bench.js";
import { drape, pieces, posed, strapMesh } from "./strap.js";
import { fingerTimeline, lastIndex, smooth, stagger } from "./timeline.js";
const V = THREE.Vector3,
  Q = THREE.Quaternion,
  D = Math.PI / 180,
  mix = (a, b, t) => a + (b - a) * t,
  clamp = THREE.MathUtils.clamp;
// How each guitar hangs: degrees that its neck points forward (yaw) and up, and
// that its face looks up (tilt), and where its bridge (x, y) and back (z) are
const HANG = {
  electric: { yaw: -20, up: 35, tilt: -8, x: -0.09, y: 1.11, z: 0.17 },
  acoustic: { yaw: -23, up: 35, tilt: -11.5, x: -0.125, y: 1.095, z: 0.1815 },
  bass: { yaw: -21.5, up: 37, tilt: -8.5, x: -0.15, y: 1.025, z: 0.156 },
};
// From this shape on a picture has room for words beside the arm
export const WIDE = 0.9;
const ry = (a) => new Q().setFromAxisAngle(new V(0, 1, 0), a * D),
  rx = (a) => new Q().setFromAxisAngle(new V(1, 0, 0), a * D),
  rz = (a) => new Q().setFromAxisAngle(new V(0, 0, 1), a * D);

export class HumanStage {
  constructor(renderer, api) {
    // api: motion, ringFor, ratio from the player scripts
    this.r = renderer;
    this.api = api;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(32, 1, 0.02, 30);
    this.lit = new Map();
    this.stats = { err: 0, reach: 0 };
  }
  async load(files) {
    this.player = await new Player().load(files);
    this.scene.add(this.player.root);
    const pm = new THREE.PMREMGenerator(this.r),
      env = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.38;
    const key = new THREE.SpotLight(0xfff0dd, 27, 8, 0.5, 0.55, 1.6);
    key.position.set(-1.3, 2.75, 2.3);
    key.target.position.set(0.12, 1.1, 0.1);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.0012;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 6;
    key.shadow.radius = 3;
    const rim = new THREE.SpotLight(0x9fd0ff, 30, 8, 0.6, 0.7, 1.6);
    rim.position.set(1.7, 2.3, -1.6);
    rim.target.position.set(0, 1.2, 0);
    const fill = new THREE.DirectionalLight(0xffd9c2, 0.55);
    fill.position.set(1.6, 1.2, 2.4);
    this.scene.add(key, key.target, rim, rim.target, fill);
    this.key = key;
    this.room = env;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 64),
      new THREE.ShadowMaterial({ opacity: 0.45 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    // Swapped for the bench when the guitar is shown on its own
    this.staged = [key, rim, fill, floor, this.player.root];
    this.bench = new Bench(this.r);
    this.marks = new Marks(this.scene);
    this.touch = new Touch();
    this.touch.paint(this.player.skin);
    this.#pickMesh();
  }
  #pickMesh() {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.bezierCurveTo(-0.0035, 0.003, -0.0125, 0.017, -0.0125, 0.0225);
    s.bezierCurveTo(-0.0125, 0.029, 0.0125, 0.029, 0.0125, 0.0225);
    s.bezierCurveTo(0.0125, 0.017, 0.0035, 0.003, 0, 0);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.0004,
      bevelEnabled: true,
      bevelSize: 0.0003,
      bevelThickness: 0.0002,
      bevelSegments: 2,
      curveSegments: 16,
    });
    this.pick = new THREE.Mesh(
      g,
      new THREE.MeshPhysicalMaterial({
        // Stands out from skin, wood and a white guard alike
        color: 0x12a366,
        roughness: 0.42,
        clearcoat: 0.35,
      }),
    );
    this.pick.castShadow = true;
  }
  setTrack(part, acoustic) {
    const on = part.on || part; // a pad plays on the guitar of a part
    if (this.part === part && this.plan === on.frames) return;
    // What was worked out for a part holds until another one, or an edit.
    if (this.plan !== on.frames) this.lines = new Map();
    Object.assign(this, { part, plan: on.frames });
    const kind = on[1] === 1 ? "bass" : acoustic ? "acoustic" : "electric",
      // Most electrics stop at 22 frets; the rest are there if the part needs them.
      frets = kind === "electric" && on[3].every((e) => e[3] <= 22) ? 22 : 24,
      id = kind + on[2].join() + "/" + frets;
    if (id !== this.guitarId) {
      this.guitarId = id;
      this.lines = new Map();
      if (this.guitar) this.scene.remove(this.guitar.group);
      this.neck = new Neck(on[2], kind, frets);
      this.guitar = new GuitarModel(this.neck);
      for (const m of this.guitar.held) this.touch.paint(m);
      this.scene.add(this.guitar.group);
      this.guitar.group.add(this.pick);
      this.#place(kind);
      this.fret = new Fretting(
        this.player.hands.L,
        this.neck,
        this.guitar.wood,
        this.#arm("L"),
        (e, u) => this.api.motion(e, u),
      );
      this.picking = new Picking(
        this.player.hands.R,
        this.neck,
        this.guitar.wood,
        this.#arm("R"),
      );
      this.#strap();
      this.bench.fit(this.guitar, this.neck);
      this.#lay(!!this.flat);
      this.look = null;
    }
    this.frames = part.frames || [];
    this.homes = this.frames.map((f) => f[0]);
    this.tl = this.lines.get(part) || this.#line(part);
    this.lines.set(part, this.tl);
    this.picking.load(this.frames, part[3]);
    this.fret.load(this.tl, (t) => this.#home(t));
  }
  #line(part) {
    const line = fingerTimeline(part[3], this.api.ringFor, (f) =>
      this.neck.pressX(f),
    );
    stagger(
      line,
      this.neck,
      this.player.hands.L.fingers.map((g) => 2 * g.limbs[2].b.wide - 0.0016),
    );
    return line;
  }
  #place(kind) {
    const g = this.guitar.group,
      back = this.guitar.backZ,
      at = HANG[kind];
    g.quaternion.copy(ry(at.yaw)).multiply(rz(at.up)).multiply(rx(at.tilt));
    g.position.set(at.x, at.y, at.z - back);
    g.updateMatrixWorld(true);
    this.G = g.matrixWorld.clone();
    this.Gq = g.quaternion.clone();
  }
  // How the player stands
  #stand() {
    const P = this.player;
    P.begin();
    for (const [b, q] of [
      ["spine03", rx(2)],
      ["spine01", rx(3)],
      ["neck01", ry(9).multiply(rx(5))],
      ["neck02", ry(9).multiply(rx(6))],
      ["head", ry(12).multiply(rx(11))],
      ["clavicleL", ry(-6)],
      ["clavicleR", ry(4)],
    ])
      P.set(b, q);
  }
  #arm(side) {
    this.#stand();
    const { L1, L2, f } = this.player.arm[side],
      S = this.player.shoulder(side);
    return new Arm(side, { S, L1, L2, f0: f, G: this.G });
  }
  // Moves an arm of the player: `p` and `q` are the wrist and the hand, as the
  // guitar sees them. Returns how the hand is turned in the world.
  #hold(side, { p, q }) {
    const { hands } = this.player,
      { arm } = side === "L" ? this.fret : this.picking,
      F = hands[side].F0.clone().applyQuaternion(q),
      E = this.toWorld(arm.elbow(...p.toArray(), ...F.toArray())),
      turn = this.Gq.clone().multiply(q),
      reach = this.player.arm_(side, this.toWorld(p), turn, E);
    if (side === "L") this.stats.reach = reach;
    return turn;
  }
  #strap() {
    if (this.strap) {
      this.scene.remove(this.strap);
      this.strap.geometry.dispose();
    }
    const P = this.player,
      { suit } = P.meshes,
      ends = this.guitar.strapEnds.map(([at, out]) => ({
        at: this.toWorld(at),
        out: out.clone().applyQuaternion(this.Gq).normalize(),
      }));
    this.shirt ??= pieces(suit);
    // The shirt moves with the arm, and the strap has to clear it everywhere.
    const poses = [1, 8, 16].map((home) => {
      this.#stand();
      this.#hold("L", this.fret.solver.base(home, 0));
      this.#right(0);
      P.commit();
      P.root.updateMatrixWorld(true);
      return [this.shirt.trunk, this.shirt.sleeve].map((t) => posed(suit, t));
    });
    this.strap = strapMesh(
      drape(
        ...[poses.map((o) => o[0]), poses.map((o) => o[1]), ends],
        new V(0.094, 1.53, 0.02),
      ),
    );
    this.scene.add(this.strap);
  }
  /* ---- fretting hand ---- */
  #home(t) {
    const i = Math.max(0, lastIndex(this.homes, t + 0.5));
    return this.frames[i]?.[1].home || 4;
  }
  // Work out the poses to come, for about `ms`. True once all are done.
  prepare(ms) {
    return this.fret.prepare(ms, this.t);
  }
  #left(t) {
    const o = this.fret.at(t);
    Object.assign(this.stats, { err: o.err, thumb: o.thumb.err });
    Object.assign(this, { on: o.on, tipsL: o.tips, handL: o });
    this.player.fingers("L", this.#hold("L", o), o.ang, o.thumb);
  }
  /* ---- picking hand ---- */
  #right(t) {
    const o = this.picking.at(t, this.neck.bass && this.api.plucks()),
      { pick } = o;
    this.player.fingers("R", this.#hold("R", o), o.ang, o.thumb);
    this.handR = o;
    this.tapOn = o.tap;
    this.pick.visible = !!pick;
    if (!pick) return;
    this.pick.position.copy(pick.at);
    this.pick.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        pick.up.clone().cross(pick.face),
        pick.up,
        pick.face,
      ),
    );
  }
  /* ---- strings ---- */
  #strings(t, live) {
    const n = this.neck,
      st = [...Array(n.n)].map(() => ({
        fret: 0,
        press: 0,
        push: 0,
        amp: 0,
        phase: 0,
      })),
      sounding = [];
    for (const c of this.on || [])
      if (c) {
        const s = this.fret.string(c, t),
          nh = c.notes[0]?.[5]?.h === "NH";
        for (let k = c.low; k <= c.high; k++)
          if (!nh && s.fret >= st[k].fret)
            st[k] = { ...st[k], fret: s.fret, press: 1, push: s.push, c };
      }
    if (this.tapOn)
      st[this.tapOn[2]] = {
        ...st[this.tapOn[2]],
        fret: this.tapOn[3],
        press: 1,
        push: 0,
      };
    // a bending finger shoves the strings beside it
    for (let s = 0; s < n.n; s++) {
      const a = st[s];
      if (!a.c || Math.abs(a.push) < 0.001 || a.c.low !== s) continue;
      const d = Math.sign(a.push),
        x = n.pressX(a.fret),
        y = n.stringY(s, x) + a.push;
      let edge = y + d * 0.0038;
      for (let k = s - d; k >= 0 && k < n.n; k -= d) {
        const over = (edge - n.stringY(k, x)) * d;
        if (over <= 0) break;
        if (!st[k].press)
          st[k] = {
            ...st[k],
            fret: a.fret,
            press: 0.55,
            push: over * d,
            dragged: true,
          };
        edge += d * 0.0014;
      }
    }
    const { glow } = this,
      i = glow ? -1 : lastIndex(this.part[3], t, (e) => e[0]);
    if (st[glow?.i])
      Object.assign(st[glow.i], {
        ...{ amp: glow.good ? 0.0005 : 0.0009, lit: 3 },
        phase: performance.now() * 0.09,
      });
    for (let j = i, seen = new Set(); j >= 0 && j > i - 40; j--) {
      const e = this.part[3][j];
      if (seen.has(e[2])) continue;
      seen.add(e[2]);
      const age = this.part.age ?? t - e[0];
      if (age < this.api.ringFor(e) && e[3] >= 0) {
        sounding.push(e);
        const s = st[e[2]];
        if (s.dragged) continue;
        s.amp =
          live *
          0.0013 *
          Math.min(1, Math.abs(e[4]) / 12) *
          Math.exp(-age * 0.0016) *
          (e[4] < 0 ? 0.4 : 1) *
          (1 + (n.bass ? 0.8 : 0));
        s.phase = age * 0.145;
        s.node =
          e[5]?.h === "NH"
            ? Math.round(this.api.ratio(e) * 2 ** (e[3] / 12))
            : 1;
        s.lit = 1;
      }
    }
    st.forEach((s, k) => {
      this.guitar.setString(k, s);
      const { material } = this.guitar.strings[k].mesh;
      material.emissiveIntensity = mix(
        material.emissiveIntensity,
        0.55 * (s.lit || 0),
        0.35,
      );
      if (glow) material.emissive.set(glow.good ? 0x1fe0a4 : 0xff7a1a);
    });
    this.strings = st;
    this.sounding = sounding;
  }
  // Views from 10 up show the guitar alone on the bench.
  #lay(flat) {
    this.flat = flat;
    for (const o of [...this.staged, this.strap]) o.visible = !flat;
    this.bench.group.visible = flat;
    // A material only takes its own share of the reflections with a map of its own.
    const map = flat ? this.bench.environment : this.room,
      turn = new THREE.Euler().setFromQuaternion(flat ? this.Gq : new Q()),
      shine = (m, power) => {
        m.envMap = map;
        m.envMapRotation.copy(turn);
        m.envMapIntensity = power;
      };
    for (const { mesh } of this.guitar.strings) {
      mesh.castShadow = flat;
      shine(mesh.material, flat ? 1.7 : 0.5);
      mesh.material.metalness = flat ? 0.8 : 0.95;
      mesh.material.emissive.set(flat ? 0xff7a1a : 0xff3b1f);
    }
    shine(this.guitar.mat.fret, flat ? 0.95 : 0.6);
    this.guitar.dress?.(flat, shine);
    this.scene.environment = flat ? this.bench.environment : this.room;
    this.scene.environmentIntensity = flat ? 0.62 : 0.38;
    this.scene.environmentRotation.setFromQuaternion(
      flat ? this.Gq : new Q().identity(),
    );
    this.shown = this.cut = null;
  }
  // Only what presses the strings, with no hands to pose
  #press(t) {
    this.pick.visible = false;
    this.marks.hide();
    // The tuner lights a string itself; the song does not matter then.
    this.on = [];
    this.tapOn = null;
    if (this.glow) return;
    this.on = this.tl.lanes.map((lane) => {
      const c = lane[lastIndex(lane, t, (c) => c.down)];
      return c && t < c.up ? c : null;
    });
    const { taps } = this.picking,
      tap = taps[lastIndex(taps, t, (e) => e[0])];
    this.tapOn = tap && t < tap[0] + tap[1] ? tap : null;
  }
  update(t, { live = 1, pins = false, xray = false, flat = false } = {}) {
    if (!!flat !== !!this.flat) this.#lay(!!flat);
    // From above, thicker and brighter strings are easier to follow, more so
    // where the whole guitar is in the picture.
    this.guitar.fat = !flat ? 0 : flat === "whole" ? 0.0005 : 0.00026;
    if (flat) {
      this.#press(t);
      this.#strings(t, live);
      this.scene.updateMatrixWorld(true);
      return;
    }
    const P = this.player;
    this.#stand();
    this.on = [];
    this.#left(t);
    this.#right(this.part.age ?? t);
    P.commit();
    this.#strings(t, live);
    this.scene.updateMatrixWorld(true);
    const m = P.skin;
    if (m.transparent !== xray) {
      m.transparent = xray;
      m.opacity = xray ? 0.34 : 1;
      m.depthWrite = !xray;
      m.needsUpdate = true;
    }
    this.marked = pins;
    if (pins) this.#mark(t);
    else this.marks.hide();
  }
  // What a teacher would say about the arm now: a title and a line
  cue() {
    return cue(this.fret, this.t, this.#touches()[1].power > 0.5);
  }
  // Where the hands and the arms rest, and how closely
  #touches() {
    const { handL, handR, picking } = this,
      { hand } = this.fret,
      { wood } = this.guitar,
      place = (v) => v.sub(hand.W0).applyQuaternion(handL.q).add(handL.p),
      // The one of some points of the skin (in the guitar's axes) that is
      // nearest to the wood
      spot = (list, gap, r) => {
        const all = list.map((p) => gap(p.x, p.y, p.z)),
          least = Math.min(...all),
          at = new V();
        let sum = 0;
        list.forEach((p, i) => {
          const w = Math.exp((least - all[i]) / 0.0015);
          at.addScaledVector(p, w);
          sum += w;
        });
        return {
          at: this.toWorld(at.divideScalar(sum)),
          ...{ r, power: 1 - smooth((least - 0.002) / 0.006) },
        };
      },
      neck = (...p) => wood.neckGap(...p),
      thumb = place(hand.thumbAt(handL.thumb.q, hand.thumb.S));
    return [
      spot([thumb], (...p) => neck(...p) - hand.thumb.r, 0.018),
      spot(hand.seatAt(handL.ang[0]).map(place), neck, 0.02),
      spot(picking.skin(handR.p), (...p) => wood.bodyGap(...p), 0.05),
    ];
  }
  // Numbers on the nails, and where the fingers press
  #mark(t) {
    const P = this.player,
      { fret, neck, G } = this,
      back = G.clone().invert(),
      turn = this.Gq.clone().invert(),
      nails = P.hands.L.fingers.map(({ nail }, i) => {
        const bone = `finger${i + 2}-3L`;
        return {
          p: nail.p
            .clone()
            .sub(P.restP[bone])
            .applyQuaternion(P.D[bone])
            .add(P.P[bone])
            .applyMatrix4(back),
          n: nail.n.clone().applyQuaternion(P.D[bone]).applyQuaternion(turn),
        };
      });
    this.marks.update(t, {
      ...{ neck, nails, G, on: this.on, lanes: this.tl.lanes },
      sounding: this.sounding,
      place: (c) => ({
        x: fret.touch(c, t).x,
        push: fret.string(c, t).push,
      }),
      lands: (c) => fret.lands(c),
    });
    // the attack that is under way, or about to be
    const now = this.part.age ?? t,
      i = lastIndex(this.homes, now + 140);
    this.marks.strokes(now, {
      neck,
      frame: this.frames[i],
      pick: this.handR.pick?.at,
      x: this.picking.place + 0.057,
    });
  }
  toWorld(v) {
    return v.clone().applyMatrix4(this.G);
  }
  // Camera presets. Each gives a target, a direction from target to eye, an up vector and a framing width (m).
  shot(view) {
    const dir = (x, y, z) =>
        new V(x, y, z).applyQuaternion(this.Gq).normalize(),
      w = (v) => this.toWorld(v),
      hand = w(
        new V(
          this.neck.pressX(
            (this.tl.starts.length ? (this.focusHome ?? 4) : 4) + 1.4,
          ),
          0,
          0.006,
        ),
      ),
      up = new V(0, 1, 0),
      gup = dir(0, 1, 0);
    switch (view) {
      case 1:
        return { at: hand, dir: dir(0.12, -0.08, 1), up: gup, w: 0.25 };
      case 2:
        return {
          // from the neck, where the hand does not hide the pick
          at: w(new V(this.picking.place - 0.006, -0.004, 0.012)),
          dir: dir(0.92, 0.22, 0.52),
          up: gup,
          w: 0.2,
        };
      case 3:
        return {
          at: w(
            new V(this.neck.pressX((this.focusHome ?? 4) + 1.5), -0.02, -0.025),
          ),
          // from where the forearm hides neither the thumb nor the finger's base
          dir: dir(0.73, 0, -0.63),
          up: gup,
          w: 0.27,
        };
      case 4: {
        // Both hands, and where the picture is narrow, above all the left one
        const e = this.player.P.head.clone().add(new V(0.07, 0.06, 0.24)),
          { aspect } = this.cam,
          x = this.neck.pressX((this.focusHome ?? 4) + 1.5),
          at = w(new V(mix(0.1, x, clamp(1 - aspect / 5, 0.72, 0.85)), 0, 0)),
          fov = clamp((2 * Math.atan(0.6 / aspect)) / D, 44, 64);
        return { at, eye: e, up: new V(0, 0.25, 1), fov };
      }
      case 5:
        // The whole arm from the side of the neck: the elbow stays in its place
        // in the picture while the forearm swings. Alone in the picture it has
        // the words beside it, or above it where that is tall.
        const { aspect } = this.cam,
          alone = !this.area,
          beside = alone && aspect > WIDE ? 0.05 * aspect : 0,
          above = alone && !beside ? 72 / this.h : 0,
          tall = Math.max(0.62, 0.56 / (1 - above), above && 0.5 / aspect);
        return {
          at: new V(
            0.13 + beside,
            above ? 1.55 + tall * (above - 0.5) : 1.28,
            0.14 - 0.85 * beside,
          ),
          dir: new V(0.85, 0.12, 1).normalize(),
          up,
          w: 0.5,
          h: tall,
        };
      case 6:
      case 7:
      case 8:
      case 9:
        return this.#focus(view);
      default:
        // With a mouse there is a row of buttons below the guitar.
        const near = this.w < 560 && !this.area;
        return {
          at: new V(this.neck.bass ? 0.17 : 0.14, near ? 1.335 : 1.32, 0.1),
          dir: new V(0.26, 0.05, 1).normalize(),
          up,
          w: this.neck.bass ? 1.12 : 1.02,
          h: near ? 0.97 : 1.04,
        };
    }
  }
  // What a learner most needs to see around time t.
  #suggest(t) {
    const e = this.part[3],
      i = lastIndex(e, t + 700, (n) => n[0]);
    for (let j = i; j >= 0 && j > i - 12; j--)
      if (e[j][5]?.b && e[j][0] + e[j][1] > t - 300) return "bend";
    const a = lastIndex(this.homes, t + 400),
      many = (f) =>
        f && (f[1].grip?.all || f[1].notes).filter((n) => n[3] > 0).length > 2;
    if (
      many(this.frames[a]) ||
      many(this.frames[lastIndex(this.homes, t + 0.5)])
    )
      return "chord";
    return a -
      lastIndex(this.homes, t - 500) +
      lastIndex(this.homes, t + 900) -
      a >
      6
      ? "run"
      : "hand";
  }
  recentre() {
    this.cutNow = true;
    this.kindAge = 1e9;
  }
  // Close-ups from above and a little towards the bridge: the one side the knuckles never hide.
  #focus(view) {
    const t = this.t ?? 0,
      n = this.neck,
      want =
        view === 6
          ? this.orbited
            ? this.kind
            : this.#suggest(t)
          : ["bend", "run", "chord"][view - 7];
    if (
      want !== this.kind &&
      (view > 6 || !this.playing || this.kindAge > 1500)
    ) {
      this.kind = want;
      this.kindAge = 0;
    }
    const kind = (this.kind ||= "hand"),
      from = lastIndex(this.homes, t + 0.5),
      end = t + (kind === "run" ? 1500 : 250);
    let x0 = 9,
      x1 = -9,
      y = 0,
      c = 0;
    for (
      let i = Math.max(0, from);
      i < this.frames.length &&
      (i <= from || this.frames[i][0] < end || x1 < x0);
      i++
    )
      for (const e of this.frames[i][1].grip?.all || this.frames[i][1].notes)
        if (e[3] > 0) {
          const x = n.pressX(e[3]);
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y += n.stringY(e[2], x);
          c++;
        }
    if (!c) {
      x0 = x1 = n.pressX((this.focusHome ?? 4) + 1.4);
      c = 1;
    }
    const W = { hand: 0.21, bend: 0.205, run: 0.225, chord: 0.215 }[kind],
      goal = new V((x0 + x1) / 2, (y / c) * 0.5 - 0.02, 0.006),
      w = Math.max(W, x1 - x0 + 0.13),
      f = this.aimed;
    if (!f || !this.shown || this.shown.view < 6) this.aimed = { at: goal, w };
    else {
      const s = 1 - Math.exp(-this.dt / 280);
      f.at.lerp(goal, s);
      f.w = mix(f.w, w, s);
      if (f.at.distanceTo(goal) > 0.0006 || Math.abs(f.w - w) > 0.001)
        this.moving = true;
    }
    const d = {
      hand: [-0.12, 0.56, 0.8],
      bend: [-0.6, 0.6, 0.55],
      run: [-0.12, 0.56, 0.8],
      chord: [-0.4, 0.5, 0.75],
    }[kind];
    return {
      at: this.toWorld(this.aimed.at),
      id: kind === "run" ? "hand" : kind,
      dir: new V(...d).applyQuaternion(this.Gq).normalize(),
      up: new V(0, 1, 0).applyQuaternion(this.Gq),
      w: this.aimed.w,
    };
  }
  // Glide between shots so the viewer keeps their bearings; the player's-eye view cuts.
  #travel(view, id) {
    const cam = this.cam,
      was = this.shown,
      still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (
      was &&
      (was.id !== id || this.cutNow) &&
      was.guitar === this.guitarId &&
      view !== 4 &&
      was.view !== 4 &&
      !still
    )
      this.cut = { p: was.p, q: was.q, fov: was.fov, age: 0 };
    else if (was?.id !== id) this.cut = null;
    this.cutNow = false;
    const p = cam.position.clone(),
      q = cam.quaternion.clone(),
      fov = cam.fov;
    if (this.cut) {
      this.cut.age += this.dt;
      const u = smooth(this.cut.age / 480);
      if (u >= 1) this.cut = null;
      else {
        cam.position.lerpVectors(this.cut.p, p, u);
        cam.quaternion.slerpQuaternions(this.cut.q, q, u);
        cam.fov = mix(this.cut.fov, fov, u);
        this.moving = true;
      }
    }
    this.shown = {
      id,
      view,
      guitar: this.guitarId,
      p: cam.position.clone(),
      q: cam.quaternion.clone(),
      fov: cam.fov,
    };
  }
  // Where a point of the guitar (metres, its own axes) lands in the picture.
  spot(x, y, z = 0) {
    const p = this.toWorld(new V(x, y, z)).project(this.cam);
    return [((p.x + 1) / 2) * this.w, ((1 - p.y) / 2) * this.h];
  }
  // Whether the body lies under a point of the picture (flat views only,
  // where the way back from the picture is a straight line).
  covered(px, py) {
    const [ox, oy] = this.spot(0, 0),
      [ax, ay] = this.spot(0.1, 0),
      [bx, by] = this.spot(0, 0.1),
      [a, b, c, d] = [ax - ox, bx - ox, ay - oy, by - oy],
      k = 0.1 / (a * d - b * c),
      [u, v] = [px - ox, py - oy];
    return this.guitar.covers((u * d - v * b) * k, (v * a - u * c) * k);
  }
  // The neck from the front, as large as the strip allows, following the first
  // of `spans` that fits, each the lowest and highest fret in use. View 11 is
  // the whole instrument, view 12 its headstock.
  #flatShot(view, o) {
    const { w, h, dt, spans, whole, flip, head = 40, foot = 20, side = 12 } = o,
      // Of the scale length, across the picture; `centred` keeps the frets in
      // use in the middle instead of as much of the body in view as they allow
      { least = 0.42, centred } = o;
    const n = this.neck,
      half = flip ? Math.PI : 0;
    if (view === 12) {
      const { min, max } = this.guitar.headBox,
        [x0, x1] = [n.scale - 0.02, Math.max(max.x, this.guitar.tip ?? 0)],
        [y0, y1] = [Math.min(min.y, -0.045), max.y],
        // Standing up where the picture is tall, otherwise lying like the neck
        up = h > w * 0.92,
        [long, across] = up ? [h, w] : [w, h],
        // `head` and `foot` keep room beside the pegs for their letters
        fit = Math.max(
          (x1 - x0) / (long - 2 * side),
          (y1 - y0) / Math.max(60, across - head - foot),
        ),
        middle = (y0 + y1) / 2 + ((head - foot) / 2) * fit;
      this.bench.aim(this.cam, this.G, {
        ...{ w, h, wide: fit * w, turn: up ? -Math.PI / 2 : 0 },
        ...{ x: (x0 + x1) / 2, y: middle },
      });
      this.upright = up;
      return;
    }
    if (view === 11) {
      const [x0, x1] = [
          this.guitar.span[0] - 0.055,
          this.guitar.span[1] + 0.055,
        ],
        // In a tall picture it leans back, and so gets larger.
        [wide, turn] = [0.12, 0.3, 0.5, 0.7, 0.9]
          .map((a) => {
            const [c, s] = [Math.cos(a), Math.sin(a)],
              [long, across] = [x1 - x0 - 0.1, a > 0.2 ? 0.36 : 0.33];
            return [
              Math.max(
                long * c + across * s,
                (long * s + across * c) * (w / h),
              ),
              -a,
            ];
          })
          .reduce((a, b) => (b[0] < a[0] * 0.97 ? b : a));
      this.bench.aim(this.cam, this.G, {
        ...{ w, h, wide: wide * 1.02, turn: half + turn },
        x: (x0 + x1) / 2,
      });
      return;
    }
    // Every fret, with a little of the body
    const most = n.scale * 0.83,
      snug = (n.width(0.17) * w) / Math.max(40, h - head - foot),
      wide = whole ? most : clamp(snug, n.scale * least, most),
      left = n.scale * (whole ? 0.215 : 0.115) + wide / 2,
      right = n.scale + 0.014 - wide / 2;
    let goal = this.look?.goal ?? right;
    const ends = (spans?.length ? spans : [[1, 5]]).flatMap(([lo, hi]) => {
        const far = n.fretX(hi + 0.6),
          near = [far, n.fretX(Math.max(0, lo - 1.5))];
        // Close to the nut, show the open strings too if there is room.
        return lo < 4 ? [[far, n.scale + 0.013], near] : [near];
      }),
      [a, b] = ends.find(([a, b]) => b - a <= wide) || ends.at(-1);
    // Stay put while the phrase is in the picture.
    if (
      !this.look ||
      this.look.wide !== wide ||
      a < goal - wide / 2 ||
      b > goal + wide / 2 + 0.001
    )
      goal = clamp(
        centred ? (a + b) / 2 : Math.min((a + b) / 2, b - wide / 2),
        Math.min(left, right),
        Math.max(left, right),
      );
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches,
      x =
        this.look && !still
          ? mix(this.look.x, goal, 1 - Math.exp(-dt / 170))
          : goal;
    this.look = { x: Math.abs(x - goal) < 0.0004 ? goal : x, goal, wide };
    if (this.look.x !== goal) this.moving = true;
    this.bench.aim(this.cam, this.G, {
      ...{ w, h, wide, x: this.look.x, turn: half },
      drop: (head - foot) / 2,
    });
  }
  // Two pictures of one moment can stand side by side. Each keeps its own
  // camera, so one may glide or be turned while the other rests.
  #pane(n) {
    const was = this.pane ?? 0;
    if (n === was) return;
    this.panes ??= [{}, {}];
    for (const key of [
      ...["shown", "cut", "cutNow", "aimed", "kind", "kindAge", "focusHome"],
    ]) {
      this.panes[was][key] = this[key];
      this[key] = this.panes[n][key];
    }
    this.pane = n;
  }
  // `area` is where this picture lies when there are two: left and lower edge,
  // width and height.
  render(view, o) {
    const { az = 0, el = 0, zoom = 1, panX = 0, panY = 0, dt = 16 } = o,
      [w, h] = o.area ? o.area.slice(2) : [o.w, o.h];
    this.#pane(o.pane ?? 0);
    this.area = o.area;
    this.w = w;
    this.h = h;
    if (view > 9) {
      this.moving = false;
      this.#flatShot(view, { dt, ...o });
      this.#shoot(1.08);
      return;
    }
    const home = this.#home(this.t ?? 0);
    this.focusHome =
      this.focusHome == null || !this.playing
        ? home
        : mix(this.focusHome, home, 1 - Math.exp(-dt / 260));
    this.dt = dt;
    this.moving = false;
    this.kindAge = (this.kindAge ?? 1e9) + dt;
    this.orbited = !!(az || el || panX || panY || zoom !== 1);
    this.cam.aspect = w / h;
    const s = this.shot(view),
      cam = this.cam;
    cam.fov = s.fov ? s.fov / clamp(zoom, 0.5, 4) : 30;
    cam.up.copy(s.up).normalize();
    this.player.meshes.hair.visible =
      this.player.meshes.brow.visible =
      this.player.meshes.lash.visible =
        view !== 4;
    cam.near = view === 4 ? 0.1 : 0.02;
    cam.far = 30; // (the bench sets its own)
    if (s.eye) {
      cam.position.copy(s.eye);
      cam.lookAt(s.at);
      cam.rotateY(az * 0.5);
      cam.rotateX(-el * 0.5);
    } else {
      const tan = Math.tan((cam.fov * D) / 2),
        dist =
          Math.max((s.h ?? s.w * 0.62) / 2 / tan, s.w / 2 / tan / cam.aspect) /
          zoom,
        right = cam.up.clone().cross(s.dir).normalize(),
        d = s.dir.clone().applyAxisAngle(cam.up, az).applyAxisAngle(right, -el);
      const at = s.at
        .clone()
        .addScaledVector(right, panX * 0.01 * s.w)
        .addScaledVector(cam.up, panY * 0.01 * s.w);
      cam.position.copy(at).addScaledVector(d, dist);
      cam.lookAt(at);
      // How much pan a pixel is worth, for what follows a finger
      this.grain = (200 * tan * dist) / h / s.w;
    }
    this.#travel(view, s.id ?? view);
    // From where the whole arm shows, numbers would only hide the hand.
    this.marks.group.visible = view > 0 && view !== 5 && this.marked;
    if (this.marks.group.visible) this.marks.aim(cam, view, this.G, h);
    const spots =
      this.marked && (view === 3 || view === 5) ? this.#touches() : [];
    // The elbow touches nothing. It is what stays in its place.
    if (view === 5 && this.marked) {
      const { elbowL } = this.player,
        out = cam.position.clone().sub(elbowL).setLength(0.036);
      spots.push({ at: out.add(elbowL), r: 0.036, power: 1 });
    }
    this.touch.aim(cam, spots);
    cam.updateProjectionMatrix();
    this.#shoot(1.05);
  }
  #shoot(exposure) {
    const r = this.r,
      old = [r.toneMapping, r.toneMappingExposure];
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = exposure;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    if (this.area) {
      r.setViewport(...this.area);
      r.setScissor(...this.area);
      r.setScissorTest(true);
      // Nothing moved since the first picture, so its shadows still hold.
      r.shadowMap.autoUpdate = !!this.pane;
    }
    r.render(this.scene, this.cam);
    r.shadowMap.autoUpdate = true;
    if (this.area) {
      const { x, y } = r.getSize(new THREE.Vector2());
      r.setScissorTest(false);
      r.setViewport(0, 0, x, y);
    }
    [r.toneMapping, r.toneMappingExposure] = old;
  }
}
