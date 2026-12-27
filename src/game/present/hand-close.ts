import type * as THREE from "three";
import { hypot2 } from "../kernel/physics-core.js";
import { PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import { FINGER_REST_BEND, restFits } from "./dummy-fit.ts";
import { BUILD } from "./dummy-rig.ts";

/**
 * The hand that holds something closes round it: its fingers bend round the thing's radius (`HeldItem.round`) in place of their loose curl, and skin that would be inside it lies on it.
 * One rule for the shader (`closeHandGlsl`) and for the CPU's twin of it (`closeHand`).
 */

/** The hand that holds things is this part (`PARTS`), and the fourth float of its place in the pose row says how closed it is (`DummyMesh.closeHand`). */
export const HOLDING = 5;
export const CLOSED_AT = 2 * HOLDING;
/** Half a finger's thickness (m); and a fist is never smaller inside than this radius (m), or its fingertips would come out of the palm. */
const HALF_FINGER = 0.0135;
const LEAST_FIST = 0.0175;

const { man, woman, portly } = restFits();
const KNUCKLES = { man: man.knuckle, woman: woman.knuckle, portly: portly.knuckle } as const;

/** Rest point `v` (m) of the holding hand of a body of build `flags`, closed round `round` m, in place. */
export function closeHand(v: THREE.Vector3, flags: number, round: number): void {
  const knuckle = (flags & BUILD.WOMAN) !== 0 ? KNUCKLES.woman : (flags & BUILD.PORTLY) !== 0 ? KNUCKLES.portly : KNUCKLES.man;
  // The finger straight again: how high, and how far out from its middle line.
  let y = v.y;
  let out = v.x - knuckle[0];
  if (v.y < knuckle[1]) {
    const across = out + FINGER_REST_BEND;
    const down = knuckle[1] - v.y;
    y = knuckle[1] - Math.atan2(down, across) * FINGER_REST_BEND;
    out = hypot2(across, down) - FINGER_REST_BEND;
  }
  const bend = Math.max(round, LEAST_FIST) + HALF_FINGER;
  const angle = Math.max(0, (PALM_UP - y) / bend);
  v.x = knuckle[0] - bend + (bend + out) * Math.cos(angle);
  v.y = Math.max(y, PALM_UP) - (bend + out) * Math.sin(angle);
  const fromX = v.x - (PALM_OUT - Math.max(round, LEAST_FIST));
  const fromY = v.y - PALM_UP;
  const from = hypot2(fromX, fromY);
  if (from >= round || from === 0) return;
  v.x += fromX * (round / from - 1);
  v.y += fromY * (round / from - 1);
}

const float = (value: number): string => value.toFixed(6);
const point = (at: readonly [number, number]): string => `vec2(${at.map(float).join(", ")})`;

/** `closeHand` for a vertex shader, the normal turned with the fingers. */
export const closeHandGlsl = (): string => /* glsl */ `
void dollCloseHand(inout vec3 p, inout vec3 n, int flags, float round) {
  vec2 knuckle = (flags & ${BUILD.WOMAN}) != 0 ? ${point(KNUCKLES.woman)} : ((flags & ${BUILD.PORTLY}) != 0 ? ${point(KNUCKLES.portly)} : ${point(KNUCKLES.man)});
  float y = p.y;
  float away = p.x - knuckle.x;
  float curled = 0.0;
  if (p.y < knuckle.y) {
    vec2 across = vec2(away + ${float(FINGER_REST_BEND)}, knuckle.y - p.y);
    curled = atan(across.y, across.x);
    y = knuckle.y - curled * ${float(FINGER_REST_BEND)};
    away = length(across) - ${float(FINGER_REST_BEND)};
  }
  float bend = max(round, ${float(LEAST_FIST)}) + ${float(HALF_FINGER)};
  float angle = max(0.0, (${float(PALM_UP)} - y) / bend);
  p.xy = vec2(knuckle.x - bend + (bend + away) * cos(angle), max(y, ${float(PALM_UP)}) - (bend + away) * sin(angle));
  vec2 from = p.xy - vec2(${float(PALM_OUT)} - max(round, ${float(LEAST_FIST)}), ${float(PALM_UP)});
  float gap = length(from);
  if (gap < round && gap > 0.0) p.xy += from * (round / gap - 1.0);
  float turned = angle - curled;
  n.xy = vec2(n.x * cos(turned) + n.y * sin(turned), n.y * cos(turned) - n.x * sin(turned));
}`;
