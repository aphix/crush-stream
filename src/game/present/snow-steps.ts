import * as THREE from "three";
import { SPECIES, SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { ANIMAL_STILL_SPEED, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { type AnimalPoses, type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SNOW_HEIGHT } from "../vehicle/snow-relief.ts";
import { activeGround } from "../world/ground.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import { LEG_SWING, PAW_FORWARD, PAW_HEIGHT, sitPitchOf } from "./animal-figure.ts";
import { ANIMAL_SHAPES, type AnimalShape } from "./animal-shapes.ts";
import { LANDS, LANDS_AT, landsAhead, SETTLE_UNDER } from "./civilian-anim-walk.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { PARTS } from "./ragdoll-body.ts";
import { type SnowPrinter, SnowPress } from "./snow-press.ts";
import { FOOTPRINT, FP, KIND, SHOE } from "./snow-tracks.ts";

/**
 * The feet of whoever is drawn without a body of the dummies' world, and what else of them is in the snow. One rule and no list: a part presses where it is drawn if that is in the snow, whatever
 * its owner is about. Posed people (`posed`) by their parts themselves; a far figure (`person`), which has no posed feet, by both soles where it stands or lands. Only heights take anybody out of it.
 */

/** Somebody as drawn: where, facing, stride phase (rad) and pace (m/s). Slots the caller fills, so no double is boxed to cross a call. */
export const DRAWN = new Float64Array(5);
export const DRAWN_AT = { x: 0, z: 1, yaw: 2, stride: 3, speed: 4 } as const;

/** How a cat or dog holds itself while it is still. */
export const POSTURE = { stands: 0, sits: 1, lies: 2 } as const;

/** Whoever is posed: a `DummyMesh`. */
type PosedParts = {
  partPose(slot: number, part: number, at: THREE.Vector3, turn: THREE.Quaternion): void;
  partHalf(slot: number, part: number, out: THREE.Vector3): void;
};

const TURN = 2 * Math.PI;
const FEET = 4;
/** Feet this far (m) over the ground are on a stoop or a floor, where no snow lies. */
export const OFF_GROUND = 0.1;
/** A paw's print is this many times as long as the drawn leg is thick: its toes spread. */
const PAW_SPREAD = 1.25;
const HIP = PARTS[8].c[0];
/** The shoe of the -x side, a right one, is this part, the other the next; the shins, and the first part of a body. */
const RIGHT_FOOT = 10;
const SHINS = [7, 9] as const;
const TORSO = 0;

/** A posed sole this far (m) over the street, or less, is down on it. */
const DOWN = 0.05;
/** It is planted while it goes slower than this (m/s), and than this share of its owner's own pace: a foot in its swing goes faster than she does. */
const PLANTED_SPEED = 0.35;
const PLANTED_SHARE = 0.35;
/** Set down this close (m) to its last print, turned no further than this (cosine), a foot stands in it; a far figure's, of whom only where she is is known, while she creeps along leaves the next this far on. */
const SAME_SPOT = 0.12;
const SAME_WAY = 0.8;
const CREEP = 0.3;
/** Whoever has gone this far (m; at a run, this many seconds' way) without a print is pushed, carried or slides along: whatever of her feet is down presses now. */
const LATEST = 1;
const LATEST_SECONDS = 0.6;
/** Whoever has not moved for this long (s) stands, whatever pace she is said to go at: a screen draws faster than the city steps. */
const STANDS_AFTER = 0.25;
/** Further than this (m) in a frame she was put there: nothing joins. */
const JUMPED = 1;
/** With her torso's middle lower than this (m, a grown-up's) more of her than her feet may be in the snow. Standing it is at 1.11. */
const LOW_TORSO = 0.95;
/** A shin more upright than this (cosine) stands on its own foot, which presses for it. */
const UPRIGHT = 0.6;
/** On a seat this high over her feet (m; a counter is higher) a far figure's soles are this far ahead of her. */
const SEAT = { least: 0.2, most: 0.75, feetAhead: 0.4 } as const;
/** Somebody laid flat, from her heels to her head: her middle and half sizes (m). */
const LAID = { middle: 0.87, halfWidth: 0.2, halfLength: 0.85 } as const;

/** Per foot: where it was drawn last, its last print and the way that points, and how far through its stride it is. NaN: not known. */
const FOOT = { wasX: 0, wasZ: 1, laidX: 2, laidZ: 3, laidDirX: 4, laidDirZ: 5, cycle: 6 } as const;
const FOOT_FLOATS = 7;
/** Per row after its feet: where its owner was drawn last, how far (m) she has gone since her last print, how long (s) she has not moved, and what she last stood still as: her facing, and how far ahead her feet are (a cat's or dog's `POSTURE`). */
const OWNER = { x: FEET * FOOT_FLOATS, z: FEET * FOOT_FLOATS + 1, gone: FEET * FOOT_FLOATS + 2, yaw: FEET * FOOT_FLOATS + 3, stood: FEET * FOOT_FLOATS + 4, still: FEET * FOOT_FLOATS + 5 } as const;
const ROW = FEET * FOOT_FLOATS + 6;

const NOBODY = -1;
const QUERY = new Float64Array(PQ_SIZE);
/** What the calls below are told and answer, in slots: a double that crosses a call is boxed. */
const TOLD = new Float64Array(8);
/** How many strides on the foot is that `comesDown` is asked about; how far (m) the owner went this frame; how far from its last print a foot must be for the next; how high her feet are drawn. */
const STRIDES = 0;
const WENT = 1;
const APART = 2;
const FEET_AT = 3;
/** How big she is to a grown-up; how far (m) ahead of her hips, or of the animal's middle, the foot is; how high the street is drawn over the ground at `_at`. */
const SIZE = 4;
const AHEAD = 5;
const PAVED = 6;
/** How far (m) over what she lies on the height is that whoever is laid flat is given: a guest is told the middle of her torso. */
const THICK = 7;
/** What a far figure stands still as. */
const STOOD = { stands: 0, sits: 1, lies: 2 } as const;

const _at = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _half = new THREE.Vector3();
const SPOT_X = new Float32Array(1);
const SPOT_Z = new Float32Array(1);
const STREET = new Float32Array(1);

/** The prints of a crowd drawn without bodies, seen by an eye or not. */
export class CrowdSteps {
  /** How high the street is drawn over the ground, set by whoever draws one: posed feet stand on it. */
  floor: DrawnFloor | null = null;
  /** How long the frame is by the wall's clock (s), set before `begin`; and by the game's, which slow motion slows. */
  frameSeconds = 0;
  private gameSeconds = 0;
  private readonly printer: SnowPrinter;
  private readonly rows: Float64Array;
  /** Every part of those who are posed low, by dummy slot; whose each slot is, and whether any of her lies in the snow. */
  private readonly parts: SnowPress;
  private readonly slotRow: Int32Array;
  private readonly slotLow: Uint8Array;
  private empty = true;
  /** The map has lost prints or it has snowed on them: whoever stands presses hers again. */
  private isAgain = false;
  private agains = 0;

  /** For `rows` of a crowd, of whom at most `slots` are posed at once. */
  constructor(rows: number, printer: SnowPrinter, slots = 0) {
    this.printer = printer;
    this.rows = new Float64Array(rows * ROW).fill(NaN);
    this.parts = new SnowPress(slots * PARTS.length, printer);
    this.slotRow = new Int32Array(slots).fill(NOBODY);
    this.slotLow = new Uint8Array(slots);
  }

  /** Whether anybody's feet are to be asked: with no snow each is forgotten, and while the game is paused each stays as it is. */
  begin(): boolean {
    if (MATERIAL_SNOW.value > 0) {
      if (FIGURE_TIME.walk === 0) return false;
      this.gameSeconds = this.frameSeconds * FIGURE_TIME.walk;
      const agains = this.printer.agains ?? 0;
      this.isAgain = agains !== this.agains;
      this.agains = agains;
      if (this.isAgain) this.parts.again();
      return !(this.empty = false);
    }
    if (!this.empty) {
      this.rows.fill(NaN);
      this.parts.reset();
      this.slotLow.fill(0);
    }
    this.empty = true;
    return false;
  }

  /** Dummy slot `slot` is row `row`'s now (-1: nobody's): what another lay there with is hers no more. */
  holds(slot: number, row: number): void {
    if (this.slotRow[slot] === row) return;
    this.slotRow[slot] = row;
    this.rise(slot);
  }

  /** Row `row` leaves none: in, or held by a body. */
  stop(row: number): void {
    this.rows.fill(NaN, row * ROW, (row + 1) * ROW);
  }

  /** The person of row `row`, posed in slot `index` of `mesh` (`slot` of all), where `DRAWN` has her: each sole as it is planted, and with her body low whatever of it is in the snow. */
  posed(poses: CrowdPoses, row: number, slot: number, mesh: PosedParts, index: number): void {
    const { rows } = this;
    const first = row * ROW;
    this.goOn(first);
    const speed = DRAWN[DRAWN_AT.speed]!;
    const isLate = rows[first + OWNER.gone]! > Math.max(LATEST, LATEST_SECONDS * speed);
    const planted = isLate ? Infinity : PLANTED_SPEED * this.gameSeconds + PLANTED_SHARE * TOLD[WENT]!;
    TOLD[APART] = isLate ? 0 : SAME_SPOT;
    rows[first + OWNER.yaw] = NaN;
    for (let foot = 0; foot < 2; foot++) {
      const at = first + foot * FOOT_FLOATS;
      mesh.partPose(index, RIGHT_FOOT + foot, _at, _turn);
      const moved = hypot2(_at.x - rows[at + FOOT.wasX]!, _at.z - rows[at + FOOT.wasZ]!);
      rows[at + FOOT.wasX] = _at.x;
      rows[at + FOOT.wasZ] = _at.z;
      if (moved < planted) this.plant(first, foot, mesh, index);
    }
    mesh.partPose(index, TORSO, _at, _turn);
    TOLD[FEET_AT] = poses.feetY[row]!;
    if (_at.y - TOLD[FEET_AT]! < LOW_TORSO * sizeOf(poses, row)) this.lie(slot, mesh, index);
    else if (this.slotLow[slot] === 1) this.rise(slot);
  }

  /** The person of row `row` as `DRAWN` has her, drawn with no posed feet or not at all. */
  person(poses: CrowdPoses, row: number): void {
    const { rows } = this;
    const first = row * ROW;
    this.goOn(first);
    const speed = DRAWN[DRAWN_AT.speed]!;
    const size = sizeOf(poses, row);
    TOLD[SIZE] = size;
    if (poses.lying[row] === 1) {
      this.laid(poses, row);
      return;
    }
    const seat = poses.surfaceY[row]! - poses.feetY[row]!;
    const isSeated = seat > SEAT.least && seat < SEAT.most;
    if (speed < SETTLE_UNDER || rows[first + OWNER.still]! > STANDS_AFTER) {
      TOLD[APART] = speed > ANIMAL_STILL_SPEED ? CREEP : SAME_SPOT;
      if (!this.settles(first, isSeated ? STOOD.sits : STOOD.stands)) return;
      TOLD[AHEAD] = isSeated ? SEAT.feetAhead : 0;
      for (let foot = 0; foot < 2; foot++) {
        this.sole(foot);
        this.put(poses.feetY, row, first + foot * FOOT_FLOATS, KIND.shoe);
      }
      return;
    }
    rows[first + OWNER.yaw] = NaN;
    const isLate = rows[first + OWNER.gone]! > Math.max(LATEST, LATEST_SECONDS * speed);
    TOLD[APART] = isLate ? 0 : CREEP;
    for (let foot = 0; foot < 2; foot++) {
      TOLD[STRIDES] = DRAWN[DRAWN_AT.stride]! / TURN - 0.25 + foot / 2;
      if (!this.comesDown(first + foot * FOOT_FLOATS) && !isLate) continue;
      LANDS[LANDS_AT.pace] = speed;
      landsAhead();
      // She has come on since it landed: by as much of a stride, a child's shorter as her shoe is, as is gone.
      const since = (rows[first + foot * FOOT_FLOATS + FOOT.cycle]! * TURN) / STRIDE_RADIANS_PER_METRE;
      TOLD[AHEAD] = isLate ? 0 : LANDS[LANDS_AT.ahead]! - since;
      this.sole(foot);
      this.put(poses.feetY, row, first + foot * FOOT_FLOATS, KIND.shoe);
    }
  }

  /** The cat or dog of row `row`, whose feet are kept from `kept` on, as `DRAWN` has it; still, it holds itself as `posture` (`POSTURE`) says. */
  animal(poses: AnimalPoses, row: number, kept: number, posture: number): void {
    const species = poses.look[row]! >>> LOOK.speciesShift;
    const shape = ANIMAL_SHAPES[species];
    if (shape === undefined || species === SPECIES.person) {
      this.stop(kept + row);
      return;
    }
    const first = (kept + row) * ROW;
    this.goOn(first);
    const speed = DRAWN[DRAWN_AT.speed]!;
    TOLD[APART] = 0;
    if (speed < ANIMAL_STILL_SPEED || poses.lying[row] === 1) {
      if (this.settles(first, posture)) this.settleAnimal(poses, row, first, shape, posture);
      return;
    }
    this.rows[first + OWNER.yaw] = NaN;
    const strides = DRAWN[DRAWN_AT.stride]! / STRIDE_RADIANS_PER_METRE / shape.stride;
    const reach = (shape.leg - PAW_HEIGHT) * Math.sin(LEG_SWING * Math.min(1, speed / SPECIES_SPEED[species]!));
    for (let paw = 0; paw < FEET; paw++) {
      TOLD[STRIDES] = strides + (paw === 0 || paw === 3 ? 0.25 : -0.25);
      if (!this.comesDown(first + paw * FOOT_FLOATS)) continue;
      TOLD[AHEAD] = (paw < 2 ? shape.legZ : -shape.legZ) + reach;
      this.paw(shape, paw);
      this.put(poses.feetY, row, first + paw * FOOT_FLOATS, KIND.paw);
    }
  }

  /** A still cat or dog presses all four paws where its posture has them, and what of its body is down: its rump sitting, its belly lying. */
  private settleAnimal(poses: AnimalPoses, row: number, first: number, shape: AnimalShape, posture: number): void {
    const level = posture === POSTURE.sits ? Math.cos(sitPitchOf(shape)) : 1;
    const legs = posture === POSTURE.lies ? shape.leg : 0;
    const hind = posture === POSTURE.sits ? shape.legZ - 2 * shape.legZ * level + shape.leg : -shape.legZ - legs;
    for (let paw = 0; paw < FEET; paw++) {
      TOLD[AHEAD] = paw < 2 ? shape.legZ + legs : hind;
      this.paw(shape, paw);
      this.put(poses.feetY, row, first + paw * FOOT_FLOATS, KIND.paw);
    }
    if (posture === POSTURE.stands) return;
    const isLying = posture === POSTURE.lies;
    FOOTPRINT[FP.x] = 0;
    FOOTPRINT[FP.z] = isLying ? 0 : shape.legZ - (shape.legZ + shape.bodyLength / 2) * level;
    FOOTPRINT[FP.wide] = shape.bodyHalfWidth;
    FOOTPRINT[FP.long] = isLying ? shape.bodyLength / 2 : shape.bodyHalfWidth;
    FOOTPRINT[FP.side] = 1;
    // Its own place in the row's memory is the first paw's: what lies over it is as far from that as it is long.
    this.put(poses.feetY, row, first, isLying ? KIND.box : KIND.round);
  }

  /** Whoever is laid flat on her back presses all her length, unless what she lies on is over the snow. */
  private laid(poses: CrowdPoses, row: number): void {
    const first = row * ROW;
    const size = TOLD[SIZE]!;
    TOLD[APART] = SAME_SPOT;
    if (!this.settles(first, STOOD.lies) || poses.surfaceY[row]! - poses.feetY[row]! > SNOW_HEIGHT.deep) return;
    FOOTPRINT[FP.x] = 0;
    FOOTPRINT[FP.z] = LAID.middle * size;
    FOOTPRINT[FP.wide] = LAID.halfWidth * size;
    FOOTPRINT[FP.long] = LAID.halfLength * size;
    FOOTPRINT[FP.side] = 1;
    TOLD[THICK] = PARTS[TORSO].h[2] * size;
    this.put(poses.feetY, row, first, KIND.box);
    TOLD[THICK] = 0;
  }

  /** The owner of the row at `first` is where `DRAWN` has her: how far she went is told in `TOLD` and added to her way. */
  private goOn(first: number): void {
    const { rows } = this;
    const x = DRAWN[DRAWN_AT.x]!;
    const z = DRAWN[DRAWN_AT.z]!;
    const went = hypot2(x - rows[first + OWNER.x]!, z - rows[first + OWNER.z]!);
    rows[first + OWNER.x] = x;
    rows[first + OWNER.z] = z;
    const isJoined = went < JUMPED;
    TOLD[WENT] = isJoined ? went : 0;
    rows[first + OWNER.gone] = isJoined ? rows[first + OWNER.gone]! + went : 0;
    rows[first + OWNER.still] = went === 0 ? rows[first + OWNER.still]! + this.gameSeconds : 0;
  }

  /** Whether whoever stands still, `stood` telling how, is to press anew: she has come here, turned, stood up or sat down, or her prints were lost. */
  private settles(first: number, stood: number): boolean {
    const { rows } = this;
    const yaw = DRAWN[DRAWN_AT.yaw]!;
    if (!this.isAgain && TOLD[WENT] === 0 && rows[first + OWNER.yaw] === yaw && rows[first + OWNER.stood] === stood) return false;
    rows[first + OWNER.yaw] = yaw;
    rows[first + OWNER.stood] = stood;
    return true;
  }

  /** `FOOTPRINT` as the shoe of `foot` (0: the right) of whoever is as big as `TOLD` says, its ankle as far ahead of her hips. */
  private sole(foot: number): void {
    const right = foot === 0 ? 1 : -1;
    const size = TOLD[SIZE]!;
    FOOTPRINT[FP.wide] = SHOE.wide * size;
    FOOTPRINT[FP.long] = SHOE.long * size;
    FOOTPRINT[FP.side] = right;
    FOOTPRINT[FP.x] = -right * HIP * size;
    FOOTPRINT[FP.z] = (TOLD[AHEAD]! + SHOE.middle - SHOE.ankle) * size;
  }

  /** `FOOTPRINT` as paw `paw` (front left first), its leg's end as far ahead of the animal's middle as `TOLD` says. */
  private paw(shape: AnimalShape, paw: number): void {
    FOOTPRINT[FP.wide] = FOOTPRINT[FP.long] = shape.legHalf * PAW_SPREAD;
    FOOTPRINT[FP.side] = 1;
    FOOTPRINT[FP.x] = (paw & 1) === 0 ? -shape.legX : shape.legX;
    FOOTPRINT[FP.z] = TOLD[AHEAD]! + PAW_FORWARD * shape.legHalf;
  }

  /** The foot at `foot`, as many strides on as `TOLD` says, has begun a new one since it was last asked. */
  private comesDown(foot: number): boolean {
    const at = TOLD[STRIDES]!;
    const was = this.rows[foot + FOOT.cycle]!;
    const cycle = at - Math.floor(at);
    this.rows[foot + FOOT.cycle] = cycle;
    return was - cycle > 0.5;
  }

  /** The posed shoe at `_at`, turned `_turn`, stands still: it prints if it is down on the street, and not in its last print. */
  private plant(first: number, foot: number, mesh: PosedParts, index: number): void {
    const { x, y, z, w } = _turn;
    const aheadX = 2 * (x * z + w * y);
    const aheadZ = 1 - 2 * (x * x + y * y);
    const level = Math.max(1e-3, hypot2(aheadX, aheadZ));
    FOOTPRINT[FP.x] = _at.x;
    FOOTPRINT[FP.z] = _at.z;
    FOOTPRINT[FP.dirX] = aheadX / level;
    FOOTPRINT[FP.dirZ] = aheadZ / level;
    const at = first + foot * FOOT_FLOATS;
    if (!this.isNew(at)) return;
    mesh.partHalf(index, RIGHT_FOOT + foot, _half);
    const under = Math.abs(2 * (x * y + w * z)) * _half.x + Math.abs(1 - 2 * (x * x + z * z)) * _half.y + Math.abs(2 * (y * z - w * x)) * _half.z;
    this.pave();
    this.askGround();
    if (_at.y - under - QUERY[PQ_Y]! - TOLD[PAVED]! > DOWN) return;
    const size = _half.z / PARTS[RIGHT_FOOT].h[2];
    FOOTPRINT[FP.wide] = SHOE.wide * size;
    FOOTPRINT[FP.long] = SHOE.long * size;
    FOOTPRINT[FP.side] = foot === 0 ? 1 : -1;
    this.lay(at, KIND.shoe);
  }

  /** `QUERY` how high (m) the ground is at `_at`. */
  private askGround(): void {
    QUERY[PQ_X] = _at.x;
    QUERY[PQ_Z] = _at.z;
    QUERY[PQ_Y] = _at.y + 1;
    heightInto(activeGround(), QUERY);
  }

  /** `TOLD` how high the street is drawn over the ground at `_at`. */
  private pave(): void {
    STREET[0] = 0;
    if (this.floor !== null) {
      SPOT_X[0] = _at.x;
      SPOT_Z[0] = _at.z;
      this.floor.raise(SPOT_X, SPOT_Z, 0, STREET, 0);
    }
    TOLD[PAVED] = STREET[0]!;
  }

  /** Whoever is posed low in slot `slot`: every part of her but her shoes, as deep in the snow as it is. */
  private lie(slot: number, mesh: PosedParts, index: number): void {
    this.slotLow[slot] = 1;
    const over = TOLD[FEET_AT]! + SNOW_HEIGHT.deep;
    for (let part = 0; part < RIGHT_FOOT; part++) {
      const key = slot * PARTS.length + part;
      mesh.partPose(index, part, _at, _turn);
      mesh.partHalf(index, part, _half);
      const isLeg = part === SHINS[0] || part === SHINS[1];
      if (_at.y - _half.y > over || (isLeg && Math.abs(1 - 2 * (_turn.x * _turn.x + _turn.z * _turn.z)) > UPRIGHT)) {
        this.parts.lift(key);
        continue;
      }
      // The snow is as high over the ground as the parts are drawn over the pavement.
      this.pave();
      _at.y -= TOLD[PAVED]!;
      this.parts.touch(key, _at, _turn, _half, false);
    }
  }

  /** Nobody lies in slot `slot` any more. */
  private rise(slot: number): void {
    if (this.slotLow[slot] === 0) return;
    this.slotLow[slot] = 0;
    for (let part = 0; part < PARTS.length; part++) this.parts.lift(slot * PARTS.length + part);
  }

  /** The footprint of `kind`, its x and z still as far across and ahead of whoever `DRAWN` is, unless the feet of row `row` are over the ground there or the foot at `foot` stands in its last print. */
  private put(feet: Float32Array, row: number, foot: number, kind: number): void {
    const across = FOOTPRINT[FP.x]!;
    const along = FOOTPRINT[FP.z]!;
    const feetY = feet[row]!;
    const sin = Math.sin(DRAWN[DRAWN_AT.yaw]!);
    const cos = Math.cos(DRAWN[DRAWN_AT.yaw]!);
    const x = DRAWN[DRAWN_AT.x]! + cos * across + sin * along;
    const z = DRAWN[DRAWN_AT.z]! - sin * across + cos * along;
    FOOTPRINT[FP.x] = x;
    FOOTPRINT[FP.z] = z;
    FOOTPRINT[FP.dirX] = sin;
    FOOTPRINT[FP.dirZ] = cos;
    if (!this.isNew(foot)) return;
    QUERY[PQ_X] = x;
    QUERY[PQ_Z] = z;
    QUERY[PQ_Y] = feetY + 1;
    heightInto(activeGround(), QUERY);
    if (feetY - QUERY[PQ_Y]! <= OFF_GROUND + TOLD[THICK]!) this.lay(foot, kind);
  }

  /** Whether `FOOTPRINT` is another place than the last print of the foot at `foot`, by as much as `TOLD` says, or points another way. */
  private isNew(foot: number): boolean {
    const { rows } = this;
    if (this.isAgain) return true;
    const apart = hypot2(FOOTPRINT[FP.x]! - rows[foot + FOOT.laidX]!, FOOTPRINT[FP.z]! - rows[foot + FOOT.laidZ]!);
    if (!(apart <= TOLD[APART]!)) return true;
    return FOOTPRINT[FP.dirX]! * rows[foot + FOOT.laidDirX]! + FOOTPRINT[FP.dirZ]! * rows[foot + FOOT.laidDirZ]! < SAME_WAY;
  }

  /** `FOOTPRINT` is pressed, by the foot at `foot`. */
  private lay(foot: number, kind: number): void {
    const { rows } = this;
    rows[foot + FOOT.laidX] = FOOTPRINT[FP.x]!;
    rows[foot + FOOT.laidZ] = FOOTPRINT[FP.z]!;
    rows[foot + FOOT.laidDirX] = FOOTPRINT[FP.dirX]!;
    rows[foot + FOOT.laidDirZ] = FOOTPRINT[FP.dirZ]!;
    rows[foot - (foot % ROW) + OWNER.gone] = 0;
    FOOTPRINT[FP.deep] = 1;
    this.printer.print(kind);
  }
}
