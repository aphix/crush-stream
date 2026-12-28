import { hypot2 } from "../../kernel/physics-core.js";
import type { WalkGraph } from "../../world/openworld/walk-graph.ts";
import type { Arrests } from "./arrests.ts";
import { CASE_KIND, type CaseTable, INDOORS, SUBJECT_MODE } from "./case-table.ts";
import { BUST_REACH, COPS_PER_CASE, CRIME_HZ, CRIME_STEP_SECONDS, CRIME_STREAM, FACE_GAP, FALLEN_SECONDS, FIND_CHANCE, FLEE_GIVE_UP_SECONDS, FLEE_REPLAN_STEPS, FOOT_COP_COUNT, HAIL_REACH, HIDE_ARRIVE, HIDE_SEARCH_REACH, JAYWALK_GIVE_UP_SECONDS, JAYWALK_STOP_SECONDS, LONE_SECONDS, NEAR_COPS_REACH, SEARCH_SECONDS, SLIP_SECONDS, STARTLED_SECONDS, STRUGGLE_SECONDS, TALK_SECONDS, UNSEEN_SECONDS } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import type { FightRules } from "./fight-rules.ts";
import type { Flight } from "./flight.ts";
import type { FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { Getaways } from "./getaways.ts";
import type { OffenceSource, Walk } from "./offence-source.ts";
import { beatsCop, breathOf, fallsOver, runPaceOf, WILL } from "./suspect-will.ts";

/** What the suspects ask of the law round them. */
interface SuspectHooks {
  /** The crowd second and the grid step the law is at. */
  seconds(): number;
  stepIndex(): number;
  /** Whether a cop of case `caseIndex`, on foot or in a patrol car, has (x, z) in sight. */
  seen(caseIndex: number, x: number, z: number): boolean;
  /** The host's word: she took to her heels, she got away, she fought the cop. */
  ran(resident: number): void;
  gotAway(resident: number): void;
  resisted(resident: number): void;
  /** One more grid step of her run on case `caseIndex`, a cop with her in sight or not; false once the police have lost her. */
  chased(caseIndex: number, seen: boolean): boolean;
  /** She put cop `cop` down, along (dirX, dirZ). */
  copBeaten(cop: number, dirX: number, dirZ: number): void;
  /** A cop has stopped the jaywalker in `slot`, who stands there for what he has to say. */
  stopped(slot: number): void;
  /** The suspect of subject slot `slot` walks on; is gone from the street, the cops with nothing to follow. */
  letGo(slot: number): void;
  lose(slot: number): void;
}

/**
 * What the suspects do until a cop has them in his hands, each by her own will (`suspect-will.ts`, asked once, when she first has the police in front of her): some hold out their hands, some talk back first, some run
 * and some fight. A runner makes for an alley, her own door or an open bar, or the corner farthest from the cops; she is lost to them once the chase has come down its last step (`ChaseLadder`), and no run outlasts
 * `FLEE_GIVE_UP_SECONDS`. Pure in (seed, society rows, clock), like the rest of the law.
 */
export class Suspects {
  private readonly table: CaseTable;
  private readonly walkers: FootWalkers;
  private readonly cops: FootCops;
  private readonly graph: WalkGraph;
  private readonly source: OffenceSource;
  private readonly flight: Flight;
  private readonly fights: FightRules;
  private readonly arrests: Arrests;
  private readonly getaways: Getaways;
  private readonly hooks: SuspectHooks;
  private readonly seed: number;
  private readonly walk: Walk = { x: 0, z: 0, dirX: 0, dirZ: 1 };

  constructor(parts: { table: CaseTable; walkers: FootWalkers; cops: FootCops; graph: WalkGraph; source: OffenceSource; flight: Flight; fights: FightRules; arrests: Arrests; getaways: Getaways }, hooks: SuspectHooks, seed: number) {
    this.table = parts.table;
    this.walkers = parts.walkers;
    this.cops = parts.cops;
    this.graph = parts.graph;
    this.source = parts.source;
    this.flight = parts.flight;
    this.fights = parts.fights;
    this.arrests = parts.arrests;
    this.getaways = parts.getaways;
    this.hooks = hooks;
    this.seed = seed;
  }

  /** One grid step of the suspect in subject slot `slot` of case `caseIndex`, while no cop has her. */
  step(caseIndex: number, slot: number): void {
    switch (this.table.mode[slot]) {
      case SUBJECT_MODE.atLarge:
        this.stepAtLarge(caseIndex, slot);
        break;
      case SUBJECT_MODE.fleeing:
        this.stepFleeing(caseIndex, slot);
        break;
      case SUBJECT_MODE.hidden:
        this.stepHidden(caseIndex, slot);
        break;
      case SUBJECT_MODE.seizing:
        this.stepSeizing(caseIndex, slot);
        break;
      case SUBJECT_MODE.surrendered:
      case SUBJECT_MODE.arguing:
        this.stepStanding(caseIndex, slot);
        break;
      case SUBJECT_MODE.fighting:
        this.stepFighting(caseIndex, slot);
        break;
      case SUBJECT_MODE.fallen:
        this.stepFallen(caseIndex, slot);
        break;
      default:
    }
  }

  /** What the suspect of subject slot `slot` does about the police, asked the first time and kept. */
  willOf(caseIndex: number, slot: number): number {
    const { table } = this;
    if (table.will[slot] === WILL.none) {
      const resident = table.resident[slot]!;
      const nerve = table.nerve[slot]!;
      this.source.nerveOf(resident, this.hooks.seconds(), nerve);
      table.will[slot] = this.source.willOf(resident, table.kind[caseIndex]!, nerve, this.copsNear(caseIndex, table.spotX[slot]!, table.spotZ[slot]!), crimeDraw(this.seed, CRIME_STREAM.will, resident, table.offenceTick[caseIndex]!));
    }
    return table.will[slot]!;
  }

  /** Where a cop of the case stands to face a suspect in mode `mode` at (x, z) from (copX, copZ), into `out`: an arm and a bit off one who talks or fights, on her for any other. */
  facingSpot(mode: number, x: number, z: number, copX: number, copZ: number, out: { x: number; z: number }): void {
    const gap = hypot2(copX - x, copZ - z);
    const off = (mode === SUBJECT_MODE.arguing || mode === SUBJECT_MODE.fighting) && gap > 0 ? FACE_GAP / gap : 0;
    out.x = x + (copX - x) * off;
    out.z = z + (copZ - z) * off;
  }

  /** The suspect of subject slot `slot` takes to her heels: running from the police is an offence of its own, so from here on it is a criminal they are after, whatever she was stopped for. */
  startFlee(caseIndex: number, slot: number): void {
    const { table } = this;
    const nerve = table.nerve[slot]!;
    const seconds = this.hooks.seconds();
    if (table.mode[slot] === SUBJECT_MODE.atLarge || table.mode[slot] === SUBJECT_MODE.seizing) this.placeAtSpot(slot);
    this.wantForMore(caseIndex);
    table.will[slot] = WILL.runs;
    table.mode[slot] = SUBJECT_MODE.fleeing;
    table.since[slot] = seconds;
    table.seenAt[slot] = seconds;
    table.fleeSpeed[slot] = runPaceOf(nerve);
    // One out of a wrecked police car is told as that, not as running too: her feed would bury it.
    if (table.brokeOut[slot] === 0) this.hooks.ran(table.resident[slot]!);
    this.flight.plan(caseIndex, slot, seconds);
  }

  /** Whoever runs from the police or fights them is wanted for that from here on, whatever she was stopped for: the society knows of it some seconds later. */
  private wantForMore(caseIndex: number): void {
    if (this.table.kind[caseIndex] === CASE_KIND.jaywalk) this.table.kind[caseIndex] = CASE_KIND.crime;
    this.table.ranAt[caseIndex] = this.hooks.seconds();
  }

  /** How many cops of case `caseIndex` stand within `NEAR_COPS_REACH` m of (x, z). */
  private copsNear(caseIndex: number, x: number, z: number): number {
    let near = 0;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = this.table.copAt(caseIndex, index);
      if (cop >= 0 && this.cops.onStreet(cop) && this.cops.gapTo(cop, x, z) <= NEAR_COPS_REACH) near++;
    }
    return near;
  }

  /** The cop of the case nearest the suspect's own walker (the gap in `cops.nearestGap`), -1 with none. */
  private nearestCop(caseIndex: number, slot: number): number {
    const walker = FOOT_COP_COUNT + slot;
    return this.cops.nearestOfCase(this.table, caseIndex, this.walkers.x[walker]!, this.walkers.z[walker]!);
  }

  /** Going about her day: one wanted for a crime knows what the uniform is for as far off as she sees it, anyone else once the cop calls out to her. */
  private stepAtLarge(caseIndex: number, slot: number): void {
    const { table, cops } = this;
    const kind = table.kind[caseIndex]!;
    if (kind === CASE_KIND.fight) return;
    const jaywalks = kind === CASE_KIND.jaywalk;
    const seconds = this.hooks.seconds();
    if (jaywalks && (seconds - table.since[slot]! > JAYWALK_GIVE_UP_SECONDS || !this.source.onStreet(table.resident[slot]!, this.walk) || !this.source.walksOn(table.resident[slot]!, seconds))) {
      this.hooks.letGo(slot);
      return;
    }
    const cop = cops.nearestOfCase(table, caseIndex, table.spotX[slot]!, table.spotZ[slot]!);
    if (cop < 0) return;
    const gap = cops.nearestGap;
    if (gap > BUST_REACH && !((kind === CASE_KIND.crime || gap <= HAIL_REACH) && this.hooks.seen(caseIndex, table.spotX[slot]!, table.spotZ[slot]!))) return;
    const will = this.willOf(caseIndex, slot);
    const inReach = gap <= BUST_REACH;
    if (inReach && will !== WILL.fights && !jaywalks) {
      this.placeAtSpot(slot);
      this.grip(slot, cop);
    } else if (will === WILL.runs && !inReach) this.startFlee(caseIndex, slot);
    else if (will === WILL.fights) {
      if (inReach) this.startFight(caseIndex, slot);
    } else if (gap <= HAIL_REACH) {
      this.placeAtSpot(slot);
      this.stand(slot, jaywalks || will === WILL.talksBack ? SUBJECT_MODE.arguing : SUBJECT_MODE.surrendered);
      if (jaywalks) this.hooks.stopped(slot);
    }
  }

  private stand(slot: number, mode: number): void {
    this.table.mode[slot] = mode;
    this.table.since[slot] = this.hooks.seconds();
    this.table.seenAt[slot] = this.hooks.seconds();
    this.walkers.halt(FOOT_COP_COUNT + slot);
    this.walkers.speed[FOOT_COP_COUNT + slot] = 0;
  }

  /** Her hands out, or talking back until she has said her piece: she faces the cop, and he takes hold. With no cop near who sees her for `LONE_SECONDS` (he was run down, called off, or cannot get to her), she makes a run for it. */
  private stepStanding(caseIndex: number, slot: number): void {
    const { table, walkers, cops } = this;
    const seconds = this.hooks.seconds();
    const walker = FOOT_COP_COUNT + slot;
    const cop = this.nearestCop(caseIndex, slot);
    if (table.kind[caseIndex] === CASE_KIND.jaywalk) {
      if (cop >= 0) walkers.face(walker, walkers.x[cop]!, walkers.z[cop]!);
      // He has said his piece, and she goes on her way.
      if (seconds - table.since[slot]! >= JAYWALK_STOP_SECONDS) table.free(slot);
      return;
    }
    if (cop < 0 || cops.nearestGap > HAIL_REACH || !this.hooks.seen(caseIndex, walkers.x[walker]!, walkers.z[walker]!)) {
      if (seconds - table.seenAt[slot]! > LONE_SECONDS) this.startFlee(caseIndex, slot);
      return;
    }
    table.seenAt[slot] = seconds;
    walkers.face(walker, walkers.x[cop]!, walkers.z[cop]!);
    if (cops.nearestGap > BUST_REACH) return;
    if (table.mode[slot] === SUBJECT_MODE.surrendered) this.grip(slot, cop);
    else if (seconds - table.since[slot]! >= TALK_SECONDS) this.stand(slot, SUBJECT_MODE.surrendered);
  }

  private startFight(caseIndex: number, slot: number): void {
    if (this.table.kind[caseIndex] === CASE_KIND.jaywalk) this.wantForMore(caseIndex);
    this.placeAtSpot(slot);
    this.stand(slot, SUBJECT_MODE.fighting);
    this.hooks.resisted(this.table.resident[slot]!);
  }

  /** Blows for `STRUGGLE_SECONDS`, then one of them is down: she (a figure the engine throws, taken off the street), or now and then the cop, and she runs. */
  private stepFighting(caseIndex: number, slot: number): void {
    const { table, walkers } = this;
    const walker = FOOT_COP_COUNT + slot;
    const cop = this.nearestCop(caseIndex, slot);
    if (cop < 0) {
      this.startFlee(caseIndex, slot);
      return;
    }
    const x = walkers.x[cop]! - walkers.x[walker]!;
    const z = walkers.z[cop]! - walkers.z[walker]!;
    walkers.face(walker, walkers.x[cop]!, walkers.z[cop]!);
    if (this.hooks.seconds() - table.since[slot]! < STRUGGLE_SECONDS) return;
    const unit = crimeDraw(this.seed, CRIME_STREAM.beatsCop, table.resident[slot]!, table.offenceTick[caseIndex]!);
    if (beatsCop(table.nerve[slot]!, this.copsNear(caseIndex, walkers.x[walker]!, walkers.z[walker]!), unit)) {
      const gap = hypot2(x, z);
      this.startFlee(caseIndex, slot);
      this.hooks.copBeaten(cop, gap > 0 ? x / gap : 0, gap > 0 ? z / gap : 1);
      return;
    }
    table.spotX[slot] = walkers.x[walker]!;
    table.spotZ[slot] = walkers.z[walker]!;
    this.fights.takeDown(slot, cop);
    this.grip(slot, cop);
  }

  private stepFleeing(caseIndex: number, slot: number): void {
    const { table, walkers } = this;
    const { nodeX, nodeZ } = this.graph;
    const walker = FOOT_COP_COUNT + slot;
    const seconds = this.hooks.seconds();
    const step = this.hooks.stepIndex() + slot;
    const nerve = table.nerve[slot]!;
    if (this.hooks.seen(caseIndex, walkers.x[walker]!, walkers.z[walker]!)) {
      table.seenAt[slot] = seconds;
      table.spotX[slot] = walkers.x[walker]!;
      table.spotZ[slot] = walkers.z[walker]!;
    }
    const pace = table.fleeSpeed[slot]! * breathOf(nerve.fitness, seconds - table.since[slot]!) * CRIME_STEP_SECONDS;
    if (this.getaways.step(caseIndex, slot, pace, seconds)) {
      // Once at the car's door she gets in, also with nobody after her any more.
      if (table.mode[slot] === SUBJECT_MODE.fleeing) this.endRun(caseIndex, slot, seconds, table.boardedAt[slot] !== Infinity);
      return;
    }
    const hide = table.hideNode[slot]!;
    if (hide >= 0 && hypot2(nodeX[hide]! - walkers.x[walker]!, nodeZ[hide]! - walkers.z[walker]!) <= HIDE_ARRIVE) {
      const indoors = !this.flight.isAlley(hide);
      if (!indoors || seconds - table.seenAt[slot]! > UNSEEN_SECONDS) {
        table.indoors[slot] = indoors ? INDOORS.unseen : INDOORS.no;
        table.mode[slot] = SUBJECT_MODE.hidden;
        table.since[slot] = seconds;
        walkers.place(walker, nodeX[hide]!, nodeZ[hide]!);
        return;
      }
      // They saw which door: it hides nobody. She goes through the house and out at the back where she can, else she runs on.
      table.spoiltNode[slot] = hide;
      const steps = this.flight.backStepsOf(hide);
      if (steps !== undefined && this.flight.isBackClear(steps)) {
        table.indoors[slot] = INDOORS.through;
        table.mode[slot] = SUBJECT_MODE.hidden;
        table.seenAt[slot] = seconds;
        walkers.place(walker, nodeX[hide]!, nodeZ[hide]!);
        return;
      }
      this.flight.plan(caseIndex, slot, seconds);
    } else if (!walkers.hasRoute(walker) || step % FLEE_REPLAN_STEPS === 0) this.flight.plan(caseIndex, slot, seconds);
    if (step % CRIME_HZ === 0 && fallsOver(nerve.drunk, crimeDraw(this.seed, CRIME_STREAM.fall, table.resident[slot]!, step))) {
      this.fall(slot);
      return;
    }
    walkers.advance(walker, pace, CRIME_STEP_SECONDS);
    // One on her way home runs on till she is there, also with nobody after her any more.
    this.endRun(caseIndex, slot, seconds, table.brokeOut[slot] === 1 && table.hideNode[slot]! >= 0);
  }

  /** Whether this step ends her run: in the hands of a cop who has caught up with her, or lost to them all; `runsOn`: the second does not stop her. */
  private endRun(caseIndex: number, slot: number, seconds: number, runsOn: boolean): void {
    const { table } = this;
    if (seconds - table.since[slot]! < STARTLED_SECONDS) return;
    const cop = this.nearestCop(caseIndex, slot);
    if (cop >= 0 && this.cops.nearestGap <= BUST_REACH) {
      this.getaways.giveUp(slot);
      this.grip(slot, cop);
    } else if ((!this.hooks.chased(caseIndex, table.seenAt[slot] === seconds) && !runsOn) || seconds - table.since[slot]! > FLEE_GIVE_UP_SECONDS) this.getAway(slot);
  }

  /** Too drunk to run: over she goes (a figure the engine throws, the way she was running), and lies there. */
  private fall(slot: number): void {
    const { table, walkers } = this;
    const walker = FOOT_COP_COUNT + slot;
    table.spotX[slot] = walkers.x[walker]!;
    table.spotZ[slot] = walkers.z[walker]!;
    this.fights.trip(slot, walkers.yaw[walker]!);
    this.stand(slot, SUBJECT_MODE.fallen);
  }

  /** On the ground: the first cop there has her; with none in `FALLEN_SECONDS` she has crept off. */
  private stepFallen(caseIndex: number, slot: number): void {
    const cop = this.nearestCop(caseIndex, slot);
    if (cop >= 0 && this.cops.nearestGap <= BUST_REACH) this.grip(slot, cop);
    else if (this.hooks.seconds() - this.table.since[slot]! > FALLEN_SECONDS) this.getAway(slot);
  }

  /** In an alley she is searched for once, when the first cop reaches the door; a find brings her out into that cop's hands. Indoors with nobody the wiser, nobody looks. Either way the cops give up after `SEARCH_SECONDS`. */
  private stepHidden(caseIndex: number, slot: number): void {
    const { table, walkers } = this;
    const walker = FOOT_COP_COUNT + slot;
    if (table.indoors[slot] === INDOORS.through) {
      this.stepThrough(caseIndex, slot);
      return;
    }
    if (table.searched[caseIndex] === 0 && table.indoors[slot] === INDOORS.no) {
      for (let index = 0; index < COPS_PER_CASE; index++) {
        const cop = table.copAt(caseIndex, index);
        if (cop < 0 || this.cops.gapTo(cop, walkers.x[walker]!, walkers.z[walker]!) > HIDE_SEARCH_REACH) continue;
        table.searched[caseIndex] = 1;
        if (crimeDraw(this.seed, CRIME_STREAM.find, table.resident[slot]!, table.offenceTick[caseIndex]!) < FIND_CHANCE) {
          this.grip(slot, cop);
          return;
        }
        break;
      }
    }
    if (this.hooks.seconds() - table.since[slot]! >= SEARCH_SECONDS) this.getAway(slot);
  }

  /** In at her own front door before the cops' eyes: `SLIP_SECONDS` later she is out at the back and runs on, the cops at the front none the wiser until one sees her. While a cop stands by the back steps she waits inside, `SEARCH_SECONDS` at most: then she has got away. Her run's clock (`since`) goes on. */
  private stepThrough(caseIndex: number, slot: number): void {
    const { table, walkers } = this;
    const seconds = this.hooks.seconds();
    const inside = seconds - table.seenAt[slot]!;
    if (inside < SLIP_SECONDS) return;
    const steps = this.flight.backStepsOf(table.spoiltNode[slot]!);
    if (steps === undefined || !this.flight.isBackClear(steps)) {
      if (inside >= SEARCH_SECONDS) this.getAway(slot);
      return;
    }
    walkers.place(FOOT_COP_COUNT + slot, steps.x, steps.z);
    table.indoors[slot] = INDOORS.no;
    table.mode[slot] = SUBJECT_MODE.fleeing;
    this.flight.plan(caseIndex, slot, seconds);
  }

  /** A fighter picked for arrest: the cop comes to them, and one who keeps attacking has him to fight. */
  private stepSeizing(caseIndex: number, slot: number): void {
    const { table } = this;
    const cop = this.cops.nearestOfCase(table, caseIndex, table.spotX[slot]!, table.spotZ[slot]!);
    if (cop < 0 || this.cops.nearestGap > BUST_REACH) return;
    if (table.will[slot] === WILL.fights) this.startFight(caseIndex, slot);
    else {
      this.placeAtSpot(slot);
      this.grip(slot, cop);
    }
  }

  private getAway(slot: number): void {
    this.hooks.gotAway(this.table.resident[slot]!);
    this.hooks.lose(slot);
  }

  private grip(slot: number, cop: number): void {
    this.arrests.grip(slot, cop, this.hooks.seconds());
  }

  private placeAtSpot(slot: number): void {
    this.walkers.place(FOOT_COP_COUNT + slot, this.table.spotX[slot]!, this.table.spotZ[slot]!);
  }
}
