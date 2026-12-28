import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { blankStrike, felled, type FigureStrike } from "../../scenes/figure-strike.ts";
import { activeGround } from "../../world/ground.ts";
import { CASE_PHASE, SUBJECT_MODE, type CaseTable } from "./case-table.ts";
import { FIGHT_WARN_REACH, SUBJECTS_PER_CASE, WARN_SECONDS } from "./crime-constants.ts";
import type { FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { OffenceSource } from "./offence-source.ts";
import { WILL } from "./suspect-will.ts";

/**
 * How the law ends a fight (docs/OPEN_WORLD.md): a cop within `FIGHT_WARN_REACH` of a fighter warns them; when the warning is up each fighter does what is in them (`willOf`). The instigator is
 * arrested whether they stopped or not, or runs for it; the other only if they fight on, and one who fights on has the cop who reaches them to fight (`Suspects`), and is thrown to the ground by him (`takeDown`, a figure the engine throws).
 */
export class FightRules {
  private strikes: FigureStrike[] = [];
  private readonly table: CaseTable;
  private readonly cops: FootCops;
  private readonly walkers: FootWalkers;
  private readonly source: OffenceSource;
  private readonly stats: { takedowns: number };

  /** `stats`: the law's counters, whose `takedowns` this counts. */
  constructor(table: CaseTable, cops: FootCops, walkers: FootWalkers, source: OffenceSource, stats: { takedowns: number }) {
    this.stats = stats;
    this.table = table;
    this.cops = cops;
    this.walkers = walkers;
    this.source = source;
  }

  /** The takedowns thrown since the last call, oldest first. */
  takeStrikes(): readonly FigureStrike[] {
    if (this.strikes.length === 0) return this.strikes;
    const out = this.strikes;
    this.strikes = [];
    return out;
  }

  /** One grid step of fight case `caseIndex` at crowd second `seconds`: the phase it is in moves on. `suspects` knows what each fighter will do, and starts the run of one who runs. */
  step(caseIndex: number, seconds: number, suspects: { willOf(caseIndex: number, slot: number): number; startFlee(caseIndex: number, slot: number): void }): void {
    const { table } = this;
    if (table.phase[caseIndex] === CASE_PHASE.open) {
      if (this.copNearFight(caseIndex)) {
        table.phase[caseIndex] = CASE_PHASE.warning;
        table.warnUntil[caseIndex] = seconds + WARN_SECONDS;
      }
      return;
    }
    if (table.phase[caseIndex] !== CASE_PHASE.warning || seconds < table.warnUntil[caseIndex]!) return;
    table.phase[caseIndex] = CASE_PHASE.seizing;
    const instigator = this.instigatorSlot(caseIndex);
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const slot = table.slotOf(caseIndex, index);
      if (!table.active(slot)) continue;
      const will = suspects.willOf(caseIndex, slot);
      if (will === WILL.runs && slot === instigator) suspects.startFlee(caseIndex, slot);
      else table.mode[slot] = will === WILL.fights || slot === instigator ? SUBJECT_MODE.seizing : SUBJECT_MODE.spared;
    }
  }

  /** A fighter thrown to the ground by the cop who reached them: pushed away from the cop, lifted and tumbled. */
  takeDown(slot: number, cop: number): void {
    const { table, walkers } = this;
    const x = table.spotX[slot]!;
    const z = table.spotZ[slot]!;
    const push = hypot2(x - walkers.x[cop]!, z - walkers.z[cop]!);
    const dirX = push > 0 ? (x - walkers.x[cop]!) / push : 0;
    const dirZ = push > 0 ? (z - walkers.z[cop]!) / push : 1;
    this.strikes.push(felled(table.resident[slot]!, x, activeGround().heightAt(x, z), z, dirX, dirZ, blankStrike()));
    table.tookDown[slot] = 1;
    this.stats.takedowns++;
  }

  /** A runner of heading `yaw` falls on her face: a figure thrown the way she was going. */
  trip(slot: number, yaw: number): void {
    const { table } = this;
    const x = table.spotX[slot]!;
    const z = table.spotZ[slot]!;
    this.strikes.push(felled(table.resident[slot]!, x, activeGround().heightAt(x, z), z, detSin(yaw), detCos(yaw), blankStrike()));
    table.tookDown[slot] = 1;
  }

  private copNearFight(caseIndex: number): boolean {
    const { table, cops } = this;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const slot = table.slotOf(caseIndex, index);
      if (!table.active(slot)) continue;
      const cop = cops.nearestOfCase(table, caseIndex, table.spotX[slot]!, table.spotZ[slot]!);
      if (cop >= 0 && cops.nearestGap <= FIGHT_WARN_REACH) return true;
    }
    return false;
  }

  /** The fighter who began it: the earlier fight tick, the lower resident on a tie. */
  private instigatorSlot(caseIndex: number): number {
    const { table, source } = this;
    const first = table.slotOf(caseIndex, 0);
    const second = table.slotOf(caseIndex, 1);
    const firstTick = source.fightTick(table.resident[first]!);
    const secondTick = source.fightTick(table.resident[second]!);
    return firstTick < secondTick || (firstTick === secondTick && table.resident[first]! < table.resident[second]!) ? first : second;
  }
}
