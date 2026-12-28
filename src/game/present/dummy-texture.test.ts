import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FACE, FACES } from "./dummy-faces.ts";
import { PAINT_LOOK } from "./dummy-face-paint.ts";
import { EYE_U, hisFace, printV } from "./dummy-head.ts";
import { FACE_OVER_SKIN, PRINT_CELL, PRINT_CELLS, PRINT_TEXELS, printMap } from "./dummy-texture.ts";

/** A window this wide covers the eye at each of the atlas's pupils; a pupil alone is a texel or two. */
const EYE_US = [0.5 - EYE_U, 0.5 + EYE_U] as const;
const EYE_HALF_WINDOW = 4;
const EYE_ROW_SLACK = 3;
/** The eye is looked for from half way down to the mouth up to this many rows over the eye line: the brows, as dark, sit 4 over it. */
const UNDER_BROWS = 2;

/** The most (m) a feature of a picture may lie off where the paint has it. */
const OFF = 0.003;
/** The nose and the mouth are read this many texels either side of the middle, and a feature is looked for this far (m) either side of where the paint has it. */
const MIDDLE_HALF = 3;
const SOUGHT_WITHIN = 0.011;

/** How bright (0 to 1) row `row` of face `name`'s cell is over the texels from `from` up to `to`, as drawn on the skin it was taken with. */
function brightness(name: keyof typeof FACE, row: number, from: number, to: number): number {
  const px = printMap().image.data as Uint8Array;
  const skin = new THREE.Color(FACES[FACE[name]]!.skin);
  const drawn = new THREE.Color();
  let sum = 0;
  for (let x = from; x < to; x++) {
    drawn.fromArray(px, ((PRINT_CELL[name] * PRINT_TEXELS + row) * PRINT_TEXELS + x) * 4).multiplyScalar(1 / 255).convertSRGBToLinear().multiply(skin);
    sum += (drawn.r + drawn.g + drawn.b) / 3 / (to - from);
  }
  return sum;
}

/** The middle (m over the paint's origin) of the darkest three rows together that `dark` finds near `place`. */
function darkestNear(place: number, dark: (row: number) => number): number {
  const { metres, originV } = PAINT_LOOK;
  const heightOf = (row: number): number => ((row + 0.5) / PRINT_TEXELS - originV) * metres[1]!;
  const rows = Array.from({ length: PRINT_TEXELS - 2 }, (_, k) => k + 1).filter((row) => Math.abs(heightOf(row) - place) < SOUGHT_WITHIN);
  const three = (row: number): number => dark(row - 1) + dark(row) + dark(row + 1);
  return heightOf(rows.reduce((best, row) => (three(row) < three(best) ? row : best)));
}

describe("given the face pictures beside the face paint that takes their place near the eye", () => {
  const { eyeY, browY, nostrilY, mouthY } = PAINT_LOOK;
  const middle = PRINT_TEXELS / 2;
  for (const name of Object.keys(FACE) as (keyof typeof FACE)[]) {
    const atEyes = (row: number): number => [-1, 1].reduce((sum, side) => {
      const eye = Math.round((0.5 + side * EYE_U) * PRINT_TEXELS - 0.5);
      return sum + brightness(name, row, eye - EYE_HALF_WINDOW, eye + EYE_HALF_WINDOW + 1);
    }, 0);
    const atMiddle = (row: number): number => brightness(name, row, middle - MIDDLE_HALF, middle + MIDDLE_HALF);

    // mutation: sed -i 's/^    const row = bent(bends, y);/    const row = y;/' src/game/present/dummy-texture.ts
    it(`when the picture ${name} is read, then its darkest rows are where the paint has the eyes, the brows, the nostrils and the mouth, so no face jumps as one walks up to it`, () => {
      const places: [string, number, (row: number) => number][] = [["nostrils", nostrilY, atMiddle], ["mouth", mouthY, atMiddle]];
      if (name !== "CAP_MAN") places.push(["eyes", eyeY, atEyes], ["brows", browY, atEyes]);
      for (const [feature, place, dark] of places) expect(Math.abs(darkestNear(place, dark) - place), `${name}'s ${feature} off the paint's (m)`).toBeLessThan(OFF);
    });
  }
});

describe("given the print atlas", () => {
  it("when each face cell is read, then its darkest row at each eye, between the nose and the brows, lies on the head's eye line and its corners are clear", () => {
    const map = printMap();
    const px = map.image.data as Uint8Array;
    const n = PRINT_TEXELS;
    expect(map.image.height).toBe(n * PRINT_CELLS);
    expect(Object.keys(FACE).length).toBe(FACES.length);
    const eyeRow = printV(hisFace().eyes.print) * n;
    const noseRow = Math.round(printV(hisFace().tip.print) * n);
    const drawn = new THREE.Color();
    /** As drawn on the skin it was taken with, over white: a clear texel never reads as an eye. */
    const overWhite = (cell: number, skin: THREE.Color, x: number, y: number) => {
      const i = ((cell * n + y) * n + x) * 4;
      const alpha = px[i + 3]! / 255;
      drawn.setRGB(px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255, THREE.SRGBColorSpace).multiply(skin).multiplyScalar(1 / FACE_OVER_SKIN).convertLinearToSRGB();
      return 255 * (((drawn.r + drawn.g + drawn.b) / 3) * alpha + 1 - alpha);
    };
    for (const name of Object.keys(FACE) as (keyof typeof FACE)[]) {
      const cell = PRINT_CELL[name];
      const skin = new THREE.Color(FACES[FACE[name]]!.skin);
      for (const u of EYE_US) {
        const middle = Math.round(u * n - 0.5);
        let [darkest, darkestRow] = [Infinity, -1];
        for (let y = noseRow; y <= eyeRow + UNDER_BROWS; y++) {
          let sum = 0;
          for (let x = middle - EYE_HALF_WINDOW; x <= middle + EYE_HALF_WINDOW; x++) sum += overWhite(cell, skin, x, y);
          if (sum < darkest) [darkest, darkestRow] = [sum, y];
        }
        expect(Math.abs(darkestRow - eyeRow), `${name}'s eye at u ${u} is darkest on row ${darkestRow}, the head's eye line is ${eyeRow.toFixed(1)}`).toBeLessThanOrEqual(EYE_ROW_SLACK);
      }
      for (const [x, y] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]] as const) {
        expect(px[((cell * n + y) * n + x) * 4 + 3], `${name}'s corner (${x}, ${y}) is clear`).toBe(0);
      }
    }
  });
});
