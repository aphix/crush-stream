import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { backFrontages, DOOR, STOOP } from "../../world/openworld/openworld-facade-solids.ts";
import { PLACE_KIND, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import type { PathFinder } from "../civilians/walk-path.ts";
import type { CaseTable } from "./case-table.ts";
import type { OffenceSource, Spot } from "./offence-source.ts";
import { BACK_CLEAR, COP_SIGHT, COPS_PER_CASE, DANGER_RADIUS, DANGER_WEIGHT, FLEE_GAP_CAP, FLEE_KEEP_GAP, FLEE_MIN_LEG, FLEE_REACH, FLEE_REACHED, FLEE_TRAVEL_WEIGHT, FOOT_COP_COUNT, HIDE_LEAD, HOME_CLEAR } from "./crime-constants.ts";
import type { FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";

/** Half a runner's width (m). */
const BODY = 0.3;

/** Where a suspect runs: to a hiding place they reach well before the cops (an alley, an open bar, their own door), by streets the cops are not on; with none such, to the street corner farthest from the cops. */
export class Flight {
  private readonly map: OpenWorldMap;
  private readonly walkers: FootWalkers;
  private readonly finder: PathFinder;
  private readonly table: CaseTable;
  private readonly danger: Float32Array;
  private readonly source: Pick<OffenceSource, "homeNode" | "isOpen">;
  private readonly alleys: ReadonlySet<number>;
  private readonly hideNodes: Int32Array;
  /** The bars: each one's place in the map and its door. */
  private readonly barPlaces: Int32Array;
  private readonly barNodes: Int32Array;
  /** By the node at a house's front door: the top of its back steps, for a house with a back door and a clear way from there to the walk graph. */
  private readonly backSteps = new Map<number, Readonly<Spot>>();

  private readonly cops: Pick<FootCops, "onStreet">;

  constructor(map: OpenWorldMap, walkers: FootWalkers, finder: PathFinder, table: CaseTable, source: Pick<OffenceSource, "homeNode" | "isOpen">, cops: Pick<FootCops, "onStreet">) {
    this.map = map;
    this.cops = cops;
    this.walkers = walkers;
    this.finder = finder;
    this.table = table;
    this.danger = new Float32Array(map.graph.nodeX.length);
    const hides: number[] = [];
    for (const place of map.places) if (place.kind === PLACE_KIND.hide && place.doorNode >= 0) hides.push(place.doorNode);
    this.hideNodes = Int32Array.from(hides);
    this.alleys = new Set(hides);
    this.source = source;
    const bars: number[] = [];
    for (let place = 0; place < map.places.length; place++) if (map.places[place]!.interior === "bar" && map.places[place]!.doorNode >= 0) bars.push(place);
    this.barPlaces = Int32Array.from(bars);
    this.barNodes = Int32Array.from(bars, (place) => map.places[place]!.doorNode);
    for (const place of map.places) {
      if (place.backDoor !== true || place.doorNode < 0) continue;
      const steps = this.clearSteps(backFrontages([place])[0]);
      if (steps !== null) this.backSteps.set(place.doorNode, steps);
    }
  }

  /** The top of the steps at back wall `back`, null where the straight way from there to the nearest node in the clear leaves the steps by their side or crosses a building. */
  private clearSteps(back: { x: number; z: number; yaw: number } | undefined): Spot | null {
    if (back === undefined) return null;
    const cos = detCos(back.yaw);
    const sin = detSin(back.yaw);
    const x = back.x + (cos * STOOP.landing) / 2 + sin * DOOR.across;
    const z = back.z - (sin * STOOP.landing) / 2 + cos * DOOR.across;
    const node = this.walkers.nearestSeenNode(x, z);
    const dx = this.map.graph.nodeX[node]! - x;
    const dz = this.map.graph.nodeZ[node]! - z;
    const out = dx * cos - dz * sin;
    const aside = Math.abs(dx * sin + dz * cos) * (STOOP.run - STOOP.landing / 2);
    return out > 0 && aside <= out * (STOOP.width / 2 - BODY) && this.walkers.straightClear(x, z, x + dx, z + dz) ? { x, z } : null;
  }

  /** Where one who goes in at the front door at `node` comes out at the back: the top of the steps there; undefined for a house with no way out behind. */
  backStepsOf(node: number): Readonly<Spot> | undefined {
    return this.backSteps.get(node);
  }

  /** Whether no cop on the street, whatever case he is on, stands within `BACK_CLEAR` m of the back steps `steps`. */
  isBackClear(steps: Readonly<Spot>): boolean {
    return !this.isCopWithin(BACK_CLEAR, steps.x, steps.z);
  }

  /** Whether any cop on the street stands within `reach` m of (x, z). */
  private isCopWithin(reach: number, x: number, z: number): boolean {
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) if (this.cops.onStreet(cop) && hypot2(this.walkers.x[cop]! - x, this.walkers.z[cop]! - z) <= reach) return true;
    return false;
  }

  /** Whether the door at `node` is an alley's, which hides whoever is in it from no cop who looks. */
  isAlley(node: number): boolean {
    return this.alleys.has(node);
  }

  /** Plans the run of the suspect in subject slot `slot` of case `caseIndex` and records the hiding place it ends at (-1: none). A suspect with no hiding place to run for keeps running for the corner they chose until they reach it or a cop comes near it, so a replan does not turn them round. False when no route exists. */
  plan(caseIndex: number, slot: number, seconds: number): boolean {
    const walker = FOOT_COP_COUNT + slot;
    const x = this.walkers.x[walker]!;
    const z = this.walkers.z[walker]!;
    this.fillDanger(caseIndex);
    if (this.table.brokeOut[slot] === 1) this.fearCopsInSight(x, z);
    const home = this.homeAhead(slot);
    const hide = home >= 0 ? home : this.hideAhead(caseIndex, slot, seconds, x, z);
    this.table.hideNode[slot] = hide;
    return this.walkers.plan(walker, this.finder, hide >= 0 ? hide : this.corner(caseIndex, slot, x, z), this.danger, DANGER_WEIGHT);
  }

  /** The distance (m) from (x, z) to the nearest cop of the case, `Infinity` with none. */
  copGap(caseIndex: number, x: number, z: number): number {
    let nearest = Infinity;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = this.table.copAt(caseIndex, index);
      if (cop < 0) continue;
      nearest = Math.min(nearest, hypot2(this.walkers.x[cop]! - x, this.walkers.z[cop]! - z));
    }
    return nearest;
  }

  /** Each node's fear: 1 at a cop of the case, falling to 0 at `DANGER_RADIUS`. */
  private fillDanger(caseIndex: number): void {
    const { nodeX, nodeZ } = this.map.graph;
    for (let node = 0; node < nodeX.length; node++) this.danger[node] = Math.max(0, 1 - this.copGap(caseIndex, nodeX[node]!, nodeZ[node]!) / DANGER_RADIUS);
  }

  /** She who broke out keeps away from every cop she can see from (x, z), whatever case he is on. */
  private fearCopsInSight(x: number, z: number): void {
    const { nodeX, nodeZ } = this.map.graph;
    const { walkers, danger } = this;
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) {
      const copX = walkers.x[cop]!;
      const copZ = walkers.z[cop]!;
      if (!this.cops.onStreet(cop) || hypot2(copX - x, copZ - z) > COP_SIGHT) continue;
      for (let node = 0; node < nodeX.length; node++) danger[node] = Math.max(danger[node]!, 1 - hypot2(copX - nodeX[node]!, copZ - nodeZ[node]!) / DANGER_RADIUS);
    }
  }

  /** The door of the home of suspect `slot`, who broke out of a wrecked police car, unless the cops saw her go in there or any stands by it; -1 for anybody else. */
  private homeAhead(slot: number): number {
    if (this.table.brokeOut[slot] === 0) return -1;
    const home = this.source.homeNode(this.table.resident[slot]!);
    if (home < 0 || home === this.table.spoiltNode[slot]) return -1;
    const { nodeX, nodeZ } = this.map.graph;
    return this.isCopWithin(HOME_CLEAR, nodeX[home]!, nodeZ[home]!) ? -1 : home;
  }

  /** The nearest hiding place's door that suspect `slot` reaches `HIDE_LEAD` m ahead of the nearest cop: an alley's, a bar's that is open, her own; not the one the cops have seen her make for. -1 with none. */
  private hideAhead(caseIndex: number, slot: number, seconds: number, x: number, z: number): number {
    const { nodeX, nodeZ } = this.map.graph;
    const alleys = this.hideNodes.length;
    const bars = this.barNodes.length;
    let best = -1;
    let bestGap = Infinity;
    for (let at = 0; at <= alleys + bars; at++) {
      const node = at < alleys ? this.hideNodes[at]! : at < alleys + bars ? this.barNodes[at - alleys]! : this.source.homeNode(this.table.resident[slot]!);
      if (node < 0 || node === this.table.spoiltNode[slot]) continue;
      const own = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (own >= bestGap || own + HIDE_LEAD > this.copGap(caseIndex, nodeX[node]!, nodeZ[node]!)) continue;
      if (at >= alleys && at < alleys + bars && !this.source.isOpen(this.barPlaces[at - alleys]!, seconds)) continue;
      bestGap = own;
      best = node;
    }
    return best;
  }

  /** The corner suspect `slot` runs for: the one kept from before while it is not reached and no cop is near it, else a new `farCorner`. */
  private corner(caseIndex: number, slot: number, x: number, z: number): number {
    const { nodeX, nodeZ } = this.map.graph;
    const kept = this.table.fleeNode[slot]!;
    if (kept >= 0 && hypot2(nodeX[kept]! - x, nodeZ[kept]! - z) > FLEE_REACHED && this.copGap(caseIndex, nodeX[kept]!, nodeZ[kept]!) >= FLEE_KEEP_GAP) return kept;
    this.table.fleeNode[slot] = this.farCorner(caseIndex, x, z);
    return this.table.fleeNode[slot]!;
  }

  /** The node within `FLEE_REACH` m that is farthest from the cops, a metre of travel costing `FLEE_TRAVEL_WEIGHT` m of lead. */
  private farCorner(caseIndex: number, x: number, z: number): number {
    const { nodeX, nodeZ, edgeStart } = this.map.graph;
    let best = this.walkers.nearestNode(x, z);
    let bestScore = -Infinity;
    for (let node = 0; node < nodeX.length; node++) {
      const travel = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (travel > FLEE_REACH || travel < FLEE_MIN_LEG || edgeStart[node + 1]! - edgeStart[node]! < 2) continue;
      const score = Math.min(FLEE_GAP_CAP, this.copGap(caseIndex, nodeX[node]!, nodeZ[node]!)) - FLEE_TRAVEL_WEIGHT * travel;
      if (score <= bestScore) continue;
      bestScore = score;
      best = node;
    }
    return best;
  }
}
