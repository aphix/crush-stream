import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { isHeldMode, SUBJECT_MODE, type CaseTable } from "./case-table.ts";
import { COPS_PER_CASE, CRIME_STEP_SECONDS, FACE_GAP, FOOT_COP_COUNT, HOLD_HEIGHT } from "./crime-constants.ts";
import { COP_MODE, type FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { FootBody } from "./offence-source.ts";

/** Two people who have nothing to do with each other pass this far apart (m, middle to middle): two shoulders' width. */
const PASS_GAP = 0.7;
/** Only cops this near (m) to him have a side of him yet: the ones still running up take what is left. */
const SIDE_REACH = 5;
/** Cops round one person stand a third of a turn apart; a side is free with nobody within a hundred degrees of it. */
const THIRD = { cos: -0.5, sin: 0.8660254037844386 } as const;
const SIDE_FREE_COS = -0.17;
/** Somebody who walks at a cop goes past him: he gives way this much to the side for each metre he gives way back. */
const ASIDE = 0.6;

/** Where cops stand round those they deal with: each on a side of his own at arm's length, and never in anybody's place. */
export class CopSpacing {
  private readonly table: CaseTable;
  private readonly cops: FootCops;
  private readonly walkers: FootWalkers;
  private readonly players: readonly { readonly body: FootBody }[];
  /** The sides already taken round the one being stood round (unit vectors from him). */
  private readonly sideX = new Float64Array(COPS_PER_CASE);
  private readonly sideZ = new Float64Array(COPS_PER_CASE);
  private taken = 0;

  constructor(table: CaseTable, cops: FootCops, walkers: FootWalkers, players: readonly { readonly body: FootBody }[]) {
    this.table = table;
    this.cops = cops;
    this.walkers = walkers;
    this.players = players;
  }

  /** Cop `cop`, number `index` of case `caseIndex`, goes to stand `off` m from (x, z): on the side he comes from, or a free one when a cop before him has it. */
  aimRound(caseIndex: number, index: number, cop: number, x: number, z: number, off: number): void {
    const { cops, walkers } = this;
    let ux = walkers.x[cop]! - x;
    let uz = walkers.z[cop]! - z;
    const gap = hypot2(ux, uz);
    ux = gap > 0 ? ux / gap : 0;
    uz = gap > 0 ? uz / gap : 1;
    this.findTaken(caseIndex, index, x, z);
    if (!this.isFree(ux, uz)) {
      for (let at = 0; at < 2 * this.taken; at++) {
        const sin = at % 2 === 0 ? THIRD.sin : -THIRD.sin;
        const sx = this.sideX[at >> 1]!;
        const sz = this.sideZ[at >> 1]!;
        const turnedX = sx * THIRD.cos + sz * sin;
        const turnedZ = sz * THIRD.cos - sx * sin;
        if (!this.isFree(turnedX, turnedZ) || !walkers.straightClear(x, z, x + turnedX * off, z + turnedZ * off)) continue;
        ux = turnedX;
        uz = turnedZ;
        break;
      }
    }
    cops.aimX[cop] = x + ux * off;
    cops.aimZ[cop] = z + uz * off;
  }

  private findTaken(caseIndex: number, index: number, x: number, z: number): void {
    const { table, cops, walkers } = this;
    this.taken = 0;
    for (let before = 0; before < COPS_PER_CASE; before++) {
      const other = table.copAt(caseIndex, before);
      if (other < 0 || before === index || !cops.onStreet(other)) continue;
      if (before > index && cops.mode[other] !== COP_MODE.grip) continue;
      const dx = walkers.x[other]! - x;
      const dz = walkers.z[other]! - z;
      const gap = hypot2(dx, dz);
      if (gap === 0 || gap > SIDE_REACH) continue;
      this.sideX[this.taken] = dx / gap;
      this.sideZ[this.taken++] = dz / gap;
    }
  }

  private isFree(ux: number, uz: number): boolean {
    for (let at = 0; at < this.taken; at++) if (ux * this.sideX[at]! + uz * this.sideZ[at]! > SIDE_FREE_COS) return false;
    return true;
  }

  /** Once a grid step, after the cops moved: nobody stands in anybody. Whoever leads somebody goes round the suspects, the cops who have hold of one and a player who lies; everybody else gives way to him. */
  keepApart(): void {
    const { cops, walkers } = this;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      const leads = cops.mode[cop] === COP_MODE.escort;
      if (!leads && !this.givesWay(cop)) continue;
      for (let other = 0; other < FOOT_COP_COUNT; other++) {
        if (other === cop || !cops.onStreet(other) || (leads ? cops.mode[other] !== COP_MODE.grip : other > cop && this.givesWay(other)) || Math.abs(walkers.y[other]! - walkers.y[cop]!) > HOLD_HEIGHT) continue;
        const pace = walkers.speed[other]!;
        this.giveWay(cop, walkers.x[other]!, walkers.z[other]!, PASS_GAP, detSin(walkers.yaw[other]!) * pace, detCos(walkers.yaw[other]!) * pace);
      }
      // Last, so that another cop's elbow never pushes him into the one they stand round.
      this.keepOffSuspects(cop);
      this.keepOffPlayers(cop, leads);
    }
  }

  /** Whether cop `cop` is out on his own feet with nobody in his hands. */
  private givesWay(cop: number): boolean {
    const mode = this.cops.mode[cop];
    return mode === COP_MODE.patrol || mode === COP_MODE.respond || mode === COP_MODE.returning || mode === COP_MODE.roof;
  }

  private keepOffPlayers(cop: number, leads: boolean): void {
    const { cops, table, walkers } = this;
    for (let actor = 0; actor < this.players.length; actor++) {
      const { body } = this.players[actor]!;
      if (!body.present || (leads && !body.lies) || Math.abs(body.feet - walkers.y[cop]!) > HOLD_HEIGHT) continue;
      const caseOf = cops.caseOf[cop]!;
      // Off all of the way he goes till the next step, and nearest that.
      const beside = (walkers.x[cop]! - body.x) * body.dirX + (walkers.z[cop]! - body.z) * body.dirZ;
      const ahead = Math.max(0, Math.min(body.speed * CRIME_STEP_SECONDS, beside));
      this.giveWay(cop, body.x + body.dirX * ahead, body.z + body.dirZ * ahead, !body.lies && caseOf >= 0 && table.actorOfCase(caseOf) === actor ? FACE_GAP : PASS_GAP, body.dirX * body.speed, body.dirZ * body.speed);
    }
  }

  private keepOffSuspects(cop: number): void {
    const { table, walkers } = this;
    for (let slot = 0; slot < table.mode.length; slot++) {
      const mode = table.mode[slot]!;
      if (table.resident[slot]! < 0 || (table.holder[slot] === cop && isHeldMode(mode)) || mode === SUBJECT_MODE.free || mode === SUBJECT_MODE.spared || mode === SUBJECT_MODE.hidden || mode === SUBJECT_MODE.conveyed) continue;
      const walker = FOOT_COP_COUNT + slot;
      const isLaws = mode !== SUBJECT_MODE.atLarge && mode !== SUBJECT_MODE.seizing;
      this.giveWay(cop, isLaws ? walkers.x[walker]! : table.spotX[slot]!, isLaws ? walkers.z[walker]! : table.spotZ[slot]!, isHeldMode(mode) ? PASS_GAP : FACE_GAP, 0, 0);
    }
  }

  /** Cop `cop` stands at least `gap` m from (x, z), whoever is there going (goesX, goesZ) m/s: out of her way to the side he is on of it. */
  private giveWay(cop: number, x: number, z: number, gap: number, goesX: number, goesZ: number): void {
    const { walkers } = this;
    let dx = walkers.x[cop]! - x;
    let dz = walkers.z[cop]! - z;
    const near = hypot2(dx, dz);
    if (near >= gap) return;
    const pace = hypot2(goesX, goesZ);
    if (near === 0) {
      dx = pace > 0 ? goesZ / pace : 1;
      dz = pace > 0 ? -goesX / pace : 0;
    } else {
      dx /= near;
      dz /= near;
    }
    if (pace > 0 && dx * goesX + dz * goesZ > 0) {
      const side = dx * goesZ - dz * goesX >= 0 ? ASIDE / pace : -ASIDE / pace;
      dx += goesZ * side;
      dz -= goesX * side;
      const length = hypot2(dx, dz);
      dx /= length;
      dz /= length;
    }
    if (this.standAt(cop, x + dx * gap, z + dz * gap)) return;
    if (!this.standAt(cop, x + dz * gap, z - dx * gap)) this.standAt(cop, x - dz * gap, z + dx * gap);
  }

  private standAt(cop: number, x: number, z: number): boolean {
    if (!this.walkers.canStep(cop, x, z)) return false;
    this.walkers.shift(cop, x, z, CRIME_STEP_SECONDS);
    return true;
  }
}
