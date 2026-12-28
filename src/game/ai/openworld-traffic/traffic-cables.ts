import { hypot2 } from "../../kernel/physics-core.js";
import { CABLE_ROW, MAX_TETHERS } from "../../kernel/constants.ts";
import type { TrafficPorts } from "./traffic-ports.ts";

/** A cable whose ends have both stayed within this far (m) of where they were for this long (s) lies where it is: drivers tied to each other roll back and forth on it, a car that is towed goes on. */
const LIES_M = 3;
const LIES_SECONDS = 4;
/** With somebody of the traffic at the wheel of a car on it, it lies there for good only after longer (s) than a full red: he may be waiting at a light with his load. */
const STAYS_DRIVEN_SECONDS = 50;
/** What of a cable hangs higher than this (m) over the road is in nobody's way. */
const LOW_M = 2.5;
/** An end that was nowhere yet. */
const NOWHERE = 1e9;

/** The hook's cables as the traffic's drivers see them: from where to where each runs over the road, on which cars it is, and whether it lies there or something is towed by it. Allocates nothing after construction. */
export class TrafficCables {
  count = 0;
  /** Per cable: the two ends' cars (-1: none) and places (m), the part that hangs high left out. */
  readonly car = new Int16Array(2 * MAX_TETHERS);
  readonly x = new Float64Array(2 * MAX_TETHERS);
  readonly z = new Float64Array(2 * MAX_TETHERS);
  private readonly rows = new Float64Array(MAX_TETHERS * CABLE_ROW);
  private readonly restX = new Float64Array(2 * MAX_TETHERS).fill(NOWHERE);
  private readonly restZ = new Float64Array(2 * MAX_TETHERS).fill(NOWHERE);
  /** Per cable: the crowd second from which on both its ends stayed where they are. */
  private readonly restsFrom = new Float64Array(MAX_TETHERS);
  /** Per cable: 1 while it lies where it is, and 1 once it does for good. */
  private readonly lies = new Uint8Array(MAX_TETHERS);
  private readonly stays = new Uint8Array(MAX_TETHERS);

  /** The cables as they are at crowd second `seconds`; `drivers` knows whom the traffic drives. */
  read(ports: Pick<TrafficPorts, "cables" | "groundAt">, seconds: number, drivers: { isDriven(id: number, seconds: number): boolean }): void {
    const count = ports.cables(this.rows);
    for (let cable = 0; cable < count; cable++) {
      this.readOne(ports, cable, seconds);
      const isDriven = drivers.isDriven(this.car[2 * cable]!, seconds) || drivers.isDriven(this.car[2 * cable + 1]!, seconds);
      const rested = seconds - this.restsFrom[cable]!;
      this.lies[cable] = rested >= LIES_SECONDS ? 1 : 0;
      this.stays[cable] = rested >= (isDriven ? STAYS_DRIVEN_SECONDS : LIES_SECONDS) ? 1 : 0;
    }
    for (let cable = count; cable < this.count; cable++) this.restX[2 * cable] = NOWHERE;
    this.count = count;
  }

  private readOne(ports: Pick<TrafficPorts, "groundAt">, cable: number, seconds: number): void {
    const { rows, restX, restZ } = this;
    const row = cable * CABLE_ROW;
    for (let end = 0; end < 2; end++) {
      const at = 2 * cable + end;
      this.car[at] = rows[row + 4 * end]!;
      this.x[at] = rows[row + 4 * end + 1]!;
      this.z[at] = rows[row + 4 * end + 3]!;
      if (hypot2(this.x[at]! - restX[at]!, this.z[at]! - restZ[at]!) <= LIES_M) continue;
      for (let both = 2 * cable; both < 2 * cable + 2; both++) {
        restX[both] = rows[row + 4 * (both & 1) + 1]!;
        restZ[both] = rows[row + 4 * (both & 1) + 3]!;
      }
      this.restsFrom[cable] = seconds;
    }
    this.cutHigh(ports, cable, 0);
    this.cutHigh(ports, cable, 1);
  }

  /** Moves end `end` of the cable, where it hangs over `LOW_M`, down along it to where it comes that low; one that is high at both ends is nowhere. */
  private cutHigh(ports: Pick<TrafficPorts, "groundAt">, cable: number, end: number): void {
    const { rows } = this;
    const from = cable * CABLE_ROW + 4 * end;
    const to = cable * CABLE_ROW + 4 * (1 - end);
    const height = rows[from + 2]! - ports.groundAt(rows[from + 1]!, rows[from + 3]!);
    if (height <= LOW_M) return;
    const other = rows[to + 2]! - ports.groundAt(rows[to + 1]!, rows[to + 3]!);
    if (other >= LOW_M) {
      this.x[2 * cable + end] = NOWHERE;
      this.z[2 * cable + end] = NOWHERE;
      return;
    }
    const share = (height - LOW_M) / (height - other);
    this.x[2 * cable + end] = rows[from + 1]! + (rows[to + 1]! - rows[from + 1]!) * share;
    this.z[2 * cable + end] = rows[from + 3]! + (rows[to + 3]! - rows[from + 3]!) * share;
  }

  /** Whether cable `cable` lies where it is, on no car `self`: one a driver has on his own car is not in his way. */
  liesFor(cable: number, self: number): boolean {
    return this.lies[cable] === 1 && this.car[2 * cable] !== self && this.car[2 * cable + 1] !== self;
  }

  /** Whether a cable ties cars `a` and `b` to each other. */
  ties(a: number, b: number): boolean {
    for (let cable = 0; cable < this.count; cable++) {
      const from = this.car[2 * cable];
      const to = this.car[2 * cable + 1];
      if ((from === a && to === b) || (from === b && to === a)) return true;
    }
    return false;
  }

  /** Whether a cable is on car `id`. */
  holds(id: number): boolean {
    for (let at = 0; at < 2 * this.count; at++) if (this.car[at] === id) return true;
    return false;
  }

  /** Whether car `id` is on a cable and every cable on it lies: it is where it is for now, though it rolls to and fro. */
  holdsNow(id: number): boolean {
    return this.allOn(id, this.lies);
  }

  /** Whether car `id` is on a cable and every cable on it lies there for good: so does the car, whoever sits in it and whatever he tries. */
  holdsForGood(id: number): boolean {
    return this.allOn(id, this.stays);
  }

  private allOn(id: number, flags: Uint8Array): boolean {
    let held = false;
    for (let at = 0; at < 2 * this.count; at++) {
      if (this.car[at] !== id) continue;
      if (flags[at >> 1] === 0) return false;
      held = true;
    }
    return held;
  }

  /** The first cable that lies within `reach` m of (x, z) and is not on car `self`; -1 when none does. */
  lyingNear(x: number, z: number, reach: number, self: number): number {
    for (let cable = 0; cable < this.count; cable++) {
      if (!this.liesFor(cable, self)) continue;
      const fromX = this.x[2 * cable]!;
      const fromZ = this.z[2 * cable]!;
      const dx = this.x[2 * cable + 1]! - fromX;
      const dz = this.z[2 * cable + 1]! - fromZ;
      const square = dx * dx + dz * dz;
      const share = square === 0 ? 0 : Math.max(0, Math.min(1, ((x - fromX) * dx + (z - fromZ) * dz) / square));
      if (hypot2(fromX + dx * share - x, fromZ + dz * share - z) <= reach) return cable;
    }
    return -1;
  }
}
