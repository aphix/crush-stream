import * as THREE from "three";
import { hourOfDay } from "../../ai/civilians/civilian-clock.ts";
import type { CityState } from "../../ai/civilians/civilian-state.ts";
import { SIGN } from "../../ai/civilians/feed-shown.ts";
import { SIGN_SPOT_COUNT, signAt } from "../../ai/civilians/feed-signs.ts";
import { SIGN_SPOT, SIGN_SPOTS, SIGNS } from "../../ai/civilians/resident-spine.ts";
import { MAT } from "../../kernel/material-ids.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { tagMaterial } from "../../vehicle/material-class.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import type { Placed } from "../../world/placements.ts";
import { FACADE_GLOW } from "../facades.ts";
import { paintSignAtlas, SIGN_ATLAS } from "./feed-sign-atlas.ts";
import type { SignShape } from "./feed-sign-pieces.ts";
import { buildSignShape, buildStakeShape } from "./feed-sign-shapes.ts";
import { signStands, type SignStand } from "./feed-sign-stands.ts";

type SignId = Exclude<keyof typeof SIGNS, "none">;
const SIGN_IDS = Object.keys(SIGNS).slice(1) as SignId[];
const SPOT_IDS = Object.keys(SIGN_SPOTS) as (keyof typeof SIGN_SPOTS)[];

/** Signs the batch has room for before it grows. */
const START_SIGNS = 128;
/** A sign the size of a hand's breadth to a chair is drawn within the first distance of the eye, one that hangs on or over a house within the second (m). */
const NEAR_RANGE = 70;
const FAR_RANGE = 220;
const FAR_SPOTS: readonly number[] = [SIGN_SPOT.roof, SIGN_SPOT.roofLamp, SIGN_SPOT.roofEdge, SIGN_SPOT.wall, SIGN_SPOT.line];
/** A party's music is down to half its loudness this far off (m), and past the second distance it is not heard. */
const MUSIC_HALF = 8;
const MUSIC_END = 60;
/** The eye moves this far (m) before the distances are read again. */
const RANGE_STEP = 5;
/** How bright a glowing piece shines by day and at full night. */
const GLOW_DAY = 0.7;
const GLOW_NIGHT = 2.4;
const NO_INSTANCE = -1;
/** The mesh's name and its program's key. */
const NAME = "feed-signs";

function signMaterial(texture: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.facadeGlow = FACADE_GLOW;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float glow;\nvarying float vSignGlow;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSignGlow = glow;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float facadeGlow;\nvarying float vSignGlow;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vSignGlow * mix(${GLOW_DAY.toFixed(1)}, ${GLOW_NIGHT.toFixed(1)}, facadeGlow);`);
  };
  material.customProgramCacheKey = () => NAME;
  return tagMaterial(material, MAT.GENERIC);
}

function geometryOf(shape: SignShape): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(shape.position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(shape.normal, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(shape.colour, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(shape.uv, 2));
  geometry.setAttribute("glow", new THREE.BufferAttribute(shape.glow, 1));
  return geometry;
}

/**
 * The feed signs drawn: every kind's shape once in one batch, an instance for each sign up. It reads the state's slots only when a sign changed, one's time ran out or the hour turned, and the
 * distances only when the eye has moved, so a frame in which nothing happens costs a few compares.
 */
export class FeedSignArt {
  readonly mesh: THREE.BatchedMesh;
  private readonly stands: (SignStand | null)[];
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshStandardMaterial;
  /** Per sign code, its shape in the batch, and the shape of the post under a window card where there is no window. */
  private readonly shapeOf: Int32Array;
  private readonly stakeShape: number;
  /** Per slot (`signAt`), the sign drawn there and its instances: the sign's, and its post's. */
  private readonly drawn: Uint8Array;
  private readonly instance: Int32Array;
  private readonly post: Int32Array;
  /** Per instance: where it stands and how far off it is drawn (0: free). */
  private x = new Float32Array(START_SIGNS);
  private z = new Float32Array(START_SIGNS);
  private reach = new Float32Array(START_SIGNS);
  /** 1 for a party's lights. */
  private loud = new Float32Array(START_SIGNS);
  private readonly matrix = new THREE.Matrix4();
  private readonly offset = new THREE.Vector3();
  private readonly flat = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  private state: CityState | null = null;
  private version = -1;
  private hour = -1;
  private nextEnd = 0;
  private eyeX = Infinity;
  private eyeZ = Infinity;
  /** Signs up now. */
  count = 0;
  /** How near the eye is to a party's music (0-1). */
  music = 0;

  constructor(places: readonly Place[], props: readonly Placed[]) {
    this.stands = signStands(places, props);
    const canvas = document.createElement("canvas");
    canvas.width = SIGN_ATLAS.width;
    canvas.height = SIGN_ATLAS.height;
    paintSignAtlas(canvas.getContext("2d")!);
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = signMaterial(this.texture);
    const shapes = [...SIGN_IDS.map(buildSignShape), buildStakeShape()];
    this.mesh = new THREE.BatchedMesh(START_SIGNS, shapes.reduce((sum, shape) => sum + shape.corners, 0), 0, this.material);
    this.mesh.name = NAME;
    this.mesh.sortObjects = false;
    this.mesh.perObjectFrustumCulled = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // The hook's sight line goes past them: a paper chain holds nobody.
    this.mesh.raycast = () => {};
    this.shapeOf = new Int32Array(shapes.length);
    for (let code = 0; code < shapes.length; code++) {
      const geometry = geometryOf(shapes[code]!);
      this.shapeOf[(code + 1) % shapes.length] = this.mesh.addGeometry(geometry);
      geometry.dispose();
    }
    this.stakeShape = this.shapeOf[0]!;
    const slots = places.length * SIGN_SPOT_COUNT;
    this.drawn = new Uint8Array(slots);
    this.instance = new Int32Array(slots).fill(NO_INSTANCE);
    this.post = new Int32Array(slots).fill(NO_INSTANCE);
  }

  /** Once a frame: the signs up at crowd tick `tick` round the eye. */
  update(state: CityState, tick: number, eyeX: number, eyeZ: number): void {
    const hour = hourOfDay(tick, state.startHour);
    const changed = state !== this.state || state.signVersion !== this.version || hour !== this.hour || tick >= this.nextEnd;
    if (changed) this.fill(state, tick, hour);
    if (!changed && hypot2(eyeX - this.eyeX, eyeZ - this.eyeZ) < RANGE_STEP) return;
    this.eyeX = eyeX;
    this.eyeZ = eyeZ;
    this.music = 0;
    for (let at = 0; at < this.reach.length; at++) {
      if (this.reach[at]! === 0) continue;
      const away = hypot2(this.x[at]! - eyeX, this.z[at]! - eyeZ);
      this.mesh.setVisibleAt(at, away < this.reach[at]!);
      if (away < MUSIC_END) this.music = Math.max(this.music, this.loud[at]! / (1 + (away / MUSIC_HALF) ** 2));
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.material.dispose();
    this.texture.dispose();
  }

  private fill(state: CityState, tick: number, hour: number): void {
    this.state = state;
    this.version = state.signVersion;
    this.hour = hour;
    this.nextEnd = Infinity;
    for (let slot = 0; slot < this.drawn.length; slot++) {
      const sign = signAt(state, slot, tick, hour);
      if (state.signOf[slot] !== 0 && state.signUntil[slot]! > tick) this.nextEnd = Math.min(this.nextEnd, state.signUntil[slot]!);
      if (sign !== this.drawn[slot]) this.show(slot, sign);
    }
  }

  private show(slot: number, sign: number): void {
    this.instance[slot] = this.clear(this.instance[slot]!);
    this.post[slot] = this.clear(this.post[slot]!);
    if (this.drawn[slot] !== 0) this.count--;
    this.drawn[slot] = sign;
    if (sign === 0) return;
    this.count++;
    const stand = this.stands[Math.floor(slot / SIGN_SPOT_COUNT)]!;
    const spot = slot % SIGN_SPOT_COUNT;
    const made = this.stand(this.shapeOf[sign]!, stand, spot);
    this.instance[slot] = made;
    if (made !== NO_INSTANCE) this.loud[made] = sign === SIGN.party || sign === SIGN.deckLights ? 1 : 0;
    if (stand !== null && stand.bare && spot === SIGN_SPOT.window) this.post[slot] = this.stand(this.stakeShape, stand, spot);
  }

  /** An instance of `shape` at `spot` of `stand`; none where the place has no such spot. A tag on a lot without a wall lies on the ground. */
  private stand(shape: number, stand: SignStand | null, spot: number): number {
    const at = stand?.spots[SPOT_IDS[spot]!];
    if (stand === null || at === undefined) return NO_INSTANCE;
    this.matrix.makeRotationY(stand.yaw);
    this.offset.set(...at).applyMatrix4(this.matrix);
    this.matrix.setPosition(stand.x + this.offset.x, this.offset.y, stand.z + this.offset.z);
    if (stand.bare && spot === SIGN_SPOT.paint) this.matrix.multiply(this.flat);
    if (!this.reach.includes(0)) this.grow();
    const made = this.mesh.addInstance(shape);
    this.mesh.setMatrixAt(made, this.matrix);
    this.x[made] = stand.x;
    this.z[made] = stand.z;
    this.reach[made] = FAR_SPOTS.includes(spot) ? FAR_RANGE : NEAR_RANGE;
    return made;
  }

  private clear(at: number): number {
    if (at === NO_INSTANCE) return NO_INSTANCE;
    this.mesh.deleteInstance(at);
    this.reach[at] = 0;
    return NO_INSTANCE;
  }

  private grow(): void {
    const signs = this.reach.length * 2;
    const grown = (from: Float32Array): Float32Array<ArrayBuffer> => {
      const to = new Float32Array(signs);
      to.set(from);
      return to;
    };
    this.x = grown(this.x);
    this.z = grown(this.z);
    this.reach = grown(this.reach);
    this.loud = grown(this.loud);
    this.mesh.setInstanceCount(signs);
  }
}
