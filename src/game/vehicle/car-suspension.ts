import * as THREE from "three";
import { CLASSES, type VehicleClassId } from "./vehicle-classes.ts";
import { CLASS_LIFT } from "./constants.ts";
import type { CarFrame } from "./car-rig.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { C_H, HIT_SIZE, staticTop } from "../world/surfaces.ts";
import { LOAD_STATE, LoadTransfer } from "./car-load.ts";
import { detSin, detCos, detAtan } from "../kernel/physics-core.js";
import { GRAVITY } from "../kernel/constants.ts";

/**
 * The tyre springs and dampers of a body on the road (`stepFree`): a spring and a damper per corner push the physics body up, per
 * unit of the whole car's mass. The drawn body (the class lift group, `assignClass`) rides that body: the springs' own compression
 * is the body's own heave, pitch and roll, and only the load transfer (squat, dive and lean) is drawn on top.
 *
 * Per class: ride frequency f (Hz), one symmetric damping ratio ζ (a little under real bump/rebound, for arcade
 * bounce), total travel (m), split evenly into bump and droop with a hard stop at each end, and the unsprung over the sprung mass,
 * which hangs an upside-down body's wheels up their springs (0: they stay on their rest hubs). Per corner mass m:
 * k = m (2πf)², c = 2ζ √(k m); per unit mass ω² and 2ζω. Ranges: `.extraResearch` 2026-10-02-suspension-*.
 */
export const SPRINGS: Readonly<Record<VehicleClassId, { hz: number; zeta: number; travel: number; unsprung: number }>> = {
  sedan: { hz: 1.3, zeta: 0.3, travel: 0.13, unsprung: 0 },
  muscle: { hz: 1.6, zeta: 0.3, travel: 0.11, unsprung: 0 },
  police: { hz: 1.5, zeta: 0.35, travel: 0.13, unsprung: 0 },
  truck: { hz: 1.1, zeta: 0.25, travel: 0.22, unsprung: 0 },
  // Monster Jam: ζ 0.35-0.5; 0.42, the most of it that leaves a monster clearing the long jump's barrier. 1350 lb unsprung over 1650 lb sprung a corner.
  monster: { hz: 0.8, zeta: 0.42, travel: 0.45, unsprung: 0.82 },
  hatch: { hz: 1.45, zeta: 0.35, travel: 0.12, unsprung: 0 },
  suv: { hz: 1.15, zeta: 0.35, travel: 0.19, unsprung: 0 },
};

/** How far (m) a class's wheels reach below its body's rest ride (half its travel): further off its ground no wheel holds it, it flies. */
export function droop(cls: VehicleClassId): number {
  return SPRINGS[cls].travel / 2;
}

/** The distance (m) a bump stop keeps ahead of an upside-down body's hanging wheels: 3 in at a monster truck's 0.73 tyre scale, the design margin of a truck's full-bump clearance. */
export const BUMP_RESERVE = 0.055;

/** How far (m) a class's wheels hang up their springs from a body whose up is `upY` (< 0 upside down): the unsprung weight presses them toward the frame, held `BUMP_RESERVE` short of the bump stop. */
function invertedHang(cls: VehicleClassId, upY: number): number {
  const s = SPRINGS[cls];
  const w = 2 * Math.PI * s.hz;
  return Math.max(0, Math.min(archStop(cls) - BUMP_RESERVE, (s.unsprung * GRAVITY * Math.max(0, -upY)) / (w * w)));
}

/**
 * How far (m) each class's tyre can rise into its arch before its top meets the drawn skin over it: the rest clearance of the tightest of
 * the four wheels (the truck's are the rear ones, under the bed) less a centimetre (`arch-room.test.ts` reads the clearances off the meshes).
 * Past it the body lifts over the wheel instead of the tyre standing through the hood or the fender. The monster rides its whole travel
 * (its rear tyres are 47 mm under the bed at rest): its body's pitch and sag rows (`car-load.test.ts`, `wheel-rest.test.ts`) are built on it.
 */
const ARCH_ROOM: Readonly<Record<VehicleClassId, number>> = { sedan: 0.074, muscle: 0.048, police: 0.074, truck: 0.053, monster: Infinity, hatch: 0.074, suv: 0.074 };

/** How far (m) a drawn wheel and its body can come together: a class's spring stop, or its arch's room if that is less. */
/** Whether a class's tyres stay under its drawn skin: false for one whose tyres ride their whole travel into the body (the monster's bed), which no hold may lift off them. */
export function tyresUnderSkin(cls: VehicleClassId): boolean {
  return Number.isFinite(ARCH_ROOM[cls]);
}

function archStop(cls: VehicleClassId): number {
  return Math.min(droop(cls), ARCH_ROOM[cls]);
}

/** Numbers in a `Suspension.state` block. */
export const RIDE_STATE = 11 + LOAD_STATE;
/** Off the ground a seated wheel eases back onto its hub at this rate (1/s). */
const UNSEAT = 15;
/** A wreck's body eases onto its empty corners at this rate (1/s): 99 % in 1.2 s. */
const SETTLE = 4;
/** A spring offset that moved by less than this (m) in a step is at rest (`still`): the last-bit jitter of a parked car's load transfer. */
const SETTLED_SHIFT = 1e-6;
/** `frame.hullUnder`'s row: car-local x, z and height above the tyre plane. */
const HU_X = 0;
const HU_Z = 1;
const HU_H = 2;
const HU_SIZE = 3;

/** Body drop at corner `j` per metre of offset at corner `i`: the pose below is the mean heave plus pitch plus roll. */
function reach(frame: CarFrame, j: number, i: number): number {
  const [xj, , zj] = frame.wheels[j]!;
  const [xi, , zi] = frame.wheels[i]!;
  return (1 + Math.sign(xj * xi) + Math.sign(zj * zi)) / 4;
}

/** The body's up (its up axis's world y) from which it stands on its wheels: below it the springs and the body's lift are off. */
export const UPRIGHT_UP_Y = 0.5;

/** The face's normal along the body's up from below which a tyre's flank is down on it (within 15° of lying flat): its springs, along the body's up, are not under it. */
export const FLANK_UP_Y = 0.25;

/** The drawn body's class lift (m along its up) at up `upY`: the whole lift while upright, none once on its side, so a lifted body lying over is not drawn into the ground its stock hull rests on. */
export function bodyLift(lift: number, upY: number): number {
  return lift * Math.max(0, Math.min(1, upY / UPRIGHT_UP_Y));
}

/**
 * The offsets (`Suspension.offset`) a body resting on the corners of `gone` (bit i: wheel i is off) takes. The standing
 * springs are equal, so the least-offset pose that puts each empty hub's corner down at the underside's height there
 * (the pose is linear: Gauss-Seidel on the Gram system of the empty corners' rows), then the whole body up as far as any
 * underside point (it rests on the first to touch) or the standing wheels' arches (`stop` m of room over each tyre, `archStop`) need.
 * All zero on four wheels.
 */
export function sagOffsets(frame: CarFrame, lift: number, stop: number, gone: number, out: Float64Array): void {
  out.fill(0);
  if (gone === 0) return;
  const mu = [0, 0, 0, 0];
  for (let pass = 0; pass < 12; pass++) {
    for (let a = 0; a < 4; a++) {
      if (!((gone >> a) & 1)) continue;
      let r = -(lift + frame.sill[a]!);
      let g = 0;
      for (let b = 0; b < 4; b++) {
        if (!((gone >> b) & 1)) continue;
        let dot = 0;
        for (let i = 0; i < 4; i++) dot += reach(frame, a, i) * reach(frame, b, i);
        r -= dot * mu[b]!;
        if (a === b) g = dot;
      }
      mu[a]! += r / g;
    }
  }
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if ((gone >> j) & 1) out[i]! += reach(frame, j, i) * mu[j]!;
  const pitch = (out[0]! + out[1]! - out[2]! - out[3]!) / (4 * frame.halfBase);
  const roll = (out[1]! + out[3]! - out[0]! - out[2]!) / (4 * frame.halfTrack);
  const heave = (out[0]! + out[1]! + out[2]! + out[3]!) / 4;
  let raise = 0;
  for (const [x, z, h] of frame.underside) raise = Math.max(raise, -(lift + h) - (heave + z * pitch + x * roll));
  for (let j = 0; j < 4; j++) {
    if ((gone >> j) & 1) continue;
    let d = 0;
    for (let i = 0; i < 4; i++) d += reach(frame, j, i) * out[i]!;
    raise = Math.max(raise, -stop - d);
  }
  for (let i = 0; i < 4; i++) out[i]! += raise;
}

export class Suspension {
  /** Each wheel's body offset from its rest ride (m): − bump (compressed), + droop. `frame.wheels` order. */
  readonly offset = new Float64Array(4);
  /**
   * Each drawn wheel's lift off its rest hub (m, + up): on the ground it follows the ground under its tread (a bank's
   * edge, a crest, a twist the frame's one plane can't take), within its spring's stops of the body.
   */
  readonly seat = new Float64Array(4);
  /** A wreck's hub travel off the rest seats along the car (x, z per wheel, `frame.wheels` order; `DeformState.hubTravel`), written by the car before `step`: its drawn wheels are seated there. */
  readonly hubPlace = new Float64Array(8);
  /** The ground pose's load transfer (squat, dive, roll): the springs' resting offsets while it lasts. */
  private readonly load: LoadTransfer;
  private readonly target = new Float64Array(4);
  /** The `lift`, `stop` and `gone` that `target` was solved for (a wreck's wheel set is fixed until the next spawn). */
  private sagLift = NaN;
  private sagStop = NaN;
  private sagGone = -1;
  /** The body has ridden the load transfer since the spawn (a crash puts it back on its stock ride once). */
  private riding = false;
  /** The body group the springs carry (found once per spawn; null without a class lift). */
  private body: THREE.Object3D | null | undefined = undefined;
  /** The drawn body's extra rise (m) over the springs' ride while its underside rests on the ground (`bottomOut`). */
  private rise = 0;
  /** The class `lift` the body was last posed at (-1 before the first pose): the lift fades as the body rolls onto its side, however still its springs are. */
  private posedLift = -1;
  /** The last `step` posed nothing and moved no offset: the ride is at its fixed point (a car may sleep). */
  still = false;
  /** How far (m) a corner could compress on the last ride (`archStop`): an offset this far below zero is the bump stop. */
  room = 0;
  private readonly frame: CarFrame;

  constructor(frame: CarFrame) {
    this.frame = frame;
    this.load = new LoadTransfer(frame);
  }

  /** At rest on a new spawn: the body back on its stock ride. */
  reset(): void {
    const o = this.offset;
    if (this.body) {
      this.body.position.y -= (o[0]! + o[1]! + o[2]! + o[3]!) / 4 + this.rise;
      this.body.rotation.x = 0;
      this.body.rotation.z = 0;
    }
    o.fill(0);
    this.seat.fill(0);
    this.load.reset();
    this.rise = 0;
    this.posedLift = -1;
    this.riding = false;
    this.body = undefined;
  }

  /** The ride one slice leaves for the next, `RIDE_STATE` doubles into `buf` at `o`, or with `write` from it onto the body under `group`: a part tears off where the ride holds it (`detachPart`), so a replay restores it. */
  state(group: THREE.Object3D, buf: Float64Array, o: number, write: boolean): void {
    this.load.state(buf, o + 11, write);
    if (!write) {
      buf.set(this.offset, o);
      buf.set(this.seat, o + 4);
      buf[o + 8] = this.rise;
      buf[o + 9] = this.riding ? 1 : 0;
      buf[o + 10] = this.posedLift;
      return;
    }
    this.offset.set(buf.subarray(o, o + 4));
    this.seat.set(buf.subarray(o + 4, o + 8));
    this.rise = buf[o + 8]!;
    this.riding = buf[o + 9] !== 0;
    this.posedLift = buf[o + 10]!;
    this.body = group.getObjectByName(CLASS_LIFT) ?? null;
    if (this.posedLift >= 0) this.pose(this.posedLift);
  }

  /**
   * One slice for a car whose body pose is `group` (its matrixWorld current), class `cls` with body `lift`; `air` while no wheel
   * is on the ground. The group is the physics body, already sprung on its tyres (`stepFree`): the drawn body rides it with the
   * load transfer alone (squat, dive, roll: drawn only), each drawn wheel seated by what the physics tyre reads (`seatWheels`).
   * `free` false (a crash) puts the body back on its stock ride, then eases it down onto the corners of the wheels it has lost
   * (`gone`, bit i: `frame.wheels` i; `sagOffsets`; snapped at dt 0); the wheels are then the wreck's (`nudgeWheels` puts them on their
   * hubs). A `wreck` (its masses carry it) stands on the ground through its own cage (`stepFree`'s belly rows read the cage's bottom): the drawn body is that cage, so nothing bottoms out.
   * A wheel in `unheld` (bit i) stands on what the rigid step takes no row from (`slipsOffTop`): it is not seated there either.
   */
  step(group: THREE.Object3D, wheels: readonly THREE.Object3D[], cls: VehicleClassId, lift: number, free: boolean, air: boolean, gone: number, unheld: number, hit: Float64Array, dt: number, wreck = false, slide = 0, spinSpeed = 0): void {
    this.still = false;
    if (this.body === undefined) this.body = group.getObjectByName(CLASS_LIFT) ?? null;
    if (!free) {
      if (this.riding) {
        this.offset.fill(0);
        this.load.reset();
        this.riding = false;
        this.rise = 0;
        this.pose(lift);
        this.seat.fill(0);
      }
      this.sag(lift, archStop(cls), air || group.matrixWorld.elements[5]! < UPRIGHT_UP_Y ? 0 : gone, dt);
      return;
    }
    if (dt <= 0) return;
    const s = SPRINGS[cls];
    const w = 2 * Math.PI * s.hz;
    const stop = s.travel / 2;
    const room = archStop(cls);
    this.room = room;
    const e = group.matrixWorld.elements;
    this.load.step(e, dt, air, cls, w * w, slide, spinSpeed);
    let moved = !this.riding;
    let shift = moved ? Infinity : 0;
    this.riding = true;
    const was0 = this.offset[0]!;
    const was1 = this.offset[1]!;
    const was2 = this.offset[2]!;
    const was3 = this.offset[3]!;
    for (let i = 0; i < 4; i++) {
      const o = Math.max(-room, Math.min(stop, this.load.target[i]!));
      if (o !== this.offset[i]) moved = true;
      this.offset[i] = o;
    }
    // Still held up (`rise`) or sprung down on a compressed spring, the drawn body keeps bottoming out through a slice the hull is clear
    // in: a nose bouncing off a landing lifts it out for one slice (nothing touched: `airborne`), and dropping `rise` then sank the underside 4.7 cm.
    const off = this.offset;
    const sunk = this.rise > 0 || off[0]! < 0 || off[1]! < 0 || off[2]! < 0 || off[3]! < 0;
    const bottom = wreck || (air && !sunk) ? 0 : this.bottomOut(e, lift);
    const posed = this.seatWheels(e, hit, wheels, stop, room, air, gone, unheld, dt, invertedHang(cls, e[5]!) - (CLASSES[cls].lift - lift), wreck) || bottom !== this.rise || lift !== this.posedLift;
    shift = Math.max(shift, Math.abs(off[0]! - was0), Math.abs(off[1]! - was1), Math.abs(off[2]! - was2), Math.abs(off[3]! - was3));
    this.still = shift < SETTLED_SHIFT && Math.abs(bottom - this.rise) < SETTLED_SHIFT && Math.abs(lift - this.posedLift) < SETTLED_SHIFT;
    if (posed || moved) {
      this.rise = bottom;
      this.pose(lift);
    }
  }

  /** A wreck's offsets one slice nearer the corners it rests on (`sagOffsets`); `dt` 0 takes them at once. */
  private sag(lift: number, stop: number, gone: number, dt: number): void {
    if (lift !== this.sagLift || stop !== this.sagStop || gone !== this.sagGone) {
      sagOffsets(this.frame, lift, stop, gone, this.target);
      this.sagLift = lift;
      this.sagStop = stop;
      this.sagGone = gone;
    }
    const k = dt > 0 ? 1 - Math.exp(-SETTLE * dt) : 1;
    let moved = false;
    for (let i = 0; i < 4; i++) {
      const d = this.target[i]! - this.offset[i]!;
      if (d === 0) continue;
      this.offset[i] = Math.abs(d) < 1e-5 ? this.target[i]! : this.offset[i]! + d * k;
      moved = true;
    }
    if (moved) this.pose(lift);
  }

  /**
   * Each drawn wheel onto the surface under its tread (`seat`: its footprint's rise, `wheelContact`); off the ground back onto its hub.
   * A wheel hangs down to its droop (`stop`, half the travel) below its rest ride on the physics frame, as far as the physics tyre
   * reaches; up into its arch it stops `room` (`archStop`) above the body's ride there and lifts
   * that corner of the body beyond. A wheel in `gone` is a world object of its own (`stepLoose`): not seated. One in `unheld` eases back onto its
   * hub, as off the ground. A `wreck`'s wheel stands where its hub is along the car (`followHubs` put it there this slice): a face's shove carries it. True when it lifted one.
   */
  private seatWheels(e: readonly number[], hit: Float64Array, wheels: readonly THREE.Object3D[], stop: number, room: number, air: boolean, gone: number, unheld: number, dt: number, shift: number, wreck: boolean): boolean {
    const uy = e[5]!;
    let lifted = false;
    for (let i = 0; i < 4; i++) {
      if ((gone >> i) & 1) continue;
      const w = wheels[i]!;
      let s = this.seat[i]! * Math.exp(-UNSEAT * dt);
      if (!air && uy > UPRIGHT_UP_Y && ((unheld >> i) & 1) === 0) {
        // The lift that puts the tread on the surface: the wheel's footprint rise (`wheelContact`, the hub on its rest ride on the
        // physics pose). The hub's height picks the surface's layer.
        const need = hit[i * HIT_SIZE + C_H]!;
        const o = this.offset[i]!;
        s = Math.max(-stop, need);
        if (s > o + room) {
          this.offset[i] = s - room;
          lifted = true;
        }
      }
      // Along the world's vertical (the body's up leans a rolled wheel's hub sideways: over a ramp's edge it stood on the wrong side of it).
      const hub = this.frame.wheels[i]!;
      const hx = hub[0] + (wreck ? this.hubPlace[i * 2]! : 0);
      const hz = hub[2] + (wreck ? this.hubPlace[i * 2 + 1]! : 0);
      w.position.set(hx + s * e[1]!, hub[1] + s * uy + shift, hz + s * e[9]!);
      this.seat[i] = s;
    }
    return lifted;
  }

  /** The body's heave over its stock ride (m, + up): what a chase camera rides (`DriveCam`). */
  get heave(): number {
    const o = this.offset;
    return (o[0]! + o[1]! + o[2]! + o[3]!) / 4;
  }

  /** The body's pitch (rad, + nose up: front over rear). */
  get pitch(): number {
    const o = this.offset;
    return detAtan((o[0]! + o[1]! - o[2]! - o[3]!) / (4 * this.frame.halfBase));
  }

  /** The body's ride from the four offsets: heave, pitch (front over rear) and roll (+x side over −x), and `rise`. */
  private pose(lift: number): void {
    const body = this.body;
    if (!body) return;
    const o = this.offset;
    this.posedLift = lift;
    body.position.y = lift + this.heave + this.rise;
    body.rotation.x = -this.pitch;
    body.rotation.z = detAtan((o[1]! + o[3]! - o[0]! - o[2]!) / (4 * this.frame.halfTrack));
  }

  /**
   * How far (m, along the body's up) the drawn body, on the springs' ride, has to rise to bring its underside and bumper
   * corners out of the ground: it bottoms out on what is under it (a landing's nose, a dip's far wall, a ramp's edge)
   * instead of letting the springs press it through. 0 with the hull clear.
   */
  private bottomOut(e: readonly number[], lift: number): number {
    const ground = activeGround();
    const o = this.offset;
    const uy = e[5]!;
    if (uy < UPRIGHT_UP_Y) return 0;
    // The body group's turn (x then z, `pose`) and its place over the ground pose.
    const rx = -this.pitch;
    const rz = detAtan((o[1]! + o[3]! - o[0]! - o[2]!) / (4 * this.frame.halfTrack));
    const sx = detSin(rx);
    const cx = detCos(rx);
    const sz = detSin(rz);
    const cz = detCos(rz);
    const dy = lift + this.heave;
    let pen = 0;
    const hull = this.frame.hullUnder;
    for (let i = 0; i < hull.length; i += HU_SIZE) {
      const x = hull[i + HU_X]!;
      const z = hull[i + HU_Z]!;
      const h = hull[i + HU_H]!;
      const x1 = x * cz - h * sz;
      const y1 = x * sz + h * cz;
      const y = y1 * cx - z * sx + dy;
      const z2 = y1 * sx + z * cx;
      const px = e[0]! * x1 + e[4]! * y + e[8]! * z2 + e[12]!;
      const py = e[1]! * x1 + uy * y + e[9]! * z2 + e[13]!;
      const pz = e[2]! * x1 + e[6]! * y + e[10]! * z2 + e[14]!;
      // The ground nowhere higher here than this point less the depth found so far: it cannot bottom out deeper on it.
      if (staticTop(ground, px, px, pz, pz) - py <= pen) continue;
      const g = ground.heightAt(px, pz, py);
      if (g !== NO_FLOOR) pen = Math.max(pen, g - py);
    }
    return pen / uy;
  }
}
