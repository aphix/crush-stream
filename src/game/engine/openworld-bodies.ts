import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { DECISION_HZ, EVENT_LEAD_TICKS, FALL_HOLD_TICKS, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { DOWNED_LIFE_SECONDS, LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { punchGap } from "../ai/civilians/civilian-contact.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HABITS } from "../ai/civilians/society-idle.ts";
import { FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";
import { CLOTHES_MARKS, HOUSE_CLOTHES } from "../ai/civilians/winter-wear.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { torsoOver } from "../present/ragdoll-rigs.ts";
import type { CrowdSight } from "../present/civilian-art.ts";
import type { CrowdGaze } from "../present/civilian-gaze.ts";
import { blankStrike, type FigureStrike } from "../scenes/figure-strike.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { PlaceFootprints } from "../world/openworld/place-footprints.ts";
import type { Place } from "../world/openworld/walk-graph.ts";
import { addBodyRecord, BODY_FLAG, BODY_KIND, type BodyFrame, type BodyMotion } from "../net/body-codec.ts";
import { CATCH_UP, FASTEST, FOLLOW, followAnchor, SNAP_M, STAND_REACH, STILL } from "./body-follow.ts";
import type { Blow } from "../world/openworld/held-items.ts";
import { idOf, kindOf, MEDICS_COUNT, PEOPLE_EXTRA } from "./people-index.ts";

/** Physical bodies for the civilians near a player, desktop and phone: each costs a ragdoll in the dummies' world (12 parts, their joints and motors) every step. */
export const BODY_COUNT = { desktop: 6, phone: 3 } as const;
/** Pool slots kept beyond the bodies for the figures thrown and left lying (a civilian run down far from a body, a driver thrown out). */
const LYING_RESERVE = 4;
/** The dummies' pool builds its first slots at load: the last of them is the player's walker, and bodies live past them. */
const FIRST_BODY_SLOT = 4;
const OWN_PLAYER_SLOT = FIRST_BODY_SLOT - 1;
/** A civilian within this far (m) of an eye takes a body (a car coming at 13 m/s meets her in two seconds from the camera behind it, and a body wants a few ticks to stand), and one that has one keeps it out to `KEEP_RADIUS`, so a civilian on the edge does not flicker between drawn and body. */
export const NEAR_RADIUS = 28;
export const KEEP_RADIUS = 36;
/** A cat or dog takes one only when a player on foot will be this near (m) it within so long (s), and keeps it so long after: nothing else needs one to meet it, and each costs what a person's does. */
const TOUCH_M = 0.6;
const TOUCH_SOON = 0.5;
const TOUCH_KEEPS = 1;
/** A civilian this far (m) across the view is looked for when a body is chosen for her. */
const BODY_SIGHT_RADIUS = 1;
/** Bodies are chosen this often (s). */
const SELECT_SECONDS = 0.25;
/** A body lagging more than this far (m) behind the crowd's spot for her (blocked by a car, a wall) is let go: she is drawn at her spot again. */
const LEASH = SNAP_M;
/** A body that fell or stumbled may be this far (m) behind her spot and still run back to it. */
const REJOIN_LEASH = 15;
/** The way her spot went while a body was behind it: a point every this far (m), at most so many (past a corner the way is longer than `REJOIN_LEASH`). */
const WAY_STEP = 1;
const WAY_MOST = 24;
/** A body has come to a point of that way within this far (m) of it: less than cuts the corner of a house she walks 0.5 m from. */
const WAY_REACH = 0.5;
/** A body down (a bump, a car's nudge the crowd did not judge a knockdown) is asked to get up after this long (s), and let go if it is not up `GIVES_UP` s after that. */
const GET_UP_AFTER = 1.5;
/** With a player standing by who may give her a hand she lies this long (s) at most: her row has her here until later (`FALL_SECONDS`). Tuned by feel. */
const WAITS_FOR_HAND = 5;
const GIVES_UP = 6.5;
/** A fall the host told of (`fell`) is in her row this long (s) after it: until then her body stays where it fell, and walks on from there with her row no faster than this (m/s) until it has caught up. */
const FALL_SECONDS = (EVENT_LEAD_TICKS + FALL_HOLD_TICKS) / DECISION_HZ;
const LIMP_MPS = 1.5;
/** It is told of once she has been down this long (s): where she came to lie, not where she was hit. */
const FALL_LANDED = 1;
/** A body on its feet farther than this (m) from where its fall was told of (it was dragged on) and from where its row has it tells of it anew; so far from its row alone, which would not hear of it, it runs. */
const FELL_ELSEWHERE = 2;
const LIMP_REACH = 6;
/** A body stood for the hook's first fire is kept this long (s) for the second to tie it; then a cable must hold it, or the usual rules let it go. */
const HOOK_HOLD_SECONDS = 6;
/** Her feet are on the street when within this far (m) of the ground's height: on a stoop or an interior's floor she is drawn as a posed dummy. */
const ON_STREET = 0.1;
/** A footprint grown by this much (m) is a building: no body inside it, where the ragdoll world has no floor of its own. */
const BUILDING_MARGIN = 0.4;
/** On her feet with time on her hands. */
const STANDS_ABOUT: ReadonlySet<number> = new Set([ACTIVITY.idle, ACTIVITY.talk, ACTIVITY.phoneCall, ACTIVITY.leadDog, ACTIVITY.haulDog, ...HABITS]);
/** What a civilian may be doing and keep her body: standing about, bumped, flinching from a car. The rest (a counter, a door, a seat, a fight, a car's door, an arrest) is posed against something a body cannot stand against. */
const BODY_ACTIVITY = new Set<number>([ACTIVITY.none, ACTIVITY.bump, ACTIVITY.brush, ACTIVITY.recoil, ...STANDS_ABOUT]);
// Seen on somebody who walks on as well, as a child does whom a golf ball has hit, and a walker has no gestures.
BODY_ACTIVITY.delete(ACTIVITY.wipeSweat);
/** Standing about this long (s), a civilian with a body has turned the way she faces, and is drawn as the crowd poses her: a walker has no gestures. */
const POSED_AFTER = 0.5;
const NOBODY = -1;
/** A body that was struck lies until the crowd's hospital has her (\`DOWNED_LIFE_SECONDS\`). */
const LIES_SECONDS = DOWNED_LIFE_SECONDS;
/** A body's class in the budget: another player's before anybody's (`OTHER_CLASS` in the shared people comes between), this machine's own civilian's, and a cat's or dog's, the first given up. */
export const PLAYER_CLASS = 1;
const OWN_CLASS = 3;
const ANIMAL_CLASS = 4;

/** What the bodies need of the dummies' world (`RagdollSystem`, through `RagdollBodyHost`): a pool of slots, a walker in each that is held up and steered, and a launch for a strike. */
export type BodyHost = {
  /** Pool slots (the capacity is the bodies' own plus a reserve of lying figures). */
  setCapacity(slots: number): void;
  /** The first slot at or after `from` with nobody out in it, -1 when none. */
  freeSlot(from: number): number;
  /** A walker in `slot` stands at (x, y, z) facing `yaw`, dressed in `look`, moving at (vx, vz); the slot, -1 while the world is not up. */
  start(x: number, y: number, z: number, yaw: number, look: DriverLook, slot: number, vx: number, vz: number): number;
  /** The body in `slot` wears `look` from now on. */
  dress(slot: number, look: DriverLook): void;
  /** The body in `slot` goes (his slot is free again). */
  stop(slot: number): void;
  /** The torso's place into `out`; false while nobody is out in the slot. */
  torso(slot: number, out: { x: number; y: number; z: number }): boolean;
  /** How high (m) over its feet the torso of the body in `slot` stands. */
  torsoOver(slot: number): number;
  /** Where the body in `slot` walks (x, z) into `out`: its torso's path without the step's sway. */
  path(slot: number, out: { x: number; z: number }): void;
  /** Where the body in `slot` faces (rad) and how fast (m/s) it is asked to go. */
  steer(slot: number, heading: number, speed: number): void;
  /** The body in `slot` turns its neck `turn` toward its +x and nods it `nod` down (rad) on top of its gait, and turns its eyes in its head by `eyeYaw` and `eyePitch`: where its civilian looks, `isIdle` at nothing. */
  look(slot: number, turn: number, nod: number, eyeYaw: number, eyePitch: number, isIdle: boolean): void;
  /** Whether the body in `slot` walks by itself: a cat's or dog's is only moved along, and the crowd's drawing of it walks. */
  strides(slot: number): boolean;
  /** The body in `slot` is on its feet. */
  standing(slot: number): boolean;
  /** The body in `slot` is out and held up by its motors (a walker): not a thrown figure, not gone. */
  holds(slot: number): boolean;
  /** The body in `slot` gets up. */
  getUp(slot: number): void;
  /** Whether the body in `slot` is on its feet at full strength: not fallen, not staggering. */
  steady(slot: number): boolean;
  /** A cable holds the body in `slot`: she is held where it holds her, so she is not let go for lying or for lagging her spot. */
  roped(slot: number): boolean;
  /** A strike lands on the body in `slot`: every part moves as the strike's launch (`FigureStrike`) and it goes limp. */
  knock(slot: number, strike: FigureStrike): void;
  /** A blow of `speed` m/s along (dirX, dirY, dirZ) lands on the torso of the body in `slot`, and it staggers instead of falling. */
  blow(slot: number, dirX: number, dirY: number, dirZ: number, speed: number): void;
  /** The body in `slot`'s torso and velocity, its facing and its posture (`BODY_POSTURE`) into `out`; false while nobody is out in the slot. */
  motion(slot: number, out: BodyMotion): boolean;
  /** The limp body in `slot` is hauled so its torso moves at (vx, vy, vz) m/s. */
  drag(slot: number, vx: number, vy: number, vz: number): void;
  /** Every part of the body in `slot` moves by (dx, dy, dz) m. */
  shift(slot: number, dx: number, dy: number, dz: number): void;
  /** The body in `slot` is not drawn while `veiled` (a figure is, in its place); the slot's next body is. */
  veil(slot: number, veiled: boolean): void;
  /** What is in the hands of the body in `slot`, and how far through a use of it (`Walker.holds`). */
  hold(slot: number, id: number, use: number): void;
  /** The ground's height (m) at (x, z). */
  groundAt(x: number, z: number): number;
  /** The slot of whoever ran into the body in `slot` and put it down a moment ago, asked once a fall; -1 for nobody. */
  takeRunner(slot: number): number;
  /** The body in `slot` is a walker no more: it lies limp as a thrown figure does, for at most `life` s. */
  leave(slot: number, life: number): void;
  /** The body in `slot` is in the leap `word` (`Leap.word`) at `to` on its own player's machine; -1: in none (`Walker.mirrors`). */
  leap(slot: number, to: BodyMotion, word: number): void;
};

const _torso = { x: 0, y: 0, z: 0 };
const _path = { x: 0, z: 0 };
const _look: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
const _motion: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };
const _strike = blankStrike();

/** Whether row `row` is a cat's or a dog's. */
function isAnimal(poses: CrowdPoses, row: number): boolean {
  return poses.look[row]! >>> LOOK.speciesShift !== SPECIES.person;
}

/** `to` holds `from`'s look. */
export function copyLook(from: DriverLook, to: DriverLook): void {
  to.woman = from.woman;
  to.shirt = from.shirt;
  to.pants = from.pants;
  to.hair = from.hair;
  to.hat = from.hat;
  to.mustache = from.mustache;
  to.portly = from.portly;
  to.outfit = from.outfit;
  to.shades = from.shades;
  to.face = from.face;
  to.tie = from.tie;
  to.accent = from.accent;
  to.front = from.front;
  to.gloves = from.gloves;
  to.knitted = from.knitted;
  to.boots = from.boots;
  to.who = from.who;
  to.skin = from.skin;
  to.marks = from.marks;
  to.age = from.age;
  to.species = from.species;
}

/** `to` holds `from`. */
function copyMotion(from: BodyMotion, to: BodyMotion): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.vx = from.vx;
  to.vy = from.vy;
  to.vz = from.vz;
  to.heading = from.heading;
  to.posture = from.posture;
}

/**
 * The civilians near a player as physical bodies: the crowd's spot for each is a mark a walker of the dummies' world (the one the player on foot is, and the showcase's figures) is steered to, so
 * it meets cars, props and other bodies as they do, and a car that runs her down (`crowd.takeStrikes`) knocks that live body (\`knock\`), never a separate throw. The crowd stays the authority on what
 * happens to her (the strike, the knock in its log, her hospital); a body only stands for her where she is drawn. Beyond \`NEAR_RADIUS\`, indoors, on a stoop or at an activity of the crowd's (a
 * counter, a door, a seat) she is drawn by the crowd's art as before (\`held\` names those a body stands for). Each machine makes its own bodies from the crowd it has.
 */
export class OpenWorldBodies {
  /** Per civilian, 1 while a body stands for her: the crowd's art draws none of those. */
  readonly held: Uint8Array;
  /** Whoever is at a thing a body of his would knock over: he is drawn as posed. */
  posed = NOBODY;
  private readonly host: BodyHost;
  /** The buildings' footprints grown by `BUILDING_MARGIN`: no body stands inside one. */
  private readonly buildings: PlaceFootprints;
  private readonly size: number;
  private readonly bodyOf: Int16Array;
  private readonly resident: Int32Array;
  private readonly slot: Int32Array;
  /** False while time runs too fast to pay for them: nobody is given a body, and whoever is on her feet gives hers back; one who lies, runs after her spot or hangs on a cable keeps hers. */
  passersHaveBodies = true;
  /** Every kind's rows (`BODY_KIND`), for the cops and medics the hook takes: their bodies are steered to theirs as a civilian's is to hers. */
  tables: readonly (CrowdPoses | null)[] = [];
  /** By `BODY_KIND`, 1 for each of its rows a body stands for: their art draws none of those. */
  readonly heldOf: readonly Uint8Array[];
  /** 1 for a civilian whose body is drawn (`held` but for those who stand about). */
  readonly drawn: Uint8Array;
  private readonly stoodFor: Float64Array;
  private readonly downFor: Float64Array;
  /** How long (s) each body that lies has been asked to get up with no player by it and no cable on it. */
  private readonly triedFor: Float64Array;
  /** 1 for a body that fell or stumbled and has not yet rejoined her spot. */
  private readonly recovering: Uint8Array;
  /** Set on the host: a body fell with no knock of the crowd's. Whether her row will have her at (x, z) (`EVENT_KIND.fell`); `runner`: the pool slot of whoever ran into it and felled it, -1 for nobody; null, or false: it goes on as planned and her body runs after it. */
  fell: ((civilian: number, x: number, z: number, runner: number) => boolean) | null = null;
  /** Whether a player stands near (x, z) who may give somebody lying there a hand; null: nobody waits for one. */
  handNear: ((x: number, z: number) => boolean) | null = null;
  /** Per body, 1 from a fall its row is told of until it is in step with it again; where that was; and the crowd second its row has it. */
  private readonly limps: Uint8Array;
  private readonly fellX: Float64Array;
  private readonly fellZ: Float64Array;
  private readonly fellUntil: Float64Array;
  /** Per body, the points (x, z) her spot went by since it fell behind, `WAY_MOST` a body, the next one first, and how many are left. */
  private readonly way: Float64Array;
  private readonly wayCount: Uint8Array;
  private readonly struckAt: Float64Array;
  /** Per body, until which crowd second a cat's or dog's is kept for the player who came at it (`isTouched`). */
  private readonly touchedUntil: Float64Array;
  /** Per body, the crowd second the hook's pin on it ends (`stand`). */
  private readonly hookedUntil: Float64Array;
  /** Per body: 1 while it follows a host's record (`aim`), the class that decides who is given up for whom (1 players, 2 other recorded people, 3 this machine's own, 4 its cats and dogs), the most it is steered (m/s), where the record puts it and the look it was stood in. */
  private readonly followed: Uint8Array;
  private readonly classOf: Uint8Array;
  private readonly cap: Float32Array;
  private readonly target: BodyMotion[];
  private readonly looks: DriverLook[];
  private sinceSelect = SELECT_SECONDS;
  private seconds = 0;

  constructor(host: BodyHost, places: readonly Place[], capacity: number, size: number) {
    this.host = host;
    this.buildings = new PlaceFootprints(places, BUILDING_MARGIN);
    this.size = size;
    this.held = new Uint8Array(capacity);
    this.heldOf = [this.held, new Uint8Array(MAX_CARS), new Uint8Array(FOOT_COP_COUNT), new Uint8Array(MEDICS_COUNT)];
    this.bodyOf = new Int16Array(capacity + PEOPLE_EXTRA).fill(NOBODY);
    this.resident = new Int32Array(size).fill(NOBODY);
    this.slot = new Int32Array(size).fill(NOBODY);
    this.drawn = new Uint8Array(capacity);
    this.stoodFor = new Float64Array(size);
    this.downFor = new Float64Array(size);
    this.triedFor = new Float64Array(size);
    this.recovering = new Uint8Array(size);
    this.limps = new Uint8Array(size);
    this.fellX = new Float64Array(size);
    this.fellZ = new Float64Array(size);
    this.fellUntil = new Float64Array(size);
    this.way = new Float64Array(size * WAY_MOST * 2);
    this.wayCount = new Uint8Array(size);
    this.followed = new Uint8Array(size);
    this.cap = new Float32Array(size);
    this.classOf = new Uint8Array(size).fill(OWN_CLASS);
    this.target = Array.from({ length: size }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 }));
    this.looks = Array.from({ length: size }, () => ({ woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false }));
    this.struckAt = new Float64Array(size).fill(-Infinity);
    this.hookedUntil = new Float64Array(size).fill(-Infinity);
    this.touchedUntil = new Float64Array(size).fill(-Infinity);
    host.setCapacity(FIRST_BODY_SLOT + size + LYING_RESERVE);
  }

  /** Bodies standing for civilians now (the struck ones lying included). */
  count(): number {
    let count = 0;
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY) count++;
    return count;
  }

  /** The pool slot of civilian \`civilian\`'s body, -1 when she has none. */
  slotOf(civilian: number): number {
    const body = this.bodyOf[civilian]!;
    return body === NOBODY ? NOBODY : this.slot[body]!;
  }

  /** The player's `blow` from (x, z), his feet at `feet` m, along (dirX, dirZ): the first civilian's body (`isCrew`: cop's or medic's) on its feet in its reach and arc is blown at its speed and staggered, whoever is `spared` left out; its person, or -1. */
  punch(x: number, feet: number, z: number, dirX: number, dirZ: number, blow: Blow, spared: ((who: number) => boolean) | null = null, isCrew = false): number {
    for (let body = 0; body < this.size; body++) {
      const person = this.resident[body]!;
      if (person === NOBODY || person >= this.held.length !== isCrew || (isCrew && this.followed[body] === 1) || this.struckAt[body]! > -Infinity || spared?.(person) === true) continue;
      const slot = this.slot[body]!;
      if (!this.host.torso(slot, _torso) || punchGap(x, z, dirX, dirZ, _torso.x, _torso.z, _torso.y - this.host.torsoOver(slot) - feet, blow.reach) < 0) continue;
      this.host.blow(slot, dirX, 0.3, dirZ, blow.speed);
      return this.resident[body]!;
    }
    return NOBODY;
  }

  /** The player's punch along (dirX, dirZ) landed on `civilian`, who has no body: a cat or dog, which has no flinch of its own to play, is stood one if there is one to spare, blown at `speed` and staggered. */
  flinch(poses: CrowdPoses, civilian: number, dirX: number, dirZ: number, speed: number): void {
    if (!isAnimal(poses, civilian) || this.count() >= this.size || !this.give(poses, civilian)) return;
    this.host.blow(this.slotOf(civilian), dirX, 0.3, dirZ, speed);
  }

  /** The civilian the body in pool slot `slot` stands for, or -1. */
  civilianOf(slot: number): number {
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY && this.resident[body]! < this.held.length && this.slot[body] === slot) return this.resident[body]!;
    return NOBODY;
  }

  /** Each body's neck turned where its civilian looks: per civilian, the head's turn from the torso, the torso's (the body's neck takes both), the nod, the eyes' turn in the head and whether they are on nothing (`CrowdGaze`). */
  aimNecks({ headYaw, torsoTwist, headPitch, eyeYaw, eyePitch, aimless }: Pick<CrowdGaze, "headYaw" | "torsoTwist" | "headPitch" | "eyeYaw" | "eyePitch" | "aimless">): void {
    for (let body = 0; body < this.size; body++) {
      const civilian = this.resident[body]!;
      if (civilian !== NOBODY && civilian < headYaw.length) this.host.look(this.slot[body]!, headYaw[civilian]! + torsoTwist[civilian]!, headPitch[civilian]!, eyeYaw[civilian]!, eyePitch[civilian]!, aimless[civilian] === 1);
    }
  }

  /** The rows person `person` is in: the crowd's `poses` for a civilian, else her kind's. */
  private tableOf(person: number, poses: CrowdPoses): CrowdPoses | null {
    return person < this.held.length ? poses : (this.tables[kindOf(person, this.held.length)] ?? null);
  }

  /** The hook takes person `civilian` (a civilian, a foot cop, a medic) wherever she is and whatever she does: a body is stood for her at her drawn feet and pinned `HOOK_HOLD_SECONDS`; its pool slot, -1 for no body (none free). With every body in use the farthest one that can be let go (`farthestToRelease`) is let go first. */
  stand(poses: CrowdPoses, civilian: number, eyeX: number, eyeZ: number): number {
    if (this.bodyOf[civilian]! === NOBODY) {
      const table = this.tableOf(civilian, poses);
      if (table === null || !this.eligible(table, idOf(civilian, this.held.length), eyeX, eyeZ, Infinity, true)) return NOBODY;
      if (this.count() === this.size) {
        const farthest = this.farthestToRelease(eyeX, eyeZ);
        if (farthest === NOBODY) return NOBODY;
        this.release(farthest);
      }
      if (!this.give(table, civilian)) return NOBODY;
    }
    const body = this.bodyOf[civilian]!;
    this.hookedUntil[body] = this.seconds + HOOK_HOLD_SECONDS;
    return this.slot[body]!;
  }

  /** Civilian `civilian`, hauled out of a car, lands on the street: a body stood for her at her drawn spot goes down by `strike`, gets up by itself and runs after her spot. Without one to spare she is only drawn. */
  tumble(poses: CrowdPoses, civilian: number, eyeX: number, eyeZ: number, strike: FigureStrike): void {
    const slot = this.stand(poses, civilian, eyeX, eyeZ);
    if (slot < 0) return;
    this.hookedUntil[this.bodyOf[civilian]!] = -Infinity;
    this.host.knock(slot, strike);
  }

  /** Whether the hook could stand a body for a civilian who has none now: a body and a pool slot are free (thrown figures may fill the slots), or a body can be let go for her. When not, her reticle must not light. */
  canStand(eyeX: number, eyeZ: number): boolean {
    return this.count() < this.size ? this.nextSlot() >= 0 : this.farthestToRelease(eyeX, eyeZ) !== NOBODY;
  }

  /** The pool slot a new body takes, -1 when none is free: `give` and `canStand` ask the one question. */
  private nextSlot(): number {
    return this.host.freeSlot(FIRST_BODY_SLOT);
  }

  /** The body farthest from (eyeX, eyeZ) that is on its feet, steady, in step with her and held by no cable or pin (a body lying or catching up is never let go for another: she would vanish and reappear upright at her spot); NOBODY when there is none. */
  private farthestToRelease(eyeX: number, eyeZ: number): number {
    let farthest = NOBODY;
    let farthestDistance = -1;
    for (let body = 0; body < this.size; body++) {
      if (this.resident[body]! === NOBODY || this.followed[body] === 1) continue;
      const slot = this.slot[body]!;
      if (this.host.roped(slot) || !this.host.torso(slot, _torso)) continue;
      if (this.recovering[body] === 1 || this.seconds < this.hookedUntil[body]! || !this.host.steady(slot)) continue;
      const distance = hypot2(_torso.x - eyeX, _torso.z - eyeZ);
      if (distance <= farthestDistance) continue;
      farthestDistance = distance;
      farthest = body;
    }
    return farthest;
  }

  /** The hook holds the body in pool slot `slot` as a cable's first end: it is pinned `HOOK_HOLD_SECONDS` as a body `stand` makes is, so making room never takes it. */
  pin(slot: number): void {
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY && this.slot[body] === slot) this.hookedUntil[body] = this.seconds + HOOK_HOLD_SECONDS;
  }

  /** Where the bodies the hook holds stand (a first end pinned, or a cable on them): their torsos' x and z into `xs` and `zs`, as many as fit; how many. The interiors keep the floor under each of them (`DoorOpeners.pinned`). */
  hookedSpots(xs: Float32Array, zs: Float32Array): number {
    let count = 0;
    for (let body = 0; body < this.size && count < xs.length; body++) {
      if (this.resident[body]! === NOBODY) continue;
      const slot = this.slot[body]!;
      if (!this.host.roped(slot) && this.seconds >= this.hookedUntil[body]! && !(this.followed[body] === 1 && this.resident[body]! < this.held.length)) continue;
      if (!this.host.torso(slot, _torso)) continue;
      xs[count] = _torso.x;
      zs[count++] = _torso.z;
    }
    return count;
  }

  /** One step of \`dt\` s at crowd second \`seconds\`, after the crowd's: the bodies are steered to their civilians' spots, and the nearest civilians to (eyeX, eyeZ) that `sight` sees (null: all) are given bodies. */
  step(poses: CrowdPoses, eyeX: number, eyeZ: number, seconds: number, dt: number, sight: CrowdSight | null = null): void {
    this.seconds = seconds;
    for (let body = 0; body < this.size; body++) {
      if (this.resident[body]! === NOBODY) continue;
      this.changeClothes(body, poses);
      this.tend(body, poses, eyeX, eyeZ, dt);
      this.drawAs(body, poses);
    }
    this.sinceSelect += dt;
    if (this.sinceSelect < SELECT_SECONDS) return;
    this.sinceSelect = 0;
    this.fill(poses, eyeX, eyeZ, sight);
  }

  /** A civilian run down (the crowd's strike) lands on her live body: true. False when she has none, and the strike is thrown as a figure instead. */
  knock(strike: FigureStrike): boolean {
    const body = this.bodyOf[strike.guard]!;
    if (body === NOBODY) return false;
    this.host.knock(this.slot[body]!, strike);
    this.struckAt[body] = this.seconds;
    return true;
  }

  /** Person `person`'s body goes down by `strike` and is hers no more: a thrown figure from now on, any cable still on it. Its pool slot, -1 when she has none. */
  leave(person: number, strike: FigureStrike): number {
    const body = this.bodyOf[person]!;
    if (body === NOBODY) return NOBODY;
    const slot = this.slot[body]!;
    this.host.knock(slot, strike);
    this.host.leave(slot, LIES_SECONDS);
    this.forget(body);
    return slot;
  }

  /** Civilian `civilian`'s body goes (the ambulance has taken her): true when she had one. A body a cable holds stays on it, lying out its time, and goes once the cable is cut (`tend`). */
  remove(civilian: number): boolean {
    const body = this.bodyOf[civilian]!;
    if (body === NOBODY) return false;
    if (this.host.roped(this.slot[body]!)) this.struckAt[body] = this.seconds - LIES_SECONDS;
    else this.release(body);
    return true;
  }

  /** Every body goes: the slots are free for the next scene. */
  dispose(): void {
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY) this.release(body);
  }

  /** Whoever has stood about for a moment, and a cat or dog on its feet, is drawn as the crowd poses her, on the spot where her body stands: it is there to be met, and not drawn. */
  private drawAs(body: number, poses: CrowdPoses): void {
    const civilian = this.resident[body]!;
    if (civilian === NOBODY || civilian >= this.held.length) return;
    const slot = this.slot[body]!;
    const isPosed = (this.stoodFor[body]! >= POSED_AFTER || (!this.host.strides(slot) && this.host.standing(slot))) && this.host.torso(slot, _torso);
    if (isPosed === (this.drawn[civilian] === 1)) {
      this.drawn[civilian] = isPosed ? 0 : 1;
      this.host.veil(slot, isPosed);
    }
    if (!isPosed) return;
    poses.x[civilian] = _torso.x;
    poses.z[civilian] = _torso.z;
  }

  /** Whoever is drawn as the crowd poses her (`drawAs`) stands in `poses` on her body's spot as it is now: a body moves once a frame, her row once a step. */
  standOnBodies(poses: CrowdPoses): void {
    for (let body = 0; body < this.size; body++) {
      const civilian = this.resident[body]!;
      if (civilian === NOBODY || civilian >= this.held.length || this.drawn[civilian] === 1 || !this.host.torso(this.slot[body]!, _torso)) continue;
      poses.x[civilian] = _torso.x;
      poses.z[civilian] = _torso.z;
    }
  }

  /** A weather somebody picked, or the day of a funeral, has her in other clothes at once, but not where she lies struck, nor while her row is out of sight and only her body, on a cable or lying, is not. */
  private changeClothes(body: number, poses: CrowdPoses): void {
    const person = this.resident[body]!;
    const look = this.looks[body]!;
    if (person >= this.held.length || poses.shown[person] === 0 || this.struckAt[body]! > -Infinity || ((poses.marks[person]! ^ (look.marks ?? 0)) & CLOTHES_MARKS & ~HOUSE_CLOTHES) === 0) return;
    dressOfRow(poses, person, look);
    this.host.dress(this.slot[body]!, look);
  }

  private tend(body: number, crowd: CrowdPoses, eyeX: number, eyeZ: number, dt: number): void {
    const stoodFor = this.stoodFor[body]!;
    this.stoodFor[body] = 0;
    if (this.followed[body] === 1) return this.follow(body);
    const person = this.resident[body]!;
    const poses = this.tableOf(person, crowd)!;
    const civilian = idOf(person, this.held.length);
    // A cop or a medic has a body for the hook alone: it is let go once it is at his spot.
    const isCrew = person >= this.held.length;
    const slot = this.slot[body]!;
    // A body a cable holds is hers until the cable is cut, whatever the crowd does with her meanwhile (thrown, lying past her time, gone indoors in the brain).
    const roped = this.host.roped(slot);
    if (!this.host.holds(slot) && this.struckAt[body]! === -Infinity) {
      if (!roped) this.release(body);
      return;
    }
    if (this.struckAt[body]! > -Infinity) {
      if (this.seconds - this.struckAt[body]! >= LIES_SECONDS && !roped) this.release(body);
      return;
    }
    // A body the hook holds (or is about to tie) stays wherever the cable keeps her.
    const kept = roped || this.seconds < this.hookedUntil[body]!;
    if (!this.host.torso(slot, _torso)) return this.release(body);
    this.host.hold(slot, poses.held[civilian]!, poses.use[civilian]!);
    const standing = this.host.standing(slot);
    if (this.limps[body] === 1 && standing && this.seconds >= this.fellUntil[body]! && hypot2(_torso.x - this.fellX[body]!, _torso.z - this.fellZ[body]!) > FELL_ELSEWHERE && hypot2(_torso.x - poses.x[civilian]!, _torso.z - poses.z[civilian]!) > LIMP_REACH) this.tellFall(body, person);
    // Lying, or waiting for her row to have her here: wherever that has gone meanwhile.
    const falls = !standing || (this.limps[body] === 1 && this.seconds < this.fellUntil[body]!);
    if (!falls && !this.eligible(poses, civilian, eyeX, eyeZ, kept || isCrew ? Infinity : KEEP_RADIUS, kept || isCrew)) {
      if (!roped) return this.release(body);
      this.host.steer(slot, poses.yaw[civilian]!, 0);
      return;
    }
    const spotX = poses.x[civilian]!;
    const spotZ = poses.z[civilian]!;
    if (!standing) {
      this.recovering[body] = 1;
      if (this.limps[body] === 0 && this.downFor[body]! >= FALL_LANDED) this.tellFall(body, person);
      if (this.limps[body] === 0) this.noteWay(body, spotX, spotZ);
      this.downFor[body] = this.downFor[body]! + dt;
      const isHandNear = this.handNear?.(_torso.x, _torso.z) === true;
      if (this.downFor[body]! <= (isHandNear ? WAITS_FOR_HAND : GET_UP_AFTER)) return;
      this.host.getUp(slot);
      // Nobody vanishes from under a player's hand or off a cable, however long it takes: her time to get up runs while neither holds her.
      if (isHandNear || kept) this.triedFor[body] = 0;
      else this.triedFor[body] = this.triedFor[body]! + dt;
      if (this.triedFor[body]! > GIVES_UP) this.release(body);
      return;
    }
    this.downFor[body] = 0;
    this.triedFor[body] = 0;
    if (falls) {
      this.recovering[body] = 1;
      this.host.steer(slot, poses.yaw[civilian]!, 0);
      return;
    }
    const lag = hypot2(spotX - _torso.x, spotZ - _torso.z);
    const trailing = this.wayLeft(body, _torso.x, _torso.z);
    if (!this.host.steady(slot)) this.recovering[body] = 1;
    else if (lag <= LEASH && !trailing) this.recovering[body] = 0;
    if (this.recovering[body] === 1) this.noteWay(body, spotX, spotZ);
    else this.wayCount[body] = 0;
    if (lag > (this.recovering[body] === 1 || this.limps[body] === 1 ? REJOIN_LEASH : LEASH) && !kept) return this.release(body);
    // Not before it is at its spot: it would jump there.
    if (!kept && lag < STAND_REACH && (isCrew ? this.host.steady(slot) : isAnimal(poses, civilian) && !this.isTouched(body, poses, civilian))) return this.release(body);
    const yaw = poses.yaw[civilian]!;
    const pace = poses.speed[civilian]!;
    if (lag < STAND_REACH) this.limps[body] = 0;
    if (pace < STILL && lag < STAND_REACH) {
      this.host.steer(slot, yaw, 0);
      if (!kept && this.host.steady(slot) && STANDS_ABOUT.has(poses.activity[civilian]!)) this.stoodFor[body] = stoodFor + dt;
      return;
    }
    // Pulled from the walker's path, not the torso: the torso's step sway fed back through the pull swings her facing a few times a second.
    this.host.path(slot, _path);
    if (trailing) {
      // Straight at her spot would be into the house whose corner she has turned.
      const next = 2 * body * WAY_MOST;
      this.host.steer(slot, detAtan2(this.way[next]! - _path.x, this.way[next + 1]! - _path.z), FASTEST);
      return;
    }
    const vx = detSin(yaw) * pace + CATCH_UP * (spotX - _path.x);
    const vz = detCos(yaw) * pace + CATCH_UP * (spotZ - _path.z);
    this.host.steer(slot, detAtan2(vx, vz), Math.min(this.limps[body] === 1 && lag <= LIMP_REACH ? LIMP_MPS : Math.max(FASTEST, pace), hypot2(vx, vz)));
  }

  /** Body `body` of `civilian` lies, or stands again after it was dragged, at `_torso`: her row is told of it (`fell`), and the body waits here for that. */
  private tellFall(body: number, civilian: number): void {
    if (this.fell === null || civilian >= this.held.length || !this.fell(civilian, _torso.x, _torso.z, this.host.takeRunner(this.slot[body]!))) return;
    this.limps[body] = 1;
    this.fellX[body] = _torso.x;
    this.fellZ[body] = _torso.z;
    this.fellUntil[body] = this.seconds + FALL_SECONDS;
    this.wayCount[body] = 0;
  }

  /** Her spot is at (x, z): the way body `body` is to follow to it goes by there. */
  private noteWay(body: number, x: number, z: number): void {
    const count = this.wayCount[body]!;
    if (count === WAY_MOST) return;
    const next = 2 * (body * WAY_MOST + count);
    if (count > 0 && hypot2(x - this.way[next - 2]!, z - this.way[next - 1]!) < WAY_STEP) return;
    this.way[next] = x;
    this.way[next + 1] = z;
    this.wayCount[body] = count + 1;
  }

  /** The points of her way that body `body`, at (x, z), has come to or gone past are dropped; whether it is still behind the last of them, which her spot is within `WAY_STEP` of. */
  private wayLeft(body: number, x: number, z: number): boolean {
    const { way } = this;
    const first = 2 * body * WAY_MOST;
    let count = this.wayCount[body]!;
    for (; count > 1; count--) {
      const gap = hypot2(way[first]! - x, way[first + 1]! - z);
      if (gap >= WAY_REACH && hypot2(way[first + 2]! - x, way[first + 3]! - z) >= gap) break;
      way.copyWithin(first, first + 2, first + 2 * count);
    }
    this.wayCount[body] = count;
    return count > 1;
  }

  /** Whether civilian `civilian` may have a body: shown, within `radius` of the eye, and, unless `hooked`, walking or standing about, on the street (not on a stoop) and not in a building. The hook (`hooked`) takes her wherever she is drawn and whatever she does: a counter, a seat, a stoop, a room, an arrest. */
  private eligible(poses: CrowdPoses, civilian: number, eyeX: number, eyeZ: number, radius: number, hooked = false): boolean {
    if (poses.shown[civilian] === 0) return false;
    if (!hooked && (civilian === this.posed || !BODY_ACTIVITY.has(poses.activity[civilian]!))) return false;
    const x = poses.x[civilian]!;
    const z = poses.z[civilian]!;
    if (hypot2(x - eyeX, z - eyeZ) > radius) return false;
    if (hooked) return true;
    if (poses.feetY[civilian]! - this.host.groundAt(x, z) > ON_STREET) return false;
    return !this.buildings.inside(poses.x, poses.z, civilian);
  }

  /** The nearest eligible civilians this machine's eye sees, without a body, take the free ones, nearest first, while there are any: the people, then the cats and dogs, whose bodies a person takes when there is no other. */
  private fill(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight | null): void {
    if (!this.passersHaveBodies) {
      while (this.giveUpFor(PLAYER_CLASS, eyeX, eyeZ));
      return;
    }
    if (sight !== null) sight.probe.radius = BODY_SIGHT_RADIUS;
    for (;;) {
      const isFull = this.count() >= this.size;
      if (isFull && this.toGiveUp(OWN_CLASS, eyeX, eyeZ) === NOBODY) return;
      let next = this.nearestWithout(poses, eyeX, eyeZ, sight, false);
      if (next === NOBODY && !isFull) next = this.nearestWithout(poses, eyeX, eyeZ, sight, true);
      if (next === NOBODY || (isFull && !this.giveUpFor(OWN_CLASS, eyeX, eyeZ)) || !this.give(poses, next)) return;
    }
  }

  /** The nearest person (or, `animals`, cat or dog a player comes at) who may have a body, has none and is seen, NOBODY for none. */
  private nearestWithout(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight | null, animals: boolean): number {
    let nearest = NOBODY;
    let nearestDistance = NEAR_RADIUS;
    for (let civilian = 0; civilian < this.held.length; civilian++) {
      if (this.bodyOf[civilian]! !== NOBODY || isAnimal(poses, civilian) !== animals || !this.eligible(poses, civilian, eyeX, eyeZ, nearestDistance) || (animals && !this.isMetSoon(poses, civilian))) continue;
      if (sight !== null) {
        sight.probe.x = poses.x[civilian]!;
        sight.probe.z = poses.z[civilian]!;
        if (!sight.seenAtProbe()) continue;
      }
      nearestDistance = hypot2(poses.x[civilian]! - eyeX, poses.z[civilian]! - eyeZ);
      nearest = civilian;
    }
    return nearest;
  }

  /** Whether the cat or dog body `body` stands for is still in a player's way, or was a moment ago. */
  private isTouched(body: number, poses: CrowdPoses, civilian: number): boolean {
    if (this.isMetSoon(poses, civilian)) this.touchedUntil[body] = this.seconds + TOUCH_KEEPS;
    return this.seconds < this.touchedUntil[body]!;
  }

  /** Whether a player on foot, this machine's own or another whose body stands here, will be at row `row` within `TOUCH_SOON` s, as the two go now. */
  private isMetSoon(poses: CrowdPoses, row: number): boolean {
    if (this.host.holds(OWN_PLAYER_SLOT) && this.isComingAt(OWN_PLAYER_SLOT, poses, row)) return true;
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY && this.classOf[body] === PLAYER_CLASS && this.isComingAt(this.slot[body]!, poses, row)) return true;
    return false;
  }

  private isComingAt(slot: number, poses: CrowdPoses, row: number): boolean {
    if (!this.host.motion(slot, _motion)) return false;
    const dx = poses.x[row]! - _motion.x;
    const dz = poses.z[row]! - _motion.z;
    const gap = hypot2(dx, dz);
    const pace = poses.speed[row]!;
    const closing = gap > 0 ? ((_motion.vx - detSin(poses.yaw[row]!) * pace) * dx + (_motion.vz - detCos(poses.yaw[row]!) * pace) * dz) / gap : 0;
    return gap - closing * TOUCH_SOON < TOUCH_M;
  }

  /** Stands a body for person `person`, who is in `poses`, in a free slot; false when there is none, or the world is not up yet. */
  private give(poses: CrowdPoses, person: number): boolean {
    const civilian = idOf(person, this.held.length);
    let body = 0;
    while (this.resident[body]! !== NOBODY) body++;
    const slot = this.nextSlot();
    if (slot < 0) return false;
    dressOfRow(poses, civilian, _look);
    const x = poses.x[civilian]!;
    const z = poses.z[civilian]!;
    const yaw = poses.yaw[civilian]!;
    const speed = poses.speed[civilian]!;
    // She stands where she is drawn: on the street the ground, off it (a stoop or a cellar the hook took her from) her feet.
    const ground = this.host.groundAt(x, z);
    const feet = Math.abs(poses.feetY[civilian]! - ground) > ON_STREET ? poses.feetY[civilian]! : ground;
    const started = this.host.start(x, feet, z, yaw, _look, slot, detSin(yaw) * speed, detCos(yaw) * speed);
    if (started < 0) return false;
    this.seat(body, person, started, isAnimal(poses, civilian) ? ANIMAL_CLASS : OWN_CLASS, _look);
    return true;
  }

  private release(body: number): void {
    this.host.stop(this.slot[body]!);
    this.forget(body);
  }

  /** Body `body`'s person has it no more: her bookkeeping is cleared (`drawn` only for a civilian). */
  private forget(body: number): void {
    const person = this.resident[body]!;
    this.bodyOf[person] = NOBODY;
    this.heldOf[kindOf(person, this.held.length)]![idOf(person, this.held.length)] = 0;
    if (person < this.held.length) this.drawn[person] = 0;
    this.resident[body] = NOBODY;
    this.slot[body] = NOBODY;
    this.followed[body] = 0;
  }

  /** Body `body` is `person`'s, standing in pool slot `slot`: this machine's own until `takeFor` has it follow a record. */
  private seat(body: number, person: number, slot: number, classOf: number, look: DriverLook): void {
    copyLook(look, this.looks[body]!);
    this.resident[body] = person;
    this.slot[body] = slot;
    this.downFor[body] = 0;
    this.triedFor[body] = 0;
    this.stoodFor[body] = 0;
    this.recovering[body] = 0;
    this.limps[body] = 0;
    this.wayCount[body] = 0;
    this.hookedUntil[body] = -Infinity;
    this.touchedUntil[body] = this.seconds + TOUCH_KEEPS;
    this.struckAt[body] = -Infinity;
    this.followed[body] = 0;
    this.classOf[body] = classOf;
    this.bodyOf[person] = body;
    this.heldOf[kindOf(person, this.held.length)]![idOf(person, this.held.length)] = 1;
    if (person < this.held.length) this.drawn[person] = 1;
  }

  /** A followed body goes where its record's target says (`followAnchor`); one the record has the walker stood again for is stood at the target in its kept look, and one the world no longer holds goes. */
  private follow(body: number): void {
    const slot = this.slot[body]!;
    if (!this.host.holds(slot) && !this.host.roped(slot)) return this.release(body);
    if (followAnchor(this.host, slot, this.target[body]!, this.cap[body]!) !== FOLLOW.restand) return;
    const t = this.target[body]!;
    this.host.stop(slot);
    const started = this.host.start(t.x, t.y - torsoOver(this.looks[body]!), t.z, t.heading, this.looks[body]!, slot, t.vx, t.vz);
    if (started < 0) return this.forget(body);
    this.slot[body] = started;
  }

  /** Person `person` (of class `classOf`: 1 players, 2 other recorded people) takes a body at `t`, following her record from now on at most `cap` m/s. With every body in use one of a higher class is given up first (`giveUpFor`). False when she has one, none can be given up, or the world has no slot. */
  takeFor(person: number, classOf: number, look: DriverLook, t: BodyMotion, cap: number, eyeX: number, eyeZ: number): boolean {
    if (this.bodyOf[person]! !== NOBODY) return false;
    if (this.count() === this.size && !this.giveUpFor(classOf, eyeX, eyeZ)) return false;
    const slot = this.nextSlot();
    if (slot < 0) return false;
    const started = this.host.start(t.x, t.y - torsoOver(look), t.z, t.heading, look, slot, t.vx, t.vz);
    if (started < 0) return false;
    let body = 0;
    while (this.resident[body]! !== NOBODY) body++;
    this.seat(body, person, started, classOf, look);
    this.followed[body] = 1;
    this.cap[body] = cap;
    copyMotion(t, this.target[body]!);
    return true;
  }

  /** The body of the highest class number above `classOf` (the farthest from the eye among those) that nothing holds, lies, recovers or has just been struck is let go; whether one was. */
  private giveUpFor(classOf: number, eyeX: number, eyeZ: number): boolean {
    const chosen = this.toGiveUp(classOf, eyeX, eyeZ);
    if (chosen === NOBODY) return false;
    this.release(chosen);
    return true;
  }

  /** The body `giveUpFor` lets go, NOBODY when there is none. */
  private toGiveUp(classOf: number, eyeX: number, eyeZ: number): number {
    let chosen = NOBODY;
    let chosenDistance = -1;
    for (let body = 0; body < this.size; body++) {
      if (this.resident[body]! === NOBODY || this.classOf[body]! <= classOf) continue;
      const slot = this.slot[body]!;
      if (this.host.roped(slot) || !this.host.torso(slot, _torso)) continue;
      if (this.seconds < this.hookedUntil[body]! || this.struckAt[body]! > -Infinity || this.recovering[body] === 1 || !this.host.steady(slot)) continue;
      const distance = hypot2(_torso.x - eyeX, _torso.z - eyeZ);
      if (chosen !== NOBODY && (this.classOf[body]! < this.classOf[chosen]! || (this.classOf[body] === this.classOf[chosen] && distance <= chosenDistance))) continue;
      chosen = body;
      chosenDistance = distance;
    }
    return chosen;
  }

  /** Person `person`'s body follows target `t` as a body of class `classOf`, at most `cap` m/s. */
  aim(person: number, t: BodyMotion, classOf: number, cap: number): void {
    const body = this.bodyOf[person]!;
    copyMotion(t, this.target[body]!);
    this.followed[body] = 1;
    this.classOf[body] = classOf;
    this.cap[body] = cap;
  }

  /** No record leads `person`'s body any more: a civilian's is this machine's own again and runs back to her spot, any other kind's goes, and so does one struck down whom a fresh frame has `gone` (the host's ragdoll went, with the ambulance or its time). */
  unfollow(person: number, gone: boolean): void {
    const body = this.bodyOf[person]!;
    if (body === NOBODY) return;
    if (person >= this.held.length) return this.release(body);
    this.followed[body] = 0;
    this.classOf[body] = OWN_CLASS;
    this.recovering[body] = 1;
    this.wayCount[body] = 0;
    this.downFor[body] = 0;
    this.triedFor[body] = 0;
    if (gone && this.struckAt[body]! > -Infinity) this.remove(person);
  }

  /** Person `person`'s body, followed or this machine's own, is let go whole: its dummy-world slot is freed and she has none (the host's record has her past `KEEP_RADIUS`, drawn as a figure). */
  releasePerson(person: number): void {
    const body = this.bodyOf[person]!;
    if (body !== NOBODY) this.release(body);
  }

  /** Whether a cable of this machine holds person `person`'s body. */
  ropedPerson(person: number): boolean {
    const body = this.bodyOf[person]!;
    return body !== NOBODY && this.host.roped(this.slot[body]!);
  }

  /** Person `person`'s body, when it stands, is knocked limp at its torso, launched at (vx, vy, vz) m/s. */
  knockPerson(person: number, vx: number, vy: number, vz: number): void {
    const body = this.bodyOf[person]!;
    if (body === NOBODY || !this.host.standing(this.slot[body]!) || !this.host.motion(this.slot[body]!, _motion)) return;
    _strike.guard = -1;
    _strike.car = -1;
    _strike.x = _motion.x;
    _strike.y = _motion.y;
    _strike.z = _motion.z;
    _strike.faceX = detSin(_motion.heading);
    _strike.faceZ = detCos(_motion.heading);
    _strike.vx = vx;
    _strike.vy = vy;
    _strike.vz = vz;
    this.host.knock(this.slot[body]!, _strike);
  }

  /** Person `person`'s body's torso, velocity, facing and posture into `out`; false when she has none. */
  motionOf(person: number, out: BodyMotion): boolean {
    const body = this.bodyOf[person]!;
    return body !== NOBODY && this.host.motion(this.slot[body]!, out);
  }

  /** The car of the player whose body is in pool slot `slot` (`capacity`: the crowd's residents), -1 for none. */
  playerOfSlot(slot: number, capacity: number): number {
    const person = this.personOfSlot(slot);
    return person === NOBODY || kindOf(person, capacity) !== BODY_KIND.player ? NOBODY : idOf(person, capacity);
  }

  /** Whether a body stands for person `person` here. */
  has(person: number): boolean {
    return this.bodyOf[person]! !== NOBODY;
  }

  /** The pool slot of person `person`'s body, -1 when she has none. */
  slotOfPerson(person: number): number {
    const body = this.bodyOf[person]!;
    return body === NOBODY ? NOBODY : this.slot[body]!;
  }

  /** Person `person`'s body's torso into `out`; false when she has none. */
  torsoOf(person: number, out: { x: number; y: number; z: number }): boolean {
    const body = this.bodyOf[person]!;
    return body !== NOBODY && this.host.torso(this.slot[body]!, out);
  }

  /** Where the body of civilian `civilian` is into `out` when that is not where the crowd has her: struck down, lying, held by a cable or not yet back in step. */
  strayed(civilian: number, out: { x: number; y: number; z: number }): boolean {
    const body = this.bodyOf[civilian]!;
    if (body === NOBODY) return false;
    const slot = this.slot[body]!;
    if (this.struckAt[body] === -Infinity && this.recovering[body] === 0 && this.limps[body] === 0 && !this.host.roped(slot) && this.host.standing(slot)) return false;
    return this.host.torso(slot, out);
  }

  /** Person `person`, whose body lies, is given a hand: it gets up now. */
  helpUp(person: number): void {
    const body = this.bodyOf[person]!;
    if (body !== NOBODY && this.struckAt[body] === -Infinity) this.downFor[body] = Math.max(this.downFor[body]!, WAITS_FOR_HAND);
  }

  /** Whether person `person`'s body is on its feet; false when she has none. */
  standing(person: number): boolean {
    const slot = this.slotOfPerson(person);
    return slot !== NOBODY && this.host.standing(slot);
  }

  /** Whether person `person`'s body is down, taken by the hook or not yet back at her spot: nobody has its leash then. */
  isAstray(person: number): boolean {
    const body = this.bodyOf[person]!;
    return body !== NOBODY && (this.recovering[body] === 1 || this.seconds < this.hookedUntil[body]! || this.host.roped(this.slot[body]!) || !this.host.standing(this.slot[body]!));
  }

  /** The pool slots, a bit each, of the bodies that are not drawn, since the crowd draws their people as it poses them (`drawAs`): a ray asks the crowd about those. */
  posedSlots(): number {
    let slots = 0;
    for (let body = 0; body < this.size; body++) {
      const person = this.resident[body]!;
      if (person !== NOBODY && person < this.held.length && this.drawn[person] === 0) slots |= 1 << this.slot[body]!;
    }
    return slots;
  }

  /** The person the body in pool slot `slot` stands for, -1 for none. */
  personOfSlot(slot: number): number {
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY && this.slot[body] === slot) return this.resident[body]!;
    return NOBODY;
  }

  /** How many bodies follow a record now. */
  followedCount(): number {
    let count = 0;
    for (let body = 0; body < this.size; body++) if (this.resident[body]! !== NOBODY && this.followed[body] === 1) count++;
    return count;
  }

  /** The person of the `at`th followed body (in body order), -1 past the last. */
  followedPerson(at: number): number {
    let seen = 0;
    for (let body = 0; body < this.size; body++) {
      if (this.resident[body]! === NOBODY || this.followed[body] !== 1) continue;
      if (seen++ === at) return this.resident[body]!;
    }
    return NOBODY;
  }

  /** Host: a record for each of its own bodies (a player's follows his) that a cable holds or the hook has pinned: its posture, flags, torso, velocity and facing. */
  writeHooked(out: BodyFrame): void {
    for (let body = 0; body < this.size; body++) {
      const civilian = this.resident[body]!;
      if (civilian === NOBODY || (civilian >= this.held.length && this.followed[body] === 1)) continue;
      const slot = this.slot[body]!;
      const roped = this.host.roped(slot);
      const pinned = this.seconds < this.hookedUntil[body]!;
      if ((!roped && !pinned) || !this.host.motion(slot, _motion)) continue;
      if (!this.putRecord(out, civilian, _motion.posture | (roped ? BODY_FLAG.roped : 0) | (pinned ? BODY_FLAG.pinned : 0))) return;
    }
  }

  /** Host: a record for every other body of its own that is struck, recovering or not on its feet, with its posture, so a guest lays and gets her up as the host's does. */
  writeUnfree(out: BodyFrame): void {
    for (let body = 0; body < this.size; body++) {
      const civilian = this.resident[body]!;
      if (civilian === NOBODY || this.followed[body] === 1) continue;
      const slot = this.slot[body]!;
      if (this.host.roped(slot) || this.seconds < this.hookedUntil[body]!) continue;
      if (this.struckAt[body]! === -Infinity && this.recovering[body] === 0 && this.host.standing(slot)) continue;
      if (!this.host.motion(slot, _motion) || !this.putRecord(out, civilian, _motion.posture)) return;
    }
  }

  /** A record of person `person` in `state` from `_motion`; false when the frame is full. */
  private putRecord(out: BodyFrame, person: number, state: number): boolean {
    const at = addBodyRecord(out, kindOf(person, this.held.length), idOf(person, this.held.length), state);
    if (at < 0) return false;
    out.pos[3 * at] = _motion.x;
    out.pos[3 * at + 1] = _motion.y;
    out.pos[3 * at + 2] = _motion.z;
    out.vel[3 * at] = _motion.vx;
    out.vel[3 * at + 1] = _motion.vy;
    out.vel[3 * at + 2] = _motion.vz;
    out.heading[at] = _motion.heading;
    return true;
  }
}
