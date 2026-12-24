import * as THREE from "three";
import { cubeTexture, float, materialEnvIntensity, max, positionWorld, smoothstep, uniform } from "three/tsl";
import { CubeRenderTarget, PMREMNode, type WebGPURenderer } from "three/webgpu";

/** SPIKE: the course round the car, drawn into a small cube one face a frame, mirrored by paint, chrome and glass where the cube holds something and by the sky where it does not. */
const SIZE = 256;
const LAYER = 9;
/** A car this far (m) from the cube's middle begins to lose it, and has the sky alone from the second. */
const FADE = [25, 45] as const;
/** Mip levels a full roughness climbs. */
const ROUGH_LEVELS = 6;

class StreetNode extends PMREMNode {
  readonly target = new CubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  readonly eye = uniform(new THREE.Vector3());
  readonly amount = uniform(1);

  override setup(builder: any): any {
    const sky = (super.setup as any)(builder);
    const level = builder.context.getTextureLevel(this);
    // The diffuse light asks with roughness 1, a constant: it stays the sky's.
    if (level.isConstNode || level.node?.isConstNode) return sky;
    const direction = builder.context.getUV(this, builder);
    const lod = level.mul(float(1.7).sub(level.mul(0.7))).mul(ROUGH_LEVELS);
    const street = cubeTexture(this.target.texture, direction).level(lod);
    const near = float(1).sub(smoothstep(FADE[0], FADE[1], positionWorld.distance(this.eye)));
    const share = street.a.mul(near).mul(this.amount);
    // The street is light as it is; the environment's strength is the sky's only.
    return sky.mul(float(1).sub(share)).add(street.rgb.mul(near).mul(this.amount).div(max(materialEnvIntensity, 1e-3)));
  }
}

const NOTHING = (): void => {};

export class StreetMirror {
  readonly node = new StreetNode(new THREE.CubeTexture() as any);
  on = true;
  /** Faces drawn a frame. */
  faces = 1;
  ms = 0;
  drawn = 0;
  private readonly rig = new THREE.CubeCamera(0.4, 350, this.node.target as any);
  private face = 0;
  private art: THREE.Object3D | null = null;
  private seen = 0;

  follow(environment: THREE.Texture | null): void {
    if (environment !== null && (this.node as any).value !== environment) (this.node as any).value = environment;
  }

  /** Before the frame: one face of the cube, seen from over the car the camera looks at. */
  update(renderer: WebGPURenderer, scene: THREE.Scene): void {
    (this.node as any).amount.value = this.on ? 1 : 0;
    if (!this.on) return;
    const t0 = performance.now();
    const engine = (globalThis as any).__crush;
    const art = scene.getObjectByName("track-art") ?? null;
    if (art === null) return;
    if (art !== this.art || art.children.length !== this.seen) {
      this.art = art;
      this.seen = art.children.length;
      art.traverse((o) => o.layers.enable(LAYER));
    }
    const lights: THREE.Light[] = [];
    scene.traverseVisible((o) => { if ((o as any).isLight) { o.layers.enable(LAYER); if ((o as any).shadow) lights.push(o as THREE.Light); } });
    const { rig } = this;
    if (rig.coordinateSystem !== (renderer.coordinateSystem as any)) {
      rig.coordinateSystem = renderer.coordinateSystem as any;
      rig.updateCoordinateSystem();
      rig.layers.set(LAYER);
    }
    if (this.face === 0) {
      const at = engine?.cars?.[Math.max(0, engine.seat?.carIndex ?? 0)]?.group.position ?? engine?.view?.look;
      if (at) this.node.eye.value.set(at.x, at.y + 0.9, at.z);
      rig.position.copy(this.node.eye.value);
      rig.updateMatrixWorld(true);
    }
    const { onBeforeRender, onAfterRender, matrixWorldAutoUpdate, background } = scene;
    const shadows = lights.map((l) => (l as any).shadow.autoUpdate);
    for (const l of lights) (l as any).shadow.autoUpdate = false;
    scene.onBeforeRender = NOTHING; scene.onAfterRender = NOTHING; scene.matrixWorldAutoUpdate = false; scene.background = null;
    const clear = renderer.getClearColor(new THREE.Color() as any).clone(), alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    const { texture } = this.node.target;
    for (let n = 0; n < this.faces; n++) {
      (texture as any).mipmapsAutoUpdate = this.face === 5;
      renderer.setRenderTarget(this.node.target as any, this.face);
      renderer.render(scene, rig.children[this.face] as THREE.Camera);
      this.face = (this.face + 1) % 6;
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    scene.onBeforeRender = onBeforeRender; scene.onAfterRender = onAfterRender; scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate; scene.background = background;
    lights.forEach((l, i) => { (l as any).shadow.autoUpdate = shadows[i]; });
    this.ms += performance.now() - t0;
    this.drawn++;
  }
}

export const STREET = new StreetMirror();
(globalThis as any).__street = STREET;
