import * as THREE from "three";
import { cubeTexture, float, materialEnvIntensity, max, positionWorld, smoothstep, uniform } from "three/tsl";
import { BundleGroup, CubeRenderTarget, PMREMNode, type WebGPURenderer } from "three/webgpu";

/** SPIKE: the course round the car, drawn into a small cube one face a frame, mirrored by paint, chrome and glass where the cube holds something and by the sky where it does not. */
const SIZE = 256;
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

/** What of a course is not mirrored: what a car knocks about, and what lies flat on the road. */
const LEFT_OUT = /^prop:(cone|crate|tyre-stack|bush|chevron|barrier-block|asset-)|^ground-depth|^marking|^runoff/;
/** A face is drawn every so many frames. */
const EVERY = 2;
/** Frames between two looks for a new course. */
const LOOK_EVERY = 60;
const MAPS = ["map", "emissiveMap", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "alphaMap", "bumpMap"] as const;
/** The ground reads the skid marks' picture, which is another texture every few frames: mirrored, it is its colour alone. */
const plain = (m: THREE.MeshStandardMaterial): THREE.Material => new THREE.MeshStandardMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors, roughness: 1, metalness: 0 });
/** The cube is drawn again once its car has moved this far (m). */
const STEP = 0.3;

export class StreetMirror {
  readonly node = new StreetNode(new THREE.CubeTexture() as any);
  on = true;
  ms = 0;
  drawn = 0;
  asked = 0;
  private readonly rig = new THREE.CubeCamera(0.4, 350, this.node.target as any);
  /** The course alone, its draws recorded once and replayed: a face costs no walk of the game's scene. */
  private readonly stage = new THREE.Scene();
  private bundle: BundleGroup | null = null;
  private readonly lights = new Map<THREE.Light, THREE.Light>();
  private face = 0;
  private art: THREE.Object3D | null = null;
  private found: THREE.Object3D | null = null;
  private seen = 0;
  private recorded = -1;
  private builtAt = 0;
  private readonly next = new THREE.Vector3(1e9, 0, 0);

  follow(environment: THREE.Texture | null): void {
    if (environment !== null && (this.node as any).value !== environment) (this.node as any).value = environment;
  }

  /** Changes when any of the course's materials or their pictures did. */
  private pictures(): number {
    let sum = 0;
    for (const mesh of (this.bundle as any).children as THREE.Mesh[]) for (const m of [mesh.material].flat() as any[]) { sum += m.version; for (const key of MAPS) if (m[key]) sum += m[key].version * 31 + m[key].source.version * 7 + m[key].id; }
    return sum;
  }

  private build(scene: THREE.Scene, art: THREE.Object3D): void {
    this.builtAt = performance.now();
    if (this.bundle !== null) this.stage.remove(this.bundle as any);
    const bundle = (this.bundle = new BundleGroup());
    (bundle as any).static = true;
    art.updateMatrixWorld(true);
    art.traverseVisible((o) => {
      const mesh = o as THREE.InstancedMesh;
      if (!mesh.isMesh || LEFT_OUT.test(mesh.name)) return;
      const material = (mesh.material as THREE.Material).userData.ground !== undefined ? plain(mesh.material as THREE.MeshStandardMaterial) : mesh.material;
      const copy = mesh.isInstancedMesh ? new THREE.InstancedMesh(mesh.geometry, material, 0) : new THREE.Mesh(mesh.geometry, material);
      if (mesh.isInstancedMesh) { (copy as THREE.InstancedMesh).instanceMatrix = mesh.instanceMatrix; (copy as THREE.InstancedMesh).instanceColor = mesh.instanceColor; (copy as THREE.InstancedMesh).count = mesh.count; }
      copy.matrixAutoUpdate = false; copy.matrixWorldAutoUpdate = false; copy.matrixWorld.copy(mesh.matrixWorld); copy.frustumCulled = false;
      (bundle as any).add(copy);
    });
    this.stage.add(bundle as any);
    for (const mine of this.lights.values()) this.stage.remove(mine);
    this.lights.clear();
    scene.traverseVisible((o) => {
      const light = o as THREE.Light;
      if (!light.isLight || (light as any).isSpotLight || (light as any).isPointLight) return;
      const mine = light.clone();
      mine.castShadow = false;
      this.lights.set(light, mine);
      this.stage.add(mine);
      if ((mine as any).target) this.stage.add((mine as any).target);
    });
  }

  /** Before the frame: one face of the cube, seen from over the car the camera is on. */
  update(renderer: WebGPURenderer, scene: THREE.Scene): void {
    (this.node as any).amount.value = this.on ? 1 : 0;
    if (!this.on) return;
    this.asked++;
    const t0 = performance.now();
    const engine = (globalThis as any).__crush;
    if (this.asked % LOOK_EVERY === 1 || this.art === null || this.art.parent === null) this.found = scene.getObjectByName("track-art") ?? null;
    if (this.asked % EVERY !== 0) return;
    const art = this.found;
    if (art === null) return;
    const fresh = art !== this.art || art.children.length !== this.seen;
    if (fresh) { this.art = art; this.seen = art.children.length; this.build(scene, art); }
    const { rig, stage } = this;
    if (rig.coordinateSystem !== (renderer.coordinateSystem as any)) { rig.coordinateSystem = renderer.coordinateSystem as any; rig.updateCoordinateSystem(); }
    if (this.face === 0) {
      const at = engine?.cars?.[Math.max(0, engine.seat?.carIndex ?? 0)]?.group.position;
      if (!at) return;
      if (!fresh && Math.abs(at.x - this.next.x) + Math.abs(at.z - this.next.z) < STEP) { this.ms += performance.now() - t0; return; }
      this.next.copy(at);
      this.node.eye.value.set(at.x, at.y + 0.9, at.z);
      rig.position.copy(this.node.eye.value);
      rig.updateMatrixWorld(true);
      stage.fog = scene.fog; stage.environmentIntensity = scene.environmentIntensity;
      Reflect.set(stage, "environmentNode", Reflect.get(scene, "environmentNode")); stage.environment = scene.environment;
      // A recording keeps the textures it was made with, and a course's pictures arrive after it stands.
      // A change of tier swaps the detail pictures; for its first seconds a course still loads its own.
      const pictures = this.pictures() + (engine.cine?.tier?.length ?? 0) * 1e6 + (engine.cine?.tier?.charCodeAt(0) ?? 0) * 1e7 + Math.min(20, Math.floor((performance.now() - this.builtAt) / 500)) * 1e9; if (pictures !== this.recorded) { this.recorded = pictures; (this.bundle as any).needsUpdate = true; }
      for (const [light, mine] of this.lights) { mine.color.copy(light.color); mine.intensity = light.intensity; mine.position.copy(light.position); if ((mine as any).target) (mine as any).target.position.copy((light as any).target.position); if ((mine as any).groundColor) (mine as any).groundColor.copy((light as any).groundColor); }
    }
    const clear = renderer.getClearColor(new THREE.Color() as any).clone(), alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    (this.node.target.texture as any).mipmapsAutoUpdate = this.face === 5;
    renderer.setRenderTarget(this.node.target as any, this.face);
    renderer.render(stage, rig.children[this.face] as THREE.Camera);
    this.face = (this.face + 1) % 6;
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    this.ms += performance.now() - t0;
    this.drawn++;
  }
}

export const STREET = new StreetMirror();
(globalThis as any).__street = STREET;
