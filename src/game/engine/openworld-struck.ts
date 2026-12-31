import type { LookRay } from "../ai/civilians/civilian-look.ts";
import type { SoundMat } from "../present/hit-sound.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { Blow } from "../world/openworld/held-items.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import type { CarPick } from "./engine-openworld.ts";

/** What something of its size and force does to a car: what it is made of and how loud (m/s, as a hit of that speed) it is on metal (0: not at all), whether glass gives to it, and whether it strikes sparks. */
type Force = { readonly of: SoundMat; readonly loud: number; readonly breaks: boolean; readonly sparks: boolean };
/** A golf ball on a car's metal: a tick, however fast it came. */
export const BALL_FORCE: Force = { of: "plastic", loud: 2.2, breaks: true, sparks: true };
export const SHOT_FORCE: Force = { of: "steel", loud: 0, breaks: true, sparks: true };
/** What is swung, by what it is made of; a fist is a thump and nothing else. */
const SWUNG_LOUD = 5;
const FIST_LOUD = 1.6;
const SWUNG: Readonly<Record<Blow["of"], Force>> = {
  fist: { of: "rubber", loud: FIST_LOUD, breaks: false, sparks: false },
  wood: { of: "wood", loud: SWUNG_LOUD, breaks: true, sparks: false },
  steel: { of: "steel", loud: SWUNG_LOUD, breaks: true, sparks: true },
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
    car.shootGlass(hit.pane);
    return;
  }
  if (breaks && car.strikeFitting(hit.x, hit.y, hit.z)) {
    ports.sounds?.cityHit(force.of, "glass", Math.max(force.loud, FIST_LOUD), hit.x, hit.y, hit.z);
    return;
  }
  if (hit.pane === null && force.sparks) ports.shotSparks(hit.x, hit.y, hit.z, ray);
  if (force.loud > 0 && (hit.pane === null || !force.breaks)) ports.sounds?.cityHit(force.of, hit.pane === null ? "steel" : "glass", force.loud, hit.x, hit.y, hit.z);
}
