import { hypot2 } from "../kernel/physics-core.js";
import type { PrefabId } from "./catalog.ts";
import { PREFAB } from "./constants.ts";

/**
 * How a post takes a hit. The speeds (m/s) are blows (`blowGain`): the closing speed of a sedan on the road. From `leanMps` it leans, from `breakMps` it breaks at its base. What the break does
 * to the car is the post's, however fast the car came: it crumples as at a wall met at `hitMps` (0: scratches only) and is `costMps` slower. `massKg` is what then flies.
 */
export type PostStrength = { leanMps: number; breakMps: number; massKg: number; hitMps: number; costMps: number };

const SIGN_POST: PostStrength = { leanMps: 1.5, breakMps: 3, massKg: 15, hitMps: 0, costMps: 0.3 };
const LAMP_POST: PostStrength = { leanMps: 4, breakMps: 10, massKg: 90, hitMps: 8, costMps: 2.4 };

/** Every post that breaks, by prefab: tuned for the player, a sign easily, a cast-iron bollard hardest. */
const POST_STRENGTH = {
  [PREFAB.streetSign]: SIGN_POST,
  [PREFAB.busStopSign]: SIGN_POST,
  [PREFAB.parkingMeter]: { leanMps: 1.8, breakMps: 3.5, massKg: 25, hitMps: 0, costMps: 0.6 },
  [PREFAB.lamp]: LAMP_POST,
  [PREFAB.acornLamp]: LAMP_POST,
  [PREFAB.hydrant]: { leanMps: 5, breakMps: 13, massKg: 70, hitMps: 13, costMps: 6 },
  [PREFAB.utilityPole]: { leanMps: 4.5, breakMps: 11, massKg: 180, hitMps: 11, costMps: 4 },
  [PREFAB.bollard]: { leanMps: 6, breakMps: 16, massKg: 60, hitMps: 15, costMps: 8 },
} as const satisfies Partial<Record<PrefabId, PostStrength>>;

/** A traffic signal's pole, an invisible wall's placement of this `style` (its drawing is the signals' own). */
export const SIGNAL_POST_STYLE = "signal-post";
const SIGNAL_POST: PostStrength = { leanMps: 4, breakMps: 11, massKg: 110, hitMps: 9, costMps: 2.8 };

/** What holds the post placed as `prefab` in `style`; undefined for a prop that is no post. */
export function postOf(prefab: PrefabId, style?: string): PostStrength | undefined {
  if (prefab === PREFAB.invisibleWall) return style === SIGNAL_POST_STYLE ? SIGNAL_POST : undefined;
  return (POST_STRENGTH as Partial<Record<PrefabId, PostStrength>>)[prefab];
}

/** The bending in all (rad), whichever ways it was bent, at which a post's root gives way and it breaks, however softly it was hit last. */
export const ROOT_GIVES = 0.45;
/** The lean (rad) one hit just under the break speed leaves: under `ROOT_GIVES`, so a first hit under that speed never breaks a post. */
const ONE_HIT_LEAN = 0.42;
/** The kerb mass (kg) of the sedan the speeds are written for (`CLASSES.sedan.mass`); a blow grows with the root of the car's kerb mass, as its energy's speed does. */
const BLOW_CAR_MASS = 1400;
/** A blow this share of the break speed is at it: the car's suspension moves the lever by a hair. */
const AT_BREAK = 0.99;
/** A break never costs the car more than this share of the speed it came at. */
const COST_SHARE = 0.5;
/** A blow at a post's foot counts for this share of its speed at the least, one at its head for this many times at the most. */
const LEVER_MIN = 0.7;
const LEVER_MAX = 2.5;

/** The middle (m over the foot) of the heights a body from `low` to `high` shares with a post `tall`. */
function sharedMiddle(low: number, high: number, tall: number): number {
  return (Math.max(0, Math.min(tall, low)) + Math.max(0, Math.min(tall, high))) / 2;
}

/**
 * The posts of one scene's solids (`solidsOf`): what holds each and how far it leans. A post is a solid like any other until it breaks; a row here is read only when a car is in it.
 * `slot` numbers them; a prop that is no post has none (-1).
 */
export class PostField {
  readonly count: number;
  /** Per slot: its prop's index, its first prism in the surface and how many follow it there. */
  readonly prop: Int32Array;
  readonly firstPrism: Int32Array;
  readonly prisms: Int32Array;
  /** Per slot: the lean (rad) as a plan vector the way the head went. */
  readonly leanX: Float32Array;
  readonly leanZ: Float32Array;
  /** Per slot: how far (rad) it was bent in all: bent to and fro it may stand near upright, its root no less tired. */
  readonly bent: Float32Array;
  private readonly strengths: readonly PostStrength[];
  private readonly foot: Float64Array;
  private readonly tall: Float64Array;
  private readonly slots: Int32Array;

  constructor(posts: readonly { prop: number; strength: PostStrength; firstPrism: number; prisms: number; foot: number; top: number }[]) {
    const n = posts.length;
    this.count = n;
    this.prop = Int32Array.from(posts, (post) => post.prop);
    this.firstPrism = Int32Array.from(posts, (post) => post.firstPrism);
    this.prisms = Int32Array.from(posts, (post) => post.prisms);
    this.strengths = posts.map((post) => post.strength);
    this.foot = Float64Array.from(posts, (post) => post.foot);
    this.tall = Float64Array.from(posts, (post) => post.top - post.foot);
    this.leanX = new Float32Array(n);
    this.leanZ = new Float32Array(n);
    this.bent = new Float32Array(n);
    this.slots = new Int32Array(posts.reduce((most, post) => Math.max(most, post.prop + 1), 0)).fill(-1);
    for (let slot = 0; slot < n; slot++) this.slots[this.prop[slot]!] = slot;
  }

  /** The slot of the post that prop `index` is, -1 when it is none. */
  slotOf(index: number): number {
    return index < this.slots.length ? this.slots[index]! : -1;
  }

  /** How high (m) over post `slot`'s foot a height (m, world) stands, within its length. */
  over(slot: number, height: number): number {
    return Math.max(0, Math.min(this.tall[slot]!, height - this.foot[slot]!));
  }

  /** Whether post `slot` was bent since it last stood whole. */
  leans(slot: number): boolean {
    return this.bent[slot] !== 0;
  }

  /** Post `slot` leans by the plan vector (`x`, `z`), rad, bent `bent` rad in all, as a record says it did. */
  leanTo(slot: number, x: number, z: number, bent: number): void {
    this.leanX[slot] = x;
    this.leanZ[slot] = z;
    this.bent[slot] = bent;
  }

  lean(slot: number): number {
    return hypot2(this.leanX[slot]!, this.leanZ[slot]!);
  }

  /**
   * How many times a post feels its closing speed: by where along it a body from `low` to `high` (m, world; its origin at `ground`) meets it, against the same body on the road beside it
   * (a car off a ramp snaps a lamp sooner), and by its class's kerb mass (kg; every car weighs the same in a crash).
   */
  blowGain(slot: number, low: number, high: number, ground: number, mass: number): number {
    const foot = this.foot[slot]!;
    const tall = this.tall[slot]!;
    const onRoad = sharedMiddle(low - ground, high - ground, tall);
    const lever = onRoad > 0 ? sharedMiddle(low - foot, high - foot, tall) / onRoad : 1;
    return Math.max(LEVER_MIN, Math.min(LEVER_MAX, lever)) * Math.sqrt(mass / BLOW_CAR_MASS);
  }

  /** Whether post `slot` breaks at a blow of `blow` m/s: a hard enough one, or any once its root has given way. */
  breaksAt(slot: number, blow: number): boolean {
    return blow >= this.strengths[slot]!.breakMps * AT_BREAK || this.bent[slot]! >= ROOT_GIVES;
  }

  /** The closing speed (m/s) the car crumples at when it breaks post `slot`, having met it at `closing`. */
  hitOf(slot: number, closing: number): number {
    return Math.min(closing, this.strengths[slot]!.hitMps);
  }

  /** The speed (m/s) breaking post `slot` takes off a car that met it at `closing`. */
  costOf(slot: number, closing: number): number {
    return Math.min(closing * COST_SHARE, this.strengths[slot]!.costMps);
  }

  /**
   * A slice of contact took the blow from `before` to `after` m/s along the unit (`dirX`, `dirZ`): what it took over the post's lean speed leans it that way. The slices of one hit add up to the
   * whole of what it had over that speed, however many they are. Whether it leaned.
   */
  bend(slot: number, before: number, after: number, dirX: number, dirZ: number): boolean {
    const { leanMps, breakMps } = this.strengths[slot]!;
    const took = Math.max(0, before - leanMps) - Math.max(0, after - leanMps);
    if (took <= 0) return false;
    const lean = (ONE_HIT_LEAN * took) / (breakMps - leanMps);
    this.leanX[slot] = this.leanX[slot]! + dirX * lean;
    this.leanZ[slot] = this.leanZ[slot]! + dirZ * lean;
    this.bent[slot] = this.bent[slot]! + lean;
    return true;
  }

  /** Every post upright and whole again. */
  stand(): void {
    this.leanX.fill(0);
    this.leanZ.fill(0);
    this.bent.fill(0);
  }
}
