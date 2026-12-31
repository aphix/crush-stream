import { describe, expect, it } from "vitest";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, EVENT_TRIPLE, NEWS } from "../ai/civilians/civilian-constants.ts";
import { POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { NOBODY, playerOwner } from "../ai/civilians/dog-table.ts";
import { RUMOR, RUMOR_SLOTS } from "../ai/civilians/rumor-table.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { PLACE_KIND } from "../world/openworld/walk-graph.ts";
import type { Place } from "../world/openworld/walk-graph.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

const map = buildFixtureMap();
const FRAME = 1 / FRAME_HZ;
const EYE_X = 3;
/** A wreck closes a place for far longer than a test frame runs (ticks). */
const WRECKED_FOR_TICKS = 2 ** 30;
/** The run below lasts three crowd seconds: three game minutes. */
const GAME_MINUTES_IN_RUN = 3;

/** The director with signage ports that keep what they were asked: the places made from, each frame's eye and button state, and the signage disposed. */
class Harness {
  open = true;
  namesOn = false;
  made: (readonly Place[])[] = [];
  updates: { eyeX: number; namesOn: boolean; closed: Uint8Array | null }[] = [];
  disposed = 0;
  nights: number[] = [];
  darkAt: DarkAt[] = [];
  /** The pole west of the middle. */
  poleDown = false;
  /** The player at the wheel of any car, -1 for none. */
  driver = -1;
  readonly director = new OpenWorldDirector({
    ...idleOpenWorldPorts(),
    inOpenWorld: () => this.open,
    isClient: () => false,
    seed: () => 5,
    tier: () => POPULATION_TIER.phone,
    cars: () => [],
    driverOf: () => this.driver,
    now: () => 100,
    eye: (ray) => {
      ray.eyeX = EYE_X;
    },
    signsOn: () => this.namesOn,
    darken: (isDark) => void this.darkAt.push(isDark),
    forPoles: (note) => note(-1, 0, this.poleDown),
    makeSigns: (places) => {
      this.made.push(places);
      return {
        update: (eyeX, _eyeZ, namesOn, _sight, closed) => void this.updates.push({ eyeX, namesOn, closed }),
        setNight: (night) => void this.nights.push(night),
        dispose: () => void this.disposed++,
      };
    },
  });

  constructor(city = map) {
    this.director.startOpenWorld(city);
  }
}

describe("given the open world director in the open world", () => {
  it("when frames run, then the signage is made once from the map's places and each frame it gets the eye and whether the Track debug button is on", () => {
    const harness = new Harness();
    harness.director.frame(FRAME);
    harness.director.frame(FRAME);
    harness.namesOn = true;
    harness.director.frame(FRAME);
    expect(harness.made.length).toBe(1);
    expect(harness.made[0]).toBe(map.places);
    expect(harness.updates.map((update) => `${update.eyeX}:${update.namesOn}`).join(" ")).toBe(`${EYE_X}:false ${EYE_X}:false ${EYE_X}:true`);
    harness.director.stop();
  });

  it("when a place is wrecked, then the signage is handed it as shut, in a list of a byte for every place of the map, whatever else the director has", () => {
    const harness = new Harness();
    harness.director.frame(FRAME);
    const state = harness.director["crowd"]!.state;
    state.closedUntilTick[0] = WRECKED_FOR_TICKS;
    harness.director.frame(FRAME);
    const closed = harness.updates[harness.updates.length - 1]!.closed!;
    expect(closed.length).toBe(state.index.placeCount);
    expect(closed[0]).toBe(1);
    harness.director.stop();
  });

  it("when no place is wrecked, then the signage is handed some place as open, and wrecking that place flips exactly its byte", () => {
    const harness = new Harness();
    harness.director.frame(FRAME);
    harness.director.frame(FRAME);
    const before = Uint8Array.from(harness.updates[harness.updates.length - 1]!.closed!);
    const open = before.indexOf(0);
    expect(open, "a place is open").toBeGreaterThanOrEqual(0);
    harness.director["crowd"]!.state.closedUntilTick[open] = WRECKED_FOR_TICKS;
    harness.director.frame(FRAME);
    const after = harness.updates[harness.updates.length - 1]!.closed!;
    expect(after[open], "the wrecked place").toBe(1);
    for (let place = 0; place < before.length; place++) if (place !== open) expect(after[place], `place ${place} unchanged`).toBe(before[place]);
    harness.director.stop();
  });

  it("when the pole of the west half is knocked over, then its lights go out in that frame and the city is told once; when it stands again, they are on in that frame, though the city hears of it later", () => {
    const harness = new Harness({ ...map, streets: { x: [-map.halfX, 0, map.halfX], z: [-map.halfZ, map.halfZ] } });
    const run = (seconds: number): void => {
      for (let at = 0; at < seconds * FRAME_HZ; at++) {
        harness.director.step(FRAME);
        harness.director.frame(FRAME);
      }
    };
    run(1);
    const crowd = harness.director["crowd"]!;
    const told = (): string => Array.from(crowd.eventLog()).filter((kind, at) => at % EVENT_TRIPLE === 0 && (kind === EVENT_KIND.poleDown || kind === EVENT_KIND.poleUp)).join();
    harness.poleDown = true;
    harness.director.frame(FRAME);
    expect(harness.darkAt.at(-1)!(-1, 0), "dark in the west at once").toBe(true);
    run(EVENT_LEAD_TICKS / DECISION_HZ + 1);
    expect(told(), "what the city was told").toBe(`${EVENT_KIND.poleDown}`);
    expect(crowd.state.power.isPoleDown(0), "the city knows").toBe(true);
    expect(harness.darkAt.length, "changes of light").toBe(1);
    harness.poleDown = false;
    harness.director.frame(FRAME);
    expect(harness.darkAt.at(-1)!(-1, 0), "light in the west at once").toBe(false);
    run(EVENT_LEAD_TICKS / DECISION_HZ + 1);
    expect(told(), "what the city was told").toBe(`${EVENT_KIND.poleDown},${EVENT_KIND.poleUp}`);
    expect(crowd.state.power.isPoleDown(0), "the city knows").toBe(false);
    expect(harness.darkAt.length, "changes of light").toBe(2);
    harness.director.stop();
  });

  it("when a player's car knocks the pole over, then the city talks about him; when nobody's does, about somebody", () => {
    for (const [driver, about] of [[2, playerOwner(2)], [-1, NOBODY]] as const) {
      const harness = new Harness();
      harness.driver = driver;
      harness.director.frame(FRAME);
      harness.director.step(FRAME);
      harness.director.poleFell(7, -1, 0);
      for (let at = 0; at < (EVENT_LEAD_TICKS / DECISION_HZ + 1) * FRAME_HZ; at++) harness.director.step(FRAME);
      const { rumors } = harness.director["crowd"]!.state;
      const slot = Array.from({ length: RUMOR_SLOTS }, (_, at) => at).find((at) => rumors.get(at, RUMOR.news) === NEWS.cutPower);
      expect(slot, `with player ${driver} at the wheel, the story is told`).toBeDefined();
      expect(rumors.get(slot!, RUMOR.about), "about").toBe(about);
      harness.director.stop();
    }
  });

  it("when the west half loses its power, then its signs go out and its lamps are told once, its shops and eateries are shut and its homes stay open; when it is back, or the city is left, they are told again", () => {
    const harness = new Harness({ ...map, streets: { x: [-map.halfX, 0, map.halfX], z: [-map.halfZ, map.halfZ] } });
    harness.director.frame(FRAME);
    harness.director.frame(FRAME);
    const power = harness.director["crowd"]!.state.power;
    const signs = (): Uint8Array => harness.updates.at(-1)!.closed!;
    const before = Uint8Array.from(signs());
    const wasShut = map.places.map((_, place) => harness.director.isClosed(place));
    expect(harness.darkAt.length, "told while all have power").toBe(0);
    power.ints[0] = WRECKED_FOR_TICKS;
    harness.director.frame(FRAME);
    harness.director.frame(FRAME);
    expect(harness.darkAt.length, "told of the cut").toBe(1);
    expect([-1, 1].map((x) => harness.darkAt[0]!(x, 0)), "dark west and east of the middle").toEqual([true, false]);
    for (const [place, { x }] of map.places.entries()) expect(signs()[place], `the sign of place ${place} at x ${x}`).toBe(x < 0 ? 1 : before[place]);
    const west = map.places.flatMap(({ x, kind }, place) => (x < 0 ? [{ kind, place }] : []));
    const homes = west.filter(({ kind }) => kind === PLACE_KIND.home);
    const served = west.filter(({ kind }) => kind === PLACE_KIND.shop || kind === PLACE_KIND.food);
    expect(Math.min(homes.length, served.length), "control: homes, and shops or eateries, in the west").toBeGreaterThan(0);
    for (const { place } of homes) expect(harness.director.isClosed(place), `home ${place} is shut`).toBe(wasShut[place]);
    for (const { place } of served) expect(harness.director.isClosed(place), `shop ${place} is shut`).toBe(true);
    power.ints[0] = 0;
    harness.director.frame(FRAME);
    expect(harness.darkAt.length, "told of the light").toBe(2);
    expect(harness.darkAt[1]!(-1, 0), "dark in the west").toBe(false);
    power.ints[0] = WRECKED_FOR_TICKS;
    harness.director.frame(FRAME);
    harness.director.stop();
    expect(harness.darkAt.length, "told as the city is left").toBe(4);
    expect(harness.darkAt[3]!(-1, 0), "dark in the west after it").toBe(false);
  });

  it("when one block of the real city loses its power, then the signals at its four corners are out and no others, whichever block it is", () => {
    const city = buildOpenWorldMap(layOutLots());
    const { junctionX, junctionZ } = buildRoadNetwork(openWorldGeometry(LAYOUT));
    const harness = new Harness(city);
    harness.director.frame(FRAME);
    const { power } = harness.director["crowd"]!.state;
    for (let block = 0; block < power.blocks; block++) {
      power.ints.fill(0);
      power.ints[block] = WRECKED_FOR_TICKS;
      harness.director.frame(FRAME);
      const out = [...junctionX].flatMap((x, junction) => (harness.director["isCrossingDark"](x, junctionZ[junction]!) ? [{ x, z: junctionZ[junction]! }] : []));
      expect(out.length, `signals out with block ${block}`).toBe(4);
      const [x, z] = [out.reduce((sum, at) => sum + at.x, 0) / 4, out.reduce((sum, at) => sum + at.z, 0) / 4];
      expect(power.blockAt(x, z), `the block in the middle of them`).toBe(block);
    }
    harness.director.stop();
  });

  it("when the real city's windows are lit, then no two buildings share a window cell, so a deck or a coop on a roof leaves the home under it its own", () => {
    const city = buildOpenWorldMap(layOutLots());
    expect(city.places.filter(({ onRowhomeRoof }) => onRowhomeRoof).length, "control: places on roofs").toBeGreaterThan(0);
    const harness = new Harness(city);
    harness.director.frame(FRAME);
    const cells = [...harness.director["homeLights"]!["cells"]];
    expect(cells.length - new Set(cells).size, "buildings on another's cell").toBe(0);
    harness.director.stop();
  });

  it("when the course is left, then the signage is disposed, and it is made again on re-entering", () => {
    const harness = new Harness();
    harness.director.frame(FRAME);
    harness.open = false;
    harness.director.frame(FRAME);
    expect(harness.disposed).toBe(1);
    harness.open = true;
    harness.director.frame(FRAME);
    expect(harness.made.length).toBe(2);
    harness.director.stop();
    expect(harness.disposed).toBe(2);
  });

  it("when the clock runs and is set to midnight and to noon, then the signs are told the night once a game minute, never a frame, full at midnight and none at noon", () => {
    const harness = new Harness();
    for (let at = 0; at < GAME_MINUTES_IN_RUN * FRAME_HZ; at++) {
      harness.director.step(FRAME);
      harness.director.frame(FRAME);
    }
    expect(harness.nights.length, "a call a game minute (a crowd second), not a frame").toBeLessThanOrEqual(GAME_MINUTES_IN_RUN + 1);
    expect(harness.director.setHour(0), "midnight").toBe(true);
    expect(harness.nights[harness.nights.length - 1], "night at midnight").toBe(1);
    expect(harness.director.setHour(12), "noon").toBe(true);
    expect(harness.nights[harness.nights.length - 1], "night at noon").toBe(0);
    harness.director.stop();
  });
});
