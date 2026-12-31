import { describe, expect, it } from "vitest";
import { DECISION_HZ, NEED } from "../ai/civilians/civilian-constants.ts";
import { takeSeat } from "../ai/civilians/civilian-plan.ts";
import { newCast } from "../ai/civilians/society-scenes.test-util.ts";
import { stageResident } from "../ai/civilians/society.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import type { WorldSong } from "../present/world-music.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { STAIR_ENDS } from "../world/openworld/walk-graph.ts";
import { PlaceMusic } from "./engine-openworld-music.ts";

const FRAME = 0.1;
const EYE = 1.6;
const city = buildOpenWorldMap(layOutLots());
const club = city.places.find((place) => place.interior === "club");
must(club?.stair, "the city has a club with a stair");
const { stair } = club;
const at = (end: keyof typeof STAIR_ENDS): number => stair[STAIR_ENDS[end]]!;
/** Away from the building, straight out of its street door. */
const out = Math.sign(at("streetZ") - at("roomZ"));

type Spot = readonly [x: number, y: number, z: number];
const FLOOR: Spot = [club.x, at("roomY") + EYE, club.z];
const DOOR: Spot = [at("streetX"), at("streetY") + EYE, at("streetZ")];
const street = (metres: number): Spot => [at("streetX"), at("streetY") + EYE, at("streetZ") + out * metres];

/** What somebody hears at `hour` who has stood at `spot` for a while, or gone by it at `speed` (m/s) along the street; `played`: with somebody at the decks; `power`: the pole of its block stands. */
function heardAt(spot: Spot, { hour = 23, speed = 0, played = true, power = true } = {}) {
  const { state, tick, resident } = newCast(hour, city);
  const place = city.places.findIndex(({ interior }) => interior === "club");
  if (played) {
    stageResident(state, resident, { place, home: 0, work: place, tick, dwell: 100, nextDecision: tick + 400, purpose: NEED.work });
    takeSeat(state, resident, place, NEED.work);
  }
  if (!power) state.power.poleStands(state.power.blockAt(state.index.placeX[place]!, state.index.placeZ[place]!), false);
  const music = new PlaceMusic(city);
  let song: WorldSong | null = null;
  for (let frame = -30; frame <= 0; frame++) song = music.hear(state, tick / DECISION_HZ + frame * FRAME, spot[0] + frame * FRAME * speed, spot[1], spot[2], FRAME);
  return song === null ? null : { ...song };
}

describe("given a speaker in the open air that plays in the evening", () => {
  const [x, , z] = street(200);
  const speaker = { place: 9000, name: "Block party", x, z, reach: 40, plays: (_: unknown, clock: number) => clock >= 100 };
  /** What is heard `metres` from it at second `clock`. */
  const heard = (metres: number, clock: number): WorldSong | null => {
    const music = new PlaceMusic(city, [speaker]);
    const { state } = newCast(18, city);
    let song: WorldSong | null = null;
    for (let frame = 0; frame < 10; frame++) song = music.hear(state, clock, x + metres, EYE, z, FRAME);
    return song === null ? null : { ...song };
  };

  it("when he walks away from it, then it grows quieter and duller until past its reach there is nothing, and before its time there is nothing beside it either", () => {
    const [beside, off] = [heard(2, 200), heard(30, 200)];
    must(beside, "beside it");
    must(off, "30 m off");
    expect(beside.place).toBe(9000);
    expect(beside.claim, "how much of the ear it takes beside it").toBe(1);
    expect(off.gain).toBeLessThan(beside.gain / 2);
    expect(off.cutoff).toBeLessThan(beside.cutoff / 4);
    expect(heard(41, 200), "past its reach").toBeNull();
    expect(heard(2, 50), "before its time").toBeNull();
  });
});

describe("given the club under the garage on a night it is open", () => {
  it("when he comes from the street down the stair to the dance floor, then it grows louder and clearer all the way: bass alone on the street, everything on the floor", () => {
    const half: Spot = [(DOOR[0] + at("roomX")) / 2, (at("streetY") + at("roomY")) / 2 + EYE, (DOOR[2] + at("roomZ")) / 2];
    const way = [street(10), street(3), DOOR, half, FLOOR].map((spot) => heardAt(spot));
    for (let step = 1; step < way.length; step++) {
      expect(way[step]!.gain, `louder at step ${step}`).toBeGreaterThan(way[step - 1]!.gain);
      expect(way[step]!.cutoff, `clearer at step ${step}`).toBeGreaterThan(way[step - 1]!.cutoff);
    }
    expect(way[0]!.cutoff, "10 m down the street (Hz)").toBeLessThan(200);
    expect(way.at(-1)!.cutoff, "on the floor (Hz)").toBeGreaterThan(15000);
  });

  it("when he stands in the garage over it, then no more than its bass comes through", () => {
    expect(heardAt([club.x, EYE, club.z])!.cutoff).toBeLessThan(300);
  });

  it("when he is 30 m off, or drives by, or it is noon, then his own music is left alone", () => {
    expect(heardAt(street(30)), "30 m off").toBeNull();
    expect(heardAt(street(5), { speed: 15 }), "at 15 m/s").toBeNull();
    expect(heardAt(FLOOR, { hour: 12 }), "at noon").toBeNull();
    expect(heardAt(street(5)), "standing there").not.toBeNull();
  });

  it("when nobody stands at its decks, or its block has no power, then it is silent, on the floor as on the street", () => {
    expect(heardAt(FLOOR, { power: false }), "in a power cut").toBeNull();
    expect(heardAt(FLOOR, { played: false }), "on the floor").toBeNull();
    expect(heardAt(street(3), { played: false }), "on the street").toBeNull();
  });
});
