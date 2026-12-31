import { detAtan2, detSin, hypot2 } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import { graveyardPathSpot } from "./graveyard.ts";
import { STOOP_SEAT_HEIGHT, STOOP_SEAT_OUT, STOOP_SEAT_SPREAD } from "./interior-kinds.ts";
import { backFrontages, DOOR, STOOP } from "./openworld-facade-solids.ts";
import type { Building, Lots } from "./openworld-layout.ts";
import { parkProps } from "./openworld-park.ts";
import { PLAZA_RADIUS, STATUE_AT } from "./openworld-plaza.ts";
import { BENCH_TOP, SEAT, streetSeats } from "./street-seats.ts";
import { AISLE_STRIDE, NO_SHORTCUTS, PLACE_KIND, SECTOR, type Place } from "./walk-graph.ts";

/**
 * Where people are at the places with no room: the park, its court, the garden and the yards, the alleys, the graveyard and the bus stop. Each has a table of spots of its own (`Place.seats`, a top of 0 for one she stands at), what each
 * is like (`Place.openAir`) and the ways to them from the place's point on the walk graph (`Place.aisle`), as a room has its seats and its aisle: whoever goes there holds one spot, walks to it, stays there and walks back.
 */

/** What a spot is like, as bits: it goes with the next one (its number with the last bit turned), whose holder is company; it is by a bed of plants; it is on the treads of somebody's back steps. */
export const OPEN_AIR = { pair: 1, bed: 2, steps: 4 } as const;

export type Point = readonly [x: number, z: number];
/** A spot: the way she faces there, the top (m) of what she sits on (0: she stands), what it is like, and the points she walks from the place's door, the last where she stands before she sits. */
export type Spot = { x: number; z: number; yaw: number; top: number; like: number; way: readonly Point[] };

/** Two who stand together are this far (m) from each other's middle. */
const HALF_APART = 0.45;
const NORTH = Math.PI;
const SOUTH = 0;

export const standing = (x: number, z: number, yaw: number, like: number, way: readonly Point[]): Spot => ({ x, z, yaw, top: 0, like, way: [...way, [x, z]] });

/** Two about (x, z) who face each other along x. */
const facingPair = (x: number, z: number, way: readonly Point[]): Spot[] => [standing(x - HALF_APART, z, Math.PI / 2, OPEN_AIR.pair, way), standing(x + HALF_APART, z, -Math.PI / 2, OPEN_AIR.pair, way)];

/** Benches farther than this (m) from the park's middle are left to whoever passes. */
const PARK_REACH = 19;
/** Pairs stand on the plaza this far (m) from its middle along x and z, but where the statue is, and on the lawns past it; the lawns are reached round the ring by the gap before the hoop fences. */
const PLAZA_PAIR = 2.4;
const LAWN_PAIR = { x: 9.2, z: 6.6 } as const;
const LAWN_GATE = 0.9;
const LAWN_TURN = 2.7;
/** The ring's stones are sat on two and two, a stone left between; not where the straight way to one goes by the statue's middle nearer than this (m). */
const STONES_A_GROUP = 3;
const STATUE_CLEAR = 1;

function parkSpots(lots: Lots, park: Place): Spot[] {
  const props = parkProps(lots).map((prop) => ({ ...prop, y: 0 }));
  const seatsOf = (prefab: string): Spot[] => {
    const rows = streetSeats(props.filter((prop) => prop.prefab === prefab));
    return Array.from({ length: rows.length / SEAT.FLOATS }, (_, at): Spot => {
      const row = rows.slice(at * SEAT.FLOATS, (at + 1) * SEAT.FLOATS);
      return { x: row[SEAT.hipX]!, z: row[SEAT.hipZ]!, yaw: row[SEAT.yaw]!, top: row[SEAT.top]!, like: OPEN_AIR.pair, way: [[row[SEAT.walkX]!, row[SEAT.walkZ]!]] };
    });
  };
  const isBehindStatue = ({ x, z }: Spot): boolean => (x - park.doorX) * STATUE_AT.x + (z - park.doorZ) * STATUE_AT.z > 0 && Math.abs((x - park.doorX) * STATUE_AT.z - (z - park.doorZ) * STATUE_AT.x) / hypot2(x - park.doorX, z - park.doorZ) < STATUE_CLEAR;
  const stones = seatsOf(PREFAB.plaza);
  const ring = stones.filter((_, stone) => {
    const inGroup = stone % STONES_A_GROUP;
    return inGroup < 2 && !isBehindStatue(stones[stone]!) && !isBehindStatue(stones[stone - inGroup + (1 - inGroup)]!);
  });
  // A bench beside the east-west path is come to along it, one beside the north-south path along that.
  const benches = seatsOf(PREFAB.bench)
    .filter((seat) => hypot2(seat.x - park.doorX, seat.z - park.doorZ) < PARK_REACH)
    .map((seat): Spot => ({ ...seat, way: [Math.abs(seat.x - park.doorX) > Math.abs(seat.z - park.doorZ) ? [seat.x, park.doorZ] : [park.doorX, seat.z], ...seat.way] }));
  const quarters = [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const;
  const onPlaza = quarters.filter(([x, z]) => x * STATUE_AT.x < 0 || z * STATUE_AT.z < 0).flatMap(([x, z]) => facingPair(park.doorX + x * PLAZA_PAIR, park.doorZ + z * PLAZA_PAIR, []));
  const onLawns = quarters.flatMap(([x, z]) => {
    const out = park.doorX + x * (PLAZA_RADIUS + LAWN_GATE);
    return facingPair(park.doorX + x * LAWN_PAIR.x, park.doorZ + z * LAWN_PAIR.z, [[out, park.doorZ], [out, park.doorZ + z * LAWN_TURN]]);
  });
  return [...ring, ...onPlaza, ...benches, ...onLawns];
}

/** Where pairs stand on the court, as shares of its half length and half width from its middle. */
const COURT_PAIRS: readonly Point[] = [[0, -0.35], [-0.55, -0.35], [0.55, -0.35], [-0.3, 0.4], [0.3, 0.4], [-0.8, 0.1], [0.8, 0.1]];

const courtSpots = (court: Place): Spot[] => COURT_PAIRS.flatMap(([x, z]) => facingPair(court.x + (x * court.width) / 2, court.z + (z * court.depth) / 2, []));

/** Pairs in a yard stand this far (m) apart along it and in rows this deep from its gate; no more of them than `YARD_PAIRS`. */
const YARD_PITCH = 2.7;
const YARD_ROWS = [2.1, 4.1] as const;
const YARD_PAIRS = 6;

/** The spots in a yard or the garden: two and two along rows from its gate, the nearest first; in the garden each looks down at the bed before her. */
function yardSpots(yard: Place): Spot[] {
  const inward = yard.z > yard.doorZ ? 1 : -1;
  const isGarden = yard.kind === PLACE_KIND.hangout;
  const columns = Math.floor(yard.width / YARD_PITCH);
  const middles = Array.from({ length: columns }, (_, column) => yard.x + (column - (columns - 1) / 2) * YARD_PITCH);
  return YARD_ROWS.flatMap((deep) => middles.map((x): Point => [x, yard.doorZ + inward * deep]))
    .sort((a, b) => hypot2(a[0] - yard.doorX, a[1] - yard.doorZ) - hypot2(b[0] - yard.doorX, b[1] - yard.doorZ))
    .slice(0, YARD_PAIRS)
    .flatMap(([x, z]) => (isGarden ? [-1, 1].map((side) => standing(x + side * HALF_APART, z, inward > 0 ? SOUTH : NORTH, OPEN_AIR.pair | OPEN_AIR.bed, [])) : facingPair(x, z, [])));
}

/** Whoever goes to an alley stands with her back this far (m) from a wall behind the yards, or sits on somebody's back steps: this many pairs of spots, the nearest to its middle. A wall with less than this free (m) is left. */
const WALL_OUT = 0.42;
const WALL_FREE = 1.8;
const ALLEY_PAIRS = 8;
/** She stands this far (m) before the steps before she goes up to sit on them. */
const STEPS_BEFORE = 0.3;
const SIDE_CLEAR = 0.35;
/** Steps stand at their house's drawn wall, up to this far (m) behind the ground it is reckoned to stand on. */
const OWN_WALL = 0.3;

type Span = { x0: number; x1: number; z0: number; z1: number };

/** The ground `building` stands on. */
function groundOf({ x, z, yaw, depth, width }: Building): Span {
  const [halfX, halfZ] = Math.abs(detSin(yaw)) > 0.5 ? [width / 2, depth / 2] : [depth / 2, width / 2];
  return { x0: x - halfX, x1: x + halfX, z0: z - halfZ, z1: z + halfZ };
}

/** The widest part of (from, to) that none of `taken` reaches, each `SIDE_CLEAR` wider than it is. */
function widestFree(from: number, to: number, taken: readonly Span[]): Point {
  let best: Point = [from, from];
  let start = from;
  for (const { x0, x1 } of [...taken.filter((span) => span.x1 + SIDE_CLEAR > from && span.x0 - SIDE_CLEAR < to).sort((a, b) => a.x0 - b.x0), { x0: to + SIDE_CLEAR, x1: to }]) {
    if (x0 - SIDE_CLEAR - start > best[1] - best[0]) best = [start, x0 - SIDE_CLEAR];
    start = Math.max(start, x1 + SIDE_CLEAR);
  }
  return best;
}

function alleySpots(lots: Lots, alley: Place): Spot[] {
  const from = alley.x - alley.width / 2;
  const to = alley.x + alley.width / 2;
  const reach = lots.geometry.blockDepth / 2;
  const near = (x: number, z: number): boolean => x > from && x < to && Math.abs(z - alley.z) < reach;
  // The yards that are places of their own are for those who go there.
  const yards = lots.places.slice(0, lots.backdropStart).filter((place) => isYard(place) && near(place.x, place.z)).map((yard): Span => ({ x0: yard.x - yard.width / 2, x1: yard.x + yard.width / 2, z0: yard.z, z1: yard.z }));
  const grounds = lots.buildings.map(groundOf).filter((ground) => near((ground.x0 + ground.x1) / 2, (ground.z0 + ground.z1) / 2));
  const steps = backFrontages(lots.places.slice(0, lots.backdropStart)).filter((front) => near(front.x, front.z));
  const pairs: Spot[][] = [];
  for (const side of [-1, 1]) {
    const yaw = side < 0 ? SOUTH : NORTH;
    const here = [...grounds, ...yards].filter((span) => (span.z0 + span.z1) / 2 > alley.z === side > 0);
    const wallOf = (span: Span): number => (side < 0 ? span.z1 : span.z0);
    const flights: Span[] = steps.filter((front) => front.z > alley.z === side > 0).map((front) => {
      const x = front.x + detSin(front.yaw) * DOOR.across;
      return { x0: x - STOOP.width / 2, x1: x + STOOP.width / 2, z0: front.z, z1: front.z };
    });
    const isFree = (x: number, wall: number): boolean => !here.some((span) => Math.abs(wallOf(span) - alley.z) < Math.abs(wall - alley.z) - OWN_WALL && x > span.x0 - SIDE_CLEAR && x < span.x1 + SIDE_CLEAR);
    for (const flight of flights) {
      const x = (flight.x0 + flight.x1) / 2;
      if (!isFree(x, flight.z0)) continue;
      pairs.push([-1, 1].map((beside): Spot => {
        const at = x + beside * STOOP_SEAT_SPREAD;
        return { x: at, z: flight.z0 - side * STOOP_SEAT_OUT, yaw, top: STOOP_SEAT_HEIGHT, like: OPEN_AIR.pair | OPEN_AIR.steps, way: [[at, alley.z], [at, flight.z0 - side * (STOOP.run + STEPS_BEFORE)]] };
      }));
    }
    for (const ground of grounds.filter((span) => here.includes(span))) {
      const wall = wallOf(ground);
      const nearer = here.filter((span) => span !== ground && Math.abs(wallOf(span) - alley.z) < Math.abs(wall - alley.z));
      const [x0, x1] = widestFree(ground.x0, ground.x1, [...nearer, ...flights]);
      if (x1 - x0 < WALL_FREE - 2 * SIDE_CLEAR) continue;
      const x = (x0 + x1) / 2;
      pairs.push([-1, 1].map((beside) => standing(x + beside * HALF_APART, wall - side * WALL_OUT, yaw, OPEN_AIR.pair, [[x + beside * HALF_APART, alley.z]])));
    }
  }
  return pairs.sort((a, b) => Math.abs(a[0]!.x - alley.x) - Math.abs(b[0]!.x - alley.x)).slice(0, ALLEY_PAIRS).flat();
}

/** How far (m) in from the graveyard's gate people stand at the edge of its path, on one side and the other. */
const GRAVE_DEEPS = [3, 6, 9, 12, 15] as const;

function graveyardSpots(graveyard: Place): Spot[] {
  return GRAVE_DEEPS.flatMap((deep) => [-1, 1].map((side) => {
    const middle = graveyardPathSpot(graveyard, deep, 0);
    const spot = graveyardPathSpot(graveyard, deep, side);
    return standing(spot.x, spot.z, spot.yaw, 0, [[middle.x, middle.z]]);
  }));
}

/** The bus stop's shelter, from its middle (`Place.x`) and its back panel's line (`Place.z`): the bench's seats along it and out from the panel, those who stand past its west end, and the way round either end, off the curb round the post at the east one. */
const SHELTER = { bench: [-1.05, -0.35, 0.35, 1.05], benchOut: 0.33, benchTop: BENCH_TOP, beforeBench: 0.85, end: 2.55, inside: 1.6, curb: 1.45 } as const;
const STOP_LINE = { from: -3.1, before: 0.6, along: [0, 1.5, 2.3, 3.1, 3.9] } as const;

function busStopSpots(stop: Place): Spot[] {
  const at = (along: number, out: number): Point => [stop.x + along, stop.z - out];
  const eastEnd = [[stop.x + SHELTER.end, stop.doorZ] as const, at(SHELTER.end, SHELTER.curb), at(SHELTER.inside, SHELTER.curb), at(SHELTER.inside, SHELTER.beforeBench)];
  const bench = SHELTER.bench.map((along): Spot => {
    const [x, z] = at(along, SHELTER.benchOut);
    return { x, z, yaw: NORTH, top: SHELTER.benchTop, like: OPEN_AIR.pair, way: [...eastEnd, at(along, SHELTER.beforeBench)] };
  });
  const line = STOP_LINE.along.map((along) => {
    const x = STOP_LINE.from - along;
    return standing(...at(x, STOP_LINE.before), NORTH, 0, [[stop.x + x, stop.doorZ]]);
  });
  return [...bench, ...line];
}

/** A yard's place faces as its house does; the park, its court and the alleys face nowhere. */
const isYard = (place: Place): boolean => place.storeys === 0 && place.onRowhomeRoof !== true && place.yaw !== 0 && place.kind !== PLACE_KIND.transit && place.sector !== SECTOR.burial;

/** The spots of `place`, null for one with a room or a building. */
function spotsOf(lots: Lots, place: Place): Spot[] | null {
  if (place.storeys > 0 || place.onRowhomeRoof === true) return null;
  if (place.kind === PLACE_KIND.transit) return busStopSpots(place);
  if (place.sector === SECTOR.burial) return graveyardSpots(place);
  if (isYard(place)) return yardSpots(place);
  if (place.kind === PLACE_KIND.hide) return alleySpots(lots, place);
  return place.doorX === place.x && place.doorZ === place.z ? parkSpots(lots, place) : courtSpots(place);
}

/** The ways to `spots` from the door as one tree (`Place.aisle`): what two ways share of their beginning is walked by both. */
function waysTo(place: Place, spots: readonly Spot[]): Float32Array {
  const nodes = [place.doorX, place.doorZ, -1, place.kind === PLACE_KIND.transit ? NO_SHORTCUTS : 0];
  const known = new Map<string, number>();
  for (const { way } of spots) {
    let from = 0;
    for (const [x, z] of way) {
      const key = `${from} ${x} ${z}`;
      const met = known.get(key);
      const node = met ?? nodes.length / AISLE_STRIDE;
      if (met === undefined) {
        nodes.push(x, z, from, detAtan2(nodes[from * AISLE_STRIDE]! - x, nodes[from * AISLE_STRIDE + 1]! - z));
        known.set(key, node);
      }
      from = node;
    }
  }
  return Float32Array.from(nodes);
}

/** Gives `place` its `spots`, what they are like and the ways to them. */
export function giveSpots(place: Place, spots: readonly Spot[]): void {
  place.seats = Float32Array.from(spots.flatMap(({ x, z, yaw, top }) => [x, z, yaw, top]));
  place.openAir = Uint8Array.from(spots, (spot) => spot.like);
  place.aisle = waysTo(place, spots);
}

/** Gives every place of `lots` that has no room its spots, what they are like and the ways to them. */
export function layOpenAir(lots: Lots): void {
  for (const place of lots.places.slice(0, lots.backdropStart)) {
    const spots = spotsOf(lots, place);
    if (spots !== null && spots.length > 0) giveSpots(place, spots);
  }
}
