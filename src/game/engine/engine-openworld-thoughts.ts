import * as THREE from "three";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { LOOK_HZ } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { CityState, WeighedOption } from "../ai/civilians/civilian-state.ts";
import { weighLastDecision } from "../ai/civilians/civilian-weighed.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { HEADS_SHOWN, layHeads } from "../hud/head-labels.ts";
import { animalMind, hasMind, headOf, isAnimal, mindOf, subjectOf, type HeadHud, type MindHud } from "../hud/mind-readers.ts";
import { needleOn, needleReport } from "../hud/needle-report.ts";
import { copMind, dogMind, type CopFile } from "../hud/other-minds.ts";
import { societyReport, type SocietyHud } from "../hud/society-report.ts";
import { PEOPLE_STATS, rankPeople } from "../hud/people-stats.ts";
import { peopleByName, type PeopleByName } from "../hud/person-names.ts";
import type { CrowdMinds } from "../present/minds/crowd-minds.ts";

/** People past this (m) from the eye get no label: their words would be bigger than they are. */
const HEADS_RANGE_M = 25;
/** Somebody this near (m) the player on foot is beside him: an arm's length and a step. */
const BESIDE_M = 2.5;
/** The panel lists this many of the people lined up by a stat. */
const RANKED_SHOWN = 8;
/** A label's foot is this high (m) over her feet: clear of a hat. */
const HEAD_TOP_M = 1.95;

type ThoughtPorts = {
  crowd(): CivilianCrowd | null;
  /** Needle's side of the crowd's minds, and whether it can answer. Only ever read: a label must not make Needle think. */
  minds(): CrowdMinds | null;
  needleStatus(): string;
  /** Whether anything at (x, z) is in view of the eye. */
  seen(x: number, z: number): boolean;
  /** Where civilian `civilian` is drawn on her feet; false while she is hidden or down. */
  spot(civilian: number, out: { x: number; z: number }): boolean;
  /** Where the player on foot stands; false while he is in a car. */
  foot(out: { x: number; z: number; velocityX: number; velocityZ: number }): boolean;
  /** The civilian the look panel or the Auto camera is on, -1 for none; past the residents the city's dogs (`DogTable`). */
  aimed(): number;
  /** The foot cop the eye or the Auto camera is on, -1 for none, how the cops are drawn, and what the law knows of one. */
  aimedCop(): number;
  cops(): CrowdPoses | null;
  copFile(cop: number): CopFile;
};

/** The debug view of the society: what the people near the eye think, one person's whole mind, and the city's numbers. It reads this machine's own copy of the rows and writes nothing to them; while both switches are off it reads nothing. */
export class OpenWorldThoughts {
  heads: HeadHud[] | null = null;
  mind: MindHud | null = null;
  society: SocietyHud | null = null;
  people: PeopleByName | null = null;
  /** The tick `people` is of: names change with births, deaths and weddings. */
  private peopleTick = -1;
  private readonly ports: ThoughtPorts;
  private headsOn = false;
  private societyOn = false;
  private sinceHeads = Infinity;
  private societyTick = -1;
  /** The stat the player lines the people up by (`PEOPLE_STATS`), -1 for none, and how much of it a resident has now: Q/E's order. */
  private stat = -1;
  levelOf: ((resident: number) => number) | null = null;
  private readonly near = new Int32Array(HEADS_SHOWN);
  private readonly nearGap = new Float64Array(HEADS_SHOWN);
  private readonly points = new Float32Array(HEADS_SHOWN * 3);
  private readonly spots = new Float32Array(HEADS_SHOWN * 2);
  private readonly clip = new THREE.Matrix4();
  private readonly spot = { x: 0, z: 0 };
  private readonly foot = { x: 0, z: 0, velocityX: 0, velocityZ: 0 };
  /** The last replayed decision, kept while it is hers and her latest: a replay reads the town as it is, so asked again later it would drift. */
  private weighed: { resident: number; decisions: number; options: WeighedOption[] } | null = null;

  constructor(ports: ThoughtPorts) {
    this.ports = ports;
  }

  /** The HUD's two switches, and the stat the people are lined up by while the society is shown (`PEOPLE_STATS`, -1: none). */
  show(heads: boolean, society: boolean, stat: number): void {
    if (!heads && !society) this.dropPeople();
    this.headsOn = heads;
    this.societyOn = society;
    if (!heads) this.dropHeads();
    if (!society) this.dropSociety();
    else if (stat !== this.stat) this.sortPeople(stat);
  }

  private sortPeople(stat: number): void {
    this.stat = stat;
    this.levelOf = stat < 0 ? null : (resident) => {
      const crowd = this.ports.crowd();
      return crowd === null ? 0 : PEOPLE_STATS[stat]!.read(subjectOf(crowd.state, crowd.poses, resident, tickAt(crowd.crowdSeconds)));
    };
    this.societyTick = -1;
    this.readSociety();
  }

  /** The crowd is gone. */
  clear(): void {
    this.dropHeads();
    this.dropSociety();
    this.dropPeople();
  }

  private dropPeople(): void {
    this.people = null;
    this.peopleTick = -1;
  }

  private readPeople(state: CityState, tick: number): void {
    if (tick === this.peopleTick) return;
    this.peopleTick = tick;
    this.people = peopleByName(state);
  }

  private dropHeads(): void {
    this.heads = null;
    this.mind = null;
    this.weighed = null;
    this.sinceHeads = Infinity;
  }

  private dropSociety(): void {
    this.society = null;
    this.societyTick = -1;
    this.stat = -1;
    this.levelOf = null;
  }

  /** A frame of `wallDt` s with the eye at (x, z): words are made `LOOK_HZ` times a second, the city's numbers once a brain tick. */
  frame(x: number, z: number, wallDt: number): void {
    if (this.headsOn) {
      this.sinceHeads += wallDt;
      if (this.sinceHeads >= 1 / LOOK_HZ) this.readHeads(x, z);
    }
    if (this.societyOn) this.readSociety();
  }

  private readHeads(x: number, z: number): void {
    const crowd = this.ports.crowd();
    if (crowd === null) return;
    this.sinceHeads = 0;
    const { state, poses } = crowd;
    const tick = tickAt(crowd.crowdSeconds);
    this.readPeople(state, tick);
    const minds = this.ports.minds();
    const about = this.personAbout(state, poses);
    const count = this.findNearest(state, poses, x, z, HEADS_RANGE_M, about);
    this.heads = Array.from(this.near.subarray(0, count), (resident) => headOf(subjectOf(state, poses, resident, tick), minds?.thoughtNow(resident) ?? null));
    const needle = about < 0 || minds === null ? null : needleOn(minds, this.ports.needleStatus(), about);
    this.mind = this.otherMind(state, poses, tick) ?? (about < 0 ? null : mindOf(subjectOf(state, poses, about, tick), this.optionsOf(state, about), needle));
  }

  /** The panel of a cop or an animal the eye or the Auto camera is on; null for anybody else. */
  private otherMind(state: CityState, poses: CrowdPoses, tick: number): MindHud | null {
    const aimed = this.ports.aimed();
    if (aimed >= state.capacity) return state.dogs.isDog(aimed - state.capacity) ? dogMind(state, poses, aimed - state.capacity, tick) : null;
    if (aimed >= 0) return isAnimal(state, aimed) ? animalMind(subjectOf(state, poses, aimed, tick)) : null;
    const cop = this.ports.aimedCop();
    const cops = this.ports.cops();
    return cop < 0 || cops === null ? null : copMind(state, cops, cop, this.ports.copFile(cop));
  }

  private readSociety(): void {
    const crowd = this.ports.crowd();
    if (crowd === null) return;
    const tick = tickAt(crowd.crowdSeconds);
    if (tick === this.societyTick) return;
    this.societyTick = tick;
    this.readPeople(crowd.state, tick);
    const minds = this.ports.minds();
    const ranking = this.stat < 0 ? null : rankPeople(crowd.state, crowd.poses, tick, this.stat, RANKED_SHOWN);
    this.society = { ...societyReport(crowd.state, tick, minds === null ? null : needleReport(minds, this.ports.needleStatus())), ranking };
  }

  /** The people in view within `range` m of (x, z), but for `except`, nearest first, into `near`; how many. */
  private findNearest(state: CityState, poses: CrowdPoses, x: number, z: number, range: number, except = -1): number {
    const { near, nearGap } = this;
    let count = 0;
    for (let resident = 0; resident < poses.count; resident++) {
      if (poses.shown[resident] === 0 || resident === except) continue;
      const gap = (poses.x[resident]! - x) ** 2 + (poses.z[resident]! - z) ** 2;
      if (gap > range * range || (count === HEADS_SHOWN && gap >= nearGap[count - 1]!)) continue;
      if (!hasMind(state, resident) || !this.ports.seen(poses.x[resident]!, poses.z[resident]!)) continue;
      let into = count === HEADS_SHOWN ? count - 1 : count++;
      for (; into > 0 && nearGap[into - 1]! > gap; into--) {
        near[into] = near[into - 1]!;
        nearGap[into] = nearGap[into - 1]!;
      }
      near[into] = resident;
      nearGap[into] = gap;
    }
    return count;
  }

  /** Whose mind the panel shows: whoever is aimed at, else whoever stands beside the player on foot; -1 for nobody. */
  private personAbout(state: CityState, poses: CrowdPoses): number {
    const aimed = this.ports.aimed();
    if (aimed >= 0 && hasMind(state, aimed)) return aimed;
    if (!this.ports.foot(this.foot)) return -1;
    return this.findNearest(state, poses, this.foot.x, this.foot.z, BESIDE_M) > 0 ? this.near[0]! : -1;
  }

  private optionsOf(state: CityState, resident: number): readonly WeighedOption[] {
    const decisions = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount]!;
    if (this.weighed?.resident !== resident || this.weighed.decisions !== decisions) this.weighed = { resident, decisions, options: weighLastDecision(state, resident) };
    return this.weighed.options;
  }

  /** Where the labels of the people `ids` go on a `width` x `height` (px) view through `camera`: left and top each (`layHeads`). Asked by the labels themselves each frame they are on the page. */
  lay(ids: readonly number[], camera: THREE.Camera, width: number, height: number): Float32Array {
    const poses = this.ports.crowd()?.poses;
    const count = Math.min(ids.length, HEADS_SHOWN);
    for (let at = 0; at < count; at++) {
      const standing = poses !== undefined && this.ports.spot(ids[at]!, this.spot);
      this.points[at * 3] = this.spot.x;
      this.points[at * 3 + 1] = standing ? poses.feetY[ids[at]!]! + HEAD_TOP_M : NaN;
      this.points[at * 3 + 2] = this.spot.z;
    }
    this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    layHeads(this.clip.elements, this.points, count, width, height, this.spots);
    return this.spots;
  }
}
