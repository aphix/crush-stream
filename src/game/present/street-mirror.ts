import * as THREE from "three";
import { BundleGroup, type WebGPURenderer } from "three/webgpu";
import { inTurn, type Turn } from "../kernel/scalar.ts";
import { lendEnvironment } from "./scene-environment.ts";
import { EYE_HEIGHT, STREET } from "../vehicle/street-node.ts";

/** A face of the cube is drawn every so many frames. */
const EVERY = 2;
const FACES = 6;
/** The cube is drawn again once its car has moved this far (m), and for a car standing still every so many frames: the light turns, pictures arrive. */
const STEP = 0.3;
const REST = 120;
/** The lens of three's own `CubeCamera` (degrees): below 0 it turns the picture over, which the sides' views, held upside down, turn back. */
const FACE_FOV = -90;
const NEAR = 0.4;
const FAR = 350;
/** A prop smaller than this (m, its bounding sphere's radius) is not mirrored: it is a pixel or two there, and cars knock those about. */
const SMALL = 1.2;

/** A ground's `source` as the cube draws it: its colours and picture alone. Its own look mirrors the street itself when wet, and a recorded draw keeps the cube it was made with. */
function plainGround(source: THREE.MeshStandardMaterial): THREE.Material {
  const { color, map, vertexColors, side, depthWrite, polygonOffset, polygonOffsetFactor, polygonOffsetUnits } = source;
  return new THREE.MeshStandardMaterial({ color, map, vertexColors, side, depthWrite, polygonOffset, polygonOffsetFactor, polygonOffsetUnits, roughness: 1, metalness: 0 });
}

/** What lights the whole course: lamp posts' and cars' own lights are not in the cube. */
type Lamp = THREE.DirectionalLight | THREE.HemisphereLight | THREE.AmbientLight;

/** three keeps a record of every draw of `copies` until they say they are disposed; what they share with the course (geometry, instances, materials) stays. */
function letGo(copies: readonly THREE.Mesh[]): void {
  for (const copy of copies) (copy as THREE.EventDispatcher<{ dispose: object }>).dispatchEvent({ type: "dispose" });
}

function isLamp(object: THREE.Object3D): object is Lamp {
  return object instanceof THREE.DirectionalLight || object instanceof THREE.HemisphereLight || object instanceof THREE.AmbientLight;
}

/**
 * Draws the course round the watched car into the cube its paint, chrome and glass mirror (`STREET`): one face every `EVERY` frames, from copies of the course's meshes
 * on a stage of their own, their draws recorded once and replayed. Cars, dummies and shadows are not in it.
 */
export class StreetMirror {
  private readonly rig = new THREE.CubeCamera(NEAR, FAR, STREET.targets[0] as unknown as THREE.WebGLCubeRenderTarget);
  private readonly stage = new THREE.Scene();
  /**
   * The one camera every face is drawn with, given each face's view in turn: three keeps one record of a mesh for all cameras of a target, and a replayed draw takes its view from the camera the
   * record was made with last, so six cameras would soon draw six times the same side.
   */
  private readonly camera = new THREE.PerspectiveCamera(FACE_FOV, 1, NEAR, FAR);
  /** The copies as they are drawn once their shaders stand: recorded, or a plain group. */
  private bundle: THREE.Group = new THREE.Group();
  private copies: THREE.Mesh[] = [];
  /** The course's materials, and by the same index what each is drawn in here: itself, or a ground's plain look. */
  private readonly sources: THREE.Material[] = [];
  private readonly looks: THREE.Material[] = [];
  /** The scene's lamps, and by the same index their copies here. */
  private readonly lamps: Lamp[] = [];
  private readonly ownLamps: Lamp[] = [];
  private readonly turn: Turn;
  private readonly recording: boolean;
  private wanted: THREE.Object3D | null = null;
  /** The FX tier now drawn mirrors the street. */
  private shown = true;
  private readonly at = new THREE.Vector3();
  private course: THREE.Object3D | null = null;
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

  /** `turn` runs this renderer's compiles one at a time: two at once share three's one record of the compile under way. `recording`: the street's draws are recorded once and replayed (`replaysDraws`). */
  constructor(turn: Turn = inTurn(), recording = true) {
    this.turn = turn;
    this.recording = recording;
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
  }

  /** The course to mirror and where its watched car stands, before each frame; null: nothing but the sky. Not `shown`: the sky too, but a course that stands is kept for when it is shown again. */
  aim(course: THREE.Object3D | null, at: THREE.Vector3 | null, shown = true): void {
    this.wanted = course;
    this.shown = shown;
    // Between two clips of a reel no car is watched for a moment: the street stands where it was.
    if (at !== null) this.at.copy(at);
  }

  /** Resolves when no build of a course's copies is under way: until then the course's geometry must not go. */
  settled(): Promise<void> {
    return this.turn(async () => {});
  }

  /** Before each draw and compile of `scene`: the sky beside the street is its environment as it now is. A shader built without one binds an empty texture. */
  follow(scene: THREE.Scene): void {
    if (scene.environment !== null) STREET.setSky(scene.environment);
  }

  /** Before a frame of `scene` is drawn: at most one face of the cube. Leaves its own target on the renderer. */
  draw(renderer: WebGPURenderer, scene: THREE.Scene): void {
    this.follow(scene);
    // Another course's copies are let go at once; its own are made when they are to be seen.
    if (this.wanted !== this.course && (this.shown || this.course !== null)) this.stand(this.shown ? this.wanted : null, scene, renderer);
    if (!this.shown) {
      // Auto may step a tier down and up again in a race: the copies stay, or the way up would build them all anew.
      STREET.amount.value = 0;
      this.face = 0;
      this.drawnAt = this.frame - REST;
      return;
    }
    if (!this.built || ++this.frame % EVERY !== 0) return;
    if (this.face === 0 && !this.begin(scene)) return;
    const pictures = this.pictures(renderer);
    if (this.bundle instanceof BundleGroup && pictures !== this.recorded) {
      this.recorded = pictures;
      this.bundle.needsUpdate = true;
    }
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear as never);
    // Alpha 0 is where the cube holds nothing and the sky shows.
    renderer.setClearColor(0x000000, 0);
    const target = STREET.targets[this.back];
    // The mips are made once all six faces are new.
    Reflect.set(target.texture, "mipmapsAutoUpdate", this.face === FACES - 1);
    renderer.setRenderTarget(target, this.face);
    this.look(this.rig.children[this.face] as THREE.PerspectiveCamera);
    renderer.render(this.stage, this.camera);
    renderer.setClearColor(this.clear, alpha);
    this.face = (this.face + 1) % FACES;
    if (this.face !== 0) return;
    STREET.show(target, this.rig.position);
    this.back = this.back === 0 ? 1 : 0;
  }

  /** The camera takes the view of the cube's side `from`. */
  private look(from: THREE.PerspectiveCamera): void {
    this.camera.matrixWorld.copy(from.matrixWorld);
    this.camera.matrixWorldInverse.copy(from.matrixWorldInverse);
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
    const { lamps, ownLamps } = this;
    for (let i = 0; i < lamps.length; i++) {
      const light = lamps[i]!;
      const own = ownLamps[i]!;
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
    const { sources } = this;
    let sum = textures + texturesSize;
    for (let i = 0; i < sources.length; i++) sum += sources[i]!.version;
    return sum;
  }

  /**
   * Copies `course` onto the stage, nothing of it for null; the cube is not mirrored until its six faces show it. The copies' shaders are built between the next frames, then their draws
   * recorded: three compiles nothing that is in a bundle, and the first draw would build them all in its frame.
   */
  private stand(course: THREE.Object3D | null, scene: THREE.Scene, renderer: WebGPURenderer): void {
    STREET.amount.value = 0;
    this.built = false;
    this.face = 0;
    this.recorded = -1;
    this.drawnAt = this.frame - REST;
    this.course = course;
    this.stage.clear();
    letGo(this.copies);
    for (const [i, look] of this.looks.entries()) if (look !== this.sources[i]) look.dispose();
    this.sources.length = this.looks.length = this.lamps.length = this.ownLamps.length = 0;
    const copies: THREE.Mesh[] = [];
    this.copies = copies;
    // Before the way out for no course: a build still under way must not find its own bundle here and switch the mirror on again.
    const bundle = this.recording ? new BundleGroup() : new THREE.Group();
    this.bundle = bundle;
    if (course === null) return;
    course.updateMatrixWorld(true);
    course.traverseVisible((object) => {
      const own = object instanceof THREE.Mesh ? this.copy(object) : null;
      if (own !== null) copies.push(own);
    });
    this.stage.add(...copies);
    scene.traverseVisible((object) => {
      if (!isLamp(object)) return;
      const own = lampOf(object);
      this.lamps.push(object);
      this.ownLamps.push(own);
      this.stage.add(own);
      if (own instanceof THREE.DirectionalLight) this.stage.add(own.target);
    });
    this.light(scene);
    const { rig } = this;
    if (rig.coordinateSystem !== renderer.coordinateSystem) {
      rig.coordinateSystem = renderer.coordinateSystem;
      rig.updateCoordinateSystem();
    }
    const compile = async (): Promise<void> => {
      // Another course came before its turn.
      if (this.bundle !== bundle) return;
      renderer.setRenderTarget(STREET.targets[this.back], 0);
      this.look(rig.children[0] as THREE.PerspectiveCamera);
      await renderer.compileAsync(this.stage, this.camera);
    };
    this.turn(compile).then(
      () => {
        // Another course came meanwhile, and the build made new records of these copies.
        if (this.bundle !== bundle) return letGo(copies);
        // A recording holds every copy, whichever side it is made for; only then must none be left out.
        for (const copy of copies) copy.frustumCulled = !this.recording;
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
    let known = this.sources.indexOf(material);
    if (known < 0) {
      known = this.sources.push(material) - 1;
      // The ground's layers alone are ordered below 0 (`levelOrder`).
      this.looks.push(mesh.renderOrder < 0 && material instanceof THREE.MeshStandardMaterial ? plainGround(material) : material);
    }
    const look = this.looks[known]!;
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
function lampOf(light: Lamp): Lamp {
  const own = light.clone();
  own.castShadow = false;
  return own;
}
