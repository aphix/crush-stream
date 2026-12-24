import * as THREE from "three";
import { runWall, type WallApproach } from "../contact/crash-scenarios.test-util.ts";
import { DeformableCar } from "./car.ts";
import type { CarStyleId } from "./car-variants.ts";
import { paint } from "./test-support.ts";

/** One drive into a wall: which end, how fast, and the share of the car's width on it. */
export interface Hit {
  approach: WallApproach;
  kph: number;
  overlap: number;
}

/** A light hit crushes 5 to 11 cm, a hard one 13 to 18; the monster's flank takes `MONSTER_SIDE_KPH` for that. */
export const FIT_HITS = {
  "front light": { approach: "front", kph: 10, overlap: 1 },
  "front hard": { approach: "front", kph: 20, overlap: 1 },
  "corner light": { approach: "front", kph: 10, overlap: 0.4 },
  "corner hard": { approach: "front", kph: 20, overlap: 0.4 },
  "rear light": { approach: "rear", kph: 10, overlap: 1 },
  "rear hard": { approach: "rear", kph: 22, overlap: 1 },
  "side light": { approach: "side", kph: 12, overlap: 1 },
  "side hard": { approach: "side", kph: 22, overlap: 1 },
} as const satisfies Record<string, Hit>;
const MONSTER_SIDE_KPH = 40;

export type FitHit = keyof typeof FIT_HITS;
export type FitState = "built" | "open" | FitHit | "beaten" | "torn";
/** As built, with its doors and lids open, after each hit, after several in a row, and with its bumpers, lids, doors and light bar torn off after a light one at each end. */
export const FIT_STATES: readonly FitState[] = ["built", "open", ...(Object.keys(FIT_HITS) as FitHit[]), "beaten", "torn"];
/** What a derby gives a car one after another: its nose, a corner, its nose again, a flank. A bumper hangs only after some of these. */
const BEATEN: readonly FitHit[] = ["front hard", "corner hard", "front light", "side light"];

/** What a car is read in: one of the states, or `staged`, a row's own way of denting it. */
export type ReadState = FitState | "staged";

/** A `style` car in `state`, its skin not yet laid for a frame: `car` as built, or a new one in no class. */
export function carInFitState(style: CarStyleId, state: FitState, car = new DeformableCar(paint(), new THREE.Scene(), null, style)): DeformableCar {
  if (state === "built") return car;
  if (state === "open") {
    car.showPose("open");
    return car;
  }
  if (state !== "torn") {
    for (const hit of state === "beaten" ? BEATEN : [state]) {
      const { approach, kph, overlap } = FIT_HITS[hit];
      runWall(style === "monster" && hit === "side hard" ? MONSTER_SIDE_KPH : kph, overlap, approach, { car });
    }
    return car;
  }
  for (const { approach, kph, overlap } of [FIT_HITS["corner light"], FIT_HITS["rear light"]]) runWall(kph, overlap, approach, { car });
  // A torn door drops its mirror itself, and a peeled panel is a sheet of the body itself.
  for (const part of car["parts"]) if (!part.mirror && part.region === null) car["detachPart"](part, 0, new THREE.Vector3());
  return car;
}
