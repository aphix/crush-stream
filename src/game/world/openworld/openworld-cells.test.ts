import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { interiorSolids, planInterior, type InteriorSolid } from "./interior-plan.ts";
import { cellAt } from "./openworld-cells.test-util.ts";
import { barsMet, type Cell, type CellSpot } from "./openworld-cells.ts";
import { layOutLots } from "./openworld-lots.ts";

const lots = layOutLots();
const station = lots.places.find((place) => place.cells !== undefined)!;
const cells: readonly Cell[] = station.cells!;
const solids: readonly InteriorSolid[] = interiorSolids(station, planInterior(station));
/** Half a person's breadth (m), and the heights of him a piece of furniture is met with. */
const BODY = 0.24;
const KNEE = 0.3;
const HEAD = 1.8;

const inTheWay = (x: number, z: number): InteriorSolid | undefined => solids.find((box) => box.y0 < HEAD && box.y1 > KNEE && x > box.x0 - BODY && x < box.x1 + BODY && z > box.z0 - BODY && z < box.z1 + BODY);

/** Every 10 cm of `way` from `from` m along it. */
function* along(way: readonly CellSpot[], from = 0): Generator<{ x: number; z: number }> {
  let gone = 0;
  for (let at = 1; at < way.length; at++) {
    const a = way[at - 1]!;
    const b = way[at]!;
    const metres = hypot2(b.x - a.x, b.z - a.z);
    for (let step = 0; step < metres; step += 0.1) if (gone + step >= from) yield { x: a.x + ((b.x - a.x) * step) / metres, z: a.z + ((b.z - a.z) * step) / metres };
    gone += metres;
  }
}

describe("given the police station and its holding cells", () => {
  // mutation: sed -i 's/^const AISLE_DEEP = 10.6;/const AISLE_DEEP = 9.4;/' src/game/world/openworld/openworld-cells.ts
  it("when the way into each cell and the officer's to its door are walked, then no wall, bar or furniture is in the way", () => {
    expect(cells.length, "cells").toBe(3);
    for (const [at, cell] of cells.entries()) {
      for (const [name, way] of [["in", cell.way], ["the officer's", cell.officerWay]] as const) {
        // The street wall's doorway and the stairs' are as wide as they are: only the room is asked about.
        for (const { x, z } of along(way, 0.6)) {
          const met = inTheWay(x, z);
          const isDoorway = name === "the officer's" && hypot2(x - way[1]!.x, z - way[1]!.z) < 1.1;
          if (!isDoorway) expect(met, `cell ${at}, the way ${name}, at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeUndefined();
        }
      }
    }
  });

  // mutation: sed -i 's/^const BEFORE_COT = 0.3;/const BEFORE_COT = -0.3;/' src/game/world/openworld/openworld-cells.ts
  it("when two are in a cell, then each stands, waits at the bars and paces clear of its furniture, sits and lies on a cot of her own, and all of it is inside the bars", () => {
    for (const cell of cells) {
      const [one, two] = cell.bunks;
      for (const bunk of cell.bunks) {
        for (const spot of [bunk.stand, bunk.bars, bunk.paceFrom, bunk.paceTo]) expect(inTheWay(spot.x, spot.z), `standing at ${spot.x.toFixed(2)}, ${spot.z.toFixed(2)}`).toBeUndefined();
        for (const spot of [bunk.stand, bunk.sit, bunk.lie, bunk.bars, bunk.paceFrom, bunk.paceTo]) expect(cellAt(cells, spot.x, spot.z), "the cell she is in").toBe(cells.indexOf(cell));
        for (const spot of [bunk.sit, bunk.lie]) {
          const under = solids.find((box) => box.y1 <= cell.cotTop + 0.01 && box.y1 > cell.floorY + 0.2 && spot.x > box.x0 && spot.x < box.x1 && spot.z > box.z0 && spot.z < box.z1);
          expect(under?.y1, "the top of the cot under her").toBeCloseTo(cell.cotTop, 5);
        }
      }
      expect(hypot2(one.lie.x - two.lie.x, one.lie.z - two.lie.z), "between the two who lie (m)").toBeGreaterThan(1.5);
    }
  });

  // mutation: sed -i 's/^    if (near <= far) met = near > 0 ? near : far;/    if (near > far) met = near;/' src/game/world/openworld/openworld-cells.ts
  it("when something flies at a cell or out of it, then its bars stop it; past it or over the house, nothing does", () => {
    const cell = cells[1]!;
    const { hingeX, hingeZ, openX, openZ, closedX, closedZ } = cell.door;
    const middle = { x: hingeX + closedX * 0.4, z: hingeZ + closedZ * 0.4 };
    const ray = (back: number, up: number, turn: 1 | -1) => ({ eyeX: middle.x + openX * back, eyeY: up, eyeZ: middle.z + openZ * back, dirX: -turn * openX, dirY: 0, dirZ: -turn * openZ });
    expect(barsMet(cells, ray(4, 1.4, 1), 50), "from the room into the cell (m)").toBeCloseTo(4, 3);
    expect(barsMet(cells, ray(4, 1.4, -1), 50), "from the room to the street").toBe(50);
    expect(barsMet(cells, ray(4, 20, 1), 50), "over the house").toBe(50);
    expect(barsMet(cells, ray(4, 1.4, 1), 3), "short of them").toBe(3);
    expect(barsMet(cells, ray(-1, 1.4, -1), 50), "from a metre inside, out at the door").toBeCloseTo(1, 3);
  });
});
