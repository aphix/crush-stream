import { detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import * as THREE from "three";
import type { Collider, ColliderDesc, RigidBody, World } from "@dimforge/rapier3d-simd";
import { readLinvel, type Rapier } from "../kernel/rapier.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround } from "../world/ground.ts";
import { colliderGap, propColliders, type Placed, type PropCollider } from "../world/placements.ts";
import { AIR_ANGULAR, AIR_LINEAR, blendPose, type Doll, readPose } from "./ragdoll-body.ts";
import { leanTurn } from "./post-lean.ts";
import type { PropTumble } from "./prop-tumble.ts";
import { postOf } from "../world/posts.ts";
import { knocksDown } from "../scenes/figure-strike.ts";
import { PropReach } from "./ragdoll-prop-reach.ts";
import { BOX, GroundHold, type GroundTiles } from "./ragdoll-ground.ts";

/** What the props' world needs of their drawing: where one is placed, and all back on their spots. */
export type PropDraw = Pick<PropTumble, "place" | "reset"> & Partial<Pick<PropTumble, "lean" | "leanOf" | "leansTo" | "standUp" | "hide">>;

/** A knocked-out prop as the capture trace has it: its placement index and prefab, its middle (m) and its velocity (m/s). */
export type PropTrace = { index: number; prefab: string; x: number; y: number; z: number; vx: number; vy: number; vz: number };

/**
 * The knockable props (cones, crates, tyre stacks, hay bales) as bodies in the dummies' world (cosmetic, like the purses:
 * `RagdollSystem` owns the world and steps it). A standing one is a fixed body on its spot whose collider is the footprint
 * a car meets (`propColliders`), so a dummy meets it as a car does. Knocked (`knock`), it turns dynamic in its own shape,
 * flies off at the knock's velocity, tumbles, lands and comes to rest on the ground laid under it (`GroundTiles`, the
 * dummies' too), and is drawn where it is (`PropTumble.place`). A knock before Rapier is in, or while the props' ground
 * is not the active one, waits and flies once it is (`here`). Its standing bodies are built on the first step on their
 * ground and go when the ground does. A post (`world/posts.ts`) stands as one of the course's solids, with no body here until it breaks: then it has one, in its
 * own drawn shape at its real length, from the pose it stood at.
 */

/** Per placement: standing on its spot, knocked but not flying yet (no world, or not here), flying or lying where it fell, taken away. */
const STAND = 0;
const DUE = 1;
const OUT = 2;
const GONE = 3;
/** One that stands again is solid after this long (s): as long as `PropTumble.standUp` takes to swing it up. */
const RISE_S = 1.5;
/** A man on his feet needs this much room (m) round his middle. */
const STANDS_CLEAR = 0.5;
/** Friction of a knocked prop's own shape. */
const FRICTION = 0.8;
/**
 * A knocked prop has CCD (its step stops at its first hit, so a fast one meets a wall it would cross in a step) and soft
 * CCD this far ahead (m): contacts it comes within in a step's travel up to this push back before it gets there, so a
 * landing at the props' own 1/120 tips it as one at 1/480 does. Measured, the props alone (headless, square course):
 * - 192 knocks by the race's rule (4 props, cars at 5-60 m/s, 8 headings), tipped past 45 deg: 159 (1/480 without
 *   either: 160; 1/120 without: 129, the crate, cone and hay bale of the tumble tests sliding flat).
 * - 48 knocks at a road wall (30-70 m/s, 0-40 deg off square-on): through it 0 (1/120 without: 9, a cone 0.31 m past the
 *   face at 60 m/s; 1/480 without: 1), over its top 2. A reach of 0.3 sent 14 over it, 1 m a 60 m/s tyre stack 93 m on.
 */
const SOFT_CCD = 0.1;
/** A collider that meets nothing (a standing prop's own shape, a flying prop's footprint). */
const NONE = 0;
/**
 * A knocked prop whose middle has moved under `REST_SPEED` m/s and turned under `REST_SPIN` rad/s over each last step for
 * `REST_FOR` sim s goes to sleep (Rapier's own rule waits 2 s under its thresholds, which JS cannot set). Measured over 192
 * knocks (4 props, cars at 5–60 m/s, 8 headings): the longest such spell after which a prop still fell (balanced on an edge)
 * was 0.117 s; from 0.15 s none sleeps over 1.3 mm above where it comes to rest. A knock is awake 5.45 s instead of 6.91.
 */
const REST_SPEED = 0.1;
const REST_SPIN = 0.1;
const REST_FOR = 0.25;
/** A standing dummy's farthest point from his torso's middle (m): his feet's soles 1.11 m under it, a foot's toe 0.22 m ahead (`PARTS`). */
const DOLL_SPAN = 1.15;

/** Whether somebody whose torso is at (x, y, z) is where piece `c` of a prop would stand; `lies`: his legs reach as far as he is long. */
export function inTheWay(c: PropCollider, x: number, y: number, z: number, lies: boolean): boolean {
  return colliderGap(c, x, z) < (lies ? DOLL_SPAN : STANDS_CLEAR) && y > c.base - STANDS_CLEAR && y < c.top + DOLL_SPAN;
}

function isBlocked(pieces: readonly PropCollider[], dolls: readonly Doll[]): boolean {
  for (let s = 0; s < dolls.length; s++) {
    const d = dolls[s]!;
    if (!d.live) continue;
    for (let k = 0; k < pieces.length; k++) if (inTheWay(pieces[k]!, d.cur[0]!, d.cur[1]!, d.cur[2]!, !d.driven)) return true;
  }
  return false;
}

/** How far out (m) a knocked prop looks at a coming touch of a dummy, the near (m) that counts as on him, and how far (m) past their reaches he must get before it may strike him again: as a loose part's (`LooseProxies`). */
const TOUCH_SEE = 0.15;
const TOUCH_SKIN = 0.005;
const CLEAR_M = 1;
/** A knocked prop moving this fast (m/s) or faster is flying, not settling where it lies: as a loose part's `BLOCK_MPS`. */
const FLYING_MPS = 1;
/**
 * A knocked prop a car's lower box pushes against a static box (a wall or a box solid; the ground is a heightfield) is
 * squeezed when the two pushes oppose: the cosine between them is under `SQUEEZE`. Each push is read from the boxes'
 * geometry, not Rapier's contacts (its callbacks allocate): the way out of that box to the prop's middle, the box within
 * the prop's reach of it. The box has no mass to give, so the prop would go into the static; it lets that car by
 * (`press`) instead. Measured on contact normals, a car's box and a static both touching a knocked cone: 80 run-overs on
 * open ground never under -0.04 (the ground and a box), 75 wall scrapes (a car at 10-30 m/s sweeping a cone lying at a
 * wall's foot) down to -1; at 0, 65 of the 80 run-overs let the car by on the ground's noise.
 */
const SQUEEZE = -0.1;
/**
 * A car moving at least this fast (m/s) carries a knocked prop that stays over its plan (to `CARRY_TOP` m over its box's middle): the box is kinematic, so it shoves a body it
 * cannot shed (a fence section lying broadside, longer than the car is wide) along its front for as long as it drives, or rides it up onto its hood and roof and holds it there
 * (measured, 3 s runs at 14 m/s, a car through a knocked prop: a hoop fence, a bin, a news box, a crate, a cone and a bike rack each ended on or in front of the car, moving
 * with it). It lets the car by after `grace` s of that (`carried`).
 */
const CARRIED_MPS = 2;
/** The highest (m over the car's box's middle) a prop still over the car's plan counts as riding it: a bus's roof. */
const CARRY_TOP = 4;
/** Floats per car in `press`'s car boxes: the lower box's centre height and forward offset in the car's frame, half extents (3). */
export const CAR_BOX = 5;

const _q = new THREE.Quaternion();
const _f = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();
const _v = { x: 0, y: 0, z: 0 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const Y = new THREE.Vector3(0, 1, 0);

/** Where hands have a prop: its middle, its turn, and how far (0 to 1) it is on its way there from where it was taken. */
export type HeldPose = { at: THREE.Vector3; turn: THREE.Quaternion; share: number };

const _held = new THREE.Vector3();
const _lin = new Float64Array(3);
/** The knockable props whose own shape is an upright cylinder about their middle: a tyre stack, and a wheel lying on its face. */
const ROUND: ReadonlySet<string> = new Set([PREFAB.tyreStack, PREFAB.monsterWheel, PREFAB.carWheel]);

/** A broken post nobody hit (a clip's props laid as a keyframe held them) topples off its base at this turn (rad/s). */
const TOPPLE = 1.2;

/** A post's own shapes about its middle (`hy` over its foot): every piece it is drawn in, each weighing by its length as a pole does. */
function postShapes(R: Rapier, p: Placed, pieces: readonly PropCollider[], hy: number): ColliderDesc[] {
  const length = pieces.reduce((sum, c) => sum + c.top - c.base, 0);
  return pieces.map((c) => {
    const area = c.kind === "circle" ? Math.PI * c.r * c.r : 4 * c.hx * c.hz;
    return footprint(R, c, p, hy).setDensity(c.mass / (length * area));
  });
}

/** A knockable prop's own shape about its middle (the middle of its size box), and the shape's volume (m³). Sizes are its prefab's art (`prefabs.ts`). */
function shapes(R: Rapier, p: Placed): { descs: ColliderDesc[]; volume: number } {
  const [w, h, d] = PREFABS[p.prefab].size;
  const hy = (h * p.sy) / 2;
  if (p.prefab === PREFAB.cone) {
    // A 0.4 m square base plate 4 cm thick, then the cone (r 0.165) up to 0.7 m.
    const plate = [0.2 * p.sx, 0.02 * p.sy, 0.2 * p.sz] as const;
    const cone = [0.33 * p.sy, 0.165 * Math.max(p.sx, p.sz)] as const;
    return {
      descs: [R.ColliderDesc.cuboid(...plate).setTranslation(0, 0.02 * p.sy - hy, 0), R.ColliderDesc.cone(...cone).setTranslation(0, 0.37 * p.sy - hy, 0)],
      volume: 8 * plate[0] * plate[1] * plate[2] + (2 * Math.PI * cone[1] * cone[1] * cone[0]) / 3,
    };
  }
  if (ROUND.has(p.prefab)) {
    const r = (w / 2) * Math.max(p.sx, p.sz);
    return { descs: [R.ColliderDesc.cylinder(hy, r)], volume: 2 * Math.PI * r * r * hy };
  }
  return { descs: [R.ColliderDesc.cuboid((w * p.sx) / 2, hy, (d * p.sz) / 2)], volume: w * p.sx * h * p.sy * d * p.sz };
}

/** Piece `c` of placement `p`'s footprint as a collider about the prop's middle (`hy` over its base): what a car and a standing-prop throw meet. */
function footprint(R: Rapier, c: PropCollider, p: Placed, hy: number): ColliderDesc {
  const half = (c.top - c.base) / 2;
  const desc = c.kind === "circle" ? R.ColliderDesc.cylinder(half, c.r) : R.ColliderDesc.cuboid(c.hx, half, c.hz);
  // The piece's offset from the placement, in the yawed frame the body turns in.
  const dx = c.x - p.x;
  const dz = c.z - p.z;
  const cos = detCos(p.yaw);
  const sin = detSin(p.yaw);
  return desc.setTranslation(dx * cos - dz * sin, (c.base + c.top) / 2 - p.y - hy, dx * sin + dz * cos).setDensity(0);
}

/**
 * `press`'s scratch, typed arrays so no double crosses a call or lands in an object's field (either can box it): a point
 * (`_in`), a rotation (`_turn`, xyzw), a box's half extents and the prop's reach (`_box`), and the answers (`_rotated`,
 * `_way`).
 */
const _in = new Float64Array(3);
const _turn = new Float64Array(4);
const _box = new Float64Array(4);
const _rotated = new Float64Array(3);
const _way = new Float64Array(3);
const _carWay = new Float64Array(3);

/**
 * Is `_rotated`, a point in a box's frame, within the reach `_box[3]` of the box (half extents `_box[0..2]`)? Then `_way`
 * holds the unit way out of the box to it: straight from the box's nearest point, or through its nearest face from inside.
 */
function wayOut(): boolean {
  const px = _rotated[0]!;
  const py = _rotated[1]!;
  const pz = _rotated[2]!;
  const ex = Math.abs(px) - _box[0]!;
  const ey = Math.abs(py) - _box[1]!;
  const ez = Math.abs(pz) - _box[2]!;
  const ox = ex > 0 ? ex : 0;
  const oy = ey > 0 ? ey : 0;
  const oz = ez > 0 ? ez : 0;
  const d2 = ox * ox + oy * oy + oz * oz;
  const r = _box[3]!;
  if (d2 > r * r) return false;
  if (d2 > 0) {
    const d = Math.sqrt(d2);
    _way[0] = px < 0 ? -ox / d : ox / d;
    _way[1] = py < 0 ? -oy / d : oy / d;
    _way[2] = pz < 0 ? -oz / d : oz / d;
    return true;
  }
  const inX = ex >= ey && ex >= ez;
  const inY = !inX && ey >= ez;
  _way[0] = inX ? (px < 0 ? -1 : 1) : 0;
  _way[1] = inY ? (py < 0 ? -1 : 1) : 0;
  _way[2] = !inX && !inY ? (pz < 0 ? -1 : 1) : 0;
  return true;
}

/** Is `_rotated`, a prop's middle in a car's box frame, over the box's plan (to its reach `_box[3]` past it) and no higher than `CARRY_TOP`? */
function overCar(): boolean {
  return Math.abs(_rotated[0]!) <= _box[0]! + _box[3]! && Math.abs(_rotated[2]!) <= _box[2]! + _box[3]! && _rotated[1]! <= CARRY_TOP && _rotated[1]! >= -_box[1]! - _box[3]!;
}

/** Is (x, y, z), a point in a box's frame, inside the box (half extents `_box[0..2]`)? */
function inBox(x: number, y: number, z: number): boolean {
  return Math.abs(x) <= _box[0]! && Math.abs(y) <= _box[1]! && Math.abs(z) <= _box[2]!;
}

/** `_in` turned by `_turn` (`inverse`: by its inverse), into `_rotated`. */
function rotate(inverse: boolean): void {
  const qx = inverse ? -_turn[0]! : _turn[0]!;
  const qy = inverse ? -_turn[1]! : _turn[1]!;
  const qz = inverse ? -_turn[2]! : _turn[2]!;
  const qw = _turn[3]!;
  const x = _in[0]!;
  const y = _in[1]!;
  const z = _in[2]!;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  _rotated[0] = x + qw * tx + (qy * tz - qz * ty);
  _rotated[1] = y + qw * ty + (qz * tx - qx * tz);
  _rotated[2] = z + qw * tz + (qx * ty - qy * tx);
}

export class PropBodies {
  /** Knocked props flying or lying: `out[0 … count)`, placement indices. */
  count = 0;
  private R: Rapier | null = null;
  private world: World | null = null;
  private placed: readonly Placed[] = [];
  private draw: PropDraw | null = null;
  /** Where the props that lie as another world left them (`lay`) go once they are out here. */
  private readonly laid = new Map<number, Float32Array>();
  /** The props that stand again and that nobody meets yet: for how long (s) each has stood, and its pieces. */
  private readonly rising = new Map<number, { stood: number; pieces: readonly PropCollider[] }>();
  /** The standing bodies are in the world. */
  private built = false;
  /** Per placement (null: not knockable): its body, its footprint colliders (one per piece of its prefab's collider), its own shape's colliders. */
  private bodies: (RigidBody | null)[] = [];
  private feet: Collider[][] = [];
  private own: Collider[][] = [];
  /**
   * Per placement: `STAND`/`DUE`/`OUT`/`GONE`, the knock's velocity (3), the car it lets by (-1: none): the one that knocked it,
   * for `grace` s, or one squeezing it (`press`, `held`) while that car's box still covers it (`covers`, set by `press`
   * each frame and cleared by `advance`); sim s since its knock, half its height (m).
   */
  private state = new Uint8Array(0);
  /** Per placement: 1 for a knockable prop, whose standing body `inWorld` makes and takes. */
  private knockable = new Uint8Array(0);
  /** Per placement: 1 for a post, how high (m) over its foot it was hit (-1: unknown), and the lean (rad, plan) it broke from. */
  private posts = new Uint8Array(0);
  private hitAt = new Float32Array(0);
  private leant = new Float32Array(0);
  private kick = new Float32Array(0);
  private by = new Int16Array(0);
  private held = new Uint8Array(0);
  private covers = new Uint8Array(0);
  private age = new Float32Array(0);
  private half = new Float32Array(0);
  private out = new Int32Array(0);
  /** Per placement: a bit per pool slot, the dummies it has struck and that are not clear of it yet (`strikeDolls`). */
  private met = new Uint32Array(0);
  /** Pose (position xyz of the middle, rotation xyzw) after the step before the last and after the last; `drawn`: drawn at rest since it slept. */
  private prev = new Float32Array(0);
  private cur = new Float32Array(0);
  private drawn = new Uint8Array(0);
  /** Per placement: its pose read since it fell asleep (`capture` reads it again once it wakes), m/s its middle moved over the last step (0 asleep), m/s the farthest of its own shape can move (its middle's speed plus its turn times its reach; 0 asleep), sim s it has been at rest (`REST_FOR`), and its reach: the farthest of its own shape from its middle (m). */
  private settled = new Uint8Array(0);
  private speed = new Float32Array(0);
  private sweep = new Float32Array(0);
  private still = new Float32Array(0);
  private reach = new Float32Array(0);
  /** Per placement: the car that has been carrying it (-1: none) and for how long (sim s). */
  private carryBy = new Int16Array(0);
  private carry = new Float32Array(0);
  /** The ground laid under each prop that has flown this run, by placement. */
  private readonly under = new Map<number, GroundHold>();
  /** Per placement: 1 while it is in somebody's hands (`hold`), and its pose (as `cur`) when they closed on it. */
  private inHand = new Uint8Array(0);
  private liftedFrom = new Float32Array(0);
  /** Which standing bodies are in the world (`PropReach`). */
  private readonly gated = new PropReach();
  private gatingOn = false;
  private readonly groups: (car: number) => number;
  private readonly footGroups: number;
  private readonly grace: number;
  private readonly bumperLo: number;
  private readonly bumperHi: number;
  private readonly tiles: GroundTiles;
  private readonly holdGround: (hold: GroundHold, x: number, z: number) => void;

  /**
   * `groups(car)`: a knocked prop's collision groups, ignoring car `car` (-1: none) for `grace` sim s after its knock (it
   * starts in the car that knocked it) or while a car squeezing it covers it (`press`); `footGroups`: a standing one's.
   * `bumperLo`/`bumperHi`: the band (m above the ground) a car's front meets a prop over. `tiles`: the ground, walls and solids of the
   * props' scene, laid round (x, z) by `holdGround(hold, x, z)`.
   */
  constructor(groups: (car: number) => number, footGroups: number, grace: number, bumperLo: number, bumperHi: number, tiles: GroundTiles, holdGround: (hold: GroundHold, x: number, z: number) => void) {
    this.groups = groups;
    this.footGroups = footGroups;
    this.grace = grace;
    this.bumperLo = bumperLo;
    this.bumperHi = bumperHi;
    this.tiles = tiles;
    this.holdGround = holdGround;
  }

  /** Rapier is in. */
  load(R: Rapier, world: World): void {
    this.R = R;
    this.world = world;
  }

  /** A scene's placements (`placed`), drawn by `draw` (null headless): every prop stands, none built yet. */
  set(placed: readonly Placed[], draw: PropDraw | null): void {
    this.unbuild();
    this.laid.clear();
    this.rising.clear();
    this.count = 0;
    const n = placed.length;
    this.placed = placed;
    this.draw = draw;
    draw?.reset();
    this.bodies = Array.from({ length: n }, () => null);
    this.feet = Array.from({ length: n }, () => []);
    this.own = Array.from({ length: n }, () => []);
    this.state = new Uint8Array(n);
    this.inHand = new Uint8Array(n);
    this.liftedFrom = new Float32Array(n * 7);
    this.knockable = Uint8Array.from(placed, (p) => (PREFABS[p.prefab].body === "knock" ? 1 : 0));
    this.posts = Uint8Array.from(placed, (p) => (postOf(p.prefab, p.style) === undefined ? 0 : 1));
    this.hitAt = new Float32Array(n).fill(-1);
    this.leant = new Float32Array(n * 2);
    this.kick = new Float32Array(n * 3);
    this.by = new Int16Array(n);
    this.held = new Uint8Array(n);
    this.covers = new Uint8Array(n);
    this.age = new Float32Array(n);
    this.half = new Float32Array(n);
    this.out = new Int32Array(n);
    this.prev = new Float32Array(n * 7);
    this.cur = new Float32Array(n * 7);
    this.drawn = new Uint8Array(n);
    this.met = new Uint32Array(n);
    this.settled = new Uint8Array(n);
    this.speed = new Float32Array(n);
    this.sweep = new Float32Array(n);
    this.still = new Float32Array(n);
    this.reach = new Float32Array(n);
    this.carryBy = new Int16Array(n).fill(-1);
    this.carry = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = placed[i]!;
      const [w, h, d] = PREFABS[p.prefab].size;
      const m = Math.max(p.sx, p.sz);
      this.half[i] = (h * p.sy) / 2;
      // Its own shape (`shapes`) lies inside its size box widened to its larger plan scale.
      this.reach[i] = hypot3(w * m, h * p.sy, d * m) / 2;
    }
  }

  /** Every prop back standing on its spot (a new run). */
  clear(): void {
    this.inHand.fill(0);
    this.laid.clear();
    for (let i = 0; i < this.state.length; i++) {
      if (this.state[i] === STAND) continue;
      this.state[i] = STAND;
      this.stand(i);
    }
    this.count = 0;
    if (this.built) this.gated.restore(this);
    this.dropGround();
    this.draw?.reset();
  }

  /**
   * Whether the props' ground is the active one (each frame, before a step): there, the standing bodies are built and every
   * knock waiting flies; away, the bodies go and every prop stands again.
   */
  here(on: boolean): void {
    if (!on) {
      if (this.built) {
        this.unbuild();
        this.state.fill(STAND);
        this.rising.clear();
        this.count = 0;
        this.draw?.reset();
      }
      return;
    }
    if (!this.world || this.built) return;
    this.build();
    for (let i = 0; i < this.placed.length; i++) if (this.state[i] === DUE) this.fly(i);
  }

  /** Whether placement `i` is a post: one of the course's solids until it breaks. */
  isPost(i: number): boolean {
    return this.posts[i] === 1;
  }

  /** Knockable prop or broken post `i` (`at`, `leanX`, `leanZ`: `RagdollThrower.knockProp`) knocked by car `car` (-1: none) at (vx, vy, vz) m/s: it flies now, or once its world is here; one already out takes the new velocity where it is. */
  knock(i: number, car: number, vx: number, vy: number, vz: number, at = -1, leanX = 0, leanZ = 0): void {
    if ((this.knockable[i] !== 1 && this.posts[i] !== 1) || this.state[i] === GONE) return;
    this.rising.delete(i);
    this.hitAt[i] = at;
    this.leant[i * 2] = leanX;
    this.leant[i * 2 + 1] = leanZ;
    this.kick[i * 3] = vx;
    this.kick[i * 3 + 1] = vy;
    this.kick[i * 3 + 2] = vz;
    this.by[i] = car;
    this.held[i] = 0;
    if (this.state[i] === STAND) this.state[i] = DUE;
    if (this.built) this.fly(i);
  }

  /** Prop or broken post `i` stands on its spot again, whatever it did since; nobody meets it yet (`harden`). */
  mend(i: number): void {
    if (this.state[i] === STAND) return;
    this.pull(i);
    this.state[i] = STAND;
    this.rising.set(i, { stood: 0, pieces: propColliders([this.placed[i]!]) });
    this.stand(i);
  }

  /** Prop or broken post `i` is taken away: it lies nowhere, and nothing knocks, holds or ties it until `mend`. */
  takeAway(i: number): void {
    if (this.state[i] === GONE) return;
    this.pull(i);
    this.rising.delete(i);
    this.state[i] = GONE;
    this.stand(i);
  }

  /** Once a frame, `dt` s: one that stands again is solid once it has swung up and nobody of `dolls` is in its way, since a solid throws out whoever is in it. */
  harden(dolls: readonly Doll[], dt: number): void {
    if (this.rising.size === 0) return;
    for (const [i, rise] of this.rising) {
      rise.stood += dt;
      if (rise.stood < RISE_S || isBlocked(rise.pieces, dolls)) continue;
      this.rising.delete(i);
      if (this.posts[i] === 1) this.tiles.mendPost(i);
      else this.stand(i);
    }
  }

  /** Prop `i` flies and lies no more, and is in nobody's hands. */
  private pull(i: number): void {
    this.inHand[i] = 0;
    this.laid.delete(i);
    const hold = this.under.get(i);
    if (hold !== undefined) this.tiles.drop(hold);
    this.under.delete(i);
    const at = this.out.subarray(0, this.count).indexOf(i);
    if (at < 0) return;
    this.out.copyWithin(at, at + 1, this.count);
    this.count--;
  }

  /** Prop or broken post `i` lies where `pose` (its foot x, y, z in m, then its turn) has it, knocked there in another world: once its world is here. */
  lay(i: number, pose: Float32Array): void {
    this.laid.set(i, pose);
    this.knock(i, -1, 0, 0, 0);
  }

  /**
   * Knockable prop `i` thrown by a hand, no car's: its middle put at `at`, flying at (vx, vy, vz) m/s from wherever it stood or
   * lay. False while its bodies are not built (no Rapier yet, or its scene's ground is not the active one).
   */
  throwFrom(i: number, at: THREE.Vector3, vx: number, vy: number, vz: number): boolean {
    if (!this.built || this.knockable[i] !== 1) return false;
    this.inWorld(i, true);
    this.gated.wake(i);
    const body = this.bodies[i]!;
    body.setTranslation(at, false);
    if (this.state[i] === OUT) {
      const o = i * 7;
      readPose(body, this.cur, o);
      for (let k = o; k < o + 7; k++) this.prev[k] = this.cur[k]!;
    }
    this.met[i] = 0;
    this.knock(i, -1, vx, vy, vz);
    return true;
  }

  /** Knockable prop `i` is in somebody's hands, meeting nothing, as `held` says. Called and drawn each frame, after the dummies are posed. False while its bodies are not built. */
  hold(i: number, held: HeldPose): boolean {
    if (!this.built || this.knockable[i] !== 1 || this.state[i] === GONE) return false;
    const o = i * 7;
    const from = this.liftedFrom;
    if (this.inHand[i] === 0) {
      if (this.state[i] !== OUT) this.knock(i, -1, 0, 0, 0);
      readPose(this.bodies[i]!, from, o);
      this.inHand[i] = 1;
      this.bodies[i]!.setBodyType(this.R!.RigidBodyType.KinematicPositionBased, false);
      this.regroup(i, -1);
    }
    _held.set(from[o]!, from[o + 1]!, from[o + 2]!).lerp(held.at, held.share);
    _q.set(from[o + 3]!, from[o + 4]!, from[o + 5]!, from[o + 6]!).slerp(held.turn, held.share);
    this.cur[o] = _held.x;
    this.cur[o + 1] = _held.y;
    this.cur[o + 2] = _held.z;
    this.cur[o + 3] = _q.x;
    this.cur[o + 4] = _q.y;
    this.cur[o + 5] = _q.z;
    this.cur[o + 6] = _q.w;
    // Both poses are this one: it has no speed of its own, so it strikes nobody and falls asleep where the hands move it.
    for (let k = o; k < o + 7; k++) this.prev[k] = this.cur[k]!;
    const body = this.bodies[i]!;
    body.setTranslation(_held, false);
    body.setRotation(_q, false);
    this.drawn[i] = 0;
    this.draw?.place(i, _b.copy(Y).applyQuaternion(_q).multiplyScalar(-this.half[i]!).add(_held), _q);
    return true;
  }

  /** The hands let go of prop `i` at (vx, vy, vz) m/s; it strikes the dummy in pool slot `slot` (-1: nobody's), whose they were, only once it has been clear of him (`strikeDolls`). */
  letGo(i: number, slot: number, vx: number, vy: number, vz: number): void {
    if (this.inHand[i] !== 1) return;
    this.inHand[i] = 0;
    this.bodies[i]!.setBodyType(this.R!.RigidBodyType.Dynamic, true);
    this.knock(i, -1, vx, vy, vz);
    this.met[i] = slot < 0 ? 0 : 1 << slot;
  }

  /** Prop `i`'s middle and turn into `pose` while it lies still off its spot, in nobody's hands; else false. */
  rests(i: number, pose: Float32Array): boolean {
    if (this.state[i] !== OUT || this.inHand[i] === 1 || !this.bodies[i]!.isSleeping()) return false;
    for (let k = 0; k < 7; k++) pose[k] = this.cur[i * 7 + k]!;
    return true;
  }

  /** Half the height (m) of prop `i` as it stands. */
  halfHeight(i: number): number {
    return this.half[i]!;
  }

  /**
   * Grace, rest and ground, once a frame after its steps (`dt` sim s; `step`: the world's step between the last two
   * captures). A prop's motion is its pose over the last step (`prev` to `cur`; Rapier's velocity getters allocate): at
   * rest for `REST_FOR` it goes to sleep.
   */
  advance(dt: number, step: number): void {
    const c = this.cur;
    const p = this.prev;
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      this.age[i] = this.age[i]! + dt;
      if (this.by[i]! >= 0 && this.age[i]! >= this.grace && !(this.held[i] && this.covers[i])) {
        this.by[i] = -1;
        this.held[i] = 0;
        this.regroup(i, -1);
      }
      this.covers[i] = 0;
      const body = this.bodies[i]!;
      if (body.isSleeping()) {
        this.speed[i] = 0;
        this.sweep[i] = 0;
        this.still[i] = 0;
        continue;
      }
      const o = i * 7;
      const vx = (c[o]! - p[o]!) / step;
      const vy = (c[o + 1]! - p[o + 1]!) / step;
      const vz = (c[o + 2]! - p[o + 2]!) / step;
      this.speed[i] = hypot3(vx, vy, vz);
      // Its turn over the step: twice the vector part of conj(prev)·cur (the acos of their dot is float32 noise near 1).
      const ex = p[o + 6]! * c[o + 3]! - c[o + 6]! * p[o + 3]! - (p[o + 4]! * c[o + 5]! - p[o + 5]! * c[o + 4]!);
      const ey = p[o + 6]! * c[o + 4]! - c[o + 6]! * p[o + 4]! - (p[o + 5]! * c[o + 3]! - p[o + 3]! * c[o + 5]!);
      const ez = p[o + 6]! * c[o + 5]! - c[o + 6]! * p[o + 5]! - (p[o + 3]! * c[o + 4]! - p[o + 4]! * c[o + 3]!);
      const spin = (2 * hypot3(ex, ey, ez)) / step;
      this.sweep[i] = this.speed[i]! + spin * this.reach[i]!;
      this.still[i] = this.speed[i]! < REST_SPEED && spin < REST_SPIN ? this.still[i]! + dt : 0;
      this.holdGround(this.under.get(i)!, c[o]!, c[o + 2]!);
      if (this.still[i]! < REST_FOR) continue;
      // `cur` is its pose now: nothing steps between the capture and here.
      body.sleep();
      this.settled[i] = 1;
    }
  }

  /**
   * Car `car`'s lower box this frame, before its steps (its pose `at`/`turn`; the box from `boxes`, `CAR_BOX` floats per
   * car: its centre's height and its offset forward in the car's frame, then its half extents): a knocked prop within its
   * reach of the box and of a static box round it, the ways out of the two opposing (`SQUEEZE`), or swallowed by it (its middle
   * inside the box where it stood a frame's travel, `vel`·`dt`, back and inside it now, the ground within its reach: the box reaches
   * `UNDER` the car, so the ground closes it below, and the box carries it along), lets the car by while
   * the box covers it (`held`, `covers`); one that lets the car by already is marked covered. The box is kinematic, so it
   * would drive the prop into the static; the props are cosmetic, so the car is the one that gives and passes over it.
   * Arithmetic on poses already read: no allocation.
   */
  press(car: number, at: THREE.Vector3, turn: THREE.Quaternion, vel: THREE.Vector3, dt: number, boxes: Float64Array): void {
    const c = this.cur;
    const cb = car * CAR_BOX;
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      const o = i * 7;
      _turn[0] = turn.x;
      _turn[1] = turn.y;
      _turn[2] = turn.z;
      _turn[3] = turn.w;
      _in[0] = c[o]! - at.x;
      _in[1] = c[o + 1]! - at.y;
      _in[2] = c[o + 2]! - at.z;
      rotate(true);
      _rotated[1] = _rotated[1]! - boxes[cb]!;
      _rotated[2] = _rotated[2]! - boxes[cb + 1]!;
      _box[0] = boxes[cb + 2]!;
      _box[1] = boxes[cb + 3]!;
      _box[2] = boxes[cb + 4]!;
      _box[3] = this.reach[i]!;
      const near = wayOut();
      const over = overCar();
      if (this.by[i] === car) {
        if (near || (over && this.held[i])) this.covers[i] = 1;
        continue;
      }
      if (this.carried(i, car, vel, dt, over)) {
        this.drop(i);
        this.letBy(i, car);
        continue;
      }
      if (!near) continue;
      if (inBox(_rotated[0]!, _rotated[1]!, _rotated[2]!) && c[o + 1]! - activeGround().heightAt(c[o]!, c[o + 2]!, c[o + 1]!) <= this.reach[i]!) {
        const x = _rotated[0]!;
        const y = _rotated[1]!;
        const z = _rotated[2]!;
        _in[0] = vel.x * dt;
        _in[1] = vel.y * dt;
        _in[2] = vel.z * dt;
        rotate(true);
        if (inBox(x + _rotated[0]!, y + _rotated[1]!, z + _rotated[2]!)) {
          this.letBy(i, car);
          continue;
        }
      }
      // The car's way out, in the world.
      _in.set(_way);
      rotate(false);
      _carWay.set(_rotated);
      const hold = this.under.get(i)!;
      let statics = this.tiles.boxes(hold, 0);
      for (let nth = 1; statics !== null; nth++) {
        if (this.squeezed(i, statics)) {
          this.letBy(i, car);
          break;
        }
        statics = this.tiles.boxes(hold, nth);
      }
    }
  }

  /** Whether one of the boxes `statics` within prop `i`'s reach pushes it back against a car's way out (`_carWay`). */
  private squeezed(i: number, statics: Float64Array): boolean {
    const c = this.cur;
    const o = i * 7;
    for (let b = 0; b < statics.length; b += BOX) {
      _turn[0] = statics[b + 3]!;
      _turn[1] = statics[b + 4]!;
      _turn[2] = statics[b + 5]!;
      _turn[3] = statics[b + 6]!;
      _in[0] = c[o]! - statics[b]!;
      _in[1] = c[o + 1]! - statics[b + 1]!;
      _in[2] = c[o + 2]! - statics[b + 2]!;
      rotate(true);
      _box[0] = statics[b + 7]!;
      _box[1] = statics[b + 8]!;
      _box[2] = statics[b + 9]!;
      if (!wayOut()) continue;
      _in.set(_way);
      rotate(false);
      if (_rotated[0]! * _carWay[0]! + _rotated[1]! * _carWay[1]! + _rotated[2]! * _carWay[2]! < SQUEEZE) return true;
    }
    return false;
  }

  /**
   * Whether car `car` (moving at `vel`) has carried prop `i` along for `grace` s, counting `dt` more: it moves at least `CARRIED_MPS` and the prop stays `over` its plan.
   * A throw's (`by`) and a squeeze's (`held`) are the car's first moment with the prop; this is the whole way it drives, so it lets the car by.
   */
  private carried(i: number, car: number, vel: THREE.Vector3, dt: number, over: boolean): boolean {
    if (!over || hypot2(vel.x, vel.z) < CARRIED_MPS) {
      if (this.carryBy[i] === car) this.carry[i] = 0;
      return false;
    }
    if (this.carryBy[i] !== car) {
      this.carryBy[i] = car;
      this.carry[i] = 0;
    }
    this.carry[i] = this.carry[i]! + dt;
    return this.carry[i]! >= this.grace;
  }

  /** Prop `i` stops over the ground (its fall goes on): the car that has carried it at its speed drives on out of it instead of taking it along inside its body. The read allocates, once a carry. */
  private drop(i: number): void {
    const body = this.bodies[i]!;
    _v.x = 0;
    _v.y = body.linvel().y;
    _v.z = 0;
    body.setLinvel(_v, true);
  }

  /** Prop `i` lets car `car` by while that car's box covers it (`press`). */
  private letBy(i: number, car: number): void {
    this.carry[i] = 0;
    this.by[i] = car;
    this.held[i] = 1;
    this.covers[i] = 1;
    this.regroup(i, car);
  }

  /** Whether the standing bodies are kept in the world only near a moving body (`PropReach`); off, every one is in. A phone in the open world turns it on. */
  gating(on: boolean): void {
    if (on === this.gatingOn) return;
    this.gatingOn = on;
    if (!on && this.built) this.gated.restore(this);
  }

  /** Before a frame's steps: the standing bodies in the world are the ones a moving body is near. */
  gate(): void {
    if (this.built && this.gatingOn) this.gated.tend(this.world!, this, this.knockable, this.state, STAND, this.placed);
  }

  /** The camera's sweep from (`ax`, `az`) to (`bx`, `bz`) this frame: the standing props near it are in the world from the next frame's steps, before its next sweep is cast. */
  watch(ax: number, az: number, bx: number, bz: number): void {
    if (this.gatingOn) this.gated.watch(ax, az, bx, bz);
  }

  /** Is every knocked prop asleep? */
  asleep(): boolean {
    for (let k = 0; k < this.count; k++) if (!this.bodies[this.out[k]!]!.isSleeping()) return false;
    return true;
  }

  /** Can the farthest point of any knocked prop's own shape move faster than `v` m/s (as last stepped)? */
  faster(v: number): boolean {
    for (let k = 0; k < this.count; k++) if (this.sweep[this.out[k]!]! > v) return true;
    return false;
  }

  /**
   * Can a body at `p`, reaching `r` m from there and moving at `v` m/s, touch a knocked prop within `dt` s? Only nearer
   * than both their reaches plus how far both travel in that time (each prop as last stepped).
   */
  touches(p: THREE.Vector3, r: number, v: number, dt: number): boolean {
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      const o = i * 7;
      const dx = this.cur[o]! - p.x;
      const dy = this.cur[o + 1]! - p.y;
      const dz = this.cur[o + 2]! - p.z;
      const reach = r + this.reach[i]! + (v + this.speed[i]!) * dt;
      if (dx * dx + dy * dy + dz * dz < reach * reach) return true;
    }
    return false;
  }

  /** Prop `i`'s middle after the last step into `p`, and its velocity into `v`; false while it is not knocked out. */
  centre(i: number, p: THREE.Vector3, v: THREE.Vector3): boolean {
    if (this.state[i] !== OUT) return false;
    const o = i * 7;
    p.set(this.cur[o]!, this.cur[o + 1]!, this.cur[o + 2]!);
    readLinvel(this.bodies[i]!, _lin, 0);
    v.fromArray(_lin);
    return true;
  }

  /** The props knocked out now, for the capture trace: placement index, prefab, middle (m) after the last step and velocity (m/s). */
  outNow(): PropTrace[] {
    const rows: PropTrace[] = [];
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      this.centre(i, _p, _b);
      rows.push({ index: i, prefab: this.placed[i]!.prefab, x: _p.x, y: _p.y, z: _p.z, vx: _b.x, vy: _b.y, vz: _b.z });
    }
    return rows;
  }

  /** Is a knocked prop flying (`FLYING_MPS`) within `r` m of `p`, plus its reach and how far it travels in `dt` s (as last stepped)? */
  flyingNear(p: THREE.Vector3, r: number, dt: number): boolean {
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      if (this.speed[i]! < FLYING_MPS) continue;
      const o = i * 7;
      const reach = r + this.reach[i]! + this.speed[i]! * dt;
      if (hypot3(this.cur[o]! - p.x, this.cur[o + 1]! - p.y, this.cur[o + 2]! - p.z) < reach) return true;
    }
    return false;
  }

  /**
   * Before a step of `step` s: a knocked prop about to touch a dummy his walker holds up (`driven`) strikes him once by the one law,
   * `knocksDown` at its mass and its closing speed along the contact normal, and `knock(slot)` lets him go limp; Rapier gives the
   * push. A held walker soaks a prop's push up otherwise, as a loose part's (`LooseProxies.strike`). It may strike him again once
   * his torso is `CLEAR_M` past their reaches.
   */
  strikeDolls(dolls: readonly Doll[], step: number, knock: (slot: number) => void): void {
    const c = this.cur;
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      const o = i * 7;
      for (let s = 0; s < dolls.length; s++) {
        const d = dolls[s]!;
        const bit = 1 << s;
        const gap = hypot3(d.cur[0]! - c[o]!, d.cur[1]! - c[o + 1]!, d.cur[2]! - c[o + 2]!) - this.reach[i]! - DOLL_SPAN;
        if ((this.met[i]! & bit) !== 0) {
          if (!d.live || gap > CLEAR_M) this.met[i] = this.met[i]! & ~bit;
          continue;
        }
        if (!d.live || !d.driven || this.speed[i] === 0 || gap > this.speed[i]! * step + TOUCH_SEE) continue;
        const closing = this.closingOn(i, d, step);
        if (Number.isNaN(closing)) continue;
        this.met[i] = this.met[i]! | bit;
        if (knocksDown(this.bodies[i]!.mass(), closing, d.size)) knock(s);
      }
    }
  }

  /** Prop `i`'s closing speed (m/s, along the contact normal) on the first part of `d` it touches within this step of `step` s; NaN: none. Reads its velocity (a Rapier getter that allocates) only once it is near. */
  private closingOn(i: number, d: Doll, step: number): number {
    const v = this.bodies[i]!.linvel();
    for (const own of this.own[i]!) {
      for (const part of d.bodies) {
        const hit = own.contactCollider(part.collider(0), TOUCH_SEE);
        if (hit === null) continue;
        const n = hit.normal1;
        const closing = v.x * n.x + v.y * n.y + v.z * n.z;
        if (hit.distance <= Math.max(0, closing) * step + TOUCH_SKIN) return closing;
      }
    }
    return NaN;
  }

  /** Knockable prop `i` as a body a rope can tie: one still standing is knocked loose where it is (no velocity, no car's); null for a prop that is not knockable (a post still standing is a solid) or whose world is not here. */
  take(i: number): RigidBody | null {
    if (this.knockable[i] !== 1 && !(this.posts[i] === 1 && this.state[i] !== STAND)) return null;
    if (this.state[i] === STAND) this.knock(i, -1, 0, 0, 0);
    return this.state[i] === OUT ? this.bodies[i]! : null;
  }

  /** The farthest (m) a point of prop `i`'s own shape lies from its middle. */
  reachOf(i: number): number {
    return this.reach[i]!;
  }

  /** Poses after the last step (`cur`) or the one before it, for `pose`'s blend; a sleeping prop's only until it has been read asleep. */
  capture(cur: boolean): void {
    const into = cur ? this.cur : this.prev;
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      const body = this.bodies[i]!;
      const asleep = body.isSleeping();
      if (asleep && this.settled[i]) continue;
      readPose(body, into, i * 7);
      if (cur) this.settled[i] = asleep ? 1 : 0;
    }
  }

  /** Draws every knocked prop `alpha` (0–1) of the way from its pose before the last step to its pose after; one at rest only once. */
  pose(alpha: number): void {
    const draw = this.draw;
    if (!draw) return;
    for (let k = 0; k < this.count; k++) {
      const i = this.out[k]!;
      const asleep = this.bodies[i]!.isSleeping();
      if (asleep && this.drawn[i]) continue;
      this.drawn[i] = asleep ? 1 : 0;
      blendPose(this.prev, this.cur, i * 7, alpha, _p, _q);
      // The art stands on its base: half its height down its own up axis from the middle.
      draw.place(i, _b.copy(Y).applyQuaternion(_q).multiplyScalar(-this.half[i]!).add(_p), _q);
    }
  }

  /** Every body and the ground under them out of the world. */
  dispose(): void {
    this.unbuild();
  }

  /** The standing bodies: each knockable placement fixed on its spot in its footprint, its own shape there but meeting nothing. */
  private build(): void {
    this.gated.reset(this.placed.length);
    for (let i = 0; i < this.placed.length; i++) if (this.knockable[i] === 1) this.make(i);
    this.built = true;
  }

  /** Standing prop `i`'s fixed body, its footprint and its own shape, made and on its spot. */
  private make(i: number): void {
    const R = this.R!;
    const world = this.world!;
    const p = this.placed[i]!;
    const pieces = propColliders([p]);
    const post = this.posts[i] === 1;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setLinearDamping(AIR_LINEAR).setAngularDamping(AIR_ANGULAR).setSoftCcdPrediction(SOFT_CCD).setCcdEnabled(true));
    this.bodies[i] = body;
    this.feet[i] = (post ? [] : pieces).map((c) => world.createCollider(footprint(R, c, p, this.half[i]!).setCollisionGroups(this.footGroups), body));
    const { descs, volume } = post ? { descs: postShapes(R, p, pieces, this.half[i]!), volume: 0 } : shapes(R, p);
    this.own[i] = descs.map((d) => world.createCollider((post ? d : d.setDensity(pieces[0]!.mass / volume)).setFriction(FRICTION).setRestitution(0).setCollisionGroups(NONE), body));
    if (post) this.seat(i, body);
    else this.stand(i);
  }

  /** Standing prop `i` in the world (made) or out of it (taken): Rapier panics in a step after a body is disabled, so a far prop is taken out and made again. */
  inWorld(i: number, on: boolean): void {
    if (on) {
      if (this.bodies[i] === null) this.make(i);
      return;
    }
    const body = this.bodies[i];
    if (!body) return;
    this.world!.removeRigidBody(body);
    this.bodies[i] = null;
    this.feet[i] = [];
    this.own[i] = [];
  }

  private unbuild(): void {
    this.inHand.fill(0);
    this.dropGround();
    if (!this.built) return;
    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      if (body) this.world!.removeRigidBody(body);
      this.bodies[i] = null;
      this.feet[i] = [];
      this.own[i] = [];
    }
    this.built = false;
  }

  /** Prop `i` fixed on its spot, standing (one taken away or still `rising` meets nothing there); a post, a solid of the course again, has no body there. */
  private stand(i: number): void {
    if (this.posts[i] === 1) {
      this.inWorld(i, false);
      return;
    }
    const body = this.bodies[i];
    if (!body) return;
    this.leant.fill(0, i * 2, i * 2 + 2);
    this.seat(i, body);
    const groups = this.state[i] === GONE || this.rising.has(i) ? NONE : this.footGroups;
    for (const f of this.feet[i]!) f.setCollisionGroups(groups);
    for (const c of this.own[i]!) c.setCollisionGroups(NONE);
  }

  /** `body` as prop `i` stands, fixed, a post by the lean it had. */
  private seat(i: number, body: RigidBody): void {
    const p = this.placed[i]!;
    body.setBodyType(this.R!.RigidBodyType.Fixed, false);
    leanTurn(this.leant[i * 2]!, this.leant[i * 2 + 1]!, _f);
    _p.set(0, this.half[i]!, 0).applyQuaternion(_f);
    _v.x = p.x + _p.x;
    _v.y = p.y + _p.y;
    _v.z = p.z + _p.z;
    body.setTranslation(_v, false);
    _q.setFromAxisAngle(Y, p.yaw).premultiply(_f);
    _rot.x = _q.x;
    _rot.y = _q.y;
    _rot.z = _q.z;
    _rot.w = _q.w;
    body.setRotation(_rot, false);
  }

  /** Prop `i` flies from where it is at its knock's velocity (as a car's bumper drives it, `spin`), clear of the car that knocked it for `grace`. */
  private fly(i: number): void {
    this.inWorld(i, true);
    this.gated.wake(i);
    const body = this.bodies[i]!;
    let vx = this.kick[i * 3]!;
    const vy = this.kick[i * 3 + 1]!;
    let vz = this.kick[i * 3 + 2]!;
    if (this.state[i] !== OUT) {
      body.setBodyType(this.R!.RigidBodyType.Dynamic, false);
      for (const f of this.feet[i]!) f.setCollisionGroups(NONE);
      this.out[this.count++] = i;
      this.state[i] = OUT;
      readPose(body, this.cur, i * 7);
      this.prev.set(this.cur.subarray(i * 7, i * 7 + 7), i * 7);
      _v.x = _v.y = _v.z = 0;
      const keep = this.by[i]! >= 0 || this.hitAt[i]! >= 0 ? this.spin(body, i, vx, vy, vz) : 1;
      if (this.posts[i] === 1 && this.hitAt[i]! < 0) this.topple(i);
      body.setAngvel(_v, false);
      vx *= keep;
      vz *= keep;
    } else if (this.by[i]! < 0) {
      _v.x = _v.y = _v.z = 0;
      body.setAngvel(_v, false);
    }
    _v.x = vx;
    _v.y = vy;
    _v.z = vz;
    body.setLinvel(_v, false);
    body.wakeUp();
    this.age[i] = 0;
    this.drawn[i] = 0;
    this.settled[i] = 0;
    this.still[i] = 0;
    this.carry[i] = 0;
    this.speed[i] = hypot3(vx, vy, vz);
    // A knock is rare: its spin is read back from Rapier once (the getter allocates).
    const w = body.angvel();
    this.sweep[i] = this.speed[i]! + hypot3(w.x, w.y, w.z) * this.reach[i]!;
    this.regroup(i, this.by[i]!);
    const o = i * 7;
    const pose = this.laid.get(i);
    if (pose !== undefined) this.layDown(i, body, pose);
    let hold = this.under.get(i);
    if (hold === undefined) this.under.set(i, (hold = new GroundHold()));
    this.holdGround(hold, this.cur[o]!, this.cur[o + 2]!);
  }

  /** Prop `i`, just out, is put where `pose` has it and still. */
  private layDown(i: number, body: RigidBody, pose: Float32Array): void {
    this.laid.delete(i);
    _q.fromArray(pose, 3);
    body.setTranslation(_b.copy(Y).applyQuaternion(_q).multiplyScalar(this.half[i]!).add(_p.fromArray(pose)), true);
    body.setRotation(_q, true);
    _v.x = _v.y = _v.z = 0;
    body.setLinvel(_v, true);
    body.setAngvel(_v, true);
    readPose(body, this.cur, i * 7);
    this.prev.set(this.cur.subarray(i * 7, i * 7 + 7), i * 7);
    this.speed[i] = 0;
    this.sweep[i] = 0;
  }

  /**
   * A car's bumper knocking prop `i`, standing on its spot, along (vx, ·, vz) while the knock lifts it at `vy`: into `_v`
   * the spin it sets; returned, the share of that plan speed its centre of mass leaves at. The bumper meets it at the middle
   * of the part of its height the bumper's band spans and drives that point out at the knock's plan speed; its push, at that
   * point's height over the centre of mass, turns the prop through its own inertia. A cone (its centre of mass low) tips
   * forwards; a crate or a tyre stack, met a little under theirs, turns back a little; a hay bale, met at its own, leaves at
   * the full speed and does not turn. The turn swings an edge of its base (the front one, tipping forwards) down into the
   * road, which pushes up on that edge: the two pushes are solved together, so the edge never goes down (the prop leaves
   * the road turning about it, never driven into it). The knock's lift is the whole of its rise: the road's push only takes
   * back turn, so the prop flies no higher than the lift throws it.
   */
  private spin(body: RigidBody, i: number, vx: number, vy: number, vz: number): number {
    const speed = hypot2(vx, vz);
    if (speed < 1e-6) return 1;
    const h = 2 * this.half[i]!;
    const at = this.hitAt[i]! >= 0 ? this.hitAt[i]! : (Math.min(Math.max(this.bumperLo, 0), h) + Math.min(Math.max(this.bumperHi, 0), h)) / 2;
    const o = i * 7;
    _q.set(this.cur[o + 3]!, this.cur[o + 4]!, this.cur[o + 5]!, this.cur[o + 6]!);
    const c = body.localCom();
    const arm = at - this.half[i]! - _b.set(c.x, c.y, c.z).applyQuaternion(_q).y;
    const dx = vx / speed;
    const dz = vz / speed;
    // How far its base (its own shape's first collider, `shapes`) reaches along d from its middle line: a round base its
    // radius, a box its half extents along d in its own frame.
    const base = this.own[i]![0]!;
    _b.set(dx, 0, dz).applyQuaternion(_f.copy(_q).invert());
    const box = base.shapeType() === this.R!.ShapeType.Cylinder ? null : base.halfExtents();
    const edge = box ? box.x * Math.abs(_b.x) + box.z * Math.abs(_b.z) : base.radius();
    const m = body.mass();
    const f = body.principalInertiaLocalFrame();
    const inertia = body.principalInertia();
    _q.multiply(_f.set(f.x, f.y, f.z, f.w));
    // A unit push along the plan way d at r = (0, arm, 0) from the centre of mass: its turn, I⁻¹(r × d), in the principal frame.
    _p.set(arm * dz, 0, -arm * dx).applyQuaternion(_f.copy(_q).invert());
    _p.set(_p.x / inertia.x, _p.y / inertia.y, _p.z / inertia.z).applyQuaternion(_q);
    // Per unit of turn: the bumper's point moves along d at arm·t, the base's edge it swings down goes down at edge·|t|.
    const t = dz * _p.x - dx * _p.z;
    // The bumper's push alone: its point moves along d at push/m + push·arm·t, `speed`.
    let push = speed / (1 / m + arm * t);
    let turn = push;
    if (push * edge * Math.abs(t) > vy) {
      // That edge would go down faster than the knock lifts the prop: the road's push on it (`edge` out from the middle
      // line, so against the bumper's turn) takes back turn until the edge goes down at just the lift (it stays on the
      // road), and the bumper's push is what then drives its point out at `speed`.
      turn = vy / (edge * Math.abs(t));
      push = m * (speed - turn * arm * t);
    }
    _v.x = _p.x * turn;
    _v.y = _p.y * turn;
    _v.z = _p.z * turn;
    return push / m / speed;
  }

  /** Into `_v` the turn of a post that goes over on its own: the way it leans, else the way its front faces. */
  private topple(i: number): void {
    const x = this.leant[i * 2]!;
    const z = this.leant[i * 2 + 1]!;
    const lean = hypot2(x, z);
    const yaw = this.placed[i]!.yaw;
    _v.x = TOPPLE * (lean > 0 ? z / lean : detCos(yaw));
    _v.z = -TOPPLE * (lean > 0 ? x / lean : detSin(yaw));
  }

  private regroup(i: number, car: number): void {
    const g = this.inHand[i] === 1 ? NONE : this.groups(car);
    for (const c of this.own[i]!) c.setCollisionGroups(g);
  }

  private dropGround(): void {
    for (const hold of this.under.values()) this.tiles.drop(hold);
    this.under.clear();
  }
}
