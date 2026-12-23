import { describe, expect, it } from "vitest";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { NeckWear } from "./dummy-neck-wear.test-util.ts";
import { figureAs, figureIn, type Figure, type PoseName } from "./dummy-posed.test-util.ts";
import { ROLE } from "./dummy-rig.ts";
import { dummyGeometry } from "./dummy-skin.ts";

const MAN: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const WOMAN: DriverLook = { ...MAN, woman: true };
const HAIR = [ROLE.HAIR, ROLE.LOCKS];
const COLLAR = [ROLE.COLLAR, ROLE.TIE];

/** The skin (cm²) that `look`'s wear of `roles` hides at rest and eight eyes round it see out through it, over the figures `posed` makes one after another. */
function skinOutOf(cop: boolean, look: DriverLook, roles: readonly number[], posed: readonly (() => Figure)[]): number {
  const wear = new NeckWear(figureIn("rest", cop, look), dummyGeometry().index!.array, roles);
  expect(wear.hides, "triangles of skin it hides at rest").toBeGreaterThan(0);
  return posed.reduce((sum, make) => sum + wear.skinOut(make()).allCm2, 0);
}

/** `look` in each of `poses`. */
const inPoses = (cop: boolean, look: DriverLook, poses: readonly PoseName[]) => poses.map((pose) => () => figureIn(pose, cop, look));

describe("given a woman's long hair", () => {
  const TURNED: readonly PoseName[] = ["head-left", "head-right", "head-down", "hit-arm", "cuffed"];

  it("when she turns and bows her head, then her neck is out through it by under 40 cm² over five poses and eight eyes (68 with all of it riding her head)", () => {
    const look = { ...WOMAN, outfit: OUTFIT.TOP };
    expect(skinOutOf(false, look, HAIR, inPoses(false, look, TURNED)), "neck out through her hair (cm²)").toBeLessThan(40);
  });
});

describe("given people in collars", () => {
  const BOWED: readonly PoseName[] = ["head-down", "cuffed", "kneel"];
  /** Each one's bound (cm²): over three poses and eight eyes, with a collar that stayed on the torso it was 136, 29, 153 and 27. */
  const COLLARED = [
    ["man in a suit", false, { ...MAN, outfit: OUTFIT.SUIT }, 60],
    ["president", false, VIP_LOOK, 12],
    ["policeman", true, COP_LOOK, 45],
    ["policewoman", true, { ...COP_LOOK, woman: true }, 5],
  ] as const;

  it("when they bow their heads, then the neck stays inside the collar, but for the bound of each", () => {
    for (const [name, cop, look, cm2] of COLLARED) expect(skinOutOf(cop, look, COLLAR, inPoses(cop, look, BOWED)), `${name}: neck out through the collar (cm²)`).toBeLessThan(cm2);
  });

  it("when a woman in a suit looks up over her shoulder, then her skin stays under her shirt front (14 cm² out with it bent as the neck is)", () => {
    const look = { ...WOMAN, outfit: OUTFIT.SUIT };
    const overShoulder = () => figureAs({ gazed: true, gazeYaw: -Math.PI / 2, gazePitch: -Math.PI / 4 }, false, look);
    expect(skinOutOf(false, look, COLLAR, [overShoulder]), "skin out over her shirt front (cm²)").toBeLessThan(3);
  });
});
