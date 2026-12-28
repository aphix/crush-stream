import { describe, expect, it } from "vitest";
import { MAX_SEATS, SEAT_DRIVER, seatHip } from "./car-seats.ts";
import { CAR_STYLES } from "./car-variants.ts";
import { HEAD } from "./interior.ts";
import { BEARING, isSheetAt, NO_BEARING, seatMet, type CarRay, type SeatMeeting } from "./seat-body.ts";

const SEDAN = CAR_STYLES.sedan;
const hipOf = (seat: number) => seatHip(SEDAN, seat, { x: 0, y: 0, z: 0 });
/** A level shot from 5 m out on the driver's side (+x) across the car, at height `y` and depth `z`. */
const across = (y: number, z: number): CarRay => ({ x: 5, y, z, dirX: -1, dirY: 0, dirZ: 0 });
/** Those in the seats: the driver as `bearing` says, the rest as `others` lists them by seat. */
const seated = (bearing: number, others: readonly [seat: number, bearing: number][] = []): Int8Array => {
  const bearings = new Int8Array(MAX_SEATS).fill(NO_BEARING);
  bearings[SEAT_DRIVER] = bearing;
  for (const [seat, own] of others) bearings[seat] = own;
  return bearings;
};
const met = (ray: CarRay, bearings: Int8Array, reach = 20): SeatMeeting => seatMet(SEDAN, ray, bearings, reach, { seat: -1, head: false, along: 0 });

describe("given a driver in a sedan and a level shot across the car from his side", () => {
  const hip = hipOf(SEAT_DRIVER);
  /** Where an upright driver's head and chest are: his back leans away from the wheel. */
  const headY = hip.y + HEAD.up * 0.85;
  const headZ = hip.z - HEAD.up * 0.53;

  // mutation: sed -i 's/      out.head = ball === 0;/      out.head = false;/' src/game/vehicle/seat-body.ts
  it("when it passes at the height of his head, then it meets him in the head; at the height of his chest, in the body; a hand over his head, nobody", () => {
    const head = met(across(headY, headZ), seated(BEARING.upright));
    expect(head.seat, "at his head: the seat").toBe(SEAT_DRIVER);
    expect(head.head, "at his head").toBe(true);
    const chest = met(across(hip.y + 0.3, hip.z - 0.18), seated(BEARING.upright));
    expect(chest.seat, "at his chest: the seat").toBe(SEAT_DRIVER);
    expect(chest.head, "at his chest").toBe(false);
    expect(met(across(headY + HEAD.r + 0.1, headZ), seated(BEARING.upright)).seat, "over him").toBe(-1);
  });

  // mutation: sed -i 's/^    seatTurn(style, seat, bearings\[seat\]!, _turn);/    seatTurn(style, seat, 0, _turn);/' src/game/vehicle/seat-body.ts
  it("when he has ducked, then the same shot at his head's height passes over him", () => {
    expect(met(across(headY, headZ), seated(BEARING.upright)).seat, "control: upright it hits him").toBe(SEAT_DRIVER);
    expect(met(across(headY, headZ), seated(BEARING.ducked)).seat, "ducked").toBe(-1);
  });

  it("when somebody sits beside him, then the shot meets the one nearer the gun first, and from the other side the other", () => {
    const both = seated(BEARING.upright, [[SEAT_DRIVER + 1, BEARING.upright]]);
    const chest = { y: hip.y + 0.3, z: hip.z - 0.18 };
    expect(met(across(chest.y, chest.z), both).seat, "from his side").toBe(SEAT_DRIVER);
    expect(met({ x: -5, ...chest, dirX: 1, dirY: 0, dirZ: 0 }, both).seat, "from hers").toBe(SEAT_DRIVER + 1);
  });

  // mutation: sed -i 's/ || along >= out.along) continue;/) continue;/' src/game/vehicle/seat-body.ts
  it("when the ray ends before the car, then it meets nobody", () => {
    expect(met(across(hip.y + 0.3, hip.z - 0.18), seated(BEARING.upright), 3).seat).toBe(-1);
  });
});

describe("given the body of a sedan round its front seats", () => {
  const { x, y, z } = hipOf(SEAT_DRIVER);
  const at = (dx: number, dy: number, dz: number): boolean => isSheetAt(SEDAN, SEAT_DRIVER, x + dx, y + dy, z + dz);

  // mutation: sed -i 's/ \&\& z <= _hip.z + DOOR_AT.ahead//' src/game/vehicle/seat-body.ts
  it("when a bullet strikes it beside the seat, then it comes through the door; low ahead of the seat the engine stops it, and low behind the boot", () => {
    expect([at(0.45, 0.1, 0.1), at(0.45, 0.1, 1.4), at(0.3, 0.2, -1.6)], "door, engine, boot").toEqual([true, false, false]);
  });

  // mutation: sed -i '/^  if (y > _hip.y + DOOR_AT.over) return true;/d' src/game/vehicle/seat-body.ts
  it("when it strikes the pillar beside the driver's head, the rear one or the roof, then it comes through", () => {
    expect([at(0.29, 0.69, -0.42), at(0.22, 0.73, -1.26), at(0.1, 0.9, -0.1)], "beside his head, the rear one, the roof").toEqual([true, true, true]);
  });
});
