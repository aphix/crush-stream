import { describe, expect, it } from "vitest";
import { MAT } from "../../kernel/material-ids.ts";
import { buildingPieces } from "../../present/facade-mesh.ts";
import { PREFAB, ROOFLINE } from "../constants.ts";
import { PREFABS } from "../catalog.ts";
import { faceBands, FACADE_FACE, isOpenStyle, OPEN_SIDE, roomPlaceOf, roomWindows, type RoomWindow } from "./facade-windows.ts";
import { buildingHeight, CORNICE_DEPTH, DEFAULT_STOREYS, levelsOf, MAX_STOREYS, MIN_STOREYS, OPENING, type InteriorPlan, type Opening } from "./interior-kinds.ts";
import { planInterior } from "./interior-plan.ts";
import { BAY, bayStackOf, drawnHalf } from "./openworld-facade-solids.ts";
import { planBlocks } from "./openworld-blocks.ts";
import { layOutLots } from "./openworld-lots.ts";
import { LANE, LANELESS_BLOCKS } from "./openworld-programme.ts";
import { roofPoint, type Roof, type RoofBox } from "./openworld-roofs.ts";
import { roofSolidsOf } from "./openworld-ways-up.ts";
import { type InteriorKind, type Place, SECTOR } from "./walk-graph.ts";

import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
const lots = layOutLots();
const plans = planBlocks(lots.geometry).playable;
/** The buildings with an interior. A room of its own inside one (`Place.host`) has no front: the windows there are its building's. */
const furnished = lots.places.filter((place) => place.interior !== undefined && place.host === undefined && place.doorNode === -1 && lots.places.indexOf(place) < lots.backdropStart);
/** A storey's nominal height (m), as the facade draws it above its ground band. */
const NOMINAL_STOREY = 3;
/** How far (m) an opening's edge may stand from its facade window's. */
const TOLERANCE = 0.03;
/** The lowest a window's sill may stand over its storey's floor (m): knee height for a room's, lower for the tall sashes over a drawn storefront, none for an office's curtain wall. */
const MIN_SILL: Record<InteriorKind, number> = { rowhome: 0.5, coffee: 0.5, bar: 0.5, office: 0, store: 0.5, school: 0, station: 0, laundry: 0.3, barber: 0.3, pizza: 0.3, garage: 0.5, club: 0, parlor: 0, market: 0.45, church: 0, shelter: 0, lofts: 0, cards: 0 };
const FACES = [FACADE_FACE.plusAcross, FACADE_FACE.street, FACADE_FACE.minusAcross, FACADE_FACE.back] as const;

/** The wall of `plan` on `face` at `level`: the street and back walls run across, the two party walls along the depth. */
function wallOn(plan: InteriorPlan, level: number, face: number) {
  return plan.walls.find((wall) => {
    if (wall.level !== level) return false;
    if (face === FACADE_FACE.street) return wall.axis === "across" && wall.fixed < plan.depth / 2;
    if (face === FACADE_FACE.back) return wall.axis === "across" && wall.fixed > plan.depth / 2;
    return wall.axis === "deep" && (face === FACADE_FACE.plusAcross ? wall.fixed > 0 : wall.fixed < 0);
  })!;
}

const covers = (opening: Opening, from: number, to: number, y0: number, y1: number, floor: number): boolean =>
  opening.centre - opening.width / 2 <= from + TOLERANCE && opening.centre + opening.width / 2 >= to - TOLERANCE && floor + opening.sill <= y0 + TOLERANCE && floor + opening.top >= y1 - TOLERANCE;

describe("given every place that has an interior", () => {
  it("when each window its facade shows to a room is looked for in the room's wall, then an opening stands on the same face and storey, as wide and as tall within a few centimetres, with a pane of glass over it", () => {
    const missing: string[] = [];
    for (const place of furnished) {
      const plan = planInterior(place);
      const windows = roomWindows(roomPlaceOf(place)!);
      for (const window of windows) {
        const floor = plan.floors[window.level]!;
        const opening = wallOn(plan, window.level, window.face).openings.find((candidate) => candidate.kind === OPENING.window && covers(candidate, window.along0, window.along1, window.y0, window.y1, floor));
        if (opening === undefined) missing.push(`${place.name} face ${window.face} level ${window.level}: no opening at ${window.along0.toFixed(2)}..${window.along1.toFixed(2)}, ${window.y0.toFixed(2)}..${window.y1.toFixed(2)}`);
        const street = window.face === FACADE_FACE.street || window.face === FACADE_FACE.back;
        const glazed = plan.panes.some((pane) => pane.level === window.level && Math.abs(pane.y0 - window.y0) < TOLERANCE && Math.abs(pane.y1 - window.y1) < TOLERANCE && Math.abs(Math.min(street ? pane.across0 : pane.deep0, street ? pane.across1 : pane.deep1) - window.along0) < TOLERANCE);
        if (!glazed) missing.push(`${place.name} face ${window.face} level ${window.level}: no glass at ${window.along0.toFixed(2)}`);
      }
      // The church's picture is in no window table: its colored panes hang inside the wall.
      if (isOpenStyle(place.style)) expect(windows.length, `${place.name}: windows its rooms look out of`).toBeGreaterThan(0);
    }
    expect(missing.slice(0, 3).join("; "), "facade windows without an opening and glass").toBe("");
  });

  it("when every window of every room is measured against its storey's floor, then its sill stands at least a set height above it, and under its ceiling", () => {
    const low: string[] = [];
    for (const place of furnished) {
      const plan = planInterior(place);
      for (const window of roomWindows(roomPlaceOf(place)!)) {
        const sill = window.y0 - plan.floors[window.level]!;
        if (sill < MIN_SILL[place.interior!] - 1e-9) low.push(`${place.name} face ${window.face} level ${window.level}: sill ${sill.toFixed(2)} m over the floor`);
      }
      for (const [level, bay] of bayStackOf(place.storeys).floors.entries()) if (place.interior === "rowhome" && bay.sill - plan.floors[level]! < MIN_SILL.rowhome) low.push(`${place.name} bay ${level}: sill ${(bay.sill - plan.floors[level]!).toFixed(2)} m over the floor`);
    }
    expect(low.slice(0, 3).join("; "), "sills too low").toBe("");
  });
});

describe("given a rowhome's bay stack", () => {
  const home = furnished.find((place) => place.interior === "rowhome")!;
  const plan = planInterior(home);

  it("when the street wall of each storey is read, then the room opens onto the bay's mouth from the floor up to the glass's head, with an alcove and three panes of glass round the bay's outline", () => {
    for (const [level, bay] of bayStackOf(home.storeys).floors.entries()) {
      const mouth = wallOn(plan, level, FACADE_FACE.street).openings.find((opening) => opening.kind === OPENING.bay);
      expect(mouth, `storey ${level} bay mouth`).toBeDefined();
      expect(mouth!.centre, `storey ${level} mouth centre`).toBeCloseTo(BAY.across, 6);
      expect(mouth!.width, `storey ${level} mouth width`).toBeCloseTo(BAY.width, 6);
      expect(plan.floors[level]! + mouth!.top, `storey ${level} mouth head`).toBeCloseTo(bay.head, 6);
      expect(plan.alcoves.filter((alcove) => alcove.level === level).length, `storey ${level} alcoves`).toBe(1);
      const panes = plan.panes.filter((pane) => pane.level === level && Math.min(pane.deep0, pane.deep1) < 0);
      expect(panes.length, `storey ${level} bay panes`).toBe(3);
      for (const pane of panes) expect(Math.abs(pane.y0 - bay.sill) + Math.abs(pane.y1 - bay.head), `storey ${level} pane heights off the bay window's`).toBeLessThan(1e-9);
    }
  });
});

describe("given the places at the ends of a block's faces", () => {
  const reach = lots.geometry.blockLength / 2;
  /** The block a place stands in (the blocks of a column share their centre's x). */
  const blockOf = (place: Place) => plans.reduce((best, block) => (hypot2(block.centreX - place.x, block.centreZ - place.z) < hypot2(best.centreX - place.x, best.centreZ - place.z) ? block : best));
  /** Whether the place's footprint touches its block's west or east end. */
  const atEnd = (place: Place): boolean => Math.abs(Math.abs(place.x - blockOf(place).centreX) + place.width / 2 - reach) < 1e-6;
  /** The lane lot of a place's block (none in a block without a lane). */
  const laneLotOf = (place: Place) => {
    const block = blockOf(place);
    if (LANELESS_BLOCKS.some((laneless) => laneless.row === block.row && laneless.column === block.column)) return undefined;
    return block.lots.find((lot) => lot.face === LANE.face && lot.index === LANE.at);
  };
  /** Whether the place's footprint touches the lane of its block, on the lane's own face. */
  const besideLane = (place: Place): boolean => {
    const lane = laneLotOf(place);
    if (lane === undefined || Math.abs(place.z - (lane.house.z0 + lane.house.z1) / 2) > TOLERANCE) return false;
    return Math.abs(place.x + place.width / 2 - lane.lot.x0) < 1e-6 || Math.abs(place.x - place.width / 2 - lane.lot.x1) < 1e-6;
  };

  const graveyard = lots.places.find((place) => place.sector === SECTOR.burial)!;
  /** Whether `x` is an edge of the graveyard, on its own face. */
  const onGraveyard = (place: Place, x: number): boolean => Math.abs(place.z - graveyard.z) < graveyard.depth && Math.abs(Math.abs(x - graveyard.x) - graveyard.width / 2) < 1e-6;
  const besideGraveyard = (place: Place): boolean => onGraveyard(place, place.x + place.width / 2) || onGraveyard(place, place.x - place.width / 2);

  it("when each place's open sides are read, then exactly the places at a block's end, beside its lane or beside the graveyard have one, and it stands on that edge", () => {
    let corners = 0;
    let lanesides = 0;
    for (const place of furnished) {
      const sides = [OPEN_SIDE.plusAcross, OPEN_SIDE.minusAcross].filter((side) => ((place.openSides ?? 0) & side) !== 0);
      expect(sides.length > 0, `${place.name} open side where it ends a block or stands by the lane or the graveyard`).toBe(atEnd(place) || besideLane(place) || besideGraveyard(place));
      if (atEnd(place)) corners++;
      if (besideLane(place)) lanesides++;
      for (const side of sides) {
        const x = place.x + detSin(place.yaw) * (side === OPEN_SIDE.plusAcross ? 1 : -1) * (place.width / 2);
        const lane = laneLotOf(place);
        const onLane = lane !== undefined && (Math.abs(x - lane.lot.x0) < 1e-6 || Math.abs(x - lane.lot.x1) < 1e-6);
        expect(Math.abs(Math.abs(x - blockOf(place).centreX) - reach) < 1e-6 || onLane || onGraveyard(place, x), `${place.name}: the open side stands on the block's end or the lane's or the graveyard's edge`).toBe(true);
      }
    }
    expect(corners, "places at a block's end").toBeGreaterThan(0);
    expect(lanesides, "places beside a lane").toBeGreaterThan(0);
  });

  it("when the side walls of an end-of-terrace house and a mid-terrace one are read, then the open side has windows on every storey and a side with a neighbour has none", () => {
    const corner = furnished.find((place) => place.interior === "rowhome" && atEnd(place) && place.openSides === OPEN_SIDE.minusAcross)!;
    const middle = furnished.find((place) => place.interior === "rowhome" && place.openSides === undefined)!;
    const cornerPlan = planInterior(corner);
    const middlePlan = planInterior(middle);
    for (let level = 0; level < cornerPlan.floors.length; level++) {
      expect(wallOn(cornerPlan, level, FACADE_FACE.minusAcross).openings.filter((opening) => opening.kind === OPENING.window).length, `corner house side windows on storey ${level}`).toBeGreaterThan(0);
      expect(wallOn(cornerPlan, level, FACADE_FACE.plusAcross).openings.length, `corner house party wall openings on storey ${level}`).toBe(0);
    }
    for (let level = 0; level < middlePlan.floors.length; level++) {
      for (const face of [FACADE_FACE.plusAcross, FACADE_FACE.minusAcross]) expect(wallOn(middlePlan, level, face).openings.length, `mid-terrace party wall openings on storey ${level}`).toBe(0);
    }
  });
});

describe("given the window table's bands and the drawn building", () => {
  const styles = ["rowbrick", "rowpainted", "coffee", "bar", "office", "cornerstore", "storefront", "garage", "supermarket"] as const;
  const BLOCK_HEIGHT = PREFABS[PREFAB.building].size[1];

  /** The y ranges (block metres) a face of the drawn building is cut into above the ground. */
  function drawnBands(style: (typeof styles)[number], face: number, storeys: number): [number, number][] {
    const out: [number, number][] = [];
    for (const piece of buildingPieces(style, MAT.BUILDING_WALL, false, storeys)) {
      const normal = piece[0].getAttribute("normal");
      const turned = (face * Math.PI) / 2;
      if (Math.abs(normal.getX(0) - detSin(turned)) > 1e-6 || Math.abs(normal.getZ(0) - detCos(turned)) > 1e-6) continue;
      piece[0].computeBoundingBox();
      const { min, max } = piece[0].boundingBox!;
      if (max.y > 0 && max.y < ROOFLINE + 1e-6 && Math.abs(max.x - min.x) + Math.abs(max.z - min.z) > 1) out.push([min.y, max.y]);
    }
    return out;
  }

  it("when each style's faces are drawn for every storey count, then every band the table lists is a band of the drawn face, a side face holds more bays than the street, and the roofline closes it", () => {
    for (const style of styles) {
      expect(isOpenStyle(style), `${style} is an open style`).toBe(true);
      for (const storeys of [MIN_STOREYS, DEFAULT_STOREYS, MAX_STOREYS]) {
        for (const face of FACES) {
          const drawn = drawnBands(style, face, storeys);
          for (const band of faceBands(style, face, storeys).bands) {
            expect(drawn.some(([y0, y1]) => Math.abs(y0 - band.y0) < 1e-4 && Math.abs(y1 - band.y1) < 1e-4), `${style} x${storeys} face ${face}: band ${band.y0.toFixed(2)}..${band.y1.toFixed(2)} drawn`).toBe(true);
          }
        }
        // A supermarket is wider than it is deep.
        if (style !== "supermarket") expect(faceBands(style, FACADE_FACE.plusAcross, storeys).bays, `${style} x${storeys} side bays`).toBeGreaterThan(faceBands(style, FACADE_FACE.street, storeys).bays);
        const bands = faceBands(style, FACADE_FACE.minusAcross, storeys).bands;
        expect(bands[bands.length - 1]!.y1, `${style} x${storeys} roofline`).toBeCloseTo(ROOFLINE, 6);
      }
    }
  });

  it("when a street face is read at every storey count in the building's own metres, then its ground band is the ground storey, its storeys are about three metres each and its cornice is the cornice's depth", () => {
    for (const style of styles) {
      const shop = style !== "rowbrick" && style !== "rowpainted";
      for (const storeys of [MIN_STOREYS, DEFAULT_STOREYS, MAX_STOREYS]) {
        const toMetres = buildingHeight(storeys, shop) / BLOCK_HEIGHT;
        const [ground, floors, cornice] = faceBands(style, FACADE_FACE.street, storeys).bands;
        expect(ground!.y1 * toMetres, `${style} x${storeys} ground band (m)`).toBeCloseTo(shop ? 4 : 3.6, 6);
        expect(((floors!.y1 - floors!.y0) * toMetres) / floors!.v1, `${style} x${storeys} one storey (m)`).toBeCloseTo(NOMINAL_STOREY, 0);
        expect(floors!.v1, `${style} x${storeys} repeats of the storey layer`).toBe(storeys - 1);
        expect((cornice!.y1 - cornice!.y0) * toMetres, `${style} x${storeys} cornice (m)`).toBeCloseTo(CORNICE_DEPTH, 6);
      }
    }
  });

  it("when a side face's plinth is read in the building's own metres, then it stands on the interior's raised ground floor, so its windows sit over the floor", () => {
    for (const place of furnished) {
      if (!isOpenStyle(place.style)) continue;
      const plinth = faceBands(place.style, FACADE_FACE.plusAcross, place.storeys).bands[0]!;
      const height = buildingHeight(place.storeys, place.interior !== "rowhome");
      expect((plinth.y1 * height) / BLOCK_HEIGHT, `${place.name}: plinth top in metres`).toBeCloseTo(levelsOf(place.interior!, place.storeys).floors[0]!, 6);
    }
  });
});

/** Of a window's opening this much (m) is looked at: into the wall from its face, and out before it. */
const OPENING_DEEP = { into: 0.3, before: 0.3 } as const;
/** Bodies that only touch share less than this (m). */
const TOUCHING = 0.01;

function boxOn(roof: Roof, out: readonly [number, number], across: readonly [number, number], y0: number, y1: number): RoofBox {
  const a = roofPoint(roof, out[0], across[0]);
  const b = roofPoint(roof, out[1], across[1]);
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z), y0, y1 };
}

/** The opening of a back or side window of the building under `roof`, in the world. */
function openingOf(roof: Roof, { face, along0, along1, y0, y1 }: RoomWindow): RoofBox {
  const { into, before } = OPENING_DEEP;
  const front = drawnHalf(2 * roof.halfDepth);
  if (face === FACADE_FACE.back) return boxOn(roof, [-front - before, into - front], [along0, along1], y0, y1);
  const side = face === FACADE_FACE.plusAcross ? 1 : -1;
  const wall = drawnHalf(2 * roof.halfWidth);
  return boxOn(roof, [front - along1, front - along0], [side * (wall - into), side * (wall + before)], y0, y1);
}

const meets = (a: RoofBox, b: RoofBox): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > TOUCHING && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > TOUCHING && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > TOUCHING;

describe("given the back and side windows of every room of the city", () => {
  const solids = roofSolidsOf(lots);
  /** Every building's walls up to its roof, and what stands on that roof. */
  const bodies = solids.map(({ roof, boxes }) => [boxOn(roof, [-drawnHalf(2 * roof.halfDepth), drawnHalf(2 * roof.halfDepth)], [-drawnHalf(2 * roof.halfWidth), drawnHalf(2 * roof.halfWidth)], 0, roof.top), ...boxes]);
  const own = (place: Place): number => solids.findIndex(({ roof }) => roof.x === place.x && roof.z === place.z);
  const looking = (place: Place): RoomWindow[] => roomWindows(roomPlaceOf(place)!).filter(({ face }) => face !== FACADE_FACE.street);

  it("when each is held against every other building and what stands on its roof, then nothing is in its opening or close before it", () => {
    const met: string[] = [];
    let windows = 0;
    for (const place of furnished) {
      const at = own(place);
      for (const window of looking(place)) {
        windows++;
        const opening = openingOf(solids[at]!.roof, window);
        if (bodies.some((boxes, other) => other !== at && boxes.some((box) => meets(box, opening)))) met.push(`${place.name}, floor ${window.level}`);
      }
    }
    expect(windows, "control: windows looked at").toBeGreaterThan(2000);
    expect(met.slice(0, 4)).toEqual([]);
  });

  it("when a house with a rear wing is compared with the same house without one, then the windows it has not are those its wing covers from sill to head", () => {
    let covered = 0;
    for (const place of furnished.filter(({ wing }) => wing !== undefined)) {
      const at = own(place);
      const kept = new Set(looking(place).map(({ along0, y0 }) => `${along0} ${y0}`));
      // A house's wing is the building laid right after it.
      const wing = bodies[at + 1]![0]!;
      for (const window of looking({ ...place, wing: undefined }).filter(({ face, along0, y0 }) => face === FACADE_FACE.back && !kept.has(`${along0} ${y0}`))) {
        covered++;
        const opening = openingOf(solids[at]!.roof, window);
        expect(meets(wing, opening) && wing.x0 <= opening.x0 && wing.x1 >= opening.x1 && wing.y1 >= opening.y1, `${place.name}: its wing covers the window it has not on floor ${window.level}`).toBe(true);
      }
    }
    expect(covered, "control: covered windows").toBeGreaterThan(200);
  });
});
