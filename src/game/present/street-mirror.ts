import * as THREE from "three";
import { BundleGroup, type WebGPURenderer } from "three/webgpu";
import { inTurn, type Turn } from "../kernel/scalar.ts";
import { lendEnvironment } from "./scene-environment.ts";
import { EYE_HEIGHT, STREET_NODE } from "../vehicle/street-node.ts";

/** A face of the cube is drawn every so many frames. */
const EVERY = 2;
const FACES = 6;
/** The cube is drawn again once its car has moved this far (m), and for a car standing still every so many frames: the light turns, pictures arrive. */
const STEP = 0.3;
const REST = 120;
const NEAR = 0.4;
const FAR = 350;
/** A prop smaller than this (m, its bounding sphere's radius) is not mirrored: it is a pixel or two there, and cars knock those about. */
const SMALL = 1.2;

/** `source` as the cube draws it: itself, but a ground its colours and picture alone. It reads the tyre marks' picture, which is another texture every few frames, and a recorded draw keeps the textures it was made with. */
function mirrored(source: THREE.Material): THREE.Material {
  if (!(source instanceof THREE.MeshStandardMaterial) || source.userData.ground === undefined) return source;
  const { color, map, vertexColors, side, depthWrite, polygonOffset, polygonOffsetFactor, polygonOffsetUnits } = source;
  return new THREE.MeshStandardMaterial({ color, map, vertexColors, side, depthWrite, polygonOffset, polygonOffsetFactor, polygonOffsetUnits, roughness: 1, metalness: 0 });
}

function isLamp(object: THREE.Object3D): object is THREE.DirectionalLight | THREE.HemisphereLight | THREE.AmbientLight {
  return object instanceof THREE.DirectionalLight || object instanceof THREE.HemisphereLight || object instanceof THREE.AmbientLight;
}

/**
 * Draws the course round the watched car into the cube its paint, chrome and glass mirror (`STREET_NODE`): one face every `EVERY` frames, from copies of the course's meshes
 * on a stage of their own, their draws recorded once and replayed. Cars, dummies and shadows are not in it.
 */
export class StreetMirror {
  private readonly rig = new THREE.CubeCamera(NEAR, FAR, STREET_NODE.targets[0] as unknown as THREE.WebGLCubeRenderTarget);
  private readonly stage = new THREE.Scene();
  private bundle = new BundleGroup();
  private readonly looks = new Map<THREE.Material, THREE.Material>();
  private readonly lights = new Map<ReturnType<typeof lampOf>, ReturnType<typeof lampOf>>();
  private readonly turn: Turn;
  private wanted: THREE.Object3D | null = null;
  private readonly at = new THREE.Vector3();
  private course: THREE.Object3D | null = null;
  private parts = 0;
  /** The course's copies have their shaders and are recorded: the cube can be drawn. */
  private built = false;
  private frame = 0;
  /** The frame the last round of faces began in. */
  private drawnAt = -REST;
  private face = 0;
  /** Which of the node's two cubes is being drawn. */
  private back: 0 | 1 = 0;
  private recorded = -1;
  private readonly clear = new THREE.Color();

  /** `turn` runs this renderer's compiles one at a time: two at once share three's one record of the compile under way. */
  constructor(turn: Turn = inTurn()) {
    this.turn = turn;
  }

  /** The course to mirror and where its watched car stands, before each frame; null: nothing but the sky. */
  aim(course: THREE.Object3D | null, at: THREE.Vector3 | null): void {
    this.wanted = at === null ? null : course;
    if (at !== null) this.at.copy(at);
  }

  /** Before each draw and compile of `scene`: the sky beside the street is its environment as it now is. A shader built without one binds an empty texture. */
  follow(scene: THREE.Scene): void {
    if (scene.environment !== null && STREET_NODE.value !== scene.environment) STREET_NODE.value = scene.environment;
  }

  /** Before a frame of `scene` is drawn: at most one face of the cube. Leaves its own target on the renderer. */
  draw(renderer: WebGPURenderer, scene: THREE.Scene): void {
    this.follow(scene);
    if (this.wanted !== this.course || (this.course !== null && this.course.children.length !== this.parts)) this.stand(this.wanted, scene, renderer);
    if (!this.built || ++this.frame % EVERY !== 0) return;
    if (this.face === 0 && !this.begin(scene)) return;
    const pictures = this.pictures(renderer);
    if (pictures !== this.recorded) {
      this.recorded = pictures;
      this.bundle.needsUpdate = true;
    }
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear as never);
    // Alpha 0 is where the cube holds nothing and the sky shows.
    renderer.setClearColor(0x000000, 0);
    const target = STREET_NODE.targets[this.back];
    // The mips are made once all six faces are new.
    Reflect.set(target.texture, "mipmapsAutoUpdate", this.face === FACES - 1);
    renderer.setRenderTarget(target, this.face);
    renderer.render(this.stage, this.rig.children[this.face] as THREE.PerspectiveCamera);
    renderer.setClearColor(this.clear, alpha);
    this.face = (this.face + 1) % FACES;
    if (this.face !== 0) return;
    STREET_NODE.show(target, this.rig.position);
    this.back = this.back === 0 ? 1 : 0;
  }

  /** A new round of the six faces from where the car stands now; false when it has not moved and the last is new enough. */
  private begin(scene: THREE.Scene): boolean {
    const { rig, at } = this;
    const eye = rig.position;
    const moved = Math.abs(at.x - eye.x) + Math.abs(at.y + EYE_HEIGHT - eye.y) + Math.abs(at.z - eye.z) >= STEP;
    if (!moved && this.frame - this.drawnAt < REST) return false;
    this.drawnAt = this.frame;
    eye.set(at.x, at.y + EYE_HEIGHT, at.z);
    rig.updateMatrixWorld(true);
    this.light(scene);
    return true;
  }

  /** The stage in the haze, sky and lamps `scene` has now. */
  private light(scene: THREE.Scene): void {
    this.stage.fog = scene.fog;
    lendEnvironment(scene, this.stage);
    for (const [light, own] of this.lights) {
      own.color.copy(light.color);
      own.intensity = light.intensity;
      own.position.copy(light.position);
      if (light instanceof THREE.DirectionalLight && own instanceof THREE.DirectionalLight) own.target.position.copy(light.target.position);
      if (light instanceof THREE.HemisphereLight && own instanceof THREE.HemisphereLight) own.groundColor.copy(light.groundColor);
    }
  }

  /** Changes when a recorded draw may no longer hold what its material shows: a picture that arrived is a new texture on the GPU, a material marked for update has another shader. */
  private pictures(renderer: WebGPURenderer): number {
    const { textures, texturesSize } = renderer.info.memory;
    let sum = textures + texturesSize;
    for (const source of this.looks.keys()) sum += source.version;
    return sum;
  }

  /**
   * Copies `course` onto the stage, nothing of it for null; the cube is not mirrored until its six faces show it. The copies' shaders are built between the next frames, then their draws
   * recorded: three compiles nothing that is in a bundle, and the first draw would build them all in its frame.
   */
  private stand(course: THREE.Object3D | null, scene: THREE.Scene, renderer: WebGPURenderer): void {
    STREET_NODE.amount.value = 0;
    this.built = false;
    this.face = 0;
    this.recorded = -1;
    this.drawnAt = this.frame - REST;
    this.course = course;
    this.parts = course?.children.length ?? 0;
    this.stage.clear();
    this.lights.clear();
    for (const [source, look] of this.looks) if (look !== source) look.dispose();
    this.looks.clear();
    if (course === null) return;
    const copies: THREE.Mesh[] = [];
    course.updateMatrixWorld(true);
    course.traverseVisible((object) => {
      const own = object instanceof THREE.Mesh ? this.copy(object) : null;
      if (own !== null) copies.push(own);
    });
    this.stage.add(...copies);
    scene.traverseVisible((object) => {
      if (!isLamp(object)) return;
      const own = lampOf(object);
      this.lights.set(object, own);
      this.stage.add(own);
      if (own instanceof THREE.DirectionalLight) this.stage.add(own.target);
    });
    this.light(scene);
    const { rig } = this;
    if (rig.coordinateSystem !== renderer.coordinateSystem) {
      rig.coordinateSystem = renderer.coordinateSystem;
      rig.updateCoordinateSystem();
    }
    const bundle = new BundleGroup();
    this.bundle = bundle;
    const compile = async (): Promise<void> => {
      // Another course came before its turn.
      if (this.bundle !== bundle) return;
      renderer.setRenderTarget(STREET_NODE.targets[this.back], 0);
      await renderer.compileAsync(this.stage, rig.children[0] as THREE.PerspectiveCamera);
    };
    this.turn(compile).then(
      () => {
        if (this.bundle !== bundle) return;
        bundle.add(...copies);
        this.stage.add(bundle);
        this.built = true;
      },
      (err: unknown) => console.error("Crush Stream street reflections failed to build", err),
    );
  }

  /** `mesh` to be drawn again from its own geometry and instances; null for one the cube leaves out. */
  private copy(mesh: THREE.Mesh): THREE.Mesh | null {
    const { geometry, material } = mesh;
    if (Array.isArray(material) || material.transparent) return null;
    if (mesh instanceof THREE.InstancedMesh) {
      if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
      if (geometry.boundingSphere!.radius < SMALL) return null;
    }
    let look = this.looks.get(material);
    if (look === undefined) this.looks.set(material, (look = mirrored(material)));
    let own: THREE.Mesh;
    if (mesh instanceof THREE.InstancedMesh) {
      const instanced = new THREE.InstancedMesh(geometry, look, 0);
      instanced.instanceMatrix = mesh.instanceMatrix;
      instanced.instanceColor = mesh.instanceColor;
      instanced.count = mesh.count;
      own = instanced;
    } else own = new THREE.Mesh(geometry, look);
    own.renderOrder = mesh.renderOrder;
    own.frustumCulled = false;
    own.matrixAutoUpdate = false;
    own.matrixWorldAutoUpdate = false;
    own.matrixWorld.copy(mesh.matrixWorld);
    return own;
  }
}

/** A copy of `light` that casts no shadow: a shadow drawn for the cube would be drawn again for every face. */
function lampOf(light: THREE.DirectionalLight | THREE.HemisphereLight | THREE.AmbientLight): THREE.DirectionalLight | THREE.HemisphereLight | THREE.AmbientLight {
  const own = light.clone();
  own.castShadow = false;
  return own;
}
