import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { FACADE_GLOW } from "../facades.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { CHEST, CHEST_HEIGHT, PACK, ROOM_LOOK, RoomPeople } from "../room-people.ts";
import { darkenRooms, lightRoom, tvsOf } from "../screens/tv-light.ts";
import { turnScreens } from "../screens/screen-atlas.ts";
import { lightingOf } from "./interior-light.ts";
import { RoomLights } from "./room-lights.ts";

const FRAME = 1 / FRAME_HZ;
const SOMEBODY = 0;
const { places } = layOutLots();
const home = places.find((place) => place.interior === "rowhome" && place.sofa !== undefined) ?? places.find((place) => place.interior === "rowhome")!;
/** Furnishings somebody sits or stands at. */
const STOOD_AT = new Set<string>(["chair", "stool", "sofa", "counter", "bed", "singleBed", "pew", "desk", "washer", "cardTable", "table"]);
const plan = planInterior(home);
const [cos, sin] = [Math.cos(home.yaw), Math.sin(home.yaw)];

/** The light and the share of it (0 to 1) in a packed number, as the shaders take them apart: it reaches them as a 32-bit float. */
function unpacked(sent: number): { light: number[]; share: number } {
  const packed = Math.trunc(Math.fround(sent));
  const level = (from: number): number => (((packed >> from) & (2 ** PACK.light - 1)) / (2 ** PACK.light - 1)) ** 2 * ROOM_LOOK.most;
  return { light: [0, 1, 2].map((part) => level(PACK.share + part * PACK.light)), share: (packed & (2 ** PACK.share - 1)) / (2 ** PACK.share - 1) };
}

/** One home of the city, built, and somebody in it: `at` puts her `x` m toward the street and `z` m across from its middle and says how she is lit. */
function stand(unlit = false) {
  const room = { plan, place: home, light: lightingOf(plan), halfDepth: home.depth / 2, halfWidth: home.width / 2, shellBuilt: true, unlit };
  const rooms = new RoomLights([room]);
  rooms.refresh();
  const people = new RoomPeople(1, { value: rooms });
  const at = (x: number, z: number, seconds = FRAME): ReturnType<typeof unpacked> => {
    CHEST.set([home.x + cos * x + sin * z, plan.floors[0]! + CHEST_HEIGHT, home.z - sin * x + cos * z]);
    people.begin(seconds);
    return unpacked(people.lightOf(SOMEBODY));
  };
  return { room, rooms, at };
}

const lamp = plan.furnishings.find(({ kind, level }) => kind === "lamp" && level === 0)!;
const [lampX, lampZ] = [plan.depth / 2 - lamp.deep, lamp.across];
const sum = (light: readonly number[]): number => light.reduce((all, part) => all + part, 0);

afterEach(() => {
  FACADE_GLOW.value = 0;
  darkenRooms(0);
});

describe("given somebody in a home at night", () => {
  it("when she stands under its lamp, then she is lit well; with the power gone hardly at all; and out in the street not by the room", () => {
    FACADE_GLOW.value = 1;
    const { light, share } = stand().at(lampX, lampZ);
    expect(share, "all of her light is the room's").toBe(1);
    expect(sum(light) / 3, "well lit").toBeGreaterThan(0.4);
    expect(sum(stand(true).at(lampX, lampZ).light), "without power").toBeLessThan(0.2 * sum(light));
    expect(stand().at(home.depth / 2 + 2, 0).share, "in the street").toBe(0);
  });

  it("when she goes out by the door and comes back, then the change takes a third of a second and not one frame", () => {
    FACADE_GLOW.value = 1;
    const { at } = stand();
    const [inside, outside] = [home.depth / 2 - 0.5, home.depth / 2 + 0.5];
    at(inside, 0);
    const shares = Array.from({ length: 30 }, () => at(outside, 0).share);
    expect(shares[0], "the first frame out").toBeGreaterThan(0.8);
    expect(shares[10], "a sixth of a second").toBeGreaterThan(0.2);
    expect(shares[10], "a sixth of a second").toBeLessThan(0.8);
    expect(shares[29], "half a second").toBe(0);
    expect(at(inside, 0).share, "the first frame in again").toBeLessThan(0.2);
  });

  it("when a green ball game is on, then she who sits before the TV is lit greener than by the lamps alone", () => {
    FACADE_GLOW.value = 1;
    turnScreens(1);
    const tv = tvsOf(plan)[0]!;
    const [x, z] = [tv.x + 2.5 * tv.wayX, tv.z + 2.5 * tv.wayZ];
    const green = ([red, middle]: readonly number[]): number => middle! / red!;
    const byLamps = stand().at(x, z).light;
    lightRoom(0, tv, home.x, home.z, cos, sin, CHANNEL.ball);
    expect(green(stand().at(x, z).light), "green to red").toBeGreaterThan(1.1 * green(byLamps));
  });
});

describe("given somebody by day in a home without power", () => {
  it("when she stands near its street window and then deep in the room, then she is lighter at the window", () => {
    const pane = plan.panes.find(({ level }) => level === 0)!;
    const [x, z] = [plan.depth / 2 - (pane.deep0 + pane.deep1) / 2, (pane.across0 + pane.across1) / 2];
    expect(sum(stand(true).at(x - 1, z).light)).toBeGreaterThan(1.5 * sum(stand(true).at(-1, 0).light));
  });
});

/** `place` as the interiors have it, built. */
function builtRoom(place: Place) {
  const own = planInterior(place);
  return { plan: own, place, light: lightingOf(own), halfDepth: place.depth / 2, halfWidth: place.width / 2, shellBuilt: true, unlit: false };
}

/** The chest of somebody on `level` of `room`, `deep` m from the street front and `across` from the middle, in the world. */
function chestIn({ plan: { depth, floors }, place }: ReturnType<typeof builtRoom>, level: number, deep: number, across: number): Float32Array {
  const [c, s] = [Math.cos(place.yaw), Math.sin(place.yaw)];
  const x = depth / 2 - deep;
  return Float32Array.of(place.x + c * x + s * across, floors[level]! + CHEST_HEIGHT, place.z - s * x + c * across);
}

describe("given somebody in a market at night", () => {
  it("when she stands under each of its lamps in turn, then all of her light is the room's there, however bright it is", () => {
    FACADE_GLOW.value = 1;
    const market = builtRoom(places.find((place) => place.interior === "market")!);
    const rooms = new RoomLights([market]);
    rooms.refresh();
    const lamps = market.plan.furnishings.filter(({ kind, level }) => kind === "lamp" && level === 0);
    expect(lamps.length, "lamps").toBeGreaterThan(3);
    for (const { deep, across } of lamps) {
      const people = new RoomPeople(1, { value: rooms });
      people.begin(FRAME);
      CHEST.set(chestIn(market, 0, deep, across));
      const { light, share } = unpacked(people.lightOf(SOMEBODY));
      expect(share, `the share under the lamp at ${deep}, ${across}`).toBe(1);
      expect(sum(light), `the light under it`).toBeGreaterThan(1);
    }
  });
});

describe("given a room of its own in the building of a shop or the church", () => {
  it.each(["parlor", "cards", "club", "shelter"] as const)("when somebody is at a seat or a counter of the %s, then that room lights her, and whoever is in the shop's own rooms is lit by the shop", (kind) => {
    const place = places.find(({ interior }) => interior === kind)!;
    const host = places.find((other) => other !== place && other.interior !== undefined && other.x === place.x && other.z === place.z);
    const [own, shop] = [builtRoom(place), host === undefined ? null : builtRoom(host)];
    const rooms = new RoomLights(shop === null ? [own] : [shop, own]);
    rooms.refresh();
    const stands = ({ plan: { furnishings } }: ReturnType<typeof builtRoom>) => furnishings.filter(({ kind: piece }) => STOOD_AT.has(piece));
    const right = (room: ReturnType<typeof builtRoom>, index: number): number[] => stands(room).map(({ level, deep, across }) => (rooms.roomAt(chestIn(room, level, deep, across)) === index ? 1 : 0));
    const inOwn = right(own, shop === null ? 0 : 1);
    expect(inOwn.length, "seats and counters in it").toBeGreaterThan(0);
    expect(inOwn, "each lit by its own room").not.toContain(0);
    if (shop === null) return;
    expect(right(shop, 0), "each of the shop's lit by the shop").not.toContain(0);
  });
});
