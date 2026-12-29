import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OnFootCoffee } from "./engine-onfoot-coffee.ts";

/** His chest over the floor (m). */
const CHEST = 1.1;
/** The rooms whose counter sells nobody anything to eat or drink; a church's is its altar. */
const NO_FOOD = new Set(["office", "station", "school", "laundry", "barber", "garage", "church"]);

describe("given a counter that sells food or drink to the city's people", () => {
  // mutation: sed -i 's/^  club: \[.*$//' src/game/engine/engine-onfoot-coffee.ts
  it("when the player stands before the middle of it, then it has something for him too, on whatever floor it is", () => {
    const map = buildOpenWorldMap(layOutLots());
    const city = newCrowd(map, 60, 1);
    const coffee = new OnFootCoffee();
    const sold: Record<string, number> = {};
    for (const place of map.places) {
      if (place.counter === undefined || place.interior === undefined || NO_FOOD.has(place.interior)) continue;
      const [x, z, yaw, top] = place.counter;
      const gap = coffee.look({ city, isClosed: () => false } as never, new THREE.Vector3(x, top - 1 + CHEST, z), yaw!);
      expect(gap, `${place.name}: how far he is from its customers' line (m)`).toBeLessThan(0.1);
      expect(map.places[coffee.shop]!.name, "whose counter it is").toBe(place.name);
      sold[place.interior] = coffee.thing;
    }
    for (const [room, thing] of [["coffee", HELD.cup], ["bar", HELD.glass], ["store", HELD.sandwich], ["market", HELD.groceries], ["pizza", HELD.slice], ["club", HELD.bottle], ["parlor", HELD.tumbler], ["cards", HELD.tumbler]] as const) expect(sold[room], `over the counter of a ${room}`).toBe(thing);
  });
});
