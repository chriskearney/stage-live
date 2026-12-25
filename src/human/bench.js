// The guitar on its own, lying on the front panel and lit like a catalogue
// photo. Everything here is in the guitar's own space (see guitar.js).
import * as THREE from "three";
const V = THREE.Vector3;

// Softboxes for the reflections. Nothing bright sits straight in front, or the
// flat, lacquered surfaces would turn milky.
function softboxes(renderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x3a342d);
  const lamp = (color, power, w, h, ...at) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(power),
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  lamp(0xffefd8, 15, 3.4, 2.2, -2.6, 3.4, 2.4);
  lamp(0xfff6e8, 9, 7, 0.7, 0.6, 4, 0.6);
  lamp(0xdfe9ff, 4, 1.2, 3.4, 4.4, 0.4, 1.4);
  lamp(0xffdcb0, 1.6, 8, 2.4, 0, -4, 1.2);
  lamp(0xffe9cf, 0.75, 3, 2.4, -1.6, 1.4, 5);
  const pm = new THREE.PMREMGenerator(renderer),
    map = pm.fromScene(s, 0.02).texture;
  pm.dispose();
  return map;
}

export class Bench {
  constructor(renderer) {
    this.r = renderer;
    this.environment = softboxes(renderer);
    this.group = new THREE.Group();
    this.group.visible = false;
    const key = (this.key = new THREE.DirectionalLight(0xffeed6, 2.1));
    key.castShadow = true;
    key.shadow.intensity = 0.62;
    key.shadow.mapSize.set(2048, 1024);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.0002;
    key.shadow.camera.near = 0.3;
    key.shadow.camera.far = 2.4;
    const fill = new THREE.DirectionalLight(0xfff4e4, 0.5);
    fill.position.set(0.5, -0.5, 1);
    this.card = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.group.add(key, key.target, fill, fill.target, this.card);
  }
  // The colour of the guitar's shadow goes with the panel under it.
  shade(color) {
    this.card.material.color.set(color);
  }
  // Move the light and the shadow under another guitar.
  fit(guitar, neck) {
    this.guitar = guitar;
    guitar.group.add(this.group);
    this.long = neck.scale + 0.7;
    this.mid = (neck.scale + 0.02) / 2;
    this.card.scale.set(this.long, 0.68, 1);
    this.card.position.set(this.mid, 0, guitar.backZ - 0.003);
    this.stale = true;
  }
  // The shadow on the panel: the guitar's outline, spread out and shifted away
  // from the lamp. It never changes, so it is made once and stays soft.
  #shadow() {
    this.stale = false;
    const W = 1024,
      H = Math.round((W * 0.68) / this.long),
      target = new THREE.WebGLRenderTarget(W, H),
      cam = new THREE.OrthographicCamera(
        -this.long / 2,
        this.long / 2,
        0.34,
        -0.34,
        0.01,
        3,
      ),
      scene = new THREE.Scene(),
      parent = this.guitar.group.parent,
      { position, quaternion } = this.guitar.group.clone(false),
      r = this.r,
      old = r.getRenderTarget();
    scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0 });
    this.group.visible = false;
    scene.add(this.guitar.group);
    this.guitar.group.position.set(0, 0, 0);
    this.guitar.group.quaternion.identity();
    cam.position.set(this.mid, 0, 1);
    r.setRenderTarget(target);
    r.clear();
    r.render(scene, cam);
    const data = new Uint8Array(W * H * 4);
    r.readRenderTargetPixels(target, 0, 0, W, H, data);
    r.setRenderTarget(old);
    target.dispose();
    parent.add(this.guitar.group);
    this.guitar.group.position.copy(position);
    this.guitar.group.quaternion.copy(quaternion);
    this.guitar.group.updateMatrixWorld(true);
    this.group.visible = true;
    const make = () => {
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        return c;
      },
      shape = make(),
      sheet = make(),
      g = sheet.getContext("2d"),
      img = new ImageData(new Uint8ClampedArray(data.buffer), W, H);
    shape.getContext("2d").putImageData(img, 0, 0);
    const mm = (v) => (v / 1000 / this.long) * W;
    // Rows come back bottom first, which is also how the texture reads them.
    for (const [x, y, spread, dark] of [
      [5, -7, 5, 0.42],
      [15, -22, 17, 0.4],
    ]) {
      const n = 90;
      g.globalAlpha = 1 - (1 - dark) ** (1.9 / n);
      for (let i = 0; i < n; i++) {
        const a = i * 2.39996,
          d = spread * Math.sqrt(-Math.log(1 - (i + 0.5) / (n + 6)));
        g.drawImage(shape, mm(x + d * Math.cos(a)), mm(y + d * Math.sin(a)));
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#fff";
    g.fillRect(0, 0, W, H);
    const map = new THREE.CanvasTexture(sheet);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = false;
    this.card.material.map?.dispose();
    this.card.material.map = map;
    this.card.material.needsUpdate = true;
  }
  // Point the camera straight down at the guitar. `x` is the middle of the
  // picture along the neck, `wide` the metres it spans, `drop` moves it down.
  aim(cam, G, { w, h, x, y = 0, wide, turn = 0, drop = 0 }) {
    if (this.stale) this.#shadow();
    cam.fov = 9;
    cam.aspect = w / h;
    const tall = wide / cam.aspect,
      far = tall / 2 / Math.tan((cam.fov * Math.PI) / 360),
      up = new V(0, 1, 0).applyAxisAngle(new V(0, 0, 1), turn),
      at = new V(x, y, 0).addScaledVector(up, (drop / h) * tall),
      seen = this.key.shadow.camera,
      half = wide / 2 + 0.03;
    // The shadow map covers only what is in the picture, so strings cast one.
    this.key.position.set(x - 0.3, 0.5, 1);
    this.key.target.position.set(x, 0, 0);
    if (seen.right !== half) {
      seen.left = -half;
      seen.right = half;
      seen.top = Math.min(0.3, half * 0.6);
      seen.bottom = -seen.top;
      seen.updateProjectionMatrix();
    }
    cam.near = 0.1;
    cam.far = far + 2;
    cam.up.copy(up).transformDirection(G);
    cam.position.copy(at).setZ(far).applyMatrix4(G);
    cam.lookAt(at.applyMatrix4(G));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }
}
