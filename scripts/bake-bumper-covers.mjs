/**
 * Fits every style's drawn bumper covers over its drawn skin (`bumper-fit.test-util.ts`) and writes their points to `src/game/vehicle/bumper-covers.ts`, which the game reads.
 * Run it after a change to a style's profile, arches, lids or bumpers: `bumper-covers.test.ts` fails until the file holds what the fit gives.
 * Neither it nor the fit reads that file, so a missing or stale one never stops it.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/bake-bumper-covers.mjs
 */
import { writeFileSync } from "node:fs";
import { fitCover } from "../src/game/vehicle/bumper-fit.test-util.ts";
import { CAR_STYLES, CAR_STYLE_IDS } from "../src/game/vehicle/car-variants.ts";

const UNITS = 1e4;
const began = performance.now();
const lines = CAR_STYLE_IDS.map((id) => {
  const ends = [true, false].map((front) => {
    const { rows, points } = fitCover(front, CAR_STYLES[id]);
    if (!points.every(Number.isFinite)) throw new Error(`${id} ${front ? "front" : "rear"}: the fit left a point that is no number`);
    return `    ${front ? "front" : "rear"}: { rows: ${rows}, points: [${points.map((v) => Math.round(v * UNITS)).join(", ")}] },`;
  });
  return `  ${id}: {\n${ends.join("\n")}\n  },`;
});
writeFileSync(
  new URL("../src/game/vehicle/bumper-covers.ts", import.meta.url),
  `// Written by scripts/bake-bumper-covers.mjs: do not edit by hand.
import type { CarStyleId } from "./car-variants.ts";

/** A drawn bumper cover's right half: rings from the middle out, each \`rows\` points from the top, [|x|, y, out from the car's middle] in tenths of a millimetre (car frame). */
interface BakedCover {
  rows: number;
  points: readonly number[];
}

export const BUMPER_COVERS: Readonly<Record<CarStyleId, { front: BakedCover; rear: BakedCover }>> = {
${lines.join("\n")}
};
`,
);
console.log(`baked ${lines.length} styles in ${Math.round(performance.now() - began)} ms`);
process.exit(0);
