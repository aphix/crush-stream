import { fillCellDoors } from "../ai/civilians/society-cells.ts";
import { CrewPose } from "../ai/civilians/city-transit.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { cellOf } from "../ai/civilians/society-custody.ts";
import { detAtan2, hypot2 } from "../kernel/physics-core.js";
import { DOING } from "../net/body-codec.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { cellOfHeld, type Cell, type CellSpot } from "../world/openworld/openworld-cells.ts";
import type { OpenWorldMap } from "../world/openworld/walk-graph.ts";
import type { OpenWorldPlayers } from "./openworld-players.ts";

/** Somebody who is not held keeps an open cell's door open within this far (m) of the cell: it never shuts on him in the doorway. */
const DOORWAY_M = 0.7;
/** The law sets a player down at the station's door when it is within this far (m) of it. */
const AT_DOOR_M = 4;
/** The officer comes from the stairs and goes back at this pace (m/s). Tuned by feel: 3 to 6 s to a cell. */
const OFFICER_PACE = 2.2;

/** Where a player is held: the cell, the spot in it he is set down on, and how long (s) the officer takes to its door. */
export type HeldIn = { index: number; x: number; y: number; z: number; yaw: number; officerAfter: number };

type Players = Pick<OpenWorldPlayers, "armsSeen" | "doing" | "doingAt" | "armsPlace">;

/** The police station's cells as every machine of a room has them: which doors stand open, whom the officer sees to, and which cell a player is put in. */
export class StationCells {
  readonly cells: readonly Cell[];
  /** 1 for each cell whose door stands open. */
  readonly open: Uint8Array;
  /** The cell this machine's own player is held in, -1 for none. */
  own = -1;
  /** The cell a player is held in, or still in once he is let out: the officer stands at its door. -1 for none. */
  attended = -1;
  private readonly was: Uint8Array;
  /** 1 for each cell another player of the room is held in. */
  private readonly others: Uint8Array;
  private readonly door: CellSpot;

  constructor(cells: readonly Cell[]) {
    this.cells = cells;
    this.open = new Uint8Array(cells.length);
    this.was = new Uint8Array(cells.length);
    this.others = new Uint8Array(cells.length);
    this.door = cells[0]!.way[0]!;
  }

  /** Once a frame: `foot` is this machine's player on foot (null: he is not), his height (m) with him. */
  frame(state: CityState, seconds: number, foot: { x: number; y?: number; z: number } | null, players: Players | null): void {
    this.was.set(this.open);
    fillCellDoors(state, this.cells, seconds, this.open);
    this.attended = this.own;
    if (foot !== null && this.own < 0) this.letOut(foot.x, foot.y ?? 0, foot.z);
    this.others.fill(0);
    if (players === null) return;
    for (let car = 0; car < MAX_CARS; car++) {
      if (players.armsSeen[car] === 0) continue;
      const place = players.armsPlace[car]!;
      const at = players.doingAt[car]!;
      if (players.doing[car] !== DOING.cell) this.letOut(place.x, place.y, place.z);
      else if (at < this.cells.length) {
        this.others[at] = 1;
        if (this.attended < 0) this.attended = at;
      }
    }
  }

  /** Nobody is shut in who is not held: the door of the cell he is in opens, and stays open while he is in its doorway. */
  private letOut(x: number, y: number, z: number): void {
    for (let at = 0; at < this.cells.length; at++) {
      const { box } = this.cells[at]!;
      const near = this.was[at] === 1 ? DOORWAY_M : 0;
      if (y > box.y1 || x < box.x0 - near || x > box.x1 + near || z < box.z0 - near || z > box.z1 + near) continue;
      this.open[at] = 1;
      const inside = x >= box.x0 && x <= box.x1 && z >= box.z0 && z <= box.z1;
      if (this.attended < 0 && inside) this.attended = at;
    }
  }

  /** The cell a player whom the law sets down at (x, z) is held in: the last one with nobody in it, since residents fill them from the first; null with somebody in every one, or when that is not at the station's door: he is let go there. */
  admit(state: CityState, seconds: number, x: number, z: number): HeldIn | null {
    if (hypot2(x - this.door.x, z - this.door.z) > AT_DOOR_M) return null;
    const taken = this.others.slice();
    const tick = tickAt(seconds);
    for (let resident = 0; resident < state.capacity; resident++) {
      const held = cellOf(state, resident, tick);
      const number = held < 0 ? -1 : cellOfHeld(held, taken.length);
      if (number >= 0) taken[number] = 1;
    }
    if (this.attended >= 0) taken[this.attended] = 1;
    const index = taken.lastIndexOf(0);
    if (index < 0) return null;
    const cell = this.cells[index]!;
    const spot = cell.way[cell.way.length - 1]!;
    return { index, x: spot.x, y: cell.floorY, z: spot.z, yaw: spot.yaw, officerAfter: cell.officerLength / OFFICER_PACE };
  }
}

/** The officer who sees to a held player: up the strip from the stairs to the cell's door, there until the player is out of the cell, and back. */
export class CellOfficer {
  private readonly pose = new CrewPose();
  private cell = -1;
  /** How far (m) along his way he is. */
  private gone = 0;

  /** Where he is `dt` seconds on, null while nobody needs him and he is off the floor. */
  step(cells: readonly Cell[], attended: number, dt: number): CrewPose | null {
    if (this.gone === 0) this.cell = attended;
    if (this.cell < 0) return null;
    const { officerWay, officerLength } = cells[this.cell]!;
    const going = attended === this.cell;
    const was = this.gone;
    this.gone = Math.max(0, Math.min(officerLength, was + (going ? OFFICER_PACE : -OFFICER_PACE) * dt));
    const { pose } = this;
    pose.speed = this.gone === was ? 0 : OFFICER_PACE;
    pose.walked += Math.abs(this.gone - was);
    if (this.gone === 0) return null;
    this.place(officerWay, going);
    return pose;
  }

  private place(way: readonly CellSpot[], going: boolean): void {
    const { pose } = this;
    let left = this.gone;
    for (let at = 1; at < way.length; at++) {
      const from = way[at - 1]!;
      const to = way[at]!;
      const metres = hypot2(to.x - from.x, to.z - from.z);
      if (left > metres && at < way.length - 1) {
        left -= metres;
        continue;
      }
      const share = Math.min(1, left / metres);
      pose.x = from.x + (to.x - from.x) * share;
      pose.z = from.z + (to.z - from.z) * share;
      pose.yaw = pose.speed === 0 ? to.yaw : detAtan2((going ? 1 : -1) * (to.x - from.x), (going ? 1 : -1) * (to.z - from.z));
      return;
    }
  }
}

/** The cells of `map`'s police station, null on a map without any. */
export function stationCells(map: OpenWorldMap): StationCells | null {
  const cells = map.places.find((place) => place.cells !== undefined)?.cells;
  return cells === undefined ? null : new StationCells(cells);
}
