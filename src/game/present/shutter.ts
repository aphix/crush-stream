import * as THREE from "three";
import { uniform } from "three/tsl";
import type { UniformNode } from "three/webgpu";
import { BOOST_ZOOM_CAP } from "./boost-zoom.ts";
import type { PostDrive } from "./gpu-frame.ts";

/** Under the first speed (m/s) nothing is smeared, from the second on all of it: a parked car, a walk or a turn of the camera round one stays sharp. */
const PACE_FROM = 7;
const PACE_FULL = 22;
/** A full boost opens the shutter this much longer again: the world rushes, the car stays sharp. */
const BOOST_OPENS = 1;
/**
 * A camera was cut to another shot when it stands further than this (m) from where its last travel would have it (the hood view and the driver's eye are 1.4 m apart, and a fast car alone goes a metre in a frame),
 * when, with no travel to go by, it went faster than this (m/s), or when it turned by more than this in one frame (the cosine: 30 degrees). The motion target holds the jump.
 */
const CUT_METRES = 0.7;
const CUT_SPEED = 100;
const CUT_TURN = 0.87;

const here = new THREE.Vector3();
const speed = new THREE.Vector3();
const facing = new THREE.Vector3();

/** Tells a camera that was cut to another shot from one that travelled there. */
class CutWatch {
  private readonly at = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly travel = new THREE.Vector3();
  private travels = false;

  /** Whether `camera` was cut since the last call; true on the first, whose frame has no motion to go by. */
  jumped(camera: THREE.Camera, frameSeconds: number): boolean {
    const { at, look, travel } = this;
    here.setFromMatrixPosition(camera.matrixWorld);
    speed.subVectors(here, at).divideScalar(frameSeconds);
    facing.setFromMatrixColumn(camera.matrixWorld, 2);
    const strayed = this.travels ? speed.distanceTo(travel) * frameSeconds > CUT_METRES : speed.length() > CUT_SPEED;
    this.travels = !strayed && facing.dot(look) > CUT_TURN;
    at.copy(here);
    look.copy(facing);
    travel.copy(speed);
    return !this.travels;
  }
}

/** What a frame's motion is multiplied by to be that of the open shutter, for the shot of `camera`; 0 where nothing is smeared. */
export function shutterShare(camera: THREE.Camera, drive: PostDrive): UniformNode<"float"> {
  const watch = new CutWatch();
  return uniform(0).onRenderUpdate(() => {
    const { frameSeconds, pace, shutter, radial } = drive;
    if (frameSeconds <= 0 || watch.jumped(camera, frameSeconds)) return 0;
    return (shutter / frameSeconds) * THREE.MathUtils.smoothstep(pace, PACE_FROM, PACE_FULL) * (1 + (BOOST_OPENS * radial) / BOOST_ZOOM_CAP);
  });
}
