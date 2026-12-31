import { detAtan2, detCos, detSin } from "../../kernel/physics-core.js";
import { CHASE_STEP_STRIDE, PLAYER_ACTORS } from "../civilians/civilian-constants.ts";
import { SUBJECT_MODE } from "./case-table.ts";
import { type ChaseLadder, CHASE_STEP, DRIVER_RUNGS, RUNG, WHY } from "./chase-ladder.ts";
import { type ChasePack, QUARRIES, type Quarry } from "./chase-pack.ts";
import type { LawPorts } from "./offence-source.ts";
import { CAR_SIGHT, COP_SIGHT, CRIME_HZ, DRIVER_CHASE_SECONDS, FOOT_COP_COUNT, LET_OUT_PACE, MAX_CASES, PATROL_SLOTS, REDIRECT_SECONDS, STEP_OUT_SECONDS, STOLEN_SEARCH_SECONDS, STOLEN_SECONDS, STOLEN_TOLD_SECONDS } from "./crime-constants.ts";
import type { FootLaw } from "./foot-law.ts";
import type { LineOfSight } from "./offence-source.ts";
import type { PatrolCars } from "./patrol-cars.ts";
import type { PlayerLaw } from "./player-law.ts";

/** Police cars after one driver before the pack takes over: one, then a second. */
const CARS_AT = [0, 1, 2, 2, 2] as const;
/** Police cars the pack may have on one it hunts: two that work together, then all there are. */
const PACK_AT = [0, 0, 0, 2, PATROL_SLOTS] as const;
/** Cars asked of an empty pool are asked for again this often (grid steps). */
const ASK_EVERY = REDIRECT_SECONDS * CRIME_HZ;

type ChasePorts = Pick<LawPorts, "driverActor" | "carOfActor" | "chaseStep">;

const blankQuarry = (): Quarry => ({ x: 0, z: 0, yaw: 0, vx: 0, vz: 0, car: -1 });

/**
 * Keeps every chase of the police going on the machine that judges them, one ladder for all (`ChaseLadder`): who is in sight, how many cars are after a driver, and whom the pack hunts; a player's goes on when he gets into a car or out of one.
 * The foot law steps the chases of residents on foot itself (`Suspects`).
 */
export class Chases {
  private readonly law: FootLaw;
  private readonly patrol: PatrolCars | null;
  private readonly pack: ChasePack | null;
  private readonly ladder: ChaseLadder;
  private readonly ports: ChasePorts;
  private readonly lineOfSight: LineOfSight | null;
  /** Per rung: the car the police are after for it (-1: none), and per driver's rung when that chase began. */
  private readonly carOf = new Int32Array(RUNG.driver + DRIVER_RUNGS).fill(-1);
  private readonly since = new Float64Array(DRIVER_RUNGS);
  /** Per driver's rung: who was last at the wheel (-1: nobody yet), and 1 for one who ran to that car from the police. */
  private readonly driverOf = new Int32Array(DRIVER_RUNGS).fill(-1);
  private readonly isGetaway = new Uint8Array(DRIVER_RUNGS);
  /** The cars taken from somebody that the police look for (-1: none), one per player, and since when (s). */
  private readonly stolen = new Int32Array(PLAYER_ACTORS).fill(-1);
  private readonly stolenAt = new Float64Array(PLAYER_ACTORS);
  /** Per player: when (s) he left the car they are after, -1 while he drives it. */
  private readonly leftAt = new Float64Array(PLAYER_ACTORS).fill(-1);
  /** Per player: the step the host last told of, and what for (`CHASE_STEP_STRIDE`). */
  private readonly told = new Uint8Array(PLAYER_ACTORS);
  private readonly quarries: Quarry[] = Array.from({ length: QUARRIES }, blankQuarry);
  private count = 0;
  private most = 0;
  private readonly at: Quarry = blankQuarry();

  constructor(law: FootLaw, patrol: PatrolCars | null, pack: ChasePack | null, ports: ChasePorts, lineOfSight: LineOfSight | null) {
    this.law = law;
    this.patrol = patrol;
    this.pack = pack;
    this.ladder = law.ladder;
    this.ports = ports;
    this.lineOfSight = lineOfSight;
  }

  /** The police want whoever is at the wheel of car `carIndex`, at (x, z), for `why`, on step `step` at least; `grace`: they know the car but have this long (s) to get it in sight. False when they are after it already, nobody is at the wheel, or no car can go. */
  wantDriver(carIndex: number, x: number, z: number, step: number, why: number, seconds: number, grace = 0): boolean {
    if (this.patrol === null || this.carOf.includes(carIndex)) return false;
    const actor = this.ports.driverActor(carIndex);
    let rung = RUNG.player + actor;
    if (actor < 0) {
      rung = this.freeDriverRung();
      if (rung < 0 || this.patrol.driverAt(carIndex) < 0) return false;
      this.since[rung - RUNG.driver] = seconds;
    }
    if (!this.patrol.pursue(carIndex, 1, x, z, seconds)) return false;
    this.carOf[rung] = carIndex;
    this.ladder.blame(rung, why);
    this.ladder.open(rung, step, grace);
    return true;
  }

  private freeDriverRung(): number {
    const free = this.ladder.step.subarray(RUNG.driver).indexOf(CHASE_STEP.none);
    return free < 0 ? -1 : RUNG.driver + free;
  }

  /** The suspect `resident` of foot case `caseIndex` drove off in car `carIndex`: the chase goes on after the car, a step up. `alone`: nobody else of the case is left to chase on foot. */
  takeToCar(caseIndex: number, resident: number, carIndex: number, alone: boolean, seconds: number): void {
    const foot = RUNG.foot + caseIndex;
    const rung = this.freeDriverRung();
    const step = this.ladder.step[foot]!;
    if (step === CHASE_STEP.none || rung < 0 || !this.atWheel(carIndex)) {
      this.law.gotAway(resident);
      return;
    }
    if (alone) this.ladder.move(foot, rung);
    this.ladder.open(rung, Math.min(CHASE_STEP.hunt, step + 1));
    const driver = rung - RUNG.driver;
    this.since[driver] = seconds;
    this.driverOf[driver] = resident;
    this.isGetaway[driver] = 1;
    this.sendCars(rung, seconds, true);
  }

  /** Whether `resident` is at the wheel of the car she ran to, the police after her: she pulls over for nobody. */
  runsByCar(resident: number): boolean {
    for (let driver = 0; driver < DRIVER_RUNGS; driver++) if (this.isGetaway[driver] === 1 && this.driverOf[driver] === resident) return true;
    return false;
  }

  /** Player `actor` took car `carIndex` from somebody at crowd second `seconds`: while the police are after him, one more thing they want him for. */
  noteStolen(carIndex: number, actor: number, seconds: number): void {
    if (actor < 0 || actor >= PLAYER_ACTORS) return;
    this.stolen[actor] = carIndex;
    this.stolenAt[actor] = seconds;
    if (this.ladder.step[RUNG.player + actor] !== CHASE_STEP.none) this.ladder.blame(RUNG.player + actor, WHY.stole);
  }

  /** The police are after him in a car that was taken from somebody: once one of them sees it, or its owner has told them, for as long as he drives it. */
  private lookForStolen(actor: number, seconds: number): void {
    const car = this.stolen[actor]!;
    if (car < 0) return;
    const since = seconds - this.stolenAt[actor]!;
    if (since > STOLEN_SECONDS || this.ladder.step[RUNG.player + actor] !== CHASE_STEP.none) this.stolen[actor] = -1;
    if (this.stolen[actor] === -1 || this.ports.driverActor(car) !== actor || !this.atWheel(car)) return;
    const seen = this.isSeen();
    if ((seen || since >= STOLEN_TOLD_SECONDS) && this.wantDriver(car, this.at.x, this.at.z, CHASE_STEP.alone, WHY.stole, seconds, seen ? 0 : STOLEN_SEARCH_SECONDS)) this.stolen[actor] = -1;
  }

  /** Whoever drives car `carIndex` did `why`, worth `deed` seconds of chase; nothing when nobody is after him. */
  noteDeed(carIndex: number, deed: number, why: number): void {
    const rung = this.carOf.indexOf(carIndex);
    if (rung < 0) return;
    this.ladder.blame(rung, why);
    this.ladder.add(rung, deed);
  }

  /** The chase of whoever drives car `carIndex` is over: he is caught. */
  caught(carIndex: number): void {
    const rung = this.carOf.indexOf(carIndex);
    if (rung >= 0) this.ladder.close(rung);
  }

  /** The step the chase of `rung` is on, what it is for and the seconds he must hide for it to come down, into `out`. */
  read(rung: number, out: { step?: number; hide?: number; why?: number }): void {
    out.why = this.ladder.why[rung]!;
    out.step = this.ladder.step[rung]!;
    out.hide = this.ladder.hideLeft(rung);
  }

  /** The rung of car `carIndex`'s chase, -1 for none. */
  rungOf(carIndex: number): number {
    return this.carOf.indexOf(carIndex);
  }

  /** One grid step of `dt` s at crowd second `seconds`. */
  step(seconds: number, dt: number): void {
    this.count = 0;
    this.most = 0;
    const asks = Math.round(seconds * CRIME_HZ) % ASK_EVERY === 0;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) this.stepPlayer(actor, seconds, dt, asks);
    for (let driver = 0; driver < DRIVER_RUNGS; driver++) this.stepDriver(driver, seconds, dt, asks);
    for (let caseIndex = 0; caseIndex < MAX_CASES; caseIndex++) this.addRunner(caseIndex, seconds);
    this.pack?.step(this.quarries, this.count, Math.min(PATROL_SLOTS, this.most), seconds, dt);
  }

  private stepPlayer(actor: number, seconds: number, dt: number, asks: boolean): void {
    const rung = RUNG.player + actor;
    const player = this.law.players[actor]!;
    if (asks) this.lookForStolen(actor, seconds);
    if (this.ladder.step[rung] !== CHASE_STEP.none) {
      const there = player.body.present ? this.onFoot(player) : this.atWheel(this.carDrivenBy(actor));
      this.ladder.tick(rung, there && (player.isUp ? player.isSeenUp() : this.isSeen()), dt);
      if (there) this.addQuarry(rung);
      if (player.body.present) this.goOnFoot(actor, seconds);
      else if (there) {
        this.leftAt[actor] = -1;
        this.sendCars(rung, seconds, asks);
      } else {
        // Thrown out or getting out: neither at a wheel nor on his feet yet, and the cars stay on the one he left.
        if (this.leftAt[actor]! < 0) this.leftAt[actor] = seconds;
        if (seconds - this.leftAt[actor]! > STEP_OUT_SECONDS) this.keepCar(rung, seconds);
      }
    } else this.keepCar(rung, seconds);
    const step = this.ladder.step[rung]!;
    const why = this.ladder.why[rung]!;
    const news = step === CHASE_STEP.none ? 0 : step + why * CHASE_STEP_STRIDE;
    if (news === this.told[actor]) return;
    this.told[actor] = news;
    this.ports.chaseStep(actor, step, seconds, why);
  }

  /** He is out of the car he fled in: the police cars come up to it, the cop of the first to stop there gets out after him, and the others go off it. */
  private goOnFoot(actor: number, seconds: number): void {
    const player = this.law.players[actor]!;
    const rung = RUNG.player + actor;
    const car = this.carOf[rung]!;
    player.goOn(seconds);
    const { body, street, openCase } = player;
    if (openCase >= 0 && (body.lies || body.speed <= LET_OUT_PACE)) this.patrol?.letNearestOut(openCase, street.x, street.z, seconds);
    if (car < 0) return;
    if (this.leftAt[actor]! < 0) this.leftAt[actor] = seconds;
    const isOut = player.chasing && this.patrol !== null && this.patrol.stepOut(car, player.openCase, seconds);
    if (!isOut && player.chasing && seconds - this.leftAt[actor]! <= STEP_OUT_SECONDS) return;
    this.patrol?.endPursuit(car, seconds);
    this.carOf[rung] = -1;
    this.leftAt[actor] = -1;
  }

  private stepDriver(driver: number, seconds: number, dt: number, asks: boolean): void {
    const rung = RUNG.driver + driver;
    const car = this.carOf[rung]!;
    if (car >= 0 && this.ladder.step[rung] !== CHASE_STEP.none) {
      this.at.car = car;
      const there = this.patrol !== null && this.patrol.driverAt(car) >= 0 && this.atWheel(car);
      const resident = this.patrol?.driverAt(car) ?? -1;
      if (!there) this.goOnBeside(rung, car, seconds);
      else if (seconds - this.since[driver]! > DRIVER_CHASE_SECONDS || !this.ladder.tick(rung, this.isSeen(), dt)) {
        this.ladder.close(rung);
        this.law.gotAway(resident);
      } else {
        this.driverOf[driver] = resident;
        this.sendCars(rung, seconds, asks);
        this.addQuarry(rung);
      }
    }
    this.keepCar(rung, seconds);
    if (this.ladder.step[rung] !== CHASE_STEP.none) return;
    this.driverOf[driver] = -1;
    this.isGetaway[driver] = 0;
  }

  /** Whoever drove car `car` is out of it, and not by the police: the chase goes on on foot if she is on her feet, else it is over. */
  private goOnBeside(rung: number, car: number, seconds: number): void {
    const resident = this.driverOf[rung - RUNG.driver]!;
    const step = this.ladder.step[rung]!;
    this.ladder.close(rung);
    const caseIndex = resident < 0 ? -1 : this.law.runsFromCar(resident, step);
    if (caseIndex >= 0) this.patrol?.stepOut(car, caseIndex, seconds);
  }

  /** The cars go off one whose chase is over, or who is in no car, or in another. */
  private keepCar(rung: number, seconds: number): void {
    const car = this.carOf[rung]!;
    if (car < 0 || (this.ladder.step[rung] !== CHASE_STEP.none && this.at.car === car)) return;
    this.patrol?.endPursuit(car, seconds);
    this.carOf[rung] = -1;
  }

  private sendCars(rung: number, seconds: number, asks: boolean): void {
    const isNew = this.carOf[rung] !== this.at.car;
    if (isNew && this.carOf[rung]! >= 0) this.patrol?.endPursuit(this.carOf[rung]!, seconds);
    this.carOf[rung] = this.at.car;
    if (isNew || asks) this.patrol?.pursue(this.at.car, CARS_AT[this.ladder.step[rung]!]!, this.at.x, this.at.z, seconds);
  }

  /** The suspect of foot case `caseIndex` who runs, once her chase has come that far. */
  private addRunner(caseIndex: number, seconds: number): void {
    const { table, walkers } = this.law;
    const slot = table.slotOf(caseIndex, 0);
    const runner = table.mode[slot] === SUBJECT_MODE.fleeing ? slot : slot + 1;
    if (table.mode[runner] !== SUBJECT_MODE.fleeing) return;
    const walker = FOOT_COP_COUNT + runner;
    const speed = walkers.speed[walker]!;
    this.at.car = -1;
    this.at.x = walkers.x[walker]!;
    this.at.z = walkers.z[walker]!;
    this.at.yaw = walkers.yaw[walker]!;
    this.at.vx = detSin(this.at.yaw) * speed;
    this.at.vz = detCos(this.at.yaw) * speed;
    this.addQuarry(RUNG.foot + caseIndex);
    if (this.at.vx * this.at.vx + this.at.vz * this.at.vz <= LET_OUT_PACE * LET_OUT_PACE) this.patrol?.letNearestOut(caseIndex, this.at.x, this.at.z, seconds);
  }

  private addQuarry(rung: number): void {
    const most = PACK_AT[this.ladder.step[rung]!]!;
    if (most === 0 || this.count === QUARRIES) return;
    const quarry = this.quarries[this.count++]!;
    quarry.x = this.at.x;
    quarry.z = this.at.z;
    quarry.yaw = this.at.yaw;
    quarry.vx = this.at.vx;
    quarry.vz = this.at.vz;
    quarry.car = this.at.car;
    this.most += most;
  }

  private carDrivenBy(actor: number): number {
    if (this.patrol === null) return -1;
    return this.ports.carOfActor(actor);
  }

  /** Into `at`: the player on foot, where the street has him. */
  private onFoot({ body, street }: PlayerLaw): boolean {
    const { at } = this;
    at.car = -1;
    at.x = street.x;
    at.z = street.z;
    at.yaw = detAtan2(body.dirX, body.dirZ);
    at.vx = body.dirX * body.speed;
    at.vz = body.dirZ * body.speed;
    return true;
  }

  /** Into `at`: car `car` and how it moves; false for none. */
  private atWheel(car: number): boolean {
    const { at } = this;
    at.car = car;
    const snap = car < 0 || this.patrol === null ? null : this.patrol.carAt(car);
    if (snap === null) return false;
    at.x = snap.x;
    at.z = snap.z;
    at.yaw = snap.yaw;
    at.vx = snap.vx;
    at.vz = snap.vz;
    return true;
  }

  private isSeen(): boolean {
    const { x, z } = this.at;
    return this.law.copSees(x, z, COP_SIGHT) || (this.patrol?.sees(x, z, CAR_SIGHT, this.lineOfSight) ?? false);
  }
}
