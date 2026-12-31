import { hypot2 } from "../../kernel/physics-core.js";
import type { FigureStrike } from "../../scenes/figure-strike.ts";
import { wayDown } from "../../world/openworld/openworld-ways-up.ts";
import type { OpenWorldMap, WalkGraph } from "../../world/openworld/walk-graph.ts";
import { tickAt } from "../civilians/civilian-clock.ts";
import { FIGHT_PLAYER, NEVER_TICK, PLAYER_ACTORS, playerSubject } from "../civilians/civilian-constants.ts";
import { PathFinder } from "../civilians/walk-path.ts";
import { blankNerve, CASE_KIND, CASE_PHASE, CaseTable, INDOORS, isHeldMode, isWord, SUBJECT_MODE } from "./case-table.ts";
import { crimeDraw } from "./crime-draw.ts";
import { BREAK, breakOf, WILL } from "./suspect-will.ts";
import { CHASE_STEP, ChaseLadder, DEED, RUNG } from "./chase-ladder.ts";
import { CAR_COP, COP_DOWN_SECONDS, COP_SIGHT, COPS_PER_CASE, CRIME_STEP_SECONDS, CRIME_STREAM, FACE_GAP, FOOT_COP_COUNT, FOOT_COPS_PER_CASE, GRIP_SECONDS, HOLD_HEIGHT, JAYWALK_AGAIN_SECONDS, MAX_SUBJECTS, PATROL_COPS, POLL_EVERY_STEPS, RAN_HEARD_SECONDS, STAND_OFF, STARTLED_SECONDS, SUBJECTS_PER_CASE, TRAIL_SECONDS } from "./crime-constants.ts";
import { Arrests, stationOf, type ArrestCars } from "./arrests.ts";
import { FightRules } from "./fight-rules.ts";
import { CrossingWatch } from "./crossing-watch.ts";
import { PlayerLaw } from "./player-law.ts";
import { PlayerWord } from "./player-word.ts";
import { Flight } from "./flight.ts";
import { CopClimbs } from "./cop-climbs.ts";
import { CopSpacing } from "./cop-spacing.ts";
import { CopTackles } from "./cop-tackle.ts";
import { COP_MODE, FootCops } from "./foot-cops.ts";
import { RoofRoutes } from "./roof-routes.ts";
import type { PatrolCars } from "./patrol-cars.ts";
import { FootWalkers } from "./foot-walkers.ts";
import { Getaways } from "./getaways.ts";
import { Suspects } from "./suspects.ts";
import type { CrossingSignals, FootArrestPorts, FootBody, LawPorts, LawSenses, LineOfSight, OffenceSource, OtherCopsSee, Spot, Walk } from "./offence-source.ts";

/** What the patrol cars need of the cases: to hear of them, to be let go when their case no longer needs them, and the cars themselves (null: the law is on foot) for the arrested to be driven to the station in. */
interface LawHooks {
  /** A case asks for a patrol car to (x, z); false when none can come now. */
  opened(caseIndex: number, x: number, z: number): boolean;
  closed(caseIndex: number): void;
  cars(): PatrolCars | null;
  /** The cars an arrest rides in: the patrol cars, or on a client the host's (`ArrestRides`); null: none. */
  rides(): ArrestCars | null;
  /** The suspect `resident` of case `caseIndex` drove off in car `carIndex` of the engine's list; `alone`: nobody else of the case is left to chase. */
  droveOff(caseIndex: number, resident: number, carIndex: number, alone: boolean): void;
  /** A suspect put foot cop `cop` down in a fight, along (dirX, dirZ). */
  copBeaten(cop: number, dirX: number, dirZ: number): void;
}

/** A cop on the roofs sees somebody on one no more than this (m) higher or lower. */
const ROOF_SIGHT = 4;
/** A cop on the hook has his spot at most this far (m) ahead of his body: enough to pull at the rope, too little to reach anybody it keeps him from. */
const BODY_LEASH = 0.6;
/** His body this far (m) under his roof has come off it: one that lies there has its torso less low. */
const OFF_ROOF = 1.5;
/** What the hook tears a cop out of. */
const LEAVES_OFF: ReadonlySet<number> = new Set([COP_MODE.grip, COP_MODE.tackle, COP_MODE.escort, COP_MODE.gettingOut, COP_MODE.rising]);

/**
 * The law on foot. Cops patrol the sidewalks; when the society holds a crime or a fight against someone (`OffenceSource`) the nearest free cops are called, run to the suspect (radio keeps them on
 * the suspect's trail while somebody has them in sight), and a suspect who sees a cop (a clear sight line, not through a building) does what is in them (`Suspects`): some run for a hiding place; a cop who reaches one lays hands on them and, the cuffs on, takes them to the police station, where the host's bust event is raised. Fighters get a warning
 * first: the ones who fight on are taken down. A free cop who sees a walker cross against the signal stops and takes them off the street. Nobody a car has run down is arrested. It advances on a fixed grid of crowd time, a pure function of (seed, society rows, clock), so peers agree.
 */
export class FootLaw {
  readonly walkers: FootWalkers;
  readonly cops: FootCops;
  readonly table: CaseTable;
  readonly stats = { cases: 0, busts: 0, takedowns: 0, lost: 0, jaywalkers: 0, wrecks: 0, breakouts: 0, getaways: 0 };
  seconds = 0;
  /** Whether this peer raises the host's events. */
  authority = false;
  private stepIndex = 0;
  readonly source: OffenceSource;
  private readonly ports: LawPorts;
  private readonly hooks: LawHooks;
  private readonly suspects: Suspects;
  /** The runners who go for a car. */
  readonly getaways: Getaways;
  readonly tackles: CopTackles;
  /** The cops who go up after somebody on a roof. */
  readonly climbs: CopClimbs;
  /** Where the cops stand round whoever they deal with. */
  readonly spacing: CopSpacing;
  private readonly map: OpenWorldMap;
  private readonly graph: WalkGraph;
  private readonly lineOfSight: LineOfSight | null;
  private readonly signals: CrossingSignals | null;
  private readonly crossings: CrossingWatch;
  private readonly otherCopsSee: OtherCopsSee | null;
  /** How far the police go after each one they chase, on foot or in a car. */
  readonly ladder = new ChaseLadder();
  /** The players on foot under the law, one per actor (car index). */
  readonly players: PlayerLaw[];
  /** A cop's word with each of them over what people say. */
  readonly words: PlayerWord[];
  /** The cuffed's walk to a patrol car and the station: the player's custody (`PlayerLaw`) takes it too. */
  readonly arrests: Arrests;
  private readonly fights: FightRules;
  private readonly walk: Walk = { x: 0, z: 0, dirX: 0, dirZ: 1 };
  private readonly spot: Spot = { x: 0, z: 0 };
  private readonly partnerSpot: Spot = { x: 0, z: 0 };
  private readonly nerve = blankNerve();
  private readonly seed: number;

  constructor(map: OpenWorldMap, source: OffenceSource, ports: LawPorts, hooks: LawHooks, seed: number, senses: LawSenses, playerBustSeconds: number) {
    const finder = new PathFinder(map.graph);
    this.walkers = new FootWalkers(map.graph, FOOT_COP_COUNT + MAX_SUBJECTS, senses.lineOfSight);
    this.cops = new FootCops(this.walkers, map.graph, finder, seed);
    this.table = new CaseTable(source.residentCount);
    this.map = map;
    this.graph = map.graph;
    this.source = source;
    this.seed = seed;
    this.ports = ports;
    this.hooks = hooks;
    this.lineOfSight = senses.lineOfSight;
    this.signals = senses.signals;
    this.crossings = new CrossingWatch(map.graph);
    this.otherCopsSee = senses.otherCopsSee;
    this.players = Array.from({ length: PLAYER_ACTORS }, (_, actor) => new PlayerLaw(this, playerBustSeconds, actor));
    this.words = this.players.map((player, actor) => new PlayerWord(this, player, actor));
    this.arrests = new Arrests(this.walkers, this.cops, this.table, map.graph, stationOf(map), {
      raise: (caseIndex, slot) => this.raiseArrest(caseIndex, slot),
      cars: () => hooks.rides(),
      carComes: (slot, carIndex) => {
        if (this.authority) this.ports.carComes(this.subjectOf(slot), carIndex, this.seconds);
      },
      rode: (slot, carIndex) => {
        if (this.authority) this.ports.rode(this.subjectOf(slot), carIndex, this.seconds);
      },
      alighted: (slot, carIndex) => {
        if (this.authority) this.ports.alighted(this.subjectOf(slot), carIndex, this.seconds);
      },
      wrecked: (slot, carIndex) => {
        this.stats.wrecks++;
        if (this.authority) this.ports.wrecked(this.subjectOf(slot), carIndex, this.seconds);
      },
      breakOf: (slot, copHurt) => this.breakOf(slot, copHurt),
      brokeOut: (slot) => this.brokeOut(slot),
      cannotFinish: (slot) => this.table.isPlayerSlot(slot) && this.players[this.table.actorOfSlot(slot)]!.knockOut(this.seconds),
      isOut: (slot) => this.table.isPlayerSlot(slot) && this.players[this.table.actorOfSlot(slot)]!.isOut,
    });
    const routes = new RoofRoutes(map);
    this.walkers.roofs = routes;
    this.climbs = new CopClimbs(this.cops, this.walkers, routes, this.players, (cop, body) => {
      if (this.authority) hooks.copBeaten(cop, body.dirX, body.dirZ);
    });
    this.tackles = new CopTackles(this.cops, this.walkers);
    this.spacing = new CopSpacing(this.table, this.cops, this.walkers, this.players);
    this.fights = new FightRules(this.table, this.cops, this.walkers, source, this.stats);
    const flight = new Flight(map, this.walkers, finder, this.table, source, this.cops);
    this.getaways = new Getaways({ table: this.table, walkers: this.walkers, finder, source, flight }, ports.getaway, { stepIndex: () => this.stepIndex, droveOff: (caseIndex, slot, car) => this.droveOff(caseIndex, slot, car) }, map.graph.nodeX.length, seed);
    this.suspects = new Suspects(
      { table: this.table, walkers: this.walkers, cops: this.cops, graph: map.graph, source, flight, fights: this.fights, arrests: this.arrests, getaways: this.getaways },
      {
        seconds: () => this.seconds,
        stepIndex: () => this.stepIndex,
        seen: (caseIndex, x, z) => this.caseCopSees(caseIndex, x, z) || (this.otherCopsSee?.(x, z, COP_SIGHT) ?? false),
        ran: (resident) => {
          if (this.authority) this.ports.ran(resident, this.seconds);
        },
        gotAway: (resident) => this.gotAway(resident),
        resisted: (resident) => {
          if (this.authority) this.ports.resisted(resident, this.seconds);
        },
        chased: (caseIndex, seen) => this.ladder.tick(RUNG.foot + caseIndex, seen, CRIME_STEP_SECONDS),
        copBeaten: (cop, dirX, dirZ) => {
          this.ladder.add(RUNG.foot + this.cops.caseOf[cop]!, DEED.copDown);
          hooks.copBeaten(cop, dirX, dirZ);
        },
        stopped: (slot) => this.stopped(slot),
        letGo: (slot) => this.letGo(slot),
        lose: (slot) => this.lose(slot),
      },
      seed,
    );
  }

  /** The police have lost `resident`, on foot or in a car: what they were after her for is done with. */
  gotAway(resident: number): void {
    this.table.handledSpell[resident] = this.source.spellOf(resident);
    if (this.authority) this.ports.gotAway(resident, this.seconds);
  }

  /** The suspect of subject slot `slot` drove off in car `carIndex`: she is no case of the foot law's any more. */
  private droveOff(caseIndex: number, slot: number, carIndex: number): void {
    const { table } = this;
    const resident = table.resident[slot]!;
    this.stats.getaways++;
    if (this.authority) this.ports.droveOff(resident, carIndex, this.seconds);
    table.free(slot);
    this.hooks.droveOff(caseIndex, resident, carIndex, !table.active(table.slotOf(caseIndex, 0)) && !table.active(table.slotOf(caseIndex, 1)));
  }

  /** The foot walker of subject slot `slot`. */
  walkerOf(slot: number): number {
    return FOOT_COP_COUNT + slot;
  }

  /** Where somebody over (x, z) has to come down to the street, into `out`; false with no way down in the city. */
  wayDownFrom(x: number, z: number, out: Spot): boolean {
    return wayDown(this.map, x, z, out);
  }

  /** Whether a foot cop out on the street within `range` m of (x, z) sees it. */
  copSees(x: number, z: number, range: number): boolean {
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      if (this.cops.onStreet(cop) && this.cops.gapTo(cop, x, z) <= range && this.sees(cop, x, z)) return true;
    }
    return false;
  }

  /** Whether any cop, on foot or in a patrol car, within `COP_SIGHT` m of (x, z) sees it. */
  copSeesSpot(x: number, z: number): boolean {
    return this.copSees(x, z, COP_SIGHT) || (this.otherCopsSee?.(x, z, COP_SIGHT) ?? false);
  }

  /** Whether any cop sees the player of `body`: up on a roof only one on the roofs with him, or one in the street who has him over the parapet. */
  copSeesPlayer(body: FootBody): boolean {
    const roof = body.feet > HOLD_HEIGHT ? this.climbs.routes.roofOf(body.x, body.feet, body.z) : -1;
    if (roof < 0) return this.copSeesSpot(body.x, body.z);
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      const gap = this.cops.gapTo(cop, body.x, body.z);
      if (!this.cops.onStreet(cop) || gap > COP_SIGHT) continue;
      if (this.walkers.y[cop]! > HOLD_HEIGHT && Math.abs(this.walkers.y[cop]! - body.feet) < ROOF_SIGHT) return true;
      if (this.walkers.y[cop] === 0 && this.climbs.routes.overEdge(roof, body.x, body.z, this.walkers.x[cop]!, this.walkers.z[cop]!, this.spot) && this.sees(cop, this.spot.x, this.spot.z)) return true;
    }
    return false;
  }

  /** The tick a witness's call about what happened at (x, z) at tick `since` ends, `NEVER_TICK` while nobody is on the phone. */
  callDoneTick(x: number, z: number, since: number): number {
    return this.source.callDoneTick(x, z, since);
  }

  /** The engine's calls for player `actor`'s arrest when he is this machine's own player; null for any other. */
  engineOf(actor: number): FootArrestPorts | null {
    return actor === this.ports.self() ? this.ports.footArrest : null;
  }

  /** The host sets player `actor`'s car on the road near where the law set him down, when he is not this machine's own (whose engine places its own car); nothing on a peer. */
  placeCarOf(actor: number, x: number, z: number, yaw: number): void {
    if (this.authority && actor !== this.ports.self()) this.ports.placeCarNear(actor, x, z, yaw);
  }

  /** Where player `actor` comes out of the car he drives, into `out`; false when he drives none. */
  driverSpot(actor: number, out: Spot): boolean {
    const car = this.ports.carOfActor(actor);
    return car >= 0 && this.ports.driverDoor(car, out);
  }

  /** The host's event that the cops were sent after player `actor`, foot cop `cop` first. */
  raiseFootChased(actor: number, cop: number, seconds: number): void {
    if (this.authority) this.ports.footChased(actor, cop, seconds);
  }

  /** The host's event that cop `cop` has a word with player `actor`. */
  raisePlayerAsked(actor: number, cop: number, seconds: number): void {
    if (this.authority) this.ports.playerAsked(actor, cop, seconds);
  }

  /** Player `actor` is brought down by a cop's dive: his body leaves at (vx, vy, vz) m/s. */
  fell(actor: number, vx: number, vy: number, vz: number): void {
    this.ports.footFelled(actor, vx, vy, vz);
  }

  /** The host's event that foot cop `cop` has hold of player `actor`, or that nobody has (-1). */
  raiseGrip(actor: number, cop: number, seconds: number): void {
    if (this.authority) this.ports.footGripped(actor, cop, seconds);
  }

  /** The host's event that foot cop `cop` has player `actor` in custody. */
  raiseFootArrested(actor: number, cop: number, seconds: number): void {
    if (this.authority) this.ports.footArrested(actor, cop, seconds);
  }

  /** The actor on foot nearest (x, z), -1 when none is. */
  playerNear(x: number, z: number): number {
    let best = -1;
    let bestGap = Infinity;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      const { body } = this.players[actor]!;
      const gap = hypot2(body.x - x, body.z - z);
      if (!body.present || gap >= bestGap) continue;
      bestGap = gap;
      best = actor;
    }
    return best;
  }

  /** A fight a civilian turned on a player for is reported: the police come for the player on foot nearest it as for her, if he has struck. */
  private fightKnownNear(x: number, z: number): void {
    const actor = this.playerNear(x, z);
    if (actor >= 0) this.players[actor]!.attackKnown(this.seconds);
  }

  /** Patrol car `carSlot`'s place in the engine's list of cars, -1 when the law has no cars. */
  carIndexOf(carSlot: number): number {
    return (this.hooks.cars() ?? this.hooks.rides())?.carIndexOf(carSlot) ?? -1;
  }

  /** Whether nothing solid stands between cop `cop`'s eyes and a person at (x, z). */
  private sees(cop: number, x: number, z: number): boolean {
    return this.lineOfSight === null || this.lineOfSight(this.walkers.x[cop]!, this.walkers.z[cop]!, x, z);
  }

  /** Whether a cop of case `caseIndex` within `COP_SIGHT` m of (x, z) sees it. */
  private caseCopSees(caseIndex: number, x: number, z: number): boolean {
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = this.table.copAt(caseIndex, index);
      if (cop < 0 || !this.cops.onStreet(cop)) continue;
      if (this.cops.gapTo(cop, x, z) <= COP_SIGHT && this.sees(cop, x, z)) return true;
    }
    return false;
  }

  /** The takedowns thrown since the last call, oldest first: the engine throws them as figures. */
  takeStrikes(): readonly FigureStrike[] {
    return this.fights.takeStrikes();
  }

  /** Grid steps taken so far. */
  get steps(): number {
    return this.stepIndex;
  }

  /** Skips to grid step `stepIndex` without simulating the steps between (a client whose clock jumped). */
  fastForward(stepIndex: number): void {
    this.stepIndex = stepIndex;
    this.seconds = stepIndex * CRIME_STEP_SECONDS;
  }

  /** One grid step. */
  advance(): void {
    this.walkers.snapshot();
    this.walkers.flyOn(CRIME_STEP_SECONDS);
    this.stepIndex++;
    this.seconds = this.stepIndex * CRIME_STEP_SECONDS;
    if (this.stepIndex % POLL_EVERY_STEPS === 0) this.poll();
    for (let caseIndex = 0; caseIndex < this.table.phase.length; caseIndex++) {
      if (this.table.phase[caseIndex] !== CASE_PHASE.free) this.stepCase(caseIndex);
    }
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      this.cops.step(cop, this.stepIndex);
      this.climbs.step(cop, this.seconds);
    }
    this.spacing.keepApart();
    this.arrests.step(this.seconds);
    this.releaseHeld();
  }

  /** A car ran cop `cop` down at crowd second `seconds`: he is off the street for `COP_DOWN_SECONDS`, out of his case, and a suspect in his hands walks free. */
  knockCop(cop: number, seconds: number): void {
    const { table } = this;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      if (table.holder[slot] === cop && isHeldMode(mode)) this.letGo(slot);
    }
    this.leaveCase(cop);
    this.cops.knockDown(cop, seconds + COP_DOWN_SECONDS);
  }

  /** Cop `cop` is on no case any more: his place on it is free for another. */
  private leaveCase(cop: number): void {
    const { table } = this;
    for (let caseIndex = 0; caseIndex < table.phase.length; caseIndex++) {
      for (let index = 0; index < COPS_PER_CASE; index++) if (table.copAt(caseIndex, index) === cop) table.setCop(caseIndex, index, -1);
    }
  }

  /** Cop `cop` leaves whatever case he is on and has place `index` of case `caseIndex`; whoever had it goes back to his beat. */
  sendTo(cop: number, caseIndex: number, index: number): void {
    const before = this.table.copAt(caseIndex, index);
    if (before >= 0) this.cops.release(before);
    this.leaveCase(cop);
    this.cops.assign(cop, caseIndex);
    this.table.setCop(caseIndex, index, cop);
  }

  /** Cop `cop` loses whoever is in his hands, who walks free, and is on his feet for his case again, or on his beat. The subject he led or cuffed (`CaseTable.resident`), -1 for none. */
  tearAway(cop: number): number {
    const { table, cops } = this;
    let freed = -1;
    for (let slot = 0; slot < table.mode.length; slot++) {
      if (table.holder[slot] !== cop || !isHeldMode(table.mode[slot]!)) continue;
      freed = table.resident[slot]!;
      this.letGo(slot);
    }
    if (LEAVES_OFF.has(cops.mode[cop]!)) cops.backOnStreet(cop);
    return freed;
  }

  /** Host: cop `cop` has a body of his own, for the hook has taken him: it is at (x, z), its feet at `feet` m, on them (`stands`) or not, on a cable (`roped`) or loose. He is where it is: his spot goes at most `BODY_LEASH` ahead of it. */
  keepAt(cop: number, x: number, feet: number, z: number, stands: boolean, roped: boolean): void {
    const { walkers, cops } = this;
    cops.lies[cop] = stands ? 0 : 1;
    cops.roped[cop] = roped ? 1 : 0;
    if (!cops.onStreet(cop)) return;
    if (cops.mode[cop] === COP_MODE.climb || feet < walkers.y[cop]! - OFF_ROOF) this.climbs.comeOff(cop, x, z);
    walkers.leash(cop, x, z, stands ? BODY_LEASH : 0);
  }

  /** Cop `cop` has no body of his own any more. */
  keepNowhere(cop: number): void {
    this.cops.lies[cop] = this.cops.roped[cop] = 0;
  }

  /** Whether the patrol car's cop can get out for case `caseIndex`: he sits in his car, and none of his kind is on it. */
  wantsCarCop(caseIndex: number): boolean {
    return this.cops.isCarCopFree && this.table.phase[caseIndex] !== CASE_PHASE.free && this.table.copAt(caseIndex, COPS_PER_CASE - 1) < 0;
  }

  /** The cop slot of case `caseIndex` the patrol car's cop fills, once the car has come and he stands at its door at (x, z). */
  carCopArrived(caseIndex: number, x: number, z: number): void {
    if (this.table.phase[caseIndex] === CASE_PHASE.free) return;
    this.cops.emerge(x, z, caseIndex);
    this.table.setCop(caseIndex, COPS_PER_CASE - 1, CAR_COP);
    this.table.carHere[caseIndex] = 1;
    this.table.carX[caseIndex] = x;
    this.table.carZ[caseIndex] = z;
  }

  private poll(): void {
    const tick = tickAt(this.seconds);
    const { source, table } = this;
    for (let resident = 0; resident < source.residentCount; resident++) {
      if (table.subjectOf[resident] !== -1 || !source.wanted(resident, tick) || this.ports.getaway?.isAtWheel(resident) === true) continue;
      const spell = source.spellOf(resident);
      // Arrested, with the society yet to hear of it: a fight with the cop has made her wanted for longer by then.
      if (spell === table.handledSpell[resident] || table.isHeld(resident) || !this.witnessed(resident, spell, tick)) continue;
      const brawling = source.fightTick(resident) !== NEVER_TICK && source.fightPartner(resident) >= 0;
      if (brawling ? this.openFight(resident, spell) : this.openCrime(resident, spell)) table.handledSpell[resident] = spell;
    }
    if (this.signals !== null) this.watchCrossings(this.signals);
    this.watchTalkedOf();
    this.keepHomeCars();
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      this.words[actor]!.poll(this.seconds);
      this.players[actor]!.hearCall(this.seconds);
    }
    for (let caseIndex = 0; caseIndex < table.phase.length; caseIndex++) {
      if (table.phase[caseIndex] !== CASE_PHASE.free) this.callCops(caseIndex);
    }
  }

  /** Each patrolling cop has his own patrol car, parked at the kerb nearest his beat's start (leased as the pool allows). */
  private keepHomeCars(): void {
    const cars = this.hooks.cars();
    if (cars === null) return;
    const { nodeX, nodeZ } = this.graph;
    for (let cop = 0; cop < PATROL_COPS; cop++) {
      const node = this.cops.homeNode(cop);
      cars.keepHome(cop, nodeX[node]!, nodeZ[node]!, this.seconds);
    }
  }

  /** Whether a cop saw the offence of wanted `resident` (who stands in sight of one now) or a witness's call about it has ended: the police do not come for what nobody has seen or told them of. */
  private witnessed(resident: number, spell: number, tick: number): boolean {
    const { source, table } = this;
    if (table.reportSpell[resident] !== spell) {
      const done = source.reportDoneTick(resident);
      if (done !== NEVER_TICK) {
        table.reportSpell[resident] = spell;
        table.reportDue[resident] = done;
      }
    }
    if (table.reportSpell[resident] === spell && tick >= table.reportDue[resident]!) return true;
    return source.standing(resident, this.seconds, this.spot) && this.copSeesSpot(this.spot.x, this.spot.z);
  }

  /** False when there is no room for the case yet (the poll tries again); true when it was taken up or can never be. */
  private openCrime(resident: number, spell: number): boolean {
    const caseIndex = this.table.freeCase();
    if (caseIndex < 0) return false;
    if (!this.source.standing(resident, this.seconds, this.spot)) return true;
    this.startCase(caseIndex, CASE_KIND.crime, spell);
    this.takeSubject(this.table.slotOf(caseIndex, 0), resident, this.spot);
    if (this.authority && this.source.fightPartner(resident) === FIGHT_PLAYER) this.fightKnownNear(this.spot.x, this.spot.z);
    return true;
  }

  /**
   * The police have the car resident `resident` drives boxed in, she about to come out at (x, z): she ran from them, and the chase of her on step `step` goes on as a foot case. Its index, -1 with no room.
   * What she does is her own will, as for anyone they come up to (`driverWill`).
   */
  takeDriver(resident: number, x: number, z: number, step: number): number {
    const { table } = this;
    const caseIndex = table.subjectOf[resident] === -1 ? this.beginCase(CASE_KIND.crime, tickAt(this.seconds)) : -1;
    if (caseIndex < 0) return -1;
    this.spot.x = x;
    this.spot.z = z;
    this.takeSubject(table.slotOf(caseIndex, 0), resident, this.spot);
    table.ranAt[caseIndex] = this.seconds;
    table.carCalled[caseIndex] = 1;
    this.ladder.open(RUNG.foot + caseIndex, step);
    if (this.authority) this.ports.ran(resident, this.seconds);
    return caseIndex;
  }

  /** `resident`, chased at the wheel on step `step`, got out of her car by herself or was thrown from it: she runs on foot, a case of its own. Its index, -1 when she is not on her feet or there is no room. */
  runsFromCar(resident: number, step: number): number {
    if (this.source.knocked(resident) || !this.source.onStreet(resident, this.walk)) return -1;
    const caseIndex = this.takeDriver(resident, this.walk.x, this.walk.z, step);
    if (caseIndex < 0) return -1;
    // She runs whatever her answer is, but it is with it that her nerve is read, which her pace goes by.
    this.driverWill(caseIndex);
    this.driverRuns(caseIndex);
    return caseIndex;
  }

  /** Whether resident `resident` pulls over for the police car behind her: one who would run from a cop on foot drives on, until she is boxed in. */
  driverYields(resident: number): boolean {
    this.source.nerveOf(resident, this.seconds, this.nerve);
    return this.source.willOf(resident, CASE_KIND.crime, this.nerve, 1, crimeDraw(this.seed, CRIME_STREAM.will, resident, tickAt(this.seconds))) !== WILL.runs;
  }

  /** What the driver of case `caseIndex` (`takeDriver`) does with the police at her door. */
  driverWill(caseIndex: number): number {
    return this.suspects.willOf(caseIndex, this.table.slotOf(caseIndex, 0));
  }

  /** She is out of the car and runs. */
  driverRuns(caseIndex: number): void {
    this.suspects.startFlee(caseIndex, this.table.slotOf(caseIndex, 0));
  }

  /** As `openCrime`, for a fight: both fighters are taken up in one case. */
  private openFight(resident: number, spell: number): boolean {
    const partner = this.source.fightPartner(resident);
    const { table } = this;
    const caseIndex = table.freeCase();
    if (caseIndex < 0 || table.subjectOf[partner] !== -1) return false;
    table.handledSpell[partner] = this.source.spellOf(partner);
    if (!this.source.standing(resident, this.seconds, this.spot) || !this.source.standing(partner, this.seconds, this.partnerSpot)) return true;
    this.startCase(caseIndex, CASE_KIND.fight, spell);
    this.takeSubject(table.slotOf(caseIndex, 0), resident, this.spot);
    this.takeSubject(table.slotOf(caseIndex, 1), partner, this.partnerSpot);
    return true;
  }

  /** A free case of `kind` for the wanted spell `spell`, opened with no suspect or cop: its index, -1 with no room. */
  beginCase(kind: number, spell: number): number {
    const caseIndex = this.table.freeCase(kind === CASE_KIND.player);
    if (caseIndex >= 0) this.startCase(caseIndex, kind, spell);
    return caseIndex;
  }

  private startCase(caseIndex: number, kind: number, spell: number): void {
    const { table } = this;
    table.phase[caseIndex] = CASE_PHASE.open;
    table.kind[caseIndex] = kind;
    table.offenceTick[caseIndex] = spell;
    table.searched[caseIndex] = 0;
    table.ranAt[caseIndex] = -Infinity;
    table.carHere[caseIndex] = 0;
    table.carCalled[caseIndex] = 0;
    for (let index = 0; index < COPS_PER_CASE; index++) table.setCop(caseIndex, index, -1);
    // One cop deals with somebody who crossed on red; a crime or a fight has two and a car on the way from the start. A player's chase is his own (`PlayerLaw`).
    if (kind !== CASE_KIND.player) this.ladder.open(RUNG.foot + caseIndex, isWord(kind) ? CHASE_STEP.alone : CHASE_STEP.backup);
    this.stats.cases++;
  }

  /** The step the chase of case `caseIndex` is on. */
  private stepOf(caseIndex: number): number {
    const actor = this.table.actorOfCase(caseIndex);
    return this.ladder.step[actor >= 0 ? RUNG.player + actor : RUNG.foot + caseIndex]!;
  }

  /** Takes up `resident` last seen at `spot`. */
  private takeSubject(slot: number, resident: number, spot: Spot): void {
    this.table.take(slot, resident, this.seconds, spot.x, spot.z);
  }

  /** The case's first subject's spot is where its foot cops are called to. */
  /** Every grown-up out on a crossing against the signal whom a free cop sees: a jaywalk case with that cop, one in `JAYWALK_AGAIN_SECONDS`. */
  private watchCrossings(signals: CrossingSignals): void {
    const { source, table, walk, crossings } = this;
    for (let resident = 0; resident < source.residentCount; resident++) {
      if (table.subjectOf[resident] !== -1 || source.knocked(resident) || !source.onStreet(resident, walk) || !source.mayBeStopped(resident)) continue;
      const crossing = crossings.crossingOf(walk);
      if (crossing < 0 || !signals.againstSignal(walk.x, walk.z, crossings.dirX[crossing]!, crossings.dirZ[crossing]!, this.seconds)) continue;
      if (this.seconds - table.jaywalkAt[resident]! < JAYWALK_AGAIN_SECONDS) continue;
      this.stopForAWord(resident, CASE_KIND.jaywalk, walk);
    }
  }

  /** Whoever the police were told of over a rumor and a free cop sees in the street: he stops her and asks, as he would a jaywalker. */
  private watchTalkedOf(): void {
    const { source, table, walk } = this;
    for (let at = 0; at < source.askedOfCount; at++) {
      const resident = source.askedOf(at);
      if (resident < 0 || table.subjectOf[resident] !== -1 || this.seconds - table.jaywalkAt[resident]! < JAYWALK_AGAIN_SECONDS || source.knocked(resident) || !source.onStreet(resident, walk) || !source.mayBeStopped(resident)) continue;
      this.stopForAWord(resident, CASE_KIND.asked, walk);
    }
  }

  /** The free cop who sees `resident` at `spot`, if one does, goes to stop her: a `kind` case of his. */
  private stopForAWord(resident: number, kind: number, spot: Spot): void {
    const { table } = this;
    const cop = this.copWhoSees(spot.x, spot.z);
    const caseIndex = table.freeCase();
    if (cop < 0 || caseIndex < 0) return;
    table.jaywalkAt[resident] = this.seconds;
    this.startCase(caseIndex, kind, tickAt(this.seconds));
    this.takeSubject(table.slotOf(caseIndex, 0), resident, spot);
    this.cops.assign(cop, caseIndex);
    table.setCop(caseIndex, 0, cop);
  }

  /** The patrolling cop nearest (x, z) within `COP_SIGHT` m who sees it, the lower number on a tie; -1 with none. */
  copWhoSees(x: number, z: number): number {
    let best = -1;
    let bestGap = COP_SIGHT;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      if (this.cops.mode[cop] !== COP_MODE.patrol || this.cops.caseOf[cop] !== -1) continue;
      const gap = this.cops.gapTo(cop, x, z);
      if (gap > bestGap || (gap === bestGap && best >= 0) || !this.sees(cop, x, z)) continue;
      bestGap = gap;
      best = cop;
    }
    return best;
  }

  /** A jaywalk case keeps the one cop who saw it, and a case with every suspect caught calls no more; the others call the nearest free ones. */
  private callCops(caseIndex: number): void {
    if (isWord(this.table.kind[caseIndex]!) || this.table.allCaught(caseIndex)) return;
    const focus = this.table.slotOf(caseIndex, 0);
    const backup = this.stepOf(caseIndex) >= CHASE_STEP.backup;
    // With every car out on something else it is asked for again until one comes.
    if (backup && this.table.carCalled[caseIndex] === 0 && this.hooks.opened(caseIndex, this.table.spotX[focus]!, this.table.spotZ[focus]!)) this.table.carCalled[caseIndex] = 1;
    for (let index = 0; index < (backup ? FOOT_COPS_PER_CASE : 1); index++) {
      if (this.table.copAt(caseIndex, index) >= 0) continue;
      const cop = this.cops.nearestFree(this.table.spotX[focus]!, this.table.spotZ[focus]!);
      if (cop < 0) return;
      this.cops.assign(cop, caseIndex);
      this.table.setCop(caseIndex, index, cop);
    }
  }

  private stepCase(caseIndex: number): void {
    const { table } = this;
    if (table.kind[caseIndex] === CASE_KIND.player) {
      this.players[table.actorOfCase(caseIndex)]!.step(caseIndex, this.seconds);
      return;
    }
    if (table.kind[caseIndex] === CASE_KIND.playerWord) {
      for (let actor = 0; actor < PLAYER_ACTORS; actor++) if (this.words[actor]!.step(caseIndex, this.seconds)) return;
      return;
    }
    this.spareKnocked(caseIndex);
    if (!table.arresting(caseIndex) && this.offenceCleared(caseIndex)) {
      this.closeCase(caseIndex);
      return;
    }
    this.refreshSpots(caseIndex);
    this.aimCops(caseIndex);
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) this.stepSubject(caseIndex, table.slotOf(caseIndex, index));
    if (table.phase[caseIndex] === CASE_PHASE.free) return;
    if (table.kind[caseIndex] === CASE_KIND.fight) this.fights.step(caseIndex, this.seconds, this.suspects);
    if (!table.active(table.slotOf(caseIndex, 0)) && !table.active(table.slotOf(caseIndex, 1))) this.closeCase(caseIndex);
  }

  /** The society holds nothing against any suspect of the case any more (the host's bust was heard, or the spell passed). A fight that ends before the law is done with it goes on as a pursuit of the fighters still wanted. */
  private offenceCleared(caseIndex: number): boolean {
    const { table, source } = this;
    if (isWord(table.kind[caseIndex]!)) return !table.active(table.slotOf(caseIndex, 0));
    const tick = tickAt(this.seconds);
    let brawling = false;
    let wanted = false;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const resident = table.resident[table.slotOf(caseIndex, index)]!;
      if (resident < 0) continue;
      brawling = brawling || source.fightTick(resident) !== NEVER_TICK;
      wanted = wanted || source.wanted(resident, tick);
    }
    if (table.kind[caseIndex] === CASE_KIND.fight && !brawling && wanted) table.kind[caseIndex] = CASE_KIND.crime;
    return !wanted && !brawling && this.seconds - table.ranAt[caseIndex]! > RAN_HEARD_SECONDS;
  }

  /** A suspect a car ran down is in hospital: they are let go (the society has them), never arrested for it. */
  private spareKnocked(caseIndex: number): void {
    const { table } = this;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const slot = table.slotOf(caseIndex, index);
      if (table.active(slot) && this.source.knocked(table.resident[slot]!)) this.letGo(slot);
    }
  }

  /** `resident` is let out of the law's hands: a suspect of the law's is let go at once. The crowd ran her down just now (the law would draw her in her cop's hands again and the car would run her down every step), or the hook took her at crowd second `due`: a release older than the case she is in now (a guest hearing the whole log, her since arrested again) frees nobody. */
  spare(resident: number, due = Infinity): void {
    const slot = this.table.subjectOf[resident] ?? -1;
    if (slot >= 0 && this.table.active(slot) && this.table.openedAt[slot]! <= due) this.letGo(slot);
  }

  private refreshSpots(caseIndex: number): void {
    const { table } = this;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const slot = table.slotOf(caseIndex, index);
      const mode = table.mode[slot]!;
      if (mode !== SUBJECT_MODE.atLarge && mode !== SUBJECT_MODE.seizing) continue;
      if (!this.source.standing(table.resident[slot]!, this.seconds, this.spot)) continue;
      table.spotX[slot] = this.spot.x;
      table.spotZ[slot] = this.spot.z;
    }
  }

  /** Each cop of the case is aimed at a suspect still to deal with, the cops sharing them out by their place. */
  private aimCops(caseIndex: number): void {
    const { table, cops, walkers } = this;
    const { nodeX, nodeZ } = this.graph;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop < 0 || cops.mode[cop] === COP_MODE.grip || cops.mode[cop] === COP_MODE.escort) continue;
      for (let offset = 0; offset < SUBJECTS_PER_CASE; offset++) {
        const slot = table.slotOf(caseIndex, (index + offset) % SUBJECTS_PER_CASE);
        if (!table.active(slot)) continue;
        const mode = table.mode[slot]!;
        const hide = table.hideNode[slot]!;
        if (mode === SUBJECT_MODE.fleeing && this.seconds - table.since[slot]! < STARTLED_SECONDS) {
          cops.aimX[cop] = walkers.x[cop]!;
          cops.aimZ[cop] = walkers.z[cop]!;
          break;
        }
        const inSight = mode === SUBJECT_MODE.fleeing && this.seconds - table.seenAt[slot]! <= TRAIL_SECONDS;
        if (inSight || mode === SUBJECT_MODE.gripped || mode === SUBJECT_MODE.surrendered || mode === SUBJECT_MODE.arguing || mode === SUBJECT_MODE.fighting) {
          const off = inSight ? 0 : mode === SUBJECT_MODE.arguing || mode === SUBJECT_MODE.fighting ? FACE_GAP : STAND_OFF;
          this.spacing.aimRound(caseIndex, index, cop, walkers.x[this.walkerOf(slot)]!, walkers.z[this.walkerOf(slot)]!, off);
        } else if (mode === SUBJECT_MODE.hidden && hide >= 0 && table.indoors[slot] === INDOORS.no) {
          cops.aimX[cop] = nodeX[hide]!;
          cops.aimZ[cop] = nodeZ[hide]!;
        } else this.spacing.aimRound(caseIndex, index, cop, table.spotX[slot]!, table.spotZ[slot]!, STAND_OFF);
        break;
      }
    }
  }

  private stepSubject(caseIndex: number, slot: number): void {
    if (this.table.mode[slot] !== SUBJECT_MODE.gripped) this.suspects.step(caseIndex, slot);
    else if (this.seconds - this.table.since[slot]! >= GRIP_SECONDS) this.completeBust(caseIndex, slot);
  }

  /** The cuffs are on: the cop leads the suspect away (a fighter thrown down is taken off the street at once). The host's arrest is raised at the station where the map has one, else here. */
  private completeBust(caseIndex: number, slot: number): void {
    const resident = this.table.resident[slot]!;
    this.stats.busts++;
    const escorted = this.table.tookDown[slot] === 0;
    if (!escorted || !this.arrests.endsAtStation) this.raiseArrest(caseIndex, slot);
    if (escorted) {
      const walker = this.walkerOf(slot);
      if (this.authority && !this.table.isPlayerSlot(slot)) this.ports.cuffed(resident, this.walkers.x[walker]!, this.walkers.z[walker]!);
      this.arrests.escort(caseIndex, slot, this.seconds);
      return;
    }
    this.table.hold(resident, this.seconds);
    this.table.free(slot);
  }

  /** The arrest of the suspect of subject slot `slot` (the host's event); for a player on foot, the end of his custody, on every peer. */
  private raiseArrest(caseIndex: number, slot: number): void {
    const resident = this.table.resident[slot]!;
    const kind = this.table.kind[caseIndex];
    if (kind === CASE_KIND.player) this.players[this.table.actorOfCase(caseIndex)]!.deliver(slot);
    else if (!this.authority) return;
    else this.ports.bust(resident, this.seconds);
  }

  /** The host's word that the arrested of subject slot `slot` and her cop got into (`boarding`) or out of patrol car `carIndex`; a player on foot is named by `playerSubject`. */
  private subjectOf(slot: number): number {
    return this.table.isPlayerSlot(slot) ? playerSubject(this.table.actorOfSlot(slot)) : this.table.resident[slot]!;
  }

  /** Patrol car `carSlot` has come to the station: its riders get out at its door. */
  carDelivered(carSlot: number): void {
    this.arrests.alight(carSlot, this.seconds);
  }

  /** What the suspect of subject slot `slot` does in the wrecked police car (`BREAK`): a player decides for himself. */
  private breakOf(slot: number, copHurt: boolean): number {
    const { table } = this;
    if (table.isPlayerSlot(slot)) return BREAK.stays;
    const resident = table.resident[slot]!;
    this.source.nerveOf(resident, this.seconds, this.nerve);
    return breakOf(this.nerve, copHurt, crimeDraw(this.seed, CRIME_STREAM.breaksOut, resident, table.offenceTick[Math.floor(slot / SUBJECTS_PER_CASE)]!));
  }

  /** The suspect of subject slot `slot` climbed out of the wrecked police car: a new offence, and the police send another car after her. */
  private brokeOut(slot: number): void {
    const { table } = this;
    const caseIndex = Math.floor(slot / SUBJECTS_PER_CASE);
    this.stats.breakouts++;
    if (this.authority) this.ports.brokeOut(this.subjectOf(slot), this.seconds);
    table.carCalled[caseIndex] = 0;
    if (table.isPlayerSlot(slot)) {
      this.players[table.actorOfSlot(slot)]!.brokeOut(slot, this.seconds);
      return;
    }
    table.brokeOut[slot] = 1;
    this.ladder.open(RUNG.foot + caseIndex, CHASE_STEP.backup);
    this.suspects.startFlee(caseIndex, slot);
  }

  /** The jaywalker in `slot`, or whom he has questions for, stands with the cop for a word or a fine: the host's event, from which on the society holds her walk there. */
  private stopped(slot: number): void {
    const resident = this.table.resident[slot]!;
    const isAsked = this.table.kind[Math.floor(slot / SUBJECTS_PER_CASE)] === CASE_KIND.asked;
    if (!isAsked) this.stats.jaywalkers++;
    this.table.jaywalkAt[resident] = this.seconds;
    if (this.authority) (isAsked ? this.ports.asked : this.ports.jaywalked)(resident, this.seconds);
  }

  /** Whom foot cop `cop` holds, leads or talks to, null for nobody: a resident or a player on foot (`playerSubject`), and what kind of case it is (`CASE_KIND`). */
  dealsWith(cop: number): { subject: number; kind: number } | null {
    const { table } = this;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      const caseIndex = Math.floor(slot / SUBJECTS_PER_CASE);
      if (isHeldMode(mode) ? table.holder[slot] === cop : mode === SUBJECT_MODE.arguing && this.cops.caseOf[cop] === caseIndex) return { subject: this.subjectOf(slot), kind: table.kind[caseIndex]! };
    }
    return null;
  }

  /** The suspect walks on: no arrest, nobody kept off the street. The player on foot is set down where his cop stood with him. */
  private letGo(slot: number): void {
    this.stats.lost++;
    this.arrests.breakOff(slot, this.seconds);
    if (this.table.isPlayerSlot(slot)) this.players[this.table.actorOfSlot(slot)]!.deliver(slot, true);
    this.table.free(slot);
  }

  private lose(slot: number): void {
    this.stats.lost++;
    this.table.hold(this.table.resident[slot]!, this.seconds);
    this.table.free(slot);
  }

  /** Cops go back to patrol; suspects still out are held off the street; spared ones carry on. */
  closeCase(caseIndex: number): void {
    const { table } = this;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const slot = table.slotOf(caseIndex, index);
      const mode = table.mode[slot]!;
      if (isHeldMode(mode) || (table.active(slot) && mode !== SUBJECT_MODE.atLarge && mode !== SUBJECT_MODE.seizing)) table.hold(table.resident[slot]!, this.seconds);
      table.free(slot);
    }
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop >= 0) this.cops.release(cop);
      table.setCop(caseIndex, index, -1);
    }
    table.phase[caseIndex] = CASE_PHASE.free;
    this.ladder.close(RUNG.foot + caseIndex);
    this.hooks.closed(caseIndex);
  }

  /** A held resident is shown again once the society has them in custody, or a walk begins that started after the hold. */
  private releaseHeld(): void {
    const { table, source } = this;
    for (let at = 0; at < table.heldResident.length; at++) {
      const resident = table.heldResident[at]!;
      if (resident >= 0 && (source.held(resident) || source.legDepartSeconds(resident) >= table.heldSince[at]!)) table.heldResident[at] = -1;
    }
  }
}
