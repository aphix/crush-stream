import { detAtan2 } from "../kernel/physics-core.js";
import type { TrackPath } from "./track.ts";

/** A road bends no more than this (1/m) along a straight: a driver sees far down a bend of 200 m radius. */
const STRAIGHT_CURV = 1 / 200;

/** The way (rad from −z toward +x) a car drives down the longest straight of `path`: by the middle of it. */
export function longestStraightBearing(path: TrackPath): number {
  const { count, curv, closed } = path;
  let middle = 0;
  let longest = 0;
  let run = 0;
  // A closed road's straight may run over its start: once more round finds it whole.
  for (let i = 0; i < (closed ? 2 * count : count); i++) {
    run = Math.abs(curv[i % count]!) < STRAIGHT_CURV ? run + 1 : 0;
    if (run <= longest || run > count) continue;
    longest = run;
    middle = (i - Math.floor(run / 2)) % count;
  }
  return detAtan2(path.tx[middle]!, -path.tz[middle]!);
}
