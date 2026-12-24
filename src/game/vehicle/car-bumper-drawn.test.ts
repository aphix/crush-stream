import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { newWorld, stepWorld } from "../engine/world-step.ts";
import { QUIET_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { Faces, trianglesOf } from "../kernel/surface-faces.test-util.ts";
import { BUMPER_COVERS } from "./bumper-covers.ts";
import { darkFace } from "./bumper-dark.test-util.ts";
import { fitCover } from "./bumper-fit.test-util.ts";
import { builtFit, CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";
import { HIDDEN_CM2 } from "./fit-table.test-util.ts";
import { makeBumperShell } from "./car-bumper-shell.ts";
import { makeBumperGeometry } from "./car-mesh.ts";
import { DeformableCar } from "./car.ts";
import { PART_KIND, PartSeat } from "./part-geometry.ts";
import { lowest, RESTS } from "./loose-step.test-util.ts";
import { paint } from "./test-support.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "./car-variants.ts";

/** The furthest (mm) a cover may stand from both the skin and the bumper it is styled on: its corners stand clear of the body's own turn, under the sill where no skin is. */
const STRAY_MM = 65;
/** How far (m) a bumper may move apart from the skin round it after a light hit on the car's other end, and that hit's speed (km/h). */
const APART_M = 0.005;
const LIGHT_KPH = 10;
/** The skin round a bumper: the body's vertices from this far (m) inside its seat out to the car's end, up to this far over it. */
const ROUND = { inward: 0.15, up: 0.25 } as const;
/** The crush (m) of a light dent, and the most (cm²) of a cover any outside view may then find under the car's skin. */
const DENT_M = 0.05;
const DENTED_CM2 = 5;
/**
 * The ends whose struck corner folds hard where the cover meets the wheel arch, and the most (cm²) of theirs (they read 11.75 and 6.75): the bumper hangs rolled there, over skin it did not hide as built, and
 * not rolled each reads 0 (the wagon's front, 22.75 rolled, hangs `level`). With nothing sunk the same hits read 97 (the sedan's front, now under `DENTED_CM2`), 47, 60 and 753 (the wagon's).
 */
const ARCH_CORNER_CM2: Record<string, number> = { "hatchback front": 13, "monster rear": 8 };
/** The dark (cm², `darkFace`) each end showed before the covers, at 944f85646; an end that showed under 100 has only shut lines. */
const DARK_BEFORE: readonly (readonly [id: (typeof CAR_STYLE_IDS)[number], front: boolean, cm2: number])[] = [["sedan", false, 2056], ["hatchback", true, 607], ["hatchback", false, 890], ["wagon", true, 1342], ["wagon", false, 924], ["pickup", true, 1176], ["police", true, 2729], ["police", false, 4243], ["monster", true, 3306], ["monster", false, 3312]];
/** The least share of it an end keeps: a ray row more or less at a band's edge is a sixth of the thinnest. */
const DARK_KEPT = 0.8;
/** Landing dents push a torn bumper's drawn skin in and out by up to 5 cm where it meets no contact point: its lowest drawn point may stand this far (m) under the road. The deepest reads 34 mm (the police's rear), the next 27 (the coupe's front). */
const SINKS = 0.04;
/** A corner hit at this speed (km/h) turns a bumper the most of those that leave it on; the most (m) a corner of its grille or plate may then come off, or sink into, what it stands on. */
const CORNER_KPH = 24;
const FITTING_M = 0.02;
/** A torn bumper is dropped this far (m) beside its car and left this long (s). */
const DROP_X = 6;
const DROP_S = 4;
/** Frames a wreck is driven with its dents as they were. */
const DRIVEN_FRAMES = 10;
/** The most (m) further than the nearest skin there is that a place of a cover may be tied, and that the skin two neighbouring places are tied to may stand apart past the places themselves (the hatchback's rear, 46 mm). */
const TIED_M = 0.06;
const FEET_APART_M = 0.05;
/** A bumper's place as the skin under its cover is told it, and as it stands: apart by rounding alone (m, and in unit rotation components). */
const SAME_PLACE = 1e-6;
/** The baked file's unit: tenths of a millimetre. */
const UNITS = 1e4;

/** Every style's bumper ends: [style id, front]. */
const ENDS = CAR_STYLE_IDS.flatMap((id) => ([true, false] as const).map((front) => [id, front] as const));

/** The furthest (mm) a point of the `id`'s drawn cover stands from both the skin round it and the bumper it was styled on, and where: a fin. */
function strayOf(id: (typeof CAR_STYLE_IDS)[number], front: boolean): { mm: number; at: string } {
  const { seat } = CAR_STYLES[id].bumpers[front ? "front" : "rear"];
  const { part, on } = builtFit(id).shapes(front ? "front cover" : "rear cover");
  const styled = trianglesOf(makeBumperGeometry(front, CAR_STYLES[id]), new THREE.Matrix4().makeTranslation(0, seat.y, front ? seat.z : -seat.z));
  const against = new Faces("skin and styled bumper", [...on, ...styled]);
  const p = new THREE.Vector3();
  const gaps = Array.from({ length: part.length / 3 }, (_, k) => against.gapTo(p.fromArray(part, k * 3)));
  const worst = gaps.indexOf(Math.max(...gaps));
  return { mm: gaps[worst]! * 1000, at: part.slice(worst * 3, worst * 3 + 3).map((v) => v.toFixed(3)).join(",") };
}

describe("given each style's bumper ends, drawn and as the contact cage reads them", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    const style = CAR_STYLES[id];

    it(`when the ${id}'s ${end} bumper is looked at from thirty-six views outside, then no more than ${HIDDEN_CM2} cm² of it lies under the body or a lid, nor of its black inlay under its own cover, and none of it stands off as a fin`, () => {
      const fit = builtFit(id);
      const covers = fit.held.filter(({ part }) => part === `${end} cover` || part === `${end} inlay`);
      expect(covers.map(({ kind }) => kind), "the control: the cover was read").toContain("bumper cover");
      for (const { part } of covers) {
        const { note, through } = fit.rows(part)[0]!;
        expect(note, `${id} ${part}: why it was not read`).toBe("");
        expect(through!.cm2, `${id} ${part}: cm² of it under what it lies on, seen from ${through!.toEye.join()} at ${through!.at.join()}`).toBeLessThanOrEqual(HIDDEN_CM2);
      }
      const stray = strayOf(id, front);
      expect(stray.mm, `${id} ${end}: mm off the skin and the styled bumper at ${stray.at}`).toBeLessThan(STRAY_MM);
    });

    it(`when the ${id}'s ${end} cover is fitted again, then the baked file holds it point for point (scripts/bake-bumper-covers.mjs writes it)`, () => {
      const { rows, points } = fitCover(front, style);
      const baked = BUMPER_COVERS[id][end];
      expect(baked.rows, `${id} ${end}: rows`).toBe(rows);
      expect(firstMismatch(baked.points, points.map((v) => Math.round(v * UNITS))), `${id} ${end}: the baked file's first stale number`).toBeUndefined();
    });

    it(`when the ${id}'s ${end} bumper is built for the cage, then its seam moves nothing in it: the cage reads the fascia, never the drawn cover`, () => {
      const cage = makeBumperGeometry(front, style).getAttribute("position").array;
      const seamless = { ...style, bumpers: { ...style.bumpers, [end]: { ...style.bumpers[end], top: undefined, edge: undefined } } };
      expect(firstMismatch(cage, makeBumperGeometry(front, seamless).getAttribute("position").array), `${id} ${end}: the cage bumper's first coordinate the seam moved`).toBeUndefined();
      expect(firstMismatch(cage, makeBumperShell(front, style).getAttribute("position").array), `${id} ${end}: the control: the drawn cover is another shape`).toBeDefined();
    });
  }
});

describe("given a car driven into a wall at 10 km/h", () => {
  for (const [id, front] of ENDS) {
    const [hit, far] = front ? (["rear", "front"] as const) : (["front", "rear"] as const);
    it(`when a ${id}'s ${hit} takes the hit, then its ${far} bumper has moved no more than the skin round it`, () => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
      runWall(LIGHT_KPH, 1, hit, { car });
      car.updateSkin();
      expect(car.crashed, "the control: the hit crashed the car, so its bumpers are posed").toBe(true);
      const part = car["bumperParts"][front ? 0 : 1];
      const { seat } = CAR_STYLES[id].bumpers[far];
      const [rest, skin] = [car.deform.restSkin, car.body.geometry.getAttribute("position").array];
      const moved = new THREE.Vector3();
      let round = 0;
      for (let v = 0; v < rest.length; v += 3) {
        if ((front ? rest[v + 2]! : -rest[v + 2]!) < seat.z - ROUND.inward || rest[v + 1]! > seat.y + ROUND.up) continue;
        moved.x += skin[v]! - rest[v]!;
        moved.y += skin[v + 1]! - rest[v + 1]!;
        moved.z += skin[v + 2]! - rest[v + 2]!;
        round++;
      }
      expect(round, "the control: skin vertices round the bumper").toBeGreaterThan(20);
      moved.divideScalar(round);
      const off = part.object.position.clone().sub(part.restPos).sub(moved);
      expect(off.length(), `${id} ${far}: apart from its skin by ${off.toArray().map((v) => (v * 1000).toFixed(1)).join(", ")} mm (the skin moved ${moved.toArray().map((v) => (v * 1000).toFixed(1)).join(", ")})`).toBeLessThan(APART_M);
    });
  }
});

/** A car's front corner or rear driven into a wall, 2 km/h faster each time, until that bumper's masses stand `DENT_M` in; and how far (m) they do. */
function dentedCar(id: (typeof CAR_STYLE_IDS)[number], front: boolean): { car: DeformableCar; crush: number } {
  const names = front ? (["bumperFL", "bumperFR"] as const) : (["bumperRL", "bumperRR"] as const);
  for (let kph = 6; ; kph += 2) {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
    runWall(kph, front ? 0.4 : 1, front ? "front" : "rear", { car });
    const crush = Math.max(...names.map((name) => (front ? 1 : -1) * (car.deform.massRest(name).z - car.deform.massLocal(name).z)));
    if (crush >= DENT_M || kph >= 40) return { car, crush };
  }
}

describe("given a car whose bumper a light hit pushed in 5 cm", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    const most = ARCH_CORNER_CM2[`${id} ${end}`] ?? DENTED_CM2;
    it(`when the ${id}'s dented ${end} is looked at from thirty-six views outside, then no more than ${most} cm² of its cover lies under the body or a lid`, () => {
      const { car, crush } = dentedCar(id, front);
      expect(crush, "the control: the hit pushed the bumper in").toBeGreaterThanOrEqual(DENT_M);
      const { note, through } = new CarFit(id, "staged", car).rows(`${end} cover`)[0]!;
      expect(note, `${id} ${end}: why its cover was not read`).toBe("");
      expect(through!.cm2, `${id} ${end}: cm² of cover under the skin at ${(crush * 100).toFixed(1)} cm of crush, seen from ${through!.toEye.join()} at ${through!.at.join()}`).toBeLessThanOrEqual(most);
    });
  }
});

describe("given a wagon a hard hit knocked a bumper loose on", () => {
  for (const [end, hit] of [["front", "corner hard"], ["rear", "rear hard"]] as const) {
    // mutation: sed -i '/^      level: true,/d' src/game/vehicle/car-styles/wagon.ts
    it(`when its ${end} is looked at from thirty-six views outside, then the bumper sags without a roll, and no more than ${DENTED_CM2} cm² of its cover lies under the body's skin`, () => {
      const car = carInFitState("wagon", hit);
      const bumper = car["bumperParts"][end === "front" ? 0 : 1];
      expect(bumper.hingeT > 0.2 && !bumper.detached, `the control: knocked loose and still on (hinge ${bumper.hingeT.toFixed(2)})`).toBe(true);
      expect(Math.abs(bumper.object.rotation.z), "rolled (rad)").toBe(0);
      const { note, through } = new CarFit("wagon", hit, car).rows(`${end} cover`)[0]!;
      expect(note, "why its cover was not read").toBe("");
      expect(through!.cm2, `cm² of cover under the skin, seen from ${through!.toEye.join()} at ${through!.at.join()}`).toBeLessThanOrEqual(DENTED_CM2);
    });
  }
});

describe("given a car whose bumper carries a grille or a plate", () => {
  for (const [id, front] of ENDS) {
    // The hatchback's and the wagon's rear bumpers carry no plate.
    if (!front && CAR_STYLES[id].bumpers.rear.plateless) continue;
    const what = front ? "grille" : "plate";
    it(`when a light hit has dented the ${id}'s ${front ? "front" : "rear"}, and a ${CORNER_KPH} km/h one its corner, then each corner of its ${what} stands within ${FITTING_M * 100} cm of as far over the cover or the body behind it as built`, () => {
      const i = front ? 0 : 1;
      const built = new DeformableCar(paint(), new THREE.Scene(), null, id);
      const cornered = new DeformableCar(paint(), new THREE.Scene(), null, id);
      runWall(CORNER_KPH, 0.4, front ? "front" : "rear", { car: cornered });
      for (const [hit, car] of [["light hit", dentedCar(id, front).car], ["corner hit", cornered]] as const) {
        expect(car["bumperParts"][i].detached, `the control: the ${hit} left the bumper on`).toBe(false);
        const corners = new CarFit(id, "staged", car).cornersOf(what);
        expect(car["fittingOf"](i).position.distanceTo(built["fittingOf"](i).position), "the control: it moved on its bumper (m)").toBeGreaterThan(1e-4);
        expect(corners.on, "the control: what the game holds it by, never the hood over it").not.toContain("hood");
        const read = corners.moved.map((cm, k) => `${cm.toFixed(1)} off the ${corners.on[k]}`).join(", ");
        expect(Math.max(...corners.moved.map(Math.abs)), `${id} ${what}, ${hit}: its corners' travel off what they stand on (cm): ${read}`).toBeLessThan(FITTING_M * 100);
      }
    });
  }
});

describe("given a car whose number plate is drawn on its boot lid, its tail pushed in 5 cm by a light hit", () => {
  for (const id of ["sedan", "police"] as const) {
    const built = (): DeformableCar => new DeformableCar(paint(), new THREE.Scene(), null, id);

    it(`when the ${id}'s lid is shut, then opened, then torn off, then each corner of its plate stays within ${FITTING_M * 100} cm of as far over the lid as built`, () => {
      expect(builtFit(id).cornersOf("plate").on.join(), "the control: what the plate's corners stand on").toBe("boot lid,boot lid,boot lid,boot lid");
      const { car } = dentedCar(id, false);
      const lid = car["lidPart"];
      const states = [
        ["shut", () => car.setLidOpen(0), () => lid.swing!.theta === 0],
        ["open", () => car.setLidOpen(1), () => lid.swing!.theta > 0.9],
        ["torn off", () => car["detachPart"](lid, 0, new THREE.Vector3()), () => lid.detached],
      ] as const;
      for (const [state, put, is] of states) {
        put();
        const corners = new CarFit(id, "staged", car).cornersOf("plate");
        expect(is(), `the control: the lid is ${state}`).toBe(true);
        expect(Math.max(...corners.moved.map(Math.abs)), `${id}, lid ${state}: its plate's corners' travel off the lid (cm): ${corners.moved.map((cm) => cm.toFixed(1)).join(", ")}`).toBeLessThan(FITTING_M * 100);
      }
    });

    it(`when the ${id}'s rear bumper and its lid are torn off, then the lid takes the plate and the bumper flies without one`, () => {
      const { car } = dentedCar(id, false);
      const seatsOn = (part: (typeof car)["parts"][number]): string => {
        car["detachPart"](part, 0, new THREE.Vector3());
        const kinds: number[] = [];
        part.object.traverse((o) => {
          if (o instanceof PartSeat && o.loose) kinds.push(o.kind);
        });
        return kinds.join();
      };
      expect(seatsOn(car["bumperParts"][1]), "part seats loose on the torn bumper").toBe("");
      expect(seatsOn(car["lidPart"]), "part seats loose on the torn lid").toBe(String(PART_KIND.tailTrim));
    });

    it(`when the ${id} is reset with its lid torn off, then the plate is back on the lid where it was built`, () => {
      const rest = built()["fittingOf"](1);
      const { car } = dentedCar(id, false);
      car["detachPart"](car["lidPart"], 0, new THREE.Vector3());
      const plate = car["fittingOf"](1);
      expect(plate.position.distanceTo(rest.position), "the control: the dent moved it on the lid (m)").toBeGreaterThan(1e-4);
      car.resetVisual();
      expect(plate.parent === car["trunk"] && car["trunk"].parent === car["bumperR"].parent, "on the lid, the lid on the car").toBe(true);
      expect(plate.position.distanceTo(rest.position), "off its built place (m)").toBeLessThan(1e-6);
      expect(plate.quaternion.angleTo(rest.quaternion), "turned off its built pose (rad)").toBeLessThan(1e-4);
    });

    it(`when the ${id} is reset with its damage held and its lid torn off, then the plate stands on the flat lid where it was built`, () => {
      const rest = built()["fittingOf"](1);
      const { car } = dentedCar(id, false);
      car["detachPart"](car["lidPart"], 0, new THREE.Vector3());
      car.resetVisual(true);
      const plate = car["fittingOf"](1);
      expect(car["lidPart"].detached, "the control: the lid is still off").toBe(true);
      expect(plate.position.distanceTo(rest.position), "off its built place on the lid (m)").toBeLessThan(1e-6);
    });
  }
});

/** Every vertex `object` draws, in the world. */
function drawnPoints(object: THREE.Object3D): THREE.Vector3[] {
  object.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [];
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const pos = (o.geometry as THREE.BufferGeometry).getAttribute("position");
    for (let v = 0; v < pos.count; v++) out.push(new THREE.Vector3().fromBufferAttribute(pos, v).applyMatrix4(o.matrixWorld));
  });
  return out;
}

describe("given a bumper torn off a car a light hit pushed in 5 cm there", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    it(`when the ${id}'s dented ${end} bumper is torn off and dropped, then it flies as its drawn shell, not its box, and comes to rest with a drawn point on the road`, () => {
      const { car, crush } = dentedCar(id, front);
      expect(crush, "the control: the hit pushed the bumper in").toBeGreaterThanOrEqual(DENT_M);
      const part = car["bumperParts"][front ? 0 : 1];
      expect(part.detached, "the control: the hit left the bumper on").toBe(false);
      car["detachPart"](part, 0, new THREE.Vector3());
      const { shape, object } = part;
      expect(shape.box, `${id} ${end}: flies as its box`).toBe(false);
      const drawn = drawnPoints(object).map((p) => object.worldToLocal(p).multiply(object.scale));
      for (let k = 0; k < shape.count; k++) {
        const at = new THREE.Vector3().fromArray(shape.points, k * 3).add(shape.centre);
        // A point beside the middle plane is moved onto it (`takeShellPoint`), a centimetre at most.
        const off = Math.min(...drawn.map((p) => (at.x === 0 ? Math.hypot(p.y - at.y, p.z - at.z) + Math.max(0, Math.abs(p.x) - RESTS) : p.distanceTo(at))));
        expect(off, `${id} ${end}: contact point ${k} at ${at.toArray().map((v) => v.toFixed(3)).join(", ")} (m) from the nearest drawn one`).toBeLessThan(1e-4);
      }
      object.position.set(car.group.position.x + DROP_X, 1, car.group.position.z);
      part.velocity.set(0, 0, 0);
      const world = newWorld([car]);
      for (let t = 0; t < DROP_S; t += 1 / QUIET_HZ) stepWorld(world, 1 / QUIET_HZ);
      const low = Math.min(...drawnPoints(object).map((p) => p.y));
      expect(Math.abs(lowest(part)), `${id} ${end}: its lowest contact point over the road (m)`).toBeLessThanOrEqual(RESTS);
      expect(low, `${id} ${end}: its lowest drawn point hovers over the road (m)`).toBeLessThanOrEqual(RESTS);
      expect(low, `${id} ${end}: its lowest drawn point stands in the road (m)`).toBeGreaterThanOrEqual(-SINKS);
    });
  }
});

describe("given a police car whose nose a light hit pushed in 5 cm", () => {
  it(`when it is driven ${DRIVEN_FRAMES} frames with its dents as they were, or its skin is written again as it stood, then its front cover is laid no more; when that skin has moved under it, then it is laid once`, () => {
    const { car } = dentedCar("police", true);
    car.updateSkin();
    const part = car["bumperParts"][0];
    const cover = car["bumperMeshes"][0]!.geometry.getAttribute("position") as THREE.BufferAttribute;
    const [laid, posed] = [cover.version, car.partWrites];
    for (let frame = 0; frame < DRIVEN_FRAMES; frame++) {
      car.group.position.x += 0.3;
      car.group.updateMatrixWorld(true);
      car["posePart"](part);
    }
    expect(car.partWrites - posed, "the control: the bumper was posed on every frame").toBe(DRIVEN_FRAMES);
    expect(cover.version - laid, "covers laid while the dents stood still").toBe(0);
    car.deform.skinWrites++;
    car["posePart"](part);
    expect(cover.version - laid, "covers laid on a skin written again as it stood").toBe(0);
    car["raiseSkin"]();
    const { restSkin } = car.deform;
    const behind = car["coverRides"][0]!.reads.reduce((back, v) => (restSkin[v + 2]! < restSkin[back + 2]! ? v : back));
    car.body.geometry.getAttribute("position").array[behind]! += 0.001;
    car.deform.skinWrites++;
    car["posePart"](part);
    car["posePart"](part);
    expect(cover.version - laid, "writes of the cover after the skin's (the cover, and the push bar on it if its face moved)").toBe(1);
  });
});

describe("given a car whose bumper or nose carries a dark intake, band or valance", () => {
  for (const [id, front, before] of DARK_BEFORE) {
    const end = front ? "front" : "rear";
    it(`when the ${id}'s ${end} is looked at from straight ahead, then it shows at least ${DARK_KEPT * 100} % of the dark it showed before its cover (${before} cm²)`, () => {
      expect(darkFace(id, front), `${id} ${end}: cm² drawn dark`).toBeGreaterThanOrEqual(DARK_KEPT * before);
    });
  }
});

/** Each place of `car`'s front or rear cover at rest, how far (m) from it the skin it is tied to stands, and where on that skin (`foot`). */
function tiesOf(car: DeformableCar, front: boolean): { place: THREE.Vector3; foot: THREE.Vector3; far: number }[] {
  const { verts, weights, offsets } = car["coverRides"][front ? 0 : 1]!;
  const rest = car.deform.restSkin;
  return Array.from({ length: verts.length / 3 }, (_, i) => {
    const foot = new THREE.Vector3();
    for (let k = i * 3; k < i * 3 + 3; k++) foot.addScaledVector(new THREE.Vector3().fromArray(rest, verts[k]!), weights[k]!);
    const off = new THREE.Vector3().fromArray(offsets, i * 3);
    return { place: off.clone().add(foot), foot, far: off.length() };
  });
}

describe("given each style's bumper covers tied to the skin round them", () => {
  for (const [id, front] of ENDS) {
    const end = front ? "front" : "rear";
    it(`when the ${id}'s ${end} cover is read at rest, then no place of it is tied to skin more than ${TIED_M * 1000} mm further off than the nearest, nor two neighbours to skin ${FEET_APART_M * 1000} mm further apart than they stand`, () => {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
      const ties = tiesOf(car, front);
      const skin = new Faces("body", trianglesOf(car.body.geometry));
      expect(Math.max(...ties.map((t) => t.far - skin.gapTo(t.place))), `${id} ${end}: how much further off than the nearest skin a place is tied (m)`).toBeLessThanOrEqual(TIED_M);
      const { rows } = BUMPER_COVERS[id][end];
      const apart = ties.flatMap((t, i) => [i % rows < rows - 1 ? ties[i + 1] : undefined, ties[i + rows]].flatMap((next) => (next ? [t.foot.distanceTo(next.foot) - t.place.distanceTo(next.place)] : [])));
      expect(Math.max(...apart), `${id} ${end}: how much further apart than two neighbours their skin stands (m)`).toBeLessThanOrEqual(FEET_APART_M);
    });
  }
});

describe("given each style's car after a light hit on its nose, its rear bumper on its seat", () => {
  it("when the skin under that bumper's cover is told where it is, then that is where it stands, not a step of half a millimetre near it", () => {
    let read = 0;
    let offStep = 0;
    for (const id of CAR_STYLE_IDS) {
      const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
      runWall(LIGHT_KPH, 1, "front", { car });
      car.updateSkin();
      const part = car["bumperParts"][1];
      if (part.detached || part.hingeT > 0) continue;
      read++;
      part.object.updateMatrix();
      const [stands, told] = [part.object.matrix.elements, car["coverHangs"][1].elements];
      expect(Math.max(...stands.map((v, k) => Math.abs(v - told[k]!))), `${id}: its rear bumper's place against what its skin is told`).toBeLessThan(SAME_PLACE);
      offStep = Math.max(offStep, ...stands.map((v) => Math.abs(v - Math.round(v / 5e-4) * 5e-4)));
    }
    expect(read, "the control: rear bumpers read on their seats").toBeGreaterThan(0);
    expect(offStep, "the control: how far one stands off a step of half a millimetre").toBeGreaterThan(10 * SAME_PLACE);
  });
});
