import { CHANNEL } from "../../world/openworld/screens.ts";
import { screenColor } from "../screens/screen-atlas.ts";
import * as THREE from "three";
import { hourOfDay } from "../../ai/civilians/civilian-clock.ts";
import { NO_PLACE } from "../../ai/civilians/civilian-constants.ts";
import type { CityState } from "../../ai/civilians/civilian-state.ts";
import { SIGN } from "../../ai/civilians/feed-shown.ts";
import { SIGN_SPOT_COUNT, signAt } from "../../ai/civilians/feed-signs.ts";
import { SIGN_SPOT, SIGN_SPOTS, SIGNS } from "../../ai/civilians/resident-spine.ts";
import { houseOnAir } from "../../ai/civilians/society-awake.ts";
import { MAT } from "../../kernel/material-ids.ts";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { tagMaterial } from "../../vehicle/material-class.ts";
import { NodePatch, patchMaterial } from "../../vehicle/material-seam.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import type { Placed } from "../../world/placements.ts";
import { FACADE_GLOW } from "../facades.ts";
import { LIGHT_ATTRIBUTE, NO_SLOT, PackedMesh } from "../interiors/interior-pack.ts";
import { paintSignAtlas, SIGN_ATLAS } from "./feed-sign-atlas.ts";
import type { SignShape, Vec } from "./feed-sign-pieces.ts";
import { buildBlindShape, buildLitBulbShape, buildSignShape, buildStakeShape, LAMP_LIGHT_AT } from "./feed-sign-shapes.ts";
import { signStands, type SignStand } from "./feed-sign-stands.ts";

type SignId = Exclude<keyof typeof SIGNS, "none">;
const SIGN_IDS = Object.keys(SIGNS).slice(1) as SignId[];
const SPOT_IDS = Object.keys(SIGN_SPOTS) as (keyof typeof SIGN_SPOTS)[];

/** Corners the mesh has room for before it doubles: a street of a city of 150 on a busy day. */
const START_CORNERS = 32768;
/** A sign the size of a hand's breadth to a chair is drawn within the first distance of the eye, one that hangs on or over a house within the second (m). */
const NEAR_RANGE = 70;
const FAR_RANGE = 220;
const FAR_SPOTS: readonly number[] = [SIGN_SPOT.roof, SIGN_SPOT.roofLamp, SIGN_SPOT.roofEdge, SIGN_SPOT.wall, SIGN_SPOT.line, SIGN_SPOT.upper];
/** A party's music is down to half its loudness this far off (m), and past the second distance it is not heard. */
const MUSIC_HALF = 8;
const MUSIC_END = 60;
/** How loud what plays under a sign is: a club's comes up through the floor of its cellar. */
const MUSIC_OF: Readonly<Record<number, number | undefined>> = { [SIGN.party]: 1, [SIGN.deckLights]: 1 };
/** The same of the club's, under its neon. */
const CLUB_MUSIC = 0.55;
/** The least a screen's light falls to, and the step (of 1) it moves by each tick, which never settles into a beat. */
const FLICKER_LEAST = 0.35;
const FLICKER_STEP = 0.618;
/** The eye moves this far (m) before the distances are read again. */
const RANGE_STEP = 5;
/** How bright a glowing piece shines by day and at full night. */
export const GLOW_DAY = 0.7;
export const GLOW_NIGHT = 2.4;
/** The atlas cuts a sprayed tag out at this alpha. */
const CUT = 0.5;
/** The mesh's name and its program's key. */
const NAME = "feed-signs";

/** The WebGPU half of the signs' glow (`feed-sign-nodes.ts`). */
export const SIGN_GLOW_NODE_PATCH = new NodePatch(NAME);

/** How bright a screen's light is now (0 to 1): one value the signs of every city share, as a WebGPU shader outlives the material it was built for. */
export const SIGN_FLICKER = { value: 1 };

/** The packed mesh's fourth stream carries the atlas uv, where the map is read, the glow and whether it flickers (`shapeOf`). */
function signMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: CUT, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  patchMaterial(material, {
    glsl: (shader) => {
      shader.uniforms.facadeGlow = FACADE_GLOW;
      shader.uniforms.signFlicker = SIGN_FLICKER;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec4 ${LIGHT_ATTRIBUTE};\nuniform float signFlicker;\nvarying float vSignGlow;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\nvSignGlow = ${LIGHT_ATTRIBUTE}.z * mix(1.0, signFlicker, ${LIGHT_ATTRIBUTE}.w);`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float facadeGlow;\nvarying float vSignGlow;")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vSignGlow * mix(${GLOW_DAY.toFixed(1)}, ${GLOW_NIGHT.toFixed(1)}, facadeGlow);`);
    },
    key: () => NAME,
    node: SIGN_GLOW_NODE_PATCH,
  });
  return tagMaterial(material, MAT.GENERIC);
}

/** World x and z of the point `x` m along the front of `stand` and `z` m out of it. */
const acrossX = (stand: SignStand, x: number, z: number): number => stand.x + detCos(stand.yaw) * x + detSin(stand.yaw) * z;
const acrossZ = (stand: SignStand, x: number, z: number): number => stand.z - detSin(stand.yaw) * x + detCos(stand.yaw) * z;

function atlasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = SIGN_ATLAS.width;
  canvas.height = SIGN_ATLAS.height;
  paintSignAtlas(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * The feed signs drawn: those near the eye packed into one mesh, one draw however many are up (a `BatchedMesh` is a draw a sign in Firefox, which lacks `WEBGL_multi_draw`). It reads the state's
 * slots only when a sign changed, one's time ran out or the hour turned, and the distances only when the eye has moved, so a frame in which nothing happens costs a few compares.
 */
export class FeedSignArt {
  readonly mesh: THREE.Mesh;
  private readonly signs: PackedMesh;
  private readonly stands: (SignStand | null)[];
  private readonly texture = atlasTexture();
  private readonly material = signMaterial(this.texture);
  /** The signs' shadow under WebGL, a sprayed tag's cut by the same atlas (WebGPU's cuts by the sign material's own map). */
  private readonly depth = new THREE.MeshDepthMaterial({ map: this.texture, alphaTest: CUT, side: THREE.DoubleSide });
  /** By sign code (`none` left out: one less). */
  private readonly shapes: readonly SignShape[] = SIGN_IDS.map(buildSignShape);
  /** On a lot without a building a window's card hangs on a post, and a tag lies on the ground. */
  private readonly stake = buildStakeShape();
  private readonly laidTag = buildSignShape("graffiti");
  private readonly litBulb = buildLitBulbShape();
  /** The blind of a night of games by what is played. */
  private readonly blinds = new Map([CHANNEL.racer, CHANNEL.jumper].map((channel) => [channel as number, buildBlindShape(screenColor(channel))]));
  private channels: ArrayLike<number> | null = null;
  private packedBulb = NO_SLOT;
  /** The work lamp on the radio's mast: whether it is lit, and where its light comes from. The engine lights the roof from there. */
  readonly workLamp = { isLit: false, x: 0, y: 0, z: 0 };
  /** Per slot (`signAt`): the sign up there, and its and its post's place in the packed mesh (`NO_SLOT`: out of range). */
  private readonly up: Uint8Array;
  private readonly packed: Int32Array;
  private readonly post: Int32Array;
  private state: CityState | null = null;
  private version = -1;
  private hour = -1;
  private nextEnd = 0;
  private eyeX = Infinity;
  private eyeZ = Infinity;
  /** Signs up now, near or far. */
  count = 0;
  /** How loud a party's music is at the eye (0-1), and how loud the club's is while somebody plays there. */
  music = 0;
  clubMusic = 0;

  constructor(places: readonly Place[], props: readonly Placed[]) {
    this.stands = signStands(places, props);
    this.signs = new PackedMesh(NAME, this.material, START_CORNERS);
    this.mesh = this.signs.mesh;
    this.mesh.customDepthMaterial = this.depth;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // The hook's sight line goes past them: a paper chain holds nobody.
    this.mesh.raycast = () => {};
    for (const [geometry] of this.laidTag.pieces) geometry.rotateX(-Math.PI / 2);
    const slots = places.length * SIGN_SPOT_COUNT;
    this.up = new Uint8Array(slots);
    this.packed = new Int32Array(slots).fill(NO_SLOT);
    this.post = new Int32Array(slots).fill(NO_SLOT);
  }

  /** Once a frame: the signs up at crowd tick `tick` round the eye; `channels`: what is on at each place (`CHANNEL`). */
  update(state: CityState, tick: number, eyeX: number, eyeZ: number, channels: ArrayLike<number> | null = null): void {
    this.channels = channels;
    const hour = hourOfDay(tick, state.startHour);
    SIGN_FLICKER.value = FLICKER_LEAST + (1 - FLICKER_LEAST) * ((tick * FLICKER_STEP) % 1);
    this.lightLamp(houseOnAir(state, tick));
    const changed = state !== this.state || state.signVersion !== this.version || hour !== this.hour || tick >= this.nextEnd;
    if (changed) this.read(state, tick, hour);
    if (!changed && hypot2(eyeX - this.eyeX, eyeZ - this.eyeZ) < RANGE_STEP) return;
    this.eyeX = eyeX;
    this.eyeZ = eyeZ;
    this.music = 0;
    this.clubMusic = 0;
    for (let slot = 0; slot < this.up.length; slot++) {
      const sign = this.up[slot]!;
      if (sign === SIGN.none) continue;
      const stand = this.stands[Math.floor(slot / SIGN_SPOT_COUNT)]!;
      if (stand === null) continue;
      const away = hypot2(stand.x - eyeX, stand.z - eyeZ);
      const isNear = away < (FAR_SPOTS.includes(slot % SIGN_SPOT_COUNT) ? FAR_RANGE : NEAR_RANGE);
      if (!isNear) this.take(slot);
      else if (this.packed[slot] === NO_SLOT) this.put(slot, stand);
      if (away >= MUSIC_END) continue;
      const near = 1 / (1 + (away / MUSIC_HALF) ** 2);
      this.music = Math.max(this.music, (MUSIC_OF[sign] ?? 0) * near);
      if (sign === SIGN.clubSign) this.clubMusic = CLUB_MUSIC * near;
    }
  }

  dispose(): void {
    this.signs.dispose();
    this.material.dispose();
    this.depth.dispose();
    this.texture.dispose();
  }

  private read(state: CityState, tick: number, hour: number): void {
    this.state = state;
    this.version = state.signVersion;
    this.hour = hour;
    this.nextEnd = Infinity;
    for (let slot = 0; slot < this.up.length; slot++) {
      const sign = signAt(state, slot, tick, hour);
      if (state.signOf[slot] !== SIGN.none && state.signUntil[slot]! > tick) this.nextEnd = Math.min(this.nextEnd, state.signUntil[slot]!);
      if (sign === this.up[slot]) continue;
      this.take(slot);
      this.count += (sign === SIGN.none ? 0 : 1) - (this.up[slot] === SIGN.none ? 0 : 1);
      this.up[slot] = sign;
    }
  }

  /** Lights the lamp on the mast of `house` (`NO_PLACE`: none) while the mast is drawn. */
  private lightLamp(house: number): void {
    const slot = house * SIGN_SPOT_COUNT + SIGN_SPOT.roof;
    const isLit = house !== NO_PLACE && this.up[slot] === SIGN.mast && this.packed[slot] !== NO_SLOT;
    if (isLit === this.workLamp.isLit) return;
    this.workLamp.isLit = isLit;
    this.signs.remove(this.packedBulb);
    this.packedBulb = NO_SLOT;
    if (!isLit) return;
    const stand = this.stands[house]!;
    const roof = stand.spots.roof!;
    this.packedBulb = this.pack(this.litBulb, stand, roof);
    this.workLamp.x = acrossX(stand, roof[0] + LAMP_LIGHT_AT[0], roof[2] + LAMP_LIGHT_AT[2]);
    this.workLamp.y = roof[1] + LAMP_LIGHT_AT[1];
    this.workLamp.z = acrossZ(stand, roof[0] + LAMP_LIGHT_AT[0], roof[2] + LAMP_LIGHT_AT[2]);
  }

  private pack(shape: SignShape, stand: SignStand, at: Vec): number {
    return this.signs.add(shape.pieces, stand.yaw, acrossX(stand, at[0], at[2]), acrossZ(stand, at[0], at[2]), shape.light, at[1]);
  }

  /** Packs the sign up in `slot`; nothing where the place has no such spot. */
  private put(slot: number, stand: SignStand): void {
    const spot = slot % SIGN_SPOT_COUNT;
    const at = stand.spots[SPOT_IDS[spot]!];
    if (at === undefined) return;
    const blind = this.up[slot] === SIGN.blueFlicker ? this.blinds.get(this.channels?.[Math.floor(slot / SIGN_SPOT_COUNT)] ?? CHANNEL.off) : undefined;
    this.packed[slot] = this.pack(stand.bare && spot === SIGN_SPOT.paint ? this.laidTag : (blind ?? this.shapes[this.up[slot]! - 1]!), stand, at);
    if (stand.bare && spot === SIGN_SPOT.window) this.post[slot] = this.pack(this.stake, stand, at);
  }

  private take(slot: number): void {
    this.signs.remove(this.packed[slot]!);
    this.signs.remove(this.post[slot]!);
    this.packed[slot] = NO_SLOT;
    this.post[slot] = NO_SLOT;
  }
}
