import { beforeAll, describe, expect, it } from "vitest";
import { gap } from "../../world/collider-drawn.test-util.ts";
import { PREFAB } from "../../world/constants.ts";
import { openWorldCourse } from "../../world/openworld/openworld-course.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { AISLE_STRIDE, SEAT_STRIDE } from "../../world/openworld/walk-graph.ts";
import { placeProps, propColliders } from "../../world/placements.ts";
import { Track } from "../../world/track.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, NEED, RESIDENT_INT, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { CivilianCrowd } from "./civilian-crowd.ts";
import { CivilianRemote } from "./civilian-remote.ts";
import { AISLE_WALK, aimWalk, WALK, walkAisle } from "./society-aisle.ts";
import { StandSpot } from "./society-seats.ts";
import { intAt } from "./society.test-util.ts";

const CITIES = [7, 11, 23, 42];
const PEOPLE = 300;
/** A city is watched from its second morning on, for a day. */
const FROM_SECONDS = (1.25 * TICKS_PER_GAME_DAY) / DECISION_HZ;
const DAY_SECONDS = TICKS_PER_GAME_DAY / DECISION_HZ;
const LOOKS_PER_SECOND = 8;
/** The shelter's sitters are counted for this many days, all but the first looked at once a tick: one city's day has none to eight. */
const SITTERS_DAYS = 2;
/** Half a grown-up's depth (m), front to back. */
const BODY_HALF = 0.11;
/** A shin's, a seat's and a chest's height (m). */
const HEIGHTS = [0.3, 0.45, 1.2];
/** Nobody is by a thing from this far (m) off its middle. */
const BY = 3;

const lots = layOutLots();
const map = buildOpenWorldMap(lots);
const placed = placeProps(new Track(openWorldCourse(lots)));
const colliders = propColliders(placed);
const stop = map.places.find((place) => place.name === "Moore Bus Stop")!;
/** Whoever takes a seat steps up to the bench's own board. */
const isBoard = (piece: { base: number; top: number }): boolean => piece.base > 0.4 && piece.top < 0.5;
const things = placed.flatMap((prop, index) => (prop.prefab === PREFAB.cafeSet || prop.prefab === PREFAB.busShelter ? [{ prop, solids: colliders.filter((piece) => piece.index === index && !(prop.prefab === PREFAB.busShelter && isBoard(piece))) }] : []));

/** `through`: who was nearer a piece than half her depth as she walked by; `sat`: who sat in the shelter; `kept`: those of them who were never seen away from it again, though a quarter of a day was left, but for whoever is at work there: his shift is longer. */
type Watched = { through: string[]; sat: number; kept: string[]; near: number };

function watch(seed: number): Watched {
  const crowd = new CivilianCrowd(map, seed, PEOPLE, CivilianRemote.open((err) => {
    throw err;
  }), true);
  const { poses } = crowd;
  const through: string[] = [];
  const satAt = new Map<number, number>();
  let sat = 0;
  let near = 0;
  let seconds = 0;
  while (seconds < FROM_SECONDS) crowd.step((seconds += 1 / DECISION_HZ), [], true);
  const end = seconds + DAY_SECONDS;
  const last = end + (SITTERS_DAYS - 1) * DAY_SECONDS;
  while (seconds < last) {
    const isFirstDay = seconds < end;
    crowd.step((seconds += 1 / (isFirstDay ? LOOKS_PER_SECOND : DECISION_HZ)), [], true);
    for (let person = 0; person < poses.count; person++) {
      const x = poses.x[person]!;
      const z = poses.z[person]!;
      const activity = poses.activity[person]!;
      const isShown = poses.shown[person] === 1;
      if (satAt.has(person) && (!isShown || Math.abs(x - stop.x) > BY || Math.abs(z - stop.z) > BY)) satAt.delete(person);
      if (!isShown) continue;
      for (const { prop, solids } of things) {
        if (Math.abs(prop.x - x) > BY || Math.abs(prop.z - z) > BY) continue;
        if (isFirstDay) near++;
        if (prop.prefab === PREFAB.busShelter && activity === ACTIVITY.sit) {
          if (!satAt.has(person)) sat++;
          satAt.set(person, satAt.get(person) ?? seconds);
        }
        if (!isFirstDay) continue;
        // Sitting down and up she is over the bench: `seat-fit.test.ts`.
        if (activity === ACTIVITY.sit || activity === ACTIVITY.sitDown || activity === ACTIVITY.standUp || poses.speed[person] === 0) continue;
        if (solids.some((solid) => HEIGHTS.some((y) => gap(solid, x, y, z) < BODY_HALF))) through.push(`city ${seed}, ${person} at the ${prop.prefab}, ${(x - prop.x).toFixed(2)}, ${(z - prop.z).toFixed(2)} off its middle, ${seconds} s`);
      }
    }
  }
  const worksThere = (person: number): boolean => intAt(crowd.state, person, RESIDENT_INT.legPurpose) === NEED.work && map.places[intAt(crowd.state, person, RESIDENT_INT.place)] === stop;
  return { through, sat, kept: [...satAt].filter(([person, since]) => since < last - DAY_SECONDS / 4 && !worksThere(person)).map(([person]) => `city ${seed}, ${person}`), near };
}

describe("given a day of three hundred people in four cities, with café sets and the bus shelter on their sidewalks", () => {
  let days: Watched[] = [];
  beforeAll(() => {
    days = CITIES.map(watch);
  }, 120_000);

  // mutation: sed -i '/keepOffScreens(screens, x, z, resident/d' src/game/ai/civilians/civilian-crowd.ts
  // mutation: sed -i 's/ \&\& aisle\[AISLE_STRIDE - 1\] !== NO_SHORTCUTS//' src/game/ai/civilians/society-aisle.ts
  it("when they walk by, wait there, push past each other and board the bus, then nobody walks through a table, a chair, the glass or a post", () => {
    expect(Math.min(...days.map((day) => day.near)), "control: looks at somebody by one of them, the quietest city").toBeGreaterThan(1000);
    expect(days.flatMap((day) => day.through).slice(0, 5)).toEqual([]);
  });

  // mutation: sed -i 's/^const SHELTER = { bench: \[-1.05, -0.35, 0.35, 1.05\]/const SHELTER = { bench: []/' src/game/world/openworld/open-air.ts
  it("when somebody goes to sit in the shelter, then she gets to its bench, and away from it again", () => {
    expect(days.reduce((sum, day) => sum + day.sat, 0), `sat down there in ${SITTERS_DAYS} days of ${CITIES.length} cities`).toBeGreaterThanOrEqual(2 * SITTERS_DAYS * CITIES.length);
    expect(days.flatMap((day) => day.kept)).toEqual([]);
  });
});

describe("given the bench of the bus shelter, a metre and a half behind glass from the point people come to", () => {
  // mutation: sed -i 's/place.kind === PLACE_KIND.transit ? NO_SHORTCUTS : 0\]/0]/' src/game/world/openworld/open-air.ts
  it("when somebody walks from that point to each of its seats, then she goes round the end of the glass", () => {
    const from = Object.assign(new StandSpot(), { x: stop.doorX, z: stop.doorZ });
    const shelter = things.find(({ prop }) => prop.prefab === PREFAB.busShelter)!;
    const seats = Array.from(stop.openAir!, (_, spot) => stop.seats!.subarray(spot * SEAT_STRIDE, (spot + 1) * SEAT_STRIDE)).filter((seat) => seat[3]! > 0);
    expect(seats.length, "seats on the bench").toBe(4);
    for (const seat of seats) {
      // The way ends before the bench: `Place.aisle`'s node nearest the seat.
      const nodes = Array.from({ length: stop.aisle!.length / AISLE_STRIDE }, (_, node) => stop.aisle!.subarray(node * AISLE_STRIDE, node * AISLE_STRIDE + 2)).filter(([, z]) => z! < stop.z);
      const [x, z] = nodes.reduce((best, node) => ((node[0]! - seat[0]!) ** 2 + (node[1]! - seat[1]!) ** 2 < (best[0]! - seat[0]!) ** 2 + (best[1]! - seat[1]!) ** 2 ? node : best));
      aimWalk(from, Object.assign(new StandSpot(), { x, z }));
      let least = Infinity;
      for (let share = 0; share <= 1; share += 0.01) {
        AISLE_WALK[WALK.share] = share;
        walkAisle(stop.aisle!);
        for (const solid of shelter.solids) for (const y of HEIGHTS) least = Math.min(least, gap(solid, AISLE_WALK[WALK.x]!, y, AISLE_WALK[WALK.z]!));
      }
      expect(least, `metres from the shelter on the way to the seat at ${seat[0]!.toFixed(2)}`).toBeGreaterThan(BODY_HALF);
    }
  });
});
