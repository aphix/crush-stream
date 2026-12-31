import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import { MINUTES_PER_GAME_DAY, STREAM } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentPick } from "../ai/civilians/civilian-draws.ts";
import { LookRay, type Meeting, placeMet } from "../ai/civilians/civilian-look.ts";
import { STRIKE_SECONDS, struckAt, swingNumber } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ, GRAVITY } from "../kernel/constants.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { type SoundMat, surfaceSoundMat } from "../present/hit-sound.ts";
import { PANE_CRACK_IMPULSE } from "../present/hit-synth.ts";
import type { AudioEffects } from "./engine-audio-effects.ts";
import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { activeGround } from "../world/ground.ts";
import { rangeSiteOf, rangeTees, TEES } from "../world/openworld/roof-range.ts";
import { FACADE_FACE, roomPlaceOf, roomWindows } from "../world/openworld/facade-windows.ts";
import type { OpenWorldMap, Place } from "../world/openworld/walk-graph.ts";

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
const DRAWS = 8;

/** One swing in so many goes badly wrong: it leaves well to one side and bends back (m/s²), onto something. */
const BAD_SHOT = 8;
const SLICE = 3.4;
/** What a bad shot finds, by a draw: up to the first share a window, up to the second a standing car, else a grown-up in the park; a window where there is no such car or nobody. */
const FINDS = { window: 0.4, car: 0.75 } as const;
/** It flies so fast (m/s) over the ground, and leaves the roof at least this steeply (m/s up), to clear the parapet. */
const BAD_PACE = 25;
const BAD_RISE = 5;
/** Windows over the park are those of the houses beyond it, this far (m) out and no farther to a side than this. */
const BEYOND_PARK = { z: 40, x: 60 } as const;
/** Cracked panes to be seen at once, and how long (s) before a glazier has been: a game day. */
export const CRACKS = 8;
const MENDED_AFTER = MINUTES_PER_GAME_DAY;
/** A crack is drawn this far (m) before its pane. */
const PROUD = 0.04;
/** Under this height (m) a ball can meet somebody or a car, and it goes up from there this fast (m/s). */
const LOW = 2.4;
const UP_OFF = 1.6;

/** What the balls find over the city (`GolfHits`). */
export type GolfTargets = {
  person(share: number, out: Float64Array): boolean;
  standingCar(share: number, out: Float64Array): boolean;
  /** How far (m) along `ray` a ball `golfer` hit meets somebody or a car within `reach`; Infinity for neither. */
  meet(ray: LookRay, reach: number, golfer: number): number;
  /** A pane at (x, z) was cracked by a ball `golfer` hit. */
  cracked(x: number, z: number, golfer: number): void;
};

/** The club is heard from this long (s) before it meets the ball: the whoosh is at its loudest as it does. */
const WHOOSH_LEAD = 0.2;
/** What happened longer ago than this (s) is not heard any more: a machine that catches up flies its balls in silence. */
const HEARD_LATE = 0.25;
/** A ball that comes down on something hard at this speed (m/s) is as loud as it gets; on something soft it sounds as a hit of rubber at this share of its speed. */
const LOUD_LANDING = 25;
const SOFT_LANDING = 0.15;
const SOFT: Partial<Record<SoundMat, true>> = { grass: true, dirt: true, sand: true, mud: true, gravel: true };

/** Floats a window: x, y, z and the way (rad) it looks out. */
const WINDOW = 4;

/** The windows on the street fronts beyond the park, none within the school's reach. */
function windowsBeyond(places: readonly Place[], school: number): Float64Array {
  const out: number[] = [];
  const { x: schoolX, width: schoolWidth } = places[school] ?? { x: Infinity, width: 0 };
  for (const place of places) {
    const cos = detCos(place.yaw);
    const sin = detSin(place.yaw);
    const room = place.doorNode < 0 || place.host !== undefined ? null : roomPlaceOf(place);
    // Their fronts look back over the park: out of the front is (cos, -sin).
    if (room === null || place.z < BEYOND_PARK.z || Math.abs(place.x) > BEYOND_PARK.x || sin < 0.9 || Math.abs(place.x - schoolX) < schoolWidth) continue;
    for (const { face, along0, along1, y0, y1 } of roomWindows(room)) {
      if (face !== FACADE_FACE.street) continue;
      const along = (along0 + along1) / 2;
      out.push(place.x + (place.depth / 2) * cos + along * sin, (y0 + y1) / 2, place.z - (place.depth / 2) * sin + along * cos, detAtan2(cos, -sin));
    }
  }
  return Float64Array.from(out);
}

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
  /** The cracked panes: where (x, y, z), the way (rad) each looks out, and the crowd second it was cracked at (-Infinity: none). */
  readonly crackAt = new Float64Array(3 * CRACKS);
  readonly crackYaw = new Float64Array(CRACKS);
  readonly crackedAt = new Float64Array(CRACKS).fill(-Infinity);
  /** How many panes are cracked now. */
  cracked = 0;
  /** By ball, the resident who hit it. */
  private readonly golfer = new Int32Array(GOLF_BALLS).fill(-1);
  /** By ball, the window (`windows`) it is on its way to; -1 for none. */
  private readonly window = new Int16Array(GOLF_BALLS).fill(-1);
  /** By ball, 1 once it has met somebody or a car: it meets nobody and no other after that. */
  private readonly spent = new Uint8Array(GOLF_BALLS);
  /** The windows a bad shot may find: x, y, z, the way out, a window. */
  private readonly windows: Float64Array;
  private readonly aim = new Float64Array(3);
  private readonly targets: GolfTargets | null;
  private readonly sounds: Pick<AudioEffects, "cityEffect" | "cityHit"> | undefined;
  /** By mat, the last swing whose club was heard; and the crowd second the balls are flown on to. */
  private readonly lastWhoosh = new Int32Array(TEES.length).fill(-1);
  private now = 0;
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

  constructor(map: OpenWorldMap, targets: GolfTargets | null = null, sounds?: Pick<AudioEffects, "cityEffect" | "cityHit">) {
    this.map = map;
    this.targets = targets;
    this.sounds = sounds;
    const roofs = map.roofs?.map(({ roof }) => roof) ?? [];
    const site = rangeSiteOf(map.places, roofs);
    this.range = site === null ? -1 : map.places.findIndex((place) => place.name === PLACE_NAMES.range);
    this.school = map.places.findIndex((place) => place.name === PLACE_NAMES.school);
    const { tees, ahead } = site === null ? { tees: new Float64Array(3 * TEES.length), ahead: 0 } : rangeTees({ hatch: roofs[site.hatch]!, home: roofs[site.home]! });
    this.tees = tees;
    this.ahead = ahead;
    const school = map.places[this.school];
    this.windows = windowsBeyond(map.places, this.school);
    this.toSchool = Float64Array.from(TEES, (_, tee) => (school === undefined ? Infinity : detAtan2(school.x - tees[3 * tee]!, school.z - tees[3 * tee + 2]!)));
  }

  /** Once a frame: whoever strikes a ball on the range sends it off, and those on their way fly on. */
  frame(crowd: Pick<CivilianCrowd, "state" | "poses" | "crowdSeconds">): void {
    if (this.range < 0) return;
    const { state, poses, crowdSeconds } = crowd;
    this.now = crowdSeconds;
    const seats = state.venues.seatBase[this.range]!;
    for (let tee = 0; tee < TEES.length; tee++) {
      const golfer = state.seatOwner[seats + tee]!;
      const swings = golfer >= 0 && poses.shown[golfer] === 1 && poses.activity[golfer] === ACTIVITY.teeOff;
      this.teed[tee] = swings && poses.activityClock[golfer]! < STRIKE_SECONDS ? 1 : 0;
      if (!swings) continue;
      const swing = swingNumber(tee, crowdSeconds);
      if (this.teed[tee] === 1) {
        if (swing === this.lastWhoosh[tee] || poses.activityClock[golfer]! < STRIKE_SECONDS - WHOOSH_LEAD) continue;
        this.lastWhoosh[tee] = swing;
        this.sounds?.cityEffect(EFFECT.whoosh, 1, this.tees[3 * tee]!, this.tees[3 * tee + 1]!, this.tees[3 * tee + 2]!);
        continue;
      }
      if (swing === this.lastSwing[tee]) continue;
      this.lastSwing[tee] = swing;
      const { opensAt, openHours } = state.venues;
      const hour = hourOfDay(tickAt(struckAt(tee, swing)), state.startHour);
      const schoolDay = this.school >= 0 && hour >= opensAt[this.school]! - SCHOOL_MARGIN_HOURS && hour < opensAt[this.school]! + openHours[this.school]! + SCHOOL_MARGIN_HOURS;
      this.golfer[this.strike(state.seed, tee, swing, schoolDay)] = golfer;
    }
    this.advance(crowdSeconds);
  }

  /** The ball of swing `swing` on mat `tee` leaves it, `schoolDay` wide of the school; its number. */
  strike(seed: number, tee: number, swing: number, schoolDay: boolean): number {
    const ball = this.freeBall();
    const draw = (which: number): number => residentPick(seed, tee, STREAM.golf, -(swing * DRAWS + which) - 2, FINE) / FINE;
    this.x[ball] = this.tees[3 * tee]!;
    this.y[ball] = this.tees[3 * tee + 1]!;
    this.z[ball] = this.tees[3 * tee + 2]!;
    this.struck[ball] = struckAt(tee, swing);
    this.flown[ball] = 0;
    this.state[ball] = BALL.flies;
    this.window[ball] = -1;
    this.spent[ball] = 0;
    if (draw(4) * BAD_SHOT < 1 && this.find(ball, draw(5), draw(6), schoolDay ? this.toSchool[tee]! : NaN)) this.slice(ball, draw(7) < 0.5 ? -SLICE : SLICE);
    else this.drive(ball, tee, schoolDay, draw);
    if (this.isHeard(ball)) this.sounds?.cityEffect(EFFECT.clubStrike, 1, this.x[ball]!, this.y[ball]!, this.z[ball]!);
    return ball;
  }

  /** A ball there is none of yet, or the oldest. */
  private freeBall(): number {
    let ball = 0;
    for (let at = 0; at < GOLF_BALLS && this.state[ball] !== BALL.none; at++) if (this.state[at] === BALL.none || this.struck[at]! < this.struck[ball]!) ball = at;
    return ball;
  }

  /** What a bad shot finds, into `aim`: `what` says of which kind, `share` which one. False for nothing, and for a car or somebody on the way `toSchool` (rad; NaN while no children are about). */
  private find(ball: number, what: number, share: number, toSchool: number): boolean {
    if (what >= FINDS.window && this.targets !== null) {
      if (what < FINDS.car ? this.targets.standingCar(share, this.aim) : this.targets.person(share, this.aim)) return !(Math.abs(detAtan2(this.aim[0]! - this.x[ball]!, this.aim[2]! - this.z[ball]!) - toSchool) < CLEAR_OF_SCHOOL);
    }
    const count = this.windows.length / WINDOW;
    if (count === 0) return false;
    const window = Math.floor(share * count);
    this.window[ball] = window;
    for (let axis = 0; axis < 3; axis++) this.aim[axis] = this.windows[window * WINDOW + axis]!;
    return true;
  }

  /** Ball `ball` leaves so that a steady bend of `bend` m/s² brings it to `aim`. */
  private slice(ball: number, bend: number): void {
    const dx = this.aim[0]! - this.x[ball]!;
    const dy = this.aim[1]! - this.y[ball]!;
    const dz = this.aim[2]! - this.z[ball]!;
    const far = hypot2(dx, dz);
    const steepest = (BAD_RISE + Math.sqrt(BAD_RISE * BAD_RISE - 2 * GRAVITY * Math.min(0, dy))) / GRAVITY;
    const steps = Math.ceil(Math.max(far / BAD_PACE, steepest) * FRAME_HZ);
    const seconds = steps * STEP;
    // What a steady pull adds to its way over that many whole steps (`fly`).
    const pulled = (STEP * STEP * steps * (steps + 1)) / 2;
    this.bendX[ball] = (bend * dz) / far;
    this.bendZ[ball] = (-bend * dx) / far;
    this.vx[ball] = (dx - this.bendX[ball]! * pulled) / seconds;
    this.vy[ball] = (dy + GRAVITY * pulled) / seconds;
    this.vz[ball] = (dz - this.bendZ[ball]! * pulled) / seconds;
  }

  /** Ball `ball` is driven out over the park from mat `tee`. */
  private drive(ball: number, tee: number, schoolDay: boolean, draw: (which: number) => number): void {
    let way = this.ahead + (2 * draw(0) - 1) * ASIDE;
    const off = way - this.toSchool[tee]!;
    if (schoolDay && Math.abs(off) < CLEAR_OF_SCHOOL) way += off < 0 ? -CLEAR_OF_SCHOOL : CLEAR_OF_SCHOOL;
    const loft = LOFT.least + (LOFT.most - LOFT.least) * draw(1);
    const speed = SPEED.least + (SPEED.most - SPEED.least) * draw(2);
    // A bend never brings one back over the school either: it goes the way it already leans.
    const bend = (schoolDay ? (off < 0 ? -1 : 1) * draw(3) : 2 * draw(3) - 1) * BEND;
    const sin = detSin(way);
    const cos = detCos(way);
    this.vx[ball] = speed * detCos(loft) * sin;
    this.vy[ball] = speed * detSin(loft);
    this.vz[ball] = speed * detCos(loft) * cos;
    this.bendX[ball] = bend * cos;
    this.bendZ[ball] = -bend * sin;
  }

  /** Whether what ball `ball` does at the step it has flown to is heard: it is not long past. */
  private isHeard(ball: number): boolean {
    return this.now - this.struck[ball]! - this.flown[ball]! * STEP < HEARD_LATE;
  }

  /** Ball `ball` is heard to come upon `surface` at `speed` m/s. */
  private lands(ball: number, surface: SoundMat, speed: number): void {
    if (this.sounds === undefined || !this.isHeard(ball)) return;
    if (SOFT[surface] === true) this.sounds.cityHit("rubber", surface, speed * SOFT_LANDING, this.x[ball]!, this.y[ball]!, this.z[ball]!);
    else this.sounds.cityEffect(EFFECT.tock, speed / LOUD_LANDING, this.x[ball]!, this.y[ball]!, this.z[ball]!);
  }

  /** The pane ball `ball` was on its way to cracks; the oldest crack is mended for it if there is no room. */
  private crack(ball: number): void {
    const window = this.window[ball]!;
    let slot = 0;
    for (let at = 1; at < CRACKS; at++) if (this.crackedAt[at]! < this.crackedAt[slot]!) slot = at;
    const yaw = this.windows[window * WINDOW + 3]!;
    this.crackAt[3 * slot] = this.windows[window * WINDOW]! + PROUD * detSin(yaw);
    this.crackAt[3 * slot + 1] = this.windows[window * WINDOW + 1]!;
    this.crackAt[3 * slot + 2] = this.windows[window * WINDOW + 2]! + PROUD * detCos(yaw);
    this.crackYaw[slot] = yaw;
    this.crackedAt[slot] = this.struck[ball]! + this.flown[ball]! * STEP;
    this.targets?.cracked(this.crackAt[3 * slot]!, this.crackAt[3 * slot + 2]!, this.golfer[ball]!);
    if (this.isHeard(ball)) this.sounds?.cityHit("glass", "glass", PANE_CRACK_IMPULSE, this.x[ball]!, this.y[ball]!, this.z[ball]!);
    this.window[ball] = -1;
  }

  /** Flies every ball on to crowd second `seconds`, and takes away those that have lain long enough. */
  advance(seconds: number): void {
    this.now = seconds;
    this.shown = 0;
    this.cracked = 0;
    for (let at = 0; at < CRACKS; at++) {
      if (seconds - this.crackedAt[at]! > MENDED_AFTER || seconds < this.crackedAt[at]!) this.crackedAt[at] = -Infinity;
      else this.cracked++;
    }
    for (let tee = 0; tee < TEES.length; tee++) this.shown += this.teed[tee]!;
    for (let ball = 0; ball < GOLF_BALLS; ball++) {
      if (this.state[ball] === BALL.none) continue;
      const age = seconds - this.struck[ball]!;
      // A step before it was struck and more: the clock was set back. Less is the rounding of a clock that goes on by whole steps.
      if (age < -STEP || age > GONE_SECONDS) {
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
    const free = Math.min(speed * STEP, wall.along);
    const met = _ray.eyeY < LOW && this.spent[ball] === 0 && this.targets !== null ? this.targets.meet(_ray, free, this.golfer[ball]!) : Infinity;
    const on = Math.min(free, met);
    this.x[ball] = _ray.eyeX + _ray.dirX * on;
    this.y[ball] = _ray.eyeY + _ray.dirY * on;
    this.z[ball] = _ray.eyeZ + _ray.dirZ * on;
    if (met < free) {
      // Off somebody or a car: back the way it came, and a little up.
      this.vx[ball] = -this.vx[ball]! * GRIP * BOUNCE;
      this.vz[ball] = -this.vz[ball]! * GRIP * BOUNCE;
      this.vy[ball] = UP_OFF;
      this.spent[ball] = 1;
      this.window[ball] = -1;
      this.straighten(ball);
      return;
    }
    if (wall.index >= 0) {
      if (this.window[ball]! >= 0) this.crack(ball);
      else this.lands(ball, "stone", speed);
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
    this.lands(ball, surfaceSoundMat(activeGround().surfaceAt(this.x[ball]!, this.z[ball]!, ground)), -this.vy[ball]!);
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
