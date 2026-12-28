import { hypot2 } from "../../kernel/physics-core.js";
import { BODY_HIGH, BODY_LOW } from "./interior-aisle.ts";
import { footprintOf, stairBoxes, wallBoxes } from "./interior-draft.ts";
import { ceilingOver, FURNISHING, type Box, type Furnishing, type InteriorPlan } from "./interior-kinds.ts";

/** A spot in a plan (m). */
type Spot = { deep: number; across: number };
/** A seat of a plan as its way in is looked for: the hips' spot, the unit step its sitter faces, the piece he sits on and the floor it stands on. */
export type PlanSeat = Spot & { stepDeep: number; stepAcross: number; piece: Furnishing; level: number };
/** One way onto a seat: the spot stood on just before sitting, and the spot walked to, clear of the furniture. */
export type SeatWay = { stand: Spot; walk: Spot };

/** The seated clip's feet stand this far (m) ahead of the hips, so hips that go back by it leave the feet where they stood. */
export const HIPS_BACK = 0.3;
/** Half as wide as a walker is between two walls, and half as deep as he is stepping sideways between a chair and its table (m). */
const WALKER_HALF = 0.29;
const SIDEWAYS_HALF = 0.11;
/** He walks up to this far (m) before a seat with nothing solid under it, and no farther than this (m) along a row of seats to its end. */
const BEFORE = 0.45;
const ALONG_MOST = 2;
const ALONG_STEP = 0.1;
/** One steps over these from behind. */
const BACKLESS: Partial<Record<Furnishing["kind"], true>> = { stool: true, cardTable: true };

/** What a body meets on floor `level`: walls, stairs and every piece of furniture that stands there. */
function standingOn(plan: InteriorPlan, level: number): { box: Box; piece: Furnishing | null }[] {
  const floor = plan.floors[level]!;
  const out: { box: Box; piece: Furnishing | null }[] = [];
  const add = (box: Box, piece: Furnishing | null): void => {
    if (box.y1 > floor + BODY_LOW && box.y0 < floor + BODY_HIGH) out.push({ box, piece });
  };
  for (const wall of plan.walls) if (wall.level === level) for (const box of wallBoxes(wall, floor, ceilingOver(plan.floors, plan.topCeiling, level))) add(box, null);
  for (const flight of plan.stairs) for (const box of stairBoxes(flight, plan.floors[flight.level]!)) add(box, null);
  for (const piece of plan.furnishings) if (piece.level === level) add({ ...footprintOf(piece), y0: floor + piece.lift, y1: floor + piece.lift + piece.height }, piece);
  return out;
}

/** Whether a body `half` m wide at `at` is off `box`. */
const isOff = (box: Box, at: Spot, half: number): boolean => hypot2(Math.max(box.deep0 - at.deep, 0, at.deep - box.deep1), Math.max(box.across0 - at.across, 0, at.across - box.across1)) >= half;

/** The ways onto `seats`, seat by seat (none: nobody gets to it): onto a stool from behind it, to any other from in front where there is room before it, else along between the chair and its table from either end that is free. */
export function seatWays(plan: InteriorPlan, seats: readonly PlanSeat[]): SeatWay[][] {
  const levels = plan.floors.map((_, level) => (seats.some((seat) => seat.level === level) ? standingOn(plan, level) : []));
  return seats.map((seat) => {
    const { stepDeep, stepAcross, piece } = seat;
    const others = levels[seat.level]!.filter((each) => each.piece !== piece);
    const floor = plan.floors[seat.level]!;
    const from = (ahead: number, aside: number): Spot => ({ deep: seat.deep + stepDeep * ahead - stepAcross * aside, across: seat.across + stepAcross * ahead + stepDeep * aside });
    /** Sideways he goes by a chair he could push in, not by a wall or a table. */
    const passes = (at: Spot): boolean => others.every(({ box, piece: other }) => (other !== null && !FURNISHING[other.kind].solid) || isOff(box, at, SIDEWAYS_HALF));
    /** A walker stands there clear of everything, on a floor and not over the hole a stair comes up through. */
    const isRoom = (at: Spot): boolean =>
      others.every(({ box }) => isOff(box, at, WALKER_HALF)) && plan.slabs.some(({ y1, rect }) => Math.abs(y1 - floor) < BODY_LOW && at.deep > rect.deep0 && at.deep < rect.deep1 && at.across > rect.across0 && at.across < rect.across1);
    const own = { ...footprintOf(piece), y0: 0, y1: 0 };
    let ahead = HIPS_BACK;
    while (ahead > 0 && !passes(from(ahead, 0))) ahead -= 0.01;
    const stand = from(ahead, 0);
    const way = BACKLESS[piece.kind] === true ? -1 : 1;
    let off = way < 0 ? WALKER_HALF : BEFORE;
    while (!isOff(own, from(way * off, 0), WALKER_HALF)) off += 0.01;
    const straight = from(way * off, 0);
    if (ahead >= HIPS_BACK && isRoom(straight)) return [{ stand, walk: straight }];
    const ways: SeatWay[] = [];
    for (const side of [-1, 1]) {
      for (let along = WALKER_HALF; along <= ALONG_MOST; along += ALONG_STEP) {
        const walk = from(ahead, side * along);
        if (!passes(walk)) break;
        if (!isOff(own, walk, WALKER_HALF) || !isRoom(walk)) continue;
        ways.push({ stand, walk });
        break;
      }
    }
    return ways;
  });
}
