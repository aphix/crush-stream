import { detCos, detSin } from "../../kernel/physics-core.js";
import { drawnSideX } from "../../vehicle/car-mesh.ts";
import { type BodyStyle, CAR_STYLES } from "../../vehicle/car-variants.ts";
import { DRIVER_SIDE } from "../../vehicle/constants.ts";
import { EVERYDAY_BODIES } from "../openworld-traffic/traffic-constants.ts";
import { ACTIVITY } from "./civilian-activity.ts";

/**
 * Getting into or out of a car by the driver's door (`DRIVER_SIDE`), and mirrored by the one across from it. Car space, all metres from the seat's H-point (`BodyStyle.seats.front`):
 * `across` outward on the driver's side, `along` toward the front. The person stands on the door spot, `outFromSeat` out and `behindSeat`
 * back from the H-point, her root (the feet's middle) on the ground, facing the car: car yaw less `DRIVER_SIDE` quarter turns.
 * Her seat top is `surfaceY` = the H-point's world height less `CAR_DOOR.hipOverSeat`, and her soles' height in the cabin `floorY` = its floor's (`BodyStyle.tubs`, the first) and `CAR_DOOR.soleOverFloor`.
 */
export const CAR_DOOR = {
  outFromSeat: 1.05,
  behindSeat: 0.4,
  /** While the door swings and stands open a person keeps this far back along the car from the spot: its rear edge sweeps past there. */
  behindDoor: 0.16,
  /** How far (rad) the door swings about its hinge at full open. */
  openRad: 0.8,
  /** A seated person's feet: ahead of her hips, and her soles over the cabin's floor (the drawn mat stands 3 cm over the tub), as a seated driver's (`FEET` in `interior.ts`). */
  footAhead: 0.7,
  soleOverFloor: 0.04,
  /** The hip joint stands this far over the seat top (a thigh's half thickness). */
  hipOverSeat: 0.075,
} as const;

/** A fingertip on the outer face stands this far off the drawn skin (m). */
const OFF_SKIN = 0.01;
/** The drawn pull handle is taken this far (m) ahead of its rear end, the end nearest her: the hatchback's is at the limit of her reach. */
const ALONG_HANDLE = 0.01;
/** The door is shoved shut at the rear end of its cut, this far over its hinge (m). */
const SHOVED_OVER_HINGE = 0.22;
/** The inner handle: ahead of the seat, about where the sedan's and the pickup's are drawn (nearer her, her upper arm folds into her chest), and in from the skin past the door's own thickness (m). */
const INNER_HANDLE = { aheadOfSeat: 0.35, overHinge: 0.09, offSkin: -0.075 } as const;

/** A point of the shut door: `across` and `along` from the seat's H-point, `up` over the ground (m). */
export type DoorPoint = { across: number; along: number; up: number };

/** The driver's door of a body as a hand finds it: its seat's top over the ground (m), the hinge it swings about, and where hands take it. */
export type HeldDoor = { seatTop: number; hinge: { across: number; along: number }; outsideHandle: DoorPoint; outsidePanel: DoorPoint; insideHandle: DoorPoint };

/** Where a hand takes the pull handle drawn on `style`'s driver's door (m, car space): its pocket is the one patch of the side's details inside the door cut. */
function drawnHandle({ details, door }: BodyStyle): { z: number; y: number } {
  const [rear, front] = door.aperture;
  const pocket = details?.patches.find(({ view, points }) => view === "side" && points.every(([z]) => z >= rear && z <= front));
  if (pocket === undefined) throw new Error("no pull handle is drawn on the driver's door");
  const heights = pocket.points.map(([, y]) => y);
  return { z: Math.min(...pocket.points.map(([z]) => z)) + ALONG_HANDLE, y: (Math.min(...heights) + Math.max(...heights)) / 2 };
}

function heldDoorOf(style: BodyStyle): HeldDoor {
  const { door, seats } = style;
  const [seatX, seatY, seatZ] = seats.front;
  const holdAt = (z: number, up: number, offSkin: number): DoorPoint => ({ across: drawnSideX(z, up, style) + offSkin - seatX, along: z - seatZ, up });
  const handle = drawnHandle(style);
  return {
    seatTop: seatY - CAR_DOOR.hipOverSeat,
    hinge: { across: door.hingeX - seatX, along: door.hingeZ - seatZ },
    outsideHandle: holdAt(handle.z, handle.y, OFF_SKIN),
    outsidePanel: holdAt(door.aperture[0], door.hingeY + SHOVED_OVER_HINGE, OFF_SKIN),
    insideHandle: holdAt(seatZ + INNER_HANDLE.aheadOfSeat, door.hingeY + INNER_HANDLE.overHinge, INNER_HANDLE.offSkin),
  };
}

/** The doors of the bodies residents drive; a patrol car's is the sedan's. A pose names no body: her seat's height, 3 cm or more apart between these, tells whose door she is at. */
export const HELD_DOORS: readonly HeldDoor[] = EVERYDAY_BODIES.map((id) => heldDoorOf(CAR_STYLES[id]));

/** The cabin is narrower at the back: a suspect sits this far (m) in from the bench's seat, or a stout one's arm is 11 cm through the side window. */
const BENCH_IN = 0.11;
/** Where a suspect rides: the far seat of a patrol car's back bench (seat 3), this far (m) across the cabin from its driver's seat and this far behind it. */
export const FAR_BACK_SEAT = { across: 2 * CAR_STYLES.police.seats.front[0] - BENCH_IN, behind: CAR_STYLES.police.seats.front[2] - CAR_STYLES.police.seats.rear![1] } as const;

/** From where a person stands at a patrol car's driver's door to where one stands at its far back door: so far (m) across the car and so far (m) back along it. */
export const FAR_BACK_DOOR = { across: 2 * (CAR_STYLES.police.seats.front[0] + CAR_DOOR.outFromSeat), behind: FAR_BACK_SEAT.behind } as const;

/** Seconds into the clip (`ACTIVITY.carIn`, `ACTIVITY.carOut`) the door starts and stops opening, and starts and stops closing. */
const DOOR_TIMES = {
  carIn: { openFrom: 0.3, openTo: 1, closeFrom: 1.8, closeTo: 2.6 },
  carOut: { openFrom: 0.2, openTo: 0.75, closeFrom: 1.55, closeTo: 2.3 },
} as const;

/** The door spot a car at (`carX`, `carZ`) facing `carYaw` on ground `groundY` gives a person: world x and z, her yaw, her feet's height, her seat top's, and her soles' on the cabin floor. */
export type DoorSpot = { x: number; z: number; yaw: number; feetY: number; surfaceY: number; floorY: number };

/** Into `out`: the door spot of a car of body `body`, at the driver's door or the `far` one across from it. Pure, so every peer fills the same spot. */
export function carDoorSpot(carX: number, carZ: number, carYaw: number, groundY: number, body: Pick<BodyStyle, "seats" | "tubs">, out: DoorSpot, far = false): void {
  const seatFront = body.seats.front;
  const side = far ? -DRIVER_SIDE : DRIVER_SIDE;
  const across = side * (seatFront[0] + CAR_DOOR.outFromSeat);
  const along = seatFront[2] - CAR_DOOR.behindSeat;
  const sine = detSin(carYaw);
  const cosine = detCos(carYaw);
  out.x = carX + across * cosine + along * sine;
  out.z = carZ - across * sine + along * cosine;
  out.yaw = carYaw - side * (Math.PI / 2);
  out.feetY = groundY;
  out.surfaceY = groundY + seatFront[1] - CAR_DOOR.hipOverSeat;
  out.floorY = groundY + body.tubs[0]![2] + CAR_DOOR.soleOverFloor;
}

/** What the door's openness reads of a civilian's pose: her activity and the seconds into it. */
type DoorClock = { activity: number; clock: number };

/**
 * `out[at]` = how far the driver's door stands open (0 shut, 1 at `CAR_DOOR.openRad`) `pose.clock` seconds into activity `pose.activity`; 0 for any other activity (a suspect led into a patrol car
 * or out of it moves no door: it is her cop's, `copDoorOpenness`). Pure in the clock. It takes the pose and an output slot, not numbers, so the drawing's frame, which asks it for every civilian at a car, allocates nothing.
 */
export function carDoorOpennessOf(pose: DoorClock, out: Float64Array, at: number): void {
  const times = pose.activity === ACTIVITY.carIn ? DOOR_TIMES.carIn : pose.activity === ACTIVITY.carOut ? DOOR_TIMES.carOut : null;
  if (times === null) {
    out[at] = 0;
    return;
  }
  const opening = Math.min(1, Math.max(0, (pose.clock - times.openFrom) / (times.openTo - times.openFrom)));
  const closing = Math.min(1, Math.max(0, (pose.clock - times.closeFrom) / (times.closeTo - times.closeFrom)));
  out[at] = opening * opening * (3 - 2 * opening) * (1 - closing * closing * (3 - 2 * closing));
}

const askedClock: DoorClock = { activity: 0, clock: 0 };
const asked = new Float64Array(1);

/** `carDoorOpennessOf` for a host that has the activity and the clock as numbers: the door it sets a car's by. */
export function carDoorOpenness(activity: number, clock: number): number {
  askedClock.activity = activity;
  askedClock.clock = clock;
  carDoorOpennessOf(askedClock, asked, 0);
  return asked[0]!;
}
