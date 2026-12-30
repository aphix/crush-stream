import * as THREE from "three";
import { makeWheelGeometry, makeWheelGeometryFar, makeWheelMaterial, treadNormalMap, TYRE_LOAD_ATTRIBUTE, WHEEL_DESIGNS, type WheelDesign } from "./car-materials.ts";
import type { DeformableCar } from "./car.ts";
import { storeFloat, storeMatrix, uploadRange } from "./buffer-store.ts";
import type { CarStyleId } from "./car-variants.ts";
import { NO_MOTION } from "./seat-motion.ts";
import { spokeSmear } from "./wheel-blur.ts";
import { HubTrail, keepTravel, TravelRows } from "./wheel-travel.ts";
import { PLATFORM_TYRE } from "../kernel/rig-spec.ts";
import { detCos, detSin } from "../kernel/physics-core.js";
import { GRAVITY } from "../kernel/constants.ts";
import { wrapPi } from "../kernel/scalar.ts";
import { CLASSES, carClass } from "./vehicle-classes.ts";
import { interleaveAttributes } from "./vertex-buffers.ts";

/** What the batch needs of a renderer: its shadow pass, which it wraps to show the shadow prisms to that pass alone. */
type ShadowPass = { readonly shadowMap: { render: THREE.WebGLShadowMap["render"] } };

/** The layer the shadow prisms stand on under WebGPU: the sun's shadow camera has it (`WorldStage`), the main camera does not. */
export const WHEEL_SHADOW_LAYER = 1;

/** An untinted wheel: the instance colour that leaves the tyre and the alloy as toned. */
const UNTINTED = new THREE.Color(1, 1, 1);
const _tyre = new THREE.Vector3();
const _drawn = new THREE.Matrix4();

/** Each body style's rim design and its default instance tint (a player's `userData.rim` replaces it), from the reference cars. */
export const STYLE_WHEELS: Readonly<Record<CarStyleId, { design: WheelDesign; tint: THREE.Color }>> = {
  sedan: { design: "split10", tint: UNTINTED },
  hatchback: { design: "five", tint: UNTINTED },
  wagon: { design: "split10l", tint: UNTINTED },
  coupe: { design: "mag5", tint: UNTINTED },
  pickup: { design: "six", tint: UNTINTED },
  police: { design: "five", tint: new THREE.Color(0xc4c8ce) },
  // The side plate's six-slot beadlocks are dark gunmetal (~0x3a-0x64 there), not polished alloy.
  monster: { design: "beadlock", tint: new THREE.Color(0x828486) },
};

/** A tyre's vertical rate (N/m): a passenger tyre near 2.2 bar; a class's kerb weight over four flattens its foot by weight / rate. */
const TYRE_RATE = 250e3;
/** The loaded sidewall's bulge across (m) per metre of flatten. */
const BULGE_PER_FLATTEN = 0.75;

/** Floats of one instance in the tyre buffer: the spoke blur, then the squash. */
const TYRE_FLOATS = 5;

/** One instanced draw of one wheel geometry: the wheels at one distance rung. */
class WheelLane {
  readonly mesh: THREE.InstancedMesh;
  /** Per instance, in one buffer (one vertex slot): how smeared its spokes are drawn (`spokeSmear` of the turn since the last drawn frame), then its squash: the hub-frame down (y, z), flatten over crown radius, and sidewall bulge in the mesh's own units (`makeWheelMaterial`). */
  private readonly tyres: THREE.InstancedInterleavedBuffer;
  private readonly capacity: number;
  /** How far each wheel's hub went since the last drawn frame; null until a WebGPU frame that needs the motion asks. */
  private travels: TravelRows | null = null;
  private n = 0;
  /** Whether a wheel packed since `begin` changed what each buffer holds: a buffer that stood still is not sent. */
  private matricesMoved = false;
  private tyresMoved = false;
  private tintsMoved = false;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, capacity: number) {
    this.capacity = capacity;
    interleaveAttributes(geo);
    this.tyres = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * TYRE_FLOATS), TYRE_FLOATS, 1);
    this.tyres.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("blur", new THREE.InterleavedBufferAttribute(this.tyres, 1, 0));
    geo.setAttribute(TYRE_LOAD_ATTRIBUTE, new THREE.InterleavedBufferAttribute(this.tyres, 4, 1));
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Instances span the pad and move every frame; a stale bound would cull live wheels.
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    // A player's rim colour (`userData.rim` on the wheel, `car-look.ts`) tints the instance: the alloy takes it, the black tyre stays black.
    this.mesh.setColorAt(0, UNTINTED);
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    keepTravel(this.mesh, () => this.travelRows().texture);
  }

  private travelRows(): TravelRows {
    return (this.travels ??= new TravelRows(this.capacity));
  }

  /** The wheel `add` packs next went `gone` since the last drawn frame. */
  went(gone: THREE.Vector3): void {
    this.travelRows().set(this.n, gone);
  }

  begin(): void {
    this.n = 0;
    this.matricesMoved = false;
    this.tyresMoved = false;
    this.tintsMoved = false;
  }

  /** Whether another wheel fits. */
  get open(): boolean {
    return this.n < this.capacity;
  }

  /** `down` (y, z) the hub-frame down, `flatten` over the crown radius (0 unloaded), `bulge` across in mesh units. */
  add(world: THREE.Matrix4, smear: number, tint: THREE.Color, downY: number, downZ: number, flatten: number, bulge: number): void {
    const { tyres } = this;
    const tints = this.mesh.instanceColor!;
    const s = this.n * TYRE_FLOATS;
    const t = this.n * 3;
    if (storeFloat(tyres, s, smear)) this.tyresMoved = true;
    if (storeFloat(tyres, s + 1, downY)) this.tyresMoved = true;
    if (storeFloat(tyres, s + 2, downZ)) this.tyresMoved = true;
    if (storeFloat(tyres, s + 3, flatten)) this.tyresMoved = true;
    if (storeFloat(tyres, s + 4, bulge)) this.tyresMoved = true;
    if (storeFloat(tints, t, tint.r)) this.tintsMoved = true;
    if (storeFloat(tints, t + 1, tint.g)) this.tintsMoved = true;
    if (storeFloat(tints, t + 2, tint.b)) this.tintsMoved = true;
    if (storeMatrix(this.mesh, this.n++, world)) this.matricesMoved = true;
  }

  end(): void {
    const { mesh, n } = this;
    const resized = n !== mesh.count;
    mesh.count = n;
    mesh.visible = n > 0;
    if (n === 0) return;
    if (resized || this.matricesMoved) uploadRange(mesh.instanceMatrix, 0, n * 16);
    if (resized || this.tyresMoved) uploadRange(this.tyres, 0, n * TYRE_FLOATS);
    if (resized || this.tintsMoved) uploadRange(mesh.instanceColor!, 0, n * 3);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.travels?.texture.dispose();
  }
}

/** The shadow proxy's prism is twelve-sided, of equal area to the tyre's circle so the shadow keeps its size. */
const SHADOW_SIDES = 12;
/** Its circumradius (m): the platform tyre's crown radius (0.32) times √(π / 3), since a twelve-sided polygon's area is 3 R². */
const SHADOW_RADIUS = 0.32 * Math.sqrt(Math.PI / 3);
/** The tyre's width (m) between its shoulders (±0.112 on `TYRE_PROFILE`). */
const SHADOW_WIDTH = 0.224;

/**
 * Every car's wheels (tyre, rim, hub) as one instanced draw per rim design (`STYLE_WHEELS`), one far draw and one shadow
 * draw: the design's full wheel for a car the distance detail draws whole, the far wheel (`makeWheelGeometryFar`) for a car
 * cut to its body. Cars keep a bare Group per wheel as the transform that spins, steers, rides the hub and pops; `sync`
 * copies those world matrices in once the scene's matrices are current for the frame. A design no shown car uses draws nothing.
 *
 * The sun's shadow pass draws none of those: it draws `shadow`, every wheel as a 48-triangle tyre prism (the shadow
 * of a wheel is its tyre's silhouette). Under WebGL `attach`'s wrapper of `shadowMap.render` shows them to the pass alone (the
 * main pass builds its draw list before the shadow pass runs, so a mesh that turns visible only for the shadow pass is not in it); under WebGPU they stand on `WHEEL_SHADOW_LAYER`.
 */
export class WheelBatch {
  /** The full-detail wheels per design in `WHEEL_DESIGNS` order, the far ones, then the shadow prisms (shown to the shadow pass only). */
  readonly meshes: readonly THREE.InstancedMesh[];
  /**
   * The one object the scene holds: every draw in `meshes` under a group that is never hidden, so a scene that takes its hidden
   * children out of the graph (`ParkingScene`) keeps the prisms, hidden outside the shadow pass, and the empty design draws.
   */
  readonly group = new THREE.Group();
  /** One lane per design, in `WHEEL_DESIGNS` order. */
  private readonly near: readonly WheelLane[];
  private readonly far: WheelLane;
  private readonly shadow: THREE.InstancedMesh;
  private readonly isFar: (car: DeformableCar) => boolean;
  private attached: ShadowPass["shadowMap"] | null = null;
  private detach: (() => void) | null = null;
  /**
   * Each wheel's angle at its last change and the turn that change made: the turn between two drawn frames is what the
   * eye sees. A second `sync` in the same frame (a render pass per target) finds no change and keeps the step.
   */
  private readonly turn = new WeakMap<THREE.Object3D, { angle: number; step: number; hub: HubTrail | null }>();

  /** `isFar`: whether the distance detail has cut a car to its body (`CarDetail.isFar`): its wheels are drawn far wheels. */
  constructor(capacity: number, isFar: (car: DeformableCar) => boolean) {
    this.isFar = isFar;
    // Every lane's one copy of the parts material: on the material the plain part meshes use, three re-ran program
    // selection (`getProgram`, an allocation) on every instanced ↔ plain switch; one a lane sent the same uniforms seven times.
    const material = makeWheelMaterial();
    material.normalMap = treadNormalMap();
    this.near = WHEEL_DESIGNS.map((d) => new WheelLane(makeWheelGeometry(d), material, capacity));
    this.far = new WheelLane(makeWheelGeometryFar(), material, capacity);
    const prism = new THREE.CylinderGeometry(SHADOW_RADIUS, SHADOW_RADIUS, SHADOW_WIDTH, SHADOW_SIDES).rotateZ(Math.PI / 2);
    prism.deleteAttribute("normal");
    prism.deleteAttribute("uv");
    this.shadow = new THREE.InstancedMesh(prism, new THREE.MeshBasicMaterial(), capacity);
    this.shadow.customDepthMaterial = new THREE.MeshDepthMaterial();
    this.shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadow.castShadow = true;
    this.shadow.frustumCulled = false;
    this.shadow.visible = false;
    this.shadow.count = 0;
    this.meshes = [...this.near.map((l) => l.mesh), this.far.mesh, this.shadow];
    this.group.add(...this.meshes);
  }

  /** WebGPU's shadow pass is a render of the scene by the sun's shadow camera, with no hook to wrap: the prisms stay shown, on a layer only that camera has (`WHEEL_SHADOW_LAYER`). */
  private seatOnShadowLayer(): void {
    this.shadow.layers.set(WHEEL_SHADOW_LAYER);
    this.shadow.visible = true;
  }

  /** Show the shadow prisms to shadow pass `map` and to nothing else. */
  private attach(map: ShadowPass["shadowMap"]): void {
    this.detach?.();
    this.attached = map;
    const render = map.render;
    map.render = (lights, scene, camera) => {
      this.shadow.visible = true;
      try {
        render.call(map, lights, scene, camera);
      } finally {
        this.shadow.visible = false;
      }
    };
    this.detach = () => {
      map.render = render;
    };
  }

  /**
   * Pack the shown wheels of `cars` (world matrices must be current); a car the detail has cut gets the far wheel. `renderer` is the one drawing: its shadow pass is hooked once.
   * A wheel on its hub and down (`wheelsDown`) carries its class's rest load as a flattened foot at its hub-frame bottom.
   * `frame`: the number of the WebGPU frame being drawn whose velocity pass reads how far each hub went (`GpuFrame.motionFrame`).
   */
  sync(cars: readonly DeformableCar[], renderer: ShadowPass | null, frame = NO_MOTION): void {
    if (renderer === null) this.seatOnShadowLayer();
    else if (this.attached !== renderer.shadowMap) this.attach(renderer.shadowMap);
    for (const lane of this.near) lane.begin();
    this.far.begin();
    let shadows = 0;
    let shadowsMoved = false;
    for (const car of cars) {
      const look = STYLE_WHEELS[car.style.id];
      const lane = this.isFar(car) ? this.far : this.near[WHEEL_DESIGNS.indexOf(look.design)]!;
      // The one wheel mesh is the platform tyre's size: a car's own tyre (its dims) scales it across (width) and in the wheel's plane (radius).
      const { r, halfW } = car.frame.rig.tyre;
      const sized = r !== PLATFORM_TYRE.r || halfW !== PLATFORM_TYRE.halfW;
      _tyre.set(halfW / PLATFORM_TYRE.halfW, r / PLATFORM_TYRE.r, r / PLATFORM_TYRE.r);
      const flatten = (CLASSES[carClass(car)].mass * GRAVITY) / 4 / TYRE_RATE;
      for (let i = 0; i < car.wheels.length; i++) {
        const w = car.wheels[i]!;
        let shown = lane.open;
        let onHub = false;
        for (let p: THREE.Object3D | null = w; p && shown; p = p.parent) {
          shown = p.visible;
          onHub ||= p === car.group;
        }
        let t = this.turn.get(w);
        if (!t) this.turn.set(w, (t = { angle: w.rotation.x, step: 0, hub: null }));
        if (w.rotation.x !== t.angle) {
          // Read off the wheel's quaternion the angle wraps once a turn, which is no turn made.
          t.step = wrapPi(w.rotation.x - t.angle);
          t.angle = w.rotation.x;
        }
        if (!shown) continue;
        const world = sized ? _drawn.copy(w.matrixWorld).scale(_tyre) : w.matrixWorld;
        const loaded = onHub && ((car.wheelsDown >> i) & 1) !== 0;
        // The body's down in the spun wheel's frame: the foot stays at the bottom however far the wheel has turned.
        const spin = w.rotation.x;
        if (frame !== NO_MOTION) lane.went((t.hub ??= new HubTrail()).follow(w.matrixWorld, frame, car.placements));
        lane.add(
          world,
          spokeSmear(t.step),
          (w.userData.rim as THREE.Color | undefined) ?? look.tint,
          -detCos(spin),
          detSin(spin),
          loaded ? flatten / (r * w.scale.y) : 0,
          (BULGE_PER_FLATTEN * flatten * PLATFORM_TYRE.halfW) / (halfW * w.scale.x),
        );
        if (storeMatrix(this.shadow, shadows++, world)) shadowsMoved = true;
      }
    }
    for (const lane of this.near) lane.end();
    this.far.end();
    const resized = shadows !== this.shadow.count;
    this.shadow.count = shadows;
    if (shadows > 0 && (resized || shadowsMoved)) uploadRange(this.shadow.instanceMatrix, 0, shadows * 16);
  }

  dispose(): void {
    this.detach?.();
    this.attached = null;
    for (const lane of this.near) lane.dispose();
    this.far.dispose();
    this.shadow.geometry.dispose();
    this.shadow.dispose();
  }
}
