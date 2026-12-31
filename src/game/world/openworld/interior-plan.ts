import { detAtan2, detCos } from "../../kernel/physics-core.js";
import { CELLAR_EASE } from "../cellars.ts";
import { CUSTOMER_REACH, planAisle, planStandSpots, type CounterSide } from "./interior-aisle.ts";
import { Draft, flightHead, footprintOf, stairBoxes, wallBoxes } from "./interior-draft.ts";
import { roomPlaceOf, roomWindows } from "./facade-windows.ts";
import { layoutMarket } from "./interior-market.ts";
import { layoutBarber, layoutGarage, layoutLaundry, layoutPizza } from "./interior-shop-layouts.ts";
import { layoutBar, layoutCoffee, layoutLofts, layoutOffice, layoutRoofLadder, layoutRowhome, layoutSchool, layoutStation, layoutStore } from "./interior-layouts.ts";
import { layoutCards, layoutClub, layoutParlor } from "./interior-night-layouts.ts";
import { layoutChurch, layoutShelter } from "./interior-church-layouts.ts";
import { isTv, ceilingOver, FURNISHING, hasStairHall, isOwnRoom, MATTRESS_TOP, OPENING, PARTITION, PARTY_WALL, SHELL_WALL, SHOPFRONT, SIDE_DOORWAY, sideDoorAcross, SLEEPERS, STOOP_SEAT_HEIGHT, STOOP_SEAT_OUT, STOOP_SEAT_SPREAD, STREET_SKIN, streetDoorways, TURN, type Box, type Furnishing, type FurnishingKind, type InteriorPlan, type Opening, type Turn, type Wall } from "./interior-kinds.ts";
import { cellsOf, type Cell } from "./openworld-cells.ts";
import { seatWays, type PlanSeat, type SeatWay } from "./interior-seat-ways.ts";
import { drawnHalf } from "./openworld-facade-solids.ts";
import { SEAT } from "./street-seats.ts";
import { AISLE_STRIDE, BED_STRIDE, COUNTER_STRIDE, SEAT_STRIDE, STAND_COLUMNS, STAND_SPOTS, WAY, type InteriorKind, type Place } from "./walk-graph.ts";

const LAYOUTS = { rowhome: layoutRowhome, coffee: layoutCoffee, bar: layoutBar, office: layoutOffice, store: layoutStore, school: layoutSchool, station: layoutStation, laundry: layoutLaundry, barber: layoutBarber, pizza: layoutPizza, garage: layoutGarage, club: layoutClub, parlor: layoutParlor, market: layoutMarket, church: layoutChurch, shelter: layoutShelter, lofts: layoutLofts, cards: layoutCards } as const satisfies Record<InteriorKind, (draft: Draft) => void>;

/** What a plan is made from: the place's interior, its facade (the style's windows, and which sides are open), its footprint (m), whether it has a back door and whether a ladder goes up from its top room. */
type PlanPlace = Pick<Place, "interior" | "style" | "width" | "depth" | "storeys" | "openSides" | "backDoor" | "wing" | "wayUp" | "hostStoreys" | "sideDoor" | "studio">;

/** Places with this key have the same plan: share it. */
export function planKey(place: PlanPlace): string {
  return `${place.interior}:${place.style}:${place.width}:${place.depth}:${place.hostStoreys ?? place.storeys}:${place.openSides ?? 0}${place.backDoor === true ? ":back" : ""}${place.wing === undefined ? "" : `:wing${place.wing}`}${place.sideDoor === true ? ":side" : ""}${place.wayUp === WAY.hatch ? ":hatch" : ""}${place.studio === true ? ":studio" : ""}`;
}

/**
 * The plan of a place's interior: pure, the same for every peer. It is laid inside the building prop's drawn walls (`drawnHalf`), a skin short of them on every side, so no wall of it stands in
 * front of the facade's own picture, and it opens onto every window that picture shows (`roomWindows`).
 */
export function planInterior(place: PlanPlace): InteriorPlan {
  const roomPlace = roomPlaceOf(place);
  if (roomPlace === null) throw new Error("this place has no interior");
  const kind = roomPlace.interior;
  const draft = new Draft(kind, 2 * (drawnHalf(place.width) - STREET_SKIN), 2 * drawnHalf(place.depth), place.hostStoreys ?? place.storeys, roomWindows(roomPlace), place.backDoor === true, place.sideDoor === true);
  if (!isOwnRoom(kind)) {
    draft.groundFloor();
    draft.roof();
    for (let level = 0; level < draft.floors.length; level++) draft.envelope(level);
  }
  draft.studio = place.studio === true;
  LAYOUTS[kind](draft);
  if (place.sideDoor === true) draft.wallOffSideStrip();
  if (place.wayUp === WAY.hatch) layoutRoofLadder(draft);
  return draft.plan();
}

/** A solid in world metres: its plan rectangle's bounds and its heights. */
export type InteriorSolid = { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number };

const HALF_TURN = Math.PI / 2;
const QUARTER_COS = [1, 0, -1, 0] as const;
const QUARTER_SIN = [0, 1, 0, -1] as const;
/** Building yaws are quarter turns; a place off one cannot have its plan mapped by exact integer rotation. */
const QUARTER_TOLERANCE = 1e-6;

/** The place's map from plan coordinates to the world (the plan's front on the building's drawn front wall): a quarter-turn rotation, so every result is exact. */
class Frame {
  private readonly place: Pick<Place, "x" | "z" | "yaw" | "depth">;
  private readonly cos: number;
  private readonly sin: number;

  constructor(place: Pick<Place, "x" | "z" | "yaw" | "depth">) {
    this.place = place;
    const turns = place.yaw / HALF_TURN;
    if (Math.abs(turns - Math.round(turns)) > QUARTER_TOLERANCE) throw new Error(`an interior needs a building turned a quarter turn, not yaw ${place.yaw}`);
    const quarter = ((Math.round(turns) % 4) + 4) % 4;
    this.cos = QUARTER_COS[quarter]!;
    this.sin = QUARTER_SIN[quarter]!;
  }

  x(deep: number, across: number): number {
    const front = drawnHalf(this.place.depth) - deep;
    return this.place.x + front * this.cos + across * this.sin;
  }

  z(deep: number, across: number): number {
    const front = drawnHalf(this.place.depth) - deep;
    return this.place.z - front * this.sin + across * this.cos;
  }

  /** The yaw of a walking civilian facing `turn`: atan2(dirX, dirZ) of its world direction. */
  yaw(turn: Turn): number {
    const front = turn === TURN.front ? 1 : turn === TURN.back ? -1 : 0;
    const across = turn === TURN.right ? 1 : turn === TURN.left ? -1 : 0;
    const dirX = front * this.cos + across * this.sin;
    const dirZ = -front * this.sin + across * this.cos;
    return dirZ !== 0 ? (dirZ > 0 ? 0 : Math.PI) : dirX > 0 ? HALF_TURN : -HALF_TURN;
  }

  solid(box: Box): InteriorSolid {
    const xs = [this.x(box.deep0, box.across0), this.x(box.deep1, box.across1)];
    const zs = [this.z(box.deep0, box.across0), this.z(box.deep1, box.across1)];
    return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), y0: box.y0, y1: box.y1 };
  }
}

function planOf(place: PlanPlace): InteriorPlan {
  return planInterior(place);
}

const isInTheWay = (piece: Furnishing): boolean => FURNISHING[piece.kind].solid;

/** Every solid of the place's interior in world metres: wall runs beside each opening, slabs with their stairwells, stair treads and the furniture that blocks (`counts`). */
export function interiorSolids(place: Place, plan: InteriorPlan = planOf(place), counts: (piece: Furnishing) => boolean = isInTheWay): InteriorSolid[] {
  const frame = new Frame(place);
  const boxes: Box[] = [];
  for (const wall of plan.walls) boxes.push(...wallBoxes(wall, plan.floors[wall.level]!, ceilingOver(plan.floors, plan.topCeiling, wall.level)));
  for (const slab of plan.slabs) boxes.push({ ...slab.rect, y0: slab.y0, y1: slab.y1 });
  for (const flight of plan.stairs) boxes.push(...stairBoxes(flight, plan.floors[flight.level]!));
  for (const piece of plan.furnishings) {
    if (!counts(piece)) continue;
    const y0 = plan.floors[piece.level]! + piece.lift;
    boxes.push({ ...footprintOf(piece), y0, y1: y0 + piece.height });
  }
  return boxes.map((box) => frame.solid(box));
}

/** Bars one sees through, and what a walker passes but an eye does not see past. */
const SEEN_THROUGH: Partial<Record<FurnishingKind, true>> = { bars: true, rail: true };
const HIDES: Partial<Record<FurnishingKind, true>> = { plant: true, drape: true };

/** Every solid of the place's interior that hides what is behind it from an eye, in world metres. */
export function sightSolids(place: Place): InteriorSolid[] {
  return interiorSolids(place, undefined, (piece) => (isInTheWay(piece) && !SEEN_THROUGH[piece.kind]) || HIDES[piece.kind] === true);
}

/** The walls round another's stair in a building's shop (`Draft.wallOffSideStrip`): with the outer walls on its ground floor, but thin, and only as high as the shop. */
const isStripWall = (wall: Wall): boolean => wall.level === 0 && wall.shell && wall.thick < PARTY_WALL;

/** What a camera keeps clear of for a room of its own, in world metres: its walls, floors and ceilings, and the walls `building` has round its stair. */
export function ownRoomShell(room: Place, building: Place): InteriorSolid[] {
  const bare = { stairs: [], furnishings: [] };
  const [plan, shop] = [planOf(room), planOf(building)];
  return [...interiorSolids(room, { ...plan, ...bare }), ...interiorSolids(building, { ...shop, ...bare, slabs: [], walls: shop.walls.filter(isStripWall) })];
}

/** Where along its width the `index`th of a furnishing's `places` (seats, or sleepers) is (m from its middle). */
function seatOffset(piece: Furnishing, index: number, places: number = FURNISHING[piece.kind].seats): number {
  return (index - (places - 1) / 2) * (piece.width / places);
}

/** The hips' spot on the `index`th seat of `piece`, in plan metres. */
function hipsOn(piece: Furnishing, index: number): { deep: number; across: number } {
  const { seatAhead = 0 } = FURNISHING[piece.kind] as { seatAhead?: number };
  const [stepDeep, stepAcross] = turnStep(piece.facing);
  const offset = seatOffset(piece, index);
  return { deep: piece.deep + stepDeep * seatAhead + (stepDeep === 0 ? offset : 0), across: piece.across + stepAcross * seatAhead + (stepDeep === 0 ? 0 : offset) };
}

/** A seat of a plan the player may take: the floor under it and its top (m over the ground). */
type Sit = PlanSeat & { floor: number; top: number };
/** A plan's seats the player may take, each with its ways in: many houses share a plan. */
const SITS_OF = new WeakMap<InteriorPlan, { seat: Sit; ways: SeatWay[] }[]>();

/** Every seat of the furniture of `plan` the player may take, in plan metres. */
function sitsOf(plan: InteriorPlan): Sit[] {
  return plan.furnishings.flatMap((piece) => {
    const { seats: count, seatHeight, keptFor } = FURNISHING[piece.kind] as { seats: number; seatHeight: number; keptFor?: string };
    const [stepDeep, stepAcross] = turnStep(piece.facing);
    const floor = plan.floors[piece.level]!;
    return Array.from({ length: keptFor === undefined ? count : 0 }, (_, index) => ({ ...hipsOn(piece, index), stepDeep, stepAcross, piece, level: piece.level, floor, top: floor + seatHeight }));
  });
}

/** `Place.sits`: every seat of the furniture the player may take, a row for each way in. */
function sitRows(plan: InteriorPlan, frame: Frame): Float32Array {
  let sits = SITS_OF.get(plan);
  if (sits === undefined) {
    const seats = sitsOf(plan);
    sits = seatWays(plan, seats).map((ways, index) => ({ seat: seats[index]!, ways }));
    SITS_OF.set(plan, sits);
  }
  const rows: number[] = [];
  for (const { seat, ways } of sits) {
    const { deep, across, stepDeep, stepAcross, floor, top } = seat;
    const [hipX, hipZ] = [frame.x(deep, across), frame.z(deep, across)];
    const yaw = detAtan2(frame.x(deep + stepDeep, across + stepAcross) - hipX, frame.z(deep + stepDeep, across + stepAcross) - hipZ);
    for (const { stand, walk } of ways) rows.push(hipX, hipZ, yaw, top, frame.x(stand.deep, stand.across), frame.z(stand.deep, stand.across), frame.x(walk.deep, walk.across), frame.z(walk.deep, walk.across), -1, floor);
  }
  if (rows.length % SEAT.FLOATS !== 0) throw new Error("a seat's row is short");
  return Float32Array.from(rows);
}

/** Every sleeper's place in the beds on the floors of `plan` from `lowest` to `highest` (`Place.beds`), the lowest floor's first. */
function bedRows(plan: InteriorPlan, frame: Frame, lowest: number, highest: number): Float32Array {
  const rows: number[] = [];
  for (const piece of plan.furnishings) {
    const sleepers = piece.level < lowest || piece.level > highest ? 0 : (SLEEPERS[piece.kind] ?? 0);
    const alongDeep = piece.facing === TURN.front || piece.facing === TURN.back;
    for (let index = 0; index < sleepers; index++) {
      const offset = seatOffset(piece, index, sleepers);
      const deep = piece.deep + (alongDeep ? 0 : offset);
      const across = piece.across + (alongDeep ? offset : 0);
      rows.push(frame.x(deep, across), frame.z(deep, across), frame.yaw(piece.facing), plan.floors[piece.level]! + MATTRESS_TOP, plan.floors[piece.level]!);
    }
  }
  if (rows.length % BED_STRIDE !== 0) throw new Error("a bed's row is short");
  return Float32Array.from(rows);
}

/** The sleepers' places of the flat on floor `level` of `building`, a shop with rooms of its own. */
export function flatBeds(building: Place, level: number, plan: InteriorPlan = planOf(building)): Float32Array {
  return bedRows(plan, new Frame(building), level, level);
}

/** Plan direction a turn points, as (deep, across). */
function turnStep(turn: Turn): readonly [number, number] {
  return turn === TURN.front ? [-1, 0] : turn === TURN.back ? [1, 0] : turn === TURN.right ? [0, 1] : [0, -1];
}

/** What somebody sits up to and eats off, no lower than this (m): a sofa's table is not. */
const TABLES: Partial<Record<Furnishing["kind"], true>> = { table: true, desk: true, counter: true };
const LOWEST_TABLE = 0.6;
/** A table's edge is within this far (m) of the middle of whoever sits at it, and his plate's middle stands this far in from the edge. */
const TABLE_REACH = 0.7;
const PLATE_IN = 0.16;

/** The row of `Place.tables` for the seat of `piece` at (deep, across), which looks the way the piece does. */
function tableRow(plan: InteriorPlan, piece: Furnishing, deep: number, across: number): number[] {
  const floor = plan.floors[piece.level]!;
  const [stepDeep, stepAcross] = turnStep(piece.facing);
  for (const [at, table] of plan.furnishings.entries()) {
    if (TABLES[table.kind] !== true || table.level !== piece.level || table.height < LOWEST_TABLE) continue;
    const { deep0, deep1, across0, across1 } = footprintOf(table);
    const isBefore = stepDeep === 0 ? deep >= deep0 && deep <= deep1 : across >= across0 && across <= across1;
    const edge = stepDeep === 0 ? (stepAcross > 0 ? across0 - across : across - across1) : stepDeep > 0 ? deep0 - deep : deep - deep1;
    if (isBefore && edge > 0 && edge <= TABLE_REACH) return [edge + PLATE_IN, floor + table.lift + table.height, floor, table.kind === "counter" ? 0 : at + 1];
  }
  return [0, 0, floor, 0];
}

/** What the place's interior publishes: every seat (a rowhome's two stoop seats lead: x, z, yaw, height each) and the table before it (`Place.tables`), the customer's and clerk's spots at the counter the plan marks `serves` and the standing spots by it (`Place.standSpots`; null where there is none), and its aisle and standing room (`Place.aisle`, `Place.standRoom`; null where nobody is walked inside). */
type InteriorSpots = { seats: Float32Array; sits: Float32Array; tables: Float32Array; stoopSeats: number; sofa: Uint16Array | null; beds: Float32Array | null; counter: Float32Array | null; standSpots: Float32Array | null; aisle: Float32Array | null; standRoom: Uint16Array | null; posts: Float32Array | null; stair: Float32Array | null };

/** The police station's holding cells; null in any other place. */
export function placeCells(place: Place, plan: InteriorPlan): Cell[] | null {
  if (plan.kind !== "station") return null;
  const frame = new Frame(place);
  return cellsOf({
    half: plan.width / 2 - PARTY_WALL,
    back: plan.depth - STREET_SKIN - SHELL_WALL,
    floorY: plan.floors[0]!,
    ceilingY: ceilingOver(plan.floors, plan.topCeiling, 0),
    doorAcross: doorAcrossOf(plan.kind, place.width),
    at: (deep, across, turn) => ({ x: frame.x(deep, across), z: frame.z(deep, across), yaw: frame.yaw(turn) }),
    solid: (box) => frame.solid(box),
  });
}

/** Where those who work away from the counter stand (`FurnishingSpec.post`), in plan metres, at what and facing which way. */
function planPosts(plan: InteriorPlan): { deep: number; across: number; facing: Turn; top: number }[] {
  const posts = [];
  for (const piece of plan.furnishings) {
    const { post } = FURNISHING[piece.kind] as { post?: number };
    if (post === undefined) continue;
    const [stepDeep, stepAcross] = turnStep(piece.facing);
    const behind = piece.depth / 2 + post;
    posts.push({ deep: piece.deep - stepDeep * behind, across: piece.across - stepAcross * behind, facing: piece.facing, top: plan.floors[piece.level]! + piece.height });
  }
  return posts;
}

/** The stair of a room of its own (`Place.stair`), from inside its street door to where it ends in the room. */
function stairEnds(plan: InteriorPlan, frame: Frame, width: number): Float32Array | null {
  const flight = plan.stairs[0];
  if (plan.inner === null || flight === undefined) return null;
  const down = plan.floors[plan.room]! < plan.floors[plan.street]!;
  const head = flightHead(flight);
  const across = sideDoorAcross(width);
  return Float32Array.of(frame.x(down ? head : flight.deep0, across), frame.z(down ? head : flight.deep0, across), plan.floors[plan.street]!, frame.x(down ? flight.deep0 : head, across), frame.z(down ? flight.deep0 : head, across), plan.floors[plan.room]!);
}

/** Whether `piece` is a sofa that looks at a TV of its own floor. */
function isBeforeTv(plan: InteriorPlan, piece: Furnishing): boolean {
  if (piece.kind !== "sofa") return false;
  const [stepDeep, stepAcross] = turnStep(piece.facing);
  return plan.furnishings.some((tv) => isTv(tv) && tv.level === piece.level && (tv.deep - piece.deep) * stepDeep + (tv.across - piece.across) * stepAcross > 0);
}

export function interiorSpots(place: Place, plan: InteriorPlan = planOf(place)): InteriorSpots {
  const frame = new Frame(place);
  const rows: number[][] = [];
  const tableRows: number[][] = [];
  const sofa: number[] = [];
  const stoopSeats = place.interior === "rowhome" ? 2 : 0;
  const doorAcross = SHOPFRONT.rowhome[0].centre;
  for (let at = 0; at < stoopSeats; at++) {
    const across = doorAcross + (at === 0 ? -1 : 1) * STOOP_SEAT_SPREAD;
    rows.push([frame.x(-STOOP_SEAT_OUT, across), frame.z(-STOOP_SEAT_OUT, across), frame.yaw(TURN.front), STOOP_SEAT_HEIGHT]);
    tableRows.push([0, 0, 0, 0]);
  }
  for (const piece of plan.furnishings) {
    const spec = FURNISHING[piece.kind];
    for (let index = 0; index < spec.seats; index++) {
      const { deep, across } = hipsOn(piece, index);
      if (plan.kind === "rowhome" && isBeforeTv(plan, piece)) sofa.push(rows.length);
      rows.push([frame.x(deep, across), frame.z(deep, across), frame.yaw(piece.facing), plan.floors[piece.level]! + spec.seatHeight]);
      tableRows.push(tableRow(plan, piece, deep, across));
    }
  }
  const seats = new Float32Array(rows.length * SEAT_STRIDE);
  for (const [at, row] of rows.entries()) seats.set(row, at * SEAT_STRIDE);
  const tables = Float32Array.from(tableRows.flat());
  const serving = plan.furnishings.find((piece) => piece.serves);
  const sides = serving === undefined ? null : counterSides(serving);
  const planStands = sides === null ? new Float32Array(0) : planStandSpots(plan, sides.customer, sides.clerk);
  const posts = planPosts(plan);
  // A place without a counter has no staff to hold them (an easel at home).
  if (sides !== null) for (const [at, post] of posts.entries()) planStands.set([post.deep, post.across], 2 * (STAND_COLUMNS + STAND_SPOTS + at));
  const tree = planAisle(plan, doorAcrossOf(plan.kind, place.width), planStands);
  const aisle = tree === null ? null : new Float32Array(tree.deep.length * AISLE_STRIDE);
  if (tree !== null) for (let node = 0; node < tree.deep.length; node++) aisle!.set([frame.x(tree.deep[node]!, tree.across[node]!), frame.z(tree.deep[node]!, tree.across[node]!), tree.parent[node]!], node * AISLE_STRIDE);
  if (tree !== null) for (let node = 1; node < tree.deep.length; node++) aisle![node * AISLE_STRIDE + 3] = detAtan2(aisle![tree.parent[node]! * AISLE_STRIDE]! - aisle![node * AISLE_STRIDE]!, aisle![tree.parent[node]! * AISLE_STRIDE + 1]! - aisle![node * AISLE_STRIDE + 1]!);
  const standSpots = sides === null ? null : new Float32Array(planStands.length);
  for (let at = 0; standSpots !== null && at < planStands.length; at += 2) standSpots.set([frame.x(planStands[at]!, planStands[at + 1]!), frame.z(planStands[at]!, planStands[at + 1]!)], at);
  const counter = serving === undefined || sides === null ? null : counterSpots(plan, serving, sides, frame);
  // The beds over a shop are its flats' (`flatBeds`).
  const beds = plan.kind === "rowhome" || plan.kind === "shelter" ? bedRows(plan, frame, 0, plan.floors.length) : null;
  const postRows = posts.flatMap((post) => [frame.x(post.deep, post.across), frame.z(post.deep, post.across), frame.yaw(post.facing), post.top]);
  return { seats, sits: sitRows(plan, frame), tables, stoopSeats, sofa: sofa.length === 0 ? null : Uint16Array.from(sofa), beds, counter, standSpots, aisle, standRoom: tree === null ? null : Uint16Array.from(tree.room), posts: posts.length === 0 ? null : Float32Array.from(postRows), stair: stairEnds(plan, frame, place.width) };
}

/** The serving counter's two sides in plan metres (x deep, z across): the customer's spot at its front and the clerk's at its back, each with the way out from the counter and how far the counter runs along from it. */
function counterSides(counter: Furnishing): { customer: CounterSide; clerk: CounterSide } {
  const [stepDeep, stepAcross] = turnStep(counter.facing);
  const alongDeep = counter.facing === TURN.front || counter.facing === TURN.back;
  const centreDeep = counter.deep + (alongDeep ? 0 : counter.serveAt);
  const centreAcross = counter.across + (alongDeep ? counter.serveAt : 0);
  const lengthDeep = alongDeep ? 0 : counter.width / 2;
  const lengthAcross = alongDeep ? counter.width / 2 : 0;
  const side = (reach: number, outDeep: number, outAcross: number): CounterSide => {
    const x = centreDeep + outDeep * reach;
    const z = centreAcross + outAcross * reach;
    const ends = [1, -1].map((end) => -outAcross * (counter.deep + end * lengthDeep - x) + outDeep * (counter.across + end * lengthAcross - z));
    return { x, z, outX: outDeep, outZ: outAcross, alongMin: Math.min(...ends), alongMax: Math.max(...ends) };
  };
  return { customer: side(counter.depth / 2 + CUSTOMER_REACH, stepDeep, stepAcross), clerk: side(counter.depth / 2 + counter.clerkReach, -stepDeep, -stepAcross) };
}

function counterSpots(plan: InteriorPlan, counter: Furnishing, sides: { customer: CounterSide; clerk: CounterSide }, frame: Frame): Float32Array {
  const top = plan.floors[counter.level]! + counter.height;
  const { customer, clerk } = sides;
  const out = new Float32Array(2 * COUNTER_STRIDE);
  out.set([frame.x(customer.x, customer.z), frame.z(customer.x, customer.z), frame.yaw(((counter.facing + 2) % 4) as Turn), top]);
  out.set([frame.x(clerk.x, clerk.z), frame.z(clerk.x, clerk.z), frame.yaw(counter.facing), top], COUNTER_STRIDE);
  return out;
}

/** A column of the ground-floor envelope in world metres (full height: a prism stands from the ground). */
export type EnvelopeColumn = { x0: number; z0: number; x1: number; z1: number };

function columnOf(frame: Frame, box: Box): EnvelopeColumn {
  const { x0, z0, x1, z1 } = frame.solid(box);
  return { x0, z0, x1, z1 };
}

/** The ground lies this far (m) under a cellar's floor: under its slab. */
const CELLAR_CLEAR = 0.3;

/**
 * The ground floor's street, party and back walls as columns, the street and back ones running the building's whole width so neighbours' touch: whole but for the doorways, front and back (a window is
 * closed to a walker, who cannot pass a gap above a sill). The walls round another's stair (`isStripWall`) are none of them: they stand inside the building, and its solids hold them.
 */
export function interiorEnvelope(place: Place): EnvelopeColumn[] {
  const frame = new Frame(place);
  const columns: EnvelopeColumn[] = [];
  // A building with nothing of its own to walk in but the stair behind its side door: only its outer walls stand.
  if (place.interior === undefined) {
    const draft = new Draft("store", 2 * (drawnHalf(place.width) - STREET_SKIN), 2 * drawnHalf(place.depth), place.storeys);
    const side = { ...SIDE_DOORWAY, centre: sideDoorAcross(place.width) };
    const across = { from: -place.width / 2, to: place.width / 2 };
    draft.crossWall(0, STREET_SKIN + SHELL_WALL / 2, across.from, across.to, [side], true, SHELL_WALL);
    draft.crossWall(0, draft.depth - STREET_SKIN - SHELL_WALL / 2, across.from, across.to, [], true, SHELL_WALL);
    for (const end of [-1, 1]) draft.spineWall(0, end * (draft.width / 2 - PARTY_WALL / 2), STREET_SKIN, draft.depth - STREET_SKIN, [], true, PARTY_WALL);
    for (const wall of draft.walls) for (const box of wallBoxes(wall, 0, 1)) columns.push(columnOf(frame, box));
    return columns;
  }
  const plan = planOf(place);
  for (const wall of plan.walls) {
    if (wall.level !== 0 || !wall.shell || isStripWall(wall)) continue;
    const across = wall.axis === "across" ? { from: -place.width / 2, to: place.width / 2 } : {};
    const doorways = { ...wall, ...across, openings: wall.openings.filter((opening) => opening.kind === OPENING.door) };
    for (const box of wallBoxes(doorways, 0, 1)) columns.push(columnOf(frame, box));
  }
  return columns;
}

/** The club's cellar as the course's ground is sunk for it (`TrackSchema`'s `cellars`): its rim on even metres, inside the building before and behind and under its neighbours, whose floors hide it, on either side. */
export function cellarUnder(place: Place, plan: InteriorPlan = planOf(place)): { x0: number; z0: number; x1: number; z1: number; depth: number; well: EnvelopeColumn } {
  const frame = new Frame(place);
  const { x0, z0, x1, z1 } = frame.solid({ deep0: 0, deep1: plan.depth, across0: -plan.width / 2, across1: plan.width / 2, y0: 0, y1: 0 });
  const alongX = Math.abs(detCos(place.yaw)) > 0.5;
  const within = (from: number, to: number): [number, number] => [2 * Math.ceil(from / 2), 2 * Math.floor(to / 2)];
  const beyond = (from: number, to: number): [number, number] => [2 * Math.floor(from / 2) - CELLAR_EASE, 2 * Math.ceil(to / 2) + CELLAR_EASE];
  const [rimX0, rimX1] = alongX ? within(x0, x1) : beyond(x0, x1);
  const [rimZ0, rimZ1] = alongX ? beyond(z0, z1) : within(z0, z1);
  return { x0: rimX0, z0: rimZ0, x1: rimX1, z1: rimZ1, depth: CELLAR_CLEAR - plan.floors[plan.room]!, well: columnOf(frame, { ...plan.inner!.well, y0: 0, y1: 0 }) };
}

/** The place's own door: the doorway with the smallest `across` over every frontage bay, as the point on the street face where it stands. */
export function interiorDoor(kind: InteriorKind, width: number, depth: number, x: number, z: number, yaw: number): { x: number; z: number } {
  const frame = new Frame({ x, z, yaw, depth });
  const across = doorAcrossOf(kind, width);
  return { x: frame.x(0, across), z: frame.z(0, across) };
}

/** Where across the plan the place's own door stands: the doorway with the smallest `across` over every frontage bay. */
function doorAcrossOf(kind: InteriorKind, width: number): number {
  return Math.min(...streetDoorways(kind, width).map((opening) => opening.centre));
}

/**
 * A door leaf's gap to its jambs and head (m), and where its middle stands closed: a street door's this far (m) behind the drawn face, in the hole the facade's picture has there; a back door's this far
 * out of it, since the back wall's picture has none (`facades.ts` leaves that piece of wall out while the door is open).
 */
const LEAF_GAP = 0.025;
const LEAF_INSET = 0.08;
const BACK_LEAF_OUT = 0.03;
/** The vestibule behind a door (m): its depth past the wall, the room it leaves either side of the door, and its height over the door's head. */
const VESTIBULE_DEPTH = 1.2;
const VESTIBULE_SIDE = 0.25;
const VESTIBULE_HEADROOM = 0.3;

/** The face of the building a door is in: the street's (1, the building's local +x) or the back (-1). */
export const DOOR_FACE = { street: 1, back: -1 } as const;

/**
 * One door of a place, in world metres: its hinge's foot and the floor it stands on, unit directions along the closed leaf and into the room (the way it swings), the leaf's size, the doorway's
 * middle on the drawn face and the face it is on, the narrowed box a sight query of the doorway is centred on, and the vestibule behind it.
 */
export type DoorLeaf = {
  hingeX: number;
  hingeZ: number;
  floorY: number;
  closedX: number;
  closedZ: number;
  openX: number;
  openZ: number;
  width: number;
  height: number;
  x: number;
  z: number;
  face: (typeof DOOR_FACE)[keyof typeof DOOR_FACE];
  boxX: number;
  boxZ: number;
  vestibule: InteriorSolid;
  /** A plain steel leaf: the club's, the parlor's and the card room's. */
  steel?: boolean;
  /** A metal leaf with panes in a painted frame, in a shopfront's or an office's glass (`METAL_DOORS`). */
  metal?: boolean;
};

const METAL_DOORS: readonly InteriorKind[] = ["office", "school", "station", "store", "market", "laundry"];

type Doorway = { opening: Opening; face: DoorLeaf["face"] };

/** The vestibule room behind a doorway, in plan metres. */
function vestibuleRect(plan: InteriorPlan, { opening, face }: Doorway): { deep0: number; deep1: number; across0: number; across1: number } {
  const half = opening.width / 2 + VESTIBULE_SIDE;
  const wall = STREET_SKIN + SHELL_WALL;
  const deep0 = face === DOOR_FACE.street ? wall : plan.depth - wall - VESTIBULE_DEPTH;
  return { deep0, deep1: deep0 + VESTIBULE_DEPTH, across0: opening.centre - half, across1: opening.centre + half };
}

/** The street level's doorways a leaf hangs in: every one in the street wall but a roller door and a side door to another's room, whose leaf is that room's; then the back door. */
function doorways(plan: InteriorPlan): Doorway[] {
  const out: Doorway[] = [];
  const sideDoor = isOwnRoom(plan.kind) || hasStairHall(plan.kind) ? NaN : sideDoorAcross(plan.width);
  for (const wall of plan.walls) {
    if (wall.level !== plan.street || !wall.shell || wall.axis !== "across") continue;
    const face = wall.fixed < plan.depth / 2 ? DOOR_FACE.street : DOOR_FACE.back;
    for (const opening of wall.openings) if (opening.kind === OPENING.door && opening.rolls !== true && (opening.width !== SIDE_DOORWAY.width || opening.centre !== sideDoor)) out.push({ opening, face });
  }
  return out.sort((a, b) => b.face - a.face);
}

/** Every door of the place's ground floor, each with its vestibule: its street doors, then its back door if it has one. */
export function interiorDoors(place: Place, plan: InteriorPlan = planOf(place)): DoorLeaf[] {
  const frame = new Frame(place);
  const floorY = plan.floors[plan.street]!;
  return doorways(plan).map((doorway): DoorLeaf => {
    const { opening, face } = doorway;
    const deep = face === DOOR_FACE.street ? STREET_SKIN + LEAF_INSET : plan.depth + BACK_LEAF_OUT;
    const toLatch = opening.hungRight === true ? -1 : 1;
    const hinge = opening.centre - toLatch * (opening.width / 2 - LEAF_GAP);
    return {
      hingeX: frame.x(deep, hinge),
      hingeZ: frame.z(deep, hinge),
      floorY,
      closedX: frame.x(deep, hinge + toLatch) - frame.x(deep, hinge),
      closedZ: frame.z(deep, hinge + toLatch) - frame.z(deep, hinge),
      openX: frame.x(deep + face, hinge) - frame.x(deep, hinge),
      openZ: frame.z(deep + face, hinge) - frame.z(deep, hinge),
      width: opening.width - 2 * LEAF_GAP,
      height: opening.top - LEAF_GAP,
      x: frame.x(face === DOOR_FACE.street ? 0 : plan.depth, opening.centre),
      z: frame.z(face === DOOR_FACE.street ? 0 : plan.depth, opening.centre),
      face,
      boxX: frame.x(drawnHalf(place.depth), opening.centre),
      boxZ: frame.z(drawnHalf(place.depth), opening.centre),
      vestibule: frame.solid({ ...vestibuleRect(plan, doorway), y0: floorY, y1: floorY + opening.top + VESTIBULE_HEADROOM }),
      steel: isOwnRoom(plan.kind) && plan.kind !== "shelter",
      metal: face === DOOR_FACE.street && METAL_DOORS.includes(plan.kind),
    };
  });
}

/** What a walker at a door stands on and is closed in by while the room behind is not built: the vestibule's floor (from the ground), its two sides and its far end. */
export function vestibuleSolids(place: Place, plan: InteriorPlan = planOf(place)): InteriorSolid[] {
  const frame = new Frame(place);
  const floorY = plan.floors[plan.street]!;
  const boxes: Box[] = [];
  for (const doorway of doorways(plan)) {
    const room = vestibuleRect(plan, doorway);
    const end = doorway.face === DOOR_FACE.street ? room.deep1 : room.deep0;
    const top = floorY + doorway.opening.top + VESTIBULE_HEADROOM;
    const wall = PARTITION / 2;
    boxes.push(
      { ...room, y0: 0, y1: floorY },
      { ...room, across0: room.across0 - wall, across1: room.across0 + wall, y0: floorY, y1: top },
      { ...room, across0: room.across1 - wall, across1: room.across1 + wall, y0: floorY, y1: top },
      { ...room, deep0: end - wall, deep1: end + wall, y0: floorY, y1: top },
    );
  }
  return boxes.map((box) => frame.solid(box));
}
