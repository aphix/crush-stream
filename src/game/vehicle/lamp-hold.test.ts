import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { runWall } from "../contact/crash-scenarios.test-util.ts";
import { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { poseTied, tieToFaces } from "./cover-tie.ts";
import { carInFitState } from "./fit-states.test-util.ts";
import { poseLampHeld } from "./lamp-hold.ts";
import { anchorOnSkin, poseOnSkin } from "./lamp-lights.ts";
import { drawnLamp, LAMP_LAYER, lampRest, lampSeatAt } from "./part-variants.ts";
import { paint } from "./test-support.ts";

/** Off the place it should stand at, a lamp may be this far (m) and turned this far (rad): the skin's own single precision. */
const PLACE_M = 1e-4;
const TURN_RAD = 1e-3;

describe("given each style's head and tail lamps, each held to the body's skin all over its lens", () => {
  for (const id of CAR_STYLE_IDS) {
    const car = new DeformableCar(paint(), new THREE.Scene(), null, id);
    const skin = car.body.geometry.getAttribute("position").array;
    const [at, turn, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];

    it(`when the whole skin under the ${id}'s is turned 30 degrees and shifted, then every lamp goes the same way with it`, () => {
      const move = new THREE.Matrix4().compose(new THREE.Vector3(0.2, -0.1, 0.3), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 2, -1).normalize(), Math.PI / 6), new THREE.Vector3(1, 1, 1));
      const moved = new THREE.BufferAttribute(Float32Array.from(skin), 3).applyMatrix4(move).array;
      for (const { hold, kind, side } of car.lamps) {
        const [wasAt, wasTurned] = [new THREE.Vector3(), new THREE.Quaternion()];
        poseLampHeld(hold, skin, wasAt, wasTurned);
        const [to, turned] = [new THREE.Vector3(), new THREE.Quaternion()];
        move.clone().multiply(new THREE.Matrix4().compose(wasAt, wasTurned, new THREE.Vector3(1, 1, 1))).decompose(to, turned, scale);
        poseLampHeld(hold, moved, at, turn);
        expect(at.distanceTo(to), `${id} ${kind} ${side}: off where the skin went (m)`).toBeLessThan(PLACE_M);
        expect(turn.angleTo(turned), `${id} ${kind} ${side}: turned off the skin's turn (rad)`).toBeLessThan(TURN_RAD);
      }
    });
  }
});

/**
 * The furthest (cm) any point of a head or tail lens may stand off the skin that was under it, out or in, after the hits below: the worst measured of each style, rounded up. Read with the lens rigid at its seat, before it bends (`lamp-bend.ts`): a dent
 * folds what is under it: held by one triangle, as it was, the worst were 4.26, 1.44, 1.66, 3.56, 2.42, 1.81 and 1.70.
 */
const OFF_CM: Record<CarStyleId, number> = { sedan: 3.8, hatchback: 0.9, wagon: 0.8, coupe: 1.9, pickup: 1.3, police: 0.6, monster: 0.8 };
/** How much further (cm) off than on its seat's own triangle alone the worst point of a lens may stand. */
const WORSE_CM = 0.1;
const HITS = ["corner hard", "front hard", "rear hard", "side light", "side hard"] as const;
const ONE = new THREE.Vector3(1, 1, 1);
type Lamp = DeformableCar["lamps"][number];

/** The points of `lamp`'s lens (or of all its `glass` layers) as built on `car`, the way it faces at each, and the skin under them. */
function lensOf(car: DeformableCar, { kind, side }: Lamp, glass: readonly number[] = [LAMP_LAYER.lens]) {
  const [at, turn] = [lampSeatAt(car.style, kind, side), lampRest(kind, car.style, new THREE.Quaternion())];
  const seat = new THREE.Matrix4().compose(at, turn, ONE);
  const { geometry } = drawnLamp(car.style, kind, side);
  const layers = geometry.userData.lampLayers as readonly number[] | undefined;
  const all = Array.from({ length: geometry.getAttribute("position").count }, (_, v) => v);
  const lens = all.filter((v) => layers !== undefined && glass.includes(layers[v]!));
  const own = lens.length > 0 ? lens : all;
  const points = own.map((v) => new THREE.Vector3().fromBufferAttribute(geometry.getAttribute("position"), v));
  const ways = own.map((v) => new THREE.Vector3().fromBufferAttribute(geometry.getAttribute("normal"), v));
  const out = ways.reduce((sum, way) => sum.add(way), new THREE.Vector3()).transformDirection(seat);
  const placed = points.flatMap((p) => p.clone().applyMatrix4(seat).toArray());
  const near = new THREE.Box3().setFromArray(placed).expandByScalar(0.05);
  const [skin, index] = [car.body.geometry.getAttribute("position").array, car.body.geometry.getIndex()!.array];
  const faces: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const face = [index[t]!, index[t + 1]!, index[t + 2]!] as const;
    const corner = (k: 0 | 1 | 2): THREE.Vector3 => new THREE.Vector3().fromArray(skin, face[k] * 3);
    const tri = new THREE.Triangle(corner(0), corner(1), corner(2));
    if (near.intersectsTriangle(tri) && tri.getNormal(new THREE.Vector3()).dot(out) > 0) faces.push(...face);
  }
  return { points, ways, tie: tieToFaces(placed, points.map((_, i) => i * 3), skin, faces), anchor: anchorOnSkin(car.body.geometry, at, turn) };
}

/** How far (cm) the worst of `lens`'s points stands off the skin that was under it, now at `skin`, along the lens's own way out, seated at `at` turned `turn`. */
function worstOff({ points, ways, tie }: ReturnType<typeof lensOf>, skin: Float32Array, at: THREE.Vector3, turn: THREE.Quaternion): number {
  const places = new Float32Array(points.length * 3);
  poseTied(tie, skin, places);
  const seat = new THREE.Matrix4().compose(at, turn, ONE);
  return Math.max(...points.map((p, i) => Math.abs(p.clone().applyMatrix4(seat).sub(new THREE.Vector3().fromArray(places, i * 3)).dot(ways[i]!.clone().transformDirection(seat))) * 100));
}

describe("given a car of each style hit on its nose, a corner, its tail or its side", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when the ${id}'s head and tail lamps are read, then no lens stands more than ${OFF_CM[id]} cm off the skin under it, nor ${WORSE_CM} cm further than on its seat's own triangle`, () => {
      const built = carInFitState(id, "built");
      const lenses = built.lamps.map((lamp) => lensOf(built, lamp));
      let bent = 0;
      for (const hit of HITS) {
        const car = carInFitState(id, hit);
        car.flushDeferredSkin();
        car.updateSkin();
        let skin: Float32Array = new Float32Array(0);
        car.readSkins(({ geometry }) => {
          skin = Float32Array.from(geometry.getAttribute("position").array);
        });
        for (const [i, { kind, side, seat }] of car.lamps.entries()) {
          const [at, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
          poseOnSkin(lenses[i]!.anchor, skin, at, turn);
          const alone = worstOff(lenses[i]!, skin, at, turn);
          bent = Math.max(bent, alone);
          const off = worstOff(lenses[i]!, skin, seat.position, seat.quaternion);
          expect(off, `${id} ${hit}, ${kind} ${side}: its lens off the skin (cm)`).toBeLessThanOrEqual(OFF_CM[id]);
          expect(off - alone, `${id} ${hit}, ${kind} ${side}: further off than on one triangle (cm)`).toBeLessThanOrEqual(WORSE_CM);
        }
      }
      expect(bent, "the control: on one triangle a lens would stand further off (cm)").toBeGreaterThan(OFF_CM[id]);
    });
  }
});

/** The furthest (cm) any point of the pickup's far head lamp may stand from the spot of skin it was built over. */
const STRAY_CM = 3;

describe("given a pickup whose left front corner a wall has crushed at 20 km/h", () => {
  it(`when its right head lamp is read, whose lens is flat and whose amber cell goes round the corner, then no point of either is over ${STRAY_CM} cm from the spot of skin it was built over: the lamp has not spun on its face`, () => {
    const [built, car] = [carInFitState("pickup", "built"), carInFitState("pickup", "corner hard")];
    const at = built.lamps.findIndex(({ kind, side }) => kind === "head" && side === 1);
    const { points, tie } = lensOf(built, built.lamps[at]!, [LAMP_LAYER.lens, LAMP_LAYER.cell]);
    car.flushDeferredSkin();
    car.updateSkin();
    const places = new Float32Array(points.length * 3);
    car.readSkins(({ geometry }) => poseTied(tie, geometry.getAttribute("position").array, places));
    const { position, quaternion } = car.lamps[at]!.seat;
    const seat = new THREE.Matrix4().compose(position, quaternion, ONE);
    const strays = points.map((p, i) => p.clone().applyMatrix4(seat).distanceTo(new THREE.Vector3().fromArray(places, i * 3)) * 100);
    expect(Math.max(...points.map((p) => p.length())), "the control: a point far enough from the seat to tell a spin (m)").toBeGreaterThan(0.2);
    expect(Math.max(...strays), "its furthest point from its spot of skin (cm)").toBeLessThanOrEqual(STRAY_CM);
  });
});

/** The sedan's left rear wheel, and how far (m) it is raised: its tyre lifts the arch over it and no skin under a lamp. */
const REAR_LEFT_WHEEL = 2;
const RAISED_M = 0.06;

/** `car`'s lamps by name, each with how often it is fitted from here on: a fit alone composes a seat. */
function countFits(car: DeformableCar) {
  return car.lamps.map((lamp) => {
    const composed = vi.spyOn(lamp.seat, "updateMatrix");
    return { lamp, name: `${lamp.kind} ${lamp.side}`, fits: () => composed.mock.calls.length };
  });
}

/** The lamps of `car` that do not stand to the last bit where a fit on its skin as it is now puts them. */
function offTheirFit(car: DeformableCar): string[] {
  const [at, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
  const off: string[] = [];
  car.readSkins(({ geometry }) => {
    for (const { hold, seat, kind, side } of car.lamps) {
      poseLampHeld(hold, geometry.getAttribute("position").array, at, turn);
      if (!seat.position.equals(at) || !seat.quaternion.equals(turn)) off.push(`${kind} ${side}`);
    }
  });
  return off;
}

describe("given a sedan whose nose a wall has crushed at 20 km/h, its lamps seated", () => {
  const seated = (): DeformableCar => {
    const car = carInFitState("sedan", "front hard");
    car.flushDeferredSkin();
    car.updateSkin();
    return car;
  };

  it("when a rear wheel rises and its tyre lifts the skin of the arch, which no lamp is held to, then no lamp is fitted again and each stands where a fit would put it", () => {
    const car = seated();
    const lamps = countFits(car);
    const written = car.skinSerial;
    car.wheels[REAR_LEFT_WHEEL]!.position.y += RAISED_M;
    car.updateSkin();
    expect(car.skinSerial, "the control: the tyre lifted the drawn skin").toBeGreaterThan(written);
    for (const { name, fits } of lamps) expect(fits(), `fits of the ${name} lamp`).toBe(0);
    expect(offTheirFit(car), "lamps off their fit").toHaveLength(0);
  });

  it("when a second wall crushes its nose further, then both head lamps are fitted again and every lamp stands where a fit puts it", () => {
    const car = seated();
    const lamps = countFits(car);
    const before = car.lamps.map(({ seat }) => seat.position.clone());
    runWall(30, 1, "front", { car });
    car.flushDeferredSkin();
    car.updateSkin();
    for (const [i, { lamp, name, fits }] of lamps.entries()) {
      if (lamp.kind !== "head") continue;
      expect(fits(), `fits of the ${name} lamp`).toBeGreaterThan(0);
      expect(lamp.seat.position.distanceTo(before[i]!), `the control: the skin under the ${name} lamp went back (m)`).toBeGreaterThan(PLACE_M);
    }
    expect(offTheirFit(car), "lamps off their fit").toHaveLength(0);
  });
});
