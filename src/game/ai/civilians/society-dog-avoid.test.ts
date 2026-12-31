import { describe, expect, it } from "vitest";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, PURPOSE, RESIDENT_INT, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { legPose } from "./civilian-leg.ts";
import { LookRay, type Meeting, placeMet } from "./civilian-look.ts";
import { computeTick } from "./civilian-tick.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { DOG, NOBODY, STREET } from "./dog-table.ts";
import { DEED, TEMPER, temperOf } from "./dog-temper.ts";
import { createCityState } from "./society.ts";
import { steerClear } from "./society-dog-avoid.ts";
import { intAt } from "./society.test-util.ts";

const map = buildOpenWorldMap(layOutLots());
/** As far off (m) as the stray is set, and how far (rad) off the way she walks: within what she looks out for. */
const AWAY = 14;
const ASKEW = [0.6, -0.6, 0.5, -0.5] as const;

/** Whether a house stands between (x, z) and (toX, toZ). */
function isHidden(x: number, z: number, toX: number, toZ: number): boolean {
  const ray = new LookRay();
  const out: Meeting = { index: -1, along: Infinity };
  Object.assign(ray, { eyeX: x, eyeY: 1, eyeZ: z, dirX: (toX - x) / AWAY, dirY: 0, dirZ: (toZ - z) / AWAY });
  return placeMet(map, ray, AWAY, out, true).along < AWAY;
}

/** Every moment of a city's first two days at which somebody careful walks a dog that goes for others, straight on and with a spot of the street and one behind a house `AWAY` m from her: with a stray at the one and at the other, whether she takes another way. */
function meetings(seed: number): { open: boolean; hidden: boolean }[] {
  const state = createCityState(seed, map, 300);
  const { dogs } = state;
  const found: { open: boolean; hidden: boolean }[] = [];
  for (let tick = 0; tick < 2 * TICKS_PER_GAME_DAY && found.length < 12; tick++) {
    computeTick(state, tick);
    const stray = Array.from({ length: dogs.capacity }, (_, dog) => dog).find((dog) => dogs.isWell(dog) && dogs.get(dog, DOG.owner) === STREET);
    if (stray === undefined) continue;
    for (let dog = 0; dog < dogs.capacity; dog++) {
      const walker = dogs.get(dog, DOG.out);
      if (dog === stray || !dogs.isWell(dog) || walker === NOBODY || temperOf(dogs.get(dog, DOG.coat)) !== TEMPER.barker || traitOf(state, walker, TRAIT.discipline) < 0.45) continue;
      if (intAt(state, walker, RESIDENT_INT.legPurpose) !== PURPOSE.walkDog || dogs.get(dog, DOG.deedUntil) > tick - 80 || !legPose(state, walker, tick / DECISION_HZ, state.pose)) continue;
      const { x, z, dirX, dirZ } = state.pose;
      const ahead = { x: x + dirX * AWAY, z: z + dirZ * AWAY };
      const behind = ASKEW.map((turn) => ({ x: x + (dirX * detCos(turn) + dirZ * detSin(turn)) * AWAY, z: z + (dirZ * detCos(turn) - dirX * detSin(turn)) * AWAY })).find((spot) => isHidden(x, z, spot.x, spot.z));
      if (behind === undefined || isHidden(x, z, ahead.x, ahead.z)) continue;
      const kept = [state.ints.slice(), state.floats.slice(), state.pathNodes.slice(), state.pathDistance.slice(), dogs.ints.slice()] as const;
      const turnsFrom = (spot: { x: number; z: number }): boolean => {
        for (const [xField, zField] of [[DOG.fromX, DOG.fromZ], [DOG.toX, DOG.toZ]] as const) {
          dogs.set(stray, xField, Math.round(spot.x * CENTIMETRES_PER_METRE));
          dogs.set(stray, zField, Math.round(spot.z * CENTIMETRES_PER_METRE));
        }
        legPose(state, walker, tick / DECISION_HZ, state.pose);
        const turned = steerClear(state, dog, walker, tick);
        expect(dogs.get(dog, DOG.deed) === DEED.steered && dogs.get(dog, DOG.deedUntil) > tick, "its row says so").toBe(turned);
        state.ints.set(kept[0]);
        state.floats.set(kept[1]);
        state.pathNodes.set(kept[2]);
        state.pathDistance.set(kept[3]);
        dogs.ints.set(kept[4]);
        return turned;
      };
      found.push({ open: turnsFrom(ahead), hidden: turnsFrom(behind) });
    }
  }
  return found;
}

describe("given somebody careful out with a dog that goes for others", () => {
  it("when a stray is 14 m ahead in the street, then she takes another way wherever there is one; behind a house as near by, she does not know of it and walks on", () => {
    const found = [5, 11, 178].flatMap(meetings);
    expect(found.length, "moments tried").toBeGreaterThan(5);
    expect(found.filter((one) => one.open).length, "times she turned off for the one in the street").toBeGreaterThan(0);
    expect(found.filter((one) => one.hidden).length, "times she turned off for the one behind a house").toBe(0);
  });
});
