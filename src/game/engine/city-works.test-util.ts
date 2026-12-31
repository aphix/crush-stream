import { dayOf, hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { World } from "../world/race-world.test-util.ts";
import type { RepairPorts } from "./city-works.ts";

/** By thing: where it lies, for one that does not lie on its spot. */
export type Lies = Map<number, { x: number; z: number }>;

/** Takes the host's `crowd` to `hour` of its second day; the crowd second it is then. */
export function skipToHour(crowd: CivilianCrowd, hour: number): number {
  let seconds = 0;
  crowd.step(0, [], true);
  while (hourOfDay(tickAt(seconds), crowd.state.startHour) !== hour || dayOf(tickAt(seconds), crowd.state.startHour) < 1) seconds += 30;
  crowd.skipThrough(seconds);
  return seconds;
}

/** The course of `race` as the crew handles it. */
export function repairPortsOf(race: World["race"], lies: Lies = new Map()): RepairPorts {
  return {
    count: () => race.props.length,
    serial: () => race.propsSerial,
    broken: (out) => race.broken(out),
    isTakenAway: (index) => race.isTakenAway(index),
    isPole: (index) => race.isPole(index),
    isHeld: (index) => race.isHeld(index),
    isKept: () => false,
    canStand: (index) => race.canStand(index),
    takeAway: (index) => race.takeAway(index),
    passing: () => race.passing(),
    putAway: (index) => race.takeAwayWhole(index),
    mend: (index, swing) => race.mend(index, swing),
    reachOf: (index) => race.reachOf(index),
    placeOf: (index, out) => {
      const spot = race.props[index]!;
      const lie = lies.get(index) ?? spot;
      Object.assign(out, { x: spot.x, z: spot.z, lieX: lie.x, lieZ: lie.z, isDown: race.propKnocked(index) });
    },
  };
}
