import * as THREE from "three";
import type { DeformableCar } from "./car.ts";
import { REST_SPEED } from "../kernel/constants.ts";
import { HIT_SIZE, PQ_BODY, PQ_SIZE } from "../world/surfaces.ts";
import { ASKER } from "../world/prism.ts";
import { carFrame, type CarFrame } from "./car-rig.ts";
import { CAR_STYLES } from "./car-variants.ts";
import { CarSurfaces } from "./car-surfaces.ts";
import { CAGE_BAR_VERTICES, CAGE_HELD_VERTICES, CAGE_KEPT_VERTICES, CAGE_PART_VERTICES, CAGE_TUB_VERTICES, CAGE_VERTICES, SILL_CAPACITY } from "./car-cage.ts";
import { centreInto, inverseInto } from "./car-cage-rig.ts";
import { store3d } from "../kernel/store.ts";

export const G = 9.6;
/** Sizes the per-slice tables and the unbound body: every frame's belly and wheels share the sedan's layout. */
const PLATFORM = carFrame(CAR_STYLES.sedan);
/** Room for a style's cage vertices at most (`CAGE_VERTICES`, the underside points held over it, `CAGE_HELD_VERTICES`, the C-post's kept crown points, `CAGE_KEPT_VERTICES`, its bed's tubs, `CAGE_TUB_VERTICES`, its parts apart, `CAGE_PART_VERTICES`, and a cruiser's light bar and push bar, `CAGE_BAR_VERTICES`), a wreck's sill samples (`SILL_CAPACITY`) and the belly: `loadPoints` fills it per body each slice. */
const POINT_CAPACITY = CAGE_VERTICES + CAGE_HELD_VERTICES + CAGE_KEPT_VERTICES + CAGE_TUB_VERTICES + CAGE_PART_VERTICES + CAGE_BAR_VERTICES + SILL_CAPACITY + PLATFORM.belly.length;
/** The loaded points as flat car-local x, y (class lift on), z rows: `hullPoint` reads them per slice without unpacking a tuple. */
export const POINT_X = new Float64Array(POINT_CAPACITY);
export const POINT_Y = new Float64Array(POINT_CAPACITY);
export const POINT_Z = new Float64Array(POINT_CAPACITY);
/** Per belly point this slice: 1 while the body has no drawn body over it (a wreck's cage bottom, an intact car's `bellyAbsent`: a bumper's rounded corner has no node there), so it is no point. */
export const BELLY_ABSENT = new Uint8Array(PLATFORM.belly.length);
export const HUBS = ["hubFL", "hubFR", "hubRL", "hubRR"] as const;
/** Neighbouring belly points as belly index pairs (along x at one z, along z at one x): where the two stand on different patches,
 *  the belly between them meets that patch's edge (`edgeCross`), as a ramp's crest does between rows half a metre apart. */
export const SEGS: Int16Array = (() => {
  const belly = PLATFORM.belly;
  const pairs = new Int16Array(belly.length * belly.length);
  let m = 0;
  for (let i = 0; i < belly.length; i++) {
    for (let j = i + 1; j < belly.length; j++) {
      const [xi, , zi] = belly[i]!;
      const [xj, , zj] = belly[j]!;
      if (xi !== xj && zi !== zj) continue;
      let between = false;
      for (const [xk, , zk] of belly) {
        if (zi === zj && zk === zi && (xk - xi) * (xk - xj) < 0) between = true;
        if (xi === xj && xk === xi && (zk - zi) * (zk - zj) < 0) between = true;
      }
      if (between) continue;
      pairs[m++] = i;
      pairs[m++] = j;
    }
  }
  return pairs.slice(0, m);
})();
/**
 * How far apart (m) a tyre's side-face samples (`readTyreSides`) lie along its length: no further than the thinnest solid the world places is
 * across, so a solid never stands between two of them while the tyre straddles it (a wall thinner than the tyre is long stood between its
 * four corners, and the rear pair rolled through it). They lie along both edges of its tread in plan, at hub height. A face that stands
 * no higher over the hub than the tyre mounts is its floor (`wheelContact` asks from the hub too); points under the hub met a kerb the
 * tread climbs as a wall.
 */
export const TYRE_SAMPLE_GAP = 0.2;
/** Most samples along one edge of a tyre: the largest tyre's diameter over `TYRE_SAMPLE_GAP`, plus the end (`tyre-sides.test.ts` holds it for every class). */
export const TYRE_ALONG_MAX = 8;
/** Contacts a body can hold in one slice: its four tyres' spring rows and every tyre sample's side row, its points, and a belly segment's edge each. */
export const CONTACTS = 4 * (1 + 2 * TYRE_ALONG_MAX) + POINT_CAPACITY + SEGS.length / 2;
/** A wheel this close (m) to the ground counts as down. */
export const TOUCH = 0.03;
/** Restitution of a body point closing faster than `BOUNCE_V` (m/s); slower contacts and tyres (their springs,
 *  `Suspension`, take a landing) don't bounce. */
export const RESTITUTION = 0.25;
export const BOUNCE_V = 1.5;
/** The closing speed (m/s) from which a contact is a crash, not a touch: into a fixed solid's face (`wallBounce`), or onto another car's top (`CLOSING`). */
export const WALL_CRUSH = 5.5;
/** Friction: the body scraping (the rigid step's and a fixed solid's face, `wallBounce`, and a torn part's metal on any ground: published body drag factors on pavement run 0.4-0.65 g), a tyre across its tread (it rolls freely along it). */
export const MU_BODY = 0.6;
/** Contact is solved at this rate (Hz) however long the physics step (`stepWorld` splits it): a face's crush depth is the slice's own discretisation otherwise (8 % apart at 60 and 240 Hz). */
export const CONTACT_HZ = 480;
/** A top flatter than this (normal's up component: the body's friction cone, `MU_BODY`) holds a body point that comes down on it; a steeper one, met at crash speed, is a car's flank or edge. */
export const HOLDING_NY = 1 / Math.sqrt(1 + MU_BODY * MU_BODY);
/** A tyre on a face this shallow (normal's up component over it: a slope under 70°) pushes and lifts straight up, in its springs and past their stop alike (no drag on the world: the drive grips). A steeper face is a wall: the tyre pushes along its normal. */
export const CLIMB_NY = 0.34;
/** A point at crash speed deeper than this many slices of its closing is not on a top it came down on but inside the car it crossed the plan of (`readPoints`). */
export const SIDE_ENTRY_SLICES = 2;
/** The depth (m) a point may sit past `SIDE_ENTRY_SLICES` slices of closing before it counts as inside: the cage's own fit (a few cm). */
export const SIDE_ENTRY_SLACK = 0.02;

export const _r = new THREE.Vector3();
/** The body's centre of mass in the world, moved through the slice by `moveBody` and then by the solve (`solveRows`). */
export const centreOfMass = new THREE.Vector3();
const _axis = new THREE.Vector3();
export const _dq = new THREE.Quaternion();
export const _eul = new THREE.Euler();
export const UP = new THREE.Vector3(0, 1, 0);
export const _up = new THREE.Vector3();
export const _fd = new THREE.Vector3();
/** A driven car's Euler yaw drifts by up to this (rad) in a rigid turn before it is a tumble (a flip is no heading). */
export const YAW_HOLD = 0.5;
const _qi = new THREE.Quaternion();
export const _x = new THREE.Vector3();
export const _z = new THREE.Vector3();
export const _vp = new THREE.Vector3();
const _rn = new THREE.Vector3();
const _k = new THREE.Vector3();
export const _tn = new THREE.Vector3();
export const R = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
export const _lift = new THREE.Vector3();
/**
 * Scalars the solver hands between its functions (a double passed or returned across a call that is not inlined is boxed, an allocation
 * per call): the impulse `give` and `push` give and the part of it that stops closing, the speed `reach` reads, the closing the weight
 * brings (`weightClosing`) and the depth `bodyContact` takes.
 */
export const _s = new Float64Array(8);
export const S_J = 0;
export const S_JD = 1;
export const S_REACH = 2;
export const S_WEIGHT = 3;
export const S_PEN = 4;
/** How deep (m) the deepest row a wreck at rest still lifts out of the world's ground stands in it (`solveRows`, this step's car). */
export const S_LIFTING = 5;
/** The loaded points `S_HELD_FROM` up to `S_HELD_TO` are an intact car's held underside points (`layPoints`): the drawn rocker, read as the belly's rows are. */
export const S_HELD_FROM = 6;
export const S_HELD_TO = 7;
export const N = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
/** Per contact: the direction its impulse and its lift go: up for a tyre on a face it can climb, else the face's normal. */
export const DIR = Array.from({ length: CONTACTS }, () => UP);
export const TYRE = Array.from({ length: CONTACTS }, () => false);
/** Per tyre row: the grip (`C_GRIP`, 1 dry asphalt) of what its tread stands on, which a wreck's dragged tyre rubs by; 1 on a side face, which has no ground's grip. */
export const GRIP = new Float64Array(CONTACTS);
export const SOFT = Array.from({ length: CONTACTS }, () => false);
/** Per contact: a wreck's hub floor, which its masses hold where they stand: the lift puts the body up out of it however deep the crush drove it. */
export const HUB = Array.from({ length: CONTACTS }, () => false);
/** Per contact: the face slot it presses (-1 rigid), the car whose top it stands on (-1 the world), how far that point follows its crush, its sink past what holds it. */
export const SLOT = Array.from({ length: CONTACTS }, () => -1);
export const OWN = Array.from({ length: CONTACTS }, () => -1);
export const FOLLOW = Array.from({ length: CONTACTS }, () => 1);
export const SINK = Array.from({ length: CONTACTS }, () => 0);
/** Per tyre in its springs: how far (m, vertical) its spring is pressed past the rest ride, negative while it hangs toward its droop. */
export const PRESS = new Float64Array(CONTACTS);
/** Per tyre in its springs: the share of the body's weight its spring holds at the rest ride, by where the centre of mass stands over the wheels (a quarter each over their middle). */
export const SHARE = new Float64Array(CONTACTS);
/** Per tyre in its springs: the impulse (per unit mass) its spring and damper push with this slice, what its face carries of it. */
export const ASK = new Float64Array(CONTACTS);
/**
 * Per contact of the rigid solve: its normal impulse over the passes; the first contact pressing the same face slot (-1: a rigid
 * surface); and, at that first contact, what the slot carries this slice, the most its contacts asked of it, and their sum in a pass.
 */
export const ACC = new Float64Array(CONTACTS);
export const FIRST = new Int32Array(CONTACTS);
export const ROOM = new Float64Array(CONTACTS);
export const DEMAND = new Float64Array(CONTACTS);
export const SUMF = new Float64Array(CONTACTS);
/**
 * Per contact: the speed (m/s) it closes on its surface at before the solve (0 for a point moving off). Only a contact closing slower than a
 * crash (`WALL_CRUSH`) rests on the car under it (`CarSurfaces.commit`, `restsOn`): a monster's bumper meeting a sedan's bonnet head-on at
 * 55 m/s each rode up it as a ramp, read as resting on it, and the pair's crush never ran.
 */
export const CLOSING = new Float64Array(CONTACTS);
/** Per body contact: how hard its surface cuts the body's paint as it slides on it (`SURFACE_CUT`; a car's top 0, which its own pair contact scratches). */
export const CUT = new Float64Array(CONTACTS);
/** Per contact: the speed (m/s) its gap to the surface lets it close at over this slice (0 for a point in the surface). */
export const GAPV = new Float64Array(CONTACTS);
/** A point this close (m) over its surface is a contact already: it is held where it would arrive within the slice, not after it. */
export const SPECULATIVE_GAP = 0.0002;
/** Margin (m) the whole-body clear check keeps for its own rounding against each point's test (both are ~1e-15 of a few metres). */
export const CLEAR_ROUND = 1e-6;
/** Passes of the contact solve over a slice's contacts: a contact parting gives back its rest impulse over them (a sedan on a roof stood still). */
export const PASSES = 12;
/** Passes for a body at rest (what a slice's gravity leaves it, under `REST_SPEED`, as `loose-step.ts` counts rest): 12 left the car-on-car friction unconverged (rebuilt from 0 every slice), and the house of cards' top car crept 0.13 mm in 10 s on the residual. 24 passes crept, 48 stood still. ponytail: more passes at rest, not a warm start; a friction+normal warm start across slices if the rest cost shows in the cost rows. */
export const REST_PASSES = 48;
/** The speed (m/s) a body at rest parts from what it stands in (a wreck from the ground, a tyre from the face it pressed): under `REST_SPEED`, so it stays at rest and may sleep. */
export const GROUND_LIFT_V = REST_SPEED / 3;
/** The closing speed (m/s, 11 km/h) under which the car whose own motion carries it into another is pushing it, as a bumper nudge or a PIT's touch does: a push takes no crash for the pusher (the other car's rule is unchanged). A bumper takes 2.2 m/s undamaged; a taught PIT closes at matched speed. */
const PUSH_MAX = 3;

/** Whether a car moving `approach` m/s into the other (its own velocity along the contact normal, toward the other) pushes at the pair's `relative` plan speed (m/s): it is moving into the other, and the cars' relative motion is under `PUSH_MAX`, so a slide along a flank is no push. A fixed solid is no other car: it has no pusher. */
export function pushes(approach: number, relative: number): boolean {
  return approach > REST_SPEED && relative < PUSH_MAX;
}

/** The most (in G·dt) the solve's change of velocity moves the body within its own slice (half of it, the trapezoid rule). */
export const SOLVE_MOVE_G = 1.5;
/** Per contact: the depth (m) along its normal the lift has still to take out (-Infinity: a row that does not lift). */
export const LEFT = new Float64Array(CONTACTS);
/** Per contact: the belly resting on the world's ground (it only resists, see `stepFree`). */
export const UNDER = Array.from({ length: CONTACTS }, () => false);
/**
 * Per contact: the car whose top it is on when that car is in the rigid step (null: the world's ground, or a car its wheels or its
 * masses hold, which stays put), that car's arm to the point from its centre of mass, and the stepping car's mass over its.
 */
export const HELD = Array.from({ length: CONTACTS }, (): DeformableCar | null => null);
const ARM = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
export const RATIO = new Float64Array(CONTACTS);
/** Per contact with a car under it: that car's inverse inertia about its own axes, per unit mass. */
const HELD_INV = Array.from({ length: CONTACTS }, () => PLATFORM.invI);
const WRECK_INV = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
/** The wrecks that take this slice's reaction of the stepping car's tyres, and what they moved at before it: a wreck's masses are handed the change once, after the solve. */
const pressed = { count: 0, wrecks: new Array<DeformableCar | null>(PLATFORM.wheels.length).fill(null) };
const PRESSED_FROM = new Float64Array(PLATFORM.wheels.length * 6);
/** Per contact of a loose part: its surface's own velocity at the point (`partSurface`), which its row closes at and rubs against; the surface feels nothing of it. */
export const SURF_V = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
/** Per contact: the friction impulse (world, per unit mass) it has given over the passes, held within its friction of `ACC`. */
export const FRA = Array.from({ length: CONTACTS }, () => new THREE.Vector3());
/**
 * Per contact this slice: the closing its own gravity and the weight borne on the stepping car bring there, left to stop against the car
 * under as fixed (a tyre in its springs: its quarter of the weight), and the impulse beyond it that moved that car at once.
 */
export const REST = new Float64Array(CONTACTS);
export const DYN = new Float64Array(CONTACTS);
/** Per contact this slice: the rest impulse it has taken (its share of stopping gravity and the borne weight), given back as it parts. */
export const RIMP = new Float64Array(CONTACTS);
/** The weight borne on the stepping car since its last step (`CarSurfaces.takeBorne`): its velocity and spin change. */
export const _lv = new THREE.Vector3();
export const _lw = new THREE.Vector3();
/** The body's velocity before the slice's gravity and solve (its centre moves by it), and the change the solve made. */
export const _vMove = new THREE.Vector3();
export const _dvSolve = new THREE.Vector3();
/** Per belly point (`POINTS` index) this slice: its world position, its rise (surface height less its own) and its patch (`patchOf`). */
export const BX = new Float64Array(POINT_CAPACITY);
export const BY = new Float64Array(POINT_CAPACITY);
export const BZ = new Float64Array(POINT_CAPACITY);
export const BRISE = new Float64Array(POINT_CAPACITY);
export const BPATCH = new Float64Array(POINT_CAPACITY);
/** Per belly point this slice: 1 while its reading is not taken (nothing stands within its slice's travel of it, `readBelly`). */
export const UNREAD = new Uint8Array(POINT_CAPACITY);
/** The surfaces of a car in no world (a bare harness): the world's ground alone. */
export const LOCAL = new CarSurfaces();
export const HIT = new Float64Array(HIT_SIZE);
/** The query point `pointContact` is asked (world x, z and the asking height y). */
export const PQ = new Float64Array(PQ_SIZE);
PQ[PQ_BODY] = 1;
/** Per contact: its Coulomb coefficient against its face (a car's body or a torn part `MU_BODY`, a tyre's `MU_TYRE`). */
export const MU = new Float64Array(CONTACTS);
/**
 * Per car-owned contact the rows of a solve exchange momentum with a car (`HELD`): whether `noteClosing` has read it this solve, the speed
 * (m/s) its point first closed on the car at along the row's plan normal (`CLOSE_FIRST`, the way the pair contact reads a closing: the
 * horizontal one), and the point in the world (`CRUSH_POINT`, x y z). `collectCrush` turns them into the hit each car's crush is armed with.
 */
export const NOTED = new Uint8Array(CONTACTS);
export const CLOSE_FIRST = new Float64Array(CONTACTS);
export const CRUSH_POINT = new Float64Array(CONTACTS * 3);
export const _crushPoint = new THREE.Vector3();
export const _crushNormal = new THREE.Vector3();
export const _crushBack = new THREE.Vector3();

/** A torn part or popped wheel of car `own` met car `top`'s top (`stepLoose`): what moved it is in the world, which a highlight clip with `own` must keep. */
export type TopMet = (own: number, top: number) => void;
const NO_MET: TopMet = () => {};
const NO_CARS: readonly DeformableCar[] = [];

/**
 * The body the rigid step moves, set by `bindBody`. Every body takes the same step (`moveBody`, `placeBody`, `readPoints`, `openRows`,
 * `solveRows`): `stepFree` adds a car's tyres, springs, belly and face budgets between them, `stepLoose` a part's sleep and its gating
 * of the point reads. `q`, `pos`, `v`, `w` are the body's own pose and its velocity and spin (unit mass), `centre` its centre of mass in
 * its own frame, `invI` its inverse inertia per unit mass about its own axes, `skip` its slot asked of the world, `owner` the slot of the car a part belongs to (a part leaves no car out of what it meets), `surf` the faces it
 * shares with other cars, `mass` its mass over theirs. `driven`, `parked`, `powered` are a car's drive state (its tyres' friction),
 * `nearing` that a point not yet in a surface reaches it within the slice at its closing speed, `met` what a part's point on a car's top reports,
 * `panel` that the part is a torn panel (`stepLoose` with its mass), not a popped wheel, `cars` the world's cars a part's points may meet the flank of.
 */
export const body = {
  q: new THREE.Quaternion(),
  pos: new THREE.Vector3(),
  v: new THREE.Vector3(),
  w: new THREE.Vector3(),
  centre: PLATFORM.centre,
  invI: PLATFORM.invI,
  skip: -1,
  owner: -1,
  part: false,
  dt: 0,
  wreck: false,
  surf: LOCAL,
  mass: 0,
  driven: false,
  parked: false,
  powered: false,
  nearing: false,
  met: NO_MET,
  panel: false,
  cars: NO_CARS,
};

/**
 * Points the rigid step at the body whose pose is `object`'s, with its velocity `v` and spin `w` (unit mass), its centre of mass `centre`
 * in its own frame and its inverse inertia `invI`, asked of the world as slot `skip`, for a slice of `dt` s. A `part` (a torn panel, a
 * popped wheel) meets a prism's side face through rows of its own, takes a car's top for the world (no face budget, no weight on that
 * car) and rubs at a locked tyre's μ times its face's grip, a torn panel (`panel`) at the body's `MU_BODY`; a car's tyres, belly and `sideContact` do all that.
 */
export function bindBody(object: THREE.Object3D, v: THREE.Vector3, w: THREE.Vector3, centre: THREE.Vector3, invI: THREE.Vector3, skip: number, part: boolean, dt: number, owner = skip): void {
  body.q = object.quaternion;
  body.pos = object.position;
  body.v = v;
  body.w = w;
  body.centre = centre;
  body.invI = invI;
  body.skip = skip;
  body.owner = owner;
  body.part = part;
  body.dt = dt;
  body.wreck = false;
  body.surf = LOCAL;
  body.mass = 0;
  body.driven = false;
  body.parked = false;
  body.powered = false;
  body.nearing = false;
  body.met = NO_MET;
  body.panel = false;
  body.cars = NO_CARS;
  // No car under it bears weight onto it (`takeBorne` sets these for a car).
  if (part) {
    _lv.set(0, 0, 0);
    _lw.set(0, 0, 0);
  }
}

/**
 * The body through the slice's start: its centre of mass moves by the slice's start velocity, and by half the change the solve makes
 * (the trapezoid rule, `SOLVE_MOVE_G`) after: a body moved before solving crept down a 10° wedge by g sin(a) dt² every slice, 14-39
 * mm/s with its tyres holding. Its velocity takes the slice's gravity, and it turns about its centre by its spin.
 */
export function moveBody(): void {
  const { q, pos, v, w, dt, centre } = body;
  _vMove.copy(v);
  v.y -= G * dt;
  centreOfMass.copy(_r.copy(centre).applyQuaternion(q)).add(pos).addScaledVector(_vMove, dt);
  ASKER[0] = body.part ? NaN : centreOfMass.x;
  ASKER[1] = centreOfMass.z;
  const spin = w.length();
  if (spin > 1e-9) q.premultiply(_dq.setFromAxisAngle(_axis.copy(w).divideScalar(spin), spin * dt));
}

/** The body's origin where its centre of mass is, for its orientation (after the solve: a car's `CarSurfaces.commit` reads its pose from before it). */
export function standAtCentre(): void {
  body.pos.copy(centreOfMass).sub(_r.copy(body.centre).applyQuaternion(body.q));
}

/** The moved body settled at its orientation: the inverse of it (`_qi`, read by the solve) and its origin at its centre of mass. */
export function placeBody(): void {
  _qi.copy(body.q).invert();
  standAtCentre();
}

/**
 * Contact `n` (its arm `R[n]` set) on car `own`'s top (-1: the world's ground): the car that takes its reaction (`HELD`), for a stepping car of `mass`.
 * A car whose masses run takes no reaction from the rigid step (the pair contact exchanges with it), but its top is no fixed face: the stepping car's closing is read on the top's own motion (`SURF_V`), the part of it moving away from the stepping car.
 */
export function carrier(surf: CarSurfaces, n: number, own: number, mass: number): void {
  const o = own >= 0 ? surf.cars[own]! : null;
  if (o === null) {
    HELD[n] = null;
    return;
  }
  ARM[n]!.copy(centreOfMass).add(R[n]!).sub(o.group.position).sub(centreInto(o, _r).applyQuaternion(o.group.quaternion));
  if (!o.rigid) {
    HELD[n] = null;
    if (!body.part) {
      SURF_V[n]!.crossVectors(o.angular, ARM[n]!).add(o.velocity);
      // Only the part moving away from the stepping car: it takes approach away and gives no speed (the car under takes no reaction, so a surface moving into it would fling it from nothing).
      const toward = SURF_V[n]!.dot(N[n]!);
      if (toward > 0) SURF_V[n]!.addScaledVector(N[n]!, -toward);
    }
    return;
  }
  HELD[n] = o;
  HELD_INV[n] = o.frame.invI;
  RATIO[n] = mass / o.deform.totalMass;
}

/** A tyre row's carrier: as `carrier`, and a wreck awake takes the tyre's reaction too, its weight and its push, as one body. */
export function tyreCarrier(surf: CarSurfaces, n: number, own: number, mass: number): void {
  carrier(surf, n, own, mass);
  const o = own >= 0 ? surf.cars[own]! : null;
  if (o === null || o.rigid || o.asleep) return;
  let k = 0;
  while (k < pressed.count && pressed.wrecks[k] !== o) k++;
  if (k === pressed.wrecks.length) return;
  if (k === pressed.count) {
    pressed.wrecks[k] = o;
    pressed.count++;
    store3d(PRESSED_FROM, k * 6, o.velocity);
    store3d(PRESSED_FROM, k * 6 + 3, o.angular);
  }
  HELD[n] = o;
  HELD_INV[n] = inverseInto(o, WRECK_INV[n]!);
  RATIO[n] = mass / o.deform.totalMass;
}

/** The masses of each wreck the tyres pressed ride the change its body took: left behind, they would read it as crush. */
export function carryPressedWrecks(): void {
  for (let k = 0; k < pressed.count; k++) {
    const o = pressed.wrecks[k]!;
    pressed.wrecks[k] = null;
    const at = k * 6;
    _ov.set(o.velocity.x - PRESSED_FROM[at]!, o.velocity.y - PRESSED_FROM[at + 1]!, o.velocity.z - PRESSED_FROM[at + 2]!);
    _rn.set(o.angular.x - PRESSED_FROM[at + 3]!, o.angular.y - PRESSED_FROM[at + 4]!, o.angular.z - PRESSED_FROM[at + 5]!);
    rideAsOneBody(o, _ov, _rn);
  }
  pressed.count = 0;
}

const _wreckAt = new THREE.Vector3();
/** Every moving mass of wreck `o` takes the change of its body's velocity `dv` and spin `dw`. */
export function rideAsOneBody(o: DeformableCar, dv: THREE.Vector3, dw: THREE.Vector3): void {
  _wreckAt.copy(centreInto(o, _r).applyQuaternion(o.group.quaternion)).add(o.group.position);
  const masses = o.deform.masses;
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i]!;
    if (m.dynamic) m.vel.add(dv).add(_k.crossVectors(dw, _r.copy(m.world).sub(_wreckAt)));
  }
}

/** World inverse inertia (body orientation `q`, its inverse `qi`; `inertia` its inverse inertia per unit mass about its own axes) applied to `x` in place. */
export function invInertia(x: THREE.Vector3, q: THREE.Quaternion, qi: THREE.Quaternion, inertia: THREE.Vector3): THREE.Vector3 {
  return x.applyQuaternion(qi).multiply(inertia).applyQuaternion(q);
}

/** Impulse `_s[S_J]` along unit `dir` at `r` (from the centre of mass) on unit mass `v`, `w`. */
function push(v: THREE.Vector3, w: THREE.Vector3, q: THREE.Quaternion, r: THREE.Vector3, dir: THREE.Vector3): void {
  const j = _s[S_J]!;
  v.addScaledVector(dir, j);
  w.addScaledVector(invInertia(_rn.crossVectors(r, dir), q, _qi, body.invI), j);
}

const _ov = new THREE.Vector3();
const _qo = new THREE.Quaternion();
/** Contact `c`'s point velocity on the stepping body (`v`, `w`) against its surface, into `out`: the top of a car in the rigid step moves with that car. */
export function pointVel(c: number, v: THREE.Vector3, w: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.crossVectors(w, R[c]!).add(v);
  const o = HELD[c];
  if (o !== null) out.sub(_ov.crossVectors(o.angular, ARM[c]!).add(o.velocity));
  else if (body.part || OWN[c]! >= 0) out.sub(SURF_V[c]!);
  return out;
}

/** Numbers `GIVEN` keeps per contact: what its impulses changed this solve, each a velocity then a spin (3 + 3): the stepping body, the car under it at once, that car's borne weight. */
export const GIVEN_STRIDE = 18;
/** Per contact with a car under it: the change its impulses made this solve (`snapshotRows` clears it), which `rewindRows` takes back. */
export const GIVEN = new Float64Array(CONTACTS * GIVEN_STRIDE);

/** `GIVEN[at..at + 2]` plus `k` of `x`. */
function accumulate(at: number, x: THREE.Vector3, k: number): void {
  GIVEN[at] = GIVEN[at]! + x.x * k;
  GIVEN[at + 1] = GIVEN[at + 1]! + x.y * k;
  GIVEN[at + 2] = GIVEN[at + 2]! + x.z * k;
}

/**
 * Impulse `j` along unit `dir` at contact `c` on the stepping body (unit mass `v`, `w`, orientation `q`; at arm `r`, the contact's own unless given), and its reaction at the
 * point on the car under it (`HELD`), centre and spin both: the part `jd` that stops closing beyond this slice's weight at once, the
 * weight's part (`j - jd`) borne on it for its next step (`CarSurfaces.bear`), which its own contacts then hold and bear on. Taken at
 * that car's centre alone, a load off the middle of its roof never turned it, and a car turning back under a still rider lifted it
 * 48 mm in 0.1 s (329 J) on 54 J of its own spin. The weight is borne over this slice, and the car under takes it at that rate over its
 * own slices (`CarSurfaces.takeBorne`): a weight is a force, and an impulse taken whole into a shorter slice reads as more than the car
 * above weighs. What a contact with a car under it changes is kept in `GIVEN`.
 */
export function give(c: number, v: THREE.Vector3, w: THREE.Vector3, q: THREE.Quaternion, dir: THREE.Vector3, surf: CarSurfaces, r: THREE.Vector3 = R[c]!): void {
  const j = _s[S_J]!;
  const jd = _s[S_JD]!;
  const o = HELD[c];
  if (o === null) {
    push(v, w, q, r, dir);
    return;
  }
  const g = c * GIVEN_STRIDE;
  accumulate(g, v, -1);
  accumulate(g + 3, w, -1);
  push(v, w, q, r, dir);
  accumulate(g, v, 1);
  accumulate(g + 3, w, 1);
  const oq = o.group.quaternion;
  invInertia(_rn.crossVectors(ARM[c]!, dir), oq, _qo.copy(oq).invert(), HELD_INV[c]!);
  const now = -jd * RATIO[c]!;
  const borne = (jd - j) * RATIO[c]!;
  o.velocity.addScaledVector(dir, now);
  o.angular.addScaledVector(_rn, now);
  accumulate(g + 6, dir, now);
  accumulate(g + 9, _rn, now);
  accumulate(g + 12, dir, borne);
  accumulate(g + 15, _rn, borne);
  if (j !== jd) surf.bear(OWN[c]!, dir, _rn, borne, body.dt);
}

/**
 * Unit-mass impulse per m/s of contact `c`'s closing speed along unit `dir`: 1 / (1 + dir · (I⁻¹(r × dir) × r)) for the stepping body,
 * with `both` the car under it (`HELD`) taking its share. Stopping the rider alone against a car of its own weight handed that car the
 * whole closing speed: an elastic pair, and a stack whose cars never came to rest.
 */
export function reach(c: number, dir: THREE.Vector3, along: THREE.Vector3, q: THREE.Quaternion, both: boolean): void {
  const own = along.dot(dir) + _k.crossVectors(invInertia(_rn.crossVectors(R[c]!, dir), q, _qi, body.invI), R[c]!).dot(along);
  let other = 0;
  const o = HELD[c];
  if (both && o !== null) {
    const oq = o.group.quaternion;
    other = RATIO[c]! * (along.dot(dir) + _k.crossVectors(invInertia(_rn.crossVectors(ARM[c]!, dir), oq, _qo.copy(oq).invert(), HELD_INV[c]!), ARM[c]!).dot(along));
  }
  _s[S_REACH] = 1 / (own + other);
}

/** The speed (m/s) contact `c` closes at over a slice `dt` from its body's gravity and the weight borne on it (`takeBorne`): what it carries at rest. */
export function weightClosing(c: number): void {
  _s[S_WEIGHT] = Math.max(0, -_vp.crossVectors(_lw, R[c]!).add(_lv).addScaledVector(UP, -G * body.dt).dot(N[c]!));
}

export const WHEELS = PLATFORM.wheels.length;
const AUGMENTED_STRIDE = WHEELS + 1;
/** The tyre springs' system for the slice: matrix, right side, the tyres still pushing, their rows, the augmented rows and the solution. */
const SPRING_LHS = new Float64Array(WHEELS * WHEELS);
const SPRING_RHS = new Float64Array(WHEELS);
const SPRING_PUSHING = Array.from({ length: WHEELS }, () => false);
const SPRING_ROW = new Int32Array(WHEELS);
const SPRING_AUGMENTED = new Float64Array(WHEELS * AUGMENTED_STRIDE);
const SPRING_SOLUTION = new Float64Array(WHEELS);
/** Per tyre: the rate (m/s) its surface presses up at, at the slice's start (the damper's input). */
const SPRING_RATE = new Float64Array(WHEELS);
/** Per tyre: the spin one unit of impulse straight up at it gives the body (the body's inverse inertia on its arm × up). */
const SPIN_PER_PUSH = Array.from({ length: WHEELS }, () => new THREE.Vector3());

/** `SPRING_LHS` x = `SPRING_RHS` over the tyres still pushing, into `ASK` (Gaussian elimination: the matrix is the identity plus a positive-definite response). */
function solveSpringSystem(tyres: number): void {
  let rows = 0;
  for (let c = 0; c < tyres; c++) if (SPRING_PUSHING[c]) SPRING_ROW[rows++] = c;
  for (let a = 0; a < rows; a++) {
    for (let b = 0; b < rows; b++) SPRING_AUGMENTED[a * AUGMENTED_STRIDE + b] = SPRING_LHS[SPRING_ROW[a]! * WHEELS + SPRING_ROW[b]!]!;
    SPRING_AUGMENTED[a * AUGMENTED_STRIDE + rows] = SPRING_RHS[SPRING_ROW[a]!]!;
  }
  for (let pivot = 0; pivot < rows; pivot++) {
    const diagonal = SPRING_AUGMENTED[pivot * AUGMENTED_STRIDE + pivot]!;
    for (let r = pivot + 1; r < rows; r++) {
      const factor = SPRING_AUGMENTED[r * AUGMENTED_STRIDE + pivot]! / diagonal;
      for (let col = pivot; col <= rows; col++) SPRING_AUGMENTED[r * AUGMENTED_STRIDE + col] = SPRING_AUGMENTED[r * AUGMENTED_STRIDE + col]! - factor * SPRING_AUGMENTED[pivot * AUGMENTED_STRIDE + col]!;
    }
  }
  for (let a = rows - 1; a >= 0; a--) {
    let rest = SPRING_AUGMENTED[a * AUGMENTED_STRIDE + rows]!;
    for (let b = a + 1; b < rows; b++) rest -= SPRING_AUGMENTED[a * AUGMENTED_STRIDE + b]! * SPRING_SOLUTION[b]!;
    SPRING_SOLUTION[a] = rest / SPRING_AUGMENTED[a * AUGMENTED_STRIDE + a]!;
  }
  for (let a = 0; a < rows; a++) ASK[SPRING_ROW[a]!] = SPRING_SOLUTION[a]!;
}

/** How far (m) a tyre flattens under its car's weight on it: a centimetre under a quarter of a car. */
export const TYRE_SAG = 0.01;
/** The damping ratio of that flattening: left at the suspension's own damper, the stiff tread rang for seconds. */
const TYRE_DAMP_RATIO = 0.5;
/** The fastest (m/s) the tread's own oscillation moves on the ground: its ring speed at twice its static flattening (a 2 g load), 2 sqrt(G TYRE_SAG). The cap's damper follows a ground tyre's press or release rate no faster: past it is a landing or a bounce, which the springs carry. A tyre on another car's top keeps its whole rate: the stack's roofs settle on it. */
const TREAD_RING_SPEED = 2 * Math.sqrt(G * TYRE_SAG);

/**
 * The tyres in their springs push together, `ASK[c]` each (impulse per unit mass): `dt (G share + stiff x + damp u)` with u the press rate
 * of the slice's start and x the press at the end of it, after every tyre's push, moved by half the rate's change (the trapezoid rule
 * of the slice's move). One linear system over the four tyres, so no tyre's push depends on the order they are listed in, and a stiff
 * spring cannot swing the body from one side to the other every slice (the push of the slice's start state did: the roll mode of a
 * 24 Hz spring at 120 Hz, a limit cycle of 0.09°). A tyre the system would pull is left out and the rest solved again. No tyre pushes
 * harder than its own flattening since its contact began (`TYRE_SAG`): the droop plane `travel` below the rest ride, or the rest ride on a car's top.
 */
export function springPushes(frame: CarFrame, tyres: number, stiff: number, damp: number, travel: number, dt: number, q: THREE.Quaternion, v: THREE.Vector3, w: THREE.Vector3): void {
  const endForce = 0.5 * dt * stiff;
  for (let d = 0; d < tyres; d++) {
    SPRING_PUSHING[d] = SOFT[d]!;
    if (SOFT[d]) invInertia(SPIN_PER_PUSH[d]!.crossVectors(R[d]!, UP), q, _qi, frame.invI);
  }
  for (let c = 0; c < tyres; c++) {
    if (!SOFT[c]) continue;
    const rising = N[c]!.y > 0;
    const gravityRate = rising ? G * dt : 0;
    const startRate = rising ? -pointVel(c, v, w, _vp).dot(N[c]!) / N[c]!.y - G * dt : 0;
    SPRING_RATE[c] = startRate;
    SPRING_RHS[c] = dt * (SHARE[c]! * G + stiff * (PRESS[c]! + 0.5 * dt * gravityRate) + damp * startRate);
    for (let d = 0; d < tyres; d++) {
      const response = rising && SOFT[d] ? (N[c]!.y + _k.crossVectors(SPIN_PER_PUSH[d]!, R[c]!).dot(N[c]!)) / N[c]!.y : 0;
      SPRING_LHS[c * WHEELS + d] = (c === d ? 1 : 0) + dt * endForce * response;
    }
  }
  for (let round = 0; round < tyres; round++) {
    solveSpringSystem(tyres);
    let pulled = false;
    for (let c = 0; c < tyres; c++) {
      if (!SPRING_PUSHING[c] || ASK[c]! >= 0) continue;
      SPRING_PUSHING[c] = false;
      ASK[c] = 0;
      pulled = true;
    }
    if (!pulled) break;
  }
  for (let c = 0; c < tyres; c++) {
    if (!SPRING_PUSHING[c]) continue;
    const flat = PRESS[c]! + (OWN[c]! >= 0 ? 0 : travel);
    const k = (SHARE[c]! * G) / TYRE_SAG;
    const rate = OWN[c]! >= 0 ? SPRING_RATE[c]! : Math.max(-TREAD_RING_SPEED, Math.min(SPRING_RATE[c]!, TREAD_RING_SPEED));
    ASK[c] = Math.max(0, Math.min(ASK[c]!, dt * (k * flat + 2 * TYRE_DAMP_RATIO * Math.sqrt(Math.max(0, k)) * Math.min(1, flat / TYRE_SAG) * rate)));
  }
}
