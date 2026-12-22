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
const clipPlaces = {};
/** Each style's parts whose triangles the harness compared, by name. */
const partsRead = {};

/**
 * The place of `list` made of exactly `parts` within 6 cm of `at` on each axis, or undefined. A row's control names a place its fixed car still has, so a list that was not read fails it
 * and fixing defects never does (a count of places would).
 */
const placeOf = (list, parts, at) => list.find((place) => place.parts.join("|") === parts.join("|") && place.at.every((v, k) => Math.abs(v - at[k]) < 0.06));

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
      clipPlaces[id] = defects.clips;
      partsRead[id] = defects.read;
    }
  });

  it("when the sedan's and police car's windshield corners are measured, then each A-post's foot ring is measured to its own cowl (it stands at most 16.5 mm over it), not to the glass beside it, and nothing there is over 35 mm", () => {
    const found = [];
    for (const id of ["sedan", "police"]) {
      const corner = gapPlaces[id].filter((place) => place.region === "windshield / A-pillar");
      for (const place of corner) if (place.mm > 35 || (place.parts.includes("body / body") && place.mm > 16.5)) found.push(`${id}: ${place.kind} ${place.mm} mm at ${place.at} [${place.parts.join("; ")}]`);
      expect(placeOf(gapPlaces[id], ["glass windshield / body", "body / body"], [0.717, 0.903, 0.899]), `${id}: the post foot's place, measured to its own cowl, so the lists were read`).toBeDefined();
    }
    expect(found, "windshield corner places over 35 mm, or a foot over its own cowl by more than 16.5 mm").toHaveLength(0);
  });

  it("when each style's rear glass is measured against the body round it, then its base row is tucked under the lid, tailgate or cab back: no place over 16 mm on the sedan and police car (their top row stays on the roof's dome), 12 on the wagon, 8 on the coupe, 25 on the pickup", () => {
    const bound = { sedan: 16, police: 16, wagon: 12, coupe: 8, pickup: 25, hatchback: 25, monster: 15 };
    // Each style's rear glass place that is still there, named.
    const known = {
      sedan: [["glass rear / body"], [0.523, 1.016, -1.637]],
      police: [["glass rear / body"], [0.523, 1.016, -1.637]],
      wagon: [["glass rear / body", "body / boot lid", "body / body"], [0.634, 1.077, -1.996]],
      coupe: [["glass rear / boot lid"], [0.426, 0.951, -1.499]],
      pickup: [["glass rear / body", "body / body", "body / glass rear"], [0.694, 1.206, -0.56]],
      // None is left on its rear glass: its quarter glass's place.
      hatchback: [["glass quarterR / body"], [0.638, 1.168, -0.992]],
      monster: [["glass rear / body"], [-0.074, 2.307, -0.715]],
    };
    const found = [];
    for (const [id, most] of Object.entries(bound)) {
      expect(placeOf(gapPlaces[id], ...known[id]), `${id}: its known rear glass place, so the list was read`).toBeDefined();
      expect(partsRead[id], `${id}: its rear glass was compared`).toContain("glass rear");
      for (const place of gapPlaces[id].filter((p) => p.parts.some((part) => part.includes("glass rear")))) if (place.mm > most) found.push(`${id}: ${place.kind} ${place.mm} mm at ${place.at}`);
    }
    expect(found, "rear glass places over their bounds").toHaveLength(0);
  });

  it("when the wagon's roof is measured, then its rails and glass panel stand inside the roof's slab and share no plane with its underside: no body-only z-fight place over 20 cm² on the roof", () => {
    const found = zfightPlaces.wagon.filter((place) => place.parts.length === 1 && place.parts[0] === "body" && place.region === "roof / greenhouse" && place.areaCm2 > 20).map((place) => `${place.areaCm2} cm² at ${place.at}`);
    expect(placeOf(zfightPlaces.wagon, ["body"], [0.756, 1.087, 0.601]), "the wagon's body-only place at its A-pillar foot, so body-only places were read").toBeDefined();
    expect(found, "wagon roof places").toHaveLength(0);
  });

  it("when the coupe's and wagon's grilles are measured, then the coupe's dark backing stands clear of the body's nose and the wagon's two bar directions share no plane where they cross: no grille place over 5 cm² on the coupe, none over 100 cm² on the wagon", () => {
    const over = (id, limit) => zfightPlaces[id].filter((place) => place.parts.includes("grille") && place.areaCm2 > limit).map((place) => `${id}: ${place.parts.join(" + ")} ${place.areaCm2} cm² at ${place.at}`);
    expect(placeOf(zfightPlaces.coupe, ["hood", "window trim"], [0.177, 0.902, 0.747]), "the coupe's hood + window trim place, so its list was read").toBeDefined();
    expect(placeOf(zfightPlaces.wagon, ["body", "grille"], [0.048, 0.691, 2.024]), "the wagon's body + grille place at the nose (92.7 cm², the one the 100 bound is read against)").toBeDefined();
    expect(over("coupe", 5), "coupe grille places").toHaveLength(0);
    expect(over("wagon", 100), "wagon grille places").toHaveLength(0);
  });

  it("when every style's z-fighting places are listed, then none is a rear bumper over its tail trim, and none is the pickup's front bumper over its grille", () => {
    const stacked = (id, over, under) => zfightPlaces[id].filter((place) => place.parts.includes(over) && place.parts.includes(under)).map((place) => `${id}: ${over} + ${under} ${place.areaCm2} cm² at ${place.at}`);
    const found = Object.keys(zfightPlaces).flatMap((id) => stacked(id, "rear bumper", "tailTrim"));
    expect(Object.keys(zfightPlaces).length, "styles measured").toBe(7);
    // The hatchback and the wagon show no plate on their bumpers: their tail trim draws nothing.
    for (const id of Object.keys(zfightPlaces)) expect(partsRead[id], `${id}: its rear bumper and tail trim were compared`).toEqual(expect.arrayContaining(id === "hatchback" || id === "wagon" ? ["rear bumper"] : ["rear bumper", "tailTrim"]));
    expect(placeOf(zfightPlaces.wagon, ["body", "grille"], [0.048, 0.691, 2.024]), "the wagon's body + grille place, so the lists were read").toBeDefined();
    expect(found, "rear bumper + tail trim places").toHaveLength(0);
    expect(partsRead.pickup, "the pickup's front bumper and grille were compared").toEqual(expect.arrayContaining(["front bumper", "grille"]));
    expect(stacked("pickup", "front bumper", "grille"), "pickup front bumper + grille places").toHaveLength(0);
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
    expect(placeOf(zfightPlaces.hatchback, ["lamp unit 6"], [-0.057, 1.237, -1.247]), "the hatchback's high brake lamp place the row leaves out, so its list was read").toBeDefined();
    expect(found, "lamp places over 5 cm²").toHaveLength(0);
  });

  it("when the wagon's nose and tail are measured, then no z-fighting place anywhere on it is over 100 cm²: its clamshell skin stands clear of the body it wraps and each tail lamp's lens, cells and corner wrap are drawn once", () => {
    const over = zfightPlaces.wagon.filter((place) => place.areaCm2 > 100).map((place) => `${place.parts.join(" + ")} ${place.areaCm2} cm² at ${place.at}`);
    expect(placeOf(zfightPlaces.wagon, ["lamp unit 1", "body", "hood"], [0.542, 0.843, 1.923]), "the nose's hood + body + lamp place, so the clamshell was read").toBeDefined();
    expect(partsRead.wagon, "the tail lamp's two units, on the body and on the gate, were compared").toEqual(expect.arrayContaining(["lamp unit 2", "lamp unit 4"]));
    expect(over, "wagon places over 100 cm²").toHaveLength(0);
  });

  it("when each style's bumper ends are measured, then no end has more coplanar z-fight area than this (cm², this harness, which leaves the exhaust tips out: none; before the bumpers were one cover the sedan read 36 and 2, the pickup 2 and 38, and the police car's push bar 39 on itself): graze is never bought with z-fight", () => {
    const bounds = { sedan: [0, 0], hatchback: [0, 0], wagon: [0, 0], coupe: [0, 0], pickup: [0, 0], police: [0, 0], monster: [0, 0] };
    const area = (id, end) => zfightPlaces[id].filter((place) => place.parts.includes(`${end} bumper`)).reduce((sum, place) => sum + place.areaCm2, 0);
    for (const id of Object.keys(bounds)) expect(partsRead[id], `${id}: both its bumpers were compared`).toEqual(expect.arrayContaining(["front bumper", "rear bumper"]));
    for (const [id, [front, rear]] of Object.entries(bounds)) {
      expect(area(id, "front"), `${id} front bumper z-fight (cm²)`).toBeLessThanOrEqual(front);
      expect(area(id, "rear"), `${id} rear bumper z-fight (cm²)`).toBeLessThanOrEqual(rear);
    }
  });

  it("when the bumpers are measured against the body for crossings that graze it, then the sedan's two ends and the wagon's front are under 300 and 200 cm² of z-fight strip: each bumper is one cover outside the skin, so the body does not cut through it in shallow windows", () => {
    const grazing = (id, end) => clipPlaces[id].filter((place) => place.parts[0] === `${end} bumper` && place.parts[1] === "body").reduce((sum, place) => sum + place.grazeCm2, 0);
    expect(clipPlaces.sedan.some((place) => place.parts[1] === "body" && place.seenCm > 100), "the sedan's seen bumper + body crossings, so the list was read").toBe(true);
    expect(grazing("sedan", "front"), "sedan front bumper + body graze (cm²)").toBeLessThan(300);
    expect(grazing("sedan", "rear"), "sedan rear bumper + body graze (cm²)").toBeLessThan(300);
    expect(grazing("wagon", "front"), "wagon front bumper + body graze (cm²)").toBeLessThan(200);
  });

  it("when the bumpers' wrapped ends are measured for crossings that graze the body, tail trim or boot lid, then the hatchback's, wagon's and pickup's rears and the police car's front are each under 60 cm² of z-fight strip: the drawn ends stand clear of the body side", () => {
    const grazing = (id, end) => clipPlaces[id].filter((place) => place.parts[0] === `${end} bumper`).reduce((sum, place) => sum + place.grazeCm2, 0);
    expect(clipPlaces.hatchback.some((place) => place.parts[0] === "rear bumper" && place.seenCm > 10), "the hatchback's seen rear bumper crossings, so the list was read").toBe(true);
    for (const [id, end] of [["hatchback", "rear"], ["wagon", "rear"], ["pickup", "rear"], ["police", "front"]]) expect(grazing(id, end), `${id} ${end} bumper graze (cm²)`).toBeLessThan(60);
  });
});

describe("given the cars' glass seams, tail pipes and arch lips measured by the contour harness", () => {
  /** Places of `id` made of a part whose name contains `name`. */
  const placesOf = (id, name) => gapPlaces[id].filter((place) => place.parts.some((part) => part.includes(name)));

  it("when the hatchback's rear glass is measured, then no free edge of it stands over 8 mm from the boot lid or body: its frit band's rows run through the pane's own columns, so the seam is no crack", () => {
    expect(placeOf(gapPlaces.hatchback, ["body / boot lid"], [-0.591, 0.905, -1.614]), "the boot lid's seam beside the rear glass, so its edges were read").toBeDefined();
    expect(placesOf("hatchback", "glass rear").map((place) => `${place.kind} ${place.mm} mm at ${place.at}`), "hatchback rear glass places").toHaveLength(0);
  });

  it("when the sedan's and police car's door glass is measured, then no free edge of it stands over 8 mm off its door: the belt row sinks into the skin's top, so no slot shows into the cabin under it", () => {
    for (const id of ["sedan", "police"]) {
      expect(gapPlaces[id].length, `${id}: its places were read`).toBeGreaterThan(3);
      expect(placesOf(id, "glass door").filter((place) => place.mm > 8).map((place) => `${place.kind} ${place.mm} mm at ${place.at}`), `${id} door glass places over 8 mm`).toHaveLength(0);
    }
  });

  it("when the coupe's rear bumper is measured, then its tail pipes' own mouths are left out with the fitting, not read as a 29 mm gap in the bumper: the skip box reaches the throat at the face", () => {
    expect(gapPlaces.coupe.length, "the coupe's places were read").toBeGreaterThan(3);
    expect(placesOf("coupe", "rear bumper").filter((place) => place.mm > 8).map((place) => `${place.kind} ${place.mm} mm at ${place.at}`), "coupe rear bumper places over 8 mm").toHaveLength(0);
  });

  it("when the pickup's wheel arches are measured, then no free edge of its lips stands over 16 mm off the body: the lips' end rings lie flush, not a 24 mm flare cut off square", () => {
    const arch = gapPlaces.pickup.filter((place) => place.region === "wheel arch");
    expect(gapPlaces.pickup.length, "the pickup's places were read").toBeGreaterThan(3);
    expect(arch.filter((place) => place.mm > 16).map((place) => `${place.kind} ${place.mm} mm at ${place.at}`), "pickup wheel arch places over 16 mm").toHaveLength(0);
  });

  it("when each style's door glass is read on both sides, then its belt row is not sunk at the front end (the A-post corner) and is sunk the full 14 mm at the rear end", async () => {
    const game = (path) => import(`../src/game/${path}`);
    const { CAR_STYLES, CAR_STYLE_IDS, drawnStyle } = await game("vehicle/car-variants.ts");
    const { makeSideGlass, DOOR_GLASS_SEAT } = await game("vehicle/car-glass.ts");
    const { beltY } = await game("vehicle/car-lines.ts");
    for (const id of CAR_STYLE_IDS) {
      const style = drawnStyle(CAR_STYLES[id]);
      // A glass-mounted mirror (the monster's) seats on the pane: its belt is not sunk.
      if (style.door.mirror?.mount === "glass") continue;
      for (const sign of [-1, 1]) {
        const pos = makeSideGlass(sign, style).getAttribute("position");
        let [front, rear] = [0, 0];
        for (let i = 0; i < 7; i++) {
          const z = pos.getZ(i) + style.door.hingeZ + DOOR_GLASS_SEAT.z;
          const sink = beltY(z, style) - (pos.getY(i) + style.door.hingeY + DOOR_GLASS_SEAT.y);
          if (i === 0) rear = sink;
          if (i === 6) front = sink;
        }
        expect(front * 1000, `${id} side ${sign}: belt row sink at its front end (mm)`).toBeLessThan(1);
        expect(rear * 1000, `${id} side ${sign}: belt row sink at its rear end (mm)`).toBeGreaterThan(13.5);
      }
    }
  });

  it("when each style's door glass belt row is read, then its sink fades linearly to nothing over the front 15 cm: 14 mm times the distance back from the front end over 0.15 m, to 0.2 mm", async () => {
    const game = (path) => import(`../src/game/${path}`);
    const { CAR_STYLES, CAR_STYLE_IDS, drawnStyle } = await game("vehicle/car-variants.ts");
    const { makeSideGlass, DOOR_GLASS_SEAT } = await game("vehicle/car-glass.ts");
    const { beltY } = await game("vehicle/car-lines.ts");
    let fading = 0;
    for (const id of CAR_STYLE_IDS) {
      const style = drawnStyle(CAR_STYLES[id]);
      if (style.door.mirror?.mount === "glass") continue;
      for (const sign of [-1, 1]) {
        const pos = makeSideGlass(sign, style).getAttribute("position");
        const zs = [];
        for (let i = 0; i < 7; i++) zs.push(pos.getZ(i) + style.door.hingeZ + DOOR_GLASS_SEAT.z);
        const front = zs[6];
        for (let i = 0; i < 7; i++) {
          const sink = (beltY(zs[i], style) - (pos.getY(i) + style.door.hingeY + DOOR_GLASS_SEAT.y)) * 1000;
          const want = 14 * Math.min(1, (front - zs[i]) / 0.15);
          if (want > 0.5 && want < 13.5) fading++;
          expect(Math.abs(sink - want), `${id} side ${sign} column ${i}: sink ${sink.toFixed(2)} mm, the fade wants ${want.toFixed(2)}`).toBeLessThan(0.2);
        }
      }
    }
    expect(fading, "columns read inside the fade, so a changed length is seen").toBeGreaterThan(5);
  });
});
