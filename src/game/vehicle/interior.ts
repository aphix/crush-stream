import * as THREE from "three";
import type { StreamedDeformation } from "../deform/streamed-deform.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import type { MassName } from "../kernel/rig-spec.ts";
import type { DetachPart } from "./car-core.ts";
import { BAR_ENDS, barInside, type BarShell, barShellsOf } from "./bar-hold.ts";
import { beltX, floorY } from "./car-lines.ts";
import { bayTub, roofAt, sampleSlice } from "./car-mesh.ts";
import { carFrame } from "./car-rig.ts";
import type { BodyStyle } from "./car-variants.ts";
import { BUMPER_F, DRIVER_SIDE, INNER_PANEL, LID, PRIMER_ATTRIBUTE } from "./constants.ts";
import { AXLE_HALF_SPAN, CRASH_BAR_HALF, FRAME_RAIL_LENGTH, FRAME_RAIL_Z, REF_BAY, REF_CABIN, SEAT_RECLINE, WHEEL_AT, WHEEL_GRIP, WHEEL_TILT } from "./interior-geometry.ts";
import { skinMoved, unreadSkin } from "./lamp-hold.ts";
import { PART_KIND, type PartSeat } from "./part-geometry.ts";
import { samePose } from "./part-pose.ts";
import { activeGround, groundTopOver, NO_FLOOR } from "../world/ground.ts";
import { UPRIGHT_UP_Y } from "./car-suspension.ts";
import { HUBS } from "./car-air-body.ts";

/** Gap (m) between a seated head's top and the roof line over it (the roof skin, the headliner its inner face). */
const HEAD_CLEAR = 0.05;
/** The seated dummy's head centre along his back from the H-point and its reach from there to its hair or cap (m; the cap's top 0.141, the hair's back 0.145), and his shoulders along his back: `PARTS`/`JOINTS` over the hips' 0.84. */
export const HEAD = { up: 0.79, r: 0.15 } as const;
const SHOULDER_UP = 0.51;
/** The most a seat leans back past `SEAT_RECLINE` (rad) to keep a head under a low roof, and the step it tries. */
const RECLINE_MAX = 0.35;
const RECLINE_STEP = 0.01;
/** The driver's soles: across from his H-point (his hips' half-spread), ahead of it, and over the cabin floor (m). */
const FEET = { x: 0.09, ahead: 0.8, lift: 0.04 } as const;
/** The cabin's sides stand this far (m) inside the side glass sill, the top of its `REF_CABIN` box this far under the roof line at the B-pillar. */
const CABIN_INSET = 0.05;
const HEADLINER_DROP = 0.03;
/** The bay's sides stand this far (m) inside the nose's narrowest station over it; its top this far under the deck line (the hood lid's underside). */
const BAY_INSET = 0.06;
const HOOD_UNDER = 0.024;
/** The bay shows once the hood hinges or swings open past this (hinge value, or rad); a crash bar once its bumper hangs past this. */
const BAY_OPEN = 0.05;
const BAR_OPEN = 0.5;
/** A gone bumper bares the body from this far (m) inside its seat out, up to this far over it. */
const BARE_REACH = { inward: 0.25, up: 0.14 } as const;

/** Where the driver sits (car space, m): his H-point, his back's lean from upright (rad), the wheel's centre, his grips on it and his soles, [his right (-x), his left]. */
interface DriverPlace {
  hip: THREE.Vector3;
  recline: number;
  wheel: THREE.Vector3;
  grips: readonly [THREE.Vector3, THREE.Vector3];
  feet: readonly [THREE.Vector3, THREE.Vector3];
}

const driverSeats = new WeakMap<BodyStyle, DriverPlace>();

/** The lean that keeps a head on a back from `hip` under `style`'s roof: `SEAT_RECLINE`, or more under a low roof. */
function reclineUnder(style: BodyStyle, hip: THREE.Vector3): number {
  for (let r = SEAT_RECLINE; r < SEAT_RECLINE + RECLINE_MAX; r += RECLINE_STEP) {
    const crown = hip.y + HEAD.up * detCos(r) + HEAD.r;
    if (crown <= roofAt(hip.z - HEAD.up * detSin(r), style).y - HEAD_CLEAR) return r;
  }
  return SEAT_RECLINE + RECLINE_MAX;
}

/** `style`'s driver seat (`BodyStyle.seats.front`), built once per style. */
export function driverSeat(style: BodyStyle): DriverPlace {
  const known = driverSeats.get(style);
  if (known) return known;
  const [across, up, along] = style.seats.front;
  const hip = new THREE.Vector3(DRIVER_SIDE * across, up, along);
  const recline = reclineUnder(style, hip);
  // The wheel follows his shoulders as a lower roof leans him back.
  const wheel = new THREE.Vector3(...WHEEL_AT)
    .add(hip)
    .add(new THREE.Vector3(0, detCos(recline) - detCos(SEAT_RECLINE), detSin(SEAT_RECLINE) - detSin(recline)).multiplyScalar(SHOULDER_UP));
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), WHEEL_TILT);
  const grip = (side: number) => new THREE.Vector3(side * WHEEL_GRIP[0], WHEEL_GRIP[1], WHEEL_GRIP[2]).applyQuaternion(tilt).add(wheel);
  const floor = style.tubs[0]![2];
  const foot = (side: number) => new THREE.Vector3(hip.x + side * FEET.x, floor + FEET.lift, hip.z + FEET.ahead);
  const seat: DriverPlace = { hip, recline, wheel, grips: [grip(-1), grip(1)], feet: [foot(-1), foot(1)] };
  driverSeats.set(style, seat);
  return seat;
}

/** How a grown-up sits on a bench: his back's lean from upright (rad), and how far (m) he has to slide down in it to keep his head clear of the roof and the back glass (below 0: the room left over it). */
interface BenchPlace {
  lean: number;
  over: number;
}

const benchPlaces = new WeakMap<BodyStyle, BenchPlace>();
/** The upper half of a head's round is read at this many places and one more. */
const HEAD_PLACES = 8;

/** How far (m) a head, with `HEAD_CLEAR` of air all round it, on a back leaned `lean` from the bench's H-point (`y`, `z`) stands over what `style` leaves it: the roof line, behind the roof's end the back glass. */
function headOver(style: BodyStyle, [y, z]: readonly [number, number], lean: number): number {
  const { base, top } = style.rearGlass;
  let over = -Infinity;
  for (let place = 0; place <= HEAD_PLACES; place++) {
    const round = (place * Math.PI) / HEAD_PLACES;
    const at = z - HEAD.up * detSin(lean) + (HEAD.r + HEAD_CLEAR) * detCos(round);
    const glass = at < top[1] ? top[0] + ((at - top[1]) / (base[1] - top[1])) * (base[0] - top[0]) : Infinity;
    over = Math.max(over, y + HEAD.up * detCos(lean) + (HEAD.r + HEAD_CLEAR) * detSin(round) - Math.min(roofAt(at, style).y, glass));
  }
  return over;
}

/** Where a grown-up sits on `style`'s bench, built once per style: leaned back as far as the driver, or less where his head would come through the back glass or a roof that falls off behind him. */
export function benchPlace(style: BodyStyle): BenchPlace {
  const known = benchPlaces.get(style);
  if (known) return known;
  const { recline } = driverSeat(style);
  const bench = style.seats.rear;
  const best: BenchPlace = { lean: recline, over: bench === null ? 0 : headOver(style, bench, recline) };
  for (let lean = recline - RECLINE_STEP; bench !== null && lean >= 0; lean -= RECLINE_STEP) {
    const over = headOver(style, bench, lean);
    if (over >= best.over) continue;
    best.lean = lean;
    best.over = over;
  }
  benchPlaces.set(style, best);
  return best;
}

/** Seat `seat` at `p`, leaned back `lean` past the seat's own recline (rad), scaled `sx` across and `sz` deep. */
function place(seat: PartSeat, x: number, y: number, z: number, lean = 0, sx = 1, sz = 1): void {
  seat.position.set(x, y, z);
  seat.rotation.set(-lean, 0, 0);
  seat.scale.set(sx, 1, sz);
  seat.updateMatrix();
}

/** `seat` mapping `ref`'s box onto [x0..x1, y0..y1, z0..z1] half-width `halfX`. */
function fitBox(seat: PartSeat, ref: { halfX: number; y0: number; y1: number; z0: number; z1: number }, halfX: number, y0: number, y1: number, z0: number, z1: number): void {
  const sy = (y1 - y0) / (ref.y1 - ref.y0);
  const sz = (z1 - z0) / (ref.z1 - ref.z0);
  seat.scale.set(halfX / ref.halfX, sy, sz);
  seat.position.set(0, y0 - ref.y0 * sy, z0 - ref.z0 * sz);
  seat.updateMatrix();
}

/** Half the cab's back wall (m): its drawn box is 4.5 cm deep about `rearBulkhead.z`. */
const WALL_HALF = 0.0225;
/** Air (m) between the bench and the wall's face or the roof line, so they never z-fight. */
const BENCH_GAP = 0.01;
/** The step (m) the roof line is read back from the bench's H-point at: as fine as the gap. */
const BENCH_STEP = 0.01;

/**
 * The depth (z) scale, at most 1, that keeps the bench seated at `back` ([y, z]) in the cab: ahead of the back wall under its top, ahead
 * of the rear glass over it (a crew cab's back glass leans forward over the wall), and under the roof line over it (a pickup cab's ends at
 * its back glass, the bed's wall top behind it). A 2+2's or a crew cab's shallow bench.
 */
function benchDepth(bench: THREE.BufferGeometry, [y, z]: readonly [number, number], style: BodyStyle): number {
  const wall = style.rearBulkhead;
  const { base, top } = style.rearGlass;
  const pos = bench.getAttribute("position");
  let depth = 1;
  for (let i = 0; i < pos.count; i++) {
    const behind = -pos.getZ(i);
    if (behind <= 0) continue;
    const at = y + pos.getY(i);
    let room = at < wall.yTop ? z - wall.z - WALL_HALF - BENCH_GAP : behind;
    if (at >= wall.yTop && at > base[0] && at < top[0]) room = Math.min(room, z - (base[1] + ((at - base[0]) / (top[0] - base[0])) * (top[1] - base[1])) - BENCH_GAP);
    for (let r = 0; r < room; r += BENCH_STEP) {
      if (roofAt(z - r, style).y >= at + BENCH_GAP) continue;
      room = Math.max(0, r - BENCH_STEP);
      break;
    }
    depth = Math.min(depth, Math.max(0, room) / behind);
  }
  return depth;
}

/** A folded seat's top stays this far (m) under the roof line over it. */
const SEAT_ROOF_GAP = 0.02;
/** The least share of its height a seat folds to: a flat seat has no matrix to invert. */
const FOLD_MIN = 0.05;

/** A seat at rest as a fold reads it: where it stands (`y`), how far (m) each vertex may stand over the seat folded flat (`room`) and does stand (`rise`), and how far under `y` the fold's foot is. */
interface SeatRoom {
  readonly y: number;
  readonly foot: number;
  readonly room: Float64Array;
  readonly rise: Float64Array;
}

const seatRooms = new WeakMap<BodyStyle, readonly SeatRoom[]>();

/** `seat`'s room under `style`'s roof as `CarCabin` placed it: a vertex that rests nearer the roof than `SEAT_ROOF_GAP` keeps the gap it has, so a whole car's seats stand as built. */
function seatRoom(seat: PartSeat, style: BodyStyle): SeatRoom {
  const pos = seat.geometry.getAttribute("position");
  const cos = detCos(seat.rotation.x);
  const sin = detSin(seat.rotation.x);
  let low = Infinity;
  for (let i = 0; i < pos.count; i++) low = Math.min(low, pos.getY(i));
  const { y, z } = seat.position;
  const foot = cos * low;
  const room = new Float64Array(pos.count);
  const rise = new Float64Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const deep = pos.getZ(i) * seat.scale.z;
    const flat = y + foot - sin * deep;
    rise[i] = cos * (pos.getY(i) - low);
    room[i] = Math.max(rise[i]!, roofAt(z + sin * pos.getY(i) + cos * deep, style).y - SEAT_ROOF_GAP - flat);
  }
  return { y, foot, room, rise };
}

const _bay = new THREE.Vector3();
const _mass = new THREE.Vector3();
/** The four hubs' travel (x, z each, `DeformState.hubTravel`) this fit. */
const _travel = new Float64Array(8);
/** The narrowest (m, half) the hubs may squeeze a bay or bar to: a box of no width has no matrix to invert. */
const MIN_HALF = 0.01;
const _corner = new THREE.Vector3();
const _seatWorld = new THREE.Matrix4();
const _parentInverse = new THREE.Matrix4();
const _cornerBox = new THREE.Box3();
/** A wreck's rigid under-part stands at least this far (m) over the ground under it (`restOnGround`), as a hanging bumper does. */
const PART_CLEAR = 0.04;
/** The ground under a part's corner is looked up from this far (m) over it: a corner already in a slope finds no floor under itself. */
const PART_PROBE = 1.5;

/**
 * Lifts `seat` along the world's up (in its parent's frame, which carries no scale) until every corner of its drawn box stands
 * `PART_CLEAR` over the ground under it: a rigid part hanging under its car's cage (a pickup's bay over its V-shaped underside, the
 * monster's frame under its lifted body) rests on the road the wreck rests on, not through it. Every corner, not the box's bottom
 * ones: a wreck on its roof or side stands on the box's other faces.
 */
function restOnGround(seat: PartSeat, support: Float32Array | null = null): void {
  const parent = seat.parent;
  if (parent === null) return;
  const drawn = seat.drawn;
  if (drawn.boundingBox === null) drawn.computeBoundingBox();
  const box = drawn.boundingBox!;
  seat.updateMatrix();
  parent.updateWorldMatrix(true, false);
  _seatWorld.multiplyMatrices(parent.matrixWorld, seat.matrix);
  const count = support === null ? 8 : support.length / 3;
  _cornerBox.makeEmpty();
  for (let k = 0; k < count; k++) {
    if (support === null) _corner.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
    else _corner.set(support[k * 3]!, support[k * 3 + 1]!, support[k * 3 + 2]!);
    _corner.applyMatrix4(_seatWorld).toArray(_cornersWorld, k * 3);
    _cornerBox.expandByPoint(_corner);
  }
  // A corner at or over the highest ground under the corners plus the clearance is not lifted by the ground under it.
  const clearAbove = groundTopOver(_cornerBox.min.x, _cornerBox.max.x, _cornerBox.min.z, _cornerBox.max.z) + PART_CLEAR;
  if (_cornerBox.min.y >= clearAbove) return;
  const ground = activeGround();
  let rise = 0;
  for (let k = 0; k < count; k++) {
    const y = _cornersWorld[k * 3 + 1]!;
    if (y >= clearAbove) continue;
    const floor = ground.heightAt(_cornersWorld[k * 3]!, _cornersWorld[k * 3 + 2]!, y + PART_PROBE);
    if (floor !== NO_FLOOR) rise = Math.max(rise, floor + PART_CLEAR - y);
  }
  if (rise <= 0) return;
  // The world's up in the parent's own coordinates (its scale, a cabin's width, taken out): the inverse's second column.
  const up = _parentInverse.copy(parent.matrixWorld).invert().elements;
  seat.position.set(seat.position.x + rise * up[4]!, seat.position.y + rise * up[5]!, seat.position.z + rise * up[6]!);
}

/** The directions of a box's faces, edges and corners: the vertices farthest along them bound a body's lowest point at whatever attitude it lies. */
const SUPPORT_DIRECTIONS: readonly (readonly [number, number, number])[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z] as const))).filter(([x, y, z]) => x !== 0 || y !== 0 || z !== 0);
/** The world corners `restOnGround` reads, xyz in a row each. */
const _cornersWorld = new Float64Array(SUPPORT_DIRECTIONS.length * 3);

/** `geometry`'s vertices farthest along each of `SUPPORT_DIRECTIONS`, xyz in a row each. */
function supportVertices(geometry: THREE.BufferGeometry): Float32Array {
  const pos = geometry.getAttribute("position");
  const out = new Float32Array(SUPPORT_DIRECTIONS.length * 3);
  for (let d = 0; d < SUPPORT_DIRECTIONS.length; d++) {
    const [dx, dy, dz] = SUPPORT_DIRECTIONS[d]!;
    let best = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const along = dx * pos.getX(i) + dy * pos.getY(i) + dz * pos.getZ(i);
      if (along <= best) continue;
      best = along;
      out[d * 3] = pos.getX(i);
      out[d * 3 + 1] = pos.getY(i);
      out[d * 3 + 2] = pos.getZ(i);
    }
  }
  return out;
}

/** What a crash bar was last fitted from (its middle's x and z, its masses' slope, its half width; and the skin before it), and how it then stood. */
interface BarFit {
  from: Float64Array;
  skin: Float32Array;
  /** The write of the drawn skin (`DeformableCar.skinSerial`) `skin` was last read at. */
  readAt: number;
  z: number;
  turn: number;
}

/**
 * A car's interior kit and engine bay, all `PartBatch` seats of the shared props, placed by its style: the cabin shell, both front
 * seats, the rear bench (none on a regular cab), the wheel on the driver's side, the bay under the hood and a crash bar at each end.
 */
export class CarCabin {
  /** The cabin's pose (`car.interior`): `fitInterior` moves it with the crushed cell. */
  readonly pose = new THREE.Group();
  /** How far (m, 0 or less) the roof has dropped past the pose (`squeezeUnderRoof`): the seated driver ducks under it. */
  roofSink = 0;
  /** The bay, then the front and rear crash bars. */
  private readonly under: readonly PartSeat[];
  private readonly rests: readonly THREE.Vector3[];
  /** Rest positions of the masses the bay and bars ride: engine, front bumper, rear bumper, each pair [left, right]. */
  private readonly massRest: readonly (readonly [MassName, THREE.Vector3])[];
  /** The cabin shell, its floor and top (car space, m) at rest, and the roof mass's rest height: the shell squeezes under the roof. */
  private readonly shell: PartSeat;
  private readonly shellY: readonly [floor: number, top: number];
  /** The shell's vertices that bound its lowest point at any attitude (`supportVertices`), in its own space. */
  private readonly shellSupport: Float32Array;
  private readonly shellXZ: readonly [x: number, z: number];
  private readonly roofRest: number;
  /** The roof line's highest over the cabin (m, car space): how far an imprint has flattened the roof is read off it. */
  private readonly roofTop: number;
  private readonly style: BodyStyle;
  /** What folds under a sunk roof: the seats, and the wheel with them. */
  private readonly folding: readonly PartSeat[];
  /** `folding`'s room under the roof, one row a seat (`seatRooms`: a style's cars share them). */
  private readonly rooms: readonly SeatRoom[];
  /** The roof's sink (m) `folding` last folded for. */
  private foldedAt = 0;
  /** The bay's rear and front at rest (m, car z), and each of `under`'s z drift this frame. */
  private readonly bayZ: readonly [rear: number, front: number];
  private readonly driftZ = new Float64Array(3);
  /** The front and the rear crash bar, and how each last stood: x, y, z, turn and width (`barMoved`). */
  readonly bars: readonly PartSeat[];
  private readonly stood = [new Float64Array(5), new Float64Array(5)] as const;
  /** How far (m) out the wheels' inner faces stand at rest, each side. */
  private readonly wellsIn: number;
  /** The body, and what of its skin hides each bar as built. */
  private readonly body: THREE.Mesh;
  private readonly shells: readonly BarShell[];
  /** The front and the rear bar's last fit. */
  private readonly fits: readonly BarFit[];
  /** Each of `under`'s half width (m) and x scale as fitted at rest. */
  private readonly half: Float64Array;
  private readonly restScaleX: Float64Array;

  /** `body`: the car's body, its skin at rest: it holds the bars in. */
  constructor(style: BodyStyle, seats: readonly PartSeat[], group: THREE.Object3D, body: THREE.Mesh) {
    const of = (kind: number) => seats.filter((s) => s.kind === kind);
    const [cabin] = of(PART_KIND.interior);
    const [driver, passenger] = of(PART_KIND.seatFront);
    const [rear] = of(PART_KIND.seatRear);
    const [wheel] = of(PART_KIND.wheel);
    const [bay] = of(PART_KIND.engineBay);
    const bars = of(PART_KIND.crashBar);
    const seat = driverSeat(style);
    const lean = seat.recline - SEAT_RECLINE;
    const bMid = (style.bPillar.rear + style.bPillar.front) * 0.5;
    const roof = roofAt(bMid, style).y - HEADLINER_DROP;
    const halfX = beltX(bMid, style) - CABIN_INSET;
    const floor = style.tubs[0]![2];
    fitBox(cabin!, { halfX: REF_CABIN.halfX, y0: REF_CABIN.floor, y1: REF_CABIN.roof, z0: REF_CABIN.rear, z1: REF_CABIN.front }, halfX, floor, roof, style.rearBulkhead.z, style.windshield.base[1]);
    this.shell = cabin!;
    this.shellSupport = supportVertices(cabin!.geometry);
    this.shellXZ = [cabin!.position.x, cabin!.position.z];
    this.shellY = [floor, roof];
    place(driver!, seat.hip.x, seat.hip.y, seat.hip.z, lean);
    place(passenger!, -seat.hip.x, seat.hip.y, seat.hip.z, lean);
    wheel!.position.copy(seat.wheel);
    wheel!.rotation.set(WHEEL_TILT, 0, 0);
    wheel!.updateMatrix();
    this.pose.add(cabin!, driver!, passenger!, wheel!);
    const back = style.seats.rear;
    if (back) {
      place(rear!, 0, back[0], back[1], 0, halfX / REF_CABIN.halfX, benchDepth(rear!.geometry, back, style));
      this.pose.add(rear!);
    }
    this.style = style;
    this.folding = back ? [driver!, passenger!, wheel!, rear!] : [driver!, passenger!, wheel!];
    this.rooms = seatRooms.get(style) ?? this.folding.map((folds) => seatRoom(folds, style));
    seatRooms.set(style, this.rooms);
    let roofTop = roof + HEADLINER_DROP;
    for (let z = style.roofZ[0]; z <= style.roofZ[1]; z += 0.1) roofTop = Math.max(roofTop, roofAt(z, style).y);
    this.roofTop = roofTop;

    const [zRear, zFront, troughFloor] = bayTub(style);
    // The bay and the crash bars stand between the wheels' inner faces: a narrow-track car's wheels stand inside its nose's sides.
    const frame = carFrame(style);
    const wellsIn = frame.halfTrack - frame.rig.tyre.halfW;
    let bayHalf = wellsIn;
    for (let z = zRear; z <= zFront; z += 0.1) bayHalf = Math.min(bayHalf, sampleSlice(z, style.profile).hw - BAY_INSET);
    // On the floor pan where it rides over the trough's floor, as the drawn trough is (`tubAt`); over a bay the pan only rises toward the nose.
    const bayFloor = Math.max(troughFloor, floorY(zRear, style), floorY(zFront, style));
    const bayTop = sampleSlice((zRear + zFront) * 0.5, style.profile).yBelt - HOOD_UNDER;
    fitBox(bay!, { halfX: REF_BAY.halfX, y0: REF_BAY.floor, y1: REF_BAY.top, z0: REF_BAY.rear, z1: REF_BAY.front }, bayHalf, bayFloor, bayTop, zRear, zFront);
    this.bayZ = [zRear, zFront];
    const { front, rear: tail } = style.bumpers;
    bars[0]!.position.set(0, front.seat.y, front.seat.z);
    bars[1]!.position.set(0, tail.seat.y, -tail.seat.z);
    bars[1]!.rotation.set(0, Math.PI, 0);
    const barHalf = Math.min(CRASH_BAR_HALF, wellsIn);
    for (const bar of bars) bar.scale.x = barHalf / CRASH_BAR_HALF;
    this.wellsIn = wellsIn;
    this.half = Float64Array.of(bayHalf, barHalf, barHalf);
    bars[0]!.updateMatrix();
    bars[1]!.updateMatrix();
    group.add(this.pose, bay!, ...bars);
    this.body = body;
    this.shells = barShellsOf(style, body.geometry, bars);
    this.fits = this.shells.map((shell) => ({ from: new Float64Array(4).fill(NaN), skin: unreadSkin(shell), readAt: -1, z: 0, turn: 0 }));

    this.bars = bars;
    this.under = [bay!, ...bars];
    this.rests = this.under.map((s) => s.position.clone());
    this.restScaleX = Float64Array.from(this.under, (s) => s.scale.x);
    const rig = frame.rig.masses;
    const restOf = (name: MassName): readonly [MassName, THREE.Vector3] => [name, new THREE.Vector3(...rig.find((m) => m.name === name)!.rest)];
    this.massRest = (["engineL", "engineR", "bumperFL", "bumperFR", "bumperRL", "bumperRR"] as const).map(restOf);
    this.roofRest = restOf("roof")[1].y;
  }

  /** The bay shows while the hood is off or open, each crash bar while its bumper is off or hanging: `parts` are the car's own. */
  watch(parts: readonly DetachPart[]): void {
    const hood = parts.find((p) => p.name === LID.hood)!;
    const front = parts.find((p) => p.name === BUMPER_F)!;
    const rear = parts.find((p) => p.bumper && p !== front)!;
    this.under[0]!.showIf = () => hood.detached || hood.hingeT > BAY_OPEN || hood.swing!.theta > BAY_OPEN;
    this.under[1]!.showIf = () => front.detached || front.hingeT > BAR_OPEN;
    this.under[2]!.showIf = () => rear.detached || rear.hingeT > BAR_OPEN;
  }

  /**
   * The bay rides the engine masses through a crush, its front no further out than the nose (the front bumper's masses), and each bar
   * its bumper's, turned as they went and inside the skin before it (`poseBar`), none sideways into a wheel: once a frame on a crashed car, at rest without (`deform` null). On a wreck each then rests on the ground under it.
   * A bar its bumper hides is neither held, turned nor lifted: it is on the first call after it came into view.
   * `skinSerial`: the count of the drawn skin's writes. True when a bar in view stands elsewhere than after the last call.
   */
  fit(deform: StreamedDeformation | null, skinSerial: number): boolean {
    // A wreck's wheels stand where its hubs travelled (`hubTravel`, as `Suspension` seats them): the bay and bars keep off those, narrowing where the hubs leave less room.
    if (deform?.massActive) for (let i = 0; i < 4; i++) deform.hubTravel(HUBS[i]!, _travel, i * 2);
    else _travel.fill(0);
    for (let k = 0; k < this.under.length; k++) {
      const seat = this.under[k]!;
      seat.position.copy(this.rests[k]!);
      seat.scale.x = this.restScaleX[k]!;
      this.driftZ[k] = 0;
      if (deform === null) {
        if (k > 0) seat.rotation.y = k === 1 ? 0 : Math.PI;
        continue;
      }
      const [l, lRest] = this.massRest[2 * k]!;
      const [r, rRest] = this.massRest[2 * k + 1]!;
      _bay.copy(deform.massLocal(l)).sub(lRest);
      _mass.copy(deform.massLocal(r)).sub(rRest);
      seat.position.add(_bay.add(_mass).multiplyScalar(0.5));
      const wheel = k === 2 ? 2 : 0;
      const left = -this.wellsIn + _travel[wheel * 2]!;
      const right = this.wellsIn + _travel[wheel * 2 + 2]!;
      const half = Math.max(MIN_HALF, Math.min(this.half[k]!, (right - left) * 0.5));
      seat.scale.x *= half / this.half[k]!;
      seat.position.x = THREE.MathUtils.clamp(seat.position.x, left + half, Math.max(left + half, right - half));
      this.driftZ[k] = _bay.z;
      if (k > 0) this.poseBar(k, (deform.massLocal(r).z - rRest.z - deform.massLocal(l).z + lRest.z) / (rRest.x - lRest.x), half, skinSerial);
    }
    const [zRear, zFront] = this.bayZ;
    const [engine, nose] = this.driftZ;
    const bay = this.under[0]!;
    const sz = (zFront + Math.min(engine!, nose!) - zRear - engine!) / (REF_BAY.front - REF_BAY.rear);
    bay.scale.z = sz;
    bay.position.z = zRear + engine! - REF_BAY.rear * sz;
    if (deform !== null) for (let k = 0; k < this.under.length; k++) if (k === 0 || this.under[k]!.showIf?.() === true) restOnGround(this.under[k]!);
    for (let k = 0; k < this.under.length; k++) this.under[k]!.updateMatrix();
    let moved = false;
    for (let k = 0; k < this.bars.length; k++) {
      const bar = this.bars[k]!;
      // A bar in view is composed as it is drawn: `PoseBlend` moves it between two writes. A reset comes here before its bumper is back: none is in view then.
      bar.matrixAutoUpdate = deform !== null && bar.showIf?.() === true;
      if (bar.matrixAutoUpdate && this.barMoved(k)) moved = true;
    }
    return moved;
  }

  /** Whether a bar has come into view since the last `fit` of a crashed car, which left it out. */
  barWaits(): boolean {
    for (let k = 0; k < this.bars.length; k++) if (this.bars[k]!.showIf?.() === true && !this.bars[k]!.matrixAutoUpdate) return true;
    return false;
  }

  /** Whether bar `k` of `bars` stands elsewhere than when last asked (`samePose`). */
  private barMoved(k: number): boolean {
    const { position, rotation, scale } = this.bars[k]!;
    const at = this.stood[k]!;
    if (samePose(at[0]!, position.x) && samePose(at[1]!, position.y) && samePose(at[2]!, position.z) && samePose(at[3]!, rotation.y) && samePose(at[4]!, scale.x)) return false;
    at[0] = position.x;
    at[1] = position.y;
    at[2] = position.z;
    at[3] = rotation.y;
    at[4] = scale.x;
    return true;
  }

  /** Crash bar `k` (1 the front one, 2 the rear), `half` (m) to each end, its masses' z over their x now `slope`: fitted again only when one of those or the skin before it moved, that read only after another write of it (`skinSerial`), since a dented car comes here every frame. Not while its bumper hides it. */
  private poseBar(k: number, slope: number, half: number, skinSerial: number): void {
    const seat = this.under[k]!;
    if (seat.showIf?.() !== true) return;
    const { x, z } = seat.position;
    const last = this.fits[k - 1]!;
    const { from } = last;
    const moved = last.readAt !== skinSerial && skinMoved(this.shells[k - 1]!, this.body.geometry.getAttribute("position").array, last.skin);
    last.readAt = skinSerial;
    if (moved || !samePose(from[0]!, x) || !samePose(from[1]!, z) || !samePose(from[2]!, slope) || !samePose(from[3]!, half)) {
      from[0] = x;
      from[1] = z;
      from[2] = slope;
      from[3] = half;
      this.fitBar(k, last);
    }
    seat.position.z = last.z;
    // Written, the angle is turned into a quaternion: only when it is another.
    if (seat.rotation.y !== last.turn) seat.rotation.y = last.turn;
  }

  /** Turns bar `k` as its bumper's masses went and holds it inside the skin before it as that is now, for the skin folds further than the masses do. */
  fitBar(k: number, fit: BarFit): void {
    const x = fit.from[0]!;
    const z = fit.from[1]!;
    const slope = fit.from[2]!;
    const half = fit.from[3]!;
    BAR_ENDS[0] = z - slope * half;
    BAR_ENDS[1] = z + slope * half;
    barInside(this.shells[k - 1]!, fit.skin, k === 1 ? 1 : -1, x, half);
    fit.z = (BAR_ENDS[0]! + BAR_ENDS[1]!) / 2;
    fit.turn = (k === 1 ? 0 : Math.PI) + detAtan2(BAR_ENDS[0]! - BAR_ENDS[1]!, 2 * half);
  }

  /** The shell squeezes and the seats fold by the roof's drop (`deform` null: at rest), a load's crush too: the dash and its screen stand 0.3 m under the roof line, less than a 0.4 m crush. */
  squeezeUnderRoof(deform: StreamedDeformation | null): void {
    const [floor, top] = this.shellY;
    const sink = deform === null ? 0 : Math.min(0, this.roofDrop(deform) - this.pose.position.y);
    this.roofSink = sink;
    this.foldSeats(sink);
    const sy = (top + sink - floor) / (REF_CABIN.roof - REF_CABIN.floor);
    this.shell.scale.y = sy;
    this.shell.position.set(this.shellXZ[0], floor - REF_CABIN.floor * sy, this.shellXZ[1]);
    this.shell.updateMatrix();
  }

  /** How far (m, negative down) the roof has dropped: its mass, or the skin where a belly's imprint flattened it lower than the mass went. */
  private roofDrop(deform: StreamedDeformation): number {
    const roofZ = this.style.roofZ;
    return Math.min(deform.massLocal("roof").y - this.roofRest, deform.imprintLow(REF_CABIN.halfX, roofZ[0], roofZ[1]) - this.roofTop);
  }

  /** Folds the seats and the wheel down onto their feet, each as far as keeps it under a roof that sank `sink` m. */
  private foldSeats(sink: number): void {
    if (sink === this.foldedAt) return;
    this.foldedAt = sink;
    for (let k = 0; k < this.folding.length; k++) {
      const seat = this.folding[k]!;
      const { y, foot, room, rise } = this.rooms[k]!;
      let share = 1;
      for (let i = 0; i < rise.length; i++) if (room[i]! + sink < share * rise[i]!) share = (room[i]! + sink) / rise[i]!;
      share = Math.max(FOLD_MIN, share);
      seat.scale.y = share;
      seat.position.y = y + foot * (1 - share);
      seat.updateMatrix();
    }
  }

  /**
   * A wreck lying over (up under `UPRIGHT_UP_Y`) stands the shell on the ground it rests on, as the bay and the frame do: the shell is rigid and the cell
   * it rides crushes with the skin, so a roof-down car pitched on its crushed nose had the dash corner 5-7 cm in the ground. After `squeezeUnderRoof`.
   */
  standOnGround(): void {
    const group = this.pose.parent;
    if (group === null) return;
    group.updateWorldMatrix(true, false);
    if (group.matrixWorld.elements[5]! >= UPRIGHT_UP_Y) return;
    restOnGround(this.shell, this.shellSupport);
    this.shell.updateMatrix();
  }
}

/** Each axle's wheels (`car.wheels` order FL, FR, RL, RR) from its −x end to its +x end: turned half round, the front one's +z points back, to the car's middle as the rear one's does. */
const AXLE_ENDS = [[1, 0, Math.PI], [2, 3, 0]] as const;
/** A gone wheel's axle end stands at least this far (m) over the ground under it: the tube's 6.5 cm radius and its tip 5 cm inboard of the hub. */
const STUB_CLEAR = 0.08;
/** The ground under a gone wheel's axle end is looked up from this far (m) over it: a stub already in a slope finds no floor under itself. */
// ponytail: under a bridge deck within this of the stub, the lookup finds the deck; fine for a wreck's side.
const STUB_PROBE = 1.5;
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();

/** The frame's rear and front ends (m, car z) at rest. */
const FRAME_REAR = FRAME_RAIL_Z - FRAME_RAIL_LENGTH / 2;
const FRAME_FRONT = FRAME_RAIL_Z + FRAME_RAIL_LENGTH / 2;

/** A lifted truck's undercarriage, `PartBatch` seats: the ladder frame rides the body, an axle rides each pair of wheels where they are drawn. */
export class CarUnderbody {
  /** Front, rear; they ride with the wheels (`assignClass` hangs them in the hub group). */
  readonly axles: readonly PartSeat[];
  private readonly frame: PartSeat;
  private readonly wheels: readonly THREE.Object3D[];
  /** Each wheel's rest hub: where a popped wheel's end of its axle stays. */
  private readonly rests: readonly THREE.Vector3[];
  /** Rest positions of the masses the frame rides: its rails, the rear axle, the nose (front bumper), each [left, right] (the axle's twice). */
  private readonly massRest: readonly (readonly [MassName, THREE.Vector3])[];

  constructor(style: BodyStyle, seats: readonly PartSeat[], group: THREE.Object3D, wheels: readonly THREE.Object3D[]) {
    this.frame = seats.find((s) => s.kind === PART_KIND.ladderFrame)!;
    this.axles = seats.filter((s) => s.kind === PART_KIND.axle);
    this.wheels = wheels;
    this.rests = wheels.map((w) => w.position.clone());
    const rig = carFrame(style).rig.masses;
    const restOf = (name: MassName): readonly [MassName, THREE.Vector3] => [name, new THREE.Vector3(...rig.find((m) => m.name === name)!.rest)];
    this.massRest = (["railL", "railR", "axleR", "axleR", "bumperFL", "bumperFR"] as const).map(restOf);
    group.add(this.frame, ...this.axles);
    this.follow();
  }

  /** The mean drift (car space, into `out`) of `massRest` pair `k` this frame. */
  private drift(deform: StreamedDeformation, k: number, out: THREE.Vector3): THREE.Vector3 {
    const [l, lRest] = this.massRest[2 * k]!;
    const [r, rRest] = this.massRest[2 * k + 1]!;
    out.copy(deform.massLocal(l)).sub(lRest);
    return out.add(_mass.copy(deform.massLocal(r)).sub(rRest)).multiplyScalar(0.5);
  }

  /**
   * The frame rides its rails through a crush: its rear end the rear axle's, its front the rails' and no further out than the nose (the
   * front bumper's masses), so a nose crushed back never leaves the rigid frame standing out of it, and it rests on the ground under it;
   * once a frame on a crashed car, at rest without (`deform` null).
   */
  fit(deform: StreamedDeformation | null): void {
    const f = this.frame;
    f.position.set(0, 0, 0);
    f.scale.set(1, 1, 1);
    if (deform !== null) {
      const rails = this.drift(deform, 0, _p);
      const back = this.drift(deform, 1, _q).z;
      const nose = this.drift(deform, 2, _bay).z;
      const sz = (FRAME_FRONT + Math.min(rails.z, nose) - FRAME_REAR - back) / (FRAME_FRONT - FRAME_REAR);
      f.position.set(rails.x, rails.y, FRAME_REAR + back - FRAME_REAR * sz);
      f.scale.z = sz;
      restOnGround(f);
    }
    f.updateMatrix();
  }

  /** Each axle onto its wheels' hubs, tilted with them; a wheel that left the car leaves its end on its rest hub, lifted clear of the ground (`stub`), and the axle (its diff and links under the tube) rests on the ground under it. */
  follow(): void {
    for (let k = 0; k < 2; k++) {
      const axle = this.axles[k]!;
      const [from, to, turn] = AXLE_ENDS[k]!;
      const a = this.wheels[from]!;
      const b = this.wheels[to]!;
      const p = a.parent === axle.parent ? a.position : this.stub(from, axle.parent!, _p);
      const q = b.parent === axle.parent ? b.position : this.stub(to, axle.parent!, _q);
      const across = hypot2(q.x - p.x, q.z - p.z);
      axle.position.addVectors(p, q).multiplyScalar(0.5);
      axle.rotation.set(0, turn, detAtan2(q.y - p.y, across));
      axle.scale.set(hypot2(across, q.y - p.y) / (2 * AXLE_HALF_SPAN), 1, 1);
      restOnGround(axle);
      axle.updateMatrixWorld();
    }
  }

  /** A gone wheel's axle end in `hubs`' frame (into `out`): its rest hub, raised along the world's up until the tube clears the ground by `STUB_CLEAR` (the monster's hubs stand 0.34 m outside its side, so a wreck lying on it drew the stub in the road). */
  // ponytail: it rises along the world's up, not the tube, so a tilted wreck's tip lands a hair off clear; second order (0.5 cm at 10°).
  private stub(i: number, hubs: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    const e = hubs.matrixWorld.elements;
    const { x, y, z } = out.copy(this.rests[i]!);
    const wy = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    const ground = activeGround().heightAt(e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, e[2]! * x + e[6]! * y + e[10]! * z + e[14]!, wy + STUB_PROBE);
    const rise = ground === NO_FLOOR ? 0 : ground + STUB_CLEAR - wy;
    // The world's up in the hubs' frame: the matrix's row 1 (the hub group carries no scale).
    if (rise > 0) out.set(x + rise * e[1]!, y + rise * e[5]!, z + rise * e[9]!);
    return out;
  }
}

/** The painted body's vertices a gone bumper bares (`front` or rear): from `BARE_REACH.inward` inside its seat out to the end, up to `BARE_REACH.up` over it; never an inner panel's. */
export function bumperBare(style: BodyStyle, body: THREE.BufferGeometry, front: boolean): Int32Array {
  const { seat } = front ? style.bumpers.front : style.bumpers.rear;
  const pos = body.getAttribute("position");
  const paint = body.getAttribute(PRIMER_ATTRIBUTE);
  const from = seat.z - BARE_REACH.inward;
  const out: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const z = front ? pos.getZ(i) : -pos.getZ(i);
    if (z >= from && pos.getY(i) <= seat.y + BARE_REACH.up && paint.getX(i) === 0) out.push(i);
  }
  return Int32Array.from(out);
}

/** The body at `verts` the unpainted inner panel a torn bumper bares (`on`), or paint again, by the paint's `primer` attribute. */
export function setBare(verts: Int32Array, body: THREE.BufferGeometry, on: boolean): void {
  const attr = body.getAttribute(PRIMER_ATTRIBUTE) as THREE.BufferAttribute;
  for (let k = 0; k < verts.length; k++) attr.setX(verts[k]!, on ? INNER_PANEL : 0);
  attr.needsUpdate = true;
}
