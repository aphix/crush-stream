import * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { FADE_SECONDS, type FadeDoors } from "./fade-doors.ts";
import { BODY_FLOATS, readBody, writeBody } from "./pose-blend.ts";

/** A stalled frame takes a fade on by at most this long (s). */
const MAX_FRAME = 0.05;
/** A car that is farther than this (m) from where it was, and than twice its way since, was put there. */
export const PUT_M = 4;
/** Past this far (m) from the eye nobody sees a fade: none is drawn. */
const SEEN_M = 160;
/** A car put within this far (m) of where another is going stands for it (a kept car's stand-in): neither fades. */
const SAME_SPOT_M = 1;
/** A wreck that has gone is put away within this long (s), else it comes back. */
const CLEARED_MOST = 1;
/** Room (m) round the body's box for mirrors, bumpers and a dent, and over it for a roof's fittings. */
const ROOM = { x: 0.5, y: 0.6, z: 0.4 } as const;
/** Under the car (m), so its tyres are behind the door too. */
const SINK = 0.1;

const PHASE = { none: 0, going: 1, coming: 2, cleared: 3 } as const;
const _at = new THREE.Vector3();
const _size = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/**
 * The cars' fades, drawn only: on every machine that looks, from what it sees. A car that vanishes or is put elsewhere is drawn a third of a
 * second more where it stood, going, then where it stands now, coming. One whose way back is known ahead (`dueIn`: the race's respawn) goes
 * before it is moved, as the wreck it is. The sim's poses are lent to the draw (`lend`) and given back to the bit (`takeBack`).
 */
export class CarFades {
  private readonly doors: FadeDoors;
  private readonly phase = new Uint8Array(MAX_CARS);
  private readonly left = new Float32Array(MAX_CARS);
  /** Share each car's door is shut before a put known ahead. */
  private readonly due = new Float32Array(MAX_CARS);
  /** Each car as last seen: its pose, whether it was shown, its `placements`, and the car itself. */
  private readonly seen = new Float64Array(MAX_CARS * BODY_FLOATS);
  private readonly wasShown = new Uint8Array(MAX_CARS);
  private readonly placed = new Int32Array(MAX_CARS);
  private readonly was: (DeformableCar | null)[] = new Array<DeformableCar | null>(MAX_CARS).fill(null);
  /** Where a going car is drawn, and the sim's own pose while the draw has it. */
  private readonly held = new Float64Array(MAX_CARS * BODY_FLOATS);
  private readonly own = new Float64Array(MAX_CARS * BODY_FLOATS);
  private readonly ownShown = new Uint8Array(MAX_CARS);
  private readonly lent = new Uint8Array(MAX_CARS);
  /** 1 for a car whose place another has taken this frame, before its own turn came. */
  private readonly replaced = new Uint8Array(MAX_CARS);

  constructor(doors: FadeDoors) {
    this.doors = doors;
  }

  /** Nothing fades, and the next frame's cars are taken as they stand: a scene change, a replay. */
  forget(): void {
    this.phase.fill(0);
    this.due.fill(0);
    this.replaced.fill(0);
    this.was.fill(null);
  }

  /** One drawn frame: whether car `mine` (-1: none), the one his view rides with, was put elsewhere. */
  frame(cars: readonly DeformableCar[], wallDt: number, eye: THREE.Vector3, mine: number, dueIn: (car: number) => number): boolean {
    const dt = Math.min(MAX_FRAME, wallDt);
    const count = Math.min(cars.length, MAX_CARS);
    let isMinePut = false;
    for (let i = 0; i < count; i++) {
      const car = cars[i]!;
      const isShown = car.group.visible && !car.vaporized;
      const isNew = this.was[i] === null;
      const wasThere = this.wasShown[i] === 1;
      const isPut = !isNew && wasThere && isShown && this.isPut(i, car, wallDt);
      const { x, z } = car.group.position;
      const isGone = !isNew && wasThere && !isShown;
      if (isPut && i === mine) isMinePut = true;
      if (this.phase[i] !== PHASE.none) this.step(i, dt, car);
      const comes = isPut || (!isNew && isShown && !wasThere);
      if (comes && this.standsIn(i, x, z, cars, count, wallDt)) this.start(i, PHASE.none);
      else if (this.replaced[i] === 1) this.start(i, isShown ? PHASE.coming : PHASE.none);
      else if (isPut || isGone) {
        // Gone already at its old spot (`dueIn`, `clear`): straight on to the new one.
        if (this.due[i]! > 0.5 || this.phase[i] === PHASE.cleared || i === mine) this.start(i, isShown ? PHASE.coming : PHASE.none);
        else if (hypot2(this.seen[i * BODY_FLOATS]! - eye.x, this.seen[i * BODY_FLOATS + 2]! - eye.z) < SEEN_M) {
          for (let k = 0; k < BODY_FLOATS; k++) this.held[i * BODY_FLOATS + k] = this.seen[i * BODY_FLOATS + k]!;
          this.start(i, PHASE.going);
        } else this.start(i, isShown ? PHASE.coming : PHASE.none);
      } else if (comes) this.start(i, PHASE.coming);
      this.replaced[i] = 0;
      this.due[i] = isShown ? Math.max(0, 1 - dueIn(i) / FADE_SECONDS) : 0;
      this.wasShown[i] = isShown ? 1 : 0;
      this.placed[i] = car.placements;
      this.was[i] = car;
      readBody(car.group, this.seen, i);
    }
    this.hang(cars, count, eye);
    return isMinePut;
  }

  /** The wreck `car` is to be cleared away: it goes first, passing through the others, and is to be put away once this is false (`isCleared`). */
  clear(i: number, car: DeformableCar): boolean {
    if (this.phase[i] !== PHASE.cleared) {
      this.start(i, PHASE.cleared);
      car.ghost = true;
    }
    return this.left[i]! > 0;
  }

  /** Whether car `i` is a wreck that has gone (`clear`) and waits to be put away. */
  isCleared(i: number): boolean {
    return this.phase[i] === PHASE.cleared && this.left[i]! <= 0;
  }

  /** Whether car `i` is a wreck still going (`clear`); it is let be. */
  letBe(i: number): boolean {
    if (this.phase[i] !== PHASE.cleared) return false;
    this.start(i, PHASE.none);
    return true;
  }

  /** For the draw alone: a going car stands where it stood. */
  lend(cars: readonly DeformableCar[]): void {
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      if (this.phase[i] !== PHASE.going) continue;
      const { group } = cars[i]!;
      readBody(group, this.own, i);
      this.ownShown[i] = group.visible ? 1 : 0;
      this.lent[i] = 1;
      writeBody(group, this.held, i, group.rotation.order);
      group.visible = true;
    }
  }

  takeBack(cars: readonly DeformableCar[]): void {
    for (let i = 0; i < cars.length && i < MAX_CARS; i++) {
      if (this.lent[i] === 0) continue;
      const { group } = cars[i]!;
      this.lent[i] = 0;
      writeBody(group, this.own, i, group.rotation.order);
      group.visible = this.ownShown[i] === 1;
      group.updateMatrixWorld(true);
    }
  }

  private isPut(i: number, car: DeformableCar, wallDt: number): boolean {
    if (car !== this.was[i]) return true;
    const { x, z } = car.group.position;
    const moved = hypot2(x - this.seen[i * BODY_FLOATS]!, z - this.seen[i * BODY_FLOATS + 2]!);
    // A car stood again on its own spot changes nothing to be seen.
    return (car.placements !== this.placed[i] && moved > SAME_SPOT_M) || moved > PUT_M + 2 * hypot2(car.velocity.x, car.velocity.z) * wallDt;
  }

  private step(i: number, dt: number, car: DeformableCar): void {
    this.left[i] = this.left[i]! - dt;
    if (this.phase[i] === PHASE.cleared) {
      // Nobody put it away after all, or it was stood again, repaired.
      if (car.crashed && this.left[i]! > -CLEARED_MOST) return;
      car.ghost = false;
    } else if (this.left[i]! > 0) return;
    this.start(i, this.phase[i] !== PHASE.coming && car.group.visible ? PHASE.coming : PHASE.none);
  }

  private start(i: number, phase: number): void {
    this.phase[i] = phase;
    this.left[i] = FADE_SECONDS;
  }

  /** Whether another car is going from (x, z), or leaves it this very frame: the one that comes there stands in for it, so that one is gone at once. */
  private standsIn(i: number, x: number, z: number, cars: readonly DeformableCar[], count: number, wallDt: number): boolean {
    for (let j = 0; j < count; j++) {
      if (j === i) continue;
      if (this.phase[j] === PHASE.going && hypot2(this.held[j * BODY_FLOATS]! - x, this.held[j * BODY_FLOATS + 2]! - z) <= SAME_SPOT_M) {
        this.start(j, cars[j]!.group.visible ? PHASE.coming : PHASE.none);
        return true;
      }
      // Its turn is still to come: what was seen of it is the last frame's.
      if (j < i || this.wasShown[j] === 0 || this.was[j] === null || hypot2(this.seen[j * BODY_FLOATS]! - x, this.seen[j * BODY_FLOATS + 2]! - z) > SAME_SPOT_M) continue;
      if (cars[j]!.group.visible && !this.isPut(j, cars[j]!, wallDt)) continue;
      this.replaced[j] = 1;
      return true;
    }
    return false;
  }

  private hang(cars: readonly DeformableCar[], count: number, eye: THREE.Vector3): void {
    for (let i = 0; i < count; i++) {
      const share = this.left[i]! / FADE_SECONDS;
      const phase = this.phase[i];
      const shut = phase === PHASE.none ? this.due[i]! : phase === PHASE.coming ? share : Math.min(1, 1 - share);
      if (shut <= 0) continue;
      const { group, frame } = cars[i]!;
      if (phase === PHASE.going) _at.fromArray(this.held, i * BODY_FLOATS);
      else _at.copy(group.position);
      if (hypot2(_at.x - eye.x, _at.z - eye.z) > SEEN_M) continue;
      if (phase === PHASE.going) _turn.fromArray(this.held, i * BODY_FLOATS + 3);
      else _turn.copy(group.quaternion);
      _at.y -= SINK;
      const { half } = frame;
      this.doors.add(_at, _turn, _size.set(2 * half.x + ROOM.x, 2 * half.y + ROOM.y, 2 * half.z + ROOM.z), Math.min(1, shut));
    }
  }
}
