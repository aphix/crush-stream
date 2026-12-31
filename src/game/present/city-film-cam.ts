import * as THREE from "three";
import { type AutoPose, FILM, type FilmDoing } from "../ai/openworld-auto/auto-scan.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { FLAT_GROUND, NO_FLOOR } from "../world/ground.ts";
import { AutoFollowCam } from "./openworld-auto-cam.ts";
import { viewBlocked } from "./ride-cam.ts";
import { LENS_CLEAR } from "./lens-metal.ts";
import { ShotCam, type Shot } from "./shot-cam.ts";
import { aheadPoints, boxHit, carsBlock, CINE, gather, lensFor, type Occluder, probeIn, setFov, type Sight, sightLine, SpotSearch } from "./spectate-cam.ts";
import { PROBE, PROBE_PAD, PROBE_X, PROBE_Y, PROBE_Z, RAY, RAY_FROM, RAY_PAD, RAY_TO, RAY_VX, RAY_VY, RAY_VZ, RAY_X, RAY_Y, RAY_Z } from "./sight-scratch.ts";

type TakeName = "near" | "side" | "low" | "long" | "high" | "ahead" | "beyond" | "far" | "flank" | "room";
/** A film spot: the eye this far (m) ahead of the subject plus `lead` s of its travel, `side` m off its line and `up` m over the ground, its lens showing `half` m above and below the aim. */
type Take = { name: TakeName; along: number; lead: number; side: number; up: number; half: number };
/** What is filmed while the subject does one thing: its spots, and how long (s) one is held. */
type Coverage = { takes: readonly Take[]; hold: number };

/** A lens showing this much (m) above and below the aim has somebody standing in it from head to foot. */
const WHOLE_BODY = 1.3;

const STILL: Coverage = {
  hold: 8,
  takes: [
    { name: "near", along: 2.3, lead: 0, side: 1.9, up: 1.4, half: 0.8 },
    { name: "side", along: 0.3, lead: 0, side: 4, up: 1.3, half: WHOLE_BODY },
    { name: "low", along: 1.8, lead: 0, side: 2.6, up: 0.6, half: 1.2 },
    { name: "long", along: 13, lead: 0, side: 9, up: 1.8, half: 1.4 },
    { name: "high", along: 3, lead: 0, side: 5, up: 5, half: 2.6 },
  ],
};
/** Two with each other: from beside the line between them, so both are in the frame. */
const PAIR: Coverage = {
  hold: 6,
  takes: [
    { name: "side", along: 0.6, lead: 0, side: 3.8, up: 1.4, half: WHOLE_BODY },
    { name: "low", along: 1.4, lead: 0, side: 3.2, up: 0.6, half: WHOLE_BODY },
    { name: "near", along: -1.6, lead: 0, side: 1.7, up: 1.7, half: 1 },
    { name: "long", along: 5, lead: 0, side: 14, up: 1.8, half: 1.5 },
    { name: "high", along: 1, lead: 0, side: 5.5, up: 5, half: 2.6 },
  ],
};
const WALK: Coverage = {
  hold: 6,
  takes: [
    { name: "ahead", along: 3, lead: 4, side: 2.3, up: 1.6, half: WHOLE_BODY },
    { name: "side", along: 0, lead: 3, side: 5, up: 1.4, half: 1.6 },
    { name: "low", along: 1, lead: 3.5, side: 2.4, up: 0.6, half: 1.5 },
    { name: "long", along: 16, lead: 3, side: 6, up: 1.7, half: 1.7 },
    { name: "high", along: 3, lead: 2, side: 7, up: 6.5, half: 3 },
  ],
};
const RUN: Coverage = {
  hold: 3.5,
  takes: [
    { name: "ahead", along: 5, lead: 2.2, side: 2.7, up: 1.6, half: 1.4 },
    { name: "side", along: 1, lead: 1.6, side: 5, up: 1.4, half: 1.6 },
    { name: "low", along: 3, lead: 1.8, side: 2.7, up: 0.6, half: 1.6 },
    { name: "long", along: 18, lead: 1.5, side: 5, up: 1.7, half: 1.8 },
    { name: "high", along: 4, lead: 1.4, side: 7, up: 6.5, half: 3 },
  ],
};
const DRIVE: Coverage = {
  hold: 6,
  takes: [
    { name: "low", along: 6, lead: 2, side: 4.5, up: 0.6, half: CINE.frame / 2 },
    { name: "side", along: 2, lead: 1.5, side: 8, up: 1.5, half: CINE.frame / 2 },
    { name: "high", along: 6, lead: 1.5, side: 9, up: 9, half: CINE.frame },
    { name: "long", along: 32, lead: 1.5, side: 5, up: 1.8, half: CINE.frame / 2 },
  ],
};
const CHASE: Coverage = { hold: 3.5, takes: DRIVE.takes };
/** Somebody in the street, or a wrecked front: near the ground, then from above. */
const DOWN: Coverage = {
  hold: 7,
  takes: [
    { name: "low", along: 1.5, lead: 0, side: 3.4, up: 0.6, half: 1.1 },
    { name: "high", along: 2, lead: 0, side: 3.5, up: 4.5, half: 2 },
    { name: "long", along: 6, lead: 0, side: 13, up: 1.8, half: 1.6 },
  ],
};
const SPOT: Coverage = {
  hold: 6,
  takes: [
    { name: "low", along: -9, lead: 0, side: 5, up: 0.8, half: 3.2 },
    { name: "high", along: -9, lead: 0, side: 9, up: 8, half: 4 },
    { name: "long", along: -20, lead: 0, side: 8, up: 1.8, half: 3 },
  ],
};
/** A driver thrown out in a crash: near where he stops, about 1 s of his speed on (measured, thrown at 18 to 26 m/s), from beyond him, so what comes after him is in the frame. The film of him (`THROWN_SECONDS`) has time for three: the near one of him lying there is among them. */
const THROWN: Coverage = {
  hold: 3.5,
  takes: [
    { name: "low", along: 3.5, lead: 1, side: 1.2, up: 0.5, half: 1.5 },
    { name: "beyond", along: 5.5, lead: 1, side: 1.7, up: 1.2, half: 1.6 },
    { name: "flank", along: 1.5, lead: 1, side: 3.5, up: 0.6, half: 1.5 },
    { name: "far", along: 9, lead: 1, side: 2, up: 0.8, half: 1.8 },
  ],
};
const COVERAGE: Readonly<Record<FilmDoing, Coverage>> = { [FILM.still]: STILL, [FILM.pair]: PAIR, [FILM.walk]: WALK, [FILM.run]: RUN, [FILM.drive]: DRIVE, [FILM.chase]: CHASE, [FILM.down]: DOWN, [FILM.spot]: SPOT };

/** Where no take of a room sees somebody, spots all round them at these distances (m), every `RING_TURN` rad: next to nobody is hidden from all of them. */
const RING: Take = { name: "room", along: 0, lead: 0, side: 0, up: 1.75, half: 1 };
const RING_REACHES = [2.6, 1.9, 3.6] as const;
const RING_STEPS = 12;
const RING_TURN = (2 * Math.PI) / RING_STEPS;
/** Shares of a take's distance tried in order, each on both sides. */
const REACHES = [1, 0.7, 1.35] as const;
const PER_TAKE = 2 * REACHES.length;
/** The eye stands at most this far (m) ahead by the subject's speed. */
const LEAD_MAX = 30;
/** A film spot has this much room (m) round it: a street corner's or a room's, less than the trackside's. */
const ROOM = 0.8;
/** Nobody but the subject stands nearer than this (m) to a new spot, nor nearer than `IN_LENS` to a held one. */
const ELBOW_ROOM = 1.3;
const IN_LENS = 0.6;
/** A subject on foot, and one in a car, nearer than this (m) to the eye is passing through it: the shot is over. */
const CLOSE_ON_FOOT = 1.6;
const CLOSE_IN_CAR = 3;
/** The ground of a spot is within this (m) of the subject's: not the street under a roof he is on. */
const STOREY = 2.5;
/** Solids within this (m, flat) of the subject are what a search looks at. */
const AROUND = 48;
/** The lens stays within these (deg). */
const LENS = [10, 58] as const;
/** Sight-line samples a search spends a frame, and in the one frame of a cut to somebody else, which has no shot to hold meanwhile. */
const FRAME_BUDGET = 150;
const CUT_BUDGET = 900;
/** The held shot is asked again this often (s) whether it still sees its subject. */
const RECHECK = 0.5;
/** A car between the eye and the subject this many asks in a row ends the shot: one that only passes does not. */
const ASKS_BEHIND_CAR = 2;
/** A follow shot between film shots lasts this long (s); with no film spot found, the next search waits this long. */
const FOLLOW_HOLD = 4.5;
const RETRY = 1.5;
/** No new shot starts this shortly (s) before the camera goes to somebody else: it would be a flash. */
const LAST_SHOT = 2.5;
/** After the subject takes up something else, the held shot goes on for at most this long (s). */
const SOON = 1.5;
/** An eye less than this far (m) off the subject's line stands on it: from there either side is open. */
const ON_LINE = 0.8;
/** An eye farther than this (m) from a new subject says nothing of his line. */
const LINE_REACH = 30;
/** A shot in this many of somebody moving is the follow shot, and with a car every other one of those a wheel mount's. */
const FOLLOW_EVERY = 3;
/** The rate (1/s) the aim's height follows a subject who falls or gets up with. */
const AIM_RATE = 5;
/** A piece of furniture nearer than this (m) to the eye is in the lens; a car is at `LENS_CLEAR`. */
const LENS_ROOM = 0.3;
/** An eye within this many times the follow shot's distance is near enough for the player's orbit to start from. */
const ORBIT_REACH = 2.5;
/** Under this speed (m/s) the subject faces the way his body does, over it the way he goes. */
const MOVING = 0.4;

const _aim = new THREE.Vector3();
const NO_CARS: readonly never[] = [];
const NO_HEADING = { x: 0, y: 1 };
const NO_BOXES: readonly Occluder[] = [];

/** The solids of the building (x, y, z) is in, the same list for every point of it: none in the open. */
export type RoomsAt = (x: number, y: number, z: number) => readonly Occluder[];

/** Whether one of a room's `boxes` stands on the straight line from `eye` to (x, y, z). One that holds the point itself, the chair he sits in, hides nothing. */
function isBehind(boxes: readonly Occluder[], eye: THREE.Vector3, x: number, y: number, z: number): boolean {
  PROBE[PROBE_X] = x;
  PROBE[PROBE_Y] = y;
  PROBE[PROBE_Z] = z;
  PROBE[PROBE_PAD] = 0;
  RAY[RAY_X] = eye.x;
  RAY[RAY_Y] = eye.y;
  RAY[RAY_Z] = eye.z;
  RAY[RAY_VX] = x - eye.x;
  RAY[RAY_VY] = y - eye.y;
  RAY[RAY_VZ] = z - eye.z;
  RAY[RAY_FROM] = 0;
  RAY[RAY_TO] = 1;
  RAY[RAY_PAD] = 0;
  for (let at = 0; at < boxes.length; at++) if (boxHit(boxes[at]!) && !probeIn(boxes[at]!)) return true;
  return false;
}

/** `from` into `out`, but for those (with `hollow`, only the houses one can walk into) that hold the point in `PROBE`. */
function keepOutside(out: Occluder[], from: readonly Occluder[], hollow: boolean): void {
  let kept = 0;
  for (let at = 0; at < from.length; at++) {
    const o = from[at]!;
    if ((!hollow || o.hollow) && probeIn(o)) continue;
    out[kept++] = o;
  }
  out.length = kept;
}

/** The way the subject goes, or faces when he hardly moves, into `out`. */
function lineOf(pose: AutoPose, out: THREE.Vector2): THREE.Vector2 {
  const speed = hypot2(pose.vx, pose.vz);
  return speed > MOVING ? out.set(pose.vx / speed, pose.vz / speed) : out.set(Math.sin(pose.yaw), Math.cos(pose.yaw));
}

/** The film spots round a person, a car or a place: `SpotSearch` over the takes of what the subject does, on the side of his line the last shot was on. */
class CitySpots extends SpotSearch<AutoPose> {
  /** The subject is a thrown driver: `THROWN`'s takes, and a held shot ends when anything, a car too, comes between the eye and him. */
  thrown = false;
  take: Take = STILL.takes[0]!;
  private coverage: Coverage = STILL;
  private last: TakeName | "" = "";
  /** The side of the subject's line the spots stand on: 0 for either. */
  private line = 0;
  private readonly isNear: (x: number, z: number, within: number) => boolean;
  /** The solids round the subject as the search began, but for the house he is in, and the cars but for his own. */
  private readonly around: Sight & { occ: Occluder[]; cars: Occluder[] } = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [], cars: [] };
  /** The solids of the building the subject is in: tested as they are, where `around`'s keep their distance. */
  private indoor: readonly Occluder[] = NO_BOXES;
  private readonly roomsAt: RoomsAt;
  /** Whether the ring of spots is open to this search. */
  private ring = false;
  private readonly way = new THREE.Vector2();
  private pose: AutoPose | null = null;
  private speed = 0;

  constructor(seed: number, isNear: (x: number, z: number, within: number) => boolean, roomsAt: RoomsAt) {
    super(ROOM);
    this.roomsAt = roomsAt;
    this.picks = seed >>> 0;
    this.isNear = isNear;
  }

  /** A search for the next shot of `pose` begins, on side `line` of him (0: either); `lost`: there is no shot to go on with, so in a room any spot will do. */
  begin(pose: AutoPose, sight: Sight, line: number, lost: boolean): void {
    this.cancel();
    this.ring = lost;
    this.coverage = this.thrown ? THROWN : COVERAGE[pose.doing];
    this.last = this.take.name;
    this.line = line;
    this.look(pose, sight);
  }

  /** The solids round `pose` as they stand now. */
  private look(pose: AutoPose, sight: Sight): void {
    const { around } = this;
    around.ground = sight.ground;
    around.rim = sight.rim;
    around.leaves = sight.leaves;
    PROBE[PROBE_X] = pose.x;
    PROBE[PROBE_Y] = pose.y + pose.aimUp;
    PROBE[PROBE_Z] = pose.z;
    PROBE[PROBE_PAD] = 0;
    keepOutside(around.occ, gather(sight, pose.x - AROUND, pose.z - AROUND, pose.x + AROUND, pose.z + AROUND, 0), true);
    keepOutside(around.cars, sight.cars ?? NO_BOXES, false);
    this.indoor = pose.car === null ? this.roomsAt(pose.x, pose.y, pose.z) : NO_BOXES;
  }

  /** Whether the subject last looked at is in a building. */
  get indoors(): boolean {
    return this.indoor.length > 0;
  }

  /** One call's share of the search begun, `budget` sight-line samples of it. */
  search(pose: AutoPose, budget: number): "found" | "none" | "more" {
    return this.pick(this.around, pose, budget);
  }

  protected open(_s: Sight, pose: AutoPose): number {
    this.pose = pose;
    this.speed = hypot2(pose.vx, pose.vz);
    lineOf(pose, this.way);
    return this.coverage.takes.length * PER_TAKE + (this.ring && this.indoors ? RING_STEPS * RING_REACHES.length : 0);
  }

  /** The takes in turn from the next one, each on the two sides at its own distance, then nearer and farther. */
  protected spotAt(s: Sight, c: number): boolean {
    const { takes } = this.coverage;
    const round = c - takes.length * PER_TAKE;
    if (round >= 0) {
      // From in front of him to either side, then behind.
      const angle = Math.ceil((round % RING_STEPS) / 2) * RING_TURN * (round % 2 === 0 ? 1 : -1);
      const reach = RING_REACHES[Math.floor(round / RING_STEPS)]!;
      return this.stand(s, RING, Math.cos(angle) * reach, Math.sin(angle) * reach);
    }
    const take = takes[(this.picks + Math.floor(c / PER_TAKE)) % takes.length]!;
    const side = (c + (this.picks >> 1)) % 2 === 0 ? 1 : -1;
    if (take.name === this.last || (this.line !== 0 && side !== this.line)) return false;
    const reach = REACHES[Math.floor((c % PER_TAKE) / 2)]!;
    const ahead = (take.along + Math.min(LEAD_MAX, take.lead * this.speed)) * reach;
    return this.stand(s, take, ahead, take.side * reach * side);
  }

  /** The spot of `take` this far (m) ahead of the subject and across his line; false where nobody can stand, or where he is not to be seen from in his room. */
  private stand(s: Sight, take: Take, ahead: number, across: number): boolean {
    const pose = this.pose!;
    const x = pose.x + this.way.x * ahead + this.way.y * across;
    const z = pose.z + this.way.y * ahead - this.way.x * across;
    const ground = s.ground.heightAt(x, z, pose.y + 1);
    if (ground === NO_FLOOR || Math.abs(ground - pose.y) > STOREY || this.isNear(x, z, ELBOW_ROOM)) return false;
    this.take = take;
    // The ground under a room is the street's: a storey's own floor is the one he is on.
    this.spot.set(x, (this.indoors ? pose.y : ground) + take.up, z);
    if (this.isHidden(this.spot, pose)) return false;
    this.sx = this.way.x;
    this.sz = this.way.y;
    return true;
  }

  protected places(s: Sight): number {
    const pose = this.pose!;
    const horizon = Math.min(this.coverage.hold, (this.take.along + this.take.lead * this.speed) / Math.max(this.speed, MOVING));
    return aheadPoints(s, pose.x, pose.y + pose.aimUp, pose.z, pose.vx, pose.vz, Math.max(0, horizon), this.lines.points);
  }

  /** The last metre and a half counts as well, where a thin wall can stand between him and the eye, and so do the cars. */
  protected override accepts(s: Sight): boolean {
    const pose = this.pose!;
    _aim.set(pose.x, pose.y + pose.aimUp, pose.z);
    return !isInBox(this.lines.eye, s.cars ?? NO_BOXES, LENS_CLEAR) && !carsBlock(s, this.lines.eye, _aim) && !viewBlocked(s, this.lines.eye, _aim);
  }

  /** In a room: whether `eye` is out of the building (its windows may be painted) or stands in something, or a wall or a piece of furniture hides `pose`'s head or chest from it. */
  private isHidden(eye: THREE.Vector3, pose: AutoPose): boolean {
    return this.indoors && (this.roomsAt(eye.x, eye.y, eye.z) !== this.indoor || isInBox(eye, this.indoor, LENS_ROOM) || isBehind(this.indoor, eye, pose.x, pose.y + pose.aimUp, pose.z) || isBehind(this.indoor, eye, pose.x, pose.y + pose.headUp, pose.z));
  }

  /** Metres by which `pose` is past the eye's plane across the way he went at the pick; under 0 he is still coming. */
  passed(pose: AutoPose): number {
    return (pose.x - this.eye.x) * this.tx + (pose.z - this.eye.z) * this.tz;
  }

  /** `e` sees `pose`, no house or wall between, nor anything in his room. */
  sees(e: THREE.Vector3, pose: AutoPose, sight: Sight): boolean {
    this.look(pose, sight);
    _aim.set(pose.x, pose.y + pose.aimUp, pose.z);
    if (this.thrown && (carsBlock(this.around, e, _aim) || viewBlocked(this.around, e, _aim))) return false;
    return !this.isHidden(e, pose) && sightLine(this.around, e.x, e.y, e.z, _aim.x, _aim.y, _aim.z) >= 0;
  }

  /** A car stands between `e` and the subject last looked at (`sees`), who is `pose`. */
  isBehindCar(e: THREE.Vector3, pose: AutoPose): boolean {
    return carsBlock(this.around, e, _aim.set(pose.x, pose.y + pose.aimUp, pose.z));
  }

  /** `e`, on a wheel of `pose`'s car, is in the metal of another one. */
  isInTraffic(e: THREE.Vector3, pose: AutoPose, sight: Sight): boolean {
    this.look(pose, sight);
    return isInBox(e, this.around.cars ?? NO_BOXES, 0);
  }

  /** The side of `pose`'s line the eye stands on: 1 left, -1 right, 0 on the line or too far off to say. */
  sideOf(pose: AutoPose): number {
    const ex = this.eye.x - pose.x;
    const ez = this.eye.z - pose.z;
    if (ex * ex + ez * ez > LINE_REACH * LINE_REACH) return 0;
    const way = lineOf(pose, this.way);
    const across = ex * way.y - ez * way.x;
    return Math.abs(across) < ON_LINE ? 0 : Math.sign(across);
  }

  /** How long (s) the shot found is held. */
  get hold(): number {
    return this.coverage.hold;
  }
}

/** Where the picture comes from: `follow` behind the subject, `film` a spot found for it, `wheel` a mount on its car. */
type Rig = "follow" | "film" | "wheel";

/**
 * The open world's Auto camera: film shots cut one to the next, chosen by what the subject does (`CitySpots`, the reels' spot search), a car's
 * wheel mounts (the reels' `ShotCam`), and the shot from behind (`AutoFollowCam`) in between and wherever no spot sees the subject. No cut goes from
 * one side of the subject's line to the other but by way of the shot from behind, which stands on it. In a building every shot shows head and chest past
 * its walls and furniture, or there is none (`blind`). Presentation only.
 */
export class CityFilmCam {
  rig: Rig = "follow";
  /** Nowhere in the room the subject is in shows them: whoever chooses had better take another. */
  blind = false;
  private readonly behind = new AutoFollowCam();
  private readonly spots: CitySpots;
  private readonly shots = new ShotCam();
  private readonly wheel: Shot = { kind: "dutch", mount: 0, angle: 0, seed: 0 };
  private readonly isNear: (x: number, z: number, within: number) => boolean;
  private swing = 0;
  private fresh = true;
  private searching = false;
  /** How long the shot has been up, how long it stays, and how long the subject has been past its eye (s). */
  private age = 0;
  private hold = 0;
  private past = 0;
  private passes = false;
  private asked = 0;
  private doing: FilmDoing = FILM.still;
  /** Times in a row the shot on screen was asked and did not see its subject, and had a car before him. */
  private unseen = 0;
  private covered = 0;
  /** Shots of this subject so far. */
  private taken = 0;
  private aimUp = 0;

  /** `isNear`: whether somebody stands within so many metres of a spot; `thrown`: `CitySpots.thrown`. */
  constructor(seed: number, isNear: (x: number, z: number, within: number) => boolean, roomsAt: RoomsAt = () => NO_BOXES, thrown = false) {
    this.spots = new CitySpots(seed, isNear, roomsAt);
    this.spots.thrown = thrown;
    this.isNear = isNear;
  }

  /** The take on screen, for whoever asks what kind of shot it is. */
  get take(): string {
    return this.rig === "film" ? this.spots.take.name : this.rig;
  }

  /** The next `update` is a cut to another subject; `swing` as `AutoFollowCam.cut`'s. */
  cut(swing: number): void {
    this.fresh = true;
    this.swing = swing;
  }

  /** The player takes the view: from far off, or on a mount, he gets the shot from behind, whose distance his orbit is made for. */
  yieldTo(camera: THREE.PerspectiveCamera, pose: AutoPose, sight: Sight, lens: number): void {
    if (this.rig === "follow" || (this.rig === "film" && this.spots.eye.distanceTo(_aim.set(pose.x, pose.y, pose.z)) < ORBIT_REACH * pose.back)) return;
    this.toFollow(camera, pose, lens, 0);
    this.behind.update(camera, pose, sight, 0, lens);
  }

  /** The player's hold on the view ends: the shot from behind eases on from where he left it, and a film shot comes after it. */
  adopt(camera: THREE.Camera, aim: THREE.Vector3): void {
    this.behind.adopt(camera, aim);
    this.rig = "follow";
    this.fresh = false;
    this.searching = false;
    this.age = 0;
    this.hold = FOLLOW_HOLD;
  }

  /** Frames `pose` in `camera`, `dt` s after the last call; the shot from behind eases its lens to `lens` (deg). `left`: how long (s) the camera stays with this subject yet. */
  update(camera: THREE.PerspectiveCamera, pose: AutoPose, sight: Sight, dt: number, lens: number, left = Infinity): void {
    this.age += dt;
    this.asked += dt;
    if (pose.doing !== this.doing && !this.fresh) this.hold = Math.min(this.hold, this.age + SOON);
    this.doing = pose.doing;
    this.aimUp = this.fresh ? pose.aimUp : this.aimUp + (pose.aimUp - this.aimUp) * (1 - Math.exp(-AIM_RATE * dt));
    const lost = this.fresh || this.isLost(camera, pose, sight, dt);
    if (lost || (this.age > this.hold && left > LAST_SHOT)) this.next(camera, pose, sight, lens, lost);
    this.fresh = false;
    if (this.rig === "follow") {
      this.behind.update(camera, pose, sight, dt, lens);
      // The shot from behind is the last resort in a room, and may see no more than the others.
      if (lost && this.spots.indoors) this.blind = !this.spots.sees(camera.position, pose, sight);
      return;
    }
    if (this.rig === "wheel") {
      this.shots.pose(camera, pose.car!, this.wheel, NO_HEADING);
      return;
    }
    camera.position.copy(this.spots.eye);
    camera.lookAt(_aim.set(pose.x, pose.y + this.aimUp, pose.z));
    setFov(camera, lensFor(this.spots.take.half, camera.position.distanceTo(_aim), LENS));
  }

  /** The shot on screen cannot go on: its subject went through or past the eye, or is hidden from it, or somebody or a car is in the lens. */
  private isLost(camera: THREE.Camera, pose: AutoPose, sight: Sight, dt: number): boolean {
    const ask = this.asked >= RECHECK;
    if (ask) this.asked = 0;
    if (ask && this.rig !== "wheel") this.unseen = this.spots.sees(camera.position, pose, sight) ? 0 : this.unseen + 1;
    // Somebody about a shop is behind a shelf for a moment now and then.
    const hidden = this.unseen >= (this.spots.indoors ? 2 : 1);
    if (this.rig === "follow") return (hidden && this.spots.indoors) || this.isInHisFace(camera.position, pose);
    if (this.rig === "wheel") return pose.car === null || (ask && (this.shots.usable(null, pose.car) === "blocked" || this.spots.isInTraffic(camera.position, pose, sight)));
    if (ask) this.covered = this.spots.isBehindCar(camera.position, pose) ? this.covered + 1 : 0;
    if (this.covered >= ASKS_BEHIND_CAR) return true;
    const { eye } = this.spots;
    const close = pose.car === null ? CLOSE_ON_FOOT : CLOSE_IN_CAR;
    if ((eye.x - pose.x) ** 2 + (eye.z - pose.z) ** 2 < close * close) return true;
    this.past = this.passes && this.spots.passed(pose) > 0 ? this.past + dt : 0;
    return this.past > CINE.after || isInBox(eye, sight.cars ?? NO_BOXES, LENS_CLEAR) || (ask && this.isNear(eye.x, eye.z, IN_LENS)) || hidden;
  }

  /** He has turned about and the shot from behind is on its way round through him: it is over, and begins behind him again if there is no other. */
  private isInHisFace(eye: THREE.Vector3, pose: AutoPose): boolean {
    if (pose.car !== null || this.spots.indoors || this.age < RECHECK) return false;
    const x = eye.x - pose.x;
    const z = eye.z - pose.z;
    if (x * x + z * z >= CLOSE_ON_FOOT * CLOSE_ON_FOOT || x * Math.sin(pose.yaw) + z * Math.cos(pose.yaw) <= 0) return false;
    this.behind.cut(this.swing);
    return true;
  }

  /** The shot after this one: searched for over the frames while this one holds, or, `lost`, in this frame alone. */
  private next(camera: THREE.PerspectiveCamera, pose: AutoPose, sight: Sight, lens: number, lost: boolean): void {
    if (this.fresh) this.taken = 0;
    if (lost) this.blind = false;
    if (!this.searching || lost) {
      this.spots.begin(pose, sight, this.rig === "film" ? this.spots.sideOf(pose) : 0, lost);
      const moves = hypot2(pose.vx, pose.vz) > MOVING && !this.spots.indoors;
      if (moves && !this.spots.thrown && this.rig !== "follow" && (this.spots.picks + this.taken) % FOLLOW_EVERY === 0) {
        if (this.taken % 2 === 1 && this.mount(pose, sight)) return;
        this.toFollow(camera, pose, lens, FOLLOW_HOLD);
        return;
      }
      this.searching = true;
    }
    const found = this.spots.search(pose, lost ? CUT_BUDGET : FRAME_BUDGET);
    if (found === "more" && !lost) return;
    this.searching = false;
    if (found !== "found") {
      if (!lost && this.rig === "film" && this.spots.indoors) {
        this.hold = this.age + RETRY;
        return;
      }
      this.toFollow(camera, pose, lens, RETRY);
      return;
    }
    this.start("film", this.spots.hold);
    this.passes = this.spots.passed(pose) < 0 && hypot2(pose.vx, pose.vz) > MOVING;
  }

  /** The camera on a wheel mount of the subject's car; false when he has none or no mount of it sees out. */
  private mount(pose: AutoPose, sight: Sight): boolean {
    if (pose.car === null) return false;
    this.wheel.mount = this.spots.picks;
    this.shots.frame(this.wheel, pose.car, sight, pose.x, pose.z, NO_CARS);
    if (!this.shots.found) return false;
    this.start("wheel", FOLLOW_HOLD);
    return true;
  }

  private toFollow(camera: THREE.PerspectiveCamera, pose: AutoPose, lens: number, hold: number): void {
    if (this.rig !== "follow" || this.fresh) {
      // Behind him, but on the side the last shot was on.
      const side = this.rig === "film" ? this.spots.sideOf(pose) : 0;
      this.behind.cut(side === 0 ? this.swing : -side * Math.abs(this.swing));
    }
    if (this.rig !== "follow") setFov(camera, lens);
    this.start("follow", hold);
  }

  private start(rig: Rig, hold: number): void {
    this.rig = rig;
    this.age = 0;
    this.past = 0;
    this.asked = 0;
    this.unseen = 0;
    this.covered = 0;
    this.hold = hold;
    this.taken++;
  }
}

/** Whether `eye` is in one of `boxes`, or nearer than `clear` (m) to it. */
function isInBox(eye: THREE.Vector3, boxes: readonly Occluder[], clear: number): boolean {
  PROBE[PROBE_X] = eye.x;
  PROBE[PROBE_Y] = eye.y;
  PROBE[PROBE_Z] = eye.z;
  PROBE[PROBE_PAD] = clear;
  for (let at = 0; at < boxes.length; at++) if (probeIn(boxes[at]!)) return true;
  return false;
}
