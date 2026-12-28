import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GRAVE_FIELD } from "../ai/civilians/civilian-constants.ts";
import { digGrave, funeralEnd, graveRow } from "../ai/civilians/society-funerals.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { GRAVE_MAX, headstoneProps, MOURNER_SPOTS, MOURNER_WAY, mournerWay, mournerWays, stoneSpot } from "../world/openworld/graveyard.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { SECTOR } from "../world/openworld/walk-graph.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { freshCity } from "./openworld-street.test-util.ts";

const lots = layOutLots();
const plot = lots.places.find((place) => place.sector === SECTOR.burial)!;
/** Half of the widest mourner across her shoulders (m), with a hand to spare. */
const BODY_CLEAR = 0.45;
/** He walks at the stone for this many bursts of the keys (`pushToward`; three seconds), toward a spot this far (m) behind it. */
const PUSHES = 15;
const BEYOND_M = 4;
/** A car driven at a stone's back, from the rows nobody lies in yet, `RUN_UP_M` off (its middle; its nose is half of that): its speed (m/s, enough to cross the spot though a car with nobody at its wheel brakes itself to a stand in a few metres) and how long it is watched. */
const RUN_UP_M = 4.5;
const DRIVEN_MPS = 20;
const DRIVES_S = 1.5;
/** Where he waits meanwhile: this far (m) back along the row, out of the car's way. */
const ASIDE_M = 5;

describe("given the way of every mourner from the graveyard's gate to her spot at each of its graves", () => {
  // mutation: sed -i 's/^const MOURNER_ROWS = \[2.7, 3.3\]/const MOURNER_ROWS = [2.7, 3.8]/' src/game/world/openworld/graveyard.ts
  it("when the ground has all its stones, then she passes and stands clear of every one", () => {
    const ways = mournerWays(plot);
    const cos = Math.cos(plot.yaw);
    const sin = Math.sin(plot.yaw);
    const stones = headstoneProps(lots);
    expect(stones).toHaveLength(GRAVE_MAX);
    const gate = { x: plot.x + (plot.depth / 2) * cos, z: plot.z - (plot.depth / 2) * sin };
    /** How far (m) the straight walk from a to b stays from the box of the nearest stone. */
    const clear = (a: { x: number; z: number }, b: { x: number; z: number }): number => {
      let least = Infinity;
      for (let share = 0; share <= 1; share += 0.02) {
        for (const stone of stones) {
          const dx = a.x + (b.x - a.x) * share - stone.x;
          const dz = a.z + (b.z - a.z) * share - stone.z;
          least = Math.min(least, hypot2(Math.max(0, Math.abs(dx * cos - dz * sin) - stone.size[0] / 2), Math.max(0, Math.abs(dx * sin + dz * cos) - stone.size[2] / 2)));
        }
      }
      return least;
    };
    for (let grave = 0; grave < GRAVE_MAX; grave++) {
      for (let spot = 0; spot < MOURNER_SPOTS; spot++) {
        const way = mournerWay(grave, spot);
        const turn = { x: ways[way + MOURNER_WAY.turnX]!, z: ways[way + MOURNER_WAY.turnZ]! };
        const stands = { x: ways[way + MOURNER_WAY.x]!, z: ways[way + MOURNER_WAY.z]! };
        expect(Math.min(clear(gate, turn), clear(turn, stands)), `mourner ${spot} of grave ${grave}: from the nearest stone (m)`).toBeGreaterThan(BODY_CLEAR);
      }
    }
  });
});

describe("given the real engine in the open world, its player on foot before a free spot of the graveyard", () => {
  let rig: OnFootRig;
  const stone = { x: 0, z: 0, yaw: 0 };
  const state = () => rig.engine["openWorld"]["crowd"]!.state;
  beforeAll(async () => {
    rig = await OnFootRig.boot("#scene=openworld&seed=beef");
    freshCity(rig);
  });
  afterAll(() => rig.dispose());

  /** How far (m) past the stone's middle he comes with the keys held toward it from 1.2 m before it, as someone who looks at its face. */
  function walksPast(): number {
    const ahead = { x: Math.sin(stone.yaw), z: Math.cos(stone.yaw) };
    rig.standAt(stone.x - 1.2 * ahead.x, stone.z - 1.2 * ahead.z, stone.yaw);
    const beyond = { x: stone.x + BEYOND_M * ahead.x, z: stone.z + BEYOND_M * ahead.z };
    let most = -Infinity;
    for (let pushed = 0; pushed < PUSHES; pushed++) {
      if (rig.pushToward(beyond, 1)) break;
      const at = rig.torso();
      most = Math.max(most, (at.x - stone.x) * ahead.x + (at.z - stone.z) * ahead.z);
    }
    rig.engine["keys"].clear();
    return most;
  }

  /** How far (m) past the stone's middle his own car's middle comes, driven at its back. */
  function drivesPast(): number {
    const ahead = { x: -Math.sin(stone.yaw), z: -Math.cos(stone.yaw) };
    const toPath = Math.sign((plot.x - stone.x) * ahead.z - (plot.z - stone.z) * ahead.x);
    rig.standAt(stone.x - 2 * ahead.x + toPath * ASIDE_M * ahead.z, stone.z - 2 * ahead.z - toPath * ASIDE_M * ahead.x, stone.yaw);
    const car = rig.cars()[0]!;
    car.spawnFacing(stone.x - RUN_UP_M * ahead.x, stone.z - RUN_UP_M * ahead.z, stone.yaw + Math.PI, DRIVEN_MPS);
    let most = -Infinity;
    for (let t = 0; t < DRIVES_S; t += FRAME) {
      rig.engine.advance(FRAME, { frameDt: FRAME });
      most = Math.max(most, (car.group.position.x - stone.x) * ahead.x + (car.group.position.z - stone.z) * ahead.z);
    }
    return most;
  }

  // mutation: sed -i '/^    this.headstones?.update(crowd.state, tickAt(crowd.crowdSeconds));/d' src/game/engine/engine-openworld.ts
  it("when nobody lies there or the funeral is still on, then he and his car go over it; once the funeral is over, then the new stone stops both", () => {
    const grave = state().graveCount;
    expect(grave, "a spot nobody lies in, with two free rows behind it").toBeLessThan(GRAVE_MAX / 2);
    stoneSpot(plot, grave, stone);
    expect(walksPast(), "over the empty spot (m)").toBeGreaterThan(1);
    const tick = state().nextTick;
    digGrave(state(), 0, -100, 0, tick, 0);
    rig.run(FRAME);
    expect(walksPast(), "over the mound during the funeral (m)").toBeGreaterThan(1);
    expect(drivesPast(), "his car over it (m)").toBeGreaterThan(0);
    state().graves[graveRow(grave) + GRAVE_FIELD.funeralTick] = tick - (funeralEnd(tick) - tick) - 1;
    rig.run(FRAME);
    expect(walksPast(), "at the stone (m)").toBeLessThan(0);
    expect(drivesPast(), "his car at the stone (m)").toBeLessThan(0);
  });
});
