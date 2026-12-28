import { detAtan2, hypot2, sinCosAt } from "../../kernel/physics-core.js";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, SPECIES } from "./civilian-constants.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "./civilian-crowd-constants.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import type { AnimalPoses, CrowdPoses } from "./crowd-poses.ts";
import type { CrowdWalkers } from "./crowd-walkers.ts";
import { DOG, NOBODY, ownerPlayer, STREET } from "./dog-table.ts";

/** From its person's middle to its own (m): with a hand held out and the collar of a dog that strains away at the far end, the leash is 0.65 m longer. */
const LEASH_M = 1.4;
/** On a leash it is this far (s) ahead of its person on their way, off it this far behind, and to their side by this much (m). */
const AHEAD_S = 0.9;
const BEHIND_S = 1.1;
const ASIDE_M = 0.38;
/** Beside somebody who stands at a door it is this much (m) nearer the street: she stands right at the wall, and the leash would go through it. */
const STREETWARD_M = 0.3;
/** It leaves the way for a post this near (m) its person, and stands this far (m) from it. */
const SNIFF_REACH = 1.7;
const SNIFF_OFF = 0.4;
/** A cat this near (m) its person it pulls toward, and stops this short (m) of it. */
const CAT_REACH = 7;
const CAT_OFF = 0.8;
/** The posts and cats by a dog are looked for this often (s): it takes a dog that long to notice. */
const LOOK_ROUND_S = 0.25;
/** It closes this share of the way to where it wants to be a second, no faster than a trot (m/s); one farther (m) than that has only just come into being there. */
const KEENNESS = 4;
const FASTEST = 2.6;
/** A player's dog keeps up with his sprint, and stops this far (m) short of him. */
const FASTEST_AT_HEEL = 7.5;
const HEEL_M = 0.9;
const APPEARS_M = 6;
const STILL_SPEED = 0.05;

type City = { readonly poses: CrowdPoses; readonly dogs: DogPlacing };

/** The rows animal `civilian` is drawn from, a resident's or, numbered after the residents, a dog's; and its row in them. */
export function animalPoses(city: City, civilian: number): AnimalPoses {
  return civilian < city.poses.count ? city.poses : city.dogs.poses;
}
export function animalRow(city: City, civilian: number): number {
  return civilian < city.poses.count ? civilian : civilian - city.poses.count;
}

const pose = new LegPose();
/** Where the dog in hand wants to be: arrays of one, which `Stoops.keepOut` moves. */
const goalX = new Float32Array(1);
const goalZ = new Float32Array(1);
const trig = new Float64Array(2);

/** The dogs of the table as they are drawn: what each is after is read from the rows and the crowd's clock, the same on every machine, and it runs there from where it was last drawn. */
export class DogPlacing {
  readonly poses: AnimalPoses;
  /** Per dog, the resident who holds its leash, -1 for none. */
  readonly holder: Int32Array;
  private readonly placed: Uint8Array;
  /** Per dog, the post it sniffs at (its number in the map's) and the cat it is after (a resident), -1 for none. */
  private readonly post: Int32Array;
  private readonly cat: Int32Array;
  private lookIn = 0;
  private seconds = 0;

  constructor(capacity: number) {
    this.poses = {
      count: capacity,
      x: new Float32Array(capacity),
      z: new Float32Array(capacity),
      yaw: new Float32Array(capacity),
      speed: new Float32Array(capacity),
      stride: new Float32Array(capacity),
      shown: new Uint8Array(capacity),
      look: new Uint32Array(capacity),
      activityClock: new Float32Array(capacity),
    };
    this.holder = new Int32Array(capacity).fill(NOBODY);
    this.placed = new Uint8Array(capacity);
    this.post = new Int32Array(capacity).fill(-1);
    this.cat = new Int32Array(capacity).fill(-1);
  }

  /** Every dog out of doors at crowd second `seconds`, beside the people as `people` has them drawn. */
  fill(seconds: number, state: CityState, people: CrowdPoses, walkers: CrowdWalkers, stoops: Stoops | null): void {
    const { dogs } = state;
    const { shown, look } = this.poses;
    const dt = Math.max(0, Math.min(0.25, seconds - this.seconds));
    this.seconds = seconds;
    this.lookIn -= dt;
    const looksRound = this.lookIn <= 0;
    if (looksRound) this.lookIn = LOOK_ROUND_S;
    for (let dog = 0; dog < dogs.capacity; dog++) {
      const walker = dogs.isDog(dog) ? dogs.get(dog, DOG.out) : NOBODY;
      const owner = dogs.isDog(dog) ? dogs.get(dog, DOG.owner) : NOBODY;
      const isStray = dogs.isDog(dog) && walker === NOBODY && owner === STREET;
      // A player's dog rides along when he drives.
      const player = ownerPlayer(owner) < 0 ? -1 : walkers.rowOf(ownerPlayer(owner));
      this.holder[dog] = NOBODY;
      if (!isStray && player < 0 && (walker === NOBODY || people.shown[walker] === 0)) {
        shown[dog] = 0;
        this.placed[dog] = 0;
        continue;
      }
      shown[dog] = 1;
      look[dog] = ((SPECIES.dog << LOOK.speciesShift) | dogs.get(dog, DOG.coat)) >>> 0;
      if (isStray) this.aimStray(state, dog, seconds);
      else if (player >= 0) this.aimAtHeel(dog, walkers.x[player]!, walkers.z[player]!);
      else {
        if (dogs.get(dog, DOG.leashed) === 1) this.holder[dog] = walker;
        if (looksRound) this.lookRound(state, dog, walker, people);
        this.aimBeside(state, dog, walker, seconds, people);
      }
      // The spot, not the dog: thrown back from one it ran for, it would run on the spot.
      if (stoops !== null && (isStray || (player < 0 && people.onSpur[walker] === 0))) stoops.keepOut(goalX, goalZ, 0, null, null);
      this.runTo(dog, dt, player < 0 ? FASTEST : FASTEST_AT_HEEL);
      if (this.holder[dog] !== NOBODY) this.holdBack(dog, people);
    }
  }

  private aimStray(state: CityState, dog: number, seconds: number): void {
    const { dogs } = state;
    const depart = dogs.get(dog, DOG.departTick) / DECISION_HZ;
    const span = dogs.get(dog, DOG.arriveTick) / DECISION_HZ - depart;
    const share = span > 0 ? Math.max(0, Math.min(1, (seconds - depart) / span)) : 1;
    goalX[0] = (dogs.get(dog, DOG.fromX) + (dogs.get(dog, DOG.toX) - dogs.get(dog, DOG.fromX)) * share) / CENTIMETRES_PER_METRE;
    goalZ[0] = (dogs.get(dog, DOG.fromZ) + (dogs.get(dog, DOG.toZ) - dogs.get(dog, DOG.fromZ)) * share) / CENTIMETRES_PER_METRE;
  }

  /** Near its player at (x, z), on the side it comes from. */
  private aimAtHeel(dog: number, x: number, z: number): void {
    const backX = this.poses.x[dog]! - x;
    const backZ = this.poses.z[dog]! - z;
    const gap = hypot2(backX, backZ);
    const isNear = this.placed[dog] === 1 && gap > 0 && gap <= APPEARS_M;
    goalX[0] = x + (isNear ? (backX / gap) * HEEL_M : HEEL_M);
    goalZ[0] = z + (isNear ? (backZ / gap) * HEEL_M : 0);
    if (!isNear || gap > HEEL_M) return;
    goalX[0] = this.poses.x[dog]!;
    goalZ[0] = this.poses.z[dog]!;
  }

  /** Which post and which cat are in reach of dog `dog`'s person. */
  private lookRound(state: CityState, dog: number, walker: number, people: CrowdPoses): void {
    const { posts } = state.map;
    const x = people.x[walker]!;
    const z = people.z[walker]!;
    let nearest = SNIFF_REACH;
    this.post[dog] = -1;
    for (let at = 0; posts !== undefined && at * 2 < posts.length; at++) {
      const gap = hypot2(posts[at * 2]! - x, posts[at * 2 + 1]! - z);
      if (gap >= nearest) continue;
      nearest = gap;
      this.post[dog] = at;
    }
    nearest = CAT_REACH;
    this.cat[dog] = -1;
    for (let animal = 0; animal < state.cast.length; animal++) {
      if (people.shown[animal] === 0 || people.look[animal]! >>> LOOK.speciesShift !== SPECIES.cat) continue;
      const gap = hypot2(people.x[animal]! - x, people.z[animal]! - z);
      if (gap >= nearest) continue;
      nearest = gap;
      this.cat[dog] = animal;
    }
  }

  /** Along its person's own way, so where they fit it fits; from there to a post, or to a cat before anything else. */
  private aimBeside(state: CityState, dog: number, walker: number, seconds: number, people: CrowdPoses): void {
    const isLeashed = this.holder[dog] !== NOBODY;
    if (legPose(state, walker, seconds + (isLeashed ? AHEAD_S : -BEHIND_S), pose)) {
      goalX[0] = pose.x + pose.dirZ * ASIDE_M;
      goalZ[0] = pose.z - pose.dirX * ASIDE_M;
    } else {
      trig[0] = people.yaw[walker]!;
      sinCosAt(trig, 0);
      goalX[0] = people.x[walker]! + trig[1]! * ASIDE_M + trig[0]! * STREETWARD_M;
      goalZ[0] = people.z[walker]! - trig[0]! * ASIDE_M + trig[1]! * STREETWARD_M;
    }
    if (!isLeashed) return;
    const { posts } = state.map;
    const cat = this.cat[dog]!;
    const post = this.post[dog]!;
    if (cat >= 0) this.aimShortOf(people.x[cat]!, people.z[cat]!, CAT_OFF, walker, people);
    else if (posts !== undefined && post >= 0) this.aimShortOf(posts[post * 2]!, posts[post * 2 + 1]!, SNIFF_OFF, walker, people);
  }

  /** At (x, z) less `off` m on the side of its person. */
  private aimShortOf(x: number, z: number, off: number, walker: number, people: CrowdPoses): void {
    const backX = people.x[walker]! - x;
    const backZ = people.z[walker]! - z;
    const gap = hypot2(backX, backZ);
    const share = gap > off ? off / gap : 1;
    goalX[0] = x + backX * share;
    goalZ[0] = z + backZ * share;
  }

  private runTo(dog: number, dt: number, fastest: number): void {
    const { x, z, yaw, speed, stride, activityClock } = this.poses;
    const wayX = goalX[0]! - x[dog]!;
    const wayZ = goalZ[0]! - z[dog]!;
    const gap = hypot2(wayX, wayZ);
    if (this.placed[dog] === 0 || gap > APPEARS_M) {
      this.placed[dog] = 1;
      x[dog] = goalX[0]!;
      z[dog] = goalZ[0]!;
      speed[dog] = 0;
      activityClock[dog] = 0;
      return;
    }
    if (dt === 0) return;
    const step = Math.min(gap * Math.min(1, KEENNESS * dt), fastest * dt);
    const pace = step / dt;
    if (pace < STILL_SPEED) {
      speed[dog] = 0;
      activityClock[dog] = activityClock[dog]! + dt;
      return;
    }
    x[dog] = x[dog]! + (wayX / gap) * step;
    z[dog] = z[dog]! + (wayZ / gap) * step;
    yaw[dog] = detAtan2(wayX, wayZ);
    speed[dog] = pace;
    stride[dog] = stride[dog]! + step * STRIDE_RADIANS_PER_METRE;
    activityClock[dog] = 0;
  }

  /** No farther from the hand that holds it than the leash is long. */
  private holdBack(dog: number, people: CrowdPoses): void {
    const { x, z } = this.poses;
    const walker = this.holder[dog]!;
    const outX = x[dog]! - people.x[walker]!;
    const outZ = z[dog]! - people.z[walker]!;
    const gap = hypot2(outX, outZ);
    if (gap <= LEASH_M) return;
    x[dog] = people.x[walker]! + (outX / gap) * LEASH_M;
    z[dog] = people.z[walker]! + (outZ / gap) * LEASH_M;
  }
}
