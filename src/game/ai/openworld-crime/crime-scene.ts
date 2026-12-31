import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { blankStrike, CAR_REACH_SQUARED, fell, felled, FLYING_NOTES, flyingNear, noteFlying, RUN_DOWN, runDownBy, thrownBy, type FigureStrike, type StrikePoint } from "../../scenes/figure-strike.ts";
import type { DeformableCar } from "../../vehicle/car.ts";
import { LOOSE_BODIES } from "../../vehicle/part-state.ts";
import { activeGround } from "../../world/ground.ts";
import type { Stoops } from "../../world/openworld/openworld-stoops.ts";
import type { OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { COP_KO_BLOWS, PLAYER_ACTORS } from "../civilians/civilian-constants.ts";
import { punchGap } from "../civilians/civilian-contact.ts";
import { chestMet, type LookRay, type Meeting } from "../civilians/civilian-look.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness, type DoorSpot } from "../civilians/civilian-car-door.ts";
import type { CrowdPoses } from "../civilians/crowd-poses.ts";
import type { Obstacles } from "../obstacles.ts";
import { CHASE_STEP, DEED, RUNG, WHY } from "./chase-ladder.ts";
import { ChasePack, type MakeHunters } from "./chase-pack.ts";
import { Chases } from "./chases.ts";
import { fillCopPoses, liftHeard, newCopPoses, overlaySuspects } from "./crime-poses.ts";
import { CAR_COP, CRIME_HZ, CRIME_STEP_SECONDS, FOOT_COP_COUNT, GRID_EPSILON, HEARD_COP_DOWN_LATE_SECONDS, HEARD_FOOT_LATE_SECONDS, HEAT_CARS, HEAT_KNOCKS, HEAT_SECONDS, MAX_STEPS_PER_CALL, PATROL_SLOTS, ROLLS_UP, RED_LIGHT_SIGHT } from "./crime-constants.ts";
import { COP_MODE } from "./foot-cops.ts";
import { FootLaw } from "./foot-law.ts";
import type { Hurdles } from "./hurdles.ts";
import type { CrossingSignals, FootDoes, LawPorts, LineOfSight, OffenceSource, Spot } from "./offence-source.ts";
import { FIST } from "../../world/openworld/held-items.ts";
import { WILL } from "./suspect-will.ts";
import { PatrolCars, type PatrolCarPorts } from "./patrol-cars.ts";
import type { ArrestCars } from "./arrests.ts";

/** What the law needs of the engine. */
export interface CrimePorts extends LawPorts {
  /** The human's car `carIndex` was held slow by a patrol car long enough: what a bust of the player means is the engine's. */
  playerBusted(carIndex: number, seconds: number): void;
  /** The traffic's cars for the law to lease; null: the law is on foot. */
  cars: PatrolCarPorts | null;
  /** Survival's hunters on this course, for the last steps of a chase; null: a chase stays with the cars that follow. */
  hunters: MakeHunters | null;
  /** The cars an arrest rides in when the law has no patrol cars of its own (a client's view of the host's); null: none. */
  rides: ArrestCars | null;
  /** The course's solids the patrol cars bend round; null: they drive straight at their aim. */
  obstacles: Obstacles | null;
  /** The course's low things a runner and the cops after her get over; absent: they run through them. */
  hurdles?: Hurdles | null;
  /** Seconds a human is held slow beside a patrol car before the bust (Survival's hold). */
  playerBustSeconds: number;
  /** The sight lines between people past the course's buildings; null: open ground, every line clear. */
  lineOfSight: LineOfSight | null;
  /** The signals the crossings obey; null: no signals, nobody is stopped for jaywalking. */
  signals: CrossingSignals | null;
}

const DOES_NOTHING: FootDoes = { lies: false, strains: false, leaps: false, armed: false };

/** The pursuit strip's numbers: the cops and cars after him, the bust hold run so far, the step the chase is on (`CHASE_STEP`) and the seconds he must stay out of sight for it to come down one. */
type ChaseReading = { cops: number; hold: number; left: number; step?: number; hide?: number; why?: number };
/** Cops a guest's strip counts on each step: his machine has no patrol cars to count. */
const COPS_HEARD = [0, 1, 2, 2, PATROL_SLOTS] as const;

/**
 * The open world's police: foot cops and patrol cars answering the crimes and fights the society holds against its residents, the red lights cars run and the walkers who cross against them. `step` once per sim step on the host and solo player, once
 * a frame on a client (which raises no events); then `copPoses` and the overlay on the crowd's poses are ready to draw.
 */
export class CrimeScene {
  readonly copPoses: CrowdPoses;
  private readonly law: FootLaw;
  readonly patrol: PatrolCars | null;
  private readonly pack: ChasePack | null;
  /** The chases going on, on the machine that judges them. */
  readonly chases: Chases;
  private readonly ports: CrimePorts;
  private authority = false;
  /** Whether the door the car's cop got out by is still to be shut. */
  private isDoorOpen = false;
  /** A guest has the host's cops and suspects in a fresh frame of people: it draws those (`OpenWorldShared.poseRows`) and not its own law's poses. The law itself still steps. */
  heardPoses = false;
  /** Per foot cop: 1 once his row in `copPoses` was written from a host's record (`markHeardCops`) or by this law's own fill; else the row is the zeros `createCrowdPoses` made, not a place. */
  private readonly copHeard = new Uint8Array(FOOT_COP_COUNT);
  /** The rowhomes' stoops, which lift the cops and the suspects the law draws to the step under them: none (the street's height) until the engine gives the crowd's. */
  stoops: Stoops | null = null;
  /** Per car: the civilians it ran down in the current minute and when that minute began. */
  private readonly heatKnocks = new Uint8Array(HEAT_CARS);
  private readonly heatSince = new Float64Array(HEAT_CARS);
  /** Per foot cop: the crowd second of the latest knock heard or found (the host's event), and one waiting for this peer's clock (-1 none). */
  private readonly copDownAt = new Float64Array(FOOT_COP_COUNT).fill(-1);
  private readonly copDownDue = new Float64Array(FOOT_COP_COUNT).fill(-1);
  private readonly copBlows = new Uint8Array(FOOT_COP_COUNT);
  /** The flying bodies of the car `findCopHits` is at. */
  private readonly flying = new Float64Array(FLYING_NOTES);
  /** Per resident: the crowd second of the latest hook release heard or found, and one waiting for this peer's clock (-1 none). */
  private readonly sparedAt: Float64Array;
  private readonly sparedDue: Float64Array;
  private copStrikes: FigureStrike[] = [];
  private readonly door: Spot = { x: 0, z: 0 };
  /** The share of the grid step after the last one taken that the poses were drawn at. */
  drawShare = 0;
  /** Per actor: the crowd second of the latest chase, grip and arrest the host told of, and one waiting for this peer's clock (-1 none) with its cop. */
  private readonly footChaseAt = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footChaseDue = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footChaseCop = new Int8Array(PLAYER_ACTORS);
  private readonly footGripAt = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footGripDue = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footGripCop = new Int8Array(PLAYER_ACTORS);
  private readonly footArrestAt = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footArrestDue = new Float64Array(PLAYER_ACTORS).fill(-1);
  private readonly footArrestCop = new Int8Array(PLAYER_ACTORS);

  constructor(map: OpenWorldMap, source: OffenceSource, ports: CrimePorts, seed: number) {
    this.ports = ports;
    this.copPoses = newCopPoses(seed);
    this.sparedAt = new Float64Array(source.residentCount).fill(-1);
    this.sparedDue = new Float64Array(source.residentCount).fill(-1);
    this.law = new FootLaw(map, source, ports, { opened: (caseIndex, x, z) => this.patrol?.dispatchToScene(caseIndex, x, z, this.law.seconds) ?? true, closed: (caseIndex) => this.patrol?.finishCase(caseIndex, this.law.seconds), cars: () => this.patrol, rides: () => this.patrol ?? ports.rides, copBeaten: (cop, dirX, dirZ) => this.beatCop(cop, dirX, dirZ), droveOff: (caseIndex, resident, carIndex, alone) => this.chases.takeToCar(caseIndex, resident, carIndex, alone, this.law.seconds) }, seed, { lineOfSight: ports.lineOfSight, signals: ports.signals, otherCopsSee: (x, z, range) => this.patrol?.sees(x, z, range, ports.lineOfSight) ?? false }, ports.playerBustSeconds);
    this.law.walkers.hurdles = ports.hurdles ?? null;
    this.patrol = ports.cars === null ? null : new PatrolCars(ports.cars, { wantsCop: (caseIndex) => this.law.wantsCarCop(caseIndex), arrived: (caseIndex, door, seconds) => this.carCopGetsOut(caseIndex, door, seconds), busted: (resident, carIndex, seconds) => this.bustDriver(resident, carIndex, seconds), delivered: (slot) => this.law.carDelivered(slot), crashed: (slot, copHurt, seconds) => this.law.arrests.crashed(slot, copHurt, seconds), hunt: (slot, self, cars, dt) => this.pack!.drive(slot, self, cars, dt), yields: (resident) => !this.chases.runsByCar(resident) && this.law.driverYields(resident) }, ports.obstacles, ports.playerBustSeconds, seed);
    this.pack = this.patrol === null || ports.cars === null || ports.hunters === null ? null : new ChasePack(this.patrol, ports.hunters, ports.cars);
    this.chases = new Chases(this.law, this.patrol, this.pack, ports, ports.lineOfSight);
  }

  get stats(): FootLaw["stats"] {
    return this.law.stats;
  }

  /** Whether patrol cars are available (the traffic's cars were given). */
  get patrolling(): boolean {
    return this.patrol !== null;
  }

  /** The law's foot side, for what reads it (the drawn cops' look, rows). */
  get foot(): FootLaw {
    return this.law;
  }

  /**
   * Advances to crowd time `crowdSeconds` on the fixed grid, then writes the cops' poses and the suspects' over `crowdPoses` (the crowd's, just stepped), blended between the last two grid
   * steps; on the host, a car whose path meets a drawn cop runs him down (`cars`, the engine's).
   */
  step(crowdSeconds: number, authority: boolean, crowdPoses: CrowdPoses, cars: readonly DeformableCar[]): void {
    this.authority = authority;
    this.law.authority = authority;
    const target = Math.floor(crowdSeconds * CRIME_HZ + GRID_EPSILON);
    if (target - this.law.steps > MAX_STEPS_PER_CALL) this.law.fastForward(target - MAX_STEPS_PER_CALL);
    while (this.law.steps < target) {
      this.law.advance();
      this.patrol?.step(this.law.seconds, CRIME_STEP_SECONDS);
      if (authority) this.chases.step(this.law.seconds, CRIME_STEP_SECONDS);
    }
    this.applyDueCopDowns(cars);
    this.applyDueSpared();
    this.applyDueFootEvents();
    this.drawShare = Math.min(1, Math.max(0, (crowdSeconds - this.law.seconds) * CRIME_HZ));
    this.law.arrests.swingDoors(this.law.seconds + this.drawShare * CRIME_STEP_SECONDS);
    this.law.getaways.swingDoors(this.law.seconds + this.drawShare * CRIME_STEP_SECONDS);
    this.swingCopDoor(this.law.seconds + this.drawShare * CRIME_STEP_SECONDS);
    if (!this.heardPoses || authority) {
      overlaySuspects(this.law, crowdPoses, this.drawShare, this.stoops);
      fillCopPoses(this.law, this.copPoses, this.drawShare, this.stoops);
      this.copHeard.fill(1);
    }
    if (authority) this.findCopHits(cars, crowdSeconds);
  }

  private carCopGetsOut(caseIndex: number, door: Readonly<DoorSpot>, seconds: number): void {
    this.law.carCopArrived(caseIndex, door.x, door.z);
    this.law.cops.getOut(door.yaw, seconds);
    this.copPoses.farDoor[CAR_COP] = this.patrol!.isByFarDoor ? 1 : 0;
    this.isDoorOpen = true;
  }

  /** The door the car's cop gets out by stands as his clip has it at crowd second `seconds`, and is shut once he is out. */
  private swingCopDoor(seconds: number): void {
    if (!this.isDoorOpen) return;
    const clock = this.law.cops.gettingOutFor(seconds);
    this.patrol?.swingOut(clock < 0 ? 0 : CAR_DOOR.openRad * carDoorOpenness(ACTIVITY.carOut, clock));
    this.isDoorOpen = clock >= 0;
  }

  /** Whether nobody sits at the wheel of police car `carIndex`: its cop is out of it. */
  isLeftByCop(carIndex: number): boolean {
    const mode = this.law.cops.mode[CAR_COP];
    return mode !== COP_MODE.off && mode !== COP_MODE.riding && this.patrol?.isLeftBehind(carIndex) === true;
  }

  /** A guest drew the host's poses over `crowdPoses` and `copPoses` (`heardPoses`): the law's people stand at the height of the stoop under them as on the host. */
  liftHeard(crowdPoses: CrowdPoses): void {
    liftHeard(this.law, crowdPoses, this.copPoses, this.stoops);
  }

  /** A guest wrote the host's pose records into `copPoses` (`OpenWorldShared.poseRows`): each cop it shows has a row that is a place. */
  markHeardCops(): void {
    const { shown } = this.copPoses;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (shown[cop] === 1) this.copHeard[cop] = 1;
  }

  /** The height of foot cop `cop`'s feet where he is drawn, where a throw of him starts: `feetY` is a world height (the stoop's step), the ground's where it is higher, as the bodies read it. */
  private copGround(cop: number): number {
    const poses = this.copPoses;
    return Math.max(activeGround().heightAt(poses.x[cop]!, poses.z[cop]!), poses.feetY[cop]!);
  }

  /** The host's knock of foot cop `cop` at crowd second `seconds`, heard (a client) or its own echoed back: applied once, when this peer's clock reaches it. */
  hearCopDown(cop: number, seconds: number): void {
    if (cop < 0 || cop >= FOOT_COP_COUNT || seconds <= this.copDownAt[cop]!) return;
    this.copDownAt[cop] = seconds;
    this.copDownDue[cop] = seconds;
  }

  /** Whether foot cop `cop` lies knocked down, by this machine's own law. */
  isCopDown(cop: number): boolean {
    return this.law.cops.mode[cop] === COP_MODE.down;
  }

  /** A player's hand to foot cop `cop`, down at (x, z), at crowd second `seconds`. */
  helpCop(cop: number, x: number, z: number, seconds: number): void {
    this.law.cops.helpUp(cop, x, z, seconds);
  }

  /** The host's release of `resident` from the police's hands (the hook took her, or she drove off) at crowd second `seconds`, heard (a client) or its own echoed back: applied once, when this peer's clock reaches it. */
  hearSpared(resident: number, seconds: number): void {
    if (resident < 0 || resident >= this.sparedAt.length || seconds <= this.sparedAt[resident]!) return;
    this.sparedAt[resident] = seconds;
    this.sparedDue[resident] = seconds;
  }

  private applyDueSpared(): void {
    for (let resident = 0; resident < this.sparedDue.length; resident++) {
      const due = this.sparedDue[resident]!;
      if (due < 0 || this.law.seconds < due) continue;
      this.sparedDue[resident] = -1;
      this.law.spare(resident, due);
    }
  }
  /** The host's word that the cops are after player `actor`, cop `cop` first, at crowd second `seconds`, heard by a peer: applied once, when this peer's clock reaches it. */
  hearFootChase(actor: number, cop: number, seconds: number): void {
    if (!this.hearsFoot(actor, seconds, this.footChaseAt)) return;
    this.footChaseDue[actor] = seconds;
    this.footChaseCop[actor] = cop;
  }

  /** The host's word that the chase of player `actor` is on step `step`, and what for, heard by a peer. */
  hearChaseStep(actor: number, step: number, why: number): void {
    if (actor >= 0 && actor < PLAYER_ACTORS) this.law.ladder.hear(RUNG.player + actor, step, why);
  }

  /** The host's word that cop `cop` has player `actor` in custody at crowd second `seconds`, heard by a peer: applied once, when this peer's clock reaches it. */
  hearFootArrest(actor: number, cop: number, seconds: number): void {
    if (!this.hearsFoot(actor, seconds, this.footArrestAt)) return;
    this.footArrestDue[actor] = seconds;
    this.footArrestCop[actor] = cop;
  }

  /** The host's word that cop `cop` has hold of player `actor` at crowd second `seconds`, or that he is loose (-1), heard by a peer: applied once, when this peer's clock reaches it. */
  hearFootGrip(actor: number, cop: number, seconds: number): void {
    if (!this.hearsFoot(actor, seconds, this.footGripAt)) return;
    this.footGripDue[actor] = seconds;
    this.footGripCop[actor] = cop;
  }

  /** Whether a heard event of `actor` at `seconds` is a new one this peer is not too far past: it is noted in `heardAt` when it is. */
  private hearsFoot(actor: number, seconds: number, heardAt: Float64Array): boolean {
    if (actor < 0 || actor >= PLAYER_ACTORS || seconds <= heardAt[actor]! || this.law.seconds - seconds > HEARD_FOOT_LATE_SECONDS) return false;
    heardAt[actor] = seconds;
    return true;
  }

  private applyDueFootEvents(): void {
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const player = this.law.players[actor]!;
      const chaseDue = this.footChaseDue[actor]!;
      if (chaseDue >= 0 && this.law.seconds >= chaseDue) {
        this.footChaseDue[actor] = -1;
        player.hearChase(this.footChaseCop[actor]!, chaseDue);
      }
      // A grip said after the arrest is the blow that ends it: in the order the host said them.
      const isBlow = this.footArrestDue[actor]! >= 0 && this.footGripDue[actor]! >= this.footArrestDue[actor]!;
      if (!isBlow) this.applyDueGrip(actor);
      const arrestDue = this.footArrestDue[actor]!;
      if (arrestDue >= 0 && this.law.seconds >= arrestDue) {
        this.footArrestDue[actor] = -1;
        player.hearArrest(this.footArrestCop[actor]!, arrestDue);
      }
      if (isBlow) this.applyDueGrip(actor);
    }
  }

  private applyDueGrip(actor: number): void {
    const due = this.footGripDue[actor]!;
    if (due < 0 || this.law.seconds < due) return;
    this.footGripDue[actor] = -1;
    this.law.players[actor]!.hearGrip(this.footGripCop[actor]!, due);
  }

  /** The cops run down since the last call (the host's own hits, a client's heard ones): the engine throws them dressed as police. */
  takeCopStrikes(): readonly FigureStrike[] {
    if (this.copStrikes.length === 0) return this.copStrikes;
    const out = this.copStrikes;
    this.copStrikes = [];
    return out;
  }

  /** The host's hit test, the crowd's own (`runDownBy`) on each drawn cop: a car or a loose part of one that hits him throws him and is the host's event. */
  private findCopHits(cars: readonly DeformableCar[], seconds: number): void {
    const poses = this.copPoses;
    for (let carIndex = 0; carIndex < cars.length; carIndex++) {
      const car = cars[carIndex]!;
      const isHarmless = this.patrol?.holds(carIndex) === true && hypot2(car.velocity.x, car.velocity.z) <= ROLLS_UP;
      const flying = noteFlying(car, this.flying);
      for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
        if (poses.shown[cop] === 0) continue;
        const x = poses.x[cop]!;
        const z = poses.z[cop]!;
        const apartX = car.group.position.x - x;
        const apartZ = car.group.position.z - z;
        const partNear = flying > 0 && flyingNear(this.flying, flying, x, z);
        if (!partNear && apartX * apartX + apartZ * apartZ > CAR_REACH_SQUARED) continue;
        const groundY = this.copGround(cop);
        const by = runDownBy(car, x, z, groundY, partNear ? 0 : LOOSE_BODIES);
        if (by === RUN_DOWN.byCar && isHarmless) continue;
        if (by !== RUN_DOWN.no) this.downCop(cop, thrownBy(by, car, carIndex, cop, x, groundY, z, detSin(poses.yaw[cop]!), detCos(poses.yaw[cop]!), blankStrike()), seconds);
      }
    }
  }

  /** Cop `cop` is down at crowd second `seconds`, thrown by `strike`: down in the law, hidden, and the host's event raised. */
  private downCop(cop: number, strike: FigureStrike, seconds: number): void {
    this.copStrikes.push(strike);
    this.copDownAt[cop] = seconds;
    this.law.knockCop(cop, seconds);
    this.copPoses.shown[cop] = 0;
    this.ports.copDown(cop, seconds);
  }

  /** A suspect put foot cop `cop` down with his fists, along (dirX, dirZ): the host's knock of him; a peer hears it. */
  private beatCop(cop: number, dirX: number, dirZ: number): void {
    if (!this.authority) return;
    const { walkers } = this.law;
    const x = walkers.x[cop]!;
    const z = walkers.z[cop]!;
    this.downCop(cop, felled(cop, x, Math.max(activeGround().heightAt(x, z), this.copPoses.feetY[cop]!), z, dirX, dirZ, blankStrike()), this.law.seconds);
  }

  /** Player `actor`'s punch from (x, z), his feet at `feet` m, along (dirX, dirZ): the nearest shown foot cop in reach and arc takes it, the law knows of the fight at once, and his `COP_KO_BLOWS`th blow puts the cop down. False when no cop was hit, or without authority. */
  punchCop(x: number, feet: number, z: number, dirX: number, dirZ: number, seconds: number, actor = this.ports.self(), blow = FIST): boolean {
    if (!this.authority) return false;
    // Whoever has him from behind is hit wherever the blow goes.
    let nearest = this.law.players[actor]?.strikesOut(seconds) ?? -1;
    const poses = this.copPoses;
    let nearestGap = nearest < 0 ? Infinity : 0;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      if (poses.shown[cop] === 0) continue;
      const gap = punchGap(x, z, dirX, dirZ, poses.x[cop]!, poses.z[cop]!, this.copGround(cop) - feet, blow.reach);
      if (gap < 0 || gap >= nearestGap) continue;
      nearestGap = gap;
      nearest = cop;
    }
    if (nearest < 0) return false;
    this.law.players[actor]?.fightKnown(seconds, WHY.cop, nearest);
    this.copBlows[nearest]! += blow.weight;
    if (this.copBlows[nearest]! >= COP_KO_BLOWS) {
      this.copBlows[nearest] = 0;
      this.downCop(nearest, felled(nearest, poses.x[nearest]!, this.copGround(nearest), poses.z[nearest]!, dirX, dirZ, blankStrike()), seconds);
    }
    return true;
  }

  /** The player on foot knocked somebody down at crowd second `seconds`, or did `why`: the law knows at once. */
  playerFought(seconds: number, actor = this.ports.self(), why: number = WHY.downed): void {
    this.law.players[actor]?.fightKnown(seconds, why);
  }

  /** The shown foot cop whose chest the ray passes within `radius` m, nearer than `reach` (`chestMet`). */
  copMet(ray: LookRay, radius: number, reach: number, out: Meeting): Meeting {
    return chestMet(this.copPoses, FOOT_COP_COUNT, null, ray, radius, reach, out);
  }

  /** A bullet takes foot cop `cop`, at `point`: down as a car's knock puts him, along the shot. Authority only. */
  shootCop(cop: number, dirX: number, dirZ: number, seconds: number, point?: StrikePoint): void {
    if (!this.authority || this.copPoses.shown[cop] === 0) return;
    const poses = this.copPoses;
    const strike = felled(cop, poses.x[cop]!, this.copGround(cop), poses.z[cop]!, dirX, dirZ, blankStrike());
    strike.point = point;
    this.downCop(cop, strike, seconds);
  }

  /** The hook takes shown foot cop `cop`, who keeps his feet: whoever is in his hands walks free, and the player has fought the law, as a punch on a cop is. False without authority or when he is not shown. */
  hookCop(cop: number, seconds: number, actor = this.ports.self()): boolean {
    if (!this.authority || this.copPoses.shown[cop] === 0) return false;
    this.tearAway(cop, seconds);
    this.law.players[actor]?.fightKnown(seconds, WHY.cop, cop);
    return true;
  }

  /** Cop `cop` loses whoever is in his hands, and every peer hears it: a resident by her own word (`EVENT_KIND.spared`), a player by the cop's going down there. */
  private tearAway(cop: number, seconds: number): void {
    const freed = this.law.tearAway(cop);
    if (freed === -1) return;
    if (freed >= 0 && freed < this.sparedAt.length) {
      this.ports.spared(freed, seconds);
      return;
    }
    this.copDownAt[cop] = seconds;
    this.ports.copDown(cop, seconds);
  }

  /** Host: where the body of foot cop `cop` is, whom the hook has taken (`FootLaw.keepAt`); one that falls lets go of whoever he holds. */
  keepAt(cop: number, x: number, feet: number, z: number, stands: boolean, roped: boolean): void {
    if (!stands && this.law.cops.lies[cop] === 0) this.tearAway(cop, this.law.seconds);
    this.law.keepAt(cop, x, feet, z, stands, roped);
  }

  /** Host: foot cop `cop` has no body of his own (any more). */
  keepNowhere(cop: number): void {
    this.law.keepNowhere(cop);
  }

  /** A heard knock whose time this peer's clock has reached: the cop goes down, thrown by the car nearest him when it is fresh (as a heard civilian's knock is). */
  private applyDueCopDowns(cars: readonly DeformableCar[]): void {
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      const due = this.copDownDue[cop]!;
      if (due < 0 || this.law.seconds < due) continue;
      this.copDownDue[cop] = -1;
      // One riding off with his suspect by this peer's clock was still on the street by the host's: a cop in a car cannot be hit.
      if (!this.law.cops.onStreet(cop) && this.law.cops.mode[cop] !== COP_MODE.riding) continue;
      this.law.knockCop(cop, due);
      if (this.law.seconds - due <= HEARD_COP_DOWN_LATE_SECONDS) this.throwFromNearest(cop, cars);
    }
  }

  /** A guest's throw of the cop the host's knock named: from where he is drawn (the host's record, lifted by `liftHeard`: the host throws him from there too). With the host's frames heard the host's last record stands in `copPoses` even after a frame without him (it hides him as it raises the knock, before this clock reaches it); a cop no record or fill ever wrote (`copHeard`) is thrown from where the law has him, never from the zeros of an unwritten row. */
  private throwFromNearest(cop: number, cars: readonly DeformableCar[]): void {
    const { walkers } = this.law;
    const drawn = this.copHeard[cop] === 1 && (this.heardPoses || this.copPoses.shown[cop] === 1);
    const x = drawn ? this.copPoses.x[cop]! : walkers.x[cop]!;
    const z = drawn ? this.copPoses.z[cop]! : walkers.z[cop]!;
    let nearest = -1;
    let nearestGap = Infinity;
    for (let carIndex = 0; carIndex < cars.length; carIndex++) {
      const gap = hypot2(cars[carIndex]!.group.position.x - x, cars[carIndex]!.group.position.z - z);
      if (gap >= nearestGap) continue;
      nearestGap = gap;
      nearest = carIndex;
    }
    if (nearest < 0) return;
    this.copStrikes.push(fell(cars[nearest]!, nearest, cop, x, drawn ? this.copGround(cop) : activeGround().heightAt(x, z), z, detSin(walkers.yaw[cop]!), detCos(walkers.yaw[cop]!), blankStrike()));
  }

  /** A car ran a red light at (x, z). A cop who saw it (in range and in sight past the buildings, on foot or in a car) sends a patrol car after it; true when one was sent. */
  reportRedLight(carIndex: number, x: number, z: number): boolean {
    if (this.patrol === null) return false;
    if (this.ports.graced?.(this.ports.driverActor(carIndex)) === true) return false;
    if (!this.law.copSees(x, z, RED_LIGHT_SIGHT) && !this.patrol.sees(x, z, RED_LIGHT_SIGHT, this.ports.lineOfSight)) return false;
    return this.chases.wantDriver(carIndex, x, z, CHASE_STEP.alone, WHY.redLight, this.law.seconds);
  }

  /** Car `carIndex` ran a civilian down at (x, z): the third in a minute sends patrol cars after it, whoever saw it; each one during a chase makes it worse. True when one was sent. The host's call only. */
  noteKnock(carIndex: number, x: number, z: number): boolean {
    if (this.patrol === null || !this.authority || carIndex < 0 || carIndex >= HEAT_CARS) return false;
    const now = this.law.seconds;
    this.chases.noteDeed(carIndex, DEED.hurt, WHY.ranOver);
    if (now - this.heatSince[carIndex]! > HEAT_SECONDS || this.heatKnocks[carIndex] === 0) {
      this.heatSince[carIndex] = now;
      this.heatKnocks[carIndex] = 0;
    }
    this.heatKnocks[carIndex]! += 1;
    if (this.heatKnocks[carIndex]! < HEAT_KNOCKS) return false;
    this.heatKnocks[carIndex] = 0;
    return this.chases.wantDriver(carIndex, x, z, CHASE_STEP.backup, WHY.ranOver, now);
  }

  /** Player `actor` (a car index; default this machine's own player) on foot, from the engine: where he stands, which way he faces, how fast he moves his feet's height (m) and what he does. Only the host judges him; every peer's copy follows the host's events. */
  setFoot(present: boolean, x: number, z: number, dirX: number, dirZ: number, speed: number, actor = this.ports.self(), feet = 0, does: FootDoes = DOES_NOTHING): void {
    this.law.players[actor]?.set(present, x, z, dirX, dirZ, speed, feet, does);
  }

  /** Player `actor` on foot struck a civilian at crowd second `seconds`. */
  playerStruck(seconds: number, actor = this.ports.self()): void {
    this.law.players[actor]?.struck(seconds);
  }

  /** Player `actor` on foot shoved a civilian at crowd second `seconds`. */
  playerShoved(seconds: number, actor = this.ports.self()): void {
    this.law.players[actor]?.shoved(seconds);
  }

  /** The actor on foot nearest (x, z), -1 when none is. */
  footActorNear(x: number, z: number): number {
    return this.law.playerNear(x, z);
  }

  /** The actor this machine's own player is. */
  ownActor(): number {
    return this.ports.self();
  }

  /** The pursuit strip's numbers for player `actor` on foot: see `PlayerLaw.chaseOf`. */
  footChaseOf(out: ChaseReading, actor = this.ports.self()): boolean {
    if (this.law.players[actor]?.chaseOf(out) !== true) return false;
    this.chases.read(RUNG.player + actor, out);
    return true;
  }

  /** The pursuit strip's numbers for car `carIndex`: see `PatrolCars.chaseOf`; with the police looking for it and no car on it yet, none of them. A guest has the step from the host (his own car's only). */
  chaseOf(carIndex: number, out: ChaseReading): boolean {
    const rung = this.authority ? this.chases.rungOf(carIndex) : this.ports.driverActor(carIndex) === this.ports.self() ? RUNG.player + this.ports.self() : -1;
    if (rung < 0 || this.law.ladder.step[rung] === CHASE_STEP.none) return false;
    if (this.patrol === null || !this.patrol.chaseOf(carIndex, out)) {
      out.cops = this.authority ? 0 : COPS_HEARD[this.law.ladder.step[rung]!]!;
      out.hold = 0;
      out.left = this.ports.playerBustSeconds;
    }
    this.chases.read(rung, out);
    return true;
  }

  /** The fighters taken down since the last call: the engine throws them as figures. */
  takeStrikes(): readonly FigureStrike[] {
    return this.law.takeStrikes();
  }

  /** Player `actor` took car `carIndex` from whoever drove it, at crowd second `seconds`: the police are after it once one of them sees it or its owner has told them. */
  carTaken(carIndex: number, seconds: number, actor: number): void {
    if (this.authority) this.chases.noteStolen(carIndex, actor, seconds);
  }

  /** The police have car `carIndex` boxed in, held slow long enough: its driver is out of it, by himself or pulled out, and it goes on as on foot. With no room for the case he is taken at once. */
  private bustDriver(resident: number, carIndex: number, seconds: number): void {
    // Nobody is at the wheel of it any more.
    if (!this.authority || (resident < 0 && this.ports.driverActor(carIndex) < 0)) return;
    const rung = this.chases.rungOf(carIndex);
    const step = rung < 0 ? CHASE_STEP.alone : this.law.ladder.step[rung]!;
    this.chases.caught(carIndex);
    if (!this.ports.driverDoor(carIndex, this.door)) return;
    if (resident >= 0) this.takeResidentOut(resident, carIndex, step, seconds);
    else this.takePlayerOut(carIndex, seconds);
  }

  private takeResidentOut(resident: number, carIndex: number, step: number, seconds: number): void {
    const caseIndex = this.law.takeDriver(resident, this.door.x, this.door.z, step);
    if (caseIndex < 0) {
      // No case is free for her: she is arrested as she comes out. In a car she got away in she would sit on at the wheel.
      this.ports.driverOut(carIndex, true);
      this.ports.bust(resident, seconds);
      return;
    }
    this.patrol?.stepOut(carIndex, caseIndex, seconds);
    const will = this.law.driverWill(caseIndex);
    this.ports.driverOut(carIndex, will === WILL.fights);
    if (will === WILL.runs) this.law.driverRuns(caseIndex);
  }

  private takePlayerOut(carIndex: number, seconds: number): void {
    const player = this.law.players[this.ports.driverActor(carIndex)];
    const caseIndex = player?.pulledOut(this.door.x, this.door.z, seconds) ?? -1;
    if (caseIndex >= 0 && this.patrol?.stepOut(carIndex, caseIndex, seconds)) player!.heldByCarCop(seconds);
    else this.ports.playerBusted(carIndex, seconds);
  }
}
