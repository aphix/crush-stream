import type { CarCover } from "../present/car-cover.ts";
import { hidingSight, type Sight } from "../present/spectate-cam.ts";
import type { DeformableCar } from "../vehicle/car.ts";

/** The race's side of the question: whether one is on, and the solids its course holds. */
type CourseSights = { readonly active: boolean; courseSight(): Sight | null };

/** Metres above a car's origin its cover sphere stands. */
const COVER_LIFT = 0.6;

/** Whether no camera sees `car` (list index `i`) this frame, so its tyre hold may wait: off every camera, or a wreck wholly behind a solid (`CarCover`). Needs the frame's `aim` of the witness and the cover. */
export function holdHidden(cover: CarCover, race: CourseSights, car: DeformableCar, stride: number, i: number, radius: number): boolean {
  if (stride === 0) return true;
  const sight = car.panelsFollow && race.active ? race.courseSight() : null;
  if (sight === null) return false;
  const p = car.group.position;
  return cover.hidden(i, hidingSight(sight), p.x, p.y + COVER_LIFT, p.z, radius);
}

/** A wheel may drift this share of a drawn pixel from where its skin's hold last read it, and never more than this many metres: the hold stands off by up to 3.3 times the drift (the sag pass lifts up to twice a shortfall), so the skin is drawn within half a pixel of one held every frame. */
const HOLD_DRIFT_PX = 0.15;
const HOLD_DRIFT_MAX = 0.008;

/** How far (m) the wheels of a car drawn at `metresPerPixel` may move under its skin before the tyre hold is found again: 0 for a car filling the view. */
export function holdDrift(metresPerPixel: number): number {
  return Math.min(HOLD_DRIFT_MAX, HOLD_DRIFT_PX * metresPerPixel);
}

/** Whether a car drawn small (skinned every 2nd or 4th frame) has its skin unwritten this frame, so its tyre hold may wait too: a wheel's move is laid with the next skin. */
export function holdWaits(stride: number, skinDeferred: boolean): boolean {
  return stride > 1 && skinDeferred;
}
