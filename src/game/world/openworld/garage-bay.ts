import type { z } from "zod";
import { PREFAB } from "../constants.ts";
import type { TrackSchema } from "../track-schema.ts";
import { ROLLER_DOOR, SHOP_FLOOR_Y } from "./interior-kinds.ts";
import type { Lots } from "./openworld-layout.ts";
import { PLACE_NAMES } from "./openworld-programme.ts";

type Prop = NonNullable<z.input<typeof TrackSchema>["props"]>[number];

/** The middle of the auto body garage's roller door on the drawn front (m), and its size: a truck drives in along +z, off the lane that runs along +x before it. */
export const GARAGE_DOOR = { x: -3.45, z: 45.42, width: ROLLER_DOOR.width, height: SHOP_FLOOR_Y + ROLLER_DOOR.top } as const;
/** From the curb to the door nothing stands: the tow truck swings across it with a car behind it, in from the left and out to the right. */
export const DRIVEWAY = { x0: -7.2, x1: -0.6, z0: 38.9, z1: 45.4 } as const;
/** The solid that stands in the doorway while the door is down goes by this name among the course's props. */
export const GARAGE_DOOR_STYLE = "garage-door";
const DOOR_THICK = 0.12;

/** Whether (x, z), or anything within `reach` m of it along the street, is on the driveway. */
export function isOnDriveway(x: number, z: number, reach = 0): boolean {
  return x > DRIVEWAY.x0 - reach && x < DRIVEWAY.x1 + reach && z > DRIVEWAY.z0 && z < DRIVEWAY.z1;
}

export function hasGarage(lots: Pick<Lots, "places">): boolean {
  return lots.places.some(({ name }) => name === PLACE_NAMES.garage);
}

/** The door as a solid of the course, in a city that has the garage. */
export function garageDoorProps(lots: Pick<Lots, "places">): Prop[] {
  if (!hasGarage(lots)) return [];
  return [{ prefab: PREFAB.invisibleWall, x: GARAGE_DOOR.x, z: GARAGE_DOOR.z + DOOR_THICK, yaw: 0, size: [GARAGE_DOOR.width, GARAGE_DOOR.height, DOOR_THICK], style: GARAGE_DOOR_STYLE }];
}
