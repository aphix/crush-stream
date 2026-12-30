import { detAtan2 } from "../../kernel/physics-core.js";
import { mulberry32 } from "../placements.ts";
import { FACADE_FACE, OPEN_SIDE } from "./facade-windows.ts";
import { buildingHeight, levelsOf } from "./interior-kinds.ts";
import { drawnHalf, homeFrontages, type Frontage } from "./openworld-facade-solids.ts";
import type { Lots, Rect } from "./openworld-layout.ts";
import { rangeBoxesOf, rangeSiteOf } from "./roof-range.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";
import { IRON_BAR, LADDER, overRoof, ROOF_KIT, roofBoxesOf, roofPoint, roofsOf, type Roof, type RoofBox } from "./openworld-roofs.ts";
import { AISLE_STRIDE, ROOF_SPOT_STRIDE, SECTOR, WAY, type OpenWorldMap, type Place, type WayKind } from "./walk-graph.ts";

/** A fire escape's landing (m): its run along the wall from the ladder's middle, how far out it reaches, its floor's and bars' thickness and its rail's height. */
export const LANDING = { from: 0.34, to: 1.98, out: 0.95, thick: 0.06, rail: 1, bar: IRON_BAR } as const;
/** Where he stands off the ladder (m): in from the wall on the roof, past the plane of a hatch's ladder, and along and out from the wall on a landing. */
const OFF_ROOF = 0.75;
const OFF_HATCH = 1.35;
const OFF_LANDING = { along: 0.85, out: 0.5 } as const;
/** Under a hatch his head (this far (m) over his feet) is at the ceiling when he goes into the dark, and he comes out of it with his feet this far (m) under the roof: his chest is clear of the curb, and so is the camera that looks at it. */
const HEAD_OVER_FEET = 1.75;
const OUT_OF_HATCH = 0.36;

/** One way up. `out` points from the wall (a hatch's: from the ladder's plane) to the climber, `side` along the wall to the landings; `foot`, `landings` and `top` are heights (m), `topX`, `topZ` where he stands off its top. `skip`: a hatch's climber goes from the one height to the other with nothing between, the dark under the roof. */
export type WayUp = { kind: WayKind; roof: number; place: number; x: number; z: number; outX: number; outZ: number; sideX: number; sideZ: number; foot: number; top: number; landings: readonly number[]; topX: number; topZ: number; skip?: { from: number; to: number } };

/** Whoever climbs steps off the ladder onto the roof with his feet this far (m) under it. */
export const OFF_BELOW_TOP = 0.3;
/** One turn of the climbing clip lifts him two rungs (m), so each hand and foot takes every other one; its clock is a turn a second and starts this many turns in, so it counts up however far under the top he hangs. */
export const CLIMB_CYCLE = { rise: 2 * LADDER.rung, ahead: 64 } as const;

/** The clip's clock for somebody on the ladder of `way` with his feet at `feet` m. */
export const climbClock = (way: Pick<WayUp, "kind" | "foot" | "top">, feet: number): number => (feet - rungBaseOf(way)) / CLIMB_CYCLE.rise + CLIMB_CYCLE.ahead;

const WAYS_SEED = 0x1adde6;
/** The share of houses with a way up, of the buildings on a lane with one on that wall, and of the shops with one. */
const HOUSE_SHARE = 0.2;
const LANE_SHARE = 0.75;
const SHOP_SHARE = 0.8;
/** Of the houses' ways these shares are hatches and ladders, the rest fire escapes; of the lanes' and the shops' this share are fire escapes. */
const HATCH_OF_HOUSES = 0.45;
const LADDER_OF_HOUSES = 0.27;
const ESCAPE_ELSEWHERE = 0.65;
/** A ladder on a back wall stands this far (m) in from its end, past the last window. */
const BACK_FROM_END = 0.42;
/** A ladder on a lane's wall stands this deep (m) from the street face: the pier before the last window in every style. */
const LANE_DEEP = 12.28;
const SEED_X = 73856093;
const SEED_Z = 19349663;
const SEED_CELLS = 8;

const seedAt = (seed: number, x: number, z: number): number => (seed ^ Math.imul(Math.round(x * SEED_CELLS), SEED_X) ^ Math.imul(Math.round(z * SEED_CELLS), SEED_Z)) >>> 0;

const within = (rect: Rect, x: number, z: number): boolean => x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;

/** The side of `place` (the sign of its `across`) that looks on a lane, or 0. */
function laneSide(place: Place, roof: Roof, lanes: readonly Rect[]): number {
  for (const [bit, sign] of [[OPEN_SIDE.plusAcross, 1], [OPEN_SIDE.minusAcross, -1]] as const) {
    if (((place.openSides ?? 0) & bit) === 0) continue;
    const beside = roofPoint(roof, 0, sign * (roof.halfWidth + 1));
    if (lanes.some((lane) => within(lane, beside.x, beside.z))) return sign;
  }
  return 0;
}

type Owner = { roof: Roof; at: number; place: number };
/** Plan directions as (out toward the street, across the front). */
type Direction = readonly [out: number, across: number];

function outside(owner: Owner, kind: WayKind, landings: readonly number[], at: Direction, normal: Direction, side: Direction): WayUp {
  const { roof } = owner;
  const { cos, sin } = roof;
  const foot = roofPoint(roof, at[0], at[1]);
  const off = roofPoint(roof, at[0] - normal[0] * OFF_ROOF, at[1] - normal[1] * OFF_ROOF);
  const worldX = (way: Direction): number => cos * way[0] + sin * way[1];
  const worldZ = (way: Direction): number => cos * way[1] - sin * way[0];
  return { kind, roof: owner.at, place: owner.place, x: foot.x, z: foot.z, outX: worldX(normal), outZ: worldZ(normal), sideX: worldX(side), sideZ: worldZ(side), foot: 0, top: roof.top, landings: kind === WAY.escape ? landings : [], topX: off.x, topZ: off.z };
}

/** The ladder in a rowhome's top room up through its roof hatch, against the hatch's back edge. */
function hatchWay({ roof, at, place }: Owner, floor: number, ceiling: number): WayUp {
  const { x, back, half } = ROOF_KIT.hatch;
  const plane = drawnHalf(2 * roof.halfDepth) - back - half + LADDER.off / 2;
  const foot = roofPoint(roof, plane, -x);
  const off = roofPoint(roof, plane - OFF_HATCH + LADDER.climber, -x);
  return { kind: WAY.hatch, roof: at, place, x: foot.x, z: foot.z, outX: roof.cos, outZ: -roof.sin, sideX: roof.sin, sideZ: roof.cos, foot: floor, top: roof.top, landings: [], topX: off.x, topZ: off.z, skip: { from: ceiling - HEAD_OVER_FEET, to: roof.top - OUT_OF_HATCH } };
}

/** The way up `owner`'s building is given by `seed`, or null: at most one, about one building in four over the city. */
function wayOf(lots: Pick<Lots, "buildings" | "lanes">, owner: Owner, place: Place, always: boolean, seed: number): WayUp | null {
  const { roof, at } = owner;
  const { height } = lots.buildings[at]!;
  const house = place.interior === "rowhome";
  const shopGround = Math.abs(height - buildingHeight(place.storeys, true)) < Math.abs(height - buildingHeight(place.storeys, false));
  const { floors, topCeiling } = levelsOf(shopGround ? "store" : "rowhome", place.storeys);
  const topFloor = floors[floors.length - 1]!;
  if (always) return hatchWay(owner, topFloor, topCeiling);
  const random = mulberry32(seedAt(seed, place.x, place.z));
  const chosen = random();
  const pick = random();
  const lane = laneSide(place, roof, lots.lanes);
  if (chosen >= (lane !== 0 ? LANE_SHARE : house ? HOUSE_SHARE : SHOP_SHARE)) return null;
  const landings = floors.slice(1);
  const halfDepth = drawnHalf(2 * roof.halfDepth);
  const halfWidth = drawnHalf(2 * roof.halfWidth);
  if (lane !== 0) return outside(owner, pick < ESCAPE_ELSEWHERE ? WAY.escape : WAY.ladder, landings, [halfDepth - LANE_DEEP, lane * halfWidth], [0, lane], [1, 0]);
  if (house && pick < HATCH_OF_HOUSES) return hatchWay(owner, topFloor, topCeiling);
  // A rear ell takes one side of the back wall (it is laid right after its house): the way up takes the other.
  const ell = lots.buildings[at + 1];
  const ellSide = ell?.annex === true ? Math.sign((ell.x - roof.x) * roof.sin + (ell.z - roof.z) * roof.cos) : 0;
  const side = ellSide !== 0 ? -ellSide : random() < 0.5 ? 1 : -1;
  const kind = pick < (house ? HATCH_OF_HOUSES + LADDER_OF_HOUSES : 1 - ESCAPE_ELSEWHERE) ? WAY.ladder : WAY.escape;
  return outside(owner, kind, landings, [-halfDepth, side * (halfWidth - BACK_FROM_END)], [-1, 0], [0, -side]);
}

/** Every way up a roof, the same on every machine; a house whose roof people visit (the coop, the deck, the radio mast) always has its hatch. Another `seed` gives another city's. */
export function waysUp(lots: Pick<Lots, "buildings" | "places" | "backdropStart" | "lanes">, seed = WAYS_SEED): WayUp[] {
  const roofs = roofsOf(lots);
  const roofAt = new Map(lots.buildings.map((building, index) => [`${building.x},${building.z}`, index]));
  const visited = new Set(lots.places.filter((place) => place.onRowhomeRoof === true).map((place) => `${place.x},${place.z}`));
  const ways: WayUp[] = [];
  const asked = new Set<number>();
  for (let index = 0; index < lots.backdropStart; index++) {
    const place = lots.places[index]!;
    const key = `${place.x},${place.z}`;
    const at = roofAt.get(key);
    // The first place of a building speaks for it: a flat over a shop stands where the shop does.
    if (at === undefined || place.storeys === 0 || place.sector === SECTOR.worship || asked.has(at)) continue;
    asked.add(at);
    const always = place.interior === "rowhome" && (visited.has(key) || place.name === PLACE_NAMES.deeHome);
    const way = wayOf(lots, { roof: roofs[at]!, at, place: index }, place, always, seed);
    if (way !== null) ways.push(way);
  }
  return ways;
}

/** Where guests on a roof stand along its parapet, across from its middle (m), before the chairs: on the other half stands the coop, and the lookout is the house's own. */
const GUESTS_ACROSS = [-0.67, -1.19, -1.71, -2.23] as const;

/** The chairs and the lookout on a roof with an open hatch, and for a place on it that has `guests` more spots along the parapet, as `Place.roofSpots`: everybody faces the street. */
export function roofSpotsOf(roof: Roof, guests = false): Float32Array {
  const face = drawnHalf(2 * roof.halfDepth);
  const { chairs, lookout } = ROOF_KIT;
  const spots = [...chairs.x.map((x) => ({ x, back: chairs.back, seat: roof.top + chairs.seat })), { ...lookout, seat: 0 }, ...(guests ? GUESTS_ACROSS.map((x) => ({ x, back: lookout.back, seat: 0 })) : [])];
  return Float32Array.from(spots.flatMap(({ x, back, seat }) => {
    const at = roofPoint(roof, face - back, -x);
    return [at.x, at.z, detAtan2(roof.cos, -roof.sin), seat, roof.top];
  }));
}

/** The way over a roof from its hatch to its spots: she steps out this far (m) from its middle, and goes round the chairs, this far beside them by the party wall and by the middle, turning this far behind them and again this far before them. */
const HATCH_STEP = 0.9;
const ROUND_CHAIRS = { byWall: 0.32, byMiddle: 0.42, behind: 0.8, before: 0.8 } as const;
/** Whoever sits stands this far (m) before the chair first. */
const CHAIR_BEFORE = 0.55;

/** The ways from the hatch of `roof` to its `spots` (`roofSpotsOf`) as a tree (`Place.roofWays`). */
export function roofWaysOf(roof: Roof, spots: Float32Array): Float32Array {
  const face = drawnHalf(2 * roof.halfDepth);
  const { hatch, chairs } = ROOF_KIT;
  const nodes: number[] = [];
  const add = (x: number, back: number, parent: number): number => {
    const at = roofPoint(roof, face - back, -x);
    const up = parent * AISLE_STRIDE;
    nodes.push(at.x, at.z, parent, parent < 0 ? 0 : detAtan2(nodes[up]! - at.x, nodes[up + 1]! - at.z));
    return nodes.length / AISLE_STRIDE - 1;
  };
  const out = add(hatch.x, hatch.back - HATCH_STEP, -1);
  const lanes = [Math.min(...chairs.x) - chairs.half - ROUND_CHAIRS.byWall, Math.max(...chairs.x) + chairs.half + ROUND_CHAIRS.byMiddle] as const;
  const [left, right] = lanes.map((x) => add(x, chairs.back - ROUND_CHAIRS.before, add(x, chairs.back + ROUND_CHAIRS.behind, out)));
  for (let at = 0; at < spots.length; at += ROOF_SPOT_STRIDE) {
    const dx = spots[at]! - roof.x;
    const dz = spots[at + 1]! - roof.z;
    const x = -(dx * roof.sin + dz * roof.cos);
    const back = face - (dx * roof.cos - dz * roof.sin);
    add(x, spots[at + 3]! > 0 ? chairs.back - CHAIR_BEFORE : back, 2 * x < lanes[0] + lanes[1] ? left! : right!);
  }
  return Float32Array.from(nodes);
}

/** Which face of its building (`FACADE_FACE`) an outside way hangs on. */
export function faceOf(way: WayUp, roof: Roof): number {
  const across = way.outX * roof.sin + way.outZ * roof.cos;
  if (Math.abs(across) < 0.5) return FACADE_FACE.back;
  return across > 0 ? FACADE_FACE.plusAcross : FACADE_FACE.minusAcross;
}

/** The world point `along` m from the ladder's middle toward the landings and `out` m from the wall. */
export function wayPoint(way: Pick<WayUp, "x" | "z" | "outX" | "outZ" | "sideX" | "sideZ">, along: number, out: number): { x: number; z: number } {
  return { x: way.x + way.sideX * along + way.outX * out, z: way.z + way.sideZ * along + way.outZ * out };
}

/** A height (m) one of the ladder's rungs is at, the others `LADDER.rung` apart: a wall's ladder has one level with the roof, the one in a top room is laid from its floor. */
export const rungBaseOf = (way: Pick<WayUp, "kind" | "foot" | "top">): number => (way.kind === WAY.hatch ? way.foot : way.top);

/** How near (m) the climber's line a body with its feet on the rungs is. */
const ON_LINE = 0.12;

/** Whether somebody with his feet at (x, feet, z) hangs on the ladder, and does not step onto it or off it. */
export function onLadder(way: WayUp, x: number, feet: number, z: number): boolean {
  const out = (x - way.x) * way.outX + (z - way.z) * way.outZ - LADDER.climber;
  const along = (x - way.x) * way.sideX + (z - way.z) * way.sideZ;
  return Math.abs(out) < ON_LINE && Math.abs(along) < ON_LINE && feet > way.foot + 0.02 && feet < way.top;
}

/** Where somebody on the roofs near (x, z) comes down to the street, into `out`: the foot of the nearest ladder, or the front door of the house whose hatch is nearer. False with no way up in the city. */
export function wayDown(map: Pick<OpenWorldMap, "ways" | "places">, x: number, z: number, out: { x: number; z: number }): boolean {
  const { ways } = map;
  if (ways === undefined) return false;
  let nearest: WayUp | null = null;
  let best = Infinity;
  for (let at = 0; at < ways.length; at++) {
    const way = ways[at]!;
    const gap = (way.x - x) * (way.x - x) + (way.z - z) * (way.z - z);
    if (gap >= best) continue;
    best = gap;
    nearest = way;
  }
  if (nearest === null) return false;
  const door = map.places[nearest.place]!;
  out.x = nearest.kind === WAY.hatch ? door.doorX : nearest.x + nearest.outX * LADDER.climber;
  out.z = nearest.kind === WAY.hatch ? door.doorZ : nearest.z + nearest.outZ * LADDER.climber;
  return true;
}

/** Where he stands off the ladder at a landing. */
export const landingSpot = (way: WayUp): { x: number; z: number } => wayPoint(way, OFF_LANDING.along, OFF_LANDING.out);

/** Each landing's floor, its rail along the outside and its rail across the far end; the ladder is held, not walked into. */
function wayBoxesOf(way: WayUp): RoofBox[] {
  const boxes: RoofBox[] = [];
  const box = (along0: number, along1: number, out0: number, out1: number, y0: number, y1: number): void => {
    const a = wayPoint(way, along0, out0);
    const b = wayPoint(way, along1, out1);
    boxes.push({ x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y0, y1 });
  };
  for (const y of way.landings) {
    box(LANDING.from, LANDING.to, 0, LANDING.out, y - LANDING.thick, y);
    box(LANDING.from, LANDING.to, LANDING.out - LANDING.bar, LANDING.out, y, y + LANDING.rail);
    box(LANDING.to - LANDING.bar, LANDING.to, 0, LANDING.out, y, y + LANDING.rail);
  }
  return boxes;
}

/** Where across `roof` the ladder of `way` comes up through its back parapet; null for one that does not (a lane's stands at an edge with none, a hatch's inside). */
export function ladderAcross(way: WayUp | undefined, roof: Roof): number | null {
  if (way === undefined || way.kind === WAY.hatch || faceOf(way, roof) !== FACADE_FACE.back) return null;
  return (way.x - roof.x) * roof.sin + (way.z - roof.z) * roof.cos;
}

/** A roof and all the walkers' physics needs to know of it: what stands on it and what hangs on its walls. */
export type RoofSolids = { roof: Roof; boxes: readonly RoofBox[] };

/** Whether a torso at (x, y, z) has some roof over it: in a room, on whichever floor. */
export function underARoof(roofs: readonly RoofSolids[], x: number, y: number, z: number): boolean {
  for (let at = 0; at < roofs.length; at++) if (y < roofs[at]!.roof.top && overRoof(roofs[at]!.roof, x, z)) return true;
  return false;
}

/** Every roof inside the walls with its solids, in the order of the lots' buildings. */
export function roofSolidsOf(lots: Pick<Lots, "buildings" | "places" | "backdropStart" | "ways">): RoofSolids[] {
  const wayOn = new Map(lots.ways.map((way) => [way.roof, way]));
  const frontageAt = new Map<string, Frontage>();
  for (const place of lots.places.slice(0, lots.backdropStart)) for (const frontage of homeFrontages([place])) frontageAt.set(`${place.x},${place.z}`, frontage);
  const roofs = roofsOf(lots);
  const range = rangeSiteOf(lots.places, roofs);
  return roofs.map((roof, at) => {
    const way = wayOn.get(at);
    return { roof, boxes: [...roofBoxesOf(roof, ladderAcross(way, roof), frontageAt.get(`${roof.x},${roof.z}`) ?? null), ...(way === undefined ? [] : wayBoxesOf(way)), ...rangeBoxesOf(range, at, roof)] };
  });
}
