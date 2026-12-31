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
import { DECISION_HZ, RESIDENT_INT, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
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
/** A city is watched on, once a tick, until so many have sat on the shelter's bench, and no longer than so many days in all. */
const SITTERS = 2;
const MOST_DAYS = 5;
/** Whoever has a seat there is on it, and whoever has given it up is off it, within this long (s): the way round the glass takes up to ten. */
const SETTLES = 20;
/** Half a grown-up's depth (m), front to back. */
const BODY_HALF = 0.11;
/** A shin's, a seat's and a chest's height (m). */
const HEIGHTS = [0.3, 0.45, 1.2];
/** Whoever sits on a seat is drawn this near (m) its middle, and the next one's is farther. */
const SEAT_HALF = 0.3;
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

/** `through`: who was nearer a piece than half her depth as she walked by; `sat`: how many had a seat on the shelter's bench and sat on it; `missed`: who had one, was there for it and did not; `kept`: who sat on after she had given hers up, or when she should have. */
type Watched = { through: string[]; sat: number; missed: string[]; kept: string[]; near: number };

/** Follows everybody whose row gives her a seat of the shelter's bench: whoever is called away before she could have sat down counts for nothing. */
class BenchWatch {
  sat = 0;
  readonly missed: string[] = [];
  readonly kept: string[] = [];
  /** Per person on her way to a seat or on it: which, and whether she has been counted. */
  private readonly has = new Map<number, { seat: number; isCounted: boolean }>();
  /** Per person who has given one up: which, and when (s). */
  private readonly gave = new Map<number, { seat: number; at: number }>();

  look({ state, poses }: CivilianCrowd, seconds: number, city: number): void {
    for (let person = 0; person < poses.count; person++) {
      const seat = map.places[intAt(state, person, RESIDENT_INT.place)] === stop ? intAt(state, person, RESIDENT_INT.seat) : -1;
      const isOn = (its: number): boolean => poses.shown[person] === 1 && poses.activity[person] === ACTIVITY.sit && Math.abs(poses.x[person]! - stop.seats![its * SEAT_STRIDE]!) < SEAT_HALF && Math.abs(poses.z[person]! - stop.seats![its * SEAT_STRIDE + 1]!) < SEAT_HALF;
      const had = this.has.get(person);
      if (had !== undefined && had.seat !== seat) {
        this.has.delete(person);
        this.gave.set(person, { seat: had.seat, at: seconds });
      }
      const given = this.gave.get(person);
      if (given !== undefined && seconds > given.at + SETTLES) {
        this.gave.delete(person);
        if (given.seat !== seat && isOn(given.seat)) this.kept.push(`city ${city}, ${person}: ${seconds} s`);
      }
      if (seat < 0 || !(stop.seats![seat * SEAT_STRIDE + 3]! > 0)) continue;
      const isThereFor = seconds - intAt(state, person, RESIDENT_INT.arriveTick) / DECISION_HZ;
      // Whoever was there before anybody looked may be out on the bus by now.
      const now = this.has.get(person) ?? { seat, isCounted: isThereFor > 1 };
      this.has.set(person, now);
      if (!now.isCounted && isThereFor >= 0 && isOn(seat)) {
        now.isCounted = true;
        this.sat++;
      } else if (!now.isCounted && isThereFor > SETTLES) {
        now.isCounted = true;
        this.missed.push(`city ${city}, ${person}: ${seconds} s`);
      }
      if (isOn(seat) && seconds > intAt(state, person, RESIDENT_INT.nextDecisionTick) / DECISION_HZ + SETTLES) this.kept.push(`city ${city}, ${person}, past her time: ${seconds} s`);
    }
  }
}

function watch(seed: number): Watched {
  const crowd = new CivilianCrowd(map, seed, PEOPLE, CivilianRemote.open((err) => {
    throw err;
  }), true);
  const { poses } = crowd;
  const through: string[] = [];
  const bench = new BenchWatch();
  let near = 0;
  let seconds = 0;
  while (seconds < FROM_SECONDS) crowd.step((seconds += 1 / DECISION_HZ), [], true);
  const end = seconds + DAY_SECONDS;
  const last = end + (MOST_DAYS - 1) * DAY_SECONDS;
  while (seconds < end || (bench.sat < SITTERS && seconds < last)) {
    const isFirstDay = seconds < end;
    crowd.step((seconds += 1 / (isFirstDay ? LOOKS_PER_SECOND : DECISION_HZ)), [], true);
    bench.look(crowd, seconds, seed);
    if (!isFirstDay) continue;
    for (let person = 0; person < poses.count; person++) {
      const x = poses.x[person]!;
      const z = poses.z[person]!;
      const activity = poses.activity[person]!;
      if (poses.shown[person] !== 1) continue;
      for (const { prop, solids } of things) {
        if (Math.abs(prop.x - x) > BY || Math.abs(prop.z - z) > BY) continue;
        near++;
        // Sitting down and up she is over the bench: `seat-fit.test.ts`.
        if (activity === ACTIVITY.sit || activity === ACTIVITY.sitDown || activity === ACTIVITY.standUp || poses.speed[person] === 0) continue;
        if (solids.some((solid) => HEIGHTS.some((y) => gap(solid, x, y, z) < BODY_HALF))) through.push(`city ${seed}, ${person} at the ${prop.prefab}, ${(x - prop.x).toFixed(2)}, ${(z - prop.z).toFixed(2)} off its middle, ${seconds} s`);
      }
    }
  }
  return { through, sat: bench.sat, missed: bench.missed, kept: bench.kept, near };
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

  it("when somebody has a seat on the shelter's bench and is not called away, then she sits on it, and is off it again once she has given it up", () => {
    expect(days.flatMap((day) => day.missed), "had a seat and did not sit on it").toEqual([]);
    expect(days.flatMap((day) => day.kept), "sat on").toEqual([]);
    expect(Math.min(...days.map((day) => day.sat)), "control: sat there, the city with the fewest").toBeGreaterThan(0);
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
