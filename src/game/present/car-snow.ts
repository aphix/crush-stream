import type { DeformableCar } from "../vehicle/car.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";

/** A car under this speed (m/s) stands: the snow gathers on it. */
const STANDS = 0.6;
/** Seconds of play (minutes of the city's clock) in which a snowfall lays a full cap on a car. */
const GATHERS = 180;
/** On one that is driven no more than this share of a cap stays, a dusting; the wind takes the rest: at `WIND` m/s in about `BLOWN` s. */
const DUSTING = 0.24;
const WIND = 12;
const BLOWN = 9;
/** A blow, which changes its velocity faster than `JOLT` (m/s²), shakes this share of a cap off for each m/s it does. */
const JOLT = 150;
const SHAKEN = 0.09;
/** Leaned further than this (its up axis' height) the snow slides off it, in this many seconds. */
const TIPPED = 0.8;
const SLIDES = 0.6;
/** Further than this (m) between two frames it was put there. */
const PUT = 4;
/** What stands on it is told in steps this fine: under one the picture is the same. */
const STEPS = 48;
/** No two cars stood equally long: the least one that stands has of what lies on the ground. */
const LEAST_CAP = 0.72;

/** Per car: how much stands on it (NaN: not seen yet), then where it was (x, z) and its velocity. */
const AT_X = 1;
const AT_Z = 2;
const VX = 3;
const VY = 4;
const VZ = 5;
const ROW = 6;

/** The snow each car carries, by how long it has stood in it. Drawing only. */
export class CarSnow {
  private readonly rows: Float64Array;
  private lay = 0;

  constructor(cars: number) {
    this.rows = new Float64Array(cars * ROW).fill(NaN);
  }

  /** Once a frame: `dt` seconds of play later, the `cars` where they are drawn. */
  frame(cars: readonly DeformableCar[], dt: number): void {
    const lies = MATERIAL_SNOW.value;
    if (lies === 0 && this.lay === 0) return;
    const fell = Math.max(0, lies - this.lay);
    this.lay = lies;
    const { rows } = this;
    for (let c = 0; c * ROW < rows.length; c++) {
      const row = c * ROW;
      const car = cars[c];
      if (car === undefined || car.stored) {
        rows[row] = NaN;
        // Under a roof it holds none: what it carries when it comes out is what lies then.
        if (car !== undefined && car.standingSnow.value !== 0) car.setStandingSnow(0);
        continue;
      }
      const { position: p, quaternion: q } = car.group;
      const v = car.velocity;
      const speed = hypot3(v.x, v.y, v.z);
      const full = lies * (LEAST_CAP + (1 - LEAST_CAP) * ((c * 7) % 10) * 0.1);
      const dusting = DUSTING * lies;
      let snow = rows[row]!;
      const isPut = !(hypot2(p.x - rows[row + AT_X]!, p.z - rows[row + AT_Z]!) < PUT);
      if (Number.isNaN(snow) || isPut) snow = speed < STANDS ? full : dusting;
      else {
        const jolt = hypot3(v.x - rows[row + VX]!, v.y - rows[row + VY]!, v.z - rows[row + VZ]!);
        if (jolt > JOLT * dt) snow -= jolt * SHAKEN;
        if (1 - 2 * (q.x * q.x + q.z * q.z) < TIPPED) snow -= dt / SLIDES;
        else if (speed < STANDS || snow < dusting) snow += fell + (MATERIAL_SNOW.falls ? dt / GATHERS : 0);
        else snow -= (snow - dusting) * Math.min(1, (dt * speed) / (WIND * BLOWN));
        snow = Math.max(0, Math.min(full, snow));
      }
      rows[row] = snow;
      rows[row + AT_X] = p.x;
      rows[row + AT_Z] = p.z;
      rows[row + VX] = v.x;
      rows[row + VY] = v.y;
      rows[row + VZ] = v.z;
      const told = Math.round(snow * STEPS) / STEPS;
      if (told !== car.standingSnow.value) car.setStandingSnow(told);
    }
  }
}
