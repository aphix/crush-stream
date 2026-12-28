import { detCos, detSin } from "../kernel/physics-core.js";
import { frontNeighbour, MAX_SEATS, SEAT_DRIVER, seatCount, seatDoorSide, seatHip } from "./car-seats.ts";
import type { BodyStyle } from "./car-variants.ts";
import { benchPlace, driverSeat, HEAD } from "./interior.ts";

/** How somebody holds himself in a seat: upright, ducked under the windows, or slumped with a bullet in him. */
export const BEARING = { upright: 0, ducked: 1, slumped: 2 } as const;
/** No one is in the seat (`seatMet`). */
export const NO_BEARING = -1;

/** An upper body turned about the hip: forward past upright and toward the car's middle (rad), and slid down in the seat (m). */
export type SeatTurn = { forward: number; inward: number; down: number };
type Turns = Record<"ducked" | "slumped", SeatTurn>;
/** The driver ducks sideways past the wheel and slumps with his chest on it (it stands 0.28 m ahead of his hip in every body). */
const DRIVER_TURNS: Turns = { ducked: { forward: 0.1, inward: 0.85, down: 0.1 }, slumped: { forward: 0.5, inward: 0.15, down: 0.02 } };
/** The one beside him ducks behind the dash and hangs forward. */
const BESIDE_TURNS: Turns = { ducked: { forward: 0.8, inward: 0.1, down: 0.08 }, slumped: { forward: 0.6, inward: -0.12, down: 0.05 } };
/** In the back the seat ahead leaves no room to bend forward: he slides down out of sight, or sags sideways. */
const BACK_TURNS: Turns = { ducked: { forward: -0.35, inward: 0.35, down: 0.28 }, slumped: { forward: -0.3, inward: 0.5, down: 0.08 } };

/** How a grown-up in `seat` of `style` is turned by `bearing`, into `out`: on a bench he leans back no further and sits no higher than its roof and back glass let him (`benchPlace`). */
export function seatTurn(style: BodyStyle, seat: number, bearing: number, out: SeatTurn): SeatTurn {
  const bench = frontNeighbour(seat) < 0 ? benchPlace(style) : null;
  if (bearing === BEARING.upright) {
    out.forward = bench === null ? -driverSeat(style).recline : -bench.lean;
    out.inward = 0;
    out.down = bench === null ? 0 : Math.max(0, bench.over);
    return out;
  }
  const turns = seat === SEAT_DRIVER ? DRIVER_TURNS : bench === null ? BESIDE_TURNS : BACK_TURNS;
  const { forward, inward, down } = bearing === BEARING.ducked ? turns.ducked : turns.slumped;
  out.forward = bench === null ? forward : Math.max(forward, -bench.lean);
  out.inward = inward;
  out.down = bench === null ? down : Math.max(down, bench.over);
  return out;
}

/** The body a bullet meets, as balls up the back from the hip (m); the first is the head. */
const BALLS = [HEAD, { up: 0.5, r: 0.2 }, { up: 0.3, r: 0.2 }, { up: 0.12, r: 0.2 }] as const;

/** Whom a ray meets in a car: the seat (-1: nobody), whether it is the head, and how far along the ray (m). */
export type SeatMeeting = { seat: number; head: boolean; along: number };
/** A ray in a car's frame (m; a unit direction). */
export type CarRay = { x: number; y: number; z: number; dirX: number; dirY: number; dirZ: number };

const _turn: SeatTurn = { forward: 0, inward: 0, down: 0 };
const _hip = { x: 0, y: 0, z: 0 };

/** The nearest of those in the seats of `style` that `ray` meets nearer than `reach` m, into `out`. `bearings`: how each seat's occupant holds himself, `NO_BEARING` for an empty seat. */
export function seatMet(style: BodyStyle, ray: CarRay, bearings: Int8Array, reach: number, out: SeatMeeting): SeatMeeting {
  out.seat = -1;
  out.head = false;
  out.along = reach;
  const seats = Math.min(MAX_SEATS, seatCount(style));
  for (let seat = 0; seat < seats; seat++) {
    if (bearings[seat] === NO_BEARING) continue;
    seatHip(style, seat, _hip);
    seatTurn(style, seat, bearings[seat]!, _turn);
    const rise = detCos(_turn.forward);
    const backX = -seatDoorSide(seat) * detSin(_turn.inward) * rise;
    const backY = detCos(_turn.inward) * rise;
    const backZ = detSin(_turn.forward);
    for (let ball = 0; ball < BALLS.length; ball++) {
      const { up, r } = BALLS[ball]!;
      const dx = _hip.x + backX * up - ray.x;
      const dy = _hip.y - _turn.down + backY * up - ray.y;
      const dz = _hip.z + backZ * up - ray.z;
      const middle = dx * ray.dirX + dy * ray.dirY + dz * ray.dirZ;
      const inside = r * r - (dx * dx + dy * dy + dz * dz - middle * middle);
      if (inside <= 0) continue;
      const along = middle - Math.sqrt(inside);
      if (along <= 0 || along >= out.along) continue;
      out.seat = seat;
      out.head = ball === 0;
      out.along = along;
    }
  }
  return out;
}

/** What a bullet comes through on its way to a seat: nothing gets through the engine or the boot (`solid`). */
export const BARRIER = { solid: 0, glass: 1, sheet: 2 } as const;
/** A door's sheet metal beside a seat: from this far (m) under the hip to this far over it, this far ahead of it and behind it, and at least this far outboard of it. */
const DOOR_AT = { under: 0.25, over: 0.6, ahead: 0.75, behind: 0.45, outboard: 0.1 } as const;

/** Whether the point (x, y, z) of a car's body (car frame) is mere sheet metal before `seat`: a pillar between the windows or the roof, all round over the doors, or the door beside its row. A pillar stands right beside the driver's head in most bodies. */
export function isSheetAt(style: BodyStyle, seat: number, x: number, y: number, z: number): boolean {
  seatHip(style, seat, _hip);
  if (y > _hip.y + DOOR_AT.over) return true;
  return Math.abs(x) >= Math.abs(_hip.x) + DOOR_AT.outboard && y >= _hip.y - DOOR_AT.under && z <= _hip.z + DOOR_AT.ahead && z >= _hip.z - DOOR_AT.behind;
}
