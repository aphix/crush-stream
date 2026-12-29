import { afterEach, describe, expect, it } from "vitest";
import { MOVED } from "../net/moved-props.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { makeWorld, type World } from "../world/race-world.test-util.ts";
import { armSolids, staticTop } from "../world/surfaces.ts";

afterEach(() => {
  setGround(null);
  armSolids(null);
});

/** The host's open world with one car, far from everything, and a bench, a lamp and a bin off their spots; what its engine is told of what is mended. */
function knockedOver() {
  const w = makeWorld();
  w.race.enter(false, true);
  w.race.showLobby(OPENWORLD_ID);
  w.race["host"].setCarCount(1);
  w.live()[0]!.spawnFacing(5000, 5000, 0, 0);
  const things = [PREFAB.bench, PREFAB.acornLamp, PREFAB.litterBin].map((prefab) => w.race.props.findIndex((prop) => prop.prefab === prefab)) as [number, number, number];
  for (const index of things) w.race["fell"](index);
  const told: string[] = [];
  w.onMend = (index, swing) => void told.push(`${index} ${swing === null ? "gone" : swing ? "swings" : "stands"}`);
  return { w, things, told };
}

/** Which of `things` a reset leaves off their spots, 1 for each. */
function leftDown(w: World, things: readonly number[]): string {
  w.race.mendAll();
  const left = things.map((index) => (w.race.propKnocked(index) ? 1 : 0)).join("");
  for (const index of things) if (!w.race.propKnocked(index)) w.race["fell"](index);
  return left;
}

describe("given a bench, a lamp and a bin off their spots in the host's open world", () => {
  // mutation: sed -i 's/^    this.host.mendProp(i, swing);/    void swing;/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^      if (solids.rasterShort) solids.rasterBuilt = false;/      void 0;/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^      solids.fellPost(slot, true);/      void 0;/' src/game/engine/engine-race-field.ts
  it("when one is mended, then it alone stands, solid and in the way again, and the guests are to be told", () => {
    const { w, things, told } = knockedOver();
    const [bench, lamp, bin] = things;
    const { x, z } = w.race.props[lamp]!;
    const solids = w.race["solids"];
    const top = (): number => staticTop(solids, x - 0.1, x + 0.1, z - 0.1, z + 0.1);
    expect(w.race.courseObstacles()!.blocked(x, z), "control: in the way while broken").toBe(false);
    solids.rasterBuilt = false;
    const without = top();
    const serial = w.race.propsSerial;
    w.race.mend(lamp);
    expect(things.map((index) => w.race.propKnocked(index)), "off their spots").toEqual([true, false, true]);
    expect(w.race.courseObstacles()!.blocked(x, z), "in the way").toBe(true);
    expect(top(), "the height nothing solid reaches there (m), against that while it was broken").toBeGreaterThan(without + 3);
    expect(w.race.propsSerial, "news for the guests").toBeGreaterThan(serial);
    expect(told.join(), "its engine").toBe(`${lamp} swings`);
    w.race.mend(lamp);
    expect(told.length, "one that stands is not mended again").toBe(1);
    expect([bench, bin].every((index) => w.race.canStand(index)), "the others can stand").toBe(true);
  });

  // mutation: sed -i 's/ + CAR_CLEAR) return true;/ + CAR_CLEAR) return false;/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^    for (const car of this.host.live()) {/    for (const car of this.host.live().slice(1)) {/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/ || y > c.top || y + CAR_TALL < c.base) continue;/) continue;/' src/game/engine/engine-race-field.ts
  it("when the room is reset while a car stands on one's spot, then that one stays down, and stands once the car is off it or on another floor", () => {
    const { w, things } = knockedOver();
    const car = w.live()[0]!;
    for (const [at, index] of things.entries()) {
      const { x, z } = w.race.props[index]!;
      car.spawnFacing(x, z, 0, 0);
      expect(leftDown(w, things)[at], `thing ${at} under the car`).toBe("1");
      car.group.position.y += 6;
      expect(leftDown(w, things)[at], `thing ${at}, the car a floor up`).toBe("0");
      car.spawnFacing(x + 9, z, 0, 0);
      expect(leftDown(w, things)[at], `thing ${at}, the car 9 m off`).toBe("0");
    }
  });

  // mutation: sed -i 's/ || this.host.someoneAt((x, y, z, lies) => inTheWay(c, x, y, z, lies))));/));/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/ < (lies ? DOLL_SPAN : STANDS_CLEAR)/ < STANDS_CLEAR/' src/game/present/ragdoll-props.ts
  // mutation: sed -i 's/ \&\& y > c.base - STANDS_CLEAR \&\& y < c.top + DOLL_SPAN;/;/' src/game/present/ragdoll-props.ts
  it("when the room is reset while somebody is on one's spot, then that one stays down: a man standing at half a meter, one lying at a meter, and neither from a roof", () => {
    const { w, things } = knockedOver();
    const lamp = things[1];
    const { x, y, z } = w.race.props[lamp]!;
    const leaves = (away: number, up: number, lies: boolean): string => {
      w.people = [{ x: x + away, y: y + up, z, lies }];
      return leftDown(w, things);
    };
    expect(leaves(0.5, 1.1, false), "he stands at it").toBe("010");
    expect(leaves(1, 1.1, false), "he stands a meter off").toBe("000");
    expect(leaves(1, 0.3, true), "he lies a meter off").toBe("010");
    expect(leaves(0.5, 12, false), "he is on a roof over it").toBe("000");
  });

  // mutation: sed -i 's/^    return (row >= 0 \&\& this.moved.who\[row\]! < MAX_CARS) || this.host.hooked(i);/    return row >= 0 || this.host.hooked(i);/' src/game/engine/engine-race-field.ts
  it("when the room is reset with the bin in a player's hands and a hook on the bench, then both stay as they are, and a bin that only lies somewhere stands and has no row", () => {
    const { w, things } = knockedOver();
    const [bench, , bin] = things;
    const { moved } = w.race;
    const row = moved.add(bin);
    moved.who[row] = 2;
    w.hooked.add(bench);
    expect(leftDown(w, things), "left down").toBe("101");
    expect(moved.heldBy(2), "the row of the bin in his hands").toBe(row);
    moved.who[row] = MOVED.rest;
    expect(leftDown(w, things), "left down once he let go").toBe("100");
    expect(moved.count, "rows").toBe(0);
  });

  // mutation: sed -i 's/^    return PREFABS\[prefab\].foot \* Math.max(sx, sz);$/    return this.colliders.find((c) => c.index === i)!.r + 0 * (sx + sz + String(prefab).length);/' src/game/engine/engine-race-field.ts
  it("when somebody asks how far a thing reaches, then every piece of it stands within that: a café set's chairs as well as its table", () => {
    const { w } = knockedOver();
    const asked = new Set<PrefabId>();
    for (const { index, prefab, x, z, hx, hz } of w.race["colliders"]) {
      if (prefab === null || !([PREFAB.cafeSet, PREFAB.bench, PREFAB.bikeRack, PREFAB.streetSign, PREFAB.acornLamp] as PrefabId[]).includes(prefab)) continue;
      asked.add(prefab);
      const spot = w.race.props[index]!;
      expect(hypot2(x - spot.x, z - spot.z) + Math.min(hx, hz), `${prefab} ${index}: a piece's far side from its middle (m)`).toBeLessThan(w.race.reachOf(index) + 0.05);
    }
    expect(asked.size, "kinds asked about").toBe(5);
  });

  // mutation: sed -i 's/^    this.repairs\[i\] = this.repairs\[i\]! | TAKEN_AWAY;/    void 0;/' src/game/engine/engine-race-field.ts
  // mutation: sed -i 's/^    this.dropRow(i);$/    void 0;/' src/game/engine/engine-race-field.ts
  it("when all are taken away and the room is reset, then their rows are gone at once and all stand", () => {
    const { w, things, told } = knockedOver();
    w.race.moved.add(things[2]);
    for (const index of things) w.race.takeAway(index);
    expect(w.race.moved.count, "rows").toBe(0);
    expect(things.map((index) => w.race["repairs"][index]), "said of each: taken away").toEqual([1, 1, 1]);
    w.race.mendAll();
    expect(things.some((index) => w.race.propKnocked(index)), "off its spot").toBe(false);
    expect(told.join(), "its engine").toBe([...things.map((index) => `${index} gone`), ...[...things].sort((a, b) => a - b).map((index) => `${index} swings`)].join());
    expect(things.map((index) => w.race["repairs"][index]), "said of each: mended once").toEqual([2, 2, 2]);
  });
});
