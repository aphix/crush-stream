import type * as THREE from "three";
import { uniform } from "three/tsl";
import type { UniformNode } from "three/webgpu";
import { BOOST_ZOOM_CAP } from "./boost-zoom.ts";
import type { PostDrive } from "./gpu-frame.ts";

/** Under the first speed (m/s) nothing is smeared, from the second on all of it: a parked car, a walk or a turn of the camera round one stays sharp. */
const PACE_FROM = 7;
const PACE_FULL = 22;
/** A full boost opens the shutter this much longer again: the world rushes, the car stays sharp. */
const BOOST_OPENS = 1;
/** A camera that moved further than this (m), and faster than this (m/s), in one frame was cut to another place: the motion target holds the jump. */
const CUT_METRES = 2.5;
const CUT_SPEED = 160;

/** Tells a camera that was cut to another place from one that travelled there. */
class CutWatch {
  private readonly at = [NaN, NaN, NaN];

  /** Whether `camera` jumped since the last call; true on the first, whose frame has no motion to go by. */
  jumped(camera: THREE.Camera, frameSeconds: number): boolean {
    const { elements } = camera.matrixWorld;
    const { at } = this;
    const moved = Math.sqrt((elements[12]! - at[0]!) ** 2 + (elements[13]! - at[1]!) ** 2 + (elements[14]! - at[2]!) ** 2);
    at[0] = elements[12]!;
    at[1] = elements[13]!;
    at[2] = elements[14]!;
    return !(moved <= Math.max(CUT_METRES, CUT_SPEED * frameSeconds));
  }
}

/** What a frame's motion is multiplied by to be that of the open shutter, for the shot of `camera`; 0 where nothing is smeared. */
export function shutterShare(camera: THREE.Camera, drive: PostDrive): UniformNode<"float"> {
  const watch = new CutWatch();
  return uniform(0).onRenderUpdate(() => {
    const { frameSeconds, pace, shutter, radial } = drive;
    if (watch.jumped(camera, frameSeconds) || frameSeconds <= 0) return 0;
    const speed = Math.min(1, Math.max(0, (pace - PACE_FROM) / (PACE_FULL - PACE_FROM)));
    return (shutter / frameSeconds) * speed * speed * (3 - 2 * speed) * (1 + (BOOST_OPENS * radial) / BOOST_ZOOM_CAP);
  });
}
