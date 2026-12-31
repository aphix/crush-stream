import * as THREE from "three";
import type { DeformableCar } from "../vehicle/car.ts";
import { C_GRIP, C_H, C_OWNER, C_PY, C_SURF, HIT_SIZE, pointContact, PQ_MOUNT, PQ_SIZE, PQ_X, PQ_Y, PQ_Z, treadMount } from "../world/surfaces.ts";
import { SURFACE_IDS, type SurfaceId } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { BASE_SLOTS, SLOTS } from "./ragdoll-config.ts";
import { FOOTPRINT, FP, KIND, LEAST_HALF, MARK_TEXEL, SHOE, SNOW_MAP_UNIFORMS, SNOW_TREAD_GLSL, SnowTracks, TREAD } from "./snow-tracks.ts";
import { SnowPress } from "./snow-press.ts";
import { SnowScrapes } from "./snow-scrapes.ts";
import { SnowWrecks } from "./snow-wrecks.ts";
import { HEEL } from "./walker-rocker.ts";
import { PARTS } from "./ragdoll-body.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { LOOSE_BODIES, PART_SLOTS } from "../vehicle/part-state.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { PLATFORM_TYRE } from "../kernel/rig-spec.ts";
import { MIN_SIM_DT } from "./constants.ts";
import { SNOW_RELIEF } from "../vehicle/snow-relief.ts";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { carClass, CLASSES, drivenAxles } from "../vehicle/vehicle-classes.ts";
import type { WebGPURenderer } from "three/webgpu";
import { NodePatch, patchMaterial } from "../vehicle/material-seam.ts";
import { portShader, ShaderPort } from "./shader-port.ts";

/**
 * Tyre marks on the GPU. Every slipping wheel stamps one short quad per frame into ONE ground-aligned render
 * target (the mark map); ground materials sample it by world xz (`applyMarkMap`). Draw cost is constant
 * however many marks exist: no per-mark meshes, the stamps of two frames go in one draw, an empty frame renders
 * nothing, and a slow subtractive fade pass ages old marks out.
 *
 * The map covers the course, or on a course wider than `MARK_TEXEL` texels allow, a window round what the shot watches: the
 * map wraps (world xz / window size is its uv), so the window slides a step at a time and wipes only the band it enters.
 *
 * Channels: R rubber (asphalt, concrete, cobble), G rut / scrape groove (dirt, gravel, sand, mud, a bare hub),
 * B torn turf (grass), A snow pressed away (`print`: whatever comes down on it, while it lies).
 */

/** Surface id → mark channel (0 rubber, 1 rut, 2 turf); the rest leave rubber. Read from the surface under the tyre. */
const CHANNEL: Partial<Record<SurfaceId, number>> = { dirt: 1, gravel: 1, sand: 1, mud: 1, grass: 2 };

/** The channel of snow pressed away. */
const PRESSED = 3;

/** Sandbox mark rect: the 48 m ground disc. */
const SANDBOX = { minX: -48, minZ: -48, maxX: 48, maxZ: 48 } as const;

/** Filtered like the mark map's target that replaces it in every ground graph: WebGPU binds no sampler for a nearest-filtered texture. */
const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blank.minFilter = THREE.LinearFilter;
blank.magFilter = THREE.LinearFilter;
blank.needsUpdate = true;

/** Shared by every material `applyMarkMap` patches; `uMarkRect` = the window (minX, minZ, 1/sizeX, 1/sizeZ). */
export const markMapUniforms = {
  uMarkMap: { value: blank as THREE.Texture },
  uMarkRect: {
    value: new THREE.Vector4(SANDBOX.minX, SANDBOX.minZ, 1 / (SANDBOX.maxX - SANDBOX.minX), 1 / (SANDBOX.maxZ - SANDBOX.minZ)),
  },
};

/** The WebGPU halves of the mark map (`present/marks-nodes.ts`): the ground's patch, the stamp and fade materials, and the wipe the WebGPU path draws in place of a scissored clear. */
export const MARK_MAP_NODE_PATCH = new NodePatch("mark-map");
export const SNOW_TRACKS_NODE_PATCH = new NodePatch("snow-tracks");
export const MARK_STAMP_PORT = new ShaderPort("mark-stamp");
export const MARK_FADE_PORT = new ShaderPort("mark-fade");
export const MARK_WIPE_PORT = new ShaderPort("mark-wipe");
/** The stamp geometry's per-vertex ink attribute (r, g, b, a). */
export const MARK_INK_ATTRIBUTE = "aInk";

/** What the snow a tagged material lies under asks of the mark map (`material-class.ts`). */
const SNOW_TRACKS = /* glsl */ `
uniform sampler2D uMarkMap;
uniform vec4 uMarkRect;
#define SNOW_TRACKS
float snowTrodden(vec2 world) {
  vec2 within = (world - uMarkRect.xy) * uMarkRect.zw;
  return texture2D(uMarkMap, world * uMarkRect.zw).a * (step(0.0, within.x) * step(within.x, 1.0) * step(0.0, within.y) * step(within.y, 1.0));
}${SNOW_TREAD_GLSL}`;

/** `shader` can ask what is pressed into the snow (`SNOW_TRACKS`, `snowTread`). */
export function readSnowTracks(shader: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string }): void {
  shader.uniforms.uMarkMap = markMapUniforms.uMarkMap;
  shader.uniforms.uMarkRect = markMapUniforms.uMarkRect;
  Object.assign(shader.uniforms, SNOW_MAP_UNIFORMS);
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>${SNOW_TRACKS}`);
}

/** The snow on `material`'s surface shows the tracks through it; no other mark does, and nothing of the map is read while none lies. */
export function applySnowTracks(material: THREE.MeshStandardMaterial): void {
  patchMaterial(material, {
    glsl: readSnowTracks,
    key: (previous) => `${previous()}|tracks`,
    node: SNOW_TRACKS_NODE_PATCH,
  });
}

/** What lies flat on the ground in a material of its own (a crossing's stripes, a lane's line, a manhole cover): the snow on it is the road's under it, tracks and all, whatever its class holds. */
export function applyRoadSnow(material: THREE.MeshStandardMaterial): void {
  material.userData.roadSnow = true;
  patchMaterial(material, {
    glsl: (shader) => {
      readSnowTracks(shader);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\n#define SNOW_OF_ROAD");
    },
    key: (previous) => `${previous()}|road snow`,
    node: SNOW_TRACKS_NODE_PATCH,
  });
}

/** Patch a ground / road MeshStandardMaterial to darken by the mark map, sampled at its world xz. `roadSnow`: the snow on it is a road's (`SNOW_ROAD`), whatever its class holds. */
export function applyMarkMap(material: THREE.MeshStandardMaterial, roadSnow = false): void {
  material.userData.roadSnow = roadSnow;
  patchMaterial(material, {
    glsl: (shader) => {
      shader.uniforms.uMarkMap = markMapUniforms.uMarkMap;
      shader.uniforms.uMarkRect = markMapUniforms.uMarkRect;
      Object.assign(shader.uniforms, SNOW_MAP_UNIFORMS);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vMarkXZ;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvMarkXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>${roadSnow ? "\n#define SNOW_OF_ROAD" : ""}${SNOW_TRACKS}\nvarying vec2 vMarkXZ;`)
        .replace(
          "#include <map_fragment>",
          /* glsl */ `#include <map_fragment>
vec2 markIn = (vMarkXZ - uMarkRect.xy) * uMarkRect.zw;
vec4 markS = texture2D(uMarkMap, vMarkXZ * uMarkRect.zw) * (step(0.0, markIn.x) * step(markIn.x, 1.0) * step(0.0, markIn.y) * step(markIn.y, 1.0));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004, 0.004, 0.005), markS.r * 0.95);
diffuseColor.rgb *= 1.0 - markS.g * 0.55;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.05, 0.028), markS.b * 0.85);`,
        )
        // The asphalt reads grey mostly from grazing env specular: rubber and ruts must kill it too.
        .replace(
          "#include <lights_fragment_end>",
          /* glsl */ `#include <lights_fragment_end>
float markDark = clamp(markS.r * 0.92 + markS.g * 0.5 + markS.b * 0.4, 0.0, 1.0);
reflectedLight.indirectSpecular *= 1.0 - markDark;
reflectedLight.directSpecular *= 1.0 - markDark * 0.8;
reflectedLight.indirectDiffuse *= 1.0 - markDark * 0.5;`,
        );
    },
    key: (previous) => `${previous()}|marks${roadSnow ? "|road snow" : ""}`,
    node: MARK_MAP_NODE_PATCH,
  });
  material.needsUpdate = true;
}

// The window spans at most two map periods per axis; instance i draws period (i & 1, i >> 1) past the window's first.
const STAMP_VERT = /* glsl */ `
attribute vec4 aInk;
uniform vec4 uRect;
varying vec4 vInk;
varying float vEdge;
varying vec2 vIn;
void main() {
  vInk = aInk;
  vEdge = position.z;
  vIn = (position.xy - uRect.xy) * uRect.zw;
  vec2 period = floor(uRect.xy * uRect.zw) + vec2(gl_InstanceID % 2, gl_InstanceID / 2);
  gl_Position = vec4((position.xy * uRect.zw - period) * 2.0 - 1.0, 0.0, 1.0);
}`;

const STAMP_FRAG = /* glsl */ `
varying vec4 vInk;
varying float vEdge;
varying vec2 vIn;
void main() {
  if (min(vIn.x, vIn.y) < 0.0 || max(vIn.x, vIn.y) >= 1.0) discard;
  gl_FragColor = vInk * (1.0 - smoothstep(0.45, 1.0, abs(vEdge)));
}`;

/** Wheel order matches `car.wheels` / `frame.wheels`: FL, FR, RL, RR. */
const HUBS = ["hubFL", "hubFR", "hubRL", "hubRR"] as const;
/** The mark (m) of a tyre as wide as `TREAD`'s. */
const TYRE_W = 0.24;
const GROOVE_W = 0.07;
/** In snow a rolling wheel presses its strip a piece this long (m) at a time. */
const PRESS_EVERY = 0.3;
/** Prints a frame there is room for beside the wheels: three bodies dragged, each part's print and its trough, and a crowd's feet. */
const PRINTS_A_FRAME = 128;
/** What lies in the snow is pressed in again after this many fades (10 s): it is snowed on, and the print fills up under it. */
const AGAIN_FADES = 16;
/** Rear-wheel sideways speed (m/s) where a slide starts to mark, at grip 1; a full-lock arcade turn stays under it. */
const SLIDE_START = 2.3;
const SLIDE_FULL = 4.5;
/** Handling's `drive.slide` counts any sideways creep; marks start at a real slide and are full at a drift. */
const DRIVE_SLIDE_START = 0.25;
const DRIVE_SLIDE_FULL = 0.8;
/** A mirrored car's wheel stands on what is this near (m) under its tyre (guessed: about a sedan's droop and a hand more, for poses drawn between snapshots). */
const MIRRORED_GAP = 0.14;
/** A wheel whose slip is over this stamps a skid mark; the tyre voices (`markInk`) squeal from the same slip. */
export const MARK_SLIP = 0.04;
/** Subtract one 8-bit step from the whole map this often (s): a full-black mark is gone in ~2.5 min. */
const FADE_EVERY = 0.6;
/** One 8-bit step. */
const FADE_STEP = 1 / 255;
/** Fades that take a full-ink texel to 0 (one 8-bit step each): a map with no stamps for this many is empty, and its fade is skipped. */
const FADES_TO_EMPTY = 255;
/** Tracks in snow fill in as ink fades while it snows; under a clear sky they lose a step at one fade in this many. */
const TRACKS_KEEP = 4;
/** The stamps go into the map in one draw on this frame counted from one that ran a sim step: each draw rebuilds the map's mips, and a screen faster than the sim must not ask for more of them. */
const DRAW_EVERY_FRAMES = 2;
/** The snow's fine window is round the point this far (m) from the eye toward what it watches, or round that where it is nearer: the ground before the lens keeps its shape however far off the car is. Under half the smaller window (`SNOW_WINDOWS`). */
const FINE_AHEAD = 9;
/** In snow something always presses it: half as often. */
const SNOW_DRAW_EVERY_FRAMES = 4;
/** Frames of every wheel's stamp the buffers hold: a 240 Hz screen can wait two frames for a step and draws on the one after it, with one to spare. */
const HELD_FRAMES = 4;
/** The window moves in steps of this fraction of its size (a whole number of texels), wiping the band each step enters. */
const WINDOW_STEPS = 16;
/** Where both windows began before this `flush`: slots, since a double that crosses a call is boxed. */
const WAS = new Float64Array(4);
const WAS_AT = { x: 0, z: 1, fineX: 2, fineZ: 3 } as const;
/** A phone's map stops at this edge (texels): 4 MiB, not 16 plus mips, blurrier marks, and an Auto tier flip never resizes it. */
const PHONE_MAP_SIZE = 1024;

type WheelFx = {
  /** 0–1 slip this frame per wheel slot (car index × 4 + wheel). */
  readonly slip: Float32Array;
  /** 1 when a bare hub scrapes the ground this frame. */
  readonly scrape: Uint8Array;
  /** Surface channel under the wheel (0 rubber, 1 rut, 2 turf). */
  readonly channel: Uint8Array;
  /** `SURFACE_IDS` index under a grounded tyre, 255 for none (airborne, a bare hub, a hidden car). */
  readonly surface: Uint8Array;
  /** The wheel as drawn (x, z), the surface under it (y) and its velocity (x, z) per slot. */
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vz: Float32Array;
};

/** What the marks read of a walker (`Walker` has it). */
interface TreadingWalker {
  readonly active: boolean;
  readonly hasGait: boolean;
  readonly state: string;
  readonly gait: { readonly touchdowns: Uint32Array; readonly plant: Float64Array; readonly planted: Uint8Array; readonly pivot: Uint8Array; readonly size: number };
  readonly loco: { readonly yaw: number };
  readonly floor: { indoors(x: number, y: number, z: number): boolean };
}

/** What the marks read of the dummies as they are posed (`DummyMesh` has it). */
interface LyingDummies {
  readonly count: number;
  isPosed(slot: number): boolean;
  partPose(slot: number, part: number, at: THREE.Vector3, turn: THREE.Quaternion): void;
  partHalf(slot: number, part: number, out: THREE.Vector3): void;
  /** How much higher (m) than the ground has him he is drawn. */
  raised(slot: number): number;
}

const _turn = new THREE.Quaternion();
const _half = new THREE.Vector3();
const _q = new THREE.Vector3();
const _hit = new Float64Array(HIT_SIZE);
const _pq = new Float64Array(PQ_SIZE);
const _clear = new THREE.Color();

/** What a draw into the mark map asks of the renderer. */
export type MarkRenderer = Pick<THREE.WebGLRenderer, "autoClear" | "getRenderTarget" | "setRenderTarget" | "getClearColor" | "getClearAlpha" | "setClearColor" | "clear" | "render">;

/** The same under WebGPU, which has no scissored clear: a wipe is a draw (`wipeGpu`). */
type GpuMarkRenderer = Pick<WebGPURenderer, "autoClear" | "getRenderTarget" | "setRenderTarget" | "render">;

function isGpuRenderer(renderer: MarkRenderer | GpuMarkRenderer): renderer is GpuMarkRenderer {
  return "isRenderer" in renderer;
}

export class SkidMarks {
  /** Per-wheel results for smoke and sparks (`engine-cine.ts`). */
  readonly wheels: WheelFx;
  private rt: THREE.WebGLRenderTarget | null = null;
  /** The map is sampled and stamped (low / high tier); off keeps the target for the next switch. */
  private on = false;
  /** Offscreen stamp + fade draw, exposed so the boot warm-up can link their programs. */
  readonly scene = new THREE.Scene();
  /** An orthographic camera, not a bare `Camera`: WebGPU's renderer calls `updateProjectionMatrix` on it. Every mark shader writes clip positions itself, so the camera's own matrices are not read. */
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly pos: Float32Array;
  /** The scene of the one draw the WebGPU path wipes with, made when the first wipe asks (`makeWipeScene`). */
  private wipeScene: THREE.Scene | null = null;
  private readonly ink: Float32Array;
  private readonly stamp: THREE.Mesh;
  private readonly fade: THREE.Mesh;
  /** Quads the stamp buffers hold: every wheel's stamp for `HELD_FRAMES` frames. */
  private readonly cap: number;
  private readonly maxCars: number;
  private readonly hasPrev: Uint8Array;
  /** Per wheel slot: where it was last read (x, z), as a double: a float's step 900 m out is a quarter of what a 20 m/s wheel moves between two reads in a crash's hit-stop. */
  private readonly lastAt: Float64Array;
  /** Sim seconds the wheels have moved over since they were last read: the frames too short to read (`MIN_SIM_DT`) and this one. */
  private unread = 0;
  /** The cars `wheels` describes (slot = car index x 4 + wheel): the array the last wheel pass read, null when it holds nothing current. */
  private of: readonly DeformableCar[] | null = null;
  /** Per wheel slot: where the snow it has pressed ends (x, z). */
  private readonly pressedTo: Float64Array;
  /** Per walker slot and foot: its touchdowns last seen, -1 before the first. */
  private readonly stepsSeen = new Int32Array(SLOTS * 2).fill(-1);
  /** Their shapes near the shot, where the tier draws the snow's relief. */
  private readonly fine: SnowTracks;
  /** What lies in the snow or is dragged through it: the dummies' parts, the cars' popped wheels and what else of them flies as a box, the knocked props (`PropTumble`, which says when one moves). */
  private readonly bodies = new SnowPress(SLOTS * PARTS.length, this);
  private readonly debris = new SnowPress(MAX_CARS * LOOSE_BODIES, this);
  /** The cars' torn panels and bumpers. */
  private readonly shells = new SnowScrapes(MAX_CARS * PART_SLOTS, this);
  /** The cars' own bodies, where they are off their wheels. */
  private readonly wrecks = new SnowWrecks(MAX_CARS, this);
  readonly props = new SnowPress(0, this);
  /** The prams' wheels (`LifeArt`). */
  readonly prams = new SnowPress(0, this);
  private snowed = false;
  /** The player is on his own feet, there: the fine window is round him, wherever his car stands. */
  private afoot = false;
  private footX = 0;
  private footZ = 0;
  /** What a fade takes of each channel. */
  private readonly uFade = { value: new THREE.Vector4(FADE_STEP, FADE_STEP, FADE_STEP, FADE_STEP) };
  private fades = 0;
  private fadesSince = 0;
  /** How often the map has lost prints or they have been snowed on (`SnowPrinter`). */
  agains = 0;
  /** Per wheel slot, and again for its strip in the snow: the end edge of its last stamp (left x, z, right x, z), where the next one starts while `joinedWidth` matches. */
  private readonly edge: Float32Array;
  /** Per strip as `edge`: the width of the stamp it queued last frame, 0 when it queued none (its strip starts afresh). */
  private readonly joinedWidth: Float32Array;
  /** The course the marks cover (minX, minZ, sizeX, sizeZ); the window (`uMarkRect`) is all of it or a part round the shot's focus. */
  private readonly course = new THREE.Vector4(SANDBOX.minX, SANDBOX.minZ, SANDBOX.maxX - SANDBOX.minX, SANDBOX.maxZ - SANDBOX.minZ);
  /** Per car: launch spin held and eased out, so a boost launch lays two tapering stripes, not a 1 m dab. */
  private readonly spinHold: Float32Array;
  private quads = 0;
  /** `flush` calls since the first with a sim step and stamps waiting; 0 until then. */
  private framesQueued = 0;
  /** The cars moved by a sim step this frame; true too on a frame with no wheel pass (paused), so waiting stamps are not held back. */
  private stepped = true;
  private fadeAcc = 0;
  /** Fades the map still needs before it holds no ink: 0 after a full wipe, `FADES_TO_EMPTY` after each stamp draw. */
  private fadesOwed = 0;
  private needsClear = true;
  /** A phone's map stops at `PHONE_MAP_SIZE`: set once, before the first `setResolution`. */
  phone = false;

  constructor(maxCars: number) {
    const slots = maxCars * 4;
    this.maxCars = maxCars;
    this.cap = (slots + PRINTS_A_FRAME) * HELD_FRAMES;
    this.wheels = {
      slip: new Float32Array(slots),
      scrape: new Uint8Array(slots),
      channel: new Uint8Array(slots),
      surface: new Uint8Array(slots).fill(255),
      px: new Float32Array(slots),
      py: new Float32Array(slots),
      pz: new Float32Array(slots),
      vx: new Float32Array(slots),
      vz: new Float32Array(slots),
    };
    this.hasPrev = new Uint8Array(slots);
    this.lastAt = new Float64Array(slots * 2);
    this.pressedTo = new Float64Array(slots * 2);
    this.edge = new Float32Array(slots * 2 * 4);
    this.joinedWidth = new Float32Array(slots * 2);
    this.spinHold = new Float32Array(maxCars);
    this.pos = new Float32Array(this.cap * 4 * 3);
    this.ink = new Float32Array(this.cap * 4 * 4);
    const index = new Uint16Array(this.cap * 6);
    for (let i = 0; i < this.cap; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    // The window's two map periods per axis: one instance draws each (`STAMP_VERT`).
    this.geo.instanceCount = 4;
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute(MARK_INK_ATTRIBUTE, new THREE.BufferAttribute(this.ink, 4).setUsage(THREE.DynamicDrawUsage));
    const additive = {
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      // Quad winding flips with travel direction in the map's xz → clip mapping.
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      forceSinglePass: true, // additive blend is order-independent, so skip three's back-then-front double draw
    } as const;
    this.stamp = new THREE.Mesh(
      this.geo,
      // Ink adds up; of two prints in the snow (the alpha) the deeper stays.
      portShader(new THREE.ShaderMaterial({ vertexShader: STAMP_VERT, fragmentShader: STAMP_FRAG, uniforms: { uRect: markMapUniforms.uMarkRect }, ...additive, blendEquationAlpha: THREE.MaxEquation }), MARK_STAMP_PORT),
    );
    this.stamp.frustumCulled = false;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.fade = new THREE.Mesh(
      tri,
      portShader(
        new THREE.ShaderMaterial({
          vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
          fragmentShader: "uniform vec4 uFade;\nvoid main() { gl_FragColor = uFade; }",
          uniforms: { uFade: this.uFade },
          ...additive,
          blendEquation: THREE.ReverseSubtractEquation,
        }),
        MARK_FADE_PORT,
      ),
    );
    this.fade.frustumCulled = false;
    this.fine = new SnowTracks(slots, this.cap, additive);
    this.scene.add(this.stamp, this.fade, this.fine.stamp);
  }

  /** Map edge in texels (0 = no map: the off tier), capped on a phone. The target is created once and resized in place; the map is wiped, the wheel state kept (the tyre voices read it: a tier change moves no car). */
  setResolution(tierSize: number): void {
    const size = this.phone ? Math.min(tierSize, PHONE_MAP_SIZE) : tierSize;
    this.on = size > 0;
    if (this.on) {
      if (!this.rt) {
        this.rt = new THREE.WebGLRenderTarget(size, size, {
          depthBuffer: false,
          stencilBuffer: false,
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.RepeatWrapping,
        });
        this.rt.texture.anisotropy = 8;
      }
      this.rt.setSize(size, size);
    }
    markMapUniforms.uMarkMap.value = this.on ? this.rt!.texture : blank;
    this.wipeMap();
  }

  /** Wipe every mark (scene reset) and forget wheel history so nothing stamps across the teleport. */
  clear(): void {
    this.wipeMap();
    this.wipeWheels();
  }

  /** Every mark is wiped, waiting stamps dropped, and no stamp joins the one before it. */
  private wipeMap(): void {
    this.needsClear = true;
    this.quads = 0;
    this.framesQueued = 0;
    this.joinedWidth.fill(0);
    this.fine.wipe();
  }

  /** Whether `wheels` is the wheel state of `cars` this frame: the tyre voices read it only then. */
  describes(cars: readonly DeformableCar[]): boolean {
    return this.of === cars;
  }

  /** The wheel state is of no cars now (a reel stands still: no slip to read), so the tyre voices fall silent instead of holding the last frame's. */
  forget(): void {
    if (this.of !== null) this.wipeWheels();
  }

  private wipeWheels(): void {
    this.of = null;
    this.hasPrev.fill(0);
    this.unread = 0;
    this.joinedWidth.fill(0);
    this.spinHold.fill(0);
    this.wheels.slip.fill(0);
    this.wheels.scrape.fill(0);
    this.wheels.surface.fill(255);
  }

  /**
   * Read every wheel of `cars` (state only) and queue this frame's stamps: live play's cars, a reel's while it plays. Per wheel still on its hub:
   * Handling's `car.drive` slip (launch `spin` on the rear, brake `lock` on all four, `slide` for drifts and
   * handbrake turns) plus the rear wheels' own sideways speed (wrecks sliding with no driver). A wheel off
   * its hub marks nothing; the bare hub scraping low leaves a groove. Slide thresholds scale with grip; on ice a tyre slides nearly without a word, so its slip counts by the ground's grip (`Ground.slick`).
   * Other `cars` than last time forget the wheel history: another car's last place is no slip.
   * What a wheel stands on is the contact the sim kept for it (`DeformableCar.wheelHit`, `wheelsDown`), the one its grip came from, so mark, smoke, spatter and squeal agree with the grip.
   * It is of the last slice's end, up to a slice's travel ahead of the drawn wheel: a mark changes surface that much early. `mirrored`: no slice ran on `cars` here (a guest's), so the ground under each wheel is asked.
   * `stepped`: a sim step ran this frame (`flush` waits for one); always true of cars that are not stepped here.
   */
  update(cars: readonly DeformableCar[], simDt: number, mirrored = false, stepped = true): void {
    const w = this.wheels;
    this.stepped = stepped;
    this.unread += simDt;
    if (this.unread <= MIN_SIM_DT) return;
    const movedFor = this.unread;
    this.unread = 0;
    if (cars !== this.of) {
      this.wipeWheels();
      this.of = cars;
    }
    const n = Math.min(cars.length, this.maxCars);
    const { slick } = activeGround();
    const snow = MATERIAL_SNOW.value;
    for (let c = 0; c < n; c++) {
      const car = cars[c]!;
      const v = car.velocity;
      const fx = car.fwdFlat.x;
      const fz = car.fwdFlat.z;
      const hadPrev = this.hasPrev[c * 4] === 1;
      const lock = car.drive.lock;
      // Launch spin eases out at 1.4/s after Handling's spin ends; a boost launch also spins the driven wheels up to
      // ~14 m/s (a visual cheat: Handling's own spin is gone by 7 m/s), so it lays long tapering stripes.
      const along = v.x * fx + v.z * fz;
      const launch = car.drive.throttle > 0.5 ? car.drive.boostK * ramp(14 - along, 0, 6) : 0;
      const spin = (this.spinHold[c] = Math.max(car.drive.spin, launch, this.spinHold[c]! - movedFor * 1.4));
      const bodySlide = ramp(car.drive.slide, DRIVE_SLIDE_START, DRIVE_SLIDE_FULL);
      // The driven axles lay the launch stripes: a FWD car's fronts, a RWD car's rears, a 4WD car's all four.
      const driven = drivenAxles(CLASSES[carClass(car)]);
      const tyreR = car.frame.rig.tyre.r;
      const halfW = car.frame.rig.tyre.halfW;
      for (let k = 0; k < 4; k++) {
        const s = c * 4 + k;
        const times = (halfW * car.wheels[k]!.scale.x) / TREAD.half;
        if (!car.group.visible) {
          this.hasPrev[s] = 0;
          w.slip[s] = 0;
          w.surface[s] = 255;
          continue;
        }
        // A popped hub's wheel may have left for the world (`dropWheel`): track the bare hub instead, where the drawn body carries it.
        const popped = car.deform.massActive && car.deform.hubPopped(HUBS[k]!);
        _q.copy(popped ? car.deform.massLocal(HUBS[k]!) : car.wheels[k]!.position).applyQuaternion(car.group.quaternion).add(car.group.position);
        const x = _q.x;
        const z = _q.z;
        const vx = hadPrev ? (x - this.lastAt[s * 2]!) / movedFor : 0;
        const vz = hadPrev ? (z - this.lastAt[s * 2 + 1]!) / movedFor : 0;
        const jump = vx * vx + vz * vz > 80 * 80;
        // The sim keeps no contact for a popped hub (`wheelsAt`), nor for a car it does not step.
        const kept = !mirrored && !popped;
        const hit = kept ? car.wheelHit : _hit;
        const o = kept ? k * HIT_SIZE : 0;
        if (!kept) groundUnder(car, k, tyreR);
        const floor = kept ? hit[o + C_PY]! + hit[o + C_H]! : hit[o + C_H]!;
        const gap = _q.y - tyreR - floor;
        // Another car's roof is not the mark map's floor.
        const grounded = hit[o + C_OWNER]! < 0 && (kept ? ((car.wheelsDown >> k) & 1) !== 0 : gap < MIRRORED_GAP);
        const grip = hit[o + C_GRIP]!;
        const rear = k >= 2;
        let slip = 0;
        let scrape = 0;
        if (hadPrev && !jump && grounded && !popped) {
          const side = Math.abs(vx * fz - vz * fx);
          // Front tyres steer with the turn; only body sideslip (the hull's own velocity) slides them.
          const slide = Math.max(
            rear ? ramp(side, SLIDE_START * grip, SLIDE_FULL * grip) : ramp(Math.abs(v.x * fz - v.z * fx), SLIDE_START * grip, SLIDE_FULL * grip),
            rear ? bodySlide : bodySlide * 0.5,
          );
          slip = Math.max(slide, lock, (driven & (rear ? 2 : 1)) !== 0 ? spin : 0) * slick;
        } else if (hadPrev && !jump && popped && gap < -tyreR * 0.25 && vx * vx + vz * vz > 2) {
          scrape = 1;
          slip = 0.9;
        }
        w.slip[s] = slip;
        w.scrape[s] = scrape;
        const ch = scrape ? 1 : (CHANNEL[SURFACE_IDS[hit[o + C_SURF]!]!] ?? 0);
        w.channel[s] = ch;
        w.surface[s] = grounded && !popped ? hit[o + C_SURF]! : 255;
        if (slip > MARK_SLIP && this.on) this.queue(s, w.px[s]!, w.pz[s]!, x, z, scrape ? GROOVE_W : TYRE_W * times, ch, Math.min(1, slip * 0.9) * (1 - snow));
        else this.joinedWidth[s] = 0;
        if (snow > 0 && this.on && hadPrev && !jump && grounded && !popped && inWindow(x, z)) this.press(s, x, z, rear === along >= 0, times);
        else {
          this.pressedTo[s * 2] = x;
          this.pressedTo[s * 2 + 1] = z;
          this.joinedWidth[this.wheels.slip.length + s] = 0;
          this.fine.lift(s);
        }
        this.lastAt[s * 2] = x;
        this.lastAt[s * 2 + 1] = z;
        w.px[s] = x;
        w.py[s] = floor;
        w.pz[s] = z;
        w.vx[s] = vx;
        w.vz[s] = vz;
        this.hasPrev[s] = jump ? 0 : 1;
      }
    }
  }

  /** Wheel slot `s`, `times` as wide as `TREAD`, rolls on through snow to (x, z); `last`: its car's other wheel has gone before it. */
  private press(s: number, x: number, z: number, last: boolean, times: number): void {
    const from = this.pressedTo;
    if (hypot2(x - from[s * 2]!, z - from[s * 2 + 1]!) < PRESS_EVERY) return;
    this.queue(this.wheels.slip.length + s, from[s * 2]!, from[s * 2 + 1]!, x, z, TYRE_W * times, PRESSED, 1);
    if (SNOW_RELIEF.value > 0) this.fine.roll(s, from[s * 2]!, from[s * 2 + 1]!, x, z, last, times);
    from[s * 2] = x;
    from[s * 2 + 1] = z;
  }

  /** The one way into the snow: whatever `FOOTPRINT` says, as a `kind`, into both maps. */
  print(kind: number): void {
    const f = FOOTPRINT;
    if (!this.on || !inWindow(f[FP.x]!, f[FP.z]!)) return;
    if (SNOW_RELIEF.value > 0) this.fine.print(kind);
    if (this.quads >= this.cap) return;
    const q = this.quads++;
    const long = Math.max(LEAST_HALF, f[FP.long]!);
    const wide = Math.max(LEAST_HALF, f[FP.wide]!);
    const deep = f[FP.deep]! * Math.min(1, f[FP.long]! / LEAST_HALF) * (kind === KIND.scrape ? Math.min(1, f[FP.wide]! / LEAST_HALF) : 1);
    for (let corner = 0; corner < 4; corner++) {
      const along = corner < 2 ? -long : long;
      const edge = corner === 0 || corner === 3 ? -1 : 1;
      const o = q * 12 + corner * 3;
      this.pos[o] = f[FP.x]! + f[FP.dirX]! * along - f[FP.dirZ]! * edge * wide;
      this.pos[o + 1] = f[FP.z]! + f[FP.dirZ]! * along + f[FP.dirX]! * edge * wide;
      this.pos[o + 2] = edge;
      const ink = q * 16 + corner * 4;
      this.ink[ink] = this.ink[ink + 1] = this.ink[ink + 2] = 0;
      this.ink[ink + PRESSED] = deep;
    }
  }

  /** Once a frame: whatever of the `dummies` and of what is off the `cars` is down in the snow presses it, but for who stands on his feet (`walk`). */
  lie(dummies: LyingDummies, walkers: readonly TreadingWalker[], cars: readonly DeformableCar[]): void {
    if (!this.on || MATERIAL_SNOW.value === 0) {
      if (this.snowed) {
        this.bodies.reset();
        this.debris.reset();
        this.shells.reset();
        this.wrecks.reset();
      }
      this.snowed = false;
      return;
    }
    this.snowed = true;
    for (let slot = 0; slot < SLOTS; slot++) {
      const walker = walkers[slot];
      const lies = slot < dummies.count && dummies.isPosed(slot) && !(walker !== undefined && walker.active && walker.hasGait && walker.state === "stand");
      for (let part = 0; part < PARTS.length; part++) {
        const key = slot * PARTS.length + part;
        if (!lies) {
          this.bodies.lift(key);
          continue;
        }
        dummies.partPose(slot, part, _q, _turn);
        _q.y -= dummies.raised(slot);
        dummies.partHalf(slot, part, _half);
        this.bodies.touch(key, _q, _turn, _half, false);
      }
    }
    for (let c = 0; c < MAX_CARS; c++) {
      const car = cars[c];
      this.wrecks.lie(c, car);
      for (let b = 0; b < LOOSE_BODIES; b++) {
        const loose = car?.looseBody(b) ?? null;
        if (loose === null) {
          this.debris.lift(c * LOOSE_BODIES + b);
          if (b < PART_SLOTS) this.shells.lift(c * PART_SLOTS + b);
          continue;
        }
        const { shape, object } = loose;
        if (shape.shell) {
          this.shells.touch(c * PART_SLOTS + b, object, shape);
          continue;
        }
        _q.copy(shape.centre).applyQuaternion(object.quaternion).add(object.position);
        this.debris.touch(c * LOOSE_BODIES + b, _q, object.quaternion, shape.half, !shape.box);
      }
    }
  }

  /** Once a frame: every foot of `walkers` that came down since the last, or stands where nothing has seen it come down (he got out, got up, or his prints were lost), leaves its print in the snow under the sky. One of the `dummies` that is not drawn leaves none: a figure is drawn in his place, whose feet print. */
  walk(walkers: readonly TreadingWalker[], dummies: Pick<LyingDummies, "isPosed">): void {
    if (!this.on || MATERIAL_SNOW.value === 0) {
      this.stepsSeen.fill(-1);
      this.afoot = false;
      return;
    }
    const own = walkers[BASE_SLOTS - 1];
    this.afoot = own?.active === true;
    if (own !== undefined && this.afoot) {
      this.footX = own.gait.plant[0]!;
      this.footZ = own.gait.plant[2]!;
    }
    const seen = this.stepsSeen;
    for (let foot = 0, feet = Math.min(walkers.length * 2, seen.length); foot < feet; foot++) {
      const walker = walkers[foot >> 1]!;
      const { plant, planted, pivot, touchdowns } = walker.gait;
      const count = walker.active && walker.hasGait && walker.state === "stand" && dummies.isPosed(foot >> 1) ? touchdowns[foot & 1]! : -1;
      const before = seen[foot]!;
      // One nobody saw come down must be flat on the ground now; up on its toe its point is not its heel's, and its next step prints.
      const isDown = before >= 0 || (planted[foot & 1] === 1 && pivot[foot & 1] === HEEL);
      seen[foot] = count;
      if (count < 0 || before === count || !isDown) continue;
      const o = (foot & 1) * 3;
      const x = plant[o]!;
      const z = plant[o + 2]!;
      if (!inWindow(x, z) || walker.floor.indoors(x, plant[o + 1]!, z)) continue;
      const f = FOOTPRINT;
      const { size } = walker.gait;
      f[FP.dirX] = detSin(walker.loco.yaw);
      f[FP.dirZ] = detCos(walker.loco.yaw);
      f[FP.x] = x + f[FP.dirX]! * SHOE.middle * size;
      f[FP.z] = z + f[FP.dirZ]! * SHOE.middle * size;
      f[FP.wide] = SHOE.wide * size;
      f[FP.long] = SHOE.long * size;
      f[FP.deep] = 1;
      f[FP.side] = (foot & 1) === 1 ? 1 : -1;
      this.print(KIND.shoe);
    }
  }

  /** Re-target the mark map to a world rect (a race track's bounds); the next flush wipes it. */
  setBounds(minX: number, minZ: number, maxX: number, maxZ: number): void {
    this.course.set(minX, minZ, Math.max(1e-3, maxX - minX), Math.max(1e-3, maxZ - minZ));
    this.needsClear = true;
  }

  /**
   * Draw the queued stamps and the periodic fade into the map; call once per frame before the main render, with the ground
   * position the shot watches (`focusX`, `focusZ`), which the window follows; the snow's fine one stays by the eye (`eyeX`, `eyeZ`, `FINE_AHEAD`). Stamps wait for a frame with a sim step and go in one
   * `render()` on the next; a fade, a wipe, a window step or a buffer with no room for another frame never waits.
   */
  flush(renderer: MarkRenderer | GpuMarkRenderer, wallDt: number, focusX: number, focusZ: number, eyeX = this.afoot ? this.footX : focusX, eyeZ = this.afoot ? this.footZ : focusZ): void {
    const { rt, stepped } = this;
    this.stepped = true;
    if (!rt || !this.on) return;
    this.fadeAcc += wallDt;
    const due = this.fadeAcc >= FADE_EVERY;
    if (due) this.fadeAcc = 0;
    const fade = due && this.fadesOwed > 0;
    const rect = markMapUniforms.uMarkRect.value;
    WAS[WAS_AT.x] = rect.x;
    WAS[WAS_AT.z] = rect.y;
    this.placeWindow(rt.width, focusX, focusZ);
    const moved = !this.needsClear && (rect.x !== WAS[WAS_AT.x] || rect.y !== WAS[WAS_AT.z]);
    const wiped = this.needsClear || moved;
    const fineRect = SNOW_MAP_UNIFORMS.uSnowRect.value;
    WAS[WAS_AT.fineX] = fineRect.x;
    WAS[WAS_AT.fineZ] = fineRect.y;
    // His own feet, unless the lens has left him.
    const byFoot = this.afoot && hypot2(this.footX - eyeX, this.footZ - eyeZ) < FINE_AHEAD;
    const towardX = (byFoot ? this.footX : focusX) - eyeX;
    const towardZ = (byFoot ? this.footZ : focusZ) - eyeZ;
    const ahead = FINE_AHEAD / Math.max(FINE_AHEAD, hypot2(towardX, towardZ));
    this.fine.round[0] = eyeX + towardX * ahead;
    this.fine.round[1] = eyeZ + towardZ * ahead;
    const fineMoved = this.fine.place(MATERIAL_SNOW.value > 0 ? SNOW_RELIEF.value : 0);
    if (MATERIAL_SNOW.value > 0 && (wiped || fineMoved || (due && ++this.fadesSince >= AGAIN_FADES))) {
      this.fadesSince = 0;
      this.bodies.again();
      this.debris.again();
      this.shells.again();
      this.wrecks.again();
      this.props.again();
      this.prams.again();
      this.agains++;
      this.stepsSeen.fill(-1);
    }
    if (!wiped && !fade && !fineMoved && this.quads === 0) return;
    const full = this.quads + this.wheels.slip.length * (MATERIAL_SNOW.value > 0 ? 2 : 1) + (MATERIAL_SNOW.value > 0 ? PRINTS_A_FRAME : 0) > this.cap;
    if (!wiped && !fade && !fineMoved && !full) {
      if (this.framesQueued === 0 && !stepped) return;
      if (++this.framesQueued < (MATERIAL_SNOW.value > 0 ? SNOW_DRAW_EVERY_FRAMES : DRAW_EVERY_FRAMES)) return;
    }
    this.framesQueued = 0;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    // Each renderer gives back the type of target it holds, so the restore stays inside its branch.
    if (isGpuRenderer(renderer)) {
      const prevTarget = renderer.getRenderTarget();
      this.paint(renderer, rt, fade, moved);
      this.paintFine(renderer, fade);
      renderer.setRenderTarget(prevTarget);
    } else {
      const prevTarget = renderer.getRenderTarget();
      this.paint(renderer, rt, fade, moved);
      this.paintFine(renderer, fade);
      renderer.setRenderTarget(prevTarget);
    }
    renderer.autoClear = ac;
    this.quads = 0;
  }

  /** The wipes the flush owes (all of the map, or the bands a window move brought in), then the stamps and the fade, into the map. */
  private paint(renderer: MarkRenderer | GpuMarkRenderer, rt: THREE.WebGLRenderTarget, fade: boolean, moved: boolean): void {
    const rect = markMapUniforms.uMarkRect.value;
    if (this.needsClear) {
      this.wipe(renderer, rt, 0, 0, rt.width, rt.width);
      this.fadesOwed = 0;
    }
    if (moved) {
      this.wipeBand(renderer, rt, 0, WAS[WAS_AT.x]!, rect.x, 1 / rect.z);
      this.wipeBand(renderer, rt, 1, WAS[WAS_AT.z]!, rect.y, 1 / rect.w);
    }
    this.needsClear = false;
    renderer.setRenderTarget(rt);
    this.stamp.visible = this.quads > 0;
    this.fine.stamp.visible = false;
    this.fade.visible = fade;
    if (fade) {
      this.fadesOwed--;
      this.uFade.value.w = MATERIAL_SNOW.falls || this.fades++ % TRACKS_KEEP === 0 ? FADE_STEP : 0;
    }
    if (this.quads > 0) {
      this.fadesOwed = Math.max(this.fadesOwed, FADES_TO_EMPTY * (MATERIAL_SNOW.value > 0 ? TRACKS_KEEP : 1));
      this.geo.setDrawRange(0, this.quads * 6);
      uploadRange(this.geo.attributes.position as THREE.BufferAttribute, 0, this.quads * 12);
      uploadRange(this.geo.attributes.aInk as THREE.BufferAttribute, 0, this.quads * 16);
    }
    if (this.quads > 0 || fade) renderer.render(this.scene, this.camera);
  }

  /** The same into the fine window; what it knows better than the wide map (its third channel) stays known. */
  private paintFine(renderer: MarkRenderer | GpuMarkRenderer, fade: boolean): void {
    const { fine } = this;
    const { rt } = fine;
    const rect = SNOW_MAP_UNIFORMS.uSnowRect.value;
    if (rt === null || rect.z === 0) return;
    if (fine.needsClear) this.wipe(renderer, rt, 0, 0, rt.width, rt.width);
    else {
      if (WAS[WAS_AT.fineX] !== rect.x) this.wipeBand(renderer, rt, 0, WAS[WAS_AT.fineX]!, rect.x, 1 / rect.z);
      if (WAS[WAS_AT.fineZ] !== rect.y) this.wipeBand(renderer, rt, 1, WAS[WAS_AT.fineZ]!, rect.y, 1 / rect.w);
    }
    fine.needsClear = false;
    const taken = fade ? this.uFade.value.w : 0;
    const stamps = fine.upload();
    this.stamp.visible = false;
    this.fade.visible = taken > 0;
    if (stamps === 0 && taken === 0) return;
    this.uFade.value.set(taken, taken, 0, 0);
    renderer.setRenderTarget(rt);
    renderer.render(this.scene, this.camera);
    this.uFade.value.set(FADE_STEP, FADE_STEP, FADE_STEP, taken);
  }

  /** The window (`uMarkRect`) for a map `size` texels wide: per axis the whole course, or `size * MARK_TEXEL` m round the focus, on the step grid, where it was while that still does. */
  private placeWindow(size: number, focusX: number, focusZ: number): void {
    const c = this.course;
    const reach = size * MARK_TEXEL;
    const wx = Math.min(c.z, reach);
    const wz = Math.min(c.w, reach);
    const rect = markMapUniforms.uMarkRect.value;
    const isSame = !this.needsClear && rect.z === 1 / wx && rect.w === 1 / wz;
    rect.set(windowStart(c.x, c.z, wx, focusX, isSame ? rect.x : NaN), windowStart(c.y, c.w, wz, focusZ, isSame ? rect.y : NaN), 1 / wx, 1 / wz);
  }

  /** Wipe the map texels of the world band a window move on `axis` (0 x: columns, 1 z: rows) from start `from` to `to` brought in. */
  private wipeBand(renderer: MarkRenderer | GpuMarkRenderer, rt: THREE.WebGLRenderTarget, axis: 0 | 1, from: number, to: number, size: number): void {
    if (from === to) return;
    const n = rt.width;
    const count = Math.min(n, Math.round((Math.abs(to - from) / size) * n));
    const start = to > from ? from + size : to;
    const first = ((Math.round((start / size) * n) % n) + n) % n;
    const head = Math.min(count, n - first);
    this.wipe(renderer, rt, axis === 0 ? first : 0, axis === 0 ? 0 : first, axis === 0 ? head : n, axis === 0 ? n : head);
    if (count > head) this.wipe(renderer, rt, 0, 0, axis === 0 ? count - head : n, axis === 0 ? n : count - head);
  }

  /** Clear the texel rect (x, y, w, h) of the map to no marks. */
  private wipe(renderer: MarkRenderer | GpuMarkRenderer, rt: THREE.WebGLRenderTarget, x: number, y: number, w: number, h: number): void {
    if (isGpuRenderer(renderer)) {
      this.wipeGpu(renderer, rt, x, y, w, h);
      return;
    }
    rt.scissor.set(x, y, w, h);
    rt.scissorTest = true;
    renderer.setRenderTarget(rt);
    renderer.getClearColor(_clear);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(_clear, alpha);
    rt.scissorTest = false;
  }

  /** WebGPU's clear takes the whole target, so the rect is taken out by a draw that subtracts all ink, clipped to it. A scissor there counts rows from the top, as the map's own are (`marks-nodes.ts`). */
  private wipeGpu(renderer: GpuMarkRenderer, rt: THREE.WebGLRenderTarget, x: number, y: number, w: number, h: number): void {
    const wipe = this.wipeScene ?? this.makeWipeScene();
    rt.scissor.set(x, y, w, h);
    rt.scissorTest = true;
    renderer.setRenderTarget(rt);
    renderer.render(wipe, this.camera);
    rt.scissorTest = false;
  }

  private makeWipeScene(): THREE.Scene {
    const material = portShader(
      new THREE.ShaderMaterial({ blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, forceSinglePass: true }),
      MARK_WIPE_PORT,
    );
    const mesh = new THREE.Mesh(this.fade.geometry, material);
    mesh.frustumCulled = false;
    this.wipeScene = new THREE.Scene().add(mesh);
    return this.wipeScene;
  }

  /**
   * Boot / course warm-up: draw the stamp and the fade into the map through a zero-area scissor, so their
   * first real use (the first slip, often seconds into a race) neither links nor fetches uniforms.
   */
  warm(renderer: MarkRenderer | GpuMarkRenderer): void {
    const rt = this.rt;
    if (!rt) return;
    this.stamp.visible = true;
    this.fade.visible = true;
    this.fine.stamp.visible = true;
    rt.scissorTest = true;
    rt.scissor.set(0, 0, 0, 0);
    renderer.setRenderTarget(rt);
    renderer.render(this.scene, this.camera);
    rt.scissorTest = false;
    this.stamp.visible = false;
    this.fade.visible = false;
    this.fine.stamp.visible = false;
  }

  dispose(): void {
    this.rt?.dispose();
    this.rt = null;
    markMapUniforms.uMarkMap.value = blank;
    this.fine.dispose();
    this.geo.dispose();
    (this.stamp.material as THREE.Material).dispose();
    this.fade.geometry.dispose();
    (this.fade.material as THREE.Material).dispose();
    for (const wipe of this.wipeScene?.children ?? []) if (wipe instanceof THREE.Mesh) (wipe.material as THREE.Material).dispose();
  }

  /**
   * One quad from strip `s`'s last contact to this one, `width` across, ink `a` in channel `ch`. It starts on the slot's last
   * stamp's end edge, so a wheel's stamps join in one strip of even width, round a turn too.
   */
  private queue(s: number, x0: number, z0: number, x1: number, z1: number, width: number, ch: number, a: number): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = hypot2(dx, dz);
    if (len < 1e-4) return;
    if (this.quads >= this.cap) {
      this.joinedWidth[s] = 0;
      return;
    }
    const nx = (-dz / len) * width * 0.5;
    const nz = (dx / len) * width * 0.5;
    const e = this.edge;
    const eo = s * 4;
    const joined = this.joinedWidth[s] === Math.fround(width) && (e[eo + 2]! - e[eo]!) * nx + (e[eo + 3]! - e[eo + 1]!) * nz > 0;
    const q = this.quads++;
    const p = this.pos;
    let o = q * 12;
    p[o++] = joined ? e[eo]! : x0 - nx; p[o++] = joined ? e[eo + 1]! : z0 - nz; p[o++] = -1;
    p[o++] = joined ? e[eo + 2]! : x0 + nx; p[o++] = joined ? e[eo + 3]! : z0 + nz; p[o++] = 1;
    p[o++] = x1 + nx; p[o++] = z1 + nz; p[o++] = 1;
    p[o++] = x1 - nx; p[o++] = z1 - nz; p[o] = -1;
    e[eo] = x1 - nx;
    e[eo + 1] = z1 - nz;
    e[eo + 2] = x1 + nx;
    e[eo + 3] = z1 + nz;
    this.joinedWidth[s] = width;
    const r = ch === 0 ? a : 0;
    const g = ch === 1 ? a : ch === 2 ? a * 0.3 : 0;
    const b = ch === 2 ? a : 0;
    const pressed = ch === PRESSED ? a : 0;
    const ink = this.ink;
    for (let i = q * 16; i < q * 16 + 16; i += 4) {
      ink[i] = r;
      ink[i + 1] = g;
      ink[i + 2] = b;
      ink[i + 3] = pressed;
    }
  }
}

/** `_hit` ← what is under the bottom of wheel `k` of `car` standing at `_q`, asked as the sim asks it: a wheel over a deck sees the deck, and a prism's step is mounted by this tyre's own mount. */
function groundUnder(car: DeformableCar, k: number, tyreR: number): void {
  _pq[PQ_X] = _q.x;
  _pq[PQ_Z] = _q.z;
  _pq[PQ_Y] = _q.y - tyreR;
  _pq[PQ_MOUNT] = treadMount(car.wheels[k]!.scale.x * (tyreR / PLATFORM_TYRE.r));
  pointContact(_pq, car.slot, _hit);
}

/** Start of a window `w` m wide on one axis of a course from `min`, `extent` m long: the course's start when it fits, else on the step grid round `focus`; where it `was` (NaN: nowhere) while `focus` is in its middle half, so a look round or a short trip wipes nothing. */
function windowStart(min: number, extent: number, w: number, focus: number, was: number): number {
  if (extent <= w) return min;
  if (Math.abs(focus - was - w / 2) <= w / 4) return was;
  const step = w / WINDOW_STEPS;
  return (Math.floor(focus / step) - WINDOW_STEPS / 2) * step;
}

/** Whether the map's window holds (x, z). */
function inWindow(x: number, z: number): boolean {
  const rect = markMapUniforms.uMarkRect.value;
  const u = (x - rect.x) * rect.z;
  const v = (z - rect.y) * rect.w;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}

/** 0 below `a`, 1 above `b`, linear between. */
function ramp(x: number, a: number, b: number): number {
  return x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
}
