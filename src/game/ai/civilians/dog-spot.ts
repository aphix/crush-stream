import { detAtan2, hypot2, sinCosAt } from "../../kernel/physics-core.js";
import { wrapPi } from "../../kernel/scalar.ts";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { ANIMAL_STILL_SPEED, LOOK, STRIDE_RADIANS_PER_METRE } from "./civilian-crowd-constants.ts";
import { LegPose, legPoseAtClock } from "./civilian-leg.ts";
import type { CityState } from "./civilian-state.ts";
import type { AnimalPoses, CrowdPoses } from "./crowd-poses.ts";
import type { CrowdWalkers } from "./crowd-walkers.ts";
import { DOG, NOBODY, ownerPlayer, STREET } from "./dog-table.ts";

/** From its person's middle to its own (m): with a hand held out and the collar of a dog that strains away at the far end, the leash is 0.65 m longer. */
const LEASH_M = 1.4;
const LOST_A_METRE_UP = 0.35;
/** On a leash it is this far (s) ahead of its person on their way, off it this far behind, and to their right by this much (m), where the leash hand is. */
const AHEAD_S = 0.9;
const BEHIND_S = 1.1;
const ASIDE_M = 0.38;
/** With somebody who comes to a door or stands at it, whichever way she faces, it is this far (m) out on the street from it: she stands right at the wall, and the leash would go through it. */
const STREETWARD_M = 0.6;
/** She has gone in once she is this far (m) behind the door: the dog waits outside, off her hand, till she sets out again. */
const INDOORS_M = 0.05;
/** She has a hand on the door she comes out by for this long (s) after she has set out. */
const LETS_GO_S = 1;
/** It leaves the way for a lamp post or a tree this near (m) its person, and stands this far (m) from it. */
const SNIFF_REACH = 1.7;
const SNIFF_OFF = 0.4;
/** This much (m) short of that spot it stops with its nose down, until its person is this far (m) away or this long (s) has passed; then it has had enough of that post. */
const SNIFF_NEAR = 0.15;
const CALLED_AT_M = 1.3;
const SNIFFS_S = 3;
/** It turns this share of the way to where it goes a second. */
const TURNS_ROUND = 10;
/** A cat this near (m) its person it pulls toward, and stops this short (m) of it. */
const CAT_REACH = 7;
/** While they walk, only one this near (cosine) to straight ahead: it sees none round a corner. */
const CAT_AHEAD = 0.9;
const CAT_OFF = 0.8;
/** What there is to sniff at and the cats by a dog are looked for this often (s): it takes a dog that long to notice. */
const LOOK_ROUND_S = 0.25;
/** It closes this share of the way to where it wants to be a second, no faster than a trot (m/s); one farther (m) than that has only just come into being there. */
const KEENNESS = 4;
const FASTEST = 2.6;
/** A player's dog keeps up with his sprint, and stops this far (m) short of him. */
const FASTEST_AT_HEEL = 7.5;
const HEEL_M = 0.9;
const APPEARS_M = 6;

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
/** What a sniffing dog faces. */
const faceX = new Float32Array(1);
const faceZ = new Float32Array(1);
/** The way (x, z) the dog in hand turns to: in slots, as what is worked out and handed to a call that is not inlined is boxed. */
const way = new Float64Array(2);
const trig = new Float64Array(2);

/** The dogs of the table as they are drawn: what each is after is read from the rows and the crowd's clock, the same on every machine, and it runs there from where it was last drawn. */
export class DogPlacing {
  readonly poses: AnimalPoses;
  /** Per dog, the resident who holds its leash, -1 for none. */
  readonly holder: Int32Array;
  private readonly placed: Uint8Array;
  /** Per dog, what it sniffs at (its number in the map's `sniffed`) and the cat it is after (a resident), -1 for none. */
  private readonly post: Int32Array;
  private readonly cat: Int32Array;
  /** Per dog, the post in reach it has had enough of, -1 for none. */
  private readonly left: Int32Array;
  /** 1 for a dog with its nose at a post or a tree. */
  readonly sniffs: Uint8Array;
  private lookIn = 0;
  private seconds = 0;
  /** The seconds since the frame before. */
  private readonly step = new Float64Array(1);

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
    this.left = new Int32Array(capacity).fill(-1);
    this.sniffs = new Uint8Array(capacity);
  }

  /** Every dog out of doors at crowd second `seconds`, beside the people as `people` has them drawn. */
  fill(seconds: number, state: CityState, people: CrowdPoses, walkers: CrowdWalkers, stoops: Stoops | null): void {
    const { dogs } = state;
    const { shown, look } = this.poses;
    const dt = Math.max(0, Math.min(0.25, seconds - this.seconds));
    this.seconds = seconds;
    this.step[0] = dt;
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
      this.sniffs[dog] = 0;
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
      this.runTo(dog, player >= 0);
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

  /** Which post or tree and which cat are in reach of dog `dog`'s person. */
  private lookRound(state: CityState, dog: number, walker: number, people: CrowdPoses): void {
    const { sniffed } = state.map;
    const x = people.x[walker]!;
    const z = people.z[walker]!;
    let nearest = SNIFF_REACH;
    this.post[dog] = -1;
    for (let at = 0; sniffed !== undefined && at * 2 < sniffed.length; at++) {
      const gap = hypot2(sniffed[at * 2]! - x, sniffed[at * 2 + 1]! - z);
      if (gap >= nearest) continue;
      nearest = gap;
      this.post[dog] = at;
    }
    if (this.post[dog] === -1) this.left[dog] = -1;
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

  /** Along its person's own way, so where they fit it fits, and out on the street from the door where she stops. */
  private aimBeside(state: CityState, dog: number, walker: number, seconds: number, people: CrowdPoses): void {
    const isLeashed = this.holder[dog] !== NOBODY;
    const row = walker * RESIDENT_INT_STRIDE;
    // Still walking out of where she was, she has the next place in her row: the dog comes to where her way begins, and she takes it by the leash there.
    const setsOut = state.ints[row + RESIDENT_INT.departTick]! / DECISION_HZ;
    const atDoor = people.activity[walker] === ACTIVITY.door;
    if (seconds < setsOut || (atDoor && seconds < setsOut + LETS_GO_S)) this.holder[dog] = NOBODY;
    const place = state.map.places[state.ints[row + RESIDENT_INT.place]!]!;
    trig[0] = place.yaw;
    sinCosAt(trig, 0);
    pose.clock = Math.max(setsOut, seconds + (isLeashed ? AHEAD_S : -BEHIND_S));
    const isOnWay = legPoseAtClock(state, walker, pose);
    if (isOnWay) {
      // On a door's own path there is room for one.
      const aside = people.onSpur[walker] === 1 ? 0 : ASIDE_M;
      goalX[0] = pose.x - pose.dirZ * aside;
      goalZ[0] = pose.z + pose.dirX * aside;
    } else {
      goalX[0] = place.doorX;
      goalZ[0] = place.doorZ;
      // She needs the hand for the door, and lets it off there.
      if (atDoor || this.outOf(place, people.x[walker]!, people.z[walker]!) < -INDOORS_M) this.holder[dog] = NOBODY;
    }
    if (this.holder[dog] !== NOBODY) this.aimAside(state, dog, walker, people, isOnWay);
    if (isOnWay && hypot2(goalX[0]! - place.doorX, goalZ[0]! - place.doorZ) > STREETWARD_M) return;
    const short = STREETWARD_M - this.outOf(place, goalX[0]!, goalZ[0]!);
    if (short <= 0) return;
    goalX[0] = goalX[0]! + trig[1]! * short;
    goalZ[0] = goalZ[0]! - trig[0]! * short;
  }

  /** How far (m) out on the street from `place`'s door (x, z) is; `trig` holds the place's yaw. */
  private outOf(place: Place, x: number, z: number): number {
    return (x - place.doorX) * trig[1]! - (z - place.doorZ) * trig[0]!;
  }

  /** From its way (`pose`, when `isOnWay`) to a cat it sees, else to a post it has not had enough of. */
  private aimAside(state: CityState, dog: number, walker: number, people: CrowdPoses, isOnWay: boolean): void {
    const { sniffed } = state.map;
    const cat = this.cat[dog]!;
    const post = this.post[dog]!;
    if (cat >= 0 && (!isOnWay || this.isAhead(cat, walker, people))) this.aimShortOf(people.x[cat]!, people.z[cat]!, CAT_OFF, walker, people);
    else if (sniffed !== undefined && post >= 0 && post !== this.left[dog]) this.sniffAt(dog, post, sniffed, walker, people);
  }

  /** Whether cat `cat` is straight ahead of `walker` on her way (`pose`). */
  private isAhead(cat: number, walker: number, people: CrowdPoses): boolean {
    const x = people.x[cat]! - people.x[walker]!;
    const z = people.z[cat]! - people.z[walker]!;
    return x * pose.dirX + z * pose.dirZ >= CAT_AHEAD * hypot2(x, z);
  }

  /** To post `post`, and once there it stays where it stands with its nose down until it has had enough. */
  private sniffAt(dog: number, post: number, sniffed: Float32Array, walker: number, people: CrowdPoses): void {
    const x = this.poses.x[dog]!;
    const z = this.poses.z[dog]!;
    const postX = sniffed[post * 2]!;
    const postZ = sniffed[post * 2 + 1]!;
    if (hypot2(postX - x, postZ - z) > SNIFF_OFF + SNIFF_NEAR) {
      this.aimShortOf(postX, postZ, SNIFF_OFF, walker, people);
      return;
    }
    if (this.poses.activityClock[dog]! >= SNIFFS_S || hypot2(people.x[walker]! - x, people.z[walker]! - z) > CALLED_AT_M) {
      this.left[dog] = post;
      return;
    }
    this.sniffs[dog] = 1;
    faceX[0] = postX;
    faceZ[0] = postZ;
    goalX[0] = x;
    goalZ[0] = z;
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

  /** Toward its goal, the player's own at his pace. */
  private runTo(dog: number, isAtHeel: boolean): void {
    const { x, z, speed, stride, activityClock } = this.poses;
    const dt = this.step[0]!;
    const wayX = goalX[0]! - x[dog]!;
    const wayZ = goalZ[0]! - z[dog]!;
    // Not `hypot2`: V8 has room to inline it or the angle in `turnTo`, and boxes the numbers of the other.
    const gap = Math.sqrt(wayX * wayX + wayZ * wayZ);
    if (this.placed[dog] === 0 || gap > APPEARS_M) {
      this.placed[dog] = 1;
      x[dog] = goalX[0]!;
      z[dog] = goalZ[0]!;
      speed[dog] = 0;
      activityClock[dog] = 0;
      return;
    }
    if (dt === 0) return;
    const step = Math.min(gap * Math.min(1, KEENNESS * dt), (isAtHeel ? FASTEST_AT_HEEL : FASTEST) * dt);
    const pace = step / dt;
    if (pace < ANIMAL_STILL_SPEED) {
      if (this.sniffs[dog] === 1) {
        way[0] = faceX[0]! - x[dog]!;
        way[1] = faceZ[0]! - z[dog]!;
        this.turnTo(dog);
      }
      speed[dog] = 0;
      activityClock[dog] = activityClock[dog]! + dt;
      return;
    }
    x[dog] = x[dog]! + (wayX / gap) * step;
    z[dog] = z[dog]! + (wayZ / gap) * step;
    way[0] = wayX;
    way[1] = wayZ;
    this.turnTo(dog);
    speed[dog] = pace;
    stride[dog] = stride[dog]! + step * STRIDE_RADIANS_PER_METRE;
    activityClock[dog] = 0;
  }

  /** Part of the way round to `way`. */
  private turnTo(dog: number): void {
    const { yaw } = this.poses;
    yaw[dog] = wrapPi(yaw[dog]! + wrapPi(detAtan2(way[0]!, way[1]!) - yaw[dog]!) * Math.min(1, TURNS_ROUND * this.step[0]!));
  }

  /** No farther from the hand that holds it than the leash is long. */
  private holdBack(dog: number, people: CrowdPoses): void {
    const { x, z } = this.poses;
    const walker = this.holder[dog]!;
    const outX = x[dog]! - people.x[walker]!;
    const outZ = z[dog]! - people.z[walker]!;
    const gap = hypot2(outX, outZ);
    // Up on her stoop her hand is higher over the dog, and so much of the leash is gone.
    const reach = LEASH_M - people.feetY[walker]! * LOST_A_METRE_UP;
    if (gap <= reach) return;
    x[dog] = people.x[walker]! + (outX / gap) * reach;
    z[dog] = people.z[walker]! + (outZ / gap) * reach;
  }
}
