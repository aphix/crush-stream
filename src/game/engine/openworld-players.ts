import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { SPRINT_SPEED } from "../present/walker-locomotion.ts";
import type { FootDoes } from "../ai/openworld-crime/offence-source.ts";
import { addBodyRecord, BODY_FLAG, BODY_KIND, BODY_POSTURE, DID_HARM, DOING, doingOf, GRASP, packArms, PLAYER_FLAG, SHOT_COUNT_MASK, shotsOfArms, heldOfArms, type BodyFrame, type BodyMotion, type FootRecord } from "../net/body-codec.ts";
import { BODIES_SILENT_S, HALF_SEQUENCE } from "../net/net-constants.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { SightPlayer } from "../present/openworld-sight.ts";
import { blankStrike, fell, footing, RUN_DOWN, runDownBy } from "../scenes/figure-strike.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { PART_SLOTS } from "../vehicle/part-state.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import type { HeadTurns } from "../present/civilian-gaze.ts";
import { BODY_EXTRAPOLATE_S, recordTarget } from "./body-follow.ts";
import { STRIKE_COOLDOWN } from "./onfoot-shared.ts";
import type { OpenWorldBodies } from "./openworld-bodies.ts";
import { personOf } from "./people-index.ts";

/** How long (s) a car or shot's strike stays on a player's record: long enough for his machine to hear it from a 15 Hz frame. */
const STRUCK_HOLD_S = 1;
/** How long (s) a blow that does not fell him stays on a player's record: four 15 Hz frames, and shorter than a punch's cooldown, so each blow is one stagger. */
const STAGGER_HOLD_S = 0.3;
/** A staggered player's record carries the blow's bearing in its activity clock, which nothing else reads on a player: a whole turn is this many seconds of that clock (its byte holds tenths up to 25.4 s: 254 steps a turn). */
const BEARING_CLOCK_S = 25.4;
/** People speak of the harm a player did for this long (s) after it. Tuned by feel. */
const TROUBLE_S = 60;
/** After he is back in a car his machine tells the host so this many times. */
const LEFT_CALLS = 3;
/** Where a look word's epoch counter goes: a new walker's look word is one no other row has, so the art dresses the row again. */
const EPOCH_STEP = 64;

const _place: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };
const _target: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };

/** The row of `frame` with player `car` on foot, -1 for none. */
function recordOf(frame: BodyFrame | null, car: number): number {
  if (frame === null) return -1;
  for (let at = 0; at < frame.count; at++) if (frame.kind[at] === BODY_KIND.player && frame.id[at] === car) return at;
  return -1;
}
const _strike = blankStrike();

/** A look as one number: each field mixed in, an absent one as -1, so two looks that differ in any field hash apart (to the degree a 32-bit hash can). */
function lookHash(look: DriverLook): number {
  let h = look.woman ? 1 : 0;
  h = (Math.imul(h, 31) + look.shirt) | 0;
  h = (Math.imul(h, 31) + look.pants) | 0;
  h = (Math.imul(h, 31) + look.hair) | 0;
  h = (Math.imul(h, 31) + (look.hat ?? -1)) | 0;
  h = (Math.imul(h, 31) + (look.mustache ? 1 : 0)) | 0;
  h = (Math.imul(h, 31) + (look.portly === true ? 1 : 0)) | 0;
  h = (Math.imul(h, 31) + (look.outfit ?? -1)) | 0;
  h = (Math.imul(h, 31) + (look.shades === true ? 1 : 0)) | 0;
  h = (Math.imul(h, 31) + (look.face ?? -1)) | 0;
  h = (Math.imul(h, 31) + (look.tie === null ? -2 : (look.tie ?? -1))) | 0;
  h = (Math.imul(h, 31) + (look.accent ?? -1)) | 0;
  h = (Math.imul(h, 31) + (look.front ?? -1)) | 0;
  h = (Math.imul(h, 31) + (look.boots ?? -1)) | 0;
  return (Math.imul(h, 31) + (look.knitted === true ? 1 : 0) + (look.gloves === true ? 2 : 0)) | 0;
}

/** This machine's own player drawn as a figure of the crowd in his walker's place: his spot, facing, stride and pace, the ground under his feet, the seat or counter top (world y), his clip with its second and the seconds it has `left`, what is in his hand (`HELD`) and how far through a use of it he is (`CrowdPoses.use`). */
export type FigurePose = { x: number; z: number; yaw: number; stride: number; speed: number; feetY: number; surfaceY: number; activity: number; clock: number; left: number; held: number; use: number; /** How far (rad) his head is turned from the way he faces. */ look: number };

/** What a guest's own walker is told (`obey`): the engine's ports to knock it, to stagger it and to drag it. */
type OwnWalkerPorts = { knockWalker(vx: number, vy: number, vz: number): boolean; staggerWalker(dirX: number, dirZ: number): void; dragWalker(t: BodyMotion): void };

/** A guest's speed is seen over the ground between two of his records at least this far apart (s) on the host's clock: about the age of the view a shot at him was aimed in, and long enough that two messages bunched by the link, or one sent twice, do not read as a man standing still. A speed seen is capped at twice a sprint (m/s): a record that jumps is a teleport, not a run. */
const SEEN_BASE_S = 0.25;
const SEEN_SPEED_MAX = 2 * SPRINT_SPEED;

/**
 * The players on foot as the host has them, in a room of the open world: each guest's walker as his own machine sent it (`MSG.foot`), tested here against the host's cars and shots, written into the frame
 * every machine reads (`writeRecords`), and drawn from a pose table of its own. A guest's walker is his machine's; only what hits or holds him comes back to it (`obey`).
 */
export class OpenWorldPlayers {
  readonly poses = createCrowdPoses(MAX_CARS);
  /** Where each player's figure looks (`FigurePose.look`). */
  readonly turns: HeadTurns = {
    headYaw: new Float32Array(MAX_CARS),
    headPitch: new Float32Array(MAX_CARS),
    torsoTwist: new Float32Array(MAX_CARS),
    eyeYaw: new Float32Array(MAX_CARS),
    eyePitch: new Float32Array(MAX_CARS),
    aimless: new Uint8Array(MAX_CARS).fill(1),
  };
  private readonly present = new Uint8Array(MAX_CARS);
  private readonly motion: BodyMotion[] = Array.from({ length: MAX_CARS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 }));
  private readonly crowdTime = new Float64Array(MAX_CARS);
  private readonly seq = new Int32Array(MAX_CARS).fill(-1);
  private readonly seenSpeed = new Float32Array(MAX_CARS);
  /** Per guest, the record his seen speed is measured from: where it put him and the host's wall second it was heard. */
  private readonly baseX = new Float32Array(MAX_CARS);
  private readonly baseZ = new Float32Array(MAX_CARS);
  private readonly baseAt = new Float64Array(MAX_CARS);
  private readonly heardAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly struckAt = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly struckUntil = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly launch = new Float32Array(3 * MAX_CARS);
  private readonly applied = new Uint8Array(MAX_CARS);
  private readonly staggerUntil = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly staggerBearing = new Float32Array(MAX_CARS);
  private readonly staggered = new Uint8Array(MAX_CARS);
  private readonly epoch = new Uint16Array(MAX_CARS);
  /** Per row, the hash of the look its look word was last made from. */
  private readonly lookHash = new Int32Array(MAX_CARS);
  /** The calls left in which this machine's player, back in a car, tells the host so. */
  private leftCalls = 0;
  /** This machine's own player: the weapon slot in his hand, the shots he has fired (a counter that wraps) and the far end of his latest shot (m). The arms byte of his record, and of his `MSG.foot`, is these. */
  private ownWeapon = 0;
  private ownShots = 0;
  private readonly ownFar = new Float32Array(3);
  /** Host: per guest, the arms byte and the far end of his latest shot (m) as his machine last sent them. */
  private readonly footArms = new Uint16Array(MAX_CARS);
  private readonly footFar = new Float32Array(3 * MAX_CARS);
  /** This machine's own player and, on the host, each guest as his machine last sent it: what he does (`DOING`) and at which seat, animal or place. */
  private readonly saysDoing = new Uint8Array(MAX_CARS);
  private readonly saysAt = new Uint16Array(MAX_CARS);
  /** Authority: per player, the crowd second until which people speak of the harm he did. */
  private readonly harmUntil = new Float64Array(MAX_CARS).fill(-Infinity);
  /** Host: per player, the seat he has, or is on his way to (-1: none): the first to say so has it. */
  private readonly seatOf = new Int32Array(MAX_CARS).fill(-1);
  /** Every machine: per player on foot in the frame last read (`readArms`) but this machine's own, whether he is in it, the weapon slot in his hand, his shot counter, the far end of his latest shot (m) and where he stands at this machine's crowd second. */
  readonly armsSeen = new Uint8Array(MAX_CARS);
  readonly armsWeapon = new Uint8Array(MAX_CARS);
  readonly armsShots = new Uint8Array(MAX_CARS);
  readonly armsFar = new Float32Array(3 * MAX_CARS);
  /** And what he does (`DOING`), at which seat, animal or place. */
  readonly doing = new Uint8Array(MAX_CARS);
  readonly doingAt = new Uint16Array(MAX_CARS);
  /** 1 for one drawn as a figure in his body's place this frame (`OpenWorldDoings`). */
  readonly figured = new Uint8Array(MAX_CARS);
  readonly armsPlace: BodyMotion[] = Array.from({ length: MAX_CARS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 }));
  /** One sight-field player a car: where its walker is drawn. */
  private readonly sights: { group: { position: { x: number; y: number; z: number } } }[] = Array.from({ length: MAX_CARS }, () => ({ group: { position: { x: 0, y: 0, z: 0 } } }));
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  /** Every row is hidden and stood up: nobody is drawn from here until a record puts them in. */
  clearRows(): void {
    this.poses.shown.fill(0);
    this.poses.lying.fill(0);
  }

  /** Player `car` is drawn this frame as `figure` has him, in place of his walker. */
  standIn(car: number, figure: FigurePose): void {
    const { poses } = this;
    poses.shown[car] = 1;
    poses.x[car] = figure.x;
    poses.z[car] = figure.z;
    poses.yaw[car] = figure.yaw;
    poses.stride[car] = figure.stride;
    poses.speed[car] = figure.speed;
    poses.feetY[car] = figure.feetY;
    poses.surfaceY[car] = figure.surfaceY;
    poses.activity[car] = figure.activity;
    poses.activityClock[car] = figure.clock;
    poses.activityLeft[car] = figure.left;
    poses.held[car] = figure.held;
    poses.use[car] = figure.use;
    this.turns.headYaw[car] = figure.look;
  }

  /** Host: guest `car`'s walker as his machine sent it, heard at wall second `now`. */
  hearFoot(car: number, foot: FootRecord, now: number): void {
    if (car < 0 || car >= MAX_CARS) return;
    if (now - this.heardAt[car]! > BODIES_SILENT_S) this.seq[car] = -1;
    if (this.seq[car]! >= 0 && (((foot.seq - this.seq[car]!) & 0xffff) >= HALF_SEQUENCE || foot.seq === this.seq[car])) return;
    this.seq[car] = foot.seq;
    this.says(car, foot.left ? DOING.none : foot.doing, foot.target);
    if (foot.left) {
      this.present[car] = 0;
      return;
    }
    const m = this.motion[car]!;
    const since = now - this.baseAt[car]!;
    if (this.present[car] !== 1 || since >= SEEN_BASE_S) {
      this.seenSpeed[car] = this.present[car] === 1 ? Math.min(SEEN_SPEED_MAX, hypot2(foot.x - this.baseX[car]!, foot.z - this.baseZ[car]!) / since) : 0;
      this.baseX[car] = foot.x;
      this.baseZ[car] = foot.z;
      this.baseAt[car] = now;
    }
    m.x = foot.x;
    m.y = foot.y;
    m.z = foot.z;
    m.vx = foot.vx;
    m.vy = foot.vy;
    m.vz = foot.vz;
    m.heading = foot.heading;
    m.posture = foot.posture;
    this.footArms[car] = foot.arms;
    this.footFar[3 * car] = foot.farX;
    this.footFar[3 * car + 1] = foot.farY;
    this.footFar[3 * car + 2] = foot.farZ;
    this.crowdTime[car] = foot.crowdTime;
    this.heardAt[car] = now;
    if (this.present[car] === 1) return;
    this.present[car] = 1;
    this.epoch[car] = this.epoch[car]! + 1;
    this.poses.look[car] = (1 + car + EPOCH_STEP * this.epoch[car]!) >>> 0;
  }

  /** Every machine, once a frame, after the rows are written: a shown player row whose car's look (`source.playerLook`) is not the one it was last dressed from gets a new look word, so the art dresses it again. A look that arrives after his first record, or a car slot a leaver's seat passed to another, changes the dress. */
  refreshLooks(source: { playerLook(car: number): DriverLook }): void {
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.poses.shown[car] === 0) continue;
      const hash = lookHash(source.playerLook(car));
      if (hash === this.lookHash[car]) continue;
      this.lookHash[car] = hash;
      this.epoch[car] = this.epoch[car]! + 1;
      this.poses.look[car] = (1 + car + EPOCH_STEP * this.epoch[car]!) >>> 0;
    }
  }

  /** Player `car` does `doing` at `target`; a seat is his unless another player has it. */
  says(car: number, doing: number, target: number): void {
    this.saysDoing[car] = doing;
    this.saysAt[car] = target;
    this.seatOf[car] = (doing === DOING.claim || doing === DOING.sit) && this.seatFree(car, target) ? target : -1;
  }

  /** Whether player `car` does nothing that holds him: he sits nowhere, is in nobody's hands and in no cell. */
  isFree(car: number): boolean {
    return this.saysDoing[car] === DOING.none || this.saysDoing[car] === DOING.leap;
  }

  private seatFree(car: number, seat: number): boolean {
    for (let other = 0; other < MAX_CARS; other++) if (other !== car && this.seatOf[other] === seat) return false;
    return true;
  }

  /** Player `car`'s walker moved by its velocity as far as the host's clock is from his (at most `BODY_EXTRAPOLATE_S` either way) into `_place`. */
  private movedTo(car: number, crowdSeconds: number): void {
    const m = this.motion[car]!;
    const age = crowdSeconds - this.crowdTime[car]!;
    const reach = age > BODY_EXTRAPOLATE_S ? BODY_EXTRAPOLATE_S : age < -BODY_EXTRAPOLATE_S ? -BODY_EXTRAPOLATE_S : age;
    _place.x = m.x + m.vx * reach;
    _place.y = m.y + m.vy * reach;
    _place.z = m.z + m.vz * reach;
    _place.heading = m.heading;
  }

  /** Host: how fast player `car` has moved over the ground between two of his records `SEEN_BASE_S` apart, as the host saw it (m/s), 0 for a player not present or heard for less than that. A guest that reports a speed that is not his own, or sends a record twice, does not change it. */
  seenSpeedOf(car: number): number {
    return car >= 0 && car < MAX_CARS && this.present[car] === 1 ? this.seenSpeed[car]! : 0;
  }

  /** Host: where player `car` stands on foot at the host's clock and how he moves, into `out`; false while he is in a car or has not been heard. */
  placeOf(car: number, crowdSeconds: number, out: { x: number; y: number; z: number; heading: number; velocityX: number; velocityZ: number }): boolean {
    if (car < 0 || car >= MAX_CARS || this.present[car] === 0) return false;
    this.movedTo(car, crowdSeconds);
    out.x = _place.x;
    out.y = _place.y;
    out.z = _place.z;
    out.heading = _place.heading;
    out.velocityX = this.motion[car]!.vx;
    out.velocityZ = this.motion[car]!.vz;
    return true;
  }

  /** Host: what player `car` on foot does that the law asks after, but for what he holds. */
  doesOf(car: number, out: FootDoes): void {
    out.lies = this.motion[car]!.posture !== BODY_POSTURE.stand;
    out.leaps = this.saysDoing[car] === DOING.leap;
    out.strains = this.saysDoing[car] === DOING.grasped && this.saysAt[car] === GRASP.pulls;
  }

  /**
   * Host, once a simulation step: a player not heard for `BODIES_SILENT_S` is gone. Each other present player: the body of his that a cable holds is knocked if it stands, and a car of the host's that runs over
   * him, or a wheel popped off one (`runDownBy`), strikes his record for `STRUCK_HOLD_S` with its launch as the velocity. A torn part is not asked:
   * his own machine flies its own copy of it, which strikes him there, but only draws the host's wheels. A wheel leaves him the way he was going.
   */
  step(cars: readonly DeformableCar[], ownCar: number, crowdSeconds: number, now: number, bodies: OpenWorldBodies | null): void {
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.present[car] === 1 && now - this.heardAt[car]! > BODIES_SILENT_S) {
        this.present[car] = 0;
        this.says(car, DOING.none, 0);
      }
      if (this.present[car] === 0 || car === ownCar) continue;
      const person = personOf(BODY_KIND.player, car, this.capacity);
      if (bodies?.ropedPerson(person) === true) bodies.knockPerson(person, 0, 0, 0);
      if (this.motion[car]!.posture === BODY_POSTURE.down) this.struckUntil[car] = -Infinity;
      if (this.motion[car]!.posture !== BODY_POSTURE.stand || crowdSeconds - this.struckAt[car]! < STRIKE_COOLDOWN) continue;
      this.movedTo(car, crowdSeconds);
      const ground = activeGround().heightAt(_place.x, _place.z, _place.y);
      if (ground === NO_FLOOR) continue;
      const feet = footing(_place.y, ground);
      for (let i = 0; i < cars.length; i++) {
        const by = runDownBy(cars[i]!, _place.x, _place.z, feet, PART_SLOTS);
        if (by === RUN_DOWN.no) continue;
        if (by === RUN_DOWN.byPart) {
          const own = this.motion[car]!;
          this.strike(car, own.vx, own.vy, own.vz, crowdSeconds);
          break;
        }
        fell(cars[i]!, i, -1, _place.x, ground, _place.z, detSin(_place.heading), detCos(_place.heading), _strike);
        this.strike(car, _strike.vx, _strike.vy, _strike.vz, crowdSeconds);
        break;
      }
    }
  }

  /** Host: a car or a shot struck player `car` at crowd second `crowdSeconds`, launching him at (vx, vy, vz) m/s. */
  strike(car: number, vx: number, vy: number, vz: number, crowdSeconds: number): void {
    this.launch[3 * car] = vx;
    this.launch[3 * car + 1] = vy;
    this.launch[3 * car + 2] = vz;
    this.struckAt[car] = crowdSeconds;
    this.struckUntil[car] = crowdSeconds + STRUCK_HOLD_S;
  }

  /** Host: a blow that does not fell him lands on player `car` at crowd second `crowdSeconds`, going (dirX, dirZ). */
  stagger(car: number, dirX: number, dirZ: number, crowdSeconds: number): void {
    const bearing = detAtan2(dirX, dirZ);
    this.staggerBearing[car] = bearing < 0 ? bearing + 2 * Math.PI : bearing;
    this.staggerUntil[car] = crowdSeconds + STAGGER_HOLD_S;
  }

  /** Authority: player `car` ran down, shot or knocked out somebody at crowd second `crowdSeconds`. False while people still speak of the last time. */
  harm(car: number, crowdSeconds: number): boolean {
    const isNew = crowdSeconds >= this.harmUntil[car]!;
    this.harmUntil[car] = crowdSeconds + TROUBLE_S;
    return isNew;
  }

  /** Whether player `car` did harm lately: by this machine's own word at the authority, by his record in `frame` on a guest's (`guest`). */
  didHarm(car: number, crowdSeconds: number, guest: boolean, frame: BodyFrame | null): boolean {
    if (!guest) return crowdSeconds < this.harmUntil[car]!;
    const at = recordOf(frame, car);
    return frame !== null && at >= 0 && (frame.activity[at]! & DID_HARM) !== 0;
  }

  /** Host: the players on foot written into `out`: first the host's own walker (`own`, null while he is in a car), then each other present player: from the body of his a cable holds (roped), else his record moved to the host's clock, struck while a strike's hold runs, staggered (the blow's bearing in the record's activity clock, his own velocity kept) while a lighter blow's does. */
  writeRecords(out: BodyFrame, ownCar: number, own: BodyMotion | null, crowdSeconds: number, bodies: OpenWorldBodies | null): void {
    if (own !== null) this.copyRecord(out, ownCar, own, own.posture, ownCar);
    for (let car = 0; car < MAX_CARS; car++) {
      if (this.present[car] === 0 || car === ownCar) continue;
      const person = personOf(BODY_KIND.player, car, this.capacity);
      if (bodies !== null && bodies.ropedPerson(person) && bodies.motionOf(person, _target)) {
        this.copyRecord(out, car, _target, _target.posture | BODY_FLAG.roped, ownCar);
        continue;
      }
      this.movedTo(car, crowdSeconds);
      _place.vx = this.motion[car]!.vx;
      _place.vy = this.motion[car]!.vy;
      _place.vz = this.motion[car]!.vz;
      let state = this.motion[car]!.posture;
      if (crowdSeconds < this.struckUntil[car]!) {
        state |= BODY_FLAG.struck;
        _place.vx = this.launch[3 * car]!;
        _place.vy = this.launch[3 * car + 1]!;
        _place.vz = this.launch[3 * car + 2]!;
      }
      const at = this.copyRecord(out, car, _place, state, ownCar);
      if (at >= 0 && crowdSeconds < this.harmUntil[car]!) out.activity[at] = out.activity[at]! | DID_HARM;
      if (at < 0 || (state & BODY_FLAG.struck) !== 0 || crowdSeconds >= this.staggerUntil[car]!) continue;
      out.state[at] = state | PLAYER_FLAG.staggered;
      out.activityClock[at] = (this.staggerBearing[car]! / (2 * Math.PI)) * BEARING_CLOCK_S;
    }
  }

  /** A player record of car `car` with `state`, its place, velocity and facing from `m`, and his arms (this machine's own for `ownCar`, else the guest's as his machine sent them), added to `out`; its index, -1 when the frame is full. */
  private copyRecord(out: BodyFrame, car: number, m: BodyMotion, state: number, ownCar: number): number {
    const at = addBodyRecord(out, BODY_KIND.player, car, state);
    if (at < 0) return at;
    out.pos[3 * at] = m.x;
    out.pos[3 * at + 1] = m.y;
    out.pos[3 * at + 2] = m.z;
    out.vel[3 * at] = m.vx;
    out.vel[3 * at + 1] = m.vy;
    out.vel[3 * at + 2] = m.vz;
    out.heading[at] = m.heading;
    const doing = this.saysDoing[car]!;
    // Who lost a seat to another does nothing, for everybody.
    if ((doing !== DOING.claim && doing !== DOING.sit) || this.seatOf[car] === this.saysAt[car]) {
      out.activity[at] = doing;
      out.target[at] = doing === DOING.none ? 0 : this.saysAt[car]!;
    }
    const own = car === ownCar;
    out.arms[at] = own ? packArms(this.ownWeapon, this.ownShots) : this.footArms[car]!;
    for (let axis = 0; axis < 3; axis++) out.armsFar[3 * at + axis] = own ? this.ownFar[axis]! : this.footFar[3 * car + axis]!;
    return at;
  }

  /** Every machine, before the crowd steps: every player of `frame` but car `ownCar` and whoever `isOverStreet` is a body the crowd steps round, never a shove. */
  feed(frame: BodyFrame | null, walkers: CrowdWalkers, ownCar: number, crowdSeconds: number, isOverStreet: (x: number, y: number, z: number) => boolean): void {
    if (frame === null) return;
    for (let at = 0; at < frame.count; at++) {
      if (frame.kind[at] !== BODY_KIND.player || frame.id[at] === ownCar) continue;
      recordTarget(frame, at, crowdSeconds - frame.crowdTime, _target);
      if (!isOverStreet(_target.x, _target.y, _target.z)) walkers.addBody(_target.x, _target.z, _target.vx, _target.vz, frame.id[at]);
    }
  }

  /** Whether `frame` has a player record of car `car`: he is on foot, so his car holds nobody. */
  away(frame: BodyFrame | null, car: number): boolean {
    return recordOf(frame, car) >= 0;
  }

  /** Every machine: where `frame` has player `car` on foot and the way he faces, into `out`; false while it has him in a car. */
  seenAt(frame: BodyFrame | null, car: number, crowdSeconds: number, out: { x: number; z: number; heading: number }): boolean {
    const at = recordOf(frame, car);
    if (frame === null || at < 0) return false;
    recordTarget(frame, at, crowdSeconds - frame.crowdTime, _target);
    out.x = _target.x;
    out.z = _target.z;
    out.heading = _target.heading;
    return true;
  }

  /** Guest: what the host's record of car `ownCar` does to his own walker: struck once each time `struck` comes on (tried again each frame until the walker takes it), staggered once each time `staggered` does, and a roped record drags him. */
  obey(frame: BodyFrame | null, ownCar: number, crowdSeconds: number, ports: OwnWalkerPorts): void {
    if (frame === null) return;
    for (let at = 0; at < frame.count; at++) {
      if (frame.kind[at] !== BODY_KIND.player || frame.id[at] !== ownCar) continue;
      const state = frame.state[at]!;
      if ((state & BODY_FLAG.struck) === 0) this.applied[ownCar] = 0;
      else if (this.applied[ownCar] === 0) this.applied[ownCar] = ports.knockWalker(frame.vel[3 * at]!, frame.vel[3 * at + 1]!, frame.vel[3 * at + 2]!) ? 1 : 0;
      if ((state & PLAYER_FLAG.staggered) === 0) this.staggered[ownCar] = 0;
      else if (this.staggered[ownCar] === 0) {
        this.staggered[ownCar] = 1;
        const bearing = (frame.activityClock[at]! / BEARING_CLOCK_S) * 2 * Math.PI;
        ports.staggerWalker(detSin(bearing), detCos(bearing));
      }
      if ((state & BODY_FLAG.roped) === 0) return;
      recordTarget(frame, at, crowdSeconds - frame.crowdTime, _target);
      ports.dragWalker(_target);
      return;
    }
  }

  /** This machine's player holds thing `held` (`HELD`) from now on. */
  setOwnWeapon(held: number): void {
    this.ownWeapon = held;
  }

  /** This machine's player took a sip: his counter steps, as a shot's does. */
  noteSip(): void {
    this.ownShots = (this.ownShots + 1) & SHOT_COUNT_MASK;
  }

  /** This machine's player fired: his shot counter steps (it wraps) and the far end of his tracer is (x, y, z). */
  noteShot(x: number, y: number, z: number): void {
    this.noteSip();
    this.noteSpot(x, y, z);
  }

  /** Where this machine's player last put something, or took it from. */
  noteSpot(x: number, y: number, z: number): void {
    this.ownFar[0] = x;
    this.ownFar[1] = y;
    this.ownFar[2] = z;
  }

  /** Every machine, once a frame: each other player on foot in `frame` (null: none) into the arms table (`armsSeen` and its columns), moved to crowd second `crowdSeconds`; the rest are marked unseen. */
  readArms(frame: BodyFrame | null, ownCar: number, crowdSeconds: number): void {
    this.armsSeen.fill(0);
    if (frame === null) return;
    for (let at = 0; at < frame.count; at++) {
      const car = frame.id[at]!;
      if (frame.kind[at] !== BODY_KIND.player || car === ownCar || car >= MAX_CARS) continue;
      recordTarget(frame, at, crowdSeconds - frame.crowdTime, this.armsPlace[car]!);
      this.armsSeen[car] = 1;
      this.armsWeapon[car] = heldOfArms(frame.arms[at]!);
      this.armsShots[car] = shotsOfArms(frame.arms[at]!);
      this.doing[car] = doingOf(frame.activity[at]!);
      this.doingAt[car] = frame.target[at]!;
      for (let axis = 0; axis < 3; axis++) this.armsFar[3 * car + axis] = frame.armsFar[3 * at + axis]!;
    }
  }

  /** Every machine: some other player on foot stands or climbs more than `height` m up. */
  anyAbove(height: number): boolean {
    for (let car = 0; car < MAX_CARS; car++) if (this.armsSeen[car] === 1 && this.armsPlace[car]!.y > height) return true;
    return false;
  }

  /** Guest: the first hook end player `car` holds, as `frame` has it, into `out`; false when his record says he holds none. */
  holdAt(frame: BodyFrame | null, car: number, out: { x: number; y: number; z: number }): boolean {
    if (frame === null) return false;
    for (let at = 0; at < frame.count; at++) {
      if (frame.kind[at] !== BODY_KIND.player || frame.id[at] !== car) continue;
      if ((frame.state[at]! & PLAYER_FLAG.holds) === 0) return false;
      out.x = frame.holdAt[3 * at]!;
      out.y = frame.holdAt[3 * at + 1]!;
      out.z = frame.holdAt[3 * at + 2]!;
      return true;
    }
    return false;
  }

  /** The walker to send the host as player `ownCar`: true while he is on foot (`onFoot`; `out` already holds him), and `LEFT_CALLS` more calls with `out.left` once he is back in a car. His arms and what he does ride it. */
  footOut(out: FootRecord, onFoot: boolean, ownCar: number, crowdSeconds: number): boolean {
    if (onFoot) this.leftCalls = LEFT_CALLS;
    else if (this.leftCalls > 0) this.leftCalls--;
    else return false;
    out.left = !onFoot;
    out.crowdTime = crowdSeconds;
    out.arms = packArms(this.ownWeapon, this.ownShots);
    out.farX = this.ownFar[0]!;
    out.farY = this.ownFar[1]!;
    out.farZ = this.ownFar[2]!;
    out.doing = onFoot && ownCar >= 0 ? this.saysDoing[ownCar]! : DOING.none;
    out.target = out.doing === DOING.none ? 0 : this.saysAt[ownCar]!;
    return true;
  }

  /** Sight players for the field: the players on foot of `frame` but car `ownCar`, written into `out` from index `from`; the index after the last. */
  sightOf(frame: BodyFrame | null, ownCar: number, crowdSeconds: number, out: SightPlayer[], from: number): number {
    let count = from;
    if (frame === null) return count;
    for (let at = 0; at < frame.count; at++) {
      if (frame.kind[at] !== BODY_KIND.player || frame.id[at] === ownCar) continue;
      recordTarget(frame, at, crowdSeconds - frame.crowdTime, _target);
      const sight = this.sights[frame.id[at]!]!;
      sight.group.position.x = _target.x;
      sight.group.position.y = _target.y;
      sight.group.position.z = _target.z;
      out[count++] = sight;
    }
    return count;
  }
}
