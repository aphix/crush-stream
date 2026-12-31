import * as THREE from "three";
import type { LookRay } from "../ai/civilians/civilian-look.ts";
import type { SoundMat } from "../present/hit-sound.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CRACK_CENTRE, type GlassName } from "../vehicle/car-core.ts";
import type { Dint } from "../vehicle/paint-hits.ts";
import type { Blow } from "../world/openworld/held-items.ts";
import type { CitySounds } from "./engine-audio-effects.ts";

/** What a ray met among the cars: the car (-1: none), the point, the distance, the glass pane hit (null: the body) and where on it (`crackSpot`), and whether that is paint, with the point on the undented car. */
export type CarPick = { car: number; x: number; y: number; z: number; along: number; pane: GlassName | null; spot: number; isPaint: boolean; readonly rest: THREE.Vector3 };
export const blankCarPick = (): CarPick => ({ car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null, spot: CRACK_CENTRE, isPaint: false, rest: new THREE.Vector3() });

/** What something of its size and force does to a car: what it is made of and how loud (m/s, as a hit of that speed) it is on metal (0: not at all), whether glass gives to it, whether it strikes sparks, and what it leaves in the paint (null: nothing). */
type Force = { readonly of: SoundMat; readonly loud: number; readonly breaks: boolean; readonly sparks: boolean; readonly dint: Dint | null };
/** A golf ball on a car's metal: a tick, however fast it came. */
export const BALL_FORCE: Force = { of: "plastic", loud: 2.2, breaks: true, sparks: true, dint: { radius: 0.03, depth: 0.0035, holed: false } };
export const SHOT_FORCE: Force = { of: "steel", loud: 0, breaks: true, sparks: true, dint: { radius: 0.032, depth: 0.0032, holed: true } };
/** What is swung, by what it is made of; a fist is a thump and nothing else. */
const SWUNG_LOUD = 5;
const FIST_LOUD = 1.6;
const SWUNG: Readonly<Record<Blow["of"], Force>> = {
  fist: { of: "rubber", loud: FIST_LOUD, breaks: false, sparks: false, dint: null },
  // A bat presses wide and shallow, a club's head small and sharp.
  wood: { of: "wood", loud: SWUNG_LOUD, breaks: true, sparks: false, dint: { radius: 0.095, depth: 0.012, holed: false } },
  steel: { of: "steel", loud: SWUNG_LOUD, breaks: true, sparks: true, dint: { radius: 0.048, depth: 0.0095, holed: false } },
};
export const forceOf = (blow: Blow): Force => SWUNG[blow.of];

/** What strikes a car needs of the engine. */
type StrikePorts = { cars(): readonly DeformableCar[]; shotSparks(x: number, y: number, z: number, ray: LookRay): void; sounds?: CitySounds; isClient(): boolean };

/** Something of `force` strikes the car at `hit` along `ray`: a pane cracks, then shatters; a lamp goes out and a mirror snaps off; its body takes it with a sound. On a guest's machine only what is seen and heard at once: the rest is the host's word. */
export function strikeCar(ports: StrikePorts, hit: CarPick, ray: LookRay, force: Force): void {
  const car = ports.cars()[hit.car];
  if (car === undefined) return;
  const breaks = force.breaks && !ports.isClient();
  if (breaks && hit.pane !== null) {
    // A pane that breaks is heard as every car's is (`AudioFeed`).
    car.shootGlass(hit.pane, hit.spot);
    return;
  }
  if (breaks && car.strikeFitting(hit.x, hit.y, hit.z)) {
    ports.sounds?.cityHit(force.of, "glass", Math.max(force.loud, FIST_LOUD), hit.x, hit.y, hit.z);
    return;
  }
  if (hit.isPaint && force.dint !== null && !ports.isClient()) car.dint(hit.rest, force.dint);
  if (hit.pane === null && force.sparks) ports.shotSparks(hit.x, hit.y, hit.z, ray);
  if (force.loud > 0 && (hit.pane === null || !force.breaks)) ports.sounds?.cityHit(force.of, hit.pane === null ? "steel" : "glass", force.loud, hit.x, hit.y, hit.z);
}
