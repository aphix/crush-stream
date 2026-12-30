import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { STOOP_SEAT_HEIGHT } from "../world/openworld/interior-kinds.ts";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { COP_LOOK, GUARD_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { KINDS_ATTRIBUTE, ROLE } from "./dummy-rig.ts";
import { figureAs, figureIn, posedOf, stoopUnderSitter, type Figure } from "./dummy-posed.test-util.ts";

const TEE: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const LOOKS = [
  ["man tee", false, TEE],
  ["man long sleeve", false, { ...TEE, outfit: OUTFIT.LONG_SLEEVE }],
  ["man suit", false, { ...TEE, outfit: OUTFIT.SUIT }],
  ["portly suit", false, VIP_LOOK],
  ["cop", true, COP_LOOK],
  ["guard", false, GUARD_LOOK],
  ["woman", false, { ...TEE, woman: true }],
] as const;
const TROUSERED = LOOKS.filter(([name]) => name !== "woman");

/** Heights (m) a trouser hem's drawn vertices are read at: under the knee, so the leg's own trousers and the shirt's skirt are not the rim. */
const RIM_BELOW = 0.13;
const MM = 1000;
/** A sole's lowest point may stand this far (mm) either way of the floor at rest. */
const REST_TOLERANCE_MM = 2;
/** The rim of a hem stands at least this far (mm) over the lowest point of its own foot in every bent-ankle pose (measured at least 12 once the hem follows the foot). */
const RIM_OVER_SOLE_MM = 5;

/** The lowest drawn shoe or sole vertex of each foot, and of each hem's rim: `foot` / `rim` by side (x < 0 first). */
function feetOf(figure: Figure): { foot: number[]; rim: number[] } {
  const kinds = figure.mesh.geometry.getAttribute(KINDS_ATTRIBUTE).array;
  const posed = posedOf(figure);
  const [foot, rim] = [[Infinity, Infinity], [Infinity, Infinity]];
  for (let v = 0; v < posed.drawn.length; v++) {
    if (posed.drawn[v] === 0) continue;
    const side = posed.hung[v * 3]! < 0 ? 0 : 1;
    const y = posed.position[v * 3 + 1]!;
    const role = kinds[v * 4]!;
    if (role === ROLE.SHOE || role === ROLE.SOLE) foot[side] = Math.min(foot[side]!, y);
    else if (role === ROLE.LEGS && posed.hung[v * 3 + 1]! < RIM_BELOW) rim[side] = Math.min(rim[side]!, y);
  }
  return { foot, rim };
}

describe("given every look standing at rest", () => {
  it("when each foot's lowest drawn shoe or sole vertex is read, then it stands on the floor, within 2 mm either way", () => {
    for (const [name, cop, look] of LOOKS) {
      const { foot } = feetOf(figureIn("rest", cop, look));
      for (const [side, low] of foot.entries()) expect(Math.abs(low * MM), `${name}, foot ${side}: lowest shoe point against y = 0 (mm)`).toBeLessThanOrEqual(REST_TOLERANCE_MM);
    }
  });
});

/** The foot's skin under this height (m) is what a shoe goes round, looked at from above in this many directions; a shoe's outline stands this far (m) off it at most. */
const FOOT_UNDER = 0.08;
const DIRECTIONS = 72;
const SHOE_OFF_FOOT = 0.025;

/** How far (m) `figure`'s left shoe stands off the foot in it at the farthest, both seen from above. */
function shoeOffFoot(figure: Figure): number {
  const { position, drawn } = posedOf(figure);
  const kinds = figure.mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
  const low = Array.from(drawn, (_, v) => v).filter((v) => position[v * 3]! > 0 && position[v * 3 + 1]! < FOOT_UNDER);
  const foot = low.filter((v) => v < BODY_VERTICES);
  const shoe = low.filter((v) => v >= BODY_VERTICES && drawn[v] === 1 && (kinds.getX(v) === ROLE.SHOE || kinds.getX(v) === ROLE.SOLE));
  let most = 0;
  for (let k = 0; k < DIRECTIONS; k++) {
    const [x, z] = [Math.cos((2 * Math.PI * k) / DIRECTIONS), Math.sin((2 * Math.PI * k) / DIRECTIONS)];
    const reach = (vertices: readonly number[]): number => vertices.reduce((far, v) => Math.max(far, position[v * 3]! * x + position[v * 3 + 2]! * z), -Infinity);
    most = Math.max(most, reach(shoe) - reach(foot));
  }
  return most;
}

describe("given the men's shoes, seen from above", () => {
  // mutation: sed -i 's/if (fitting.centred) return wrappedRing(/if (false) return wrappedRing(/' src/game/present/dummy-garments.ts
  it("when each is held against the foot in it, then it stands off it by 25 mm at most: where each corner was pulled out until the foot was in, a toe's ran out in a spike 43 mm off", () => {
    for (const [name, look] of [["sneaker", TEE], ["dress shoe", { ...TEE, outfit: OUTFIT.SUIT }]] as const) expect(shoeOffFoot(figureIn("rest", false, look)), `${name}: off the foot (m)`).toBeLessThan(SHOE_OFF_FOOT);
  });
});

describe("given a trousered figure whose ankle is bent against its shin", () => {
  const onStoop = { surface: STOOP_SEAT_HEIGHT, stoops: stoopUnderSitter(), left: 1 };
  const poses: readonly [string, (cop: boolean, look: DriverLook) => Figure][] = [
    ["kneel", (cop, look) => figureIn("kneel", cop, look)],
    ["car-in-seat", (cop, look) => figureIn("car-in-seat", cop, look)],
    ["run toe-off", (cop, look) => figureAs({ speed: 3.5, stride: Math.PI / 2 }, cop, look)],
    ...[0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((clock): [string, (cop: boolean, look: DriverLook) => Figure] => [`sit down ${clock} s`, (cop, look) => figureAs({ ...onStoop, activity: ACTIVITY.sitDown, clock }, cop, look)]),
    ...[0.1, 0.4, 0.7].map((clock): [string, (cop: boolean, look: DriverLook) => Figure] => [`stand up ${clock} s`, (cop, look) => figureAs({ ...onStoop, activity: ACTIVITY.standUp, clock }, cop, look)]),
  ];

  it("when each hem's rim is read against its own foot's lowest vertex, then it stays above it in a kneel, a car seat, a run's toe-off and sitting down and standing up", () => {
    for (const [name, cop, look] of TROUSERED) {
      for (const [pose, build] of poses) {
        const { foot, rim } = feetOf(build(cop, look));
        for (const side of [0, 1]) expect((rim[side]! - foot[side]!) * MM, `${name}, ${pose}, foot ${side}: rim over the lowest foot point (mm)`).toBeGreaterThanOrEqual(RIM_OVER_SOLE_MM);
      }
    }
  });

  it("when the rim is read at rest, then it stands 95 to 110 mm over the floor: the standing cuff still covers the ankle above the shoe's collar", () => {
    for (const [name, cop, look] of TROUSERED) {
      const { rim } = feetOf(figureIn("rest", cop, look));
      for (const low of rim) expect(low * MM, `${name}: the rim's height at rest (mm)`).toBeGreaterThanOrEqual(95);
      for (const low of rim) expect(low * MM, `${name}: the rim's height at rest (mm)`).toBeLessThanOrEqual(110);
    }
  });
});
