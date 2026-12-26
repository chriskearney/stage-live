// Where the hands and the arm rest, as light on skin and wood.
import * as THREE from "three";
const SPOTS = 4;

export class Touch {
  constructor() {
    // Seen from the camera, with how far the light goes, and how bright it is
    this.at = {
      value: Array.from({ length: SPOTS }, () => new THREE.Vector4(0, 0, 0, 1)),
    };
    this.lit = { value: Array(SPOTS).fill(0) };
  }
  // Lets a material show the light: a ring round every spot, on whatever is near
  paint(material) {
    material.onBeforeCompile = (s) => {
      s.uniforms.touchAt = this.at;
      s.uniforms.touchLit = this.lit;
      s.fragmentShader = s.fragmentShader
        .replace(
          "void main() {",
          `uniform vec4 touchAt[${SPOTS}];
uniform float touchLit[${SPOTS}];
void main() {`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
for (int i = 0; i < ${SPOTS}; i++) {
  float far = length(vViewPosition + touchAt[i].xyz) / touchAt[i].w,
    lit = touchLit[i] * min(1.0, 0.5 * exp(-2.6 * far * far) + smoothstep(0.17, 0.0, abs(far - 0.92)));
  diffuseColor.rgb *= 1.0 - 0.75 * lit;
  totalEmissiveRadiance += lit * vec3(0.0, 0.26, 1.1);
}`,
        );
    };
    material.needsUpdate = true;
  }
  // Fitted to a camera just before the picture is taken. `spots`: { at, r,
  // power } in the world
  aim(cam, spots) {
    cam.updateMatrixWorld();
    for (let i = 0; i < SPOTS; i++) {
      const s = spots[i];
      this.lit.value[i] = s?.power ?? 0;
      if (!s) continue;
      const p = s.at.clone().applyMatrix4(cam.matrixWorldInverse);
      this.at.value[i].set(p.x, p.y, p.z, s.r);
    }
  }
}
