import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import type { GetawayPorts } from "../ai/openworld-crime/offence-source.ts";
import type { OpenWorldTraffic } from "../ai/openworld-traffic/openworld-traffic.ts";
import { MAX_SEATS, SEAT_DRIVER } from "../vehicle/car-seats.ts";

/** What a getaway asks of the open world. */
type GetawayWorld = {
  /** Null on a guest, whose suspects run on foot until the host says otherwise. */
  traffic(): OpenWorldTraffic | null;
  /** The seats of car `car` but the driver's that the city's own sit in (bit = seat). */
  riders(car: number): number;
  putOut(car: number, seat: number, how: number): number;
  /** The car `resident` got away in and still drives, -1 for none (`CarPeople.getawayCarOf`). */
  getawayCarOf(resident: number): number;
};

/** The cars suspects get away in: the traffic's, and whoever sits in one comes out of it as for a player who takes it. */
export function getawayPorts(world: GetawayWorld): GetawayPorts {
  return {
    findCar: (resident, x, z, bold, isClear, except) => world.traffic()?.carToTake(resident, x, z, bold, isClear, except) ?? -1,
    holdCar: (car, out) => {
      const traffic = world.traffic();
      if (traffic === null || !traffic.canTake(car, true)) return false;
      traffic.keepCar(car);
      return traffic.driverDoorSpotOf(car, out);
    },
    isOpenGround: (car, x, z, toX, toZ) => world.traffic()?.isOpenGround(car, x, z, toX, toZ) === true,
    openDoor: (car, radians) => world.traffic()?.openDriverDoor(car, radians),
    takeWheel: (car) => {
      const traffic = world.traffic();
      if (traffic === null) return false;
      if (traffic.isEmptyCar(car)) return true;
      const riders = world.riders(car);
      for (let seat = 1; seat < MAX_SEATS; seat++) if ((riders & (1 << seat)) !== 0) world.putOut(car, seat, OUT_HOW.fled);
      world.putOut(car, SEAT_DRIVER, OUT_HOW.pulled);
      return traffic.isEmptyCar(car);
    },
    driveOff: (car, resident) => world.traffic()?.stealCar(car, resident) ?? -1,
    isAtWheel: (resident) => world.getawayCarOf(resident) >= 0,
  };
}
