import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { colliderGap, placeProps, propColliders } from "../../world/placements.ts";
import { openWorldCourse } from "../../world/openworld/openworld-course.ts";
import { drawnHalf, STOOP } from "../../world/openworld/openworld-facade-solids.ts";
import { type OpenWorldMap, type Place, PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { Track } from "../../world/track.ts";
import { parseTrack } from "../../world/track-schema.ts";
import { PathFinder } from "../civilians/walk-path.ts";
import { CaseTable, SUBJECT_MODE } from "./case-table.ts";
import { BACK_CLEAR, FOOT_COP_COUNT, SEARCH_SECONDS, SLIP_SECONDS } from "./crime-constants.ts";
import { digestOf, footX, type Harness, harness, LINE_NODES, lineCity, NODE_SPACING, runFor, runUntil, STEP_SECONDS } from "./crime-fixture.test-util.ts";
import { Flight } from "./flight.ts";
import { FootWalkers } from "./foot-walkers.ts";
import type { LineOfSight, Spot } from "./offence-source.ts";
import { realMap } from "./real-map.test-util.ts";
import { WILL } from "./suspect-will.ts";

/** Somebody the police see go in at her own front door slips out by the back one, where there is a way out behind the house. */

const SUSPECT = 1;
const WALKER = FOOT_COP_COUNT;
const HOME = 9;
const HOME_X = HOME * NODE_SPACING;
const ALLEY_Z = 25;
/** The terrace's front wall and its middle (m, z): its back steps are as far from the front door as the city's. */
const FRONT_Z = 6;
const HOUSE_Z = 10.5;
const HOUSE_DEPTH = 8;
/** A cop who stands here is in the alley, by the back steps. */
const BY_THE_STEPS = { x: HOME_X + 3, z: ALLEY_Z };

/** The line city's street with an alley behind it, joined at both ends, whose corners stand `aside` m along from the street's: between them a closed terrace, the suspect's house in it with a back door. */
function terrace(aside = 0): OpenWorldMap {
  const line = lineCity();
  const street = line.graph;
  const nodes = 2 * LINE_NODES;
  const nodeX = Float32Array.from({ length: nodes }, (_, node) => (node % LINE_NODES) * NODE_SPACING + (node < LINE_NODES ? 0 : aside));
  const nodeZ = Float32Array.from({ length: nodes }, (_, node) => (node < LINE_NODES ? 0 : ALLEY_Z));
  const edgeStart = new Int32Array(nodes + 1);
  const edgeTo: number[] = [];
  for (let node = 0; node < nodes; node++) {
    const across = node % LINE_NODES === 0 || node % LINE_NODES === LINE_NODES - 1 ? [(node + LINE_NODES) % nodes] : [];
    for (const to of [node - 1, node + 1]) if (to >= 0 && to < nodes && Math.floor(to / LINE_NODES) === Math.floor(node / LINE_NODES)) edgeTo.push(to);
    edgeTo.push(...across);
    edgeStart[node + 1] = edgeTo.length;
  }
  const edgeLength = Float32Array.from(edgeTo, (to, edge) => {
    const from = edgeStart.findIndex((start) => start > edge) - 1;
    return hypot2(nodeX[to]! - nodeX[from]!, nodeZ[to]! - nodeZ[from]!);
  });
  const house: Place = { ...line.places[0]!, kind: PLACE_KIND.home, name: "Rowhome", interior: "rowhome", doorNode: HOME, doorX: HOME_X, doorZ: 0, yaw: Math.PI / 2, x: HOME_X, z: HOUSE_Z, depth: HOUSE_DEPTH, backDoor: true };
  return { ...line, graph: { ...street, nodeX, nodeZ, edgeStart, edgeTo: Int32Array.from(edgeTo), edgeLength, edgeCrossing: new Uint8Array(edgeTo.length) }, places: [...line.places, house] };
}

/** Nobody sees from the street into the alley: the terrace is closed but for its two ends. */
const overTheRoofs: LineOfSight = (_ax, az, _bx, bz) => Math.max(az, bz) <= FRONT_Z || Math.min(az, bz) > HOUSE_Z;

/** She runs home from x = 60, the cop 25 m behind her with his eyes on her, the others at the west end. */
function chasedHome(map = terrace(), sight = overTheRoofs, authority = true): Harness {
  const run = harness([35, 0, 0], { map, sight, authority });
  run.offences.x[SUSPECT] = 60;
  run.offences.wills[SUSPECT] = WILL.runs;
  run.offences.homes[SUSPECT] = HOME;
  run.offences.commitCrime(SUSPECT);
  return run;
}

const modeOf = (run: Harness): number => run.scene.foot.table.mode[0]!;
const isInside = (run: Harness): boolean => modeOf(run) === SUBJECT_MODE.hidden;
const footZ = (run: Harness, walker: number): number => run.scene.foot.walkers.z[walker]!;

/** Until she is in at her own front door before his eyes. */
function untilInside(run: Harness): void {
  runUntil(run, 20, () => isInside(run));
  expect(isInside(run), "control: she is in").toBe(true);
  expect(footX(run, WALKER), "at her own door (m)").toBeCloseTo(HOME_X, 1);
}

describe("given somebody chased home, the cop's eyes on her as she gets to her door, in a house with a back door", () => {
  // mutation: sed -i 's/^      if (steps !== undefined \&\& this.flight.isBackClear(steps)) {/      if (steps === null) {/' src/game/ai/openworld-crime/suspects.ts
  // mutation: sed -i 's/^export const SLIP_SECONDS = 5;/export const SLIP_SECONDS = 0;/' src/game/ai/openworld-crime/crime-constants.ts
  it("when she goes in, then nobody sees her for five seconds, she comes out on the back steps with no cop near, runs on through the alley, and he is still on the street", () => {
    const run = chasedHome();
    untilInside(run);
    const wentIn = run.now;
    runFor(run, STEP_SECONDS);
    while (isInside(run) && run.now < wentIn + SEARCH_SECONDS) {
      expect(run.poses.shown[SUSPECT], `her figure ${(run.now - wentIn).toFixed(1)} s after`).toBe(0);
      runFor(run, STEP_SECONDS);
    }
    expect(run.now - wentIn, "how long she was inside (s)").toBeCloseTo(SLIP_SECONDS, 0);
    expect(modeOf(run)).toBe(SUBJECT_MODE.fleeing);
    expect(run.poses.shown[SUSPECT], "her figure, out again").toBe(1);
    const back = HOUSE_Z + drawnHalf(HOUSE_DEPTH);
    expect(footZ(run, WALKER), "on the steps behind the house (m)").toBeGreaterThan(back);
    expect(footZ(run, WALKER), "on the steps behind the house (m)").toBeLessThan(back + STOOP.run);
    expect(run.poses.z[SUSPECT], "where she is drawn (m)").toBeGreaterThan(back);
    const end = (LINE_NODES - 1) * NODE_SPACING;
    runUntil(run, 10, () => footX(run, WALKER) > end - 1);
    expect(footX(run, WALKER), "along the alley, at its end (m)").toBeGreaterThan(end - 1);
    expect(footZ(run, WALKER), "at the alley's end (m)").toBeGreaterThan(ALLEY_Z - 2);
    expect(Math.abs(footX(run, 0) - HOME_X) + footZ(run, 0), "the cop, from her front door (m)").toBeLessThan(3);
  });

  // mutation: sed -i 's/^    return !this.isCopWithin(BACK_CLEAR, steps.x, steps.z);/    return this.isCopWithin !== undefined || steps.x > BACK_CLEAR;/' src/game/ai/openworld-crime/flight.ts
  it("when a cop stands by the back steps as she gets there, then she does not go in and runs on past her door", () => {
    const run = chasedHome();
    runUntil(run, 20, () => footX(run, WALKER) > HOME_X - 3);
    let wasInside = false;
    runUntil(run, 20, () => {
      run.scene.foot.walkers.place(2, BY_THE_STEPS.x, BY_THE_STEPS.z);
      wasInside ||= isInside(run);
      return footX(run, WALKER) > HOME_X + 5;
    });
    expect(footX(run, WALKER), "past her own door (m)").toBeGreaterThan(HOME_X + 5);
    expect(wasInside, "she went in").toBe(false);
  });

  // mutation: sed -i 's/^    if (steps === undefined || !this.flight.isBackClear(steps)) {/    if (steps === undefined) {/' src/game/ai/openworld-crime/suspects.ts
  // mutation: sed -i 's/^      if (inside >= SEARCH_SECONDS) this.getAway(slot);/      void inside;/' src/game/ai/openworld-crime/suspects.ts
  it("when a cop comes by the back steps while she is inside, then she waits; when he goes she is out, and when he stays they have lost her", () => {
    for (const goesAfter of [12, Infinity]) {
      const run = chasedHome();
      untilInside(run);
      const wentIn = run.now;
      runUntil(run, SEARCH_SECONDS + 5, () => {
        if (run.now - wentIn < goesAfter) run.scene.foot.walkers.place(2, BY_THE_STEPS.x, BY_THE_STEPS.z);
        else run.scene.foot.walkers.place(2, 0, 0);
        return !isInside(run);
      });
      const inside = run.now - wentIn;
      if (goesAfter === Infinity) {
        expect(inside, "seconds inside with him there for good").toBeCloseTo(SEARCH_SECONDS, 0);
        expect(run.gotAways.map((who) => who.resident).join(), "who got away").toBe(String(SUSPECT));
      } else {
        expect(inside, "seconds inside").toBeCloseTo(goesAfter, 0);
        expect(modeOf(run)).toBe(SUBJECT_MODE.fleeing);
        expect(run.gotAways, "nobody has got away yet").toHaveLength(0);
      }
    }
  });

  // mutation: sed -i 's/ \&\& aside <= out \* (STOOP.width \/ 2 - BODY) \&\& / \&\& aside >= 0 \&\& /' src/game/ai/openworld-crime/flight.ts
  // mutation: sed -i 's/ \&\& this.walkers.straightClear(x, z, x + dx, z + dz) ? { x, z } : null;/ ? { x, z } : null;/' src/game/ai/openworld-crime/flight.ts
  it.each([
    ["leaves the steps by their side", terrace(NODE_SPACING / 2), overTheRoofs],
    ["is shut by a wall across the yard", terrace(), (ax: number, az: number, bx: number, bz: number): boolean => overTheRoofs(ax, az, bx, bz) && Math.max(az, bz) <= FRONT_Z],
  ])("when the straight way from the back steps to the alley %s, then her door is no use to her and she runs on past it", (_how, map, sight) => {
    const run = chasedHome(map, sight);
    let wasInside = false;
    runUntil(run, 20, () => {
      wasInside ||= isInside(run);
      return footX(run, WALKER) > HOME_X + 5;
    });
    expect(footX(run, WALKER), "past her own door (m)").toBeGreaterThan(HOME_X + 5);
    expect(wasInside, "she went in").toBe(false);
  });

  it("when a guest's machine runs the same chase, then it has everybody where the host has them, second by second, inside the house and out of it (guard)", () => {
    const host = chasedHome();
    const guest = chasedHome(terrace(), overTheRoofs, false);
    let insideSeconds = 0;
    for (let second = 1; second <= 20; second++) {
      runFor(host, 1);
      runFor(guest, 1);
      insideSeconds += Number(isInside(host));
      expect(digestOf(guest), `second ${second}`).toBe(digestOf(host));
    }
    expect(insideSeconds, "seconds of it inside").toBeGreaterThan(3);
  });
});

describe("given every house of the city whose front door is on the walk graph and that has a back door", () => {
  /** A solid lower than this (m) is stepped over; one that begins over this is passed under. */
  const STEPPED_OVER = 0.35;
  const PASSED_UNDER = 1.9;
  const BODY = 0.3;

  // mutation: sed -i 's/^    const x = back.x + (cos \* STOOP.landing) \/ 2 + sin \* DOOR.across;/    const x = back.x + (cos * STOOP.landing) \/ 2 - sin * DOOR.across;/' src/game/ai/openworld-crime/flight.ts
  // mutation: sed -i 's/^export const BACK_CLEAR = 12;/export const BACK_CLEAR = 15;/' src/game/ai/openworld-crime/crime-constants.ts
  it("when somebody can come out at the back, and nearly everywhere she can, then she stands on its steps, a cop at the front door does not count as near, and her way to the alley's path meets no wall, fence, tree or bin", () => {
    const { lots, map, sight } = realMap();
    const { graph } = map;
    const walkers = new FootWalkers(graph, FOOT_COP_COUNT, sight);
    const flight = new Flight(map, walkers, new PathFinder(graph), new CaseTable(1), { homeNode: () => -1, isOpen: () => false }, { onStreet: () => false });
    const solids = propColliders(placeProps(new Track(parseTrack(openWorldCourse(lots))))).filter((solid) => solid.body !== "knock" && solid.top > STEPPED_OVER && solid.base < PASSED_UNDER);
    const homes = map.places.filter((place) => place.backDoor === true && place.doorNode >= 0);
    expect(homes.length, "houses with a back door").toBeGreaterThan(150);
    const wrong: string[] = [];
    let waysOut = 0;
    for (const home of homes) {
      const steps: Readonly<Spot> | undefined = flight.backStepsOf(home.doorNode);
      if (steps === undefined) continue;
      waysOut++;
      if (hypot2(steps.x - home.doorX, steps.z - home.doorZ) < BACK_CLEAR + 2) wrong.push(`${home.name}: a cop at the front door is near`);
      if (solids.every((solid) => colliderGap(solid, steps.x, steps.z) > 0)) wrong.push(`${home.name}: not on the steps`);
      const node = walkers.nearestSeenNode(steps.x, steps.z);
      const dx = graph.nodeX[node]! - steps.x;
      const dz = graph.nodeZ[node]! - steps.z;
      const long = hypot2(dx, dz);
      // From a body's width past the foot of the steps: they are solids themselves.
      for (let along = STOOP.run - STOOP.landing / 2 + BODY + 0.05; along <= long; along += 0.1) {
        if (solids.some((solid) => colliderGap(solid, steps.x + (dx / long) * along, steps.z + (dz / long) * along) < BODY)) wrong.push(`${home.name}: something solid ${along.toFixed(1)} m on`);
      }
    }
    expect(waysOut, "of them with a way out").toBeGreaterThan(homes.length * 0.95);
    expect(wrong.slice(0, 3).join("; "), "in her way").toBe("");
  });
});
