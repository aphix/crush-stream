import type { World } from "../world/race-world.test-util.ts";
import type { RepairPorts } from "./city-works.ts";

/** By thing: where it lies, for one that does not lie on its spot. */
export type Lies = Map<number, { x: number; z: number }>;

/** The course of `race` as the crew handles it. */
export function repairPortsOf(race: World["race"], lies: Lies = new Map()): RepairPorts {
  return {
    count: () => race.props.length,
    serial: () => race.propsSerial,
    broken: (out) => race.broken(out),
    isTakenAway: (index) => race.isTakenAway(index),
    isHeld: (index) => race.isHeld(index),
    canStand: (index) => race.canStand(index),
    takeAway: (index) => race.takeAway(index),
    mend: (index, swing) => race.mend(index, swing),
    reachOf: (index) => race.reachOf(index),
    placeOf: (index, out) => {
      const spot = race.props[index]!;
      const lie = lies.get(index) ?? spot;
      Object.assign(out, { x: spot.x, z: spot.z, lieX: lie.x, lieZ: lie.z, isDown: race.propKnocked(index) });
    },
  };
}
