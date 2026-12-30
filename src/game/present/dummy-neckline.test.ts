import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { driverLook, OUTFIT, type DriverLook } from "./driver-look.ts";
import { drawnRows } from "./dummy-pose.test-util.ts";
import { bareUnderCollar, edgeSamples, heightReversals, highestCloth, highestPeak, litFragment, neckColumns, neckRing, neckShaderOf, scoopOf } from "./dummy-neckline.test-util.ts";
import { restFits } from "./dummy-fit.ts";
import { surfaceY } from "./dummy-loft.ts";
import { figureIn, type PoseName } from "./dummy-posed.test-util.ts";
import { ROLE } from "./dummy-rig.ts";

const MAN: DriverLook = { ...driverLook(1, 0), woman: false };
/** Neighbouring points of a neckline are this many degrees apart round the neck: 4 to 6 mm along it. */
const BEARING_STEP = 3;
/** The most a clean neckline may rise or fall between neighbours (m). */
const SMOOTH_RISE = 0.006;
/** It rises over each shoulder and falls in front and behind, a wobble under this (m) not counted: four turns. */
const WOBBLE = 0.003;
const RING_TURNS = 4;
/** The rib is this wide all round (m). */
const RIB = [0.012, 0.024] as const;
/** Where a pixel spans this much (m: some 12 m off) the rib's 6 mm groove is thinner than it, and is drawn at this share of its depth. */
const FAR_PIXEL = 0.012;
const FAR_SHARE = 0.25;
/** Jacket and shirt cloth end at the shirt collar's top, at most this far over it and this far under it (m). */
const OVER_COLLAR = 0.001;
const UNDER_COLLAR = 0.01;
/** Behind this (m ahead of the rig's middle) a suit's shirt collar is at least so deep (m). */
const [BEHIND_Z, LEAF_DEPTH] = [-0.08, 0.025];
/** At every bearing of that half of his neck (degrees from the first on) the cloth reaches at least this high (m): the shirt V stands before the front, and behind the collar covers down to 1.451. */
const CLOTH_REACH = [
  { side: "in front of", from: 0, least: 1.43 },
  { side: "behind", from: 180, least: 1.45 },
] as const;
/** Her scoop's side, from here to here (degrees from her +x: nearer the shoulder's top its edge turns back along the strap, two edges at one bearing), runs at least this far out (m). */
const SCOOP_SIDE = [36, 48] as const;
const SCOOP_WIDE = 0.09;
/** Her scoop is lower and wider than a crew neck: a triangle's whole length more of her is read, so none under its hem is left out. */
const SCOOP_REGION = { reach: 0.3, lowest: 1.24 };
/** What a pixel spans (m) on her at about 1, 3 and 8 m. */
const PIXEL_SPANS = [0.001, 0.003, 0.009] as const;
/** A pixel centred on her scoop's edge is half cloth, within this. */
const HALF_SLACK = 0.02;
/** Down her front the pixels that mix skin and cloth span this many pixels, at least and at most. */
const MIXED_PIXELS = [0.6, 1.4] as const;
/** The hem's stitched groove, where it is drawn this deep, lies this far (m) from her scoop's edge, and every point of the edge has one this near. */
const GROOVE_DEEP = 0.9;
const SCOOP_HEM = [0.005, 0.024] as const;
const HEM_WITHIN = 0.026;
/** Her scoop's lowest line is read over this half width (m, as drawn), a point every degree round her neck: some 3 mm. */
const LOWEST_HALF = 0.05;
const LINE_STEP = 1;
/** Its points lie at most this far apart (m): more, and a peak could stand between two. */
const LINE_GAP = 0.005;
/** Followed from front to back over the shoulder's top, this far out (m) on both sides of where the scoop leaves it: behind the opening comes cloth, and bare skin behind that cloth is at most this long (m). */
const STRAP = [0.07, 0.08, 0.09, 0.095, 0.1, 0.105] as const;
const STRAY = 0.004;
const [STRAP_FRONT, STRAP_BACK, STRAP_STEP] = [0.05, -0.1, 0.001] as const;
/** The eyes (degrees round from her front, and over eye level) it must look one clean curve from: no peak in it as high as this (m). */
const EYES = [{ round: 0, over: -20 }, { round: 0, over: 0 }, { round: 0, over: 8.6 }, { round: 0, over: 20 }, { round: 45, over: 8.6 }, { round: 90, over: 0 }, { round: 90, over: 8.6 }] as const;
const PEAK = 0.001;
/** Her neckline's edge, and its hem's groove down the cloth from it (m). */
const LINES = [{ name: "neckline", down: 0 }, { name: "hem's groove", down: 0.012 }] as const;

/** The neckline and rib drawn on `look` in `pose` from bearing `from` to `to`, by the lit program's own functions. */
function drawnRing(pose: PoseName, look: DriverLook, [from, to]: readonly [number, number] = [0, 360]) {
  const figure = figureIn(pose, false, look);
  return neckRing(neckColumns(figure, BEARING_STEP).filter(({ bearing }) => bearing >= from && bearing <= to), neckShaderOf(litFragment(figure.mesh)), scoopOf(figure));
}

/** The surface round the neck of a standing figure in `look`, the lit program's functions and scoop for it, and the points on its neckline. */
function standingNeck(look: DriverLook, step = BEARING_STEP) {
  const figure = figureIn("rest", false, look);
  const [columns, shader, scoop] = [neckColumns(figure, step, SCOOP_REGION), neckShaderOf(litFragment(figure.mesh)), scoopOf(figure)];
  return { columns, shader, scoop, edge: edgeSamples(columns, shader, scoop) };
}

describe("given a man in a crew neck", () => {
  const testCases = [
    { it: "when he stands in a T-shirt, then its neckline is one smooth ring round his neck", portly: false, outfit: "TEE", pose: "rest" },
    { it: "when he stands in a jumper, then its neckline is one smooth ring round his neck", portly: false, outfit: "LONG_SLEEVE", pose: "rest" },
    { it: "when a portly man stands in a T-shirt, then its neckline is one smooth ring round his neck", portly: true, outfit: "TEE", pose: "rest" },
    { it: "when he turns his head to its limit to one side, then his neckline is still one smooth ring", portly: false, outfit: "TEE", pose: "head-left" },
    { it: "when he turns his head to its limit to the other side, then his neckline is still one smooth ring", portly: false, outfit: "TEE", pose: "head-right" },
    { it: "when he looks down as far as he can, then his neckline is still one smooth ring", portly: false, outfit: "TEE", pose: "head-down" },
    { it: "when a portly man turns his head to its limit, then his neckline is still one smooth ring", portly: true, outfit: "TEE", pose: "head-left" },
  ] as const;

  for (const testCase of testCases) {
    it(testCase.it, () => {
      const ring = drawnRing(testCase.pose, { ...MAN, portly: testCase.portly, outfit: OUTFIT[testCase.outfit] });
      expect(ring.length, "bearings read").toBe(360 / BEARING_STEP);
      let steepest = { rise: 0, bearing: -1 };
      for (const [k, { at, bearing }] of ring.entries()) {
        const rise = Math.abs(ring[(k + 1) % ring.length]!.at.y - at.y);
        if (rise > steepest.rise) steepest = { rise, bearing };
      }
      expect(steepest.rise, `the neckline's highest step between neighbours (m), at ${steepest.bearing} degrees round his neck`).toBeLessThan(SMOOTH_RISE);
      expect(Math.max(...ring.map(({ turns }) => turns)), "changes between skin and cloth down the neck: one edge, no tooth over a gap").toBe(1);
    });
  }

  for (const portly of [false, true]) {
    it(`when ${portly ? "a portly man" : "he"} stands in a T-shirt, then its neckline dips only in front and behind, and a rib of even width follows it all the way round`, () => {
      const ring = drawnRing("rest", { ...MAN, portly, outfit: OUTFIT.TEE });
      const ribs = ring.map(({ rib }) => rib);
      expect(heightReversals(ring, WOBBLE), "turns between rising and falling round the ring").toBe(RING_TURNS);
      expect(Math.min(...ribs), "the rib's narrowest (m)").toBeGreaterThan(RIB[0]);
      expect(Math.max(...ribs), "the rib's widest (m)").toBeLessThan(RIB[1]);
      expect(Math.max(...ring.map(({ grooves }) => grooves)), "grooves under the neckline").toBe(1);
    });
  }
});

describe("given a man in a T-shirt close up", () => {
  it("when the pixels on his neckline are drawn, then each is all skin or all cloth, as it was", () => {
    const { shader, scoop, edge } = standingNeck({ ...MAN, outfit: OUTFIT.TEE });
    expect(edge.length, "points on his neckline").toBeGreaterThanOrEqual(360 / BEARING_STEP);
    const mixed = edge.filter(({ neck, normal }) => shader.pixel(scoop, neck, normal, PIXEL_SPANS[0]).cloth % 1 !== 0);
    expect(mixed.length, "pixels on his neckline that mix skin and cloth").toBe(0);
  });
});

describe("given the groove that ends a crew neck's rib", () => {
  const { groove } = neckShaderOf(litFragment(figureIn("rest", false, { ...MAN, outfit: OUTFIT.TEE }).mesh));

  it("when he is so far off that it is thinner than a pixel, then the darkest pixel across it is as dark wherever the pixels fall", () => {
    const darkest = Array.from({ length: 10 }, (_, tenths) => Math.max(...[-2, -1, 0, 1].map((pixel) => groove((pixel + tenths / 10) * FAR_PIXEL, FAR_PIXEL))));
    expect(Math.max(...darkest), "the groove's depth in its darkest pixel, at most").toBeCloseTo(FAR_SHARE, 5);
    expect(Math.min(...darkest), "the groove's depth in its darkest pixel, at least").toBeCloseTo(FAR_SHARE, 5);
  });

  it("when he is near, then it is whole in its middle and gone 3 mm to each side", () => {
    expect([-0.003, 0, 0.003].map((off) => groove(off, 0.001))).toEqual([0, 1, 0]);
  });
});

/** The collar is looked at from every this many degrees round the neck, and this much skin (m) under it may show: two steps of the look. */
const COLLAR_BEARING = 6;
const BARE_UNDER_COLLAR = 0.003;

describe("given people in a uniform and in a suit, looked at from all round, from a little below to well above", () => {
  const people = { "a man": {}, "a woman": { woman: true }, "a portly man": { portly: true } } as const;

  // mutation: sed -i '/^  \[0.056, 0.05, 0.024, 0.006\],$/d' src/game/present/dummy-uniform.ts
  it("when each stands, then no skin shows between the collar and the cloth under it: a cop's collar ended in the air over a crescent of bare neck 2 cm high", () => {
    for (const [who, build] of Object.entries(people)) {
      for (const [wear, cop, outfit] of [["a police uniform", true, OUTFIT.UNIFORM], ["a uniform", false, OUTFIT.UNIFORM], ["a suit", false, OUTFIT.SUIT]] as const) {
        const { most, bearing } = bareUnderCollar(figureIn("rest", cop, { ...MAN, ...build, outfit }), COLLAR_BEARING);
        expect(most, `${who} in ${wear}: skin under the collar (m), at ${bearing} degrees round the neck`).toBeLessThanOrEqual(BARE_UNDER_COLLAR);
      }
    }
  });
});

describe("given a man in a shirt collar", () => {
  const testCases = [
    { it: "when he stands in a suit, then no jacket shows over his white collar and it reaches up under it all round", cop: false },
    { it: "when a cop stands in his uniform, then no shirt shows over his collar and it reaches up under it all round", cop: true },
  ] as const;

  for (const testCase of testCases) {
    it(testCase.it, () => {
      const look = { ...MAN, outfit: OUTFIT.SUIT };
      const collared = drawnRows(testCase.cop, look).rows.filter(({ wear, role }) => wear && role === ROLE.COLLAR);
      expect(collared.length, "vertices of the collar").toBeGreaterThan(0);
      const collarTop = Math.max(...collared.map(({ at }) => at.y));
      const figure = figureIn("rest", testCase.cop, look);
      const [shader, scoop] = [neckShaderOf(litFragment(figure.mesh)), scoopOf(figure)];
      const ends = neckColumns(figure, BEARING_STEP).map((column) => ({ bearing: column.bearing, top: highestCloth([column], shader, scoop) }));
      const cloth = Math.max(...ends.map(({ top }) => top));
      expect(cloth - collarTop, "the highest cloth over the collar's top (m)").toBeLessThan(OVER_COLLAR);
      // A suit's shirt collar is a leaf some 3 cm deep, a uniform's a ring whose top the cloth reaches.
      const covers = testCase.cop ? collarTop : Math.max(...collared.filter(({ at }) => at.z < BEHIND_Z).map(({ at }) => at.y - LEAF_DEPTH));
      expect(covers - cloth, "the highest cloth under what the collar covers (m): no gap of skin").toBeLessThan(UNDER_COLLAR);
      for (const { side, from, least } of CLOTH_REACH) {
        const lowest = ends.filter(({ bearing }) => bearing >= from && bearing < from + 180).reduce((a, b) => (b.top < a.top ? b : a));
        expect(lowest.top, `the lowest the cloth ends ${side} his neck (m), at ${lowest.bearing} degrees round it`).toBeGreaterThan(least);
      }
    });
  }
});

describe("given a woman in her scoop-necked top", () => {
  const HER = { ...MAN, woman: true, outfit: OUTFIT.TOP };

  it("when she is seen from about 1, 3 and 8 m, then the pixel on her neckline's edge is half skin and half cloth all the way round, and the mix is one pixel wide", () => {
    const { columns, shader, scoop, edge } = standingNeck(HER);
    expect(edge.length, "points on her neckline").toBeGreaterThanOrEqual(360 / BEARING_STEP);
    for (const span of PIXEL_SPANS) {
      const shares = edge.map(({ neck, normal }) => shader.pixel(scoop, neck, normal, span).cloth);
      expect(Math.min(...shares), `the least cloth in a pixel on the edge, a pixel spanning ${span} m`).toBeGreaterThan(0.5 - HALF_SLACK);
      expect(Math.max(...shares), `the most cloth in a pixel on the edge, a pixel spanning ${span} m`).toBeLessThan(0.5 + HALF_SLACK);
    }
    const pixel = PIXEL_SPANS[2];
    let mixed = 0;
    for (const section of columns.filter(({ bearing }) => bearing === 90).flatMap(({ sections }) => sections)) {
      for (let k = 1; k < section.length; k++) {
        const [before, sample] = [section[k - 1]!, section[k]!];
        const walked = sample.at.distanceTo(before.at);
        const span = (Math.abs(shader.hem(scoop, sample.neck, sample.normal) - shader.hem(scoop, before.neck, before.normal)) / walked) * pixel;
        if (shader.pixel(scoop, sample.neck, sample.normal, span).cloth % 1 !== 0) mixed += walked;
      }
    }
    expect(mixed / pixel, "pixels the mix spans down her front").toBeGreaterThan(MIXED_PIXELS[0]);
    expect(mixed / pixel, "pixels the mix spans down her front").toBeLessThan(MIXED_PIXELS[1]);
  });

  it("when she is looked at from in front, 20 degrees over and under eye level, half round and from the side, then the lowest 10 cm of her neckline and of its hem have no peak between her breasts", () => {
    const { columns, shader, scoop } = standingNeck(HER, LINE_STEP);
    for (const { name, down } of LINES) {
      const line = edgeSamples(columns, shader, scoop, down).map(({ at }) => at).filter(({ x, z }) => z > 0 && Math.abs(x) <= LOWEST_HALF).sort((a, b) => a.x - b.x);
      expect(line.length, `points on her ${name}`).toBeGreaterThan((2 * LOWEST_HALF) / LINE_GAP);
      for (const { round, over } of EYES) {
        const [turn, pitch] = [(round * Math.PI) / 180, (over * Math.PI) / 180];
        const seen = line.map(({ x, y, z }) => y * Math.cos(pitch) - (z * Math.cos(turn) + x * Math.sin(turn)) * Math.sin(pitch));
        expect(highestPeak(seen), `the highest peak (m) in her ${name} from ${round} degrees round, ${over} over eye level`).toBeLessThan(PEAK);
      }
    }
  });

  it("when she stands, then a stitched hem of even width follows her neckline in front, over the shoulders and behind", () => {
    const { columns, shader, scoop, edge } = standingNeck(HER);
    const stitched = columns.flatMap(({ sections }) => sections.flat()).filter(({ neck, normal }) => shader.pixel(scoop, neck, normal, PIXEL_SPANS[0]).groove > GROOVE_DEEP).map(({ rest }) => rest);
    expect(stitched.length, "points in her hem's groove").toBeGreaterThan(0);
    const fromEdge = stitched.map((groove) => Math.min(...edge.map(({ rest }) => rest.distanceTo(groove))));
    expect(Math.min(...fromEdge), "the hem's narrowest (m)").toBeGreaterThan(SCOOP_HEM[0]);
    expect(Math.max(...fromEdge), "the hem's widest (m)").toBeLessThan(SCOOP_HEM[1]);
    const unhemmed = edge.map(({ rest }) => Math.min(...stitched.map((groove) => groove.distanceTo(rest))));
    expect(Math.max(...unhemmed), "the farthest any point of her neckline is from its hem's groove (m)").toBeLessThan(HEM_WITHIN);
  });

  it("when she stands, then the scoop stays wide in front of her shoulders' tops: no crew neck's ring closes it", () => {
    const side = drawnRing("rest", HER, SCOOP_SIDE);
    expect(side.length, "bearings read").toBe(5);
    expect(Math.min(...side.map(({ at }) => at.x)), "the scoop's narrowest half width there (m)").toBeGreaterThan(SCOOP_WIDE);
  });

  // mutation: sed -i 's/^const SHOULDER_RIDGE_Z = -0.03;/const SHOULDER_RIDGE_Z = 0;/' src/game/present/dummy-shader.ts
  it("when the edge is followed over her shoulder, then it goes over once: no tongue of cloth before the ridge with bare skin behind it", () => {
    const { shader, scoop } = standingNeck(HER);
    const her = restFits().woman;
    for (const out of STRAP) {
      const cloth: boolean[] = [];
      for (let z: number = STRAP_FRONT; z >= STRAP_BACK; z -= STRAP_STEP) {
        const at = new THREE.Vector3(out, surfaceY(her, out, z), z);
        cloth.push(at.y <= shader.neckline(scoop, at));
      }
      const opening = cloth.indexOf(false);
      const behind = opening < 0 ? -1 : cloth.indexOf(true, opening);
      const bareAgain = behind < 0 ? 0 : cloth.slice(behind).filter((is) => !is).length * STRAP_STEP;
      expect(bareAgain, `${out} m out: bare skin behind the cloth that closes the opening (m)`).toBeLessThanOrEqual(STRAY);
    }
  });
});
