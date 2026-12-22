/**
 * What shows through each car style's lamps (`lib/lamp-cover.mjs`), no GL: per lamp, as built, open and stripped, the area (cm²) in its worst view.
 *
 *   node --disable-warning=ExperimentalWarning --import ./scripts/test-setup.mjs scripts/lamp-cover.mjs [--style police,pickup] [--least 0.1] [--dent rear]
 *
 * `--dent front|rear`: instead of the three poses, the car as built with that end pushed in `DENT` beside its right lamp.
 */
import { parseArgs } from "node:util";
import * as THREE from "three";
import { carPieces } from "./lib/drawn-shapes.mjs";
import { lampFaults } from "./lib/lamp-cover.mjs";
import { stubBrowser } from "../src/game/engine/engine-headless.test-util.ts";
import { CAR_STYLE_IDS } from "../src/game/vehicle/car-variants.ts";
import { DT } from "../src/game/vehicle/test-support.ts";

/** How far (m) the skin is pushed in, how far (m) inboard of the lamp's seat, and the steps a push may take to get there. */
const DENT = 0.05;
const BESIDE_LAMP = 0.15;
const PUSH_STEPS = 60;
/** The push: an impact this hard, then this much overlap (m) and closing speed (m/s) a step. */
const PUSH = { impulse: 22, overlap: 0.08, speed: 10 };

const { values } = parseArgs({ options: { style: { type: "string" }, least: { type: "string", default: "0.1" }, dent: { type: "string" } } });
stubBrowser();
const least = Number(values.least);

function farthestMoved(skin, rest) {
  let moved = 0;
  for (let i = 0; i < rest.length; i += 3) moved = Math.max(moved, (skin[i] - rest[i]) ** 2 + (skin[i + 1] - rest[i + 1]) ** 2 + (skin[i + 2] - rest[i + 2]) ** 2);
  return Math.sqrt(moved);
}

/** Pushes `car`'s `end` in beside its right lamp until the body's skin has moved `DENT`. */
function dentBeside(car, end) {
  const skin = car.body.geometry.getAttribute("position").array;
  const rest = skin.slice();
  const seat = car.lamps.find((lamp) => lamp.kind === (end === "front" ? "head" : "tail") && lamp.side === 1).seat.position;
  // At rest: the car's group is not driven here, so a moving car's masses would leave it behind.
  car.spawn(8, 12, 0);
  car.group.updateMatrixWorld(true);
  const hit = car.group.localToWorld(new THREE.Vector3(seat.x - BESIDE_LAMP, seat.y, seat.z));
  const inward = car.forward.clone().multiplyScalar(end === "front" ? -1 : 1);
  car.applyImpact(hit, inward, PUSH.impulse, PUSH.impulse);
  let steps = 0;
  for (; steps < PUSH_STEPS && farthestMoved(skin, rest) < DENT; steps++) {
    car.deform.notifyContact();
    car.deform.feedOverlap(hit, inward, PUSH.overlap, PUSH.speed, DT);
    car.deform.stepStructure(DT);
    car.syncPose(DT);
    car.stepBreakage(DT);
    car.updateSkin();
  }
  console.log(`  dented ${(farthestMoved(skin, rest) * 100).toFixed(1)} cm in ${steps} steps`);
}

function report(title, pieces) {
  const lampTriangles = pieces.reduce((sum, { lamp, geometry }) => sum + (lamp ? geometry.index.count / 3 : 0), 0);
  console.log(`== ${title}: ${lampTriangles} lamp triangles`);
  for (const { name, faults } of lampFaults(pieces)) {
    const shown = Object.entries(faults).filter(([, { cm2 }]) => cm2 >= least);
    console.log(`  ${name.padEnd(16)}${shown.length === 0 ? "clean" : shown.map(([fault, { cm2, at, view }]) => `${fault} ${cm2.toFixed(2)} @${at.join(",")} view ${view.join("/")}`).join(" | ")}`);
  }
}

for (const id of values.style?.split(",") ?? CAR_STYLE_IDS) {
  if (values.dent) report(`${id} dented ${values.dent}`, carPieces(id, null, true, (car) => dentBeside(car, values.dent)));
  else for (const pose of [null, "open", "stripped"]) report(`${id} ${pose ?? "built"}`, carPieces(id, pose, true));
}
