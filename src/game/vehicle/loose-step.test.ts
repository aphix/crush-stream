import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CRASH } from "../deform/physics-util.ts";
import { GRAVITY, FINE_HZ, FRAME_HZ, QUIET_HZ } from "../kernel/constants.ts";
import { newWorld, stepWorld, type World } from "../engine/world-step.ts";
import { Ground, setGround } from "../world/ground.ts";
import { armSolids, Surface } from "../world/surfaces.ts";
import { BUMPER_F, BUMPER_R } from "./constants.ts";
import { DeformableCar } from "./car.ts";
import type { DetachPart, LooseBody } from "./car-core.ts";
import { carFrame } from "./car-rig.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";
import { crownY } from "./car-cage-rig.ts";
import { SKIN } from "./car-surfaces.ts";
import { MU_BODY, RESTITUTION, invInertia } from "./car-air-body.ts";
import { AIR_DENSITY, boxShape, newLooseShape, partMass, PLATE_CN_BROADSIDE, PLATE_CN_SLOPE, SHEET_LIFTOFF_CF, stepLoose } from "./loose-step.ts";
import { corner, highest, LIES_FLAT, lowest, plateUp, RESTS } from "./loose-step.test-util.ts";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { assertSameDigest, paint } from "./test-support.ts";
import { HULL_TOL, insideHull } from "./loose-hull.test-util.ts";

const H = 1 / QUIET_HZ;
const UP = new THREE.Vector3(0, 1, 0);

/** A flat road at height `raise`, under everything. */
class RaisedRoad extends Ground {
  constructor(raise: number) {
    super();
    this.addPlane(raise, -1e7, 1e7, -1e7, 1e7, Infinity);
  }
}

/** The farthest the box reaches along the unit direction `dir` from the origin (m). */
function farthest(part: LooseBody, dir: THREE.Vector3): number {
  let far = -Infinity;
  for (let k = 0; k < part.shape.count; k++) far = Math.max(far, corner(part, k).dot(dir));
  return far;
}

/** A loose slab (a bumper's size: 1.7 across, 0.3 high, 0.5 deep) with its middle at (0, `y`, 0) and velocity `v`. */
function slab(y: number, v: THREE.Vector3): LooseBody {
  const object = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 0.5));
  object.position.set(0, y, 0);
  return { object, velocity: v.clone(), angular: new THREE.Vector3(), radius: 0.4, shape: newLooseShape() };
}

/** A torn part thrown along the road at the speed a racer drops it, stepped for `seconds` on ground raised by `raise` m. */
function slideRaised(raise: number, seconds: number): THREE.Vector3 {
  setGround(new RaisedRoad(raise));
  try {
    const p = slab(raise + 0.15, new THREE.Vector3(30, 0, 0));
    for (let t = 0; t < seconds; t += H) stepLoose(p, H, -1);
    return p.object.position.clone().sub(new THREE.Vector3(0, raise, 0));
  } finally {
    setGround(null);
  }
}

describe("given a torn part sliding along a road", () => {
  it("when the road is raised (a dam, a bridge, a crest), then the part slides, slows and stops exactly as it does on a road at ground level", () => {
    const low = slideRaised(0, 6);
    const high = slideRaised(18, 6);
    expect(Math.abs(high.x - low.x) < 1e-6 && Math.abs(high.y - low.y) < 1e-6, `raised road: ${high.x.toFixed(2)} m along, level road: ${low.x.toFixed(2)} m`).toBeTruthy();
  });
});

/** Car B's plan x: parked beside car A (at the origin), a body width and a metre between their flanks (both sedans). */
const B_X = 2 * carFrame(CAR_STYLES.sedan).half.x + 1;

type Lot = { w: World; cars: DeformableCar[]; part: DetachPart };

/** Car A, the one the bumper is torn from, parked this far (m) down the road from where the bumper flies: it meets every car's flank, its own's too, so a bumper let fly over A's own plan would meet A. */
const A_Z = -30;

/** Car A parked at (0, `A_Z`) and, with `withB`, car B parked at `B_X` beside the bumper's lane, both facing +z; A's front bumper torn off (at rest). */
function lot(withB: boolean, dentKph = 0): Lot {
  const scene = new THREE.Scene();
  const a = new DeformableCar(paint(), scene);
  a.spawnFacing(0, A_Z, 0, 0);
  if (dentKph > 0) {
    runWall(dentKph, 1, "front", { car: a });
    a.velocity.set(0, 0, 0);
    a.angular.set(0, 0, 0);
    a.group.position.set(0, a.group.position.y, A_Z);
  }
  const cars = [a];
  if (withB) {
    const b = new DeformableCar(paint(), scene);
    b.spawnFacing(B_X, 0, 0, 0);
    cars.push(b);
  }
  const w = newWorld(cars);
  // The slices a step takes with two cars in reach, on open road too: the stop's last slice (v0 h / 2 moved, v0² / 2a owed) differs with the slice, so only one cut compares the two lots.
  w.plan = 2;
  const part = a["parts"].find((p) => p.name === "bumperF")!;
  a["detachPart"](part, 0, new THREE.Vector3());
  part.angular.set(0, 0, 0);
  return { w, cars, part };
}

/** The world run `seconds` through the engine's step (`stepWorld`), `beforeStep` heard before each. */
function run(l: Lot, seconds: number, beforeStep?: () => void): void {
  for (let t = 0; t < seconds; t += H) {
    beforeStep?.();
    stepWorld(l.w, H);
  }
}

/** The part with its object at (x, y, z), its axes the world's, moving at `vel`, then the world run `seconds` through the engine's step (`stepWorld`: the cars move its loose parts). */
function throwPart(l: Lot, x: number, y: number, z: number, vel: THREE.Vector3, seconds: number, yaw = 0): void {
  l.part.object.position.set(x, y, z);
  l.part.object.quaternion.setFromAxisAngle(UP, yaw);
  l.part.angular.set(0, 0, 0);
  l.part.velocity.copy(vel);
  run(l, seconds);
}

/** Its plan speed (m/s). */
const planSpeed = (p: DetachPart): number => Math.hypot(p.velocity.x, p.velocity.z);

/** A part sliding at this speed (m/s) along the road. */
const SLIDE_V = 8;

/** A torn sedan bumper's half width (m): its middle stands this far in from each end. */
const BUMPER_HALF_X = 0.77;

/** Where the bumper slides: its nearer end a hand's width (0.3 m) off B's flank, the bumper not over B's body, along +z from z = 0. */
const SLIDE_X = B_X - carFrame(CAR_STYLES.sedan).half.x - 0.3 - BUMPER_HALF_X;

/** How far (m) a part sliding straight may drift sideways: a millimetre. */
const STRAIGHT = 1e-3;

/** Where the bumper lies while the parked cars settle on their springs: out of B's reach, which wakes a sleeper and settles it through the speculative gap it slept in. */
const SETTLE_X = -20;

/** The wind's k (1/m) on `part` as it lies, sliding along +z: v' = -(μ g + k v²). Its force stands along the plate's normal (`blow`): its share along the slide drags, its share upward takes weight off the friction, so a face that leans back slides further than a square one. */
function windOn(part: DetachPart): number {
  // The plate the part flies as: its box's two extents across its facing, which a deep bumper cover's are not its two longest.
  const [a, b] = part.shape.half.toArray().filter((_, axis) => axis !== part.shape.plate);
  const n = new THREE.Vector3().setComponent(part.shape.plate, 1).applyQuaternion(part.object.quaternion);
  const cn = -Math.sign(n.z) * Math.min(PLATE_CN_SLOPE * Math.abs(n.z), PLATE_CN_BROADSIDE) + SHEET_LIFTOFF_CF * n.y;
  return ((0.5 * AIR_DENSITY * 4 * a! * b!) / partMass(part, "sedan")) * (-cn * n.z - MU_BODY * cn * n.y);
}

/** A slide: the part after it, and the distance (m) its friction and the wind give it, stepped from `SLIDE_V` with the part lying at each step as it was seen to lie. `from`: the x it was let go at. */
interface Slide {
  part: DetachPart;
  from: number;
  stop: number;
  winds: number[];
}

/** The parked cars settled, then the bumper let down on the road at `SLIDE_X` and left to come to rest, then sliding at `SLIDE_V` as it rests (upright, a rounded cover topples and tumbles on instead), run twice its stopping time. */
function slide(withB: boolean, dentKph = 0): Slide {
  const l = lot(withB, dentKph);
  throwPart(l, SETTLE_X, 0.3, 0, new THREE.Vector3(), 1);
  throwPart(l, SLIDE_X, 0.3, 0, new THREE.Vector3(), 1);
  const { object, velocity, angular } = l.part;
  // Toppling left it turned a hair off its line: laid square across it as it rests, only its pitch kept, and left to settle there.
  object.quaternion.set(object.quaternion.x, 0, 0, object.quaternion.w).normalize();
  object.position.set(SLIDE_X, object.position.y, 0);
  l.part.shape.asleep = false;
  run(l, 1);
  expect(velocity.length() + angular.length(), "the control: the bumper is at rest before it slides").toBe(0);
  const from = object.position.x;
  object.position.z = 0;
  velocity.set(0, 0, SLIDE_V);
  const winds: number[] = [];
  let [v, stop] = [SLIDE_V, 0];
  run(l, (2 * SLIDE_V) / (MU_BODY * GRAVITY), () => {
    if (v === 0) return;
    const k = windOn(l.part);
    winds.push(k);
    v = Math.max(0, v - H * (MU_BODY * GRAVITY + k * v * v));
    stop += v * H;
  });
  return { part: l.part, from, stop, winds };
}

/** That it stopped, straight along its line, in the distance its slide friction and the wind give (`Slide.stop`; g: the sim's own gravity, the weight its friction presses with) to within one step's travel. */
function assertSlideStop({ part, from, stop, winds }: Slide): void {
  const travelled = part.object.position.z;
  expect(planSpeed(part), "plan speed after twice its stopping time").toBe(0);
  expect(Math.abs(travelled - stop), `slid ${travelled.toFixed(3)} m; at μ ${MU_BODY} and the wind's k from ${winds[0]!.toFixed(4)} to ${winds[winds.length - 1]!.toFixed(4)}/m (${Math.min(...winds).toFixed(4)} to ${Math.max(...winds).toFixed(4)}): ${stop.toFixed(3)} m ± one step's ${(SLIDE_V * H).toFixed(3)} m`).toBeLessThanOrEqual(SLIDE_V * H);
  expect(Math.abs(part.object.position.x - from), `it slides straight along its line (${part.object.position.x - from} m off)`).toBeLessThan(STRAIGHT);
}

describe("given a front bumper torn off a parked car, sliding along the road at 8 m/s", () => {
  it("when it slides on open road, then it stops in the distance its slide friction gives at its speed", () => {
    assertSlideStop(slide(false));
  });

  it("when it slides past the flank of a second car parked beside it, then it stops in the distance its slide friction gives at its speed, the same as on open road", () => {
    const beside = slide(true);
    assertSlideStop(beside);
    expect(beside.part.object.position.z, "distance beside the parked car vs on open road").toBe(slide(false).part.object.position.z);
  });
});

/** A square wall hit (km/h) that dents the front bumper and leaves it on: the slide after it drifts 0.05 mm, under the undented one's bound. */
const DENT_KPH = 20;

describe("given a front bumper dented by a wall, then torn off, sliding along the road at 8 m/s", () => {
  it("when it slides on open road, then it stops in the distance its slide friction gives at its speed, flying as its drawn shell", () => {
    const dented = slide(false, DENT_KPH);
    expect(dented.part.shape.box, "it flies as its box").toBe(false);
    assertSlideStop(dented);
  });
});

/** How near (m) each contact point's exact mirror image must stand to another's place: a tenth of a millimetre. */
const TWIN_M = 1e-4;

describe("given every style's bumpers torn off", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the contact points of the ${id}'s two bumpers are chosen, then each has its exact mirror image among them, so the bumper rests level and slides straight`, () => {
      for (const name of [BUMPER_F, BUMPER_R]) {
        const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
        const part = car["parts"].find((p) => p.name === name)!;
        car["detachPart"](part, 0, new THREE.Vector3());
        boxShape(part.shape, part.object);
        const { points, centre, count, box } = part.shape;
        expect(!box && Math.abs(centre.x) <= TWIN_M, `the control: the ${name} flies as its shell, about the car's middle plane`).toBe(true);
        let worst = 0;
        let at = "";
        for (let k = 0; k < count; k++) {
          const [x, y, z] = [-points[k * 3]! - 2 * centre.x, points[k * 3 + 1]!, points[k * 3 + 2]!];
          let near = Infinity;
          for (let j = 0; j < count; j++) near = Math.min(near, Math.hypot(points[j * 3]! - x, points[j * 3 + 1]! - y, points[j * 3 + 2]! - z));
          if (near > worst) [worst, at] = [near, `${(-x).toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}`];
        }
        expect(worst, `${id} ${name}: the point at ${at} (from its middle) has its nearest twin ${(worst * 1000).toFixed(1)} mm off`).toBeLessThan(TWIN_M);
      }
    });
  }
});

/** A mirror image is among the support points if one stands this near (m): two centimetres, as far as a drawn corner may be from the shell's own points. */
const SAME_PLACE = 0.02;

describe("given a front bumper torn off a parked car, flying as its drawn shell", () => {
  it("when its support points are chosen, then every one has its mirror image about the car's middle plane among them: it rests on both lower front ends, not on one that tips it forward", () => {
    const { part } = lot(false);
    boxShape(part.shape, part.object);
    const s = part.shape;
    expect(!s.box, "the control: it flies as its shell's own points").toBe(true);
    const unpaired: number[] = [];
    for (let k = 0; k < s.count; k++) {
      const mirrored = (j: number): boolean =>
        Math.hypot(s.points[j * 3]! + s.points[k * 3]! + 2 * s.centre.x, s.points[j * 3 + 1]! - s.points[k * 3 + 1]!, s.points[j * 3 + 2]! - s.points[k * 3 + 2]!) < SAME_PLACE;
      if (!Array.from({ length: s.count }, (_, j) => j).some(mirrored)) unpaired.push(k);
    }
    expect(unpaired, `points with no mirror image among the ${s.count}: ${unpaired.join(",")}`).toHaveLength(0);
  });
});

/**
 * A torn bumper's shape: a broad face across x (1.5 wide, 0.38 high, facing z) with its two wrapped ends running 0.39 back, so its box is as
 * deep as it is tall (half 0.75, 0.19, 0.195) and its shortest half extent is y, not the face's normal z.
 */
function wrappedFace(): THREE.Group {
  const part = new THREE.Group();
  part.add(new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.38)));
  for (const x of [-0.75, 0.75]) part.add(new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.38).rotateY(Math.PI / 2).translate(x, 0, -0.195)));
  return part;
}

describe("given a torn part whose box is as deep as it is tall because its ends wrap back", () => {
  it("when it flies as its drawn shell, then its wind plate faces its broad face's normal (z), not its shortest box axis (y)", () => {
    const shape = newLooseShape(true);
    boxShape(shape, wrappedFace());
    expect(shape.half.y, `the control: its shortest half extent is y (${shape.half.y.toFixed(3)} < ${shape.half.z.toFixed(3)})`).toBeLessThan(shape.half.z);
    expect(shape.plate, "its plate normal").toBe(2);
  });

  it("when it flies as its box (a mirror's pod, the light bar), then its plate faces the box's shortest axis", () => {
    const shape = newLooseShape(false);
    boxShape(shape, wrappedFace());
    expect(shape.plate, "its plate normal").toBe(1);
  });
});

/** The part dropped this high (m) over car B's roof crown. */
const DROP = 0.5;
/** Pushed across the roof at this speed (m/s): its slide friction stops it after v²/(2 μ g) ≈ 2.2 m, past the roof's edge. */
const PUSH_V = 5;
/**
 * How long (s) the pushed bumper is run: it drops 1.3 m off the roof's edge, lands on an end of its U and rolls over its shell onto its back
 * (at 2 rad/s, 1.5-2.1 s), at rest on the road 2.2 s after the push; as one box it was at rest within 2 s.
 */
const OFF_ROOF_S = 3;

/**
 * The bumper dropped onto parked car B's roof, left `rest` s, then pushed off it sideways for `slide` s: how it rests on the roof (`onRoof`: its
 * middle stands over B's roof, its plan within B's half width, and its top, the face it lies on, no lower than the crown less a top's skin)
 * and its lowest point at the end. A torn bumper is a U in plan (its swept ends and seam cover): lying face down across the roof its ends hang
 * down the roof's sides (0.54 m on the sedan), so neither its lowest point nor its box's middle (1.036 m up under a 1.332 m crown, flying as
 * its shell: ticket B) says whether the roof holds it; its top does.
 */
function roofDrop(l: Lot, at: number, rest: number, slide: number, yaw = 0): { onRoof: boolean; middle: THREE.Vector3; top: number; restSpeed: number; end: THREE.Vector3; endLow: number; endTop: number; endInside: number; roofY: number } {
  const b = l.cars[1]!;
  const roofY = b.group.position.y + crownY(b);
  // By its middle: its origin is its seat on its car, 10 cm behind that.
  throwPart(l, at - l.part.shape.centre.clone().applyAxisAngle(UP, yaw).x, roofY + DROP, b.group.position.z, new THREE.Vector3(), rest, yaw);
  const middle = l.part.shape.centre.clone().applyQuaternion(l.part.object.quaternion).add(l.part.object.position);
  const top = highest(l.part);
  const onRoof = Math.abs(middle.x - b.group.position.x) < b.frame.half.x && top >= roofY - SKIN;
  const restSpeed = l.part.velocity.length();
  l.part.shape.asleep = false;
  l.part.velocity.set(PUSH_V, 0, 0);
  for (let t = 0; t < slide; t += H) stepWorld(l.w, H);
  return { onRoof, middle, top, restSpeed, end: l.part.object.position.clone(), endLow: lowest(l.part), endTop: highest(l.part), endInside: insideHull(b, l.part), roofY };
}

/** The bumper's yaw (rad) as it is dropped: its length along B's, so no end hangs down a side of the roof the push takes it across (draped across, its U's ends catch the far flank). */
const ALONG_ROOF = Math.PI / 2;

/** How long (s) the dropped bumper is left on the roof before it is read as resting there: a bumper whose seams stop short of the arches still rocks 0.26 m/s at 1 s and is asleep by 1.25 s. */
const ROOF_SETTLE_S = 2;

describe("given a front bumper torn off a parked car and dropped 0.5 m onto the roof of a second car parked beside it, its length along the car's", () => {
  it("when it lands, then it rests on the roof; when pushed across it at 5 m/s, then it leaves the roof and comes to rest on the road, not inside the car", () => {
    const l = lot(true);
    const { onRoof, middle, top, restSpeed, endTop, endInside, endLow, roofY } = roofDrop(l, B_X, ROOF_SETTLE_S, OFF_ROOF_S, ALONG_ROOF);
    expect(onRoof, `its middle at x ${(middle.x - B_X).toFixed(3)} m off B's, its top ${top.toFixed(3)} m up, roof crown ${roofY.toFixed(3)} m (a point ${SKIN} m under a top stands on it)`).toBeTruthy();
    expect(restSpeed, `its speed resting on the roof: ${restSpeed.toFixed(4)} m/s, at most the jitter a step's gravity gives (${(2 * GRAVITY * H).toFixed(4)} m/s)`).toBeLessThanOrEqual(2 * GRAVITY * H);
    expect(endTop, `it ended with its top ${endTop.toFixed(3)} m up, the roof's crown ${roofY.toFixed(3)} m`).toBeLessThan(roofY - SKIN);
    expect(endInside, `it ended ${endInside.toFixed(3)} m inside B`).toBeLessThanOrEqual(HULL_TOL);
    expect(endLow >= -RESTS && endLow <= RESTS, `ended with its lowest point ${endLow.toFixed(3)} m over the road`).toBeTruthy();
    expect(planSpeed(l.part), "plan speed on the road").toBe(0);
  });
});

/** Car B pushed into the bumper lying beside it at this speed (m/s), toward A. */
const PUSH_INTO = 2;
/** Shoved by B at `PUSH_INTO` for a second, the bumper moves at least this far (m): B's flank carries it (0.53 m). */
const SHOVED = 0.3;

/** The parked cars settled with the bumper away (`SETTLE_X`), then the bumper woken, let down beside B's flank at `SLIDE_X` and left 2 s: it falls asleep within B's roof's reach. */
function besideB(): Lot {
  const l = lot(true);
  throwPart(l, SETTLE_X, 0.3, 0, new THREE.Vector3(), 1);
  l.part.shape.asleep = false;
  throwPart(l, SLIDE_X, 0.3, 0, new THREE.Vector3(), 2);
  return l;
}

/** Of `steps` world steps (`H`), how many had a slice step the bumper because something stirred it (`stirredBodies`). */
function stirredSteps(l: Lot, steps: number): number {
  const k = l.cars[0]!["parts"].indexOf(l.part);
  let n = 0;
  for (let s = 0; s < steps; s++) {
    stepWorld(l.w, H);
    if (l.cars[0]!.stirredBodies[k] !== 0) n++;
  }
  return n;
}

describe("given a front bumper torn off a parked car, asleep on the road a hand's width off the flank of a second car parked beside it (within its roof's reach)", () => {
  it("when the second car stays parked, then for 2 s no slice steps the bumper (a still roof is no stir) and its pose stays as it was", () => {
    const l = besideB();
    expect(l.part.shape.asleep, "it fell asleep beside B").toBeTruthy();
    const at = l.part.object.position.clone();
    const turn = l.part.object.quaternion.clone();
    const n = stirredSteps(l, 2 * QUIET_HZ);
    expect(n, `stirred in ${n} of ${2 * QUIET_HZ} steps`).toBe(0);
    expect(l.part.object.position.equals(at) && l.part.object.quaternion.equals(turn), `pose moved ${l.part.object.position.distanceTo(at)} m`).toBeTruthy();
  });

  it(`when the second car is pushed into it at ${PUSH_INTO} m/s, then the bumper wakes in the push's first step and is shoved at least ${SHOVED} m in a second`, () => {
    const l = besideB();
    const at = l.part.object.position.clone();
    l.cars[1]!.velocity.set(-PUSH_INTO, 0, 0);
    expect(stirredSteps(l, 1), "stirred in the push's first step").toBe(1);
    stirredSteps(l, QUIET_HZ - 1);
    const moved = l.part.object.position.distanceTo(at);
    expect(moved, `shoved ${moved.toFixed(3)} m`).toBeGreaterThanOrEqual(SHOVED);
  });
});

/** A bumper let fly at the far flank of car B (the side away from A) at this speed (m/s), level with B's front door (z) and starting this far (m) off it. */
const FLANK_V = 4;
const DOOR_Z = -0.8;
const FLANK_GAP = 0.5;
/** B's door face stands within this (m) of its body's widest: a bumper flying at it stops no deeper in. */
const DOOR_FACE_SLACK = 0.1;

describe("given a front bumper torn off a parked car, flying along the road at the front door of a second car parked beside it", () => {
  for (const wreck of [false, true]) {
    it(`when it meets the door of ${wreck ? "a wreck (its masses run)" : "a car that is whole"} at ${FLANK_V} m/s, then it stops at the door's face: its leading end is no more than ${DOOR_FACE_SLACK} m inside B's side (a point more than ${SKIN} m under a car's top is in its flank, not on its roof)`, () => {
      const l = besideB();
      const b = l.cars[1]!;
      b.deform.massActive = wreck;
      const side = B_X + b.frame.half.x;
      l.part.shape.asleep = false;
      throwPart(l, side + FLANK_GAP + l.part.shape.half.x, 0.3, DOOR_Z, new THREE.Vector3(-FLANK_V, 0, 0), 1.5);
      const lead = -farthest(l.part, new THREE.Vector3(-1, 0, 0));
      expect(side - lead, `its leading end reached x ${lead.toFixed(3)} m, ${(side - lead).toFixed(3)} m inside B's side at ${side.toFixed(3)} m`).toBeLessThanOrEqual(DOOR_FACE_SLACK);
    });
  }
});

/** A bumper let down this far (m) inside the door's face of a parked car. */
const SUNK = 0.2;
/** How long (s) the sunk bumper is run. */
const SUNK_S = 1;
/** The face pushes several points at once and the solve leaves them within 1 % of the bound's speed (9.99 to 10.08 m/s of 10), so the bumper's origin, read here, may run this much (m) further in a step: it reads 15 µm. */
const SOLVE_SLACK = 2e-5;
/** The car beside it driven away from its door at this speed (m/s): the flank closes on the sunk bumper at it. */
const DRIVE_AWAY = 8;

/**
 * The bumper let down `SUNK` inside the far flank of car B, B's velocity `drive` (x), run `SUNK_S`: how deep it is in B by B's own surfaces
 * (`insideHull`) at the start and deepest after it, the most (m) one step moved it in x, how far (m) it ended from where it was let down in x,
 * how high (m) it rose over where it was let down, and its fastest x velocity (m/s).
 */
function sunkBumper(drive: number): { start: number; deepest: number; widest: number; drift: number; rise: number; fastest: number } {
  const l = besideB();
  const b = l.cars[1]!;
  const side = B_X + b.frame.half.x;
  l.part.shape.asleep = false;
  l.part.object.position.set(side - SUNK + l.part.shape.half.x, 0.3, DOOR_Z);
  l.part.object.quaternion.identity();
  l.part.velocity.set(0, 0, 0);
  b.velocity.set(drive, 0, 0);
  const start = insideHull(b, l.part);
  const x0 = l.part.object.position.x;
  const y0 = l.part.object.position.y;
  let x = x0;
  let widest = 0;
  let deepest = 0;
  let rise = 0;
  let fastest = 0;
  for (let s = 0; s < SUNK_S * QUIET_HZ; s++) {
    stepWorld(l.w, H);
    widest = Math.max(widest, Math.abs(l.part.object.position.x - x));
    x = l.part.object.position.x;
    deepest = Math.max(deepest, insideHull(b, l.part));
    rise = Math.max(rise, l.part.object.position.y - y0);
    fastest = Math.max(fastest, l.part.velocity.x);
  }
  return { start, deepest, widest, drift: Math.abs(x - x0), rise, fastest };
}

describe("given a front bumper lying 0.2 m inside the front door's face of a second car parked beside it", () => {
  it(`when that car stays parked, then its side moves the bumper not at all: over ${SUNK_S} s it falls where it lies, never rising and never put out sideways`, () => {
    const { start, drift, rise } = sunkBumper(0);
    expect(start, `the control: it starts ${start.toFixed(3)} m inside B`).toBeGreaterThan(HULL_TOL);
    expect(drift <= STRAIGHT && rise <= STRAIGHT, `it ended ${drift.toFixed(4)} m off where it was let down in x, and rose ${rise.toFixed(4)} m`).toBeTruthy();
  });

  it(`when that car is driven away from it at ${DRIVE_AWAY} m/s, then the door's face carries the bumper along at the car's speed: no step moves it farther than that closing with its bounce, and it is never deeper in than one step of the face's travel past where it started`, () => {
    const { start, deepest, widest, fastest } = sunkBumper(DRIVE_AWAY);
    const most = DRIVE_AWAY * (1 + RESTITUTION) * H;
    expect(start, `the control: it starts ${start.toFixed(3)} m inside B`).toBeGreaterThan(HULL_TOL);
    expect(fastest, `its fastest along B's travel was ${fastest.toFixed(2)} m/s`).toBeGreaterThanOrEqual(DRIVE_AWAY);
    expect(widest, `one step moved it ${widest.toFixed(4)} m, more than the ${most.toFixed(4)} m the closing with its bounce carries`).toBeLessThanOrEqual(most + SOLVE_SLACK);
    expect(deepest, `it was ${deepest.toFixed(3)} m inside B at its deepest (it started ${start.toFixed(3)} m in)`).toBeLessThanOrEqual(start + DRIVE_AWAY * H);
  });
});

/** A hood (the torn panel's own box: wide, long and thin) let go this high (m) over the road, tumbling. */
const HOOD_DROP = 1;
/** Within this long (s) it has settled. */
const SETTLES_S = 3;

/** The hood of a parked car, torn off, let go `HOOD_DROP` m up with a spin, run `SETTLES_S` s at steps of `dt`. */
function dropHood(dt: number): DetachPart {
  const l = lot(false);
  const hood = l.cars[0]!["parts"].find((p) => p.name === "hood")!;
  l.cars[0]!["detachPart"](hood, 0, new THREE.Vector3());
  hood.object.position.set(SLIDE_X, HOOD_DROP, 0);
  hood.velocity.set(0, 0, 0);
  hood.angular.set(2.5, 1.1, 3.1);
  for (let t = 0; t < SETTLES_S; t += dt) stepLoose(hood, dt, -1);
  return hood;
}

describe("given a torn hood let go a metre over the road, spinning", () => {
  it("when three seconds have passed, then its lowest point rests on the road (within a centimetre) and its thin axis is up", () => {
    const hood = dropHood(H);
    const up = plateUp(hood);
    expect(up, `its plate normal is ${up.toFixed(3)} up`).toBeGreaterThan(LIES_FLAT);
    const low = lowest(hood);
    expect(low >= -1e-9 && low <= RESTS, `its lowest point is ${low.toFixed(4)} m over the road`).toBeTruthy();
  });

  it(`when a slab slides at 8 m/s along the road at steps of 1/${FRAME_HZ} s and of 1/${FINE_HZ} s, then the two slide as far as each other to within 5 %`, () => {
    const far = (dt: number): number => {
      const part = slab(0.15, new THREE.Vector3(0, 0, SLIDE_V));
      for (let t = 0; t < (2 * SLIDE_V) / (CRASH.muSlide * GRAVITY); t += dt) stepLoose(part, dt, -1);
      return part.object.position.z;
    };
    const coarse = far(1 / FRAME_HZ);
    const fine = far(1 / FINE_HZ);
    expect(Math.abs(coarse - fine), `${coarse.toFixed(3)} m at 1/${FRAME_HZ} s, ${fine.toFixed(3)} m at 1/${FINE_HZ} s`).toBeLessThanOrEqual(0.05 * fine);
  });
});

/** A wall (a thin box prism 0.3 m thick, 12 m wide, 2 m high) across the road with its near face at z = `WALL_Z`. */
const WALL_Z = 5;
const WALL_HALF_THICK = 0.15;
/** The slab starts at z 0 (its depth is 0.5 m) so it has to slide `WALL_GAP` m before its front meets the wall's face. */
const WALL_GAP = WALL_Z - 0.25;
/** The speed (m/s) it is meant to arrive with: the road's sliding friction takes `2 μ g gap` off the square of its launch speed. */
const ARRIVES_AT = 6;
const WALL_LAUNCH = Math.sqrt(ARRIVES_AT * ARRIVES_AT + 2 * CRASH.muSlide * GRAVITY * WALL_GAP);

/** A slab launched at the wall's face along the road, `wall` armed or not: how far its front reaches (m) in 4 s. */
function slideToWall(wall: boolean): number {
  const walls = new Surface();
  walls.addPrism({ x: 0, z: WALL_Z + WALL_HALF_THICK, yaw: 0, hx: 6, hz: WALL_HALF_THICK, base: 0, top: 2, id: 0 });
  armSolids(wall ? walls : null);
  try {
    const part = slab(0.15, new THREE.Vector3(0, 0, WALL_LAUNCH));
    for (let t = 0; t < 4; t += H) stepLoose(part, H, -1);
    return farthest(part, new THREE.Vector3(0, 0, 1));
  } finally {
    armSolids(null);
  }
}

describe("given a torn part sliding along the road into a wall", () => {
  it("when it meets the wall at 6 m/s (the same launch with no wall slides on past the wall's face), then it stops at the wall: its far end is no more than a centimetre inside the wall's face", () => {
    const free = slideToWall(false);
    expect(free, `with no wall the slab's front reaches z ${free.toFixed(3)} m, past the wall's back face at ${WALL_Z + 2 * WALL_HALF_THICK} m: the launch reaches the wall`).toBeGreaterThan(WALL_Z + WALL_HALF_THICK * 2);
    const reach = slideToWall(true);
    expect(reach, `its far end reached z ${reach.toFixed(3)} m, the wall's face is at ${WALL_Z} m`).toBeLessThanOrEqual(WALL_Z + RESTS);
    // It bounces off the face at `RESTITUTION` of its closing speed and slides back until the road's friction stops it (the road's grip, not 1, scales μ: twice the grip-1 distance is the bound).
    const rebound = (RESTITUTION * ARRIVES_AT) ** 2 / (2 * CRASH.muSlide * GRAVITY);
    expect(reach, `its far end stopped at z ${reach.toFixed(3)} m, further from the wall's face (${WALL_Z} m) than a rebound slides (${rebound.toFixed(3)} m)`).toBeGreaterThan(WALL_Z - 2 * rebound);
  });
});

/** Every car's whole sim state: pose, velocities, each mass, its faces' load crush, the drivetrain. */
function simState(cars: readonly DeformableCar[]): number[] {
  return cars.flatMap((c) => [
    ...c.group.position.toArray(),
    ...c.group.quaternion.toArray(),
    ...c.velocity.toArray(),
    ...c.angular.toArray(),
    ...c.deform.masses.flatMap((m) => [...m.world.toArray(), ...m.vel.toArray()]),
    ...c.deform.crush,
    c.deform.drivetrainAlive ? 1 : 0,
    c.deform.engineTravel,
  ]);
}

describe("given two cars parked side by side and a bumper torn off one (loose parts are cosmetic)", () => {
  it("when the bumper lands on the other car's roof and is pushed off it, then both cars' sim state is bit for bit what it is with the bumper lying on open road", () => {
    const onCar = lot(true);
    const away = lot(true);
    const { onRoof, top, roofY } = roofDrop(onCar, B_X, 1, 2);
    roofDrop(away, 40, 1, 2);
    expect(onRoof, `the bumper rested on the roof (its top ${top.toFixed(3)} m up, crown ${roofY.toFixed(3)} m)`).toBeTruthy();
    assertSameDigest(simState(onCar.cars), simState(away.cars), "every car's sim state with the bumper on the roof vs on open road");
  });
});

/** A slab (`slab`) let settle on the road: three seconds at `H`. */
function settled(): LooseBody {
  const part = slab(0.15, new THREE.Vector3(0, 0, 0));
  for (let t = 0; t < 3; t += H) stepLoose(part, H, -1);
  return part;
}

/** The moving solid's half side (m), its speed (m/s) driven onto the part, and how long (s) it is driven. */
const PLATE_HALF = 1;
const PLATE_V = 2;
const PLATE_S = 1;
/** The plate's near face starts this far (m) off the part's end. */
const PLATE_GAP = 0.3;

describe("given a torn part at rest on the road", () => {
  it("when nothing is near, then it sleeps and a step leaves its pose as it was", () => {
    const part = settled();
    expect(part.shape.asleep, "it fell asleep").toBeTruthy();
    const at = part.object.position.clone();
    const turn = part.object.quaternion.clone();
    // Asleep it is not asked what is under it: the road dropped 20 m away leaves it where it lay.
    setGround(new RaisedRoad(-20));
    try {
      for (let k = 0; k < 60; k++) stepLoose(part, H, -1);
    } finally {
      setGround(null);
    }
    expect(part.object.position.equals(at) && part.object.quaternion.equals(turn), "pose unchanged over a second").toBeTruthy();
    expect(part.shape.asleep, "still asleep").toBeTruthy();
  });

  it("when a hit gives it speed, then it wakes and leaves the road", () => {
    const part = settled();
    const y = part.object.position.y;
    part.velocity.set(0, 3, 0);
    stepLoose(part, H, -1);
    expect(!part.shape.asleep && part.object.position.y > y + 0.01, `woke and rose ${(part.object.position.y - y).toFixed(3)} m`).toBeTruthy();
  });

  it(`when a moving solid is far, then it sleeps on, and when the solid is driven onto it at ${PLATE_V} m/s, then it wakes and is shoved ahead of the solid's face, never inside it`, () => {
    const solids = new Surface();
    const plate = solids.addPrism({ x: 30, z: 30, yaw: 0, hx: PLATE_HALF, hz: PLATE_HALF, base: 0, top: 2, id: 0, moves: true });
    armSolids(solids);
    try {
      const part = settled();
      const at = part.object.position.clone();
      solids.movePrism(plate, 10, 10, 0, 0, 0);
      stepLoose(part, H, -1);
      expect(part.shape.asleep, "a solid 10 m away leaves it asleep").toBeTruthy();
      let px = farthest(part, new THREE.Vector3(1, 0, 0)) + PLATE_GAP + PLATE_HALF;
      let deepest = 0;
      for (let t = 0; t < PLATE_S; t += H) {
        px -= PLATE_V * H;
        solids.movePrism(plate, px, at.z, 0, -PLATE_V, 0);
        stepLoose(part, H, -1);
        for (let k = 0; k < part.shape.count; k++) {
          const p = corner(part, k);
          deepest = Math.max(deepest, Math.min(PLATE_HALF - Math.abs(p.x - px), PLATE_HALF - Math.abs(p.z - at.z)));
        }
      }
      const shoved = at.x - part.object.position.x;
      expect(shoved, `it was shoved ${shoved.toFixed(3)} m by a face that came ${(PLATE_V * PLATE_S - PLATE_GAP).toFixed(2)} m past where its end lay`).toBeGreaterThanOrEqual(PLATE_V * PLATE_S - PLATE_GAP - HULL_TOL);
      expect(deepest, `its deepest point was ${deepest.toFixed(3)} m inside the solid`).toBeLessThanOrEqual(HULL_TOL);
    } finally {
      armSolids(null);
    }
  });
});

/** The posts under a bumper-sized slab (`slab`): one under the middle of each end (x = ±0.85 m), so each meets one of its points. */
const POST_X = 0.85;
const POST_TOP = 0.5;
/** A post's half side (m): thin enough that no other point of the slab's ends stands over it. */
const POST_HALF = 0.03;
/** A roll (rad/s) about the line between the posts, under rest speed: from it the slab tips off them. */
const ROCK = 0.01;

/** The slab laid level across the posts, rolling at `rock` about the line between them, stepped `seconds`: when it first slept (s, -1: never) and its lowest point (m). */
function onPosts(rock: number, seconds: number): { sleptAt: number; low: number } {
  const solids = new Surface();
  for (const sx of [-1, 1]) solids.addPrism({ x: sx * POST_X, z: 0, yaw: 0, hx: POST_HALF, hz: POST_HALF, base: 0, top: POST_TOP, id: sx < 0 ? 0 : 1 });
  armSolids(solids);
  try {
    const part = slab(POST_TOP + 0.15, new THREE.Vector3());
    part.angular.set(rock, 0, 0);
    let sleptAt = -1;
    for (let t = 0; t < seconds; t += H) {
      stepLoose(part, H, -1);
      if (part.shape.asleep && sleptAt < 0) sleptAt = t + H;
    }
    return { sleptAt, low: lowest(part) };
  } finally {
    armSolids(null);
  }
}

describe("given a torn bumper laid level across two posts, one under the middle of each end (two points, its weight over the line between them)", () => {
  it("when it is left still, then it sleeps where it lies within two seconds", () => {
    const { sleptAt, low } = onPosts(0, 2);
    expect(sleptAt, "it fell asleep on the posts").toBeGreaterThan(0);
    expect(Math.abs(low - POST_TOP), `lowest point ${low.toFixed(3)} m, the posts' top ${POST_TOP} m`).toBeLessThan(RESTS);
  });

  it("when it rolls at 0.01 rad/s about the line between the posts, then it does not sleep on them: it tips off and comes to rest on the road", () => {
    const { sleptAt, low } = onPosts(ROCK, 3);
    expect(sleptAt, "it fell asleep").toBeGreaterThan(0);
    expect(Math.abs(low), `lowest point ${low.toFixed(3)} m over the road (the posts' top ${POST_TOP} m)`).toBeLessThan(RESTS);
  });
});

describe("given a body with unequal inertias turned to any orientation", () => {
  it("when it is turned to 100 random orientations, then its spin response to a push is what its own-frame inertia gives, turned to the world and back (within 1e-9)", () => {
    const shape = newLooseShape();
    shape.invI.set(3.1, 0.7, 1.9);
    let seed = 12345;
    const next = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
    let worst = 0;
    for (let k = 0; k < 100; k++) {
      const q = new THREE.Quaternion(next(), next(), next(), next() + 1.5).normalize();
      const x = new THREE.Vector3(next(), next(), next());
      const turn = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
      const want = x.clone().applyMatrix3(turn.clone().transpose()).multiply(shape.invI).applyMatrix3(turn);
      worst = Math.max(worst, invInertia(x.clone(), q, q.clone().invert(), shape.invI).distanceTo(want));
    }
    expect(worst, `worst miss ${worst} over 100 orientations`).toBeLessThan(1e-9);
  });
});

describe("given a front bumper torn off a car with no linear velocity spinning at 3 rad/s about y", () => {
  const SPIN = 3;
  /** The car spinning at `spin` rad/s about y, its bumper torn off with `push` (or the crash launch, undefined) at `impulse`; and where the bumper is about the car's centre of mass. */
  function tear(spin: number, push: THREE.Vector3 | undefined, impulse: number): { part: DetachPart; r: THREE.Vector3 } {
    const car = new DeformableCar(paint(), new THREE.Scene());
    car.spawnFacing(0, 0, 0, 0);
    car.angular.set(0, spin, 0);
    const part = car["parts"].find((p) => p.name === "bumperF")!;
    car["detachPart"](part, impulse, push);
    const com = new THREE.Vector3(0, car.frame.comY, 0).applyQuaternion(car.group.quaternion).add(car.group.position);
    return { part, r: part.object.position.clone().sub(com) };
  }

  it("when it is torn off with no kick, then it leaves at ω × r about the car's centre of mass: along +x for a bumper ahead of it", () => {
    const { part, r } = tear(SPIN, new THREE.Vector3(), 0);
    const want = new THREE.Vector3(0, SPIN, 0).cross(r);
    expect(part.velocity.distanceTo(want), `velocity ${part.velocity.toArray()} vs ω × r ${want.toArray()}`).toBeLessThan(1e-9);
    expect(part.velocity.x, `a bumper ${r.z.toFixed(2)} m ahead of the centre is flung sideways at ${part.velocity.x.toFixed(2)} m/s`).toBeGreaterThan(4);
  });

  it("when it is torn off by a crash (no push), then it leaves where it sat at its seat's velocity, ω × r about the centre of mass: the tear adds no speed, upward or outward, and spins it with the car on top of its own tumble", () => {
    const spun = tear(SPIN, undefined, 20);
    const still = tear(0, undefined, 20);
    const turn = new THREE.Vector3(0, SPIN, 0);
    expect(spun.part.angular.distanceTo(still.part.angular.clone().add(turn)), `spin ${spun.part.angular.toArray()} vs ${still.part.angular.toArray()} + ${turn.toArray()}`).toBeLessThan(1e-9);
    expect(still.part.velocity.length(), `torn off a car at rest it leaves at ${still.part.velocity.toArray()}`).toBe(0);
    expect(spun.part.velocity.distanceTo(turn.clone().cross(spun.r)), `velocity ${spun.part.velocity.toArray()} vs ω × r ${turn.clone().cross(spun.r).toArray()}`).toBeLessThan(1e-9);
    const placed = tear(0, new THREE.Vector3(), 20).part.object.position;
    expect(still.part.object.position.distanceTo(placed), `it leaves ${still.part.object.position.distanceTo(placed).toFixed(4)} m from where a tear with no push leaves it`).toBeLessThan(1e-9);
  });
});

/** The speed (m/s) the owner's flagged clip's torn arch slid flat on the Mall's lawn at, for 2.6 s. */
const TORN_AT = 31;
/** A part's lowest point this high (m) over the road has left it. */
const LIFTED = 0.05;

/** Part `name` torn off a parked car and laid flat on the road (its plate normal up), sliding at `speed` along +z turned `yawDeg` toward +x. */
function laidFlat(name: string, speed: number, yawDeg = 0): DetachPart {
  const car = new DeformableCar(paint(), new THREE.Scene());
  car.spawnFacing(0, 0, 0, 0);
  const part = car["parts"].find((p) => p.name === name)!;
  car["detachPart"](part, 0, new THREE.Vector3());
  boxShape(part.shape, part.object);
  const n = part.shape.plate;
  part.object.quaternion.setFromUnitVectors(new THREE.Vector3(n === 0 ? 1 : 0, n === 1 ? 1 : 0, n === 2 ? 1 : 0), new THREE.Vector3(0, 1, 0));
  part.object.position.set(0, 0, 0);
  part.object.position.y -= lowest(part) - 0.001;
  const yaw = (yawDeg * Math.PI) / 180;
  part.velocity.set(speed * Math.sin(yaw), 0, speed * Math.cos(yaw));
  part.angular.set(0, 0, 0);
  part.shape.airborne = false;
  return part;
}

/** One slice of `part` as its car (a sedan) steps it (`stepLooseParts`): the wind on it at its mass. */
function stepTorn(part: DetachPart): void {
  stepLoose(part, H, -1, undefined, undefined, partMass(part, "sedan"));
}

describe(`given a torn sheet panel lying flat on the road, sliding at ${TORN_AT} m/s`, () => {
  const testCases = [
    { it: "when it slides, then the arch flare leaves the flat slide within a second, and at 2.6 s it has lost more than half its speed", part: "archFL" },
    { it: "when it slides, then the quarter panel leaves the flat slide within a second, and at 2.6 s it has lost more than half its speed", part: "quarterL" },
    { it: "when it slides, then the hood leaves the flat slide within a second, and at 2.6 s it has lost more than half its speed", part: "hood" },
    { it: "when it slides, then the trunk lid leaves the flat slide within a second, and at 2.6 s it has lost more than half its speed", part: "trunk" },
  ] as const;
  for (const testCase of testCases) {
    it(testCase.it, () => {
      const part = laidFlat(testCase.part, TORN_AT);
      let left = Infinity;
      for (let t = H; t <= 2.6 + H / 2; t += H) {
        stepTorn(part);
        if (left === Infinity && (plateUp(part) < LIES_FLAT || lowest(part) > LIFTED)) left = t;
      }
      expect(left, `it left the flat slide (tilted past ${LIES_FLAT} or rose ${LIFTED} m) at ${left.toFixed(2)} s`).toBeLessThanOrEqual(1);
      expect(part.velocity.length(), `speed at 2.6 s: ${part.velocity.length().toFixed(1)} m/s`).toBeLessThan(TORN_AT / 2);
    });
  }

  it("when a door (a sheet five times as heavy for its size) slides so, then it stays flat: the wind over it cannot carry its weight at that speed", () => {
    const door = laidFlat("doorL", TORN_AT);
    let flattest = 1;
    for (let t = H; t <= 1 + H / 2; t += H) {
      stepTorn(door);
      flattest = Math.min(flattest, plateUp(door));
    }
    expect(flattest, `its plate normal turned to ${flattest.toFixed(3)} of up`).toBeGreaterThanOrEqual(LIES_FLAT);
    expect(lowest(door), `its lowest point is ${lowest(door).toFixed(3)} m over the road`).toBeLessThanOrEqual(RESTS);
  });
});

/** A 0.5 m stone kerb (the Mall pool's rim) across the road, its face at z `KERB_Z`. */
const KERB_Z = 3;
/** The share of its speed a panel keeps 0.05 s after meeting the kerb: `RESTITUTION` of the closing, less the road's friction over that time and, at 30°, the slide along the face the hit stops. */
const KERB_KEEPS = 0.15;
/** The arch flare's meets swept for a dead stop (the owner's report JRB7-K38W: torn panels stopped dead on a kerb): speeds (m/s) by yaws (°). */
const SWEEP_SPEEDS = [14, 16, 17, 18, 19, 20, 22] as const;
const SWEEP_YAWS = [20, 30, 40] as const;

/**
 * Torn part `name` laid flat on the road, sliding at `speed` m/s turned `yawDeg` into a 0.5 m kerb: its speed as its farthest point meets the
 * kerb's face (`before`), its speed and its velocity along z (+ on toward the kerb) 0.05 s after (`after`, `away`).
 */
function kerbMeet(name: string, speed: number, yawDeg: number): { before: number; after: number; away: number } {
  const kerb = new Surface();
  kerb.addPrism({ x: 0, z: KERB_Z + 0.75, yaw: 0, hx: 20, hz: 0.75, base: 0, top: 0.5, id: 0 });
  armSolids(kerb);
  try {
    const part = laidFlat(name, speed, yawDeg);
    part.object.position.z = KERB_Z - 0.3 - part.shape.reach;
    let before = NaN;
    let after = NaN;
    let away = NaN;
    let hitAt = Infinity;
    for (let t = H; t <= 1 && Number.isNaN(after); t += H) {
      const now = part.velocity.length();
      stepTorn(part);
      if (hitAt === Infinity && farthest(part, new THREE.Vector3(0, 0, 1)) >= KERB_Z - 0.02) {
        hitAt = t;
        before = now;
      }
      if (t >= hitAt + 0.05) {
        after = part.velocity.length();
        away = part.velocity.z;
      }
    }
    return { before, after, away };
  } finally {
    armSolids(null);
  }
}

describe("given a torn panel lying flat on the road, sliding into a 0.5 m kerb", () => {
  const testCases = [
    { it: "when the arch flare meets it square at 15 m/s, then it bounces back off it", part: "archFL", speed: 15, yawDeg: 0 },
    { it: "when the quarter panel meets it square at 15 m/s, then it bounces back off it", part: "quarterL", speed: 15, yawDeg: 0 },
    { it: "when the quarter panel meets it square at 21 m/s, then it bounces back off it", part: "quarterL", speed: 21, yawDeg: 0 },
    { it: "when the quarter panel meets it at 30° and 18 m/s, then it bounces back off it", part: "quarterL", speed: 18, yawDeg: 30 },
  ] as const;
  for (const testCase of testCases) {
    it(`${testCase.it}, keeping at least ${KERB_KEEPS} of its speed`, () => {
      const { before, after, away } = kerbMeet(testCase.part, testCase.speed, testCase.yawDeg);
      expect(after, `${after.toFixed(2)} m/s 0.05 s after meeting it at ${before.toFixed(2)} m/s`).toBeGreaterThanOrEqual(KERB_KEEPS * before);
      expect(away, `moving ${away.toFixed(2)} m/s along z: away from the kerb`).toBeLessThan(0);
    });
  }

  // As its drawn shell (ticket B) the arch flare's curved leading edge rides the kerb's face: at an angle it bounces back or vaults the kerb
  // by the slice it meets it in (as its box, union 44ab48b3, it bounced back at all of these). Either is what the owner asked for: it does
  // not stop dead there.
  it(`when the arch flare meets it at ${SWEEP_SPEEDS.join(", ")} m/s and ${SWEEP_YAWS.join(", ")}°, then it never stops dead at it: it bounces back or vaults it, keeping at least ${KERB_KEEPS} of its speed`, (t) => {
    const dead: string[] = [];
    const rows: string[] = [];
    for (const speed of SWEEP_SPEEDS) {
      for (const yaw of SWEEP_YAWS) {
        const { before, after, away } = kerbMeet("archFL", speed, yaw);
        rows.push(`${speed}/${yaw}: ${before.toFixed(2)} -> ${after.toFixed(2)} m/s, ${away < 0 ? "back" : "over"} (${away.toFixed(2)} along z)`);
        if (!(after >= KERB_KEEPS * before)) dead.push(`${speed} m/s at ${yaw}°: ${after.toFixed(2)} m/s 0.05 s after meeting it at ${before.toFixed(2)}`);
      }
    }
    t.annotate(rows.join("; "));
    expect(dead).toHaveLength(0);
  });
});
