import * as THREE from "three";
import { round4, snapshotPoints } from "../deform/physics-util.ts";
import { GRAVITY } from "../kernel/constants.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { BASIS_SIZE, cameraBasis, float32Of, writeTurnedBillboard } from "./fx-matrix.ts";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { landOn } from "../vehicle/loose-step.ts";
import { activeGround } from "../world/ground.ts";
import { mulberry32 } from "../world/placements.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { BARE_STEEL, BIT_PAINT, paintedOutside, tornDepth, tornGeometry } from "./debris-shape.ts";
import { PUFF_FADE, fadePuffs } from "./smoke-fade.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { MAT } from "../kernel/material-ids.ts";

const _pv = new THREE.Vector3();
const STILL = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);
/** Pale blue-white: powdered glass. */
const GLASS_DUST = new THREE.Color(0.86, 0.93, 1);

/** Sliding friction of metal and glass bits on asphalt. */
const FX_GROUND_MU = 0.6;

/** FX particles rest no lower than this (m) above what they land on. */
const FX_FLOOR = 0.04;

/** How far (m) the bit `landBit` last landed stands over what is under it, Infinity over nothing. A typed slot, so no double is boxed to hand it on. */
const _over = new Float64Array(1);

/** An FX bit of radius `r` meets the world (`landOn`: the ground, the scene's prisms and the cars' tops, no car's own: -1). */
function landBit(pos: THREE.Vector3, vel: THREE.Vector3, r: number, dt: number): void {
  _over[0] = landOn(pos, vel, Math.max(r, FX_FLOOR), FX_GROUND_MU, dt, -1);
}

/** `lift` m over the ground under `at`: the lowest an effect thrown there is born; -Infinity past the disc's rim, where there is no ground. */
export function bornFloor(at: THREE.Vector3, lift: number): number {
  return activeGround().heightAt(at.x, at.z, at.y) + lift;
}

/** Floats per instance matrix (a 4x4). */
const MATRIX_FLOATS = 16;

/** Upload only the first `floats` floats of `attr` this frame: a pool packs what it draws at the front. */
function uploadFront(attr: THREE.BufferAttribute, floats: number): void {
  uploadRange(attr, 0, floats);
}

/** A bit on the ground slower than this (m/s) lies down there. */
const LIE_SPEED = 0.3;
/** A flat bit is drawn this much (m) lower than it is stepped, so it lies on the ground it was kept clear of. */
const LIE_SINK = 0.032;
/** So a bit that lies is drawn this high (m) over what it lies on. */
const LIE_HEIGHT = FX_FLOOR - LIE_SINK;
/** What `DrawnFloor.raise` reads and writes: arrays, so no number is boxed. */
const _spotX = new Float32Array(1);
const _spotZ = new Float32Array(1);
const _spotUp = new Float32Array(1);
/** How fast (1/s) a bit on the ground stops tumbling and tips flat. */
const SETTLE_RATE = 8;
/** The square of a flat bit's axis' height: within 6 degrees of upright. */
const FLAT_ENOUGH = 0.99;
/** A bit has at least this long (s) to come down, slide out and settle: off a car at 17 m/s that takes four. What lies by then stays on, the rest shrinks away. */
const FLIGHT_S = 5;
/** A bit shrinks away over the last of its life (s). */
const SHRINK_S = 0.3;

/** Instanced solid bits thrown by a crash: each owns its place, tumble, shape and shade. Slots come from a ring; a spent slot draws at scale 0; one that has come to rest on the ground lies there and costs no step until it is spent. */
class TumblingBits {
  protected readonly mesh: THREE.InstancedMesh;
  protected readonly n: number;
  protected readonly life: Float32Array;
  protected readonly vx: Float32Array;
  protected readonly vy: Float32Array;
  protected readonly vz: Float32Array;
  /** xyz per bit. */
  protected readonly pos: Float32Array;
  /** The axis a bit tumbles about, how far round it is (rad) and how fast it turns (rad/s). */
  private readonly axis: Float32Array;
  private readonly turn: Float32Array;
  private readonly rate: Float32Array;
  /** Its size (m) along its own three axes. */
  private readonly shape: Float32Array;
  private readonly lying: Uint8Array;
  /** How long (s) a bit stays once it lies. */
  private readonly liesFor: number;
  private readonly matrices: Float32Array;
  private readonly shades: Float32Array;
  private readonly at = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private cursor = 0;
  /** How high the street is drawn over the ground the bits are stepped on (a city's sidewalks); null where they are one. */
  floor: DrawnFloor | null = null;

  constructor(scene: THREE.Scene, n: number, shape: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, liesFor: number) {
    this.n = n;
    this.liesFor = liesFor;
    this.mesh = new THREE.InstancedMesh(shape, material, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.matrices = float32Of(this.mesh.instanceMatrix);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    this.shades = float32Of(this.mesh.instanceColor);
    // three caches an InstancedMesh's bounding sphere the first time it culls (here: count 0, radius −1), so
    // camera culling hid every piece; the pieces move every frame, a sphere would need recomputing each one.
    this.mesh.frustumCulled = false;
    // A ray meets no bit: the hook aims past them.
    this.mesh.raycast = () => {};
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.life = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.pos = new Float32Array(n * 3);
    this.axis = new Float32Array(n * 3);
    this.turn = new Float32Array(n);
    this.rate = new Float32Array(n);
    this.shape = new Float32Array(n * 3);
    this.lying = new Uint8Array(n);
    scene.add(this.mesh);
  }

  reset(): void {
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.cursor = 0;
    this.life.fill(0);
  }

  /** The oldest slot, tumbling about an axis of its own; the caller sets its place, speed and life, then `dress`es it. A new burst never cuts or moves bits still in the air unless the ring is full. */
  protected claim(): number {
    const i = this.cursor;
    this.cursor = (i + 1) % this.n;
    this.mesh.count = Math.max(this.mesh.count, i + 1);
    this.mesh.visible = true;
    this.lying[i] = 0;
    // Its axis points up, as `tipFlat` leaves it: which way round it goes is `rate`'s sign.
    const up = Math.random();
    const round = Math.random() * Math.PI * 2;
    const level = Math.sqrt(1 - up * up);
    this.axis[i * 3] = level * Math.cos(round);
    this.axis[i * 3 + 1] = up;
    this.axis[i * 3 + 2] = level * Math.sin(round);
    this.turn[i] = Math.random() * Math.PI * 2;
    this.rate[i] = (5 + Math.random() * 9) * (Math.random() < 0.5 ? -1 : 1);
    return i;
  }

  /** Bit `i`'s size (m) along its axes and its shade (linear). */
  protected dress(i: number, sx: number, sy: number, sz: number, r: number, g: number, b: number): void {
    this.shape[i * 3] = sx;
    this.shape[i * 3 + 1] = sy;
    this.shape[i * 3 + 2] = sz;
    this.shades[i * 3] = r;
    this.shades[i * 3 + 1] = g;
    this.shades[i * 3 + 2] = b;
    this.place(i);
  }

  /** A burst is thrown: its bits are sent to the GPU. */
  protected commit(): void {
    uploadFront(this.mesh.instanceMatrix, this.mesh.count * MATRIX_FLOATS);
    uploadFront(this.mesh.instanceColor!, this.mesh.count * 3);
  }

  /** Bit `i`'s matrix: its shape turned `turn` rad about its axis (Rodrigues), at its place. */
  private place(i: number): void {
    const m = this.matrices;
    const o = i * MATRIX_FLOATS;
    const ax = this.axis[i * 3]!;
    const ay = this.axis[i * 3 + 1]!;
    const az = this.axis[i * 3 + 2]!;
    const c = Math.cos(this.turn[i]!);
    const s = Math.sin(this.turn[i]!);
    const t = 1 - c;
    const left = Math.max(0, Math.min(1, this.life[i]! / SHRINK_S));
    const sx = this.shape[i * 3]! * left;
    const sy = this.shape[i * 3 + 1]! * left;
    const sz = this.shape[i * 3 + 2]! * left;
    m[o] = (t * ax * ax + c) * sx;
    m[o + 1] = (t * ax * ay + s * az) * sx;
    m[o + 2] = (t * ax * az - s * ay) * sx;
    m[o + 4] = (t * ax * ay - s * az) * sy;
    m[o + 5] = (t * ay * ay + c) * sy;
    m[o + 6] = (t * ay * az + s * ax) * sy;
    m[o + 8] = (t * ax * az + s * ay) * sz;
    m[o + 9] = (t * ay * az - s * ax) * sz;
    m[o + 10] = (t * az * az + c) * sz;
    m[o + 12] = this.pos[i * 3]!;
    m[o + 13] = this.drawnUp(i, ay);
    m[o + 14] = this.pos[i * 3 + 2]!;
    m[o + 15] = 1;
  }

  /** The height (m) bit `i`, its axis `ay` upright, is drawn at: a flat one sunk to the ground, none under the street as it is drawn. */
  private drawnUp(i: number, ay: number): number {
    const up = this.pos[i * 3 + 1]! - LIE_SINK * ay * ay;
    if (this.floor === null) return up;
    _spotX[0] = this.pos[i * 3]!;
    _spotZ[0] = this.pos[i * 3 + 2]!;
    _spotUp[0] = up - LIE_HEIGHT;
    this.floor.raise(_spotX, _spotZ, 0, _spotUp, 0);
    return _spotUp[0]! + LIE_HEIGHT;
  }

  update(dt: number): void {
    if (this.mesh.count === 0) return;
    let any = false;
    let first = -1;
    let last = -1;
    for (let i = 0; i < this.mesh.count; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      if (this.life[i]! > 0) any = true;
      if (this.lying[i] === 1) {
        if (this.life[i]! > SHRINK_S) continue;
      } else if (this.life[i]! > 0) this.fly(i, dt);
      this.place(i);
      if (first < 0) first = i;
      last = i;
    }
    if (last >= 0) uploadRange(this.mesh.instanceMatrix, first * MATRIX_FLOATS, (last + 1 - first) * MATRIX_FLOATS);
    if (!any) this.reset();
  }

  private fly(i: number, dt: number): void {
    const { at, vel } = this;
    this.vy[i]! -= GRAVITY * dt;
    vel.set(this.vx[i]!, this.vy[i]!, this.vz[i]!);
    at.fromArray(this.pos, i * 3).addScaledVector(vel, dt);
    landBit(at, vel, 0, dt);
    this.turn[i]! += this.rate[i]! * dt;
    if (_over[0]! <= FX_FLOOR + 0.01) {
      this.tipFlat(i, dt);
      // Not on a car: it may drive off from under what lies on it.
      if (hypot3(vel.x, vel.y, vel.z) < LIE_SPEED && this.axis[i * 3 + 1]! ** 2 > FLAT_ENOUGH && at.y - bornFloor(at, 0) <= FX_FLOOR + 0.01) {
        this.lying[i] = 1;
        this.life[i] = this.liesFor * (0.6 + 0.4 * Math.random());
      }
    }
    this.pos[i * 3] = at.x;
    this.pos[i * 3 + 1] = at.y;
    this.pos[i * 3 + 2] = at.z;
    this.vx[i] = vel.x;
    this.vy[i] = vel.y;
    this.vz[i] = vel.z;
  }

  /** Bit `i`, on the ground, turns more slowly and its axis nearer upright: turned about that, it lies flat. */
  private tipFlat(i: number, dt: number): void {
    const kept = Math.exp(-SETTLE_RATE * dt);
    this.rate[i]! *= kept;
    const x = (this.axis[i * 3]! *= kept);
    const z = (this.axis[i * 3 + 2]! *= kept);
    this.axis[i * 3 + 1] = Math.sqrt(1 - x * x - z * z);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.customDepthMaterial?.dispose();
    this.mesh.dispose();
  }
}

/** The torn bits, in the order of `tornGeometry`'s shapes: how wide and how long (m) at the middle of their range, and whether they wear the car's paint (a share of them) or are dark trim. */
const DEBRIS_KINDS = [
  { wide: 0.032, long: 0.055, painted: false },
  { wide: 0.075, long: 0.085, painted: true },
  { wide: 0.014, long: 0.12, painted: true },
  { wide: 0.032, long: 0.05, painted: false },
] as const;
/** The share of sheet and strip that shows the car's paint; the rest is bare on both sides. */
const PAINTED_SHARE = 0.6;
/** Black trim (linear). */
const TRIM = [0.02, 0.021, 0.024] as const;
/** A chip of metal stays this long (s) where it came to rest. */
const DEBRIS_LIES_S = 4;

/** Bits of torn sheet and trim, some with the struck car's paint on their outer side: four shapes in one draw. */
export class DebrisSystem extends TumblingBits {
  /** Per bit, its paint and which of `tornGeometry`'s shapes it is. */
  private readonly paints: Float32Array;
  private readonly paintAttr: THREE.InstancedBufferAttribute;

  constructor(scene: THREE.Scene, n = 180) {
    super(scene, n, tornGeometry(), paintedOutside(tagMaterial(new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.38, flatShading: true, side: THREE.DoubleSide }), MAT.DEBRIS_STEEL)), DEBRIS_LIES_S);
    this.paints = new Float32Array(n * 4);
    this.paintAttr = new THREE.InstancedBufferAttribute(this.paints, 4).setUsage(THREE.DynamicDrawUsage);
    this.mesh.geometry.setAttribute(BIT_PAINT, this.paintAttr);
    this.mesh.castShadow = true;
    // Its own shadow depth material: on three's shared one, every instanced ↔ plain caster switch reselects the program.
    this.mesh.customDepthMaterial = tornDepth();
  }

  snapshot() {
    const items: { x: number; y: number; z: number; life: number }[] = [];
    for (let i = 0; i < this.mesh.count && items.length < 16; i++) {
      if (this.life[i]! <= 0) continue;
      items.push({
        x: round4(this.pos[i * 3]!),
        y: round4(this.pos[i * 3 + 1]!),
        z: round4(this.pos[i * 3 + 2]!),
        life: round4(this.life[i]!),
      });
    }
    return { count: items.length, items };
  }

  /** `count` bits torn off at `origin`; `paint`: the color of the car they come from. */
  burst(origin: THREE.Vector3, normal: THREE.Vector3, count: number, paint: THREE.Color): void {
    const n = Math.min(this.n, Math.floor(count));
    for (let k = 0; k < n; k++) {
      const i = this.claim();
      this.life[i] = FLIGHT_S + Math.random();
      const side = Math.random() - 0.5;
      this.vx[i] = -normal.x * (2 + Math.random() * 6) + (Math.random() - 0.5) * 5 + normal.z * side * 4;
      this.vy[i] = 1.4 + Math.random() * 4.2;
      this.vz[i] = -normal.z * (2 + Math.random() * 6) + (Math.random() - 0.5) * 5 - normal.x * side * 4;
      this.pos[i * 3] = origin.x;
      this.pos[i * 3 + 1] = origin.y + 0.08;
      this.pos[i * 3 + 2] = origin.z;
      this.tear(i, paint);
    }
    this.commit();
    if (n > 0) uploadFront(this.paintAttr, this.mesh.count * 4);
  }

  /** Bit `i` becomes one of the shapes, in a size and a paint of its own. */
  private tear(i: number, paint: THREE.Color): void {
    const pick = Math.floor(Math.random() * DEBRIS_KINDS.length);
    const kind = DEBRIS_KINDS[pick]!;
    if (!kind.painted) this.paints.set(TRIM, i * 4);
    else if (Math.random() < PAINTED_SHARE) paint.toArray(this.paints, i * 4);
    else this.paints.set(BARE_STEEL, i * 4);
    this.paints[i * 4 + 3] = pick;
    const long = kind.long * (0.55 + Math.random() * 0.8);
    const shade = 0.8 + Math.random() * 0.4;
    this.dress(i, kind.wide * (0.6 + Math.random() * 0.7), long, long, shade, shade, shade);
  }
}

/** A flake of a broken pane: across (m), and how thick. */
const FLAKE = { across: 0.026, thick: 0.006 } as const;
/** Glass as it breaks: the green-gray of its edges (linear); a flake's own shade is up to a third off. */
const FLAKE_SHADE = [0.38, 0.45, 0.43] as const;
/** A flake stays this long (s) where it came to rest. */
const GLASS_LIES_S = 7;

/** The share of its car's speed a flake keeps: at least `least`, and up to `more` on top. */
const KEPT_SPEED = { least: 0.1, more: 0.75 } as const;
/** Flakes of broken glass, lit as the cars are: gray-green on snow and sky, a glint where a facet turns the light to the eye. */
export class GlassDotSystem extends TumblingBits {
  /** 640: a head-on's two `shatter`s (2 × 260 at full density) on top of its panes' bursts. */
  constructor(scene: THREE.Scene, n = 640) {
    super(scene, n, new THREE.TetrahedronGeometry(Math.sqrt(3) / 2), tagMaterial(new THREE.MeshStandardMaterial({ metalness: 0.5, roughness: 0.24 }), MAT.GLASS_CLEAR), GLASS_LIES_S);
  }

  private flake(i: number): void {
    const size = 0.45 + Math.random() * 0.75;
    const shade = 0.7 + Math.random() * 0.6;
    this.dress(i, FLAKE.across * size, FLAKE.thick, FLAKE.across * size * (0.55 + Math.random() * 0.6), FLAKE_SHADE[0] * shade, FLAKE_SHADE[1] * shade, FLAKE_SHADE[2] * shade);
  }

  burst(origin: THREE.Vector3, inherit: THREE.Vector3, count: number): void {
    const n = Math.min(this.n, Math.floor(count));
    const low = Math.max(bornFloor(origin, 0.12), origin.y);
    for (let i = 0; i < n; i++) {
      const k = this.claim();
      this.pos[k * 3] = origin.x + (Math.random() - 0.5) * 0.55;
      this.pos[k * 3 + 1] = low + (Math.random() - 0.2) * 0.28;
      this.pos[k * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.4;
      // Most keep little of the car's speed and lie by the wreck, a few race on ahead: a carpet of glass, not a bunch far up the road.
      const quick = Math.random();
      const kept = KEPT_SPEED.least + KEPT_SPEED.more * quick * quick;
      this.vx[k] = inherit.x * kept + (Math.random() - 0.5) * 5.5;
      this.vy[k] = inherit.y * 0.55 + 1.4 + Math.random() * 3.6;
      this.vz[k] = inherit.z * kept + (Math.random() - 0.5) * 5.5;
      this.life[k] = FLIGHT_S + Math.random();
      this.flake(k);
    }
    this.commit();
  }

  /**
   * A thrown driver's cover (owner: heavy and very short): `count` shards packed through the box `half` (m, in frame
   * `q`) round `origin`, flung out of it on top of `inherit`, gone in 0.15–0.3 s of FX time.
   */
  shatter(origin: THREE.Vector3, q: THREE.Quaternion, half: THREE.Vector3, inherit: THREE.Vector3, count: number): void {
    const n = Math.min(this.n, Math.floor(count));
    const floor = bornFloor(origin, 0.12);
    for (let i = 0; i < n; i++) {
      const k = this.claim();
      _pv.set((Math.random() * 2 - 1) * half.x, (Math.random() * 2 - 1) * half.y, (Math.random() * 2 - 1) * half.z).applyQuaternion(q);
      this.pos[k * 3] = origin.x + _pv.x;
      this.pos[k * 3 + 1] = Math.max(floor, origin.y + _pv.y);
      this.pos[k * 3 + 2] = origin.z + _pv.z;
      this.vx[k] = inherit.x + _pv.x * 3;
      this.vy[k] = inherit.y + _pv.y * 3 + 1.5;
      this.vz[k] = inherit.z + _pv.z * 3;
      // Shorter than SHRINK_S: the thickest of the cover is the smallest of the flakes.
      this.life[k] = 0.15 + Math.random() * 0.15;
      this.flake(k);
    }
    this.commit();
  }
}

export function makeDotTexture(color: string, glow: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, color);
  g.addColorStop(0.35, glow);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Downward accel of a spark (m/s²): the air holds something so light up. */
const SPARK_GRAVITY = 6.5;
/** A spark's streak is this many seconds of its travel long, each spark's own share of it from `least` to 1. */
const STREAK = { seconds: 0.085, least: 0.42 } as const;
/** Half a streak's width (m) at its head, out to where its glow has gone, and the share of its length its widest point lies behind its nose. */
const SPARK_HALF = { least: 0.003, most: 0.0065 } as const;
const SHOULDER = 0.16;
/** A spark that has all but stopped is a bead this long (m). */
const BEAD = 0.014;
/** Half a streak is never thinner than this share of a line of a 1080-line picture, nor wider than this share of its distance from the eye. */
const HALF_LINE = 0.9 / 540;
const WIDEST_SHARE = 0.005;
/** A hit's own shower is never thinner than this many times that line: the bright knot a far crash is found by. A scrape's is. */
const HIT_LINES = 1.5;
/** One spark in this many bursts into `SPLIT.into` short ones once `at` of its life is left. */
const SPLIT = { oneIn: 9, into: 3, at: 0.45 } as const;
/** What a spark cools through over its life (linear): yellow-white hot, orange, a dull red. Whiter, it was lost on snow. */
const HOT = [1, 0.7, 0.27] as const;
const WARM = [1, 0.34, 0.05] as const;
const COOL = [0.75, 0.07, 0.01] as const;
/** A streak's corners: its hot middle, and round it its nose, a shoulder, its tail and the other shoulder. */
const SPARK_CORNERS = 5;
/** How much of its middle's cover a streak's shoulders have: the orange edge that shows it against snow. */
const SHOULDER_COVER = 0.5;
const SPARK_FAN = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1] as const;
/** Showers a frame the audio can hear: more in one frame are one loud one. */
export const POOF_LOG = 8;

/** Sparks: each one tapered streak back along its flight that faces the eye, white hot at its birth and red at its death, a few that split. It covers what is behind it and glows, so it is seen on snow and sky as at night. One draw of the live ones, packed from the front. */
export class SparkSystem {
  private readonly n: number;
  private readonly pos: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly life: Float32Array;
  /** The life each began with, its streak's seconds of travel, its half width (m), its brightness (0 to 1) and the life at which it splits (0: never). */
  private readonly span: Float32Array;
  private readonly reach: Float32Array;
  private readonly half: Float32Array;
  private readonly bright: Float32Array;
  private readonly splitAt: Float32Array;
  /** How far (m) it is over what is under it, and its thinnest streak in lines (`HIT_LINES`, 1). */
  private readonly over: Float32Array;
  private readonly lines: Float32Array;
  /** What the GPU reads: `SPARK_CORNERS` a spark. */
  private readonly corners: Float32Array;
  private readonly hues: Uint8Array;
  private readonly cornersAttr: THREE.BufferAttribute;
  private readonly huesAttr: THREE.BufferAttribute;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly basis = new Float64Array(BASIS_SIZE);
  private readonly tmp = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private cursor = 0;
  private anyAlive = false;
  /** Each shower the audio hears since it last took them (`poofs` of them: x, y, z, count): the contact's own record, before the particle density and before the camera's sight, so the zing is heard whether or not it is drawn. */
  readonly poofLog = new Float32Array(POOF_LOG * 4);
  poofs = 0;

  constructor(scene: THREE.Scene, n = 480) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.life = new Float32Array(n);
    this.span = new Float32Array(n);
    this.reach = new Float32Array(n);
    this.half = new Float32Array(n);
    this.bright = new Float32Array(n);
    this.splitAt = new Float32Array(n);
    this.over = new Float32Array(n);
    this.lines = new Float32Array(n);
    this.corners = new Float32Array(n * SPARK_CORNERS * 3);
    this.hues = new Uint8Array(n * SPARK_CORNERS * 4);
    this.cornersAttr = new THREE.BufferAttribute(this.corners, 3).setUsage(THREE.DynamicDrawUsage);
    this.huesAttr = new THREE.BufferAttribute(this.hues, 4, true).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("position", this.cornersAttr);
    this.geo.setAttribute("color", this.huesAttr);
    const index = new Uint16Array(n * SPARK_FAN.length);
    for (let k = 0; k < n; k++) index.set(SPARK_FAN.map((corner) => k * SPARK_CORNERS + corner), k * SPARK_FAN.length);
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // A ray meets no spark.
    this.mesh.raycast = () => {};
    scene.add(this.mesh);
  }

  /** HDR colour multiplier: above 1 the sparks feed the bloom pass (cinematic tiers); 1 is the plain look. */
  glow(k: number): void {
    this.mesh.material.color.setScalar(k);
  }

  reset(): void {
    this.life.fill(0);
    this.cursor = 0;
    this.anyAlive = false;
    this.geo.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.mesh.material.dispose();
  }

  /** The oldest slot, a spark in it for `life` s. */
  private claim(life: number): number {
    const k = this.cursor;
    this.cursor = (k + 1) % this.n;
    this.life[k] = life;
    this.span[k] = life;
    this.reach[k] = STREAK.seconds * (STREAK.least + (1 - STREAK.least) * Math.random());
    this.half[k] = SPARK_HALF.least + (SPARK_HALF.most - SPARK_HALF.least) * Math.random();
    this.bright[k] = 0.6 + 0.4 * Math.random();
    this.splitAt[k] = 0;
    return k;
  }

  /** The sparks due to split throw their short ones, from where they are. */
  private split(): void {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0 || this.life[i]! >= this.splitAt[i]!) continue;
      this.splitAt[i] = 0;
      for (let child = 0; child < SPLIT.into; child++) {
        const k = this.claim(0.1 + Math.random() * 0.14);
        this.over[k] = this.over[i]!;
        this.lines[k] = this.lines[i]!;
        this.pos[k * 3] = this.pos[i * 3]!;
        this.pos[k * 3 + 1] = this.pos[i * 3 + 1]!;
        this.pos[k * 3 + 2] = this.pos[i * 3 + 2]!;
        this.vx[k] = this.vx[i]! * 0.6 + (Math.random() - 0.5) * 3.4;
        this.vy[k] = this.vy[i]! * 0.6 + (Math.random() - 0.3) * 3;
        this.vz[k] = this.vz[i]! * 0.6 + (Math.random() - 0.5) * 3.4;
      }
    }
  }

  /** Ages every live spark by `dt` and moves it. */
  update(dt: number): void {
    if (!this.anyAlive) return;
    this.split();
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) continue;
      any = true;
      this.tmp.set(this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!);
      this.vel.set(this.vx[i]!, this.vy[i]!, this.vz[i]!);
      this.tmp.addScaledVector(this.vel, dt);
      this.vel.y -= SPARK_GRAVITY * dt;
      landBit(this.tmp, this.vel, 0, dt);
      this.over[i] = _over[0]!;
      this.pos[i * 3] = this.tmp.x;
      this.pos[i * 3 + 1] = this.tmp.y;
      this.pos[i * 3 + 2] = this.tmp.z;
      this.vx[i] = this.vel.x;
      this.vy[i] = this.vel.y;
      this.vz[i] = this.vel.z;
    }
    this.anyAlive = any;
  }

  /** Packs every live spark's streak as `camera` sees it, once the frame's camera stands: paused too, so a streak never shows its edge to an eye that goes round it. */
  face(camera: THREE.Camera): void {
    if (!this.anyAlive && !this.mesh.visible) return;
    cameraBasis(camera.quaternion, this.basis);
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) continue;
      this.streak(i, live, camera);
      this.paint(i, live);
      live++;
    }
    this.geo.setDrawRange(0, live * SPARK_FAN.length);
    this.mesh.visible = live > 0;
    if (live === 0) return;
    uploadFront(this.cornersAttr, live * SPARK_CORNERS * 3);
    uploadFront(this.huesAttr, live * SPARK_CORNERS * 4);
  }

  /** Spark `i`'s corners into row `live`: its nose where it is, its tail back along its flight, its shoulders square to that and to the line from the eye. */
  private streak(i: number, live: number, camera: THREE.Camera): void {
    const p = this.corners;
    const o = live * SPARK_CORNERS * 3;
    const basis = this.basis;
    const x = this.pos[i * 3]!;
    const y = this.pos[i * 3 + 1]!;
    const z = this.pos[i * 3 + 2]!;
    let backX = -this.vx[i]! * this.reach[i]!;
    let backY = -this.vy[i]! * this.reach[i]!;
    let backZ = -this.vz[i]! * this.reach[i]!;
    // Only a rising spark's tail hangs under it, where what it flies over may be.
    if (backY < 0) backY = Math.max(0.02 - this.over[i]!, backY);
    if (hypot3(backX, backY, backZ) < BEAD) {
      backX = basis[3]! * BEAD;
      backY = basis[4]! * BEAD;
      backZ = basis[5]! * BEAD;
    }
    const eyeX = camera.position.x - x;
    const eyeY = camera.position.y - y;
    const eyeZ = camera.position.z - z;
    const away = hypot3(eyeX, eyeY, eyeZ);
    let sideX = backY * eyeZ - backZ * eyeY;
    let sideY = backZ * eyeX - backX * eyeZ;
    let sideZ = backX * eyeY - backY * eyeX;
    const square = hypot3(sideX, sideY, sideZ);
    // A canvas with no size (a hidden page's) has no aspect and its camera no lens, only NaN: no line to be as wide as.
    const line = (HALF_LINE * this.lines[i]! * away) / camera.projectionMatrix.elements[5]! || 0;
    const wide = Math.max(line, Math.min(this.half[i]!, away * WIDEST_SHARE));
    // One that flies straight at the eye has no side of its own.
    if (square > 1e-6) {
      sideX *= wide / square;
      sideY *= wide / square;
      sideZ *= wide / square;
    } else {
      sideX = basis[0]! * wide;
      sideY = basis[1]! * wide;
      sideZ = basis[2]! * wide;
    }
    const midX = x + backX * SHOULDER;
    const midY = y + backY * SHOULDER;
    const midZ = z + backZ * SHOULDER;
    p[o] = midX;
    p[o + 1] = midY;
    p[o + 2] = midZ;
    p[o + 3] = x;
    p[o + 4] = y;
    p[o + 5] = z;
    p[o + 6] = midX + sideX;
    p[o + 7] = midY + sideY;
    p[o + 8] = midZ + sideZ;
    p[o + 9] = x + backX;
    p[o + 10] = y + backY;
    p[o + 11] = z + backZ;
    p[o + 12] = midX - sideX;
    p[o + 13] = midY - sideY;
    p[o + 14] = midZ - sideZ;
  }

  /** Spark `i`'s colour into row `live`: hot to warm over the first half of its life, warm to cool over the second, its shoulders cooler and thinner, its nose and tail clear. */
  private paint(i: number, live: number): void {
    const h = this.hues;
    const o = live * SPARK_CORNERS * 4;
    const left = this.life[i]! / this.span[i]!;
    const from = left > 0.5 ? HOT : WARM;
    const to = left > 0.5 ? WARM : COOL;
    const k = left > 0.5 ? 2 - left * 2 : 1 - left * 2;
    const alpha = 255 * this.bright[i]! * Math.min(1, left * 4);
    for (let corner = 0; corner < SPARK_CORNERS; corner++) {
      const at = o + corner * 4;
      const rim = corner > 0;
      const shoulder = corner === 2 || corner === 4;
      h[at] = 255 * (rim ? to[0] : from[0] + (to[0] - from[0]) * k);
      h[at + 1] = 255 * (rim ? to[1] : from[1] + (to[1] - from[1]) * k);
      h[at + 2] = 255 * (rim ? to[2] : from[2] + (to[2] - from[2]) * k);
      h[at + 3] = shoulder ? alpha * SHOULDER_COVER : rim ? 0 : alpha;
    }
  }

  /** A shower of `count` sparks at `origin` is heard (logged for the audio) with nothing drawn: a real contact the camera does not see. */
  hear(origin: THREE.Vector3, count: number): void {
    if (count <= 0 || this.poofs >= POOF_LOG) return;
    const o = this.poofs++ * 4;
    this.poofLog[o] = origin.x;
    this.poofLog[o + 1] = origin.y;
    this.poofLog[o + 2] = origin.z;
    this.poofLog[o + 3] = count;
  }

  /** A shower of `count` sparks that is drawn; `heard` is its size for the audio, the count before the particle density (0: not a real contact, nothing to hear). */
  poof(origin: THREE.Vector3, normal: THREE.Vector3, count: number, heard: number): void {
    this.hear(origin, heard);
    const n = Math.min(this.n, Math.max(0, Math.floor(count)));
    const ground = bornFloor(origin, 0);
    const low = Math.max(ground + 0.08, origin.y);
    for (let i = 0; i < n; i++) {
      const life = 0.28 + Math.random() * 0.35;
      const k = this.claim(life);
      if (Math.random() * SPLIT.oneIn < 1) this.splitAt[k] = life * SPLIT.at;
      const ox = (Math.random() - 0.5) * 2;
      const oy = Math.random();
      const oz = (Math.random() - 0.5) * 2;
      const mag = hypot3(ox, oy, oz) || 1;
      this.pos[k * 3] = origin.x + (Math.random() - 0.5) * 0.22;
      this.pos[k * 3 + 1] = low + Math.random() * 0.12;
      this.over[k] = this.pos[k * 3 + 1]! - ground;
      this.lines[k] = heard > 0 ? HIT_LINES : 1;
      this.pos[k * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.22;
      // Most are slow and short, a few race ahead of the shower.
      const quick = Math.random();
      const speed = 1.4 + 5.2 * quick * quick;
      this.vx[k] = (ox / mag) * speed - normal.x * 0.6;
      this.vy[k] = (oy / mag) * speed * 0.85 + 1.1;
      this.vz[k] = (oz / mag) * speed - normal.z * 0.6;
    }
    if (n > 0) this.anyAlive = true;
  }

  snapshot() {
    return snapshotPoints(this.pos, null, null, this.life, true);
  }
}

/**
 * A kind of puff: its width at birth (m, up to 0.4 more), its life (s, up to `lifeMore` more), how fast it rises (m/s, up to 0.7 of `rise` more) and how that changes (`lift`, m/s²),
 * how much it swells over its life (× its width), how much of what is behind it one puff covers at its thickest (0 to 1), its gray (linear, times its tint), and the lowest it is born over the ground (m; -Infinity: wherever it is thrown, and no ground is read).
 */
type PuffLook = { readonly size: number; readonly life: number; readonly lifeMore: number; readonly rise: number; readonly lift: number; readonly swell: number; readonly thick: number; readonly gray: number; readonly floor: number };

/** A crash's plume and a burning engine's: dense, dark, billowing. */
const PLUME: PuffLook = { size: 0.6, life: 2.2, lifeMore: 1.1, rise: 1.4, lift: 0.55, swell: 1.9, thick: 0.5, gray: 0.27, floor: 0.08 };
/** The thread of smoke over a dead or limping engine. */
const WISP: PuffLook = { size: 0.7, life: 1.6, lifeMore: 1, rise: 0.75, lift: 0.5, swell: 2.4, thick: 0.42, gray: 0.34, floor: 0.08 };
/** A car vaporizing below the fleet disc: a big, slow, long puff. */
const VAPOUR: PuffLook = { size: 2, life: 2.7, lifeMore: 1.1, rise: 0.8, lift: 0.55, swell: 1.8, thick: 0.42, gray: 0.5, floor: -Infinity };
/** The powder of a pane a driver goes out through. */
const PANE_DUST: PuffLook = { size: 0.5, life: 0.2, lifeMore: 0.15, rise: 0.32, lift: 0.55, swell: 1.8, thick: 0.3, gray: 0.7, floor: 0.08 };
/** What a wheel throws up: smoke off a slipping tire, dust off loose ground, powder off snow. Dust hangs, powder falls back. */
export const WHEEL_PUFF: Record<"tire" | "dust" | "powder", PuffLook> = {
  tire: { size: 1.1, life: 1.1, lifeMore: 0.7, rise: 0.42, lift: 0.35, swell: 1.7, thick: 0.21, gray: 0.72, floor: -Infinity },
  dust: { size: 1.3, life: 1.1, lifeMore: 0.8, rise: 0.6, lift: 0.05, swell: 2.1, thick: 0.35, gray: 1, floor: -Infinity },
  powder: { size: 1.2, life: 0.7, lifeMore: 0.6, rise: 0.8, lift: -0.9, swell: 1.8, thick: 0.28, gray: 1, floor: -Infinity },
};
/** A puff has this much of its thickness when it is born and all of it once it has lived `by` of its life. */
const PUFF_BIRTH = { share: 0.34, by: 0.08 } as const;
/** ...and this much of its size, before it billows. */
const BORN_WIDE = 0.9;
/** The pool is asked for at most this share of its slots: past it every source is thinned alike, so each puff lives out its life and fades. */
const FULLEST = 0.7;
/** How fast (1/s) the pool's reading of what it is asked for follows it. */
const DEMAND_RATE = 2.5;
/** A wheel's puffs are born with their middles this far (m) up, so the ground does not cut them in half. */
const WHEEL_PUFF_UP = 0.3;
/** ...and this long (s) behind it, clear of the car that throws them. */
const WHEEL_PUFF_LAG = 0.045;
/** The scene's `shade` is how bright smoke looks; the puffs' colors are light, which falls faster: without this, dust at night glowed beside the black road. */
const SHADE_POWER = 3;
/** Threads of a moving car's smoke are strewn no further apart than this (m), up to `WISPS_MOST` at once. */
const WISP_GAP = 0.6;
const WISPS_MOST = 5;

/** The puffs' picture is this many texels across. */
const PUFF_TEXELS = 64;
/** The lumps in it, and how much of a puff's cover the gaps between them take, out from its middle. */
const PUFF_LUMPS = 22;
const LUMP_DEPTH = 0.45;
/** How much of what is behind it a whole puff's middle covers. */
const PUFF_COVER = 0.85;
/** Its outline runs in by up to twice this share of its radius, in a few uneven waves: no puff is a disc. */
const OUTLINE_WAVE = 0.15;

/**
 * One soft, lumpy cloud. Its cover is a body that only ever thins from the middle out, less the gaps between its lumps, and those begin outside the middle: so the middle is its densest part
 * whatever the lumps' draw (lumps alone left a hole there, and every puff was a ring). Its gray hardly changes.
 */
function puffTexture(): THREE.DataTexture {
  const random = mulberry32(11);
  const lumps = Array.from({ length: PUFF_LUMPS }, () => {
    const out = 0.8 * Math.sqrt(random());
    const round = random() * Math.PI * 2;
    const radius = 0.09 + 0.11 * random();
    return { x: out * Math.cos(round), y: out * Math.sin(round), tight: 1 / (2 * radius * radius) };
  });
  const waves = [2, 3, 5].map((bends) => ({ bends, from: random() * Math.PI * 2 }));
  const data = new Uint8Array(PUFF_TEXELS * PUFF_TEXELS * 4);
  for (let at = 0; at < PUFF_TEXELS * PUFF_TEXELS; at++) {
    const x = (((at % PUFF_TEXELS) + 0.5) / PUFF_TEXELS) * 2 - 1;
    const y = ((Math.floor(at / PUFF_TEXELS) + 0.5) / PUFF_TEXELS) * 2 - 1;
    const radius = hypot2(x, y);
    const round = Math.atan2(y, x);
    let wave = 0;
    for (const { bends, from } of waves) wave += Math.sin(bends * round + from) / waves.length;
    const body = 1 - THREE.MathUtils.smoothstep(radius * (1 + OUTLINE_WAVE * (1 + wave)), 0, 1);
    let mass = 0;
    for (const lump of lumps) mass += Math.exp(-((x - lump.x) ** 2 + (y - lump.y) ** 2) * lump.tight);
    const gap = Math.exp(-mass);
    data.fill(255 * (1 - 0.14 * gap), at * 4, at * 4 + 3);
    data[at * 4 + 3] = 255 * PUFF_COVER * body * (1 - LUMP_DEPTH * gap * THREE.MathUtils.smoothstep(radius, 0.05, 0.4));
  }
  const texture = new THREE.DataTexture(data, PUFF_TEXELS, PUFF_TEXELS);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export class TireSmokeSystem {
  private mesh: THREE.InstancedMesh;
  private px: Float32Array;
  private py: Float32Array;
  private pz: Float32Array;
  private vx: Float32Array;
  private vy: Float32Array;
  private vz: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private size: Float32Array;
  /** Per puff: its look's `lift`, `swell` and thickness, and how far it is turned (rad), so no two stand the same way up. */
  private readonly lift: Float32Array;
  private readonly swell: Float32Array;
  private readonly thick: Float32Array;
  private readonly turn: Float32Array;
  /** The camera's rotation, read once a frame (`cameraBasis`). */
  private readonly basis = new Float64Array(BASIS_SIZE);
  private readonly matrices: Float32Array;
  private readonly colours: Float32Array;
  private readonly fades: Float32Array;
  private readonly fadeAttr: THREE.InstancedBufferAttribute;
  private n: number;
  private cursor = 0;
  private anyAlive = false;
  private readonly tint: Float32Array;
  /** Puffs asked for since the last `update`, times how long (s) they live, and that a second, smoothed: how many would be in the air at once. */
  private asked = 0;
  private demand = 0;
  /** How many puffs it may hold, at most its slots: fewer on a phone, whose GPU pays for every layer of them. */
  room: number;
  /** Scene light on the (unlit) smoke: 1 by day, low at night. */
  shade = 1;

  constructor(scene: THREE.Scene, n = 420) {
    this.n = this.room = n;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n);
    this.size = new Float32Array(n);
    this.lift = new Float32Array(n);
    this.swell = new Float32Array(n);
    this.thick = new Float32Array(n);
    this.turn = new Float32Array(n);
    this.tint = new Float32Array(n * 3).fill(1);
    const geo = new THREE.PlaneGeometry(1, 1);
    this.fades = new Float32Array(n);
    this.fadeAttr = new THREE.InstancedBufferAttribute(this.fades, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(PUFF_FADE, this.fadeAttr);
    const mat = new THREE.MeshBasicMaterial({ map: puffTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    this.mesh = new THREE.InstancedMesh(geo, fadePuffs(mat), n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.matrices = float32Of(this.mesh.instanceMatrix);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.colours = float32Of(this.mesh.instanceColor);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.reset();
  }

  reset(): void {
    this.life.fill(0);
    this.cursor = 0;
    this.asked = this.demand = 0;
    this.anyAlive = this.mesh.visible = false;
    this.mesh.count = 0;
  }

  /** What a wheel throws up at `origin`, on the ground: `count` puffs of `look` (`WHEEL_PUFF`), `strength` (0 to 1) of its thickness, strewn over the last `trail` s of the wheel's way. */
  emitAt(origin: THREE.Vector3, inherit: THREE.Vector3, count: number, look: PuffLook, tint: THREE.Color | null, strength: number, trail: number): void {
    this.spawn(look, _pv.copy(origin).addScaledVector(inherit, -WHEEL_PUFF_LAG).setY(origin.y + WHEEL_PUFF_UP), inherit, count, tint, strength, trail);
  }

  /** A crash's dense smoke; `trail` (s) as `emitAt`'s, for one that burns on as it moves. */
  plume(origin: THREE.Vector3, inherit: THREE.Vector3, count: number, trail = 0): void {
    this.spawn(PLUME, origin, inherit, count, null, 1, trail);
  }

  /** Light, steady thread after the block is dead, asked for every `every` s. Not a crash burst. */
  wisp(origin: THREE.Vector3, inherit: THREE.Vector3, every: number): void {
    this.spawn(WISP, origin, inherit, Math.min(WISPS_MOST, 1 + Math.floor((hypot2(inherit.x, inherit.z) * every) / WISP_GAP)), null, 1, every);
  }

  /** A car vaporizing below the fleet disc, wherever it is (no ground clamp). */
  vapour(origin: THREE.Vector3, inherit: THREE.Vector3, count: number): void {
    this.spawn(VAPOUR, origin, inherit, count, null, 1, 0);
  }

  /**
   * A thrown driver's glass dust over his way out, round `GlassDotSystem.shatter`'s shards: `count` pale puffs
   * through the box `half` (m, in frame `q`) round `origin`, gone in 0.2–0.35 s of FX time.
   */
  glassDust(origin: THREE.Vector3, q: THREE.Quaternion, half: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      _pv.set((Math.random() * 2 - 1) * half.x, (Math.random() * 2 - 1) * half.y, (Math.random() * 2 - 1) * half.z).applyQuaternion(q).add(origin);
      this.spawn(PANE_DUST, _pv, STILL, 1, GLASS_DUST, 1, 0);
    }
  }

  /** The next slot no puff lives in, -1 when the pool is full: a living puff is never cut short for a new one. */
  private claim(): number {
    for (let tried = 0; tried < this.n; tried++) {
      const k = this.cursor;
      this.cursor = (k + 1) % this.n;
      if (this.life[k]! <= 0) return k;
    }
    return -1;
  }

  /** `count` puffs of `look` at `origin`, fewer when the pool is asked for more than it holds, each somewhere on the last `trail` s of a way gone at `inherit`. */
  private spawn(look: PuffLook, origin: THREE.Vector3, inherit: THREE.Vector3, count: number, tint: THREE.Color | null, strength: number, trail: number): void {
    const wanted = Math.min(this.n, Math.max(0, Math.floor(count)));
    this.asked += wanted * (look.life + look.lifeMore / 2);
    // A crash's own burst is never thinned for the threads of the wrecks before it.
    const share = look === PLUME && trail === 0 ? 1 : Math.min(1, (FULLEST * this.room) / Math.max(1, this.demand));
    const n = Math.floor(wanted * share + Math.random());
    const low = look.floor === -Infinity ? origin.y : Math.max(bornFloor(origin, look.floor), origin.y);
    const { r, g, b } = tint ?? WHITE;
    for (let i = 0; i < n; i++) {
      const k = this.claim();
      if (k < 0) return;
      const back = (trail * (i + Math.random())) / n;
      this.px[k] = origin.x - inherit.x * back + (Math.random() - 0.5) * 0.35;
      this.py[k] = low;
      this.pz[k] = origin.z - inherit.z * back + (Math.random() - 0.5) * 0.35;
      this.vx[k] = inherit.x * 0.04 + (Math.random() - 0.5) * 0.3;
      this.vy[k] = look.rise * (1 + Math.random() * 0.7);
      this.vz[k] = inherit.z * 0.04 + (Math.random() - 0.5) * 0.3;
      this.life[k] = this.maxLife[k] = look.life + Math.random() * look.lifeMore;
      this.size[k] = look.size + Math.random() * 0.4;
      this.lift[k] = look.lift;
      this.swell[k] = look.swell;
      this.thick[k] = look.thick * strength;
      this.turn[k] = Math.random() * Math.PI * 2;
      const gray = look.gray * (0.85 + Math.random() * 0.3);
      this.tint[k * 3] = r * gray;
      this.tint[k * 3 + 1] = g * gray;
      this.tint[k * 3 + 2] = b * gray;
      this.anyAlive = this.mesh.visible = true;
    }
  }

  snapshot() {
    return snapshotPoints(this.px, this.py, this.pz, this.life, false);
  }

  /** Ages every puff by `dt` and lets it drift. */
  update(dt: number): void {
    if (dt > 0) {
      this.demand += (this.asked / dt - this.demand) * (1 - Math.exp(-dt * DEMAND_RATE));
      this.asked = 0;
    }
    if (!this.anyAlive) return;
    const damp = Math.exp(-0.7 * dt);
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) {
        this.life[i] = 0;
        continue;
      }
      any = true;
      this.px[i]! += this.vx[i]! * dt;
      this.py[i]! += this.vy[i]! * dt;
      this.pz[i]! += this.vz[i]! * dt;
      this.vy[i]! += this.lift[i]! * dt;
      this.vx[i]! *= damp;
      this.vz[i]! *= damp;
    }
    this.anyAlive = any;
  }

  /** Turns every living puff to `camera` and packs it for the draw, once the frame's camera stands: paused too. */
  face(camera: THREE.Camera): void {
    if (!this.anyAlive && !this.mesh.visible) return;
    const { basis, matrices, colours, fades } = this;
    cameraBasis(camera.quaternion, basis);
    const light = this.shade ** SHADE_POWER;
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) continue;
      const left = this.life[i]! / this.maxLife[i]!;
      const lived = 1 - left;
      // It billows out fast and then hangs, turning slowly the way it was thrown.
      const wide = this.size[i]! * (BORN_WIDE + lived * (2 - lived) * this.swell[i]!);
      const turned = this.turn[i]! * (1 + 0.12 * lived);
      // Packed in slot order, the order the ring drew them in: the alpha-blended puffs composite as before.
      writeTurnedBillboard(matrices, live * MATRIX_FLOATS, basis, wide, turned, this.px[i]!, this.py[i]!, this.pz[i]!);
      fades[live] = this.thick[i]! * Math.min(1, PUFF_BIRTH.share + ((1 - PUFF_BIRTH.share) * lived) / PUFF_BIRTH.by) * left * Math.sqrt(left);
      colours[live * 3] = light * this.tint[i * 3]!;
      colours[live * 3 + 1] = light * this.tint[i * 3 + 1]!;
      colours[live * 3 + 2] = light * this.tint[i * 3 + 2]!;
      live++;
    }
    this.mesh.count = live;
    this.mesh.visible = live > 0;
    if (live === 0) return;
    uploadFront(this.mesh.instanceMatrix, live * MATRIX_FLOATS);
    uploadFront(this.mesh.instanceColor!, live * 3);
    uploadFront(this.fadeAttr, live);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
  }
}
