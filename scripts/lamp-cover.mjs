/**
 * What shows through each car style's lamps (`lib/lamp-cover.mjs`), no GL: per lamp, as built, open and stripped, the area (cm²) in its worst view.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/lamp-cover.mjs [--style police,pickup] [--least 0.1] [--dent rear]
 *
 * `--dent front|rear`: instead of the three poses, the car as built with that end pushed in `DENT` beside its right lamp.
 */
import { parseArgs } from "node:util";
import { dentBeside } from "./lib/dent-beside.mjs";
import { carPieces } from "./lib/drawn-shapes.mjs";
import { lampFaults, lampTriangles } from "./lib/lamp-cover.mjs";
import { stubBrowser } from "../src/game/engine/engine-headless.test-util.ts";
import { CAR_STYLE_IDS } from "../src/game/vehicle/car-variants.ts";

const { values } = parseArgs({ options: { style: { type: "string" }, least: { type: "string", default: "0.1" }, dent: { type: "string" } } });
stubBrowser();
const least = Number(values.least);

function dent(car, end) {
  const { moved, steps } = dentBeside(car, end);
  console.log(`  dented ${(moved * 100).toFixed(1)} cm in ${steps} steps`);
}

function report(title, pieces) {
  console.log(`== ${title}: ${lampTriangles(pieces).reduce((sum, { triangles }) => sum + triangles.length / 9, 0)} lamp triangles`);
  for (const { name, faults } of lampFaults(pieces)) {
    const shown = Object.entries(faults).filter(([, { cm2 }]) => cm2 >= least);
    console.log(`  ${name.padEnd(16)}${shown.length === 0 ? "clean" : shown.map(([fault, { cm2, at, view }]) => `${fault} ${cm2.toFixed(2)} @${at.join(",")} view ${view.join("/")}`).join(" | ")}`);
  }
}

for (const id of values.style?.split(",") ?? CAR_STYLE_IDS) {
  if (values.dent) report(`${id} dented ${values.dent}`, carPieces(id, null, true, (car) => dent(car, values.dent)));
  else for (const pose of [null, "open", "stripped"]) report(`${id} ${pose ?? "built"}`, carPieces(id, pose, true));
}
