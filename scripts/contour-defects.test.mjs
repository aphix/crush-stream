import { beforeAll, describe, expect, it } from "vitest";
import { area, clipPoly, defectsOf } from "./contour-defects.mjs";
import { K, boxOf, dropBoxes, smallFittings, surfaceOf } from "./contour-core.mjs";
import { CarStage } from "./trace-core.mjs";

const NEUTRAL_PAINT = 0xa4a8ae;

describe("given a triangle that shares an edge's line with the polygon clipping it", () => {
  const clip = [[0.39, 0.986], [0.042, 0.062], [1.14, 0.176]];
  const poly = [[0.32736, 0.81968], [0.05591999999999997, 0.09896000000000005], [0.42735999999999996, 0.9196799999999999]];

  it("when it is clipped, then the overlap is its whole area: an edge lying on the clip edge's line is no crossing", () => {
    const overlap = area(clipPoly(poly, clip));
    expect(Number.isFinite(overlap), `overlap ${overlap}`).toBe(true);
    expect(overlap, "overlap (m²)").toBeCloseTo(area(poly), 9);
    expect(area(poly), "the triangle's area (m²), so the overlap is not trivially zero").toBeGreaterThan(0.02);
  });
});

/** Each style's gaps and z-fighting places as the harness reads them on the drawn car, no renderer. */
const gapPlaces = {};
const zfightPlaces = {};

describe("given each style's drawn exterior measured by the contour harness", () => {
  beforeAll(async () => {
    const game = (path) => import(`../src/game/${path}`);
    const { stubBrowser } = await game("engine/engine-headless.test-util.ts");
    stubBrowser();
    await (await game("deform/skin-kernel.test-util.ts")).loadSkinKernelForTest();
    const [car, variants, classes, wheels, lamps, parts, partGeometry] = await Promise.all([
      game("vehicle/car.ts"),
      game("vehicle/car-variants.ts"),
      game("vehicle/vehicle-classes.ts"),
      game("vehicle/wheel-batch.ts"),
      game("vehicle/lamp-lights.ts"),
      game("vehicle/part-batch.ts"),
      game("vehicle/part-geometry.ts"),
    ]);
    const stage = new CarStage({ DeformableCar: car.DeformableCar, CAR_STYLES: variants.CAR_STYLES, CLASSES: classes.CLASSES, STYLE_CLASS: classes.STYLE_CLASS, assignClass: classes.assignClass, WheelBatch: wheels.WheelBatch, LampBatch: lamps.LampBatch, PartBatch: parts.PartBatch, PART_KIND: partGeometry.PART_KIND }, NEUTRAL_PAINT);
    for (const id of variants.CAR_STYLE_IDS) {
      stage.build(id, classes.STYLE_CLASS[id]);
      const whole = surfaceOf(stage.car);
      const rearBumper = boxOf(whole, [K.bumper], -1, true);
      const lift = classes.CLASSES[classes.STYLE_CLASS[id]].lift;
      const belt = boxOf(dropBoxes(whole, smallFittings(stage.car.style, rearBumper, lift)), [K.side]).min.y;
      const defects = defectsOf(stage, stage.car.style, lift, rearBumper, belt, null);
      gapPlaces[id] = defects.gaps;
      zfightPlaces[id] = defects.zfight;
    }
  });

  it("when the sedan's and police car's windshield corners are measured, then each A-post's foot ring is sunk into its cowl: no free edge of the body stands over its own skin there, and nothing there is over 35 mm", () => {
    const found = [];
    for (const id of ["sedan", "police"]) {
      const corner = gapPlaces[id].filter((place) => place.region === "windshield / A-pillar");
      for (const place of corner) if (place.parts.includes("body / body") || place.mm > 35) found.push(`${id}: ${place.kind} ${place.mm} mm at ${place.at} [${place.parts.join("; ")}]`);
    }
    expect(gapPlaces.sedan.length, "sedan places, so the lists were read").toBeGreaterThan(5);
    expect(found, "windshield corner places of the foot over its own cowl, or over 35 mm").toHaveLength(0);
  });

  it("when each style's rear glass is measured against the body round it, then its base row is tucked under the lid, tailgate or cab back: no place over 14 mm on the sedan and police car, 12 on the wagon, 8 on the coupe, 25 on the pickup", () => {
    const bound = { sedan: 14, police: 14, wagon: 12, coupe: 8, pickup: 25 };
    const found = [];
    for (const [id, most] of Object.entries(bound)) {
      const places = gapPlaces[id].filter((place) => place.parts.some((part) => part.includes("glass rear")));
      expect(places.length, `${id}: rear glass places, so the list was read`).toBeGreaterThan(0);
      for (const place of places) if (place.mm > most) found.push(`${id}: ${place.kind} ${place.mm} mm at ${place.at}`);
    }
    expect(found, "rear glass places over their bounds").toHaveLength(0);
  });

  it("when the wagon's roof is measured, then its rails and glass panel stand inside the roof's slab and share no plane with its underside: no body-only z-fight place over 20 cm² on the roof", () => {
    const found = zfightPlaces.wagon.filter((place) => place.parts.length === 1 && place.parts[0] === "body" && place.region === "roof / greenhouse" && place.areaCm2 > 20).map((place) => `${place.areaCm2} cm² at ${place.at}`);
    expect(zfightPlaces.wagon.length, "wagon places, so the list was read").toBeGreaterThan(0);
    expect(found, "wagon roof places").toHaveLength(0);
  });

  it("when the coupe's and wagon's grilles are measured, then the coupe's dark backing stands clear of the body's nose and the wagon's two bar directions share no plane where they cross: no grille place over 5 cm² on the coupe, none over 100 cm² on the wagon", () => {
    const over = (id, limit) => zfightPlaces[id].filter((place) => place.parts.includes("grille") && place.areaCm2 > limit).map((place) => `${id}: ${place.parts.join(" + ")} ${place.areaCm2} cm² at ${place.at}`);
    // The lists were read: each holds places still (the hood's rim, the tail lamps), however many defects are fixed.
    expect(zfightPlaces.coupe.length, "coupe places, so the lists were read").toBeGreaterThan(0);
    expect(zfightPlaces.wagon.length, "wagon places, so the lists were read").toBeGreaterThan(0);
    expect(over("coupe", 5), "coupe grille places").toHaveLength(0);
    expect(over("wagon", 100), "wagon grille places").toHaveLength(0);
  });

  it("when every style's z-fighting places are listed, then none is a rear bumper over its tail trim, and none is the pickup's front bumper over its grille and front lamps", () => {
    const stacked = (id, over, under) => zfightPlaces[id].filter((place) => place.parts.includes(over) && place.parts.includes(under)).map((place) => `${id}: ${over} + ${under} ${place.areaCm2} cm² at ${place.at}`);
    const found = Object.keys(zfightPlaces).flatMap((id) => stacked(id, "rear bumper", "tailTrim"));
    expect(Object.keys(zfightPlaces).length, "styles measured").toBe(7);
    expect(Object.values(zfightPlaces).flat().length, "places the harness found on them").toBeGreaterThan(0);
    expect(found, "rear bumper + tail trim places").toHaveLength(0);
    expect(zfightPlaces.pickup.length, "pickup places, so its list was read").toBeGreaterThan(0);
    expect(stacked("pickup", "front bumper", "grille"), "pickup front bumper + grille places: its front lamps stand the band inlay's height out").toHaveLength(0);
  });

  it("when the hatchback's and coupe's lamps are measured, then no lamp stacks its lens, cells and strips within 2 mm of one another over 5 cm²", () => {
    const lampOnly = (place) => place.parts.every((part) => part === "tailTrim" || part.startsWith("lamp unit"));
    const found = [];
    for (const id of ["hatchback", "coupe"]) {
      for (const place of zfightPlaces[id]) {
        // The high brake lamp's lens box sits inside its housing box, buried where the harness still counts it.
        if (lampOnly(place) && place.areaCm2 > 5 && place.region !== "roof rear / rear glass") found.push(`${id}: ${place.parts.join(" + ")} ${place.areaCm2} cm² at ${place.at}`);
      }
    }
    expect(zfightPlaces.hatchback.length, "hatchback places, so the lists were read").toBeGreaterThan(0);
    expect(found, "lamp places over 5 cm²").toHaveLength(0);
  });
});
