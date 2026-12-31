import { atan2At, hypot2At, sinCosAt } from "../../kernel/physics-core.js";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import { PlaceFootprints } from "../../world/openworld/place-footprints.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, EVENT_WORD, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "./civilian-constants.ts";
import { ANIMAL_STILL_SPEED, LOOK, STRIDE_RADIANS_PER_METRE } from "./civilian-crowd-constants.ts";
import { LegPose, legPoseAtClock } from "./civilian-leg.ts";
import { type CityState, isOffStreet } from "./civilian-state.ts";
import { type AnimalPoses, createCrowdPoses, type CrowdPoses } from "./crowd-poses.ts";
import type { CrowdWalkers } from "./crowd-walkers.ts";
import { DOG, NOBODY, ownerPlayer, STREET } from "./dog-table.ts";
import { DEED, DOING, HAULED_IN_S, openMouth } from "./dog-temper.ts";

/** From its person's middle to its own (m): with the hand on the other side of her, the cord round her legs and the collar of a dog that strains away at the far end, the leash is 0.8 m longer. */
const LEASH_M = 1.2;
const LOST_A_METRE_UP = 0.35;
/** Its middle is no nearer to hers than this (m): it goes round her legs. */
const LEGS_M = 0.36;
/** On a leash it makes for a spot this far (s) ahead of its person on their way and this far (m) to their right, where the leash hand is, give or take; off it, this far (s) behind. */
const AHEAD_S = { middle: 0.7, swing: 0.8 } as const;
const ASIDE_M = { middle: 0.42, swing: 0.28 } as const;
const BEHIND_S = 1.1;
/** It runs on or lags, and pulls to a side, once in about 17 and 11 s (turns a second), no two dogs together (turns). Tuned by feel. */
const ROAMS = { ahead: 0.0589, aside: 0.0907, apart: 0.382 } as const;
/** Its middle stays this far (m) off the foot of a stoop. */
const STOOP_CLEAR = 0.15;
/** It keeps its middle this far (m) from the middle of a post or a tree, and of somebody who comes by, from this far (m) before it on. */
const POST_CLEAR = 0.4;
const PERSON_CLEAR = 0.55;
const GIVES_WAY_M = 1.1;
/** Beside a wall nearer than this (m) to where it would walk, it walks before its person. */
const WALL_CLEAR = 0.3;
/** What is this near (m) it may come in its way before it looks round again. */
const IN_THE_WAY_M = 3;
/** With somebody who comes to a door or stands at it, whichever way she faces, it is this far (m) out on the street from it: she stands right at the wall, and it would stand in it. */
const STREETWARD_M = 0.6;
/** She has gone in once she is this far (m) behind the door: the dog waits outside, off her hand, till she sets out again. */
const INDOORS_M = 0.05;
/** It stands this far (m) from what it sniffs at, and has its nose down from this much (m) short of there on. */
const SNIFF_OFF = 0.4;
const SNIFF_NEAR = 0.15;
/** It strains toward whom it barks at till it is this near (m), and stands so far (m) behind its person from whom it hides. */
const BARKS_OFF = 0.9;
const HIDES_OFF = 0.55;
/** Two that play run round a spot between their people this far (m) off it, so many times a second, and every so often (s) stop and bow to each other for so long (s). */
const ROMP = { off: 0.55, turns: 0.42, every: 3.6, bow: 1.1 } as const;
/** It turns this share of the way to where it goes a second. */
const TURNS_ROUND = 10;
/** A cat this near (m) its person it pulls toward, and stops this short (m) of it. */
const CAT_REACH = 7;
/** While they walk, only one this near (cosine) to straight ahead: it sees none round a corner. */
const CAT_AHEAD = 0.9;
const CAT_OFF = 0.8;
/** The cats and what is in its way are looked for this often (s): it takes a dog that long to notice. */
const LOOK_ROUND_S = 0.25;
/** It closes this share of the way to where it wants to be a second, no faster than a trot (m/s); one farther (m) than that has only just come into being there. */
const KEENNESS = 4;
const FASTEST = 2.6;
/** Whom it lunged at, gone from sight, is taken to be so many times as far from its person as it is itself, on the same line. */
const GONE_ON = 10;
/** After whoever is farther off than this (m) it barks no more. */
const BARKS_AFTER_M = 14;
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

/** Whether `walker` has let go of her leash by `seconds`: word of it is out, though the brain does not act on it yet (`slipLeash`). */
function hasLetGo(state: CityState, walker: number, seconds: number): boolean {
  for (let at = 0; at < state.events.length; at++) {
    const event = state.events[at]!;
    if (event.seconds > seconds) continue;
    if (event.kind === EVENT_KIND.cuffed && event.subject % EVENT_WORD === walker) return true;
    if (event.subject !== walker) continue;
    if (event.kind === EVENT_KIND.ran || event.kind === EVENT_KIND.bust || event.kind === EVENT_KIND.knock || event.kind === EVENT_KIND.getaway) return true;
  }
  return false;
}

const pose = new LegPose();
/** Where the dog in hand wants to be: arrays of one, which `Stoops.keepOut` moves. */
const goalX = new Float32Array(1);
const goalZ = new Float32Array(1);
const wayX = new Float32Array(1);
const wayZ = new Float32Array(1);
/** What a sniffing dog faces. */
const faceX = new Float32Array(1);
const faceZ = new Float32Array(1);
const TURN = Math.PI * 2;
/** The way (x, z) the dog in hand turns to: in slots, as what is worked out and handed to a call that is not inlined is boxed. */
const way = new Float64Array(2);
const trig = new Float64Array(2);
const romp = new Float64Array(2);
/** A spot (x, z) handed to one of the calls below, and the metres that go with it. */
const spot = new Float64Array(3);
/** A way (x, z) and its length (`hypot2At`). */
const away = new Float64Array(3);
/** How far ahead (s) and to the right (m) of its person the dog in hand would be. */
const lane = new Float64Array(2);

/** A dog hit by something small makes off so far (m), as fast as at a sprinter's heel, and is over it after so long (s). */
const SHIES_M = 3.5;
const SHIES_S = 3;

/** The dogs of the table as they are drawn: what each is after is read from the rows and the crowd's clock, the same on every machine, and it runs there from where it was last drawn. */
export class DogPlacing {
  /** As the drawing reads them: the last rows of the crowd's own. */
  readonly poses: AnimalPoses;
  /** Where each would be drawn if nothing met it, and what it runs on from; the drawn spot is its body's, where one stands for it (`OpenWorldBodies`). */
  private readonly x: Float32Array;
  private readonly z: Float32Array;
  /** 1 for a dog whose body is off its feet or on a cable: its leash is out of the hand. */
  readonly loose: Uint8Array;
  /** Per dog, the resident who holds its leash, -1 for none. */
  readonly holder: Int32Array;
  private readonly placed: Uint8Array;
  /** Per dog, the post or tree (its number in the map's `sniffed`) and the resident nearest it, and the cat it is after, -1 for none. */
  private readonly post: Int32Array;
  private readonly passer: Int32Array;
  private readonly cat: Int32Array;
  /** What each is doing (`DOING`). */
  readonly doing: Uint8Array;
  /** How far open the mouth of each is as it barks, 0 to 1. */
  readonly mouths: Float32Array;
  /** Per dog, the crowd second it was last hit by something small, and where it makes off to. */
  private readonly shiedAt: Float64Array;
  private readonly shiesX: Float32Array;
  private readonly shiesZ: Float32Array;
  private lookIn = 0;
  private seconds = 0;
  /** The seconds since the frame before. */
  private readonly step = new Float64Array(1);

  /** The buildings, `WALL_CLEAR` larger than they are. */
  private readonly walls: PlaceFootprints;

  /** For `capacity` dogs in a city of `places`, drawn in the last rows of `rows`. */
  constructor(capacity: number, places: readonly Place[] = [], rows: CrowdPoses = createCrowdPoses(0, capacity)) {
    this.walls = new PlaceFootprints(places.filter((place) => place.storeys > 0), WALL_CLEAR);
    const first = rows.count;
    this.poses = {
      count: capacity,
      x: rows.x.subarray(first),
      z: rows.z.subarray(first),
      yaw: rows.yaw.subarray(first),
      speed: rows.speed.subarray(first),
      stride: rows.stride.subarray(first),
      shown: rows.shown.subarray(first),
      look: rows.look.subarray(first),
      activityClock: rows.activityClock.subarray(first),
      feetY: rows.feetY.subarray(first),
      lying: rows.lying.subarray(first),
      age: rows.age.subarray(first),
    };
    this.x = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.loose = new Uint8Array(capacity);
    this.holder = new Int32Array(capacity).fill(NOBODY);
    this.placed = new Uint8Array(capacity);
    this.post = new Int32Array(capacity).fill(-1);
    this.passer = new Int32Array(capacity).fill(-1);
    this.cat = new Int32Array(capacity).fill(-1);
    this.doing = new Uint8Array(capacity);
    this.mouths = new Float32Array(capacity);
    this.shiedAt = new Float64Array(capacity).fill(-Infinity);
    this.shiesX = new Float32Array(capacity);
    this.shiesZ = new Float32Array(capacity);
  }

  /** Something small has hit dog `dog` on its way (dirX, dirZ), level and a unit: it makes off that way, or the other if there is a wall, as far as a leash lets it. */
  shy(dog: number, seconds: number, dirX: number, dirZ: number): void {
    this.shiedAt[dog] = seconds;
    for (const way of [SHIES_M, -SHIES_M]) {
      this.shiesX[dog] = this.x[dog]! + dirX * way;
      this.shiesZ[dog] = this.z[dog]! + dirZ * way;
      if (!this.walls.inside(this.shiesX, this.shiesZ, dog)) return;
    }
  }

  /** Every dog out of doors at crowd second `seconds`, beside the people as `people` has them drawn. */
  fill(seconds: number, state: CityState, people: CrowdPoses, walkers: CrowdWalkers, stoops: Stoops | null): void {
    const { dogs } = state;
    const { shown, look, x, z, feetY } = this.poses;
    const tick = Math.floor(seconds * DECISION_HZ);
    const dt = Math.max(0, Math.min(0.25, seconds - this.seconds));
    this.seconds = seconds;
    this.step[0] = dt;
    this.lookIn -= dt;
    const looksRound = this.lookIn <= 0;
    if (looksRound) this.lookIn = LOOK_ROUND_S;
    for (let dog = 0; dog < dogs.capacity; dog++) {
      const walker = dogs.isDog(dog) ? dogs.get(dog, DOG.out) : NOBODY;
      const owner = dogs.isDog(dog) ? dogs.get(dog, DOG.owner) : NOBODY;
      // By itself: a stray, or one that was let go and trots home.
      const isStray = dogs.isDog(dog) && walker === NOBODY && (owner === STREET || dogs.get(dog, DOG.loose) === 1);
      // A player's dog rides along when he drives.
      const player = ownerPlayer(owner) < 0 ? -1 : walkers.rowOf(ownerPlayer(owner));
      this.holder[dog] = NOBODY;
      this.doing[dog] = DOING.nothing;
      this.mouths[dog] = 0;
      const isLetGo = walker !== NOBODY && this.placed[dog] === 1 && hasLetGo(state, walker, seconds);
      if ((!isStray && player < 0 && (walker === NOBODY || (people.shown[walker] === 0 && !isLetGo))) || isOffStreet(state, people.count + dog, tick)) {
        shown[dog] = 0;
        this.placed[dog] = 0;
        continue;
      }
      shown[dog] = 1;
      look[dog] = ((SPECIES.dog << LOOK.speciesShift) | dogs.get(dog, DOG.coat)) >>> 0;
      let isOnWay = false;
      if (isStray) this.aimStray(state, dog);
      else if (player >= 0) this.aimAtHeel(dog, walkers, player);
      else if (isLetGo) {
        goalX[0] = this.x[dog]!;
        goalZ[0] = this.z[dog]!;
      }
      else {
        if (dogs.get(dog, DOG.leashed) === 1 && this.loose[dog] === 0) this.holder[dog] = walker;
        if (looksRound) this.lookRound(state, dog, walker, people);
        isOnWay = this.aimBeside(state, dog, walker, people, people.onSpur[walker] === 1 ? null : stoops);
      }
      const isShy = seconds >= this.shiedAt[dog]! && seconds < this.shiedAt[dog]! + SHIES_S;
      if (isShy) {
        this.doing[dog] = DOING.nothing;
        this.mouths[dog] = 0;
        goalX[0] = this.shiesX[dog]!;
        goalZ[0] = this.shiesZ[dog]!;
      }
      // The spot, not the dog: thrown back from one it ran for, it would run on the spot.
      if (stoops !== null && (isStray || (player < 0 && !isLetGo && people.onSpur[walker] === 0))) stoops.keepOut(goalX, goalZ, 0, isOnWay ? wayX : null, isOnWay ? wayZ : null, STOOP_CLEAR);
      this.runTo(dog, player >= 0 || isShy);
      if (this.holder[dog] !== NOBODY) this.holdBack(dog, people);
      x[dog] = this.x[dog]!;
      z[dog] = this.z[dog]!;
      if (stoops !== null) stoops.liftFeet(x, z, feetY, dog);
    }
  }

  private aimStray(state: CityState, dog: number): void {
    const { dogs } = state;
    const { seconds } = this;
    const depart = dogs.get(dog, DOG.departTick) / DECISION_HZ;
    const span = dogs.get(dog, DOG.arriveTick) / DECISION_HZ - depart;
    const share = span > 0 ? Math.max(0, Math.min(1, (seconds - depart) / span)) : 1;
    goalX[0] = (dogs.get(dog, DOG.fromX) + (dogs.get(dog, DOG.toX) - dogs.get(dog, DOG.fromX)) * share) / CENTIMETRES_PER_METRE;
    goalZ[0] = (dogs.get(dog, DOG.fromZ) + (dogs.get(dog, DOG.toZ) - dogs.get(dog, DOG.fromZ)) * share) / CENTIMETRES_PER_METRE;
  }

  /** Near its player, row `player` of `walkers`, on the side it comes from. */
  private aimAtHeel(dog: number, walkers: CrowdWalkers, player: number): void {
    const x = walkers.x[player]!;
    const z = walkers.z[player]!;
    const backX = this.x[dog]! - x;
    const backZ = this.z[dog]! - z;
    away[0] = backX;
    away[1] = backZ;
    hypot2At(away, 0);
    const gap = away[2]!;
    const isNear = this.placed[dog] === 1 && gap > 0 && gap <= APPEARS_M;
    goalX[0] = x + (isNear ? (backX / gap) * HEEL_M : HEEL_M);
    goalZ[0] = z + (isNear ? (backZ / gap) * HEEL_M : 0);
    if (!isNear || gap > HEEL_M) return;
    goalX[0] = this.x[dog]!;
    goalZ[0] = this.z[dog]!;
  }

  /** What is in the way of dog `dog`, and which cat is in reach of its person. Most of the city is out of reach by one axis alone, and is not measured. */
  private lookRound(state: CityState, dog: number, walker: number, people: CrowdPoses): void {
    const { sniffed } = state.map;
    const x = people.x[walker]!;
    const z = people.z[walker]!;
    let nearest = IN_THE_WAY_M;
    this.post[dog] = -1;
    for (let at = 0; sniffed !== undefined && at * 2 < sniffed.length; at++) {
      const offX = sniffed[at * 2]! - x;
      const offZ = sniffed[at * 2 + 1]! - z;
      if (Math.abs(offX) >= nearest || Math.abs(offZ) >= nearest) continue;
      away[0] = offX;
      away[1] = offZ;
      hypot2At(away, 0);
      const gap = away[2]!;
      if (gap >= nearest) continue;
      nearest = gap;
      this.post[dog] = at;
    }
    nearest = IN_THE_WAY_M;
    let nearestCat = CAT_REACH;
    this.passer[dog] = -1;
    this.cat[dog] = -1;
    for (let other = 0; other < people.count; other++) {
      if (people.shown[other] === 0 || other === walker) continue;
      const offX = people.x[other]! - x;
      const offZ = people.z[other]! - z;
      const reach = Math.max(nearest, nearestCat);
      if (Math.abs(offX) >= reach || Math.abs(offZ) >= reach) continue;
      away[0] = offX;
      away[1] = offZ;
      hypot2At(away, 0);
      const gap = away[2]!;
      if (gap < nearest) {
        nearest = gap;
        this.passer[dog] = other;
      }
      if (gap >= nearestCat || people.look[other]! >>> LOOK.speciesShift !== SPECIES.cat) continue;
      nearestCat = gap;
      this.cat[dog] = other;
    }
  }

  /** Into `lane`: where dog `dog` would be by its person now, by two slow swings of its own, cubed: mostly near the middle, now and then far out. Parabolas, not sines: a sine of a large angle boxes a number a call. */
  private roam(dog: number): void {
    const aheadTurns = ROAMS.ahead * this.seconds + ROAMS.apart * dog;
    const ahead = 2 * (aheadTurns - Math.floor(aheadTurns + 0.5));
    const ran = 4 * ahead * (1 - Math.abs(ahead));
    lane[0] = AHEAD_S.middle + AHEAD_S.swing * ran * ran * ran;
    const asideTurns = ROAMS.aside * this.seconds + ROAMS.apart * dog;
    const aside = 2 * (asideTurns - Math.floor(asideTurns + 0.5));
    const pulled = 4 * aside * (1 - Math.abs(aside));
    lane[1] = ASIDE_M.middle + ASIDE_M.swing * pulled * pulled * pulled;
  }

  /** A post or somebody at `spot`, as many metres round, on that side of its person's way (`pose`): the dog passes between the two, so that the leash does not catch. */
  private passInside(): void {
    const outX = spot[0]! - pose.x;
    const outZ = spot[1]! - pose.z;
    const right = outZ * pose.dirX - outX * pose.dirZ;
    if (right < 0 || Math.abs(outX * pose.dirX + outZ * pose.dirZ) > GIVES_WAY_M) return;
    lane[1] = Math.min(lane[1]!, Math.max(0, right - spot[2]!));
  }

  /** Along its person's own way, where she is drawn on it past the `stoops`, so where they fit it fits, and out on the street from the door where she stops. Whether it is on that way. */
  private aimBeside(state: CityState, dog: number, walker: number, people: CrowdPoses, stoops: Stoops | null): boolean {
    const { seconds } = this;
    const isLeashed = this.holder[dog] !== NOBODY;
    const row = walker * RESIDENT_INT_STRIDE;
    // Still walking out of where she was, she has the next place in her row: the dog comes to where her way begins, and she takes it by the leash there.
    const setsOut = state.ints[row + RESIDENT_INT.departTick]! / DECISION_HZ;
    // Held where she stops for it, her walk is put off by as long, and may seem not to have begun: she is where it has her when it goes on.
    const heldUntil = state.ints[row + RESIDENT_INT.asideTick]! / DECISION_HZ;
    const isHeld = seconds < heldUntil;
    const atDoor = people.activity[walker] === ACTIVITY.door;
    // She needs the hand for the door, going out and coming home, wherever the dog is on the way.
    if ((seconds < setsOut && !isHeld) || atDoor) this.holder[dog] = NOBODY;
    const place = state.map.places[state.ints[row + RESIDENT_INT.place]!]!;
    trig[0] = place.yaw;
    sinCosAt(trig, 0);
    this.roam(dog);
    pose.clock = Math.max(setsOut, (isHeld ? heldUntil : seconds) + (isLeashed ? lane[0]! : -BEHIND_S));
    const isOnWay = legPoseAtClock(state, walker, pose);
    if (isOnWay) {
      goalX[0] = pose.x;
      goalZ[0] = pose.z;
      wayX[0] = pose.dirX;
      wayZ[0] = pose.dirZ;
      stoops?.keepOut(goalX, goalZ, 0, wayX, wayZ);
      pose.x = goalX[0]!;
      pose.z = goalZ[0]!;
      const { sniffed } = state.map;
      const post = this.post[dog]!;
      const passer = this.passer[dog]!;
      if (post >= 0) {
        spot[0] = sniffed![post * 2]!;
        spot[1] = sniffed![post * 2 + 1]!;
        spot[2] = POST_CLEAR;
        this.passInside();
      }
      if (passer >= 0) {
        spot[0] = people.x[passer]!;
        spot[1] = people.z[passer]!;
        spot[2] = PERSON_CLEAR;
        this.passInside();
      }
      // On a door's own path there is room for one.
      if (people.onSpur[walker] === 1) lane[1] = 0;
      goalX[0] = pose.x - pose.dirZ * lane[1]!;
      goalZ[0] = pose.z + pose.dirX * lane[1]!;
      if (this.walls.inside(goalX, goalZ, 0)) {
        goalX[0] = pose.x;
        goalZ[0] = pose.z;
      }
    } else {
      goalX[0] = place.doorX;
      goalZ[0] = place.doorZ;
      spot[0] = people.x[walker]!;
      spot[1] = people.z[walker]!;
      this.measureOut(place);
      if (spot[2]! < -INDOORS_M) this.holder[dog] = NOBODY;
    }
    if (this.holder[dog] !== NOBODY) this.aimAside(state, dog, walker, people, isOnWay);
    away[0] = goalX[0]! - place.doorX;
    away[1] = goalZ[0]! - place.doorZ;
    hypot2At(away, 0);
    if (isOnWay && away[2]! > STREETWARD_M) return true;
    spot[0] = goalX[0]!;
    spot[1] = goalZ[0]!;
    this.measureOut(place);
    const short = STREETWARD_M - spot[2]!;
    if (short <= 0) return isOnWay;
    goalX[0] = goalX[0]! + trig[1]! * short;
    goalZ[0] = goalZ[0]! - trig[0]! * short;
    return isOnWay;
  }

  /** How far (m) out on the street from `place`'s door `spot` is, into `spot`'s metres; `trig` holds the place's yaw. */
  private measureOut(place: Place): void {
    spot[2] = (spot[0]! - place.doorX) * trig[1]! - (spot[1]! - place.doorZ) * trig[0]!;
  }

  /** From its way (`pose`, when `isOnWay`) to whom it barks at, plays with or hides from, else to what its person waits for it to sniff at, else to a cat it sees. */
  private aimAside(state: CityState, dog: number, walker: number, people: CrowdPoses, isOnWay: boolean): void {
    const { dogs, ints } = state;
    const cat = this.cat[dog]!;
    const isWaitedFor = ints[walker * RESIDENT_INT_STRIDE + RESIDENT_INT.act] === ACTIVITY.leadDog && this.seconds >= dogs.get(dog, DOG.departTick) / DECISION_HZ && this.seconds < dogs.get(dog, DOG.arriveTick) / DECISION_HZ;
    const deed = this.seconds < dogs.get(dog, DOG.deedUntil) / DECISION_HZ ? dogs.get(dog, DOG.deed) : DEED.none;
    if (deed !== DEED.none && deed !== DEED.steered && this.aimDeed(dog, deed, dogs.get(dog, DOG.deedWith), walker, state, people)) return;
    if (isWaitedFor) {
      spot[0] = dogs.get(dog, DOG.toX) / CENTIMETRES_PER_METRE;
      spot[1] = dogs.get(dog, DOG.toZ) / CENTIMETRES_PER_METRE;
      this.sniffAt(dog, walker, people);
    } else if (cat >= 0 && (!isOnWay || this.isAhead(cat, walker, people))) {
      spot[0] = people.x[cat]!;
      spot[1] = people.z[cat]!;
      spot[2] = CAT_OFF;
      this.aimShort(walker, people);
    }
  }

  /** To what it does (`DEED`) about row `about` of the crowd's bodies, a resident's or a dog's; false when they are not to be seen, but for one that lunges: it strains on the way it does until she has hauled it in, though they went in at a door. */
  private aimDeed(dog: number, deed: number, about: number, walker: number, state: CityState, people: CrowdPoses): boolean {
    const other = about - people.count;
    const isGone = people.shown[about] !== 1;
    if (other === dog || (isGone && deed !== DEED.lunge)) return false;
    faceX[0] = isGone ? people.x[walker]! + (this.x[dog]! - people.x[walker]!) * GONE_ON : people.x[about]!;
    faceZ[0] = isGone ? people.z[walker]! + (this.z[dog]! - people.z[walker]!) * GONE_ON : people.z[about]!;
    if (deed === DEED.play) {
      this.romp(dog, state.dogs.get(other, DOG.out), walker, people);
      return true;
    }
    const x = people.x[walker]!;
    const z = people.z[walker]!;
    away[0] = faceX[0]! - x;
    away[1] = faceZ[0]! - z;
    hypot2At(away, 0);
    const gap = away[2]!;
    if (gap === 0 || (deed === DEED.bark && gap > BARKS_AFTER_M)) return false;
    this.doing[dog] = deed === DEED.hide ? DOING.hides : deed === DEED.lunge ? DOING.lunges : DOING.barks;
    away[0] = this.seconds;
    if (deed !== DEED.hide) openMouth(this.mouths, dog, away);
    // At the end of the leash, or as far as she has hauled it in; or behind her.
    const leash = deed === DEED.lunge ? LEGS_M + (LEASH_M - LEGS_M) * Math.min(1, (state.dogs.get(dog, DOG.deedUntil) / DECISION_HZ - this.seconds) / HAULED_IN_S) : LEASH_M;
    const out = deed === DEED.hide ? -HIDES_OFF : Math.min(leash, Math.max(LEGS_M, gap - BARKS_OFF));
    goalX[0] = x + ((faceX[0]! - x) / gap) * out;
    goalZ[0] = z + ((faceZ[0]! - z) / gap) * out;
    return true;
  }

  /** Round the spot between its person `walker` and `partner`, opposite the dog it plays with, or bowed down to it. The two go by the crowd's clock, and the one of the lower row by half a turn more. */
  private romp(dog: number, partner: number, walker: number, people: CrowdPoses): void {
    const clock = this.seconds / ROMP.every;
    if ((clock - Math.floor(clock)) * ROMP.every < ROMP.bow) {
      this.doing[dog] = DOING.bows;
      goalX[0] = this.x[dog]!;
      goalZ[0] = this.z[dog]!;
      return;
    }
    const middleX = partner < 0 ? people.x[walker]! : (people.x[walker]! + people.x[partner]!) / 2;
    const middleZ = partner < 0 ? people.z[walker]! : (people.z[walker]! + people.z[partner]!) / 2;
    const turns = this.seconds * ROMP.turns + (walker < partner ? 0.5 : 0);
    romp[0] = 2 * Math.PI * (turns - Math.floor(turns));
    sinCosAt(romp, 0);
    goalX[0] = middleX + romp[0]! * ROMP.off;
    goalZ[0] = middleZ + romp[1]! * ROMP.off;
  }

  /** Whether cat `cat` is straight ahead of `walker` on her way (`pose`). */
  private isAhead(cat: number, walker: number, people: CrowdPoses): boolean {
    const x = people.x[cat]! - people.x[walker]!;
    const z = people.z[cat]! - people.z[walker]!;
    away[0] = x;
    away[1] = z;
    hypot2At(away, 0);
    return x * pose.dirX + z * pose.dirZ >= CAT_AHEAD * away[2]!;
  }

  /** To `spot`, and once there it stays where it stands with its nose down. */
  private sniffAt(dog: number, walker: number, people: CrowdPoses): void {
    const x = this.x[dog]!;
    const z = this.z[dog]!;
    away[0] = spot[0]! - x;
    away[1] = spot[1]! - z;
    hypot2At(away, 0);
    if (away[2]! > SNIFF_OFF + SNIFF_NEAR) {
      spot[2] = SNIFF_OFF;
      this.aimShort(walker, people);
      return;
    }
    this.doing[dog] = DOING.sniffs;
    faceX[0] = spot[0]!;
    faceZ[0] = spot[1]!;
    goalX[0] = x;
    goalZ[0] = z;
  }

  /** At `spot` less its metres on the side of its person. */
  private aimShort(walker: number, people: CrowdPoses): void {
    const x = spot[0]!;
    const z = spot[1]!;
    const off = spot[2]!;
    const backX = people.x[walker]! - x;
    const backZ = people.z[walker]! - z;
    away[0] = backX;
    away[1] = backZ;
    hypot2At(away, 0);
    const gap = away[2]!;
    const share = gap > off ? off / gap : 1;
    goalX[0] = x + backX * share;
    goalZ[0] = z + backZ * share;
  }

  /** Toward its goal, the player's own at his pace, as is one that makes off. */
  private runTo(dog: number, isAtHeel: boolean): void {
    const { speed, stride, activityClock } = this.poses;
    const { x, z } = this;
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
      if (this.doing[dog] !== DOING.nothing) {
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
    // It strains toward whom it barks at, wherever its person drags it.
    const isDragged = this.doing[dog] === DOING.barks || this.doing[dog] === DOING.lunges;
    way[0] = isDragged ? faceX[0]! - x[dog]! : wayX;
    way[1] = isDragged ? faceZ[0]! - z[dog]! : wayZ;
    this.turnTo(dog);
    speed[dog] = pace;
    stride[dog] = stride[dog]! + step * STRIDE_RADIANS_PER_METRE;
    activityClock[dog] = 0;
  }

  /** Part of the way round to `way`. */
  private turnTo(dog: number): void {
    const { yaw } = this.poses;
    atan2At(way, 0);
    const from = yaw[dog]!;
    // `wrapPi` written out, twice: it is handed a double and hands one back.
    const turn = way[0]! - from;
    const to = from + (turn - TURN * Math.floor((turn + Math.PI) / TURN)) * Math.min(1, TURNS_ROUND * this.step[0]!);
    yaw[dog] = to - TURN * Math.floor((to + Math.PI) / TURN);
  }

  /** No farther from the hand that holds it than the leash is long, and not in her legs. */
  private holdBack(dog: number, people: CrowdPoses): void {
    const { x, z } = this;
    const walker = this.holder[dog]!;
    const outX = x[dog]! - people.x[walker]!;
    const outZ = z[dog]! - people.z[walker]!;
    away[0] = outX;
    away[1] = outZ;
    hypot2At(away, 0);
    const gap = away[2]!;
    // Up on her stoop her hand is higher over the dog, and so much of the leash is gone.
    const reach = LEASH_M - people.feetY[walker]! * LOST_A_METRE_UP;
    if (gap === 0 || (gap >= LEGS_M && gap <= reach)) return;
    const held = gap < LEGS_M ? LEGS_M : reach;
    x[dog] = people.x[walker]! + (outX / gap) * held;
    z[dog] = people.z[walker]! + (outZ / gap) * held;
  }
}
