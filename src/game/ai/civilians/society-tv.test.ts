import { describe, expect, it } from "vitest";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { HELD } from "../../world/openworld/held-items.ts";
import { PLACE_KIND, SEAT_STRIDE, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, NEED, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR } from "./civilian-constants.ts";
import { heldOf } from "./civilian-held.ts";
import type { CityState } from "./civilian-state.ts";
import { createCrowdPoses } from "./crowd-poses.ts";
import { canDriveAbout } from "./society-aboard.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { cityMap, newCast, societyMap } from "./society-scenes.test-util.ts";
import { placeIn, stageResident } from "./society.test-util.ts";
import { HomeTvs } from "./society-tv.ts";

const HOME = placeIn(societyMap, "Rowhome A1-1");
const NEXT_DOOR = placeIn(societyMap, "Rowhome A1-2");
const GAMES: readonly number[] = [CHANNEL.racer, CHANNEL.jumper];

/** A home of the city with rooms in it, and the one next to it. */
const [ROOMS, ROOMS_NEXT] = cityMap().places.flatMap((place, at) => (place.kind === PLACE_KIND.home && place.sofa !== undefined && place.studio !== true ? [at] : [])) as [number, number];

/** What `resident` is doing at `tick`, and the seat of `ROOMS` she is drawn in (-1: none). */
function seen(state: CityState, resident: number, tick: number): { code: number; seat: number; reading: ActivityReading } {
  const reading = new ActivityReading();
  readActivity(state, resident, tick / DECISION_HZ, reading);
  const seats = cityMap().places[ROOMS]!.seats!;
  const seat = Array.from({ length: seats.length / SEAT_STRIDE }, (_, at) => at).findIndex((at) => reading.placed && seats[at * SEAT_STRIDE] === reading.x && seats[at * SEAT_STRIDE + 1] === reading.z);
  return { code: reading.code, seat, reading };
}

/** Two people who rest at `home` from `hour` on for `stay` game hours, every other resident far from it; the sets of the city and the tick they came. */
function twoAtHome(hour: number, stay = 12, purpose: number = NEED.rest, home = HOME, away = NEXT_DOOR, map: OpenWorldMap = societyMap) {
  const cast = newCast(hour, map);
  const { state, resident, neighbour, tick } = cast;
  for (let other = state.cast.length; other < state.capacity; other++) stageResident(state, other, { place: away, tick, nextDecision: tick });
  for (const person of [resident, neighbour]) stageResident(state, person, { place: home, tick, nextDecision: tick + stay * TICKS_PER_GAME_HOUR, purpose });
  return { state, tick, tvs: new HomeTvs(state.index.placeCount), pair: [resident, neighbour] as const };
}

const twoInRooms = (hour: number, stay?: number, purpose?: number) => twoAtHome(hour, stay, purpose, ROOMS, ROOMS_NEXT, cityMap());

describe("given two people at home of an afternoon", () => {
  it("when they are up, then their TV is on, and the one next door, where nobody stays, is off", () => {
    const { state, tick, tvs } = twoAtHome(15);
    tvs.update(state, tick + 10);
    expect(tvs.channels[HOME]).not.toBe(CHANNEL.off);
    expect(tvs.channels[NEXT_DOOR]).toBe(CHANNEL.off);
  });

  it("when both have gone to bed, then it is off", () => {
    const { state, tick, tvs } = twoAtHome(15);
    tvs.update(state, tick + 10);
    tvs.update(state, tick + 9 * TICKS_PER_GAME_HOUR);
    expect(tvs.channels[HOME], "at midnight").toBe(CHANNEL.off);
  });

  it("when a machine that has watched all evening and one that has just joined look at the same moment, then both have the same on in every home", () => {
    const { state, tick, tvs } = twoAtHome(15);
    for (let at = 0; at < 4 * TICKS_PER_GAME_HOUR; at++) tvs.update(state, tick + at);
    const joined = new HomeTvs(state.index.placeCount);
    joined.update(state, tick + 4 * TICKS_PER_GAME_HOUR - 1);
    expect(joined.channels.join()).toBe(tvs.channels.join());
  });
});

describe("given two friends at a night of video games", () => {
  it("when any hour of it is looked at, then a video game is on, the same one all along", () => {
    const { state, tick, tvs } = twoAtHome(20, 6, PURPOSE.gamerNight);
    const seen = new Set<number>();
    for (let at = 0; at < 6 * TICKS_PER_GAME_HOUR; at += 7) {
      tvs.update(state, tick + at);
      seen.add(tvs.channels[HOME]!);
    }
    expect(seen.size, "different things on").toBe(1);
    expect(GAMES, "a game").toContain([...seen][0]);
  });
});

describe("given two people who sit down before the TV of a home", () => {
  it("when they are looked at, then each has a seat of the sofa, on the floor of the room and not out in the street, and one of them has the remote", () => {
    const { state, tick, pair } = twoInRooms(15);
    const [one, other] = pair.map((person) => seen(state, person, tick + 10));
    expect([one!.code, other!.code].join(), "what they do").toBe([ACTIVITY.watch, ACTIVITY.watch].join());
    expect([one!.seat, other!.seat].sort().join(), "their seats").toBe([...cityMap().places[ROOMS]!.sofa!].join());
    for (const { reading } of [one!, other!]) {
      expect(reading.abed, "indoors, not in the street's way").toBe(true);
      expect(reading.surfaceY - reading.floorY, "the seat over the floor (m)").toBeCloseTo(0.44, 2);
    }
    expect(pair.map((person) => heldOf(state, person, tick + 10)).filter((held) => held === HELD.remote), "remotes").toHaveLength(1);
  });

  it("when one of them goes out, then the other stays where she is, and takes the remote", () => {
    const { state, tick, pair } = twoInRooms(15);
    for (const [goes, stays] of [pair, [pair[1], pair[0]]] as const) {
      const before = seen(state, stays, tick + 10).seat;
      stageResident(state, goes, { place: ROOMS_NEXT, tick, nextDecision: tick });
      const after = seen(state, stays, tick + 11);
      expect(after.seat, "the seat of the one who stays").toBe(before);
      expect(heldOf(state, stays, tick + 11) !== HELD.none, "something in her hand").toBe(true);
      stageResident(state, goes, { place: ROOMS, tick, nextDecision: tick + 12 * TICKS_PER_GAME_HOUR, purpose: NEED.rest });
    }
  });

  it("when a crowd is in, then no two share a seat, and whoever finds none is not drawn", () => {
    const { state, tick, pair } = twoInRooms(15);
    const crowd = [...pair, ...Array.from({ length: 5 }, (_, at) => pair[1] + 1 + at)];
    for (const [at, person] of crowd.entries()) stageResident(state, person, { place: ROOMS, tick: tick + at, nextDecision: tick + 12 * TICKS_PER_GAME_HOUR, purpose: NEED.rest });
    const drawn = crowd.map((person) => seen(state, person, tick + 20)).filter(({ reading }) => reading.placed);
    expect(new Set(drawn.map(({ seat }) => seat)).size, "seats taken").toBe(drawn.length);
    expect(drawn.length, "people on the sofa").toBe(2);
  });
});

describe("given a child on the sofa when a grown-up comes in who would sit there", () => {
  it("when both are in, then the grown-up has the seat, though the child came first", () => {
    const { state, tick, pair } = twoInRooms(16);
    const [grown, child] = pair;
    stageResident(state, child, { place: ROOMS, tick, nextDecision: tick + 12 * TICKS_PER_GAME_HOUR, purpose: NEED.rest, home: ROOMS, age: 8 });
    stageResident(state, grown, { place: ROOMS, tick: tick + 5, nextDecision: tick + 12 * TICKS_PER_GAME_HOUR, purpose: NEED.rest, home: ROOMS, age: 40 });
    // Beds on the same side of the house: they would have the same side of the sofa.
    for (const [at, person] of pair.entries()) state.ints[person * RESIDENT_INT_STRIDE + RESIDENT_INT.bed] = 2 * at;
    expect(seen(state, child, tick + 2).seat, "alone, the child sits").toBeGreaterThanOrEqual(0);
    expect(seen(state, grown, tick + 10).seat, "the grown-up").toBeGreaterThanOrEqual(0);
    expect(seen(state, child, tick + 10).reading.placed, "the child on the same seat").toBe(false);
  });
});

describe("given somebody alone before her TV when a car about town wants a driver", () => {
  it("when no player is near enough to see her go, then she may take it, and with one near she may not; nor may she from her bed", () => {
    const { state, tick, pair } = twoInRooms(16);
    const [viewer] = pair;
    state.ints[viewer * RESIDENT_INT_STRIDE + RESIDENT_INT.flags] = 0;
    const poses = createCrowdPoses(state.capacity);
    poses.abed[viewer] = 1;
    poses.activity[viewer] = ACTIVITY.watch;
    const now = tick + 10;
    expect(canDriveAbout(state, viewer, poses, now, 60, () => false), "nobody near").toBe(true);
    expect(canDriveAbout(state, viewer, poses, now, 60, () => true), "a player in the room").toBe(false);
    poses.activity[viewer] = ACTIVITY.asleep;
    expect(canDriveAbout(state, viewer, poses, now, 60, () => false), "in bed").toBe(false);
  });

  it("when the only one at home is out at a wheel, then her TV is off", () => {
    const { state, tick, tvs, pair } = twoAtHome(16);
    const atWheel = new Uint8Array(state.capacity);
    atWheel[pair[0]] = 1;
    tvs.update(state, tick + 10, atWheel);
    expect(tvs.channels[HOME], "the other is still in").not.toBe(CHANNEL.off);
    atWheel[pair[1]] = 1;
    tvs.update(state, tick + 11, atWheel);
    expect(tvs.channels[HOME], "both out").toBe(CHANNEL.off);
  });
});

describe("given two at home of whom one is out at a wheel, though her row has her in", () => {
  it("when the TV and the one who is left are looked at, whichever of them it is, then a game is on just when she plays one", () => {
    const { state, tick, tvs, pair } = twoInRooms(17);
    const atWheel = new Uint8Array(state.capacity);
    for (let at = 10; at < 6 * TICKS_PER_GAME_HOUR; at += 25) {
      for (const [away, left] of [pair, [pair[1], pair[0]]] as const) {
        atWheel.fill(0);
        atWheel[away] = 1;
        const now = tick + at + (away === pair[0] ? 0 : 1);
        tvs.update(state, now, atWheel);
        const { code } = seen(state, left, now);
        if (code !== ACTIVITY.watch && code !== ACTIVITY.play) continue;
        expect(GAMES.includes(tvs.channels[ROOMS]!), "a game on the TV").toBe(code === ACTIVITY.play);
        expect(tvs.channels[ROOMS], "something on").not.toBe(CHANNEL.off);
      }
    }
  });
});

describe("given somebody before her TV", () => {
  it("when her block has no power, then the TV is off and she is not before it, and both come back with the light", () => {
    const { state, tick, tvs, pair } = twoInRooms(19);
    const { x, z } = state.map.places[ROOMS]!;
    const lit = (now: number): string => {
      tvs.update(state, now);
      return `${tvs.channels[ROOMS] !== CHANNEL.off} ${pair.some((person) => [ACTIVITY.watch, ACTIVITY.play].includes(seen(state, person, now).code as never))}`;
    };
    expect(lit(tick + 10), "TV on, somebody before it").toBe("true true");
    state.power.ints[state.power.blockAt(x, z)] = tick + 40;
    expect(lit(tick + 20), "without power").toBe("false false");
    expect(lit(tick + 40), "with the light back").toBe("true true");
  });
});

describe("given two dozen people who are up at home, each in a house of her own", () => {
  it("when it is seven in the morning, then few of them have the TV on, and at seven in the evening all do", () => {
    const homes = cityMap().places.flatMap((place, at) => (place.kind === PLACE_KIND.home && place.sofa !== undefined && place.studio !== true ? [at] : [])).slice(2, 26);
    const lit = (hour: number): number => {
      const { state, tick, tvs } = twoInRooms(hour);
      for (const [at, home] of homes.entries()) stageResident(state, state.capacity - 1 - at, { place: home, tick, nextDecision: tick + TICKS_PER_GAME_HOUR, purpose: NEED.social });
      tvs.update(state, tick + 10);
      return homes.filter((home) => tvs.channels[home] !== CHANNEL.off).length;
    };
    expect(lit(19), "in the evening").toBe(homes.length);
    expect(lit(7), "in the morning").toBeLessThan(homes.length / 2);
  });
});

describe("given a night of video games at a friend's", () => {
  it("when the two are looked at, then both play, a controller in each one's hands", () => {
    const { state, tick, pair } = twoInRooms(20, 6, PURPOSE.gamerNight);
    for (const person of pair) {
      expect(seen(state, person, tick + 10).code, "what he does").toBe(ACTIVITY.play);
      expect(heldOf(state, person, tick + 10), "what he holds").toBe(HELD.gamepad);
    }
  });
});
