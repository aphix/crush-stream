import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import { STREAM } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentPick } from "../ai/civilians/civilian-draws.ts";
import { LookRay, type Meeting, placeMet } from "../ai/civilians/civilian-look.ts";
import { STRIKE_SECONDS, struckAt, swingNumber } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ, GRAVITY } from "../kernel/constants.ts";
import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { rangeSiteOf, rangeTees, TEES } from "../world/openworld/roof-range.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";

/** Golf balls in the air or lying where they came to rest, at once: the oldest goes for one more. */
export const GOLF_BALLS = 24;
/** What a ball does: there is none, it is on its way, it lies. */
export const BALL = { none: 0, flies: 1, lies: 2 } as const;

/** What draws the balls, seen from (eyeX, eyeY, eyeZ) once a frame. */
export type GolfBallDrawing = { update(balls: OpenWorldGolf, eyeX: number, eyeY: number, eyeZ: number): void; dispose(): void };

/** A drive off the roof: how fast (m/s) and how steep (rad) it leaves at the least and the most, and how far (rad) to either side of straight over the park. */
const SPEED = { least: 24, most: 43 } as const;
const LOFT = { least: 0.25, most: 0.66 } as const;
const ASIDE = 0.95;
/** The most a slice or a hook bends it (m/s²). */
const BEND = 2.4;
/** Nobody aims within this (rad) of the school while children are about: from an hour before its bell to an hour after. */
const CLEAR_OF_SCHOOL = 0.24;
const SCHOOL_MARGIN_HOURS = 1;
/** Of its speed into what it meets a ball keeps this much, of its speed along it this much; slower than this (m/s) off the ground it stays there. */
const BOUNCE = 0.46;
const GRIP = 0.62;
const REST_SPEED = 0.9;
/** A bounce leaves it this far (m) clear of the wall. */
const CLEARANCE = 0.02;
/** It lies this long (s) before somebody has picked it up, and is given up on after this long in all. */
const LIES_SECONDS = 12;
const GONE_SECONDS = 40;
/** The draws of a drive are this fine. */
const FINE = 4096;
/** Draws a drive takes from its stream. */
const DRAWS = 4;

const STEP = 1 / FRAME_HZ;
const _ray = new LookRay();
const _wall: Meeting = { index: -1, along: Infinity };

/**
 * The balls hit off the roofs over the park. Each is a function of the city's seed, its mat and the number of its swing, flown in whole steps from the moment it was struck: every machine of a room has the same
 * ball in the same place at the same crowd second, and nothing is sent.
 */
export class OpenWorldGolf {
  readonly x = new Float64Array(GOLF_BALLS);
  readonly y = new Float64Array(GOLF_BALLS);
  readonly z = new Float64Array(GOLF_BALLS);
  readonly vx = new Float64Array(GOLF_BALLS);
  readonly vy = new Float64Array(GOLF_BALLS);
  readonly vz = new Float64Array(GOLF_BALLS);
  readonly state = new Uint8Array(GOLF_BALLS);
  /** By mat: 1 while its golfer has a ball before her feet; where (x, y, z). */
  readonly teed = new Uint8Array(TEES.length);
  readonly tees: Float64Array;
  /** How many balls there are to draw, those on the mats among them. */
  shown = 0;
  /** The bend of each one's way, along x and z (m/s²). */
  private readonly bendX = new Float64Array(GOLF_BALLS);
  private readonly bendZ = new Float64Array(GOLF_BALLS);
  /** The crowd second it was struck at, how many steps it has flown since, and the step it came to rest at. */
  private readonly struck = new Float64Array(GOLF_BALLS).fill(-Infinity);
  private readonly flown = new Int32Array(GOLF_BALLS);
  private readonly restedAt = new Int32Array(GOLF_BALLS);
  private readonly lastSwing = new Int32Array(TEES.length).fill(-1);
  /** The way (rad) straight over the park, and from each mat to the school. */
  private readonly ahead: number;
  private readonly toSchool: Float64Array;
  private readonly range: number;
  private readonly school: number;
  private readonly map: OpenWorldMap;

  constructor(map: OpenWorldMap) {
    this.map = map;
    const roofs = map.roofs?.map(({ roof }) => roof) ?? [];
    const site = rangeSiteOf(map.places, roofs);
    this.range = site === null ? -1 : map.places.findIndex((place) => place.name === PLACE_NAMES.range);
    this.school = map.places.findIndex((place) => place.name === PLACE_NAMES.school);
    const { tees, ahead } = site === null ? { tees: new Float64Array(3 * TEES.length), ahead: 0 } : rangeTees({ hatch: roofs[site.hatch]!, home: roofs[site.home]! });
    this.tees = tees;
    this.ahead = ahead;
    const school = map.places[this.school];
    this.toSchool = Float64Array.from(TEES, (_, tee) => (school === undefined ? Infinity : detAtan2(school.x - tees[3 * tee]!, school.z - tees[3 * tee + 2]!)));
  }

  /** Once a frame: whoever strikes a ball on the range sends it off, and those on their way fly on. */
  frame(crowd: Pick<CivilianCrowd, "state" | "poses" | "crowdSeconds">): void {
    if (this.range < 0) return;
    const { state, poses, crowdSeconds } = crowd;
    const seats = state.venues.seatBase[this.range]!;
    for (let tee = 0; tee < TEES.length; tee++) {
      const golfer = state.seatOwner[seats + tee]!;
      const swings = golfer >= 0 && poses.shown[golfer] === 1 && poses.activity[golfer] === ACTIVITY.teeOff;
      this.teed[tee] = swings && poses.activityClock[golfer]! < STRIKE_SECONDS ? 1 : 0;
      if (!swings || this.teed[tee] === 1) continue;
      const swing = swingNumber(tee, crowdSeconds);
      if (swing === this.lastSwing[tee]) continue;
      this.lastSwing[tee] = swing;
      const { opensAt, openHours } = state.venues;
      const hour = hourOfDay(tickAt(struckAt(tee, swing)), state.startHour);
      const schoolDay = this.school >= 0 && hour >= opensAt[this.school]! - SCHOOL_MARGIN_HOURS && hour < opensAt[this.school]! + openHours[this.school]! + SCHOOL_MARGIN_HOURS;
      this.strike(state.seed, tee, swing, schoolDay);
    }
    this.advance(crowdSeconds);
  }

  /** The ball of swing `swing` on mat `tee` leaves it, `schoolDay` wide of the school; its number. */
  strike(seed: number, tee: number, swing: number, schoolDay: boolean): number {
    let ball = 0;
    for (let at = 0; at < GOLF_BALLS && this.state[ball] !== BALL.none; at++) if (this.state[at] === BALL.none || this.struck[at]! < this.struck[ball]!) ball = at;
    const draw = (which: number): number => residentPick(seed, tee, STREAM.golf, -(swing * DRAWS + which) - 2, FINE) / FINE;
    let way = this.ahead + (2 * draw(0) - 1) * ASIDE;
    const off = way - this.toSchool[tee]!;
    if (schoolDay && Math.abs(off) < CLEAR_OF_SCHOOL) way += off < 0 ? -CLEAR_OF_SCHOOL : CLEAR_OF_SCHOOL;
    const loft = LOFT.least + (LOFT.most - LOFT.least) * draw(1);
    const speed = SPEED.least + (SPEED.most - SPEED.least) * draw(2);
    // A bend never brings one back over the school either: it goes the way it already leans.
    const bend = (schoolDay ? (off < 0 ? -1 : 1) * draw(3) : 2 * draw(3) - 1) * BEND;
    const sin = detSin(way);
    const cos = detCos(way);
    this.x[ball] = this.tees[3 * tee]!;
    this.y[ball] = this.tees[3 * tee + 1]!;
    this.z[ball] = this.tees[3 * tee + 2]!;
    this.vx[ball] = speed * detCos(loft) * sin;
    this.vy[ball] = speed * detSin(loft);
    this.vz[ball] = speed * detCos(loft) * cos;
    this.bendX[ball] = bend * cos;
    this.bendZ[ball] = -bend * sin;
    this.struck[ball] = struckAt(tee, swing);
    this.flown[ball] = 0;
    this.state[ball] = BALL.flies;
    return ball;
  }

  /** Flies every ball on to crowd second `seconds`, and takes away those that have lain long enough. */
  advance(seconds: number): void {
    this.shown = 0;
    for (let tee = 0; tee < TEES.length; tee++) this.shown += this.teed[tee]!;
    for (let ball = 0; ball < GOLF_BALLS; ball++) {
      if (this.state[ball] === BALL.none) continue;
      const age = seconds - this.struck[ball]!;
      // Before it was struck: the clock was set back.
      if (age < 0 || age > GONE_SECONDS) {
        this.state[ball] = BALL.none;
        continue;
      }
      const steps = Math.floor(age * FRAME_HZ);
      while (this.flown[ball]! < steps && this.state[ball] === BALL.flies) this.fly(ball);
      if (this.state[ball] === BALL.lies && steps - this.restedAt[ball]! > LIES_SECONDS * FRAME_HZ) this.state[ball] = BALL.none;
      else this.shown++;
    }
  }

  /** One step of one ball: on through the air, off a wall, a roof or the ground. */
  private fly(ball: number): void {
    this.flown[ball] = this.flown[ball]! + 1;
    this.vx[ball] = this.vx[ball]! + this.bendX[ball]! * STEP;
    this.vy[ball] = this.vy[ball]! - GRAVITY * STEP;
    this.vz[ball] = this.vz[ball]! + this.bendZ[ball]! * STEP;
    const speed = hypot3(this.vx[ball]!, this.vy[ball]!, this.vz[ball]!);
    _ray.eyeX = this.x[ball]!;
    _ray.eyeY = this.y[ball]!;
    _ray.eyeZ = this.z[ball]!;
    _ray.dirX = this.vx[ball]! / speed;
    _ray.dirY = this.vy[ball]! / speed;
    _ray.dirZ = this.vz[ball]! / speed;
    const wall = placeMet(this.map, _ray, speed * STEP, _wall);
    const on = Math.min(speed * STEP, wall.along);
    this.x[ball] = _ray.eyeX + _ray.dirX * on;
    this.y[ball] = _ray.eyeY + _ray.dirY * on;
    this.z[ball] = _ray.eyeZ + _ray.dirZ * on;
    if (wall.index >= 0) {
      this.offWall(ball, wall.index);
      return;
    }
    const ground = activeGround().heightAt(this.x[ball]!, this.z[ball]!);
    if (this.y[ball]! > ground) return;
    // Back to where its way met the ground: on from there it may already be under a wall.
    const back = _ray.eyeY > ground ? (ground - this.y[ball]!) / (_ray.eyeY - this.y[ball]!) : 0;
    this.x[ball] = this.x[ball]! + (_ray.eyeX - this.x[ball]!) * back;
    this.z[ball] = this.z[ball]! + (_ray.eyeZ - this.z[ball]!) * back;
    this.y[ball] = ground;
    this.offLevel(ball);
  }

  /** Ball `ball` has met building `place`: it comes off its roof or off whichever wall it is at. */
  private offWall(ball: number, place: number): void {
    const { x, z, yaw, depth, width } = this.map.places[place]!;
    const cos = detCos(yaw);
    const sin = detSin(yaw);
    const dx = this.x[ball]! - x;
    const dz = this.z[ball]! - z;
    const deep = dx * cos - dz * sin;
    const across = dx * sin + dz * cos;
    const byFront = Math.abs(Math.abs(deep) - depth / 2);
    const bySide = Math.abs(Math.abs(across) - width / 2);
    const face = byFront < bySide ? Math.sign(deep) : 0;
    const side = byFront < bySide ? 0 : Math.sign(across);
    const outX = face * cos + side * sin;
    const outZ = side * cos - face * sin;
    const into = this.vx[ball]! * outX + this.vz[ball]! * outZ;
    // Not at a wall, or at the roof's very edge and on its way out over it: it came down on the roof.
    if (Math.min(byFront, bySide) > CLEARANCE / 2 || into >= 0) {
      this.y[ball] = this.y[ball]! + CLEARANCE;
      this.offLevel(ball);
      return;
    }
    this.vx[ball] = (this.vx[ball]! - into * outX) * GRIP - BOUNCE * into * outX;
    this.vz[ball] = (this.vz[ball]! - into * outZ) * GRIP - BOUNCE * into * outZ;
    this.x[ball] = this.x[ball]! + CLEARANCE * outX;
    this.z[ball] = this.z[ball]! + CLEARANCE * outZ;
    this.straighten(ball);
  }

  /** Ball `ball` has come down on the ground or a roof: up again, or there to stay. */
  private offLevel(ball: number): void {
    this.vy[ball] = -this.vy[ball]! * BOUNCE;
    this.vx[ball] = this.vx[ball]! * GRIP;
    this.vz[ball] = this.vz[ball]! * GRIP;
    this.straighten(ball);
    if (this.vy[ball]! > REST_SPEED || hypot2(this.vx[ball]!, this.vz[ball]!) > 2 * REST_SPEED) return;
    this.state[ball] = BALL.lies;
    this.restedAt[ball] = this.flown[ball]!;
  }

  /** Its spin is spent on the first thing it meets. */
  private straighten(ball: number): void {
    this.bendX[ball] = 0;
    this.bendZ[ball] = 0;
  }
}
