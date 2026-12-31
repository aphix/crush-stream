import { CENTIMETRES_PER_METRE, EVENT_WORD, MINUTES_PER_GAME_DAY, NEWS, PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { LookRay } from "../ai/civilians/civilian-look.ts";
import { placeOfDeed } from "../ai/civilians/society-rumors.ts";
import { FRAME_HZ, GRAVITY } from "../kernel/constants.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import { HEAD_OVER_TORSO } from "../present/walker-camera.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";

/** Swings in a hundred that go for a player's head, if there is a player to go for. */
const HEAD_SHOTS = 3;
/** With the police after him the golfers help: so many in a hundred after `after` s of the chase, evenly more until then, and no two balls at him closer than `apart` s: he has to get up and run on. */
const CHASED = { shots: 40, after: 90, apart: 20 } as const;
/** How near (m) to the middle of a player's head a ball hits it: the head's own half and a ball's, and a little. */
const HEAD_RADIUS = 0.2;
/** A golfer's eyes over her ball (m), and how far off (m) a player is worth it. */
const EYES = 1.6;
const RANGE = { nearest: 20, farthest: 110 } as const;
/** The ball goes as fast as this over the ground (m/s), but leaves the mat at least this steeply (up for along), over the parapet: down to somebody near it goes slower. */
const FASTEST = 38;
const STEEPNESS = 0.2;
/** A golfer leads him by his walk, and by the time that takes the ball once more. */
const LEADS = 2;
/** Nobody aims within this (rad) of the way to the school while children are about. */
export const CLEAR_OF_SCHOOL = 0.24;

/** Whether the way (dx, dz) from a mat leads to the school, which lies `toSchool` (rad) from it; NaN while no children are about. */
export const leadsToSchool = (dx: number, dz: number, toSchool: number): boolean => Math.abs(detAtan2(dx, dz) - toSchool) < CLEAR_OF_SCHOOL;

/** How many steps a ball takes to a head `far` m off over the ground and `up` m over the mat. */
export function headSteps(far: number, up: number): number {
  const over = STEEPNESS * far - up;
  const pace = over > 0 ? Math.min(FASTEST, far * Math.sqrt(GRAVITY / (2 * over))) : FASTEST;
  return Math.ceil((far / pace) * FRAME_HZ);
}

/** A `golfHead` event's subject: the mat, and over this how high (cm) the ball is aimed. */
const MATS = 4;
const headSubject = (tee: number, y: number): number => tee + MATS * Math.max(0, Math.min(EVENT_WORD / MATS - 1, Math.round(y * CENTIMETRES_PER_METRE)));
export const matOfHead = (subject: number): number => subject % MATS;
export const heightOfHead = (subject: number): number => Math.floor(subject / MATS) / CENTIMETRES_PER_METRE;

/** Swings in a hundred that go for the head of one whom the police have been after for `chased` s (under 0: nobody is after him). */
const shotsAt = (chased: number): number => (chased < 0 ? HEAD_SHOTS : HEAD_SHOTS + (CHASED.shots - HEAD_SHOTS) * Math.min(1, chased / CHASED.after));

/** What the shots at heads need of the city and the engine. */
export type HeadPorts = {
  /** Where player `actor`'s torso is and how he moves, into `out`; false while he is not on foot. */
  actorPlace(actor: number, out: ActorPlace): boolean;
  /** Host: whether player `actor` may be shot at: on his feet and his own master, not just set down, no menu before him. */
  isFair(actor: number): boolean;
  /** How many seconds the police have been after player `actor`, under 0 while they are not. */
  chasedFor(actor: number): number;
  /** Whether nothing that hides a man stands between two points: a house, a roof's edge, a tree's crown. */
  isClear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  /** Player `victim` has a ball `golfer` hit in his face at (x, y, z), on its way along (dirX, dirZ); `isHelp`: the police are after him. */
  struck(victim: number, golfer: number, x: number, y: number, z: number, dirX: number, dirZ: number, isHelp: boolean): void;
};

/**
 * Now and then a golfer on the roofs goes for the head of a player in the street. The host picks him, and the spot: where he will be if he walks on as he does. That goes to every machine as an event, so all fly the
 * same ball, and it goes where it was aimed: whoever steps aside, stops or ducks behind something is missed. The longer the police are after somebody, the more of them do.
 */
export class GolfHeads {
  private readonly crowd: CivilianCrowd;
  private readonly ports: HeadPorts;
  private readonly place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
  /** Where the player looked at would be hit. */
  private readonly ahead = new Float64Array(3);
  /** The game day each player last had such a ball aimed at him with nobody after him: one a day is enough. */
  private readonly aimedDay = new Int32Array(PLAYER_ACTORS).fill(-1);
  /** The crowd second of the last one at all. */
  private readonly aimedAt = new Float64Array(PLAYER_ACTORS).fill(-Infinity);

  constructor(crowd: CivilianCrowd, ports: HeadPorts) {
    this.crowd = crowd;
    this.ports = ports;
  }

  /** Host: the golfer on mat `tee`, its ball at (x, y, z), goes for the nearest player there is to go for by `roll`, this swing's own draw (0 to 100): `aim` is where, and every machine is told. False for nobody, and on a guest's machine. */
  find(tee: number, roll: number, x: number, y: number, z: number, toSchool: number, aim: Float64Array): boolean {
    if (roll >= CHASED.shots) return false;
    const { crowdSeconds } = this.crowd;
    const day = Math.floor(crowdSeconds / MINUTES_PER_GAME_DAY);
    let nearest: number = RANGE.farthest;
    let victim = -1;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const chased = this.ports.chasedFor(actor);
      if (roll >= shotsAt(chased) || crowdSeconds - this.aimedAt[actor]! < CHASED.apart || (chased < 0 && this.aimedDay[actor] === day)) continue;
      if (!this.ports.isFair(actor) || !this.ports.actorPlace(actor, this.place)) continue;
      const { place } = this;
      const head = place.y + HEAD_OVER_TORSO;
      const far = hypot2(place.x - x, place.z - z);
      if (far >= nearest || far < RANGE.nearest || leadsToSchool(place.x - x, place.z - z, toSchool) || !this.ports.isClear(x, y + EYES, z, place.x, head, place.z)) continue;
      this.lead(x, z, head - y);
      // Whoever is about to walk behind something is let go.
      if (!this.ports.isClear(x, y + EYES, z, this.ahead[0]!, head, this.ahead[2]!)) continue;
      nearest = far;
      victim = actor;
      this.ahead[1] = head;
      aim.set(this.ahead);
    }
    if (victim < 0 || !this.crowd.raiseGolfHead(headSubject(tee, aim[1]!), aim[0]!, aim[2]!)) return false;
    this.aimedAt[victim] = crowdSeconds;
    if (this.ports.chasedFor(victim) < 0) this.aimedDay[victim] = day;
    // To the centimetre, as the others hear it.
    for (let axis = 0; axis < 3; axis++) aim[axis] = Math.round(aim[axis]! * CENTIMETRES_PER_METRE) / CENTIMETRES_PER_METRE;
    return true;
  }

  /** Where he is by the time a ball from (x, z) gets there, his head `up` m over it, into `ahead`. */
  private lead(x: number, z: number, up: number): void {
    const { ahead, place } = this;
    ahead[0] = place.x;
    ahead[2] = place.z;
    for (let guess = 0; guess < LEADS; guess++) {
      const seconds = headSteps(hypot2(ahead[0]! - x, ahead[2]! - z), up) / FRAME_HZ;
      ahead[0] = place.x + place.velocityX * seconds;
      ahead[2] = place.z + place.velocityZ * seconds;
    }
  }

  /** How far (m) along `ray` a ball `golfer` hit meets a player's head within `reach`; Infinity for none. */
  meet(ray: LookRay, reach: number, golfer: number): number {
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (!this.ports.actorPlace(actor, this.place)) continue;
      const x = this.place.x - ray.eyeX;
      const y = this.place.y + HEAD_OVER_TORSO - ray.eyeY;
      const z = this.place.z - ray.eyeZ;
      const along = x * ray.dirX + y * ray.dirY + z * ray.dirZ;
      if (along <= 0 || along >= reach || x * x + y * y + z * z - along * along > HEAD_RADIUS * HEAD_RADIUS) continue;
      const level = hypot2(ray.dirX, ray.dirZ);
      const isHelp = this.ports.chasedFor(actor) >= 0;
      this.ports.struck(actor, golfer, ray.eyeX + along * ray.dirX, ray.eyeY + along * ray.dirY, ray.eyeZ + along * ray.dirZ, level > STRAIGHT_UP ? ray.dirX / level : 0, level > STRAIGHT_UP ? ray.dirZ / level : 1, isHelp);
      this.crowd.raiseNews(isHelp ? NEWS.golfPeace : NEWS.golfHead, golfer, placeOfDeed(this.crowd.state, this.place.x, this.place.z));
      return along;
    }
    return Infinity;
  }
}
