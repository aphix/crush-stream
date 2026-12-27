import * as THREE from "three";

/** Shafts are a low sun's: full up to the first height of the sun over the horizon (its sine: 16 degrees), none from the second (30 degrees). */
const LOW = 0.28;
const HIGH = 0.5;
/** The haze glows round the sun alone: full with the sun this near the middle of the picture (the cosine: 60 degrees), none with it abeam. */
const AHEAD = 0.5;
/** Weaker light than this in the haze is not worth its march. */
const FAINTEST = 0.02;

const toSun = new THREE.Vector3();

const ramp = (value: number, from: number, to: number): number => THREE.MathUtils.smoothstep(value, from, to);

/** How much of the light of `sun` the haze shows a camera with this world matrix (0 to 1). */
export function shaftStrength(sun: THREE.DirectionalLight, cameraWorld: THREE.Matrix4): number {
  toSun.subVectors(sun.position, sun.target.position).normalize();
  const { elements } = cameraWorld;
  const facing = -(toSun.x * elements[8]! + toSun.y * elements[9]! + toSun.z * elements[10]!);
  const strength = (1 - ramp(toSun.y, LOW, HIGH)) * ramp(facing, 0, AHEAD);
  return strength * sun.intensity < FAINTEST ? 0 : strength;
}
