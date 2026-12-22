import { describe, expect, it } from "vitest";
import { driverLook, OUTFIT, type DriverLook } from "./driver-look.ts";
import { drawnRows } from "./dummy-pose.test-util.ts";
import { heightReversals, highestCloth, litFragment, neckColumns, neckRing, neckShaderOf, scoopOf } from "./dummy-neckline.test-util.ts";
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
/** At every bearing of that half of his neck (degrees from the first on) the cloth reaches at least this high (m): the shirt V stands before the front, and behind the collar covers down to 1.451. */
const CLOTH_REACH = [
  { side: "in front of", from: 0, least: 1.43 },
  { side: "behind", from: 180, least: 1.45 },
] as const;
/** Her scoop's side, from here to here (degrees from her +x: nearer the shoulder's top its edge turns back along the strap, two edges at one bearing), runs at least this far out (m). */
const SCOOP_SIDE = [36, 48] as const;
const SCOOP_WIDE = 0.09;

/** The neckline and rib drawn on `look` in `pose`, by the lit program's own functions. */
function drawnRing(pose: PoseName, look: DriverLook) {
  const figure = figureIn(pose, false, look);
  return neckRing(neckColumns(figure, BEARING_STEP), neckShaderOf(litFragment(figure.mesh)), scoopOf(figure));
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
      expect(collarTop - cloth, "the highest cloth under the collar's top (m): no gap of skin").toBeLessThan(UNDER_COLLAR);
      for (const { side, from, least } of CLOTH_REACH) {
        const lowest = ends.filter(({ bearing }) => bearing >= from && bearing < from + 180).reduce((a, b) => (b.top < a.top ? b : a));
        expect(lowest.top, `the lowest the cloth ends ${side} his neck (m), at ${lowest.bearing} degrees round it`).toBeGreaterThan(least);
      }
    });
  }
});

describe("given a woman in her scoop-necked top", () => {
  it("when she stands, then the scoop stays wide in front of her shoulders' tops: no crew neck's ring closes it", () => {
    const side = drawnRing("rest", { ...MAN, woman: true, outfit: OUTFIT.TOP }).filter(({ bearing }) => bearing >= SCOOP_SIDE[0] && bearing <= SCOOP_SIDE[1]);
    expect(side.length, "bearings read").toBe(5);
    expect(Math.min(...side.map(({ at }) => at.x)), "the scoop's narrowest half width there (m)").toBeGreaterThan(SCOOP_WIDE);
  });
});
