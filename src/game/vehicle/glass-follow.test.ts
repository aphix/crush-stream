import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { runWall, type WallApproach } from "../contact/crash-scenarios.test-util.ts";
import type { DeformableCar } from "./car.ts";
import { CAR_STYLE_IDS, type CarStyleId } from "./car-variants.ts";
import { buildCar } from "./drawn-body.test-util.ts";
import { STYLE_CLASS } from "./vehicle-classes.ts";

/** The furthest (m) a pane's rim may go from the paint beside it while the pane is in its frame. */
const FOLLOW_M = 0.02;
/** A pane's vertex within this (m) of the paint at rest is on its rim. */
const RIM_M = 0.05;
/** The pane whose bend the torn door and the way out are read on has moved at least this far (m). */
const BENT_M = 0.005;

type Pane = DeformableCar["glassPanes"][number];
const crashed = (id: CarStyleId, approach: WallApproach, kph: number): DeformableCar => {
  const car = buildCar(id, STYLE_CLASS[id]);
  runWall(kph, 1, approach, { car });
  car.flushDeferredSkin();
  car.updateSkin();
  return car;
};

/** The vertices of `mesh` in its parent's frame; `skin`: where they stand, if not in its geometry. */
function pointsOf(mesh: THREE.Mesh, skin: ArrayLike<number> = mesh.geometry.getAttribute("position").array): THREE.Vector3[] {
  mesh.updateMatrix();
  return Array.from({ length: skin.length / 3 }, (_, v) => new THREE.Vector3().fromArray(skin, v * 3).applyMatrix4(mesh.matrix));
}

/** The paint `pane` is framed in: its door's, else the body's with nothing sunk under the panels. */
function paintBeside(car: DeformableCar, pane: Pane): THREE.Vector3[] {
  if (pane.mesh.parent === car["doorL"]) return pointsOf(car["doorMeshL"]);
  if (pane.mesh.parent === car["doorR"]) return pointsOf(car["doorMeshR"]);
  let skin: Float32Array = new Float32Array(0);
  car.readSkins(({ geometry }) => {
    skin = Float32Array.from(geometry.getAttribute("position").array);
  });
  return pointsOf(car.body, skin);
}

/** How far (m) `pane`'s rim went from the paint it stood beside as `built`, and how far that paint went, at most. */
function strayed(car: DeformableCar, pane: Pane, built: DeformableCar): { off: number; paint: number } {
  const was = built.glassPanes.find(({ name }) => name === pane.name)!;
  const [glassWas, glassNow, paintWas, paintNow] = [pointsOf(was.mesh), pointsOf(pane.mesh), paintBeside(built, was), paintBeside(car, pane)];
  const worst = { off: 0, paint: 0 };
  for (const [v, p] of glassWas.entries()) {
    let near = 0;
    for (const [i, q] of paintWas.entries()) if (q.distanceToSquared(p) < paintWas[near]!.distanceToSquared(p)) near = i;
    if (paintWas[near]!.distanceTo(p) > RIM_M) continue;
    const went = paintNow[near]!.clone().sub(paintWas[near]!);
    worst.off = Math.max(worst.off, glassNow[v]!.clone().sub(p).distanceTo(went));
    worst.paint = Math.max(worst.paint, went.length());
  }
  return worst;
}

describe("given a car of each style hit on its side or its nose", () => {
  for (const id of CAR_STYLE_IDS) {
    const hits: readonly [WallApproach, number][] = [["side", 12], ["side", id === "monster" ? 40 : 22], ["front", 20]];
    it(`when the ${id}'s side windows still in their frames are read, then the rim of each is within ${FOLLOW_M * 100} cm of where the paint beside it went`, () => {
      const built = buildCar(id, STYLE_CLASS[id]);
      let dent = 0;
      for (const [approach, kph] of hits) {
        const car = crashed(id, approach, kph);
        for (const pane of car.glassPanes) {
          if (!pane.paint || pane.state === "shattered") continue;
          const { off, paint } = strayed(car, pane, built);
          dent = Math.max(dent, paint);
          expect(off, `${id} ${approach} ${kph} km/h, ${pane.name}: its rim off its paint (m)`).toBeLessThanOrEqual(FOLLOW_M);
        }
      }
      expect(dent, "the control: the paint beside a window went further than its rim may stray (m)").toBeGreaterThan(FOLLOW_M);
    });
  }
});

describe("given a sedan whose side a wall has dented at 12 km/h", () => {
  /** The dented car, its door pane that bent the most, and how far (m) a vertex of that went. */
  const bentDoorPane = () => {
    const car = crashed("sedan", "side", 12);
    const bend = ({ mesh, restVerts }: Pane): number => {
      const now = mesh.geometry.getAttribute("position").array;
      return restVerts.reduce((most, at, i) => Math.max(most, Math.abs(now[i]! - at)), 0);
    };
    const pane = car.glassPanes.filter(({ paint }) => paint !== null && paint.door !== null).sort((a, b) => bend(b) - bend(a))[0]!;
    return { car, pane, bent: bend(pane), bend };
  };

  it("when the way out through the bent door glass is asked for, then it is the built pane's middle on the door: a dent in the glass moves no thrown driver", () => {
    const { car, pane, bent } = bentDoorPane();
    expect(bent, "the control: the pane is bent (m)").toBeGreaterThan(BENT_M);
    const middle = new THREE.Box3().setFromArray(pane.restVerts).getCenter(new THREE.Vector3());
    const out = car.glassWorld(pane.name, new THREE.Vector3());
    expect(out.distanceTo(middle.applyMatrix4(pane.mesh.matrixWorld)), "the way out off the built pane's middle (m)").toBeLessThan(1e-5);
  });

  it("when that door is torn off, then its glass flies as built, as the door's shell does", () => {
    const { car, pane, bent, bend } = bentDoorPane();
    expect(bent, "the control: the pane is bent (m)").toBeGreaterThan(BENT_M);
    car["detachPart"](car["doorParts"][pane.paint!.door!]!, 0, new THREE.Vector3());
    expect(bend(pane), "the torn door's glass off its built shape (m)").toBe(0);
  });
});
