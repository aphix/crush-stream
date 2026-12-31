import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { dayOf, hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import { EVENT_KIND, EVENT_TRIPLE, FRIDAY, STREAM } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentPick } from "../ai/civilians/civilian-draws.ts";
import { metresOf } from "../ai/civilians/civilian-events.ts";
import { ownerPlayer } from "../ai/civilians/dog-table.ts";
import { LookRay, type Meeting, placeMet } from "../ai/civilians/civilian-look.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { weekdayOf } from "../ai/civilians/civilian-story.ts";
import { STRIKE_SECONDS, struckAt, swingNumber } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ, GRAVITY } from "../kernel/constants.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { type SoundMat, surfaceSoundMat } from "../present/hit-sound.ts";
import { PANE_CRACK_IMPULSE } from "../present/hit-synth.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../kernel/physics-core.js";
import { MiniGolf } from "./mini-golf.ts";
import { CrackedPanes } from "./openworld-panes.ts";
import { CLEAR_OF_SCHOOL, type GolfHeads, headSteps, heightOfHead, leadsToSchool, matOfHead } from "./openworld-golf-heads.ts";
import { activeGround } from "../world/ground.ts";
import { RANGE_HOST, rangeSiteOf, rangeTees, TEES } from "../world/openworld/roof-range.ts";
import { FACADE_FACE, roomPlaceOf, roomWindows } from "../world/openworld/facade-windows.ts";
import type { OpenWorldMap, Place } from "../world/openworld/walk-graph.ts";

/** Golf balls in the air or lying where they came to rest, at once: the oldest goes for one more. */
export const GOLF_BALLS = 24;
/** The fastest (m/s) a player drives one. */
export const DRIVE_FASTEST = 46;
/** Somebody plays from a mat with his feet this near (m) to its ball, on its roof (m up or down). */
const AT_BALL = { reach: 1.25, floor: 0.5 } as const;
/** He is on the range this near (m) to its first mat, and no more than this (m) under or over it. */
const ON_RANGE = { reach: 22, floor: 1.5 } as const;
/** A player's ball cracks the window whose middle it meets a wall this near (m) to. */
const PANE_REACH = 0.7;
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
/** What `teeNear` finds where somebody else is on the mat. */
export const MAT_TAKEN = -2;
/** Of a school day children are on the street by the school in the hour before it begins, the hour after that (the late ones) and the hour after it is out. In between they are in class. */
const SCHOOL_RUN = { early: 1, late: 1, home: 1 } as const;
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
const DRAWS = 9;
const HUNDRED = 100;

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
/** A ball that comes down at this speed (m/s) is as loud as it gets. */
const LOUD_LANDING = 25;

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
  /** By mat: 1 while its golfer has a ball before her feet; where (x, y, z). The last one is the ball of this machine's player on the mini golf. */
  readonly teed = new Uint8Array(TEES.length + 1);
  readonly tees = new Float64Array(3 * TEES.length + 3);
  /** This machine's player's round of mini golf, null in a city with none. */
  readonly mini: MiniGolf | null;
  /** How many balls there are to draw, those on the mats among them. */
  shown = 0;
  /** The cracked panes, those among them that no ball cracked. */
  readonly panes: CrackedPanes;
  /** The mat a ball is laid on for this machine's player, -1 for none. */
  laid = -1;
  /** By ball, who hit it: a resident, or `playerOwner` of a player. */
  private readonly golfer = new Int32Array(GOLF_BALLS).fill(-1);
  /** By ball, the window (`windows`) it is on its way to; -1 for none. */
  private readonly window = new Int16Array(GOLF_BALLS).fill(-1);
  /** By ball, 1 once it has met somebody or a car: it meets nobody and no other after that. */
  private readonly spent = new Uint8Array(GOLF_BALLS);
  /** By ball, 1 while it is on its way to a player's head and has met nothing yet. */
  private readonly headed = new Uint8Array(GOLF_BALLS);
  /** By mat, the last swing at a player's head and where it goes; and the crowd second of the last one heard of. */
  private readonly headSwing = new Int32Array(TEES.length).fill(-1);
  private readonly headAim = new Float64Array(3 * TEES.length);
  private heardTo = -Infinity;
  /** The windows a bad shot may find: x, y, z, the way out, a window. */
  private readonly windows: Float64Array;
  private readonly aim = new Float64Array(3);
  private readonly targets: GolfTargets | null;
  private readonly heads: GolfHeads | null;
  private readonly sounds: CitySounds | undefined;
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
  /** The range's place, -1 in a city with none; and where its bag of clubs stands. */
  readonly range: number;
  readonly bag: Readonly<{ x: number; y: number; z: number }>;
  private readonly school: number;
  private readonly map: OpenWorldMap;

  constructor(map: OpenWorldMap, targets: GolfTargets | null = null, heads: GolfHeads | null = null, sounds?: CitySounds) {
    this.map = map;
    this.panes = new CrackedPanes(map.places);
    this.targets = targets;
    this.heads = heads;
    this.sounds = sounds;
    const roofs = map.roofs?.map(({ roof }) => roof) ?? [];
    const site = rangeSiteOf(map.places, roofs);
    this.range = site === null ? -1 : map.places.findIndex((place) => place.name === PLACE_NAMES.range);
    this.school = map.places.findIndex((place) => place.name === PLACE_NAMES.school);
    const { tees, ahead, bag } = site === null ? { tees: new Float64Array(3 * TEES.length), ahead: 0, bag: { x: 0, y: 0, z: 0 } } : rangeTees({ hatch: roofs[site.hatch]!, home: roofs[site.home]! });
    this.tees.set(tees);
    this.mini = site === null ? null : new MiniGolf(roofs[site.course]!, sounds);
    this.ahead = ahead;
    this.bag = bag;
    const school = map.places[this.school];
    this.windows = windowsBeyond(map.places, this.school);
    this.toSchool = Float64Array.from(TEES, (_, tee) => (school === undefined ? Infinity : detAtan2(school.x - tees[3 * tee]!, school.z - tees[3 * tee + 2]!)));
  }

  /** Once a frame: whoever strikes a ball on the range sends it off, and those on their way fly on. */
  frame(crowd: Pick<CivilianCrowd, "state" | "poses" | "crowdSeconds" | "eventLog">): void {
    const { state, poses, crowdSeconds } = crowd;
    this.panes.hear(crowd.eventLog());
    if (this.range < 0) {
      this.panes.tend(crowdSeconds);
      return;
    }
    this.now = crowdSeconds;
    this.hearHeads(crowd.eventLog());
    const seats = state.venues.seatBase[this.range]!;
    for (let tee = 0; tee < TEES.length; tee++) {
      const golfer = state.seatOwner[seats + tee]!;
      const swings = golfer >= 0 && poses.shown[golfer] === 1 && poses.activity[golfer] === ACTIVITY.teeOff;
      this.teed[tee] = tee === this.laid || (swings && poses.activityClock[golfer]! < STRIKE_SECONDS) ? 1 : 0;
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
      this.golfer[this.strike(state.seed, tee, swing, this.isSchoolRun(state, tickAt(struckAt(tee, swing))))] = golfer;
    }
    this.mini?.frame(crowdSeconds);
    this.teed[TEES.length] = this.mini?.drawnAt(this.tees, 3 * TEES.length) === true ? 1 : 0;
    this.advance(crowdSeconds);
  }

  /** Whether children are on their way to the school or home from it at `tick`. */
  private isSchoolRun(state: CityState, tick: number): boolean {
    if (this.school < 0 || weekdayOf(state, dayOf(tick, state.startHour)) > FRIDAY) return false;
    const hour = hourOfDay(tick, state.startHour);
    const begins = state.venues.opensAt[this.school]!;
    const isOut = begins + state.venues.openHours[this.school]!;
    return (hour >= begins - SCHOOL_RUN.early && hour < begins + SCHOOL_RUN.late) || (hour >= isOut && hour < isOut + SCHOOL_RUN.home);
  }

  /** The host's word of balls that go for somebody's head: one that has left its mat already here, as any other, starts from there again. */
  private hearHeads(log: ArrayLike<number>): void {
    for (let at = 0; at + 3 * EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const seconds = log[at + 2]!;
      if (log[at] !== EVENT_KIND.golfHead || seconds <= this.heardTo) continue;
      this.heardTo = seconds;
      const tee = matOfHead(log[at + 1]!);
      const swing = tee < TEES.length ? swingNumber(tee, seconds) : -1;
      if (tee >= TEES.length || log[at + EVENT_TRIPLE] !== EVENT_KIND.spotX || log[at + 2 * EVENT_TRIPLE] !== EVENT_KIND.spotZ || this.headSwing[tee] === swing) continue;
      this.headSwing[tee] = swing;
      this.headAim[3 * tee] = metresOf(log[at + EVENT_TRIPLE + 1]!);
      this.headAim[3 * tee + 1] = heightOfHead(log[at + 1]!);
      this.headAim[3 * tee + 2] = metresOf(log[at + 2 * EVENT_TRIPLE + 1]!);
      for (let ball = 0; ball < GOLF_BALLS; ball++) if (this.state[ball] !== BALL.none && this.struck[ball] === struckAt(tee, swing) && ownerPlayer(this.golfer[ball]!) < 0) this.driveAtHead(ball, tee, swing);
    }
  }

  /** Ball `ball` lies on mat `tee` as swing `swing` strikes it. */
  private tee(ball: number, tee: number, swing: number): void {
    this.x[ball] = this.tees[3 * tee]!;
    this.y[ball] = this.tees[3 * tee + 1]!;
    this.z[ball] = this.tees[3 * tee + 2]!;
    this.struck[ball] = struckAt(tee, swing);
    this.flown[ball] = 0;
    this.state[ball] = BALL.flies;
    this.window[ball] = -1;
    this.spent[ball] = 0;
    this.headed[ball] = 0;
  }

  /** Ball `ball` leaves mat `tee` for where a player's head will be (`headAim`), straight and as flat as it gets there. */
  private driveAtHead(ball: number, tee: number, swing: number): void {
    this.tee(ball, tee, swing);
    for (let axis = 0; axis < 3; axis++) this.aim[axis] = this.headAim[3 * tee + axis]!;
    this.arrive(ball, headSteps(hypot2(this.aim[0]! - this.x[ball]!, this.aim[2]! - this.z[ball]!), this.aim[1]! - this.y[ball]!), 0);
    this.headed[ball] = 1;
  }

  /** The ball of swing `swing` on mat `tee` leaves it, `schoolDay` wide of the school; its number. */
  strike(seed: number, tee: number, swing: number, schoolDay: boolean): number {
    const ball = this.freeBall();
    const draw = (which: number): number => residentPick(seed, tee, STREAM.golf, -(swing * DRAWS + which) - 2, FINE) / FINE;
    this.tee(ball, tee, swing);
    if (this.headSwing[tee] !== swing && this.heads?.find(tee, draw(8) * HUNDRED, this.x[ball]!, this.y[ball]!, this.z[ball]!, schoolDay ? this.toSchool[tee]! : NaN, this.aim) === true) {
      this.headSwing[tee] = swing;
      this.headAim.set(this.aim, 3 * tee);
    }
    if (this.headSwing[tee] === swing) this.driveAtHead(ball, tee, swing);
    else if (draw(4) * BAD_SHOT < 1 && this.find(ball, draw(5), draw(6), schoolDay ? this.toSchool[tee]! : NaN)) this.slice(ball, draw(7) < 0.5 ? -SLICE : SLICE);
    else this.drive(ball, tee, schoolDay, draw);
    if (this.isHeard(ball)) this.sounds?.cityEffect(EFFECT.clubStrike, 1, this.x[ball]!, this.y[ball]!, this.z[ball]!);
    return ball;
  }

  /** Whether somebody with his feet at (x, feet, z) is at the ball of mat `tee`. */
  isAtBall(tee: number, x: number, feet: number, z: number): boolean {
    return Math.abs(this.tees[3 * tee + 1]! - feet) <= AT_BALL.floor && hypot2(this.tees[3 * tee]! - x, this.tees[3 * tee + 2]! - z) <= AT_BALL.reach;
  }

  /** The mat whose ball is nearest to somebody with his feet at (x, feet, z): -1 for none, `MAT_TAKEN` while a resident is on it. */
  teeNear(crowd: Pick<CivilianCrowd, "state" | "poses">, x: number, feet: number, z: number): number {
    if (this.range < 0) return -1;
    const { state, poses } = crowd;
    let nearest = -1;
    let least: number = AT_BALL.reach;
    for (let tee = 0; tee < TEES.length; tee++) {
      const away = hypot2(this.tees[3 * tee]! - x, this.tees[3 * tee + 2]! - z);
      if (away > least || !this.isAtBall(tee, x, feet, z)) continue;
      nearest = tee;
      least = away;
    }
    if (nearest < 0) return -1;
    const golfer = state.seatOwner[state.venues.seatBase[this.range]! + nearest]!;
    return golfer >= 0 && poses.shown[golfer] === 1 && this.isAtBall(nearest, poses.x[golfer]!, poses.feetY[golfer]!, poses.z[golfer]!) ? MAT_TAKEN : nearest;
  }

  /** Whoever runs the range while he is up there to be seen, -1 for nobody. */
  keeper({ state, poses }: Pick<CivilianCrowd, "state" | "poses">): number {
    const host = this.range < 0 ? -1 : state.seatOwner[state.venues.seatBase[this.range]! + RANGE_HOST]!;
    return host >= 0 && poses.shown[host] === 1 && this.isOnRange(poses.x[host]!, poses.feetY[host]!, poses.z[host]!) ? host : -1;
  }

  /** Whether (x, feet, z) is up on the range. */
  isOnRange(x: number, feet: number, z: number): boolean {
    return this.range >= 0 && Math.abs(feet - this.tees[1]!) < ON_RANGE.floor && hypot2(x - this.tees[0]!, z - this.tees[2]!) < ON_RANGE.reach;
  }

  /** A ball `golfer` struck at crowd second `seconds` leaves (x, y, z) at (vx, vy, vz) m/s. */
  launch(golfer: number, seconds: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const ball = this.freeBall();
    this.x[ball] = x;
    this.y[ball] = y;
    this.z[ball] = z;
    this.vx[ball] = vx;
    this.vy[ball] = vy;
    this.vz[ball] = vz;
    this.straighten(ball);
    this.struck[ball] = seconds;
    this.flown[ball] = 0;
    this.state[ball] = BALL.flies;
    this.window[ball] = -1;
    this.spent[ball] = 0;
    this.golfer[ball] = golfer;
    if (this.isHeard(ball)) this.sounds?.cityEffect(EFFECT.clubStrike, hypot3(vx, vy, vz) / DRIVE_FASTEST, x, y, z);
  }

  /** The window beyond the park whose pane ball `ball` is at, -1 for none. */
  private windowAt(ball: number): number {
    for (let window = 0; window * WINDOW < this.windows.length; window++) {
      const at = window * WINDOW;
      if (hypot3(this.windows[at]! - this.x[ball]!, this.windows[at + 1]! - this.y[ball]!, this.windows[at + 2]! - this.z[ball]!) < PANE_REACH) return window;
    }
    return -1;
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
      if (what < FINDS.car ? this.targets.standingCar(share, this.aim) : this.targets.person(share, this.aim)) return !leadsToSchool(this.aim[0]! - this.x[ball]!, this.aim[2]! - this.z[ball]!, toSchool);
    }
    const count = this.windows.length / WINDOW;
    if (count === 0) return false;
    const window = Math.floor(share * count);
    this.window[ball] = window;
    for (let axis = 0; axis < 3; axis++) this.aim[axis] = this.windows[window * WINDOW + axis]!;
    return true;
  }

  /** Ball `ball` leaves so that a steady bend of `bend` m/s² brings it to `aim`, high enough to clear the parapet. */
  private slice(ball: number, bend: number): void {
    const down = Math.min(0, this.aim[1]! - this.y[ball]!);
    const steepest = (BAD_RISE + Math.sqrt(BAD_RISE * BAD_RISE - 2 * GRAVITY * down)) / GRAVITY;
    this.arrive(ball, Math.ceil(Math.max(hypot2(this.aim[0]! - this.x[ball]!, this.aim[2]! - this.z[ball]!) / BAD_PACE, steepest) * FRAME_HZ), bend);
  }

  /** Ball `ball` leaves so that it is at `aim` after `steps` steps, under a steady bend of `bend` m/s² to one side. */
  private arrive(ball: number, steps: number, bend: number): void {
    const dx = this.aim[0]! - this.x[ball]!;
    const dy = this.aim[1]! - this.y[ball]!;
    const dz = this.aim[2]! - this.z[ball]!;
    const far = hypot2(dx, dz);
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
    if (this.isHeard(ball)) this.sounds?.cityLanding(EFFECT.tock, speed / LOUD_LANDING, surface, this.x[ball]!, this.y[ball]!, this.z[ball]!);
  }

  /** The pane of building `place` ball `ball` was on its way to cracks. */
  private crack(ball: number, place: number): void {
    const window = this.window[ball]!;
    const at = window * WINDOW;
    const x = this.windows[at]!;
    const z = this.windows[at + 2]!;
    this.panes.crackAtWall(place, x, this.windows[at + 1]!, z, this.struck[ball]! + this.flown[ball]! * STEP);
    this.targets?.cracked(x, z, this.golfer[ball]!);
    if (this.isHeard(ball)) this.sounds?.cityHit("glass", "glass", PANE_CRACK_IMPULSE, this.x[ball]!, this.y[ball]!, this.z[ball]!);
    this.window[ball] = -1;
  }

  /** The pane of building `place` ball `ball` has come upon by chance cracks; false where there is none, or it is cracked there already. */
  private crackStray(ball: number, place: number): boolean {
    const x = this.x[ball]!;
    const y = this.y[ball]!;
    const z = this.z[ball]!;
    if (!this.panes.crackAtWall(place, x, y, z, this.struck[ball]! + this.flown[ball]! * STEP)) return false;
    this.targets?.cracked(x, z, this.golfer[ball]!);
    if (this.isHeard(ball)) this.sounds?.cityHit("glass", "glass", PANE_CRACK_IMPULSE, x, y, z);
    return true;
  }

  /** Flies every ball on to crowd second `seconds`, and takes away those that have lain long enough. */
  advance(seconds: number): void {
    this.now = seconds;
    this.shown = 0;
    this.panes.tend(seconds);
    for (let tee = 0; tee < this.teed.length; tee++) this.shown += this.teed[tee]!;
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
    this.panes.glazing.meet(_ray, speed * STEP, wall);
    const { outX, outZ } = this.panes.glazing;
    const free = Math.min(speed * STEP, wall.along);
    let met = this.headed[ball] === 1 && this.heads !== null ? this.heads.meet(_ray, free, this.golfer[ball]!) : Infinity;
    if (met === Infinity && _ray.eyeY < LOW && this.spent[ball] === 0 && this.targets !== null) met = this.targets.meet(_ray, free, this.golfer[ball]!);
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
      if (ownerPlayer(this.golfer[ball]!) >= 0) this.window[ball] = this.windowAt(ball);
      if (this.window[ball]! >= 0) this.crack(ball, wall.index);
      else if (!this.crackStray(ball, wall.index)) this.lands(ball, this.panes.isPane(wall.index, this.x[ball]!, this.y[ball]!, this.z[ball]!) ? "glass" : "stone", speed);
      if (outX !== 0 || outZ !== 0) this.offFace(ball, outX, outZ);
      else this.offWall(ball, wall.index);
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
    this.offFace(ball, outX, outZ);
  }

  /** Ball `ball` comes off a wall that looks out along the unit (outX, outZ). */
  private offFace(ball: number, outX: number, outZ: number): void {
    const into = this.vx[ball]! * outX + this.vz[ball]! * outZ;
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

  /** Its spin is spent on the first thing it meets, and its aim. */
  private straighten(ball: number): void {
    this.headed[ball] = 0;
    this.bendX[ball] = 0;
    this.bendZ[ball] = 0;
  }
}
