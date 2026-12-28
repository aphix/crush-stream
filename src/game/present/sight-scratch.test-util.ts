import { PROBE, PROBE_PAD, PROBE_X, PROBE_Y, PROBE_Z } from "./sight-scratch.ts";
import { type Occluder, probeIn } from "./spectate-cam.ts";

/** (x, y, z) is within `pad` of occluder `o`. */
export function inside(o: Occluder, x: number, y: number, z: number, pad: number): boolean {
  PROBE[PROBE_X] = x;
  PROBE[PROBE_Y] = y;
  PROBE[PROBE_Z] = z;
  PROBE[PROBE_PAD] = pad;
  return probeIn(o);
}
