import { beforeEach, describe, expect, it } from "vitest";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FLAG, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "../ai/civilians/civilian-events.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { stageResident } from "../ai/civilians/society.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { must } from "../kernel/must.test-util.ts";
import { DOING } from "../net/body-codec.ts";
import { harness, playerStrikes, runUntil, STATION_X } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { CELL_STAY_S, OnFootCell } from "./engine-onfoot-cell.ts";
import { CellOfficer, type StationCells, stationCells } from "./engine-openworld-cells.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";

const map = buildOpenWorldMap(layOutLots());
const HOME = map.places.findIndex((place) => place.interior === "rowhome" && place.doorNode >= 0);
/** Noon, and long after anybody held here has come in. */
const NOW_S = 100;
const FRAME_S = 1 / FRAME_HZ;
/** Another player of the room. */
const OTHER = 2;

/** A city whose first `count` free residents were taken in long ago. */
function cityHolding(count: number): CityState {
  const state = createCityState(5, map, 60);
  for (let at = 0; at < count; at++) {
    const one = state.cast.length + 3 + at;
    stageResident(state, one, { place: HOME, home: HOME, tick: 0, age: 30, flags: FLAG.criminal | FLAG.wanted, nextDecision: 2 * TICKS_PER_GAME_DAY });
    queueEvents(state, at, [EVENT_KIND.bust, one, at / DECISION_HZ]);
    applyReactionEvents(state, at + EVENT_LEAD_TICKS);
  }
  return state;
}

describe("given the police station's cells and players about in it", () => {
  let station: StationCells;
  let players: OpenWorldPlayers;
  const nobody = cityHolding(0);
  const middle = (cell: number): { x: number; y: number; z: number } => {
    const { box } = station.cells[cell]!;
    return { x: (box.x0 + box.x1) / 2, y: 0, z: (box.z0 + box.z1) / 2 };
  };
  /** Player `OTHER` stands at `spot` and does `doing` at `cell`. */
  function otherAt(spot: { x: number; y: number; z: number }, doing: number, cell = 0): void {
    players.armsSeen[OTHER] = 1;
    players.doing[OTHER] = doing;
    players.doingAt[OTHER] = cell;
    Object.assign(players.armsPlace[OTHER]!, spot);
  }

  beforeEach(() => {
    const found = stationCells(map);
    must(found, "the map has cells");
    station = found;
    players = new OpenWorldPlayers(60);
  });

  // mutation: sed -i 's/^      if (players.doing\[car\] !== DOING.cell) this.letOut/      if (at >= 0) this.letOut/' src/game/engine/engine-openworld-cells.ts
  it("when a player is held in a cell, then its door is shut for him on every machine; once he is held no more it opens, and it shuts behind him", () => {
    station.own = 1;
    station.frame(nobody, NOW_S, middle(1), players);
    expect([...station.open], "this machine's own player held").toEqual([0, 0, 0]);
    expect(station.attended, "the officer sees to him").toBe(1);
    station.own = -1;
    otherAt(middle(2), DOING.cell, 2);
    station.frame(nobody, NOW_S, null, players);
    expect([...station.open], "another held").toEqual([0, 0, 0]);
    expect(station.attended, "the officer sees to the other").toBe(2);

    otherAt(middle(2), DOING.none);
    station.frame(nobody, NOW_S, null, players);
    expect([...station.open], "let out").toEqual([0, 0, 1]);
    const { door, box } = station.cells[2]!;
    const doorway = { x: door.hingeX + 0.4 * door.closedX + 0.3 * door.openX, y: 0, z: door.hingeZ + 0.4 * door.closedZ + 0.3 * door.openZ };
    otherAt(doorway, DOING.none);
    station.frame(nobody, NOW_S, null, players);
    expect([...station.open], "in its doorway").toEqual([0, 0, 1]);
    otherAt({ x: doorway.x + 2 * door.openX, y: 0, z: doorway.z + 2 * door.openZ }, DOING.none);
    station.frame(nobody, NOW_S, null, players);
    expect([...station.open], "gone from it").toEqual([0, 0, 0]);
    otherAt({ ...middle(2), y: box.y1 + 1 }, DOING.none);
    station.frame(nobody, NOW_S, null, players);
    expect([...station.open], "somebody on a floor above it").toEqual([0, 0, 0]);
  });

  // mutation: sed -i 's/^    const index = taken.lastIndexOf(0);/    const index = 0;/' src/game/engine/engine-openworld-cells.ts
  it("when the law sets a player down at the station's door, then he is held in a cell nobody is in, inside its bars; anywhere else he is not held", () => {
    const door = station.cells[0]!.way[0]!;
    const held = station.admit(cityHolding(4), NOW_S, door.x, door.z);
    must(held, "held at the door");
    expect(held.index, "two in each of the first two cells").toBe(2);
    const { box } = station.cells[2]!;
    expect(held.x > box.x0 && held.x < box.x1 && held.z > box.z0 && held.z < box.z1, `set down at ${held.x.toFixed(1)}, ${held.z.toFixed(1)}`).toBe(true);
    expect(station.admit(nobody, NOW_S, door.x - 5, door.z), "five metres off").toBeNull();
  });

  // mutation: sed -i 's/^    if (index < 0) return null;/    if (index < 0) return this.admit(state, -1, x, z);/' src/game/engine/engine-openworld-cells.ts
  it("when there is somebody in every cell, residents or another player, then he is let go at the door and shares none", () => {
    const door = station.cells[0]!.way[0]!;
    expect(station.admit(cityHolding(5), NOW_S, door.x, door.z), "with five held").toBeNull();
    station.attended = 2;
    expect(station.admit(nobody, NOW_S, door.x, door.z)?.index, "another player in the last cell").toBe(1);
    expect(station.admit(cityHolding(4), NOW_S, door.x, door.z), "four held and that player").toBeNull();
  });

  // mutation: sed -i 's/^    this.roundsCar\[slot\] = 1;/    if (table.isPlayerSlot(slot)) { this.hooks.raise(0, slot); this.finishCustody(slot, cop, seconds); }/' src/game/ai/openworld-crime/arrests.ts
  it("when a patrol car has driven a player to the station, then where the law sets him down is at its door, and he is held in a cell", () => {
    const run = harness([40, 0, 0], { station: true, withCars: true });
    run.scene.setFoot(true, 65, 0, 1, 0, 0);
    const street = run.street!;
    street.homeCars = 3;
    street.leaseAt = { x: -300, z: 0, yaw: Math.PI / 2 };
    playerStrikes(run);
    runUntil(run, 240, () => run.footDelivered.length > 0);
    expect(run.footTaken.length, "control: a car took him").toBe(1);
    const set = run.footDelivered[0]!;
    const door = station.cells[0]!.way[0]!;
    expect(station.admit(nobody, NOW_S, door.x + set.x - STATION_X, door.z + set.z)?.index, "the cell he is held in").toBe(2);
  });

  // mutation: sed -i 's/^        this.others\[at\] = 1;$//' src/game/engine/engine-openworld-cells.ts
  it("when two players of the room are held already, then a third has the cell neither of them is in", () => {
    for (const [car, cell] of [[OTHER, 2], [OTHER + 1, 1]] as const) {
      players.armsSeen[car] = 1;
      players.doing[car] = DOING.cell;
      players.doingAt[car] = cell;
    }
    station.frame(nobody, NOW_S, null, players);
    const door = station.cells[0]!.way[0]!;
    expect(station.admit(nobody, NOW_S, door.x, door.z)?.index).toBe(0);
  });

  // mutation: sed -i 's/^      if (this.attended < 0 \&\& inside) this.attended = at;/      if (this.attended < 0 \&\& near === 0) this.attended = at;/' src/game/engine/engine-openworld-cells.ts
  it("when a player is let out and takes his time, then the officer sees to him until he is out of the cell, and to nobody once he stands in its doorway", () => {
    const { box, way, length, doorAt } = station.cells[2]!;
    const inside = { x: (box.x0 + box.x1) / 2, y: 0, z: (box.z0 + box.z1) / 2 };
    station.own = -1;
    for (let frame = 0; frame < FRAME_HZ; frame++) {
      station.frame(nobody, NOW_S + frame * FRAME_S, inside, null);
      expect(station.attended, `the cell seen to at frame ${frame}`).toBe(2);
    }
    const aisle = way[2]!;
    const last = way.at(-1)!;
    // 0.3 m outside its bars.
    const share = (length - doorAt + 0.3) / hypot2(aisle.x - last.x, aisle.z - last.z);
    const doorstep = { x: last.x + (aisle.x - last.x) * share, y: 0, z: last.z + (aisle.z - last.z) * share };
    station.frame(nobody, NOW_S + 1, doorstep, null);
    expect(station.attended, "with him on the doorstep").toBe(-1);
    expect(station.open[2], "the door while he is on it").toBe(1);
  });

  // mutation: sed -i 's/^    if (this.gone === 0) this.cell = attended;/    this.cell = attended;/' src/game/engine/engine-openworld-cells.ts
  it("when the officer is needed at one cell and then at another, then he walks to each door by the stairs and never jumps, and goes off when nobody needs him", () => {
    const officer = new CellOfficer();
    const { cells } = station;
    let last: { x: number; z: number } | null = null;
    let farthest = 0;
    /** `seconds` of the officer needed at `cell`; where he ends. */
    const walk = (cell: number, seconds: number) => {
      let at = null;
      for (let t = 0; t < seconds; t += FRAME_S) {
        at = officer.step(cells, cell, FRAME_S);
        if (at !== null && last !== null) farthest = Math.max(farthest, hypot2(at.x - last.x, at.z - last.z));
        last = at === null ? null : { x: at.x, z: at.z };
      }
      return at;
    };
    for (const cell of [0, 2]) {
      const at = walk(cell, 14);
      const to = cells[cell]!.officerWay.at(-1)!;
      must(at, `at cell ${cell}`);
      expect(hypot2(at.x - to.x, at.z - to.z), `from where he stands before cell ${cell} (m)`).toBeLessThan(0.01);
      expect(at.speed, "standing").toBe(0);
    }
    expect(farthest, "the most he moved in a frame (m)").toBeLessThan(0.05);
    expect(walk(-1, 14), "off the floor again").toBeNull();
  });
});

describe("given a player held in a cell whose officer takes 4 s to its door", () => {
  const held = { index: 1, x: 0, y: 0, z: 0, yaw: 0, officerAfter: 4 };
  /** When (s) he is let out, asking after `askAfter` s. */
  function letOutAfter(askAfter: number): number {
    const cell = new OnFootCell();
    cell.enter(held);
    for (let t = 0; t < 60; t += FRAME_S) {
      if (t >= askAfter) cell.ask();
      if (cell.served(FRAME_S)) return t;
    }
    return Infinity;
  }

  // mutation: sed -i 's/ && !(this.asked && this.isOfficerThere())) return false;/) return false;/' src/game/engine/engine-onfoot-cell.ts
  it("when he asks to be let out, then he is as soon as the officer is there; when he never asks, then at the end of his time", () => {
    expect(letOutAfter(0), "asked at once").toBeCloseTo(4, 1);
    expect(letOutAfter(5), "asked at 5 s").toBeCloseTo(5, 1);
    expect(letOutAfter(Infinity), "never asked").toBeCloseTo(CELL_STAY_S, 1);
  });
});
