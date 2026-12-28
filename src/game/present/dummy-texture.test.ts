import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FACE, FACES } from "./dummy-faces.ts";
import { EYE_U, EYES_AT, FACE_SPAN, LIP_AT } from "./dummy-head.ts";
import { FACE_OVER_SKIN, PRINT_CELL, PRINT_CELLS, PRINT_TEXELS, printMap } from "./dummy-texture.ts";

/** A window this wide covers the eye at each of the atlas's pupils; a pupil alone is a texel or two. */
const EYE_US = [0.5 - EYE_U, 0.5 + EYE_U] as const;
const EYE_HALF_WINDOW = 4;
const EYE_ROW_SLACK = 3;
/** The eye is looked for from half way down to the mouth up to this many rows over the eye line: the brows, as dark, sit 4 over it. */
const UNDER_BROWS = 2;

describe("given the print atlas", () => {
  it("when each face cell is read, then its darkest row at each eye, between the nose and the brows, lies on the head's eye line and its corners are clear", () => {
    const map = printMap();
    const px = map.image.data as Uint8Array;
    const n = PRINT_TEXELS;
    expect(map.image.height).toBe(n * PRINT_CELLS);
    expect(Object.keys(FACE).length).toBe(FACES.length);
    const eyeRow = (EYES_AT / FACE_SPAN) * n;
    const noseRow = Math.round(((EYES_AT + LIP_AT) / 2 / FACE_SPAN) * n);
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
