import type * as THREE from "three";
import { CAR_DOOR } from "../ai/civilians/civilian-car-door.ts";
import { doorSkinZ, makeDoorGeometry } from "../vehicle/car-door-mesh.ts";
import { DOOR_GLASS_SEAT, makeSideGlass } from "../vehicle/car-glass.ts";
import { drawnSideX, glassX, sampleSlice } from "../vehicle/car-mesh.ts";
import type { BodyStyle } from "../vehicle/car-variants.ts";
import { cellI, cellJ, type DrawnField, NX, NZ } from "../vehicle/drawn-body.test-util.ts";
import { PARTS } from "./ragdoll-body.ts";

/** One height of the shut driver's door, from its hinge (m): its rear and front edges along the car, and how far out its outer face is at each. */
type DoorSlice = { rear: number; rearX: number; front: number; frontX: number };

/** The door is taken as a plate this thick (m), inward from its drawn skin and from its window's pane. */
const DOOR_PLATE_M = 0.06;
/** The slices are this far (m) apart, from this far under the hinge's height to over any window. */
const SLICE_M = 0.01;
const SLICES_FROM = -0.6;
const SLICES = 170;
/** A slice's outer face is read this close (m) to its ends: the skin rolls over in its last 2 cm. */
const EDGE_ROLL_M = 0.04;
/** A point this close (m) to the plate counts for how far a part is from its rear edge: a limb's rings stand further apart than the plate is thick. */
const NEAR_PLATE_M = 0.04;

/** `geometry` cut at height `y`, moved by (`dx`, `dy`, `dz`) first; null where it does not reach. */
function sliceOf(geometry: THREE.BufferGeometry, dx: number, dy: number, dz: number, y: number): DoorSlice | null {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const corners = index === null ? position.count : index.count;
  const cut: [z: number, x: number][] = [];
  for (let corner = 0; corner < corners; corner++) {
    const next = corner % 3 === 2 ? corner - 2 : corner + 1;
    const [a, b] = index === null ? [corner, next] : [index.getX(corner), index.getX(next)];
    const [ya, yb] = [position.getY(a) + dy - y, position.getY(b) + dy - y];
    if (ya * yb > 0 || ya === yb) continue;
    const share = ya / (ya - yb);
    cut.push([position.getZ(a) + (position.getZ(b) - position.getZ(a)) * share + dz, position.getX(a) + (position.getX(b) - position.getX(a)) * share + dx]);
  }
  if (cut.length === 0) return null;
  const rear = Math.min(...cut.map(([z]) => z));
  const front = Math.max(...cut.map(([z]) => z));
  return { rear, front, rearX: Math.max(...cut.filter(([z]) => z < rear + EDGE_ROLL_M).map(([, x]) => x)), frontX: Math.max(...cut.filter(([z]) => z > front - EDGE_ROLL_M).map(([, x]) => x)) };
}

/** A car's side, post and trim, is this thick (m); a seated driver's feet reach this far ahead (m) under the dash, up to this high. */
const SIDE_M = 0.12;
/** Within this (m) of the side's faces a body only touches it. */
const SIDE_GRAZED_M = 0.015;
const FOOTWELL = { front: 1.15, top: 0.6 } as const;

/**
 * A car with its driver's door open, against people about that door in its space (m: `x` out on the driver's side, `z` ahead): how far a point is in what they may not go through. `field` is the car's drawn height
 * field, shut (`drawnField`): the open door is `DriverDoor`'s.
 */
export class CarShell {
  private readonly style: BodyStyle;
  private readonly field: DrawnField;

  constructor(style: BodyStyle, field: DrawnField) {
    this.style = style;
    this.field = field;
  }

  /** The car's side at (`y`, `z`): its body's, over the belt its glass's. */
  private sideAt(y: number, z: number): number {
    return y > sampleSlice(z, this.style.profile).yBelt ? glassX(z, y, this.style) : drawnSideX(z, y, this.style);
  }

  /** How deep (mm) a point is in the roof, a window, the hood or the engine under it; 0 on the street, in the cabin, in the door's opening and in the side about it. */
  mmIn(x: number, y: number, z: number): number {
    const { rocker, windshield } = this.style;
    const [i, j] = [cellI(x), cellJ(z)];
    if (y <= rocker.y || i < 0 || j < 0 || i >= NX || j >= NZ) return 0;
    const top = this.field.top[j * NX + i]!;
    const edge = this.sideAt(y, z) - Math.abs(x);
    if (!(top > 0) || edge <= 0) return 0;
    if (y > top) return 1000 * Math.min(y - top, edge);
    const underHood = y < FOOTWELL.top ? z - FOOTWELL.front : z - windshield.base[0];
    return underHood > 0 ? 1000 * Math.min(underHood, top - y, edge) : 0;
  }

  /** How far (mm) past the door's opening, ahead of it or behind it, a point goes through the car's side; 0 for one that is not in the side. */
  mmPastOpening(x: number, y: number, z: number): number {
    const { door, rocker } = this.style;
    const edge = this.sideAt(y, z) - Math.abs(x);
    if (y <= rocker.y || edge <= SIDE_GRAZED_M || edge >= SIDE_M - SIDE_GRAZED_M) return 0;
    return 1000 * Math.max(0, z - door.aperture[1], door.aperture[0] - z);
  }

  /** Whether a point is in the door's opening, between the side's outer face and its inner one. */
  isInDoorway(x: number, y: number, z: number): boolean {
    const { door, rocker } = this.style;
    const edge = this.sideAt(y, z) - x;
    return y > rocker.y && z > door.aperture[0] && z < door.aperture[1] && edge > 0 && edge < SIDE_M;
  }
}

/**
 * The driver's door of a style as it is drawn, panel and window, about its own hinge, against a person on its door spot (`CAR_DOOR`: x to her left, toward the nose; z toward the car):
 * `begin` at an openness, `add` her drawn points by body part, then `worst`.
 */
export class DriverDoor {
  /** By height, from `SLICES_FROM`: the panel, over it the window. */
  private readonly slices: (DoorSlice | null)[] = [];
  private readonly style: BodyStyle;
  private cosine = 1;
  private sine = 0;
  /** By body part, of its points between the door's edges: the furthest in and out of the door's outer face; of those by the plate: the furthest forward of its rear edge. */
  private readonly furthestIn = new Float64Array(PARTS.length);
  private readonly furthestOut = new Float64Array(PARTS.length);
  private readonly pastEdge = new Float64Array(PARTS.length);

  constructor(style: BodyStyle) {
    this.style = style;
    const panel = makeDoorGeometry(1, style);
    const pane = makeSideGlass(1, style);
    const seat = DOOR_GLASS_SEAT;
    // Half a slice off the rows' own heights, where a level edge would lie in the cut.
    for (let k = 0; k < SLICES; k++) {
      const y = SLICES_FROM + (k + 0.5) * SLICE_M;
      this.slices.push(sliceOf(panel, 0, 0, doorSkinZ(style), y) ?? sliceOf(pane, seat.x, seat.y, seat.z, y));
    }
  }

  /** The door's slice at height `y` over the ground (m). */
  sliceAt(y: number): DoorSlice | null {
    return this.slices[Math.floor((y - this.style.door.hingeY - SLICES_FROM) / SLICE_M)] ?? null;
  }

  /** A reading of the door standing `openness` open (`carDoorOpenness`). */
  begin(openness: number): void {
    this.cosine = Math.cos(CAR_DOOR.openRad * openness);
    this.sine = Math.sin(CAR_DOOR.openRad * openness);
    this.furthestIn.fill(Infinity);
    this.furthestOut.fill(-Infinity);
    this.pastEdge.fill(-Infinity);
  }

  add(part: number, x: number, y: number, z: number): void {
    const slice = this.sliceAt(y);
    if (slice === null) return;
    const { door, seats } = this.style;
    const out = seats.front[0] + CAR_DOOR.outFromSeat - z - door.hingeX;
    const along = seats.front[2] - CAR_DOOR.behindSeat + x - door.hingeZ;
    const back = along * this.cosine - out * this.sine;
    if (back < slice.rear || back > slice.front) return;
    const face = slice.rearX + ((slice.frontX - slice.rearX) * (back - slice.rear)) / (slice.front - slice.rear);
    const across = out * this.cosine + along * this.sine - face;
    this.furthestIn[part] = Math.min(this.furthestIn[part]!, across);
    this.furthestOut[part] = Math.max(this.furthestOut[part]!, across);
    if (across < NEAR_PLATE_M && across > -DOOR_PLATE_M - NEAR_PLATE_M) this.pastEdge[part] = Math.max(this.pastEdge[part]!, back - slice.rear);
  }

  /** The body part furthest through the door, and how far (mm) it would have to move to be clear of it: out of its outer face, in from its inner one, or back past its rear edge. */
  worst(): { mm: number; part: number } {
    const worst = { mm: 0, part: -1 };
    for (let part = 0; part < PARTS.length; part++) {
      const pastEdge = this.pastEdge[part]!;
      const mm = 1000 * Math.min(-this.furthestIn[part]!, this.furthestOut[part]! + DOOR_PLATE_M, pastEdge === -Infinity ? Infinity : pastEdge);
      if (mm > worst.mm) Object.assign(worst, { mm, part });
    }
    return worst;
  }
}
