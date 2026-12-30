import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { DeformableCar } from "../../vehicle/car.ts";
import { PLATFORM_CAMERA } from "../../vehicle/car-styles/platform.ts";
import { tickAt } from "../civilians/civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_TRIPLE, FLAG, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../civilians/civilian-crowd.ts";
import { chestY, type LookText } from "../civilians/civilian-look.ts";
import { buildingLines, civilianLine, historyLines, moodOf, residentNameText } from "../civilians/civilian-mood.ts";
import { rumorLines } from "../civilians/rumor-words.ts";
import { LOOK } from "../civilians/civilian-crowd-constants.ts";
import { EVENT_CODE, officerName } from "../civilians/civilian-names.ts";
import { type CityState, isDownAt } from "../civilians/civilian-state.ts";
import { DOG, dogName } from "../civilians/dog-table.ts";
import { offenceOf, offenceText } from "../civilians/society-custody.ts";
import { isPerson, sizeOf, type CrowdPoses } from "../civilians/crowd-poses.ts";
import { ACTIVITY, activityLine } from "../civilians/civilian-activity.ts";
import { AMBULANCE } from "../openworld-traffic/ambulance.ts";
import { CHASED_INTEREST, COP_RUN_SPEED, CRIMINAL_INTEREST, DOWN_INTEREST, GETAWAY_INTEREST, LYING_SHOT, NEWS_INTEREST, NEWS_SECONDS, PERSON_SHOT, PLOT_LEAD_SECONDS, SPOT_SHOT, WANTED_INTEREST } from "./auto-constants.ts";
import { type AutoCandidates, SUBJECT, type SubjectKind } from "./auto-director.ts";
import { activityInterest, ambulanceInterest, copInterest, driverInterest, eventInterest, moodInterest, purposeInterest } from "./auto-interest.ts";

/** What the scan reads of the open world; each is null (or empty) where the thing is not there. */
export type AutoWorld = {
  crowd(): CivilianCrowd | null;
  /** The foot cops' poses (`CrimeScene.copPoses`). */
  cops(): CrowdPoses | null;
  /** Whom foot cop `cop` holds, leads or talks to (`FootLaw.dealsWith`). */
  suspectOf(cop: number): { subject: number; jaywalk: boolean } | null;
  /** The resident at the wheel of engine car `carIndex`; -1 for none or a kerb car. */
  residentAt(carIndex: number): number;
  /** Whether that resident got away from the police in engine car `carIndex`. */
  isGetaway(carIndex: number): boolean;
  cars(): readonly DeformableCar[];
  /** The engine's index of the ambulance's car (-1 when none is out) and where its call is (`AMBULANCE`). */
  ambulanceCar(): number;
  ambulanceState(): number;
  /** Whom the ambulance came for; -1 for nobody, or on a client, which is not told. */
  ambulanceVictim(): number;
  /** Where civilian (or, `cop`, foot cop) `id`'s torso is into `out` when that is not where the poses have them: lying where they were thrown, getting up, dragged. */
  strayedAt(cop: boolean, id: number, out: { x: number; y: number; z: number }): boolean;
  /** Engine car `carIndex` is a viewer's own (a seated player's car), never followed. */
  isPlayerCar(carIndex: number): boolean;
  /** The name of the player in engine car `carIndex` when it is another player's (a seated peer's, in a room), else null. */
  peerName(carIndex: number): string | null;
};

const _at = { x: 0, y: 0, z: 0 };

/** What the table calls the theme of a subject that is no civilian, whose own is what she does (`ACTIVITY`). */
const THEME = 200;
/** What befalls somebody that is worth a look at her (`LOG_EVENTS`). */
const NEWS: ReadonlySet<number> = new Set([EVENT_CODE.baby, EVENT_CODE.married, EVENT_CODE.promoted, EVENT_CODE.fired, EVENT_CODE.breakup, EVENT_CODE.wasMugged, EVENT_CODE.carBrokenInto, EVENT_CODE.walkedOut, EVENT_CODE.quarrelled, EVENT_CODE.wonFight, EVENT_CODE.partedFight, EVENT_CODE.wonRace, EVENT_CODE.lostHome, EVENT_CODE.foundHome, EVENT_CODE.raided, EVENT_CODE.tookInDog, EVENT_CODE.stoopWrecked, EVENT_CODE.gotAway]);

/** What a subject does, as the camera films it: standing or sitting, with somebody, on foot, at a run, at the wheel, in a police chase, lying in the street, or a place and no person. */
export const FILM = { still: 0, pair: 1, walk: 2, run: 3, drive: 4, chase: 5, down: 6, spot: 7 } as const;
export type FilmDoing = (typeof FILM)[keyof typeof FILM];

/** Where the camera stands round a subject: its spot on the ground, the way it faces, and the shot (m behind, over its feet, aimed over them, its head over them); how it moves (m/s), what it does and its car. */
export type AutoPose = { x: number; y: number; z: number; yaw: number; back: number; height: number; aimUp: number; headUp: number; vx: number; vz: number; doing: FilmDoing; car: DeformableCar | null };

export function newAutoPose(): AutoPose {
  return { x: 0, y: 0, z: 0, yaw: 0, back: 0, height: 0, aimUp: 0, headUp: 0, vx: 0, vz: 0, doing: FILM.still, car: null };
}

/** A grown-up's eyes are this far (m) over the chest. */
const HEAD_OVER_CHEST = 0.32;
/** Slower than this (m/s) somebody on foot stands. */
const STANDING_SPEED = 0.3;

function isNearOne(poses: CrowdPoses, x: number, z: number, within: number): boolean {
  for (let at = 0; at < poses.bodies; at++) {
    if (poses.shown[at] === 1 && (poses.x[at]! - x) ** 2 + (poses.z[at]! - z) ** 2 < within * within) return true;
  }
  return false;
}

/**
 * The open world as the Auto director sees it: every civilian, foot cop and driver worth a look and why (`fill`), whether one can still be watched,
 * where to stand round one (`poseOf`) and what the look-at bubble says of it (`textOf`). The same bubble the panel shows when the eye is close.
 */
export class OpenWorldScan {
  private readonly world: AutoWorld;
  /** Per resident, the hottest event in progress that names them: written afresh each scan. */
  private readonly heat: Float32Array;

  constructor(world: AutoWorld, residents: number) {
    this.world = world;
    this.heat = new Float32Array(residents);
  }

  /** The resident the player picked by name, who is followed out of sight too: to the car she drives or the place she is in; -1 for none. */
  picked = -1;

  /** Other players' cars are subjects too: on once the player sends the camera off, so a room still watches its players. */
  peersWatched = false;

  /** The subject is another player's car, and those are watched. */
  isPeer(kind: SubjectKind, id: number): boolean {
    return kind === SUBJECT.driver && this.peersWatched && this.world.peerName(id) !== null;
  }

  fill(table: AutoCandidates): void {
    const crowd = this.world.crowd();
    if (crowd !== null) this.fillCrowd(table, crowd);
    const cops = this.world.cops();
    if (cops !== null) this.fillCops(table, cops);
    this.fillDrivers(table);
  }

  watchable(kind: SubjectKind, id: number): boolean {
    const crowd = this.world.crowd();
    switch (kind) {
      case SUBJECT.civilian:
        return crowd !== null && (crowd.poses.shown[id] === 1 || this.world.strayedAt(false, id, _at) || (id === this.picked && this.isAlive(crowd, id)));
      case SUBJECT.cop: {
        const cops = this.world.cops();
        return cops !== null && (cops.shown[id] === 1 || this.world.strayedAt(true, id, _at));
      }
      case SUBJECT.driver:
        return this.watchableCar(id);
      default:
        return crowd !== null;
    }
  }

  /** Where the camera stands for the subject, into `out`; false when it has none (it has gone). */
  poseOf(kind: SubjectKind, id: number, out: AutoPose): boolean {
    const crowd = this.world.crowd();
    if (kind === SUBJECT.driver) return this.carPose(id, out);
    if (kind === SUBJECT.cop) return this.world.cops() !== null && (this.lyingPose(this.world.cops()!, true, id, out) || this.personPose(this.world.cops()!, id, out));
    if (crowd === null) return false;
    if (kind === SUBJECT.civilian) return this.lyingPose(crowd.poses, false, id, out) || this.personPose(crowd.poses, id, out) || (id === this.picked && this.isAlive(crowd, id) && this.hiddenPose(crowd, id, out));
    return kind === SUBJECT.wreck ? this.wreckPose(crowd, id, out) : this.knockPose(crowd, id, out);
  }

  /** Whether anybody on foot stands within `within` m of (x, z). */
  isSomebodyNear(x: number, z: number, within: number): boolean {
    const crowd = this.world.crowd();
    const cops = this.world.cops();
    return (crowd !== null && isNearOne(crowd.poses, x, z, within)) || (cops !== null && isNearOne(cops, x, z, within));
  }

  /** The bubble for the subject: a civilian's or a driver's own line and life log, a cop's, a wrecked building's; null when it has gone. */
  textOf(kind: SubjectKind, id: number): LookText | null {
    const crowd = this.world.crowd();
    if (crowd === null) return null;
    const tick = tickAt(crowd.crowdSeconds);
    if (kind === SUBJECT.civilian || kind === SUBJECT.knock) return this.civilianText(crowd, id, tick);
    if (kind === SUBJECT.wreck) return buildingLines(crowd.state, id, tick);
    if (kind === SUBJECT.cop) return this.copText(id);
    return this.driverText(crowd, id, tick);
  }

  private fillCrowd(table: AutoCandidates, crowd: CivilianCrowd): void {
    const poses = crowd.poses;
    const state = crowd.state;
    const tick = tickAt(crowd.crowdSeconds);
    this.heat.fill(0);
    this.heatFromLog(table, crowd);
    for (let resident = 0; resident < poses.bodies; resident++) {
      // A dog that is no resident is somebody to watch only while its body is not where its row walks.
      if (poses.shown[resident] === 0 || resident >= poses.count) {
        if (this.world.strayedAt(false, resident, _at)) table.add(SUBJECT.civilian, resident, Math.max(this.heat[resident]!, DOWN_INTEREST), THEME + SUBJECT.knock);
        continue;
      }
      const flags = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]!;
      const activity = poses.activity[resident]!;
      const plot = this.plotOf(state, resident, tick);
      let interest = Math.max(this.heat[resident]!, activityInterest(activity), plot, moodInterest(moodOf(state, resident, tick)));
      if ((flags & FLAG.wanted) !== 0) interest = Math.max(interest, poses.speed[resident]! >= COP_RUN_SPEED ? CHASED_INTEREST : WANTED_INTEREST);
      else if ((flags & FLAG.criminal) !== 0) interest = Math.max(interest, CRIMINAL_INTEREST);
      table.add(SUBJECT.civilian, resident, interest, activity);
    }
  }

  /** How interesting (0-1) what `resident` is about to do or doing there is, or what just befell her: nothing one sees on her yet. */
  private plotOf(state: CityState, resident: number, tick: number): number {
    const { ints } = state;
    const base = resident * RESIDENT_INT_STRIDE;
    const near = ints[base + RESIDENT_INT.arriveTick]! - tick <= PLOT_LEAD_SECONDS * DECISION_HZ;
    const plot = near ? purposeInterest(ints[base + RESIDENT_INT.legPurpose]!) : 0;
    const news = NEWS.has(ints[base + RESIDENT_INT.moodEvent]!) && tick - ints[base + RESIDENT_INT.moodTick]! <= NEWS_SECONDS * DECISION_HZ;
    return news ? Math.max(plot, NEWS_INTEREST) : plot;
  }

  /** The log's events in progress: a civilian they name gets their heat; a wreck, and the place of a knock or an ambulance call whose body this machine does not have, are spots of their own. */
  private heatFromLog(table: AutoCandidates, crowd: CivilianCrowd): void {
    const log = crowd.eventLog();
    const now = crowd.crowdSeconds;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) {
      const kind = log[at]!;
      const subject = log[at + 1]!;
      const interest = eventInterest(kind, now - log[at + 2]!);
      if (interest === 0) continue;
      if (kind === EVENT_KIND.wreck) table.add(SUBJECT.wreck, subject, interest, THEME + SUBJECT.wreck);
      else if ((kind === EVENT_KIND.knock || kind === EVENT_KIND.ambulance) && !this.world.strayedAt(false, subject, _at)) table.add(SUBJECT.knock, subject, interest, THEME + SUBJECT.knock);
      else if (kind !== EVENT_KIND.copDown) this.warm(subject, interest);
      if ((kind === EVENT_KIND.push || kind === EVENT_KIND.fight) && log[at + EVENT_TRIPLE] === EVENT_KIND.alongside) this.warm(log[at + EVENT_TRIPLE + 1]!, interest);
    }
  }

  private warm(resident: number, interest: number): void {
    if (resident >= 0 && resident < this.heat.length) this.heat[resident] = Math.max(this.heat[resident]!, interest);
  }

  private fillCops(table: AutoCandidates, cops: CrowdPoses): void {
    for (let cop = 0; cop < cops.count; cop++) {
      if (cops.shown[cop] === 0) continue;
      table.add(SUBJECT.cop, cop, copInterest(cops.activity[cop]!, cops.speed[cop]!), THEME + SUBJECT.cop);
    }
  }

  private fillDrivers(table: AutoCandidates): void {
    const cars = this.world.cars();
    for (let index = 0; index < cars.length; index++) {
      if (!this.watchableCar(index)) continue;
      const car = cars[index]!;
      if (this.world.isGetaway(index)) table.add(SUBJECT.driver, index, GETAWAY_INTEREST, THEME + SUBJECT.driver);
      else table.add(SUBJECT.driver, index, index === this.world.ambulanceCar() ? ambulanceInterest(this.world.ambulanceState()) : driverInterest(hypot2(car.velocity.x, car.velocity.z), car.sirens), THEME + SUBJECT.driver);
    }
  }

  /** A car in play with a driver: a resident's, a police car (the patrol's), the ambulance (a client has no traffic to name its drivers, but is told its car), or while `peersWatched` another player's; not the viewer's own, not put away. */
  private watchableCar(index: number): boolean {
    const car = this.world.cars()[index];
    if (car === undefined || car.stored || car.vaporized || !car.group.visible) return false;
    if (this.world.peerName(index) !== null) return this.peersWatched;
    if (this.world.isPlayerCar(index)) return false;
    return this.world.residentAt(index) >= 0 || car.style.id === "police" || index === this.world.ambulanceCar();
  }

  private personPose(poses: CrowdPoses, index: number, out: AutoPose): boolean {
    if (index >= poses.bodies || poses.shown[index] === 0) return false;
    out.x = poses.x[index]!;
    out.y = poses.feetY[index]!;
    out.z = poses.z[index]!;
    out.yaw = poses.yaw[index]!;
    const speed = poses.speed[index]!;
    out.vx = detSin(out.yaw) * speed;
    out.vz = detCos(out.yaw) * speed;
    out.car = null;
    out.doing = speed >= COP_RUN_SPEED ? FILM.run : speed >= STANDING_SPEED ? FILM.walk : poses.partner[index]! >= 0 ? FILM.pair : FILM.still;
    out.back = PERSON_SHOT.back;
    out.height = PERSON_SHOT.height;
    out.aimUp = chestY(poses, index) - out.y;
    // An animal's head is as good as its trunk: it carries it in front, not over it.
    out.headUp = out.aimUp + (isPerson(poses, index) ? HEAD_OVER_CHEST * sizeOf(poses, index) : 0);
    return true;
  }

  /** Somebody whose body is not where `poses` has them: over the body, from the side they last faced. */
  private lyingPose(poses: CrowdPoses, cop: boolean, id: number, out: AutoPose): boolean {
    if (id >= poses.bodies || !this.world.strayedAt(cop, id, _at)) return false;
    out.x = _at.x;
    out.y = _at.y;
    out.z = _at.z;
    out.yaw = poses.yaw[id]!;
    out.vx = 0;
    out.vz = 0;
    out.car = null;
    out.doing = FILM.down;
    out.back = LYING_SHOT.back;
    out.height = LYING_SHOT.height;
    out.aimUp = LYING_SHOT.aimUp;
    out.headUp = out.aimUp;
    return true;
  }

  private isAlive(crowd: CivilianCrowd, resident: number): boolean {
    return crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1;
  }

  /** The car resident `resident` drives, -1 for none. */
  carOf(resident: number): number {
    const cars = this.world.cars();
    for (let index = 0; index < cars.length; index++) if (this.world.residentAt(index) === resident) return index;
    return -1;
  }

  /** Who drives car `car`, -1 for nobody the city knows. */
  driverOf(car: number): number {
    return this.world.residentAt(car);
  }

  /** Somebody who is not drawn: the ambulance that took her, the car she drives, else the front of the place she is in or bound for. */
  private hiddenPose(crowd: CivilianCrowd, resident: number, out: AutoPose): boolean {
    const car = this.world.ambulanceVictim() === resident ? this.world.ambulanceCar() : this.carOf(resident);
    if (car >= 0) return this.carPose(car, out);
    return this.wreckPose(crowd, crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!, out);
  }

  private carPose(index: number, out: AutoPose): boolean {
    const car = this.world.cars()[index];
    if (car === undefined || !this.watchableCar(index)) return false;
    const shot = (car.style.camera ?? PLATFORM_CAMERA).third;
    out.x = car.group.position.x;
    out.y = car.group.position.y;
    out.z = car.group.position.z;
    out.yaw = detAtan2(car.fwdFlat.x, car.fwdFlat.z);
    out.vx = car.velocity.x;
    out.vz = car.velocity.z;
    out.car = car;
    out.doing = car.sirens || this.world.isGetaway(index) ? FILM.chase : FILM.drive;
    out.back = shot.dist;
    out.height = shot.height;
    out.aimUp = shot.aimUp;
    out.headUp = out.aimUp;
    return true;
  }

  /** The front of place `place`, a wrecked one or one somebody is in: its wall's middle, "facing" into the building (the camera stands out in the street behind that heading). */
  private wreckPose(crowd: CivilianCrowd, place: number, out: AutoPose): boolean {
    const entry = crowd.state.map.places[place];
    if (entry === undefined) return false;
    out.x = entry.x + detCos(entry.yaw) * (entry.depth / 2);
    out.z = entry.z - detSin(entry.yaw) * (entry.depth / 2);
    out.y = 0;
    out.yaw = detAtan2(-detCos(entry.yaw), detSin(entry.yaw));
    this.spotShot(out);
    return true;
  }

  /** Where the one run down was last drawn, which is where she was hit: her row has the spot only some seconds after it. On a machine that has never drawn her (a guest who came in since) it is the row's, once that has it. */
  private knockPose(crowd: CivilianCrowd, resident: number, out: AutoPose): boolean {
    out.x = crowd.poses.x[resident]!;
    out.z = crowd.poses.z[resident]!;
    if (out.x === 0 && out.z === 0 && !isDownAt(crowd.state, resident, out)) return false;
    out.y = 0;
    out.yaw = crowd.poses.yaw[resident]!;
    this.spotShot(out);
    return true;
  }

  private spotShot(out: AutoPose): void {
    out.vx = 0;
    out.vz = 0;
    out.car = null;
    out.doing = FILM.spot;
    out.back = SPOT_SHOT.back;
    out.height = SPOT_SHOT.height;
    out.aimUp = SPOT_SHOT.aimUp;
    out.headUp = out.aimUp;
  }

  private copText(cop: number): LookText | null {
    const cops = this.world.cops();
    if (cops === null || cops.shown[cop] === 0) return null;
    const state = this.world.crowd()?.state;
    const name = state === undefined ? cop + 1 : officerName(state.seed, cop, ((cops.look[cop]! >>> LOOK.womanShift) & 1) === 1);
    const doing = this.policeWork(cop, cops.activity[cop]!) ?? (cops.activity[cop] === ACTIVITY.phoneCall ? "calling the tow truck" : cops.speed[cop]! > 0 ? "on the move" : "on the beat");
    return { title: `Officer ${name} - ${doing}`, lines: [] };
  }

  /** What foot cop `cop` is about with somebody, whom and what for; null when he deals with nobody. */
  private policeWork(cop: number, activity: number): string | null {
    const state = this.world.crowd()?.state;
    const suspect = this.world.suspectOf(cop);
    if (state === undefined || suspect === null) return null;
    const verb = activity === ACTIVITY.escorting ? "leading away" : activity === ACTIVITY.arresting ? "arresting" : "talking to";
    // A player is no resident: the city holds no name of his and no offence.
    if (suspect.subject < 0) return `${verb} a player`;
    return `${verb} ${residentNameText(state, suspect.subject)} ${suspect.jaywalk ? "about crossing against the light" : `for ${offenceText(offenceOf(state, suspect.subject))}`}`;
  }

  /** A civilian's line, then what he is doing when the line does not say it, then his life log. */
  private civilianText(crowd: CivilianCrowd, resident: number, tick: number): LookText {
    const { capacity, dogs } = crowd.state;
    if (resident >= capacity) return { title: `${dogName(dogs.get(resident - capacity, DOG.name))}${crowd.poses.shown[resident] === 1 ? "" : " - knocked down"}`, lines: [] };
    const doing = crowd.poses.shown[resident] === 1 ? activityLine(crowd.poses.activity[resident]!) : null;
    const history = [...rumorLines(crowd.state, resident, tick), ...historyLines(crowd.state, resident)];
    return { title: civilianLine(crowd.state, resident, tick), lines: doing === null ? history : [doing, ...history] };
  }

  private ambulanceText(): LookText {
    const state = this.world.ambulanceState();
    if (state === AMBULANCE.loading) return { title: "Ambulance - paramedics at the scene", lines: ["loading a patient"] };
    return { title: state === AMBULANCE.leaving ? "Ambulance - driving off" : "Ambulance - answering a call", lines: ["lights on"] };
  }

  private someoneGetsAway(): boolean {
    for (let index = 0; index < this.world.cars().length; index++) if (this.world.isGetaway(index)) return true;
    return false;
  }

  private driverText(crowd: CivilianCrowd, carIndex: number, tick: number): LookText | null {
    const car = this.world.cars()[carIndex];
    if (car === undefined) return null;
    const resident = this.world.residentAt(carIndex);
    const peer = this.world.peerName(carIndex);
    if (peer !== null) return { title: peer, lines: ["a player, at the wheel"] };
    if (resident >= 0) return { title: civilianLine(crowd.state, resident, tick), lines: [this.world.isGetaway(carIndex) ? "at the wheel, the police after the car" : "at the wheel", ...historyLines(crowd.state, resident)] };
    if (carIndex === this.world.ambulanceCar()) return this.ambulanceText();
    return { title: `Patrol car - officer at the wheel`, lines: [!car.sirens ? "on patrol" : this.someoneGetsAway() ? "siren on, after a getaway car" : "siren on, answering a call"] };
  }
}
