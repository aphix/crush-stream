import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { citySeats, SEAT } from "../world/openworld/street-seats.ts";
import { SEATED_CHEST_HEIGHT } from "../ai/civilians/civilian-crowd-constants.ts";
import { OnFootCoffee } from "./engine-onfoot-coffee.ts";

/** His chest over the floor (m). */
const CHEST = 1.1;
/** The rooms whose counter sells nobody anything to eat or drink; a church's is its altar. */
const NO_FOOD = new Set(["office", "station", "school", "laundry", "barber", "garage", "church"]);

describe("given every seat of every room with a counter that sells food or drink", () => {
  it("when the player sits on it, then a stool at the counter is served by its own bar, and no other seat is served", () => {
    const map = buildOpenWorldMap(layOutLots());
    const people = { city: newCrowd(map, 60, 1), isClosed: () => false } as never;
    const coffee = new OnFootCoffee();
    const served: Record<string, number> = {};
    for (const place of map.places) {
      if (place.counter === undefined || place.interior === undefined || NO_FOOD.has(place.interior)) continue;
      const seats = citySeats([], [place]);
      for (let row = 0; row < seats.length; row += SEAT.FLOATS) {
        const top = seats[row + SEAT.top]!;
        const gap = coffee.look(people, new THREE.Vector3(seats[row + SEAT.hipX]!, top + SEATED_CHEST_HEIGHT, seats[row + SEAT.hipZ]!), seats[row + SEAT.yaw]!, 0);
        if (gap === Infinity) continue;
        expect(top - seats[row + SEAT.floor]!, `${place.name}: how high he sits (m), a stool's height`).toBeCloseTo(0.7, 2);
        expect(map.places[coffee.shop]!.name, "who serves him").toBe(place.name);
        served[place.name] = (served[place.name] ?? 0) + 1;
      }
    }
    expect(served["The Pit"], "The Pit's stools").toBe(5);
    expect(served["Mifflin Bar"], "Mifflin Bar's stools").toBe(8);
  });
});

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
      const gap = coffee.look({ city, isClosed: () => false, streetCounter: () => null } as never, new THREE.Vector3(x, top - 1 + CHEST, z), yaw!);
      expect(gap, `${place.name}: how far he is from its customers' line (m)`).toBeLessThan(0.1);
      expect(map.places[coffee.shop]!.name, "whose counter it is").toBe(place.name);
      sold[place.interior] = coffee.thing;
    }
    for (const [room, thing] of [["coffee", HELD.cup], ["bar", HELD.glass], ["store", HELD.sandwich], ["market", HELD.groceries], ["pizza", HELD.slice], ["club", HELD.bottle], ["parlor", HELD.tumbler], ["cards", HELD.tumbler]] as const) expect(sold[room], `over the counter of a ${room}`).toBe(thing);
  });

  it("when the block party's tables stand in the street, then he takes something else off them every step along, and where no table stands there is nothing", () => {
    const map = buildOpenWorldMap(layOutLots());
    const city = newCrowd(map, 60, 1);
    const coffee = new OnFootCoffee();
    let from = Infinity;
    const people = { city, isClosed: () => false, streetCounter: () => null, hasPartyFood: (_: number, z: number) => z >= from } as never;
    const rows = map.places.find((place) => place.handouts !== undefined)!.handouts!;
    const at = (z: number, facing = rows[2]!): number => coffee.look(people, new THREE.Vector3(rows[0]!, CHEST, z), facing);
    expect(at(3.8), "no table").toBe(Infinity);
    from = 3.8;
    expect(at(3), "before the one that is down").toBe(Infinity);
    expect(at(4.6), "before the one that stands").toBeLessThan(0.01);
    from = 0;
    const had: number[] = [];
    for (let z = 2.35; z <= 5.4; z += 0.4) {
      expect(at(z), `at z ${z.toFixed(2)}: how far he is from their edge's line (m)`).toBeLessThan(0.01);
      expect(coffee.service, "nobody serves").toBe("unattended");
      had.push(coffee.thing);
    }
    expect(new Set(had).size, "things to take").toBe(5);
    expect(at(3.8, rows[2]! + Math.PI), "his back to them").toBe(Infinity);
    expect(at(9), "farther up the street").toBe(Infinity);
  });

  it("when he stands at the ice cream truck's hatch, then it has a cone for him, handed over by its driver; two steps to the side, or turned away, it has nothing", () => {
    const map = buildOpenWorldMap(layOutLots());
    const city = newCrowd(map, 60, 1);
    const coffee = new OnFootCoffee();
    const street = { x: 10, z: -14, yaw: 0.4, top: 1.14, half: 0.45, clerk: 33 };
    const people = { city, isClosed: () => false, streetCounter: () => street } as never;
    const at = (along: number, facing = street.yaw): number => coffee.look(people, new THREE.Vector3(street.x + along * Math.cos(street.yaw), 1, street.z - along * Math.sin(street.yaw)), facing);
    expect(at(0.3), "before it: how far he is from its line (m)").toBeLessThan(0.01);
    expect(coffee.thing, "what it has").toBe(HELD.cone);
    expect([coffee.clerk, coffee.service], "who serves").toEqual([33, "open"]);
    expect(at(3), "3 m along the kerb").toBe(Infinity);
    expect(at(0, street.yaw + Math.PI), "his back to it").toBe(Infinity);
  });
});
