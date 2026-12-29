import { describe, expect, it } from "vitest";
import { OUTFIT, type DriverLook } from "./driver-look.ts";
import { VIP_LOOK } from "./dummy-dress.ts";
import { BUILD, KINDS_ATTRIBUTE, ROLE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE, SUITED } from "./dummy-rig.ts";
import { dummyGeometry } from "./dummy-skin.ts";
import { layersThrough, suitedIn } from "./dummy-suit-layers.test-util.ts";

const SUIT: DriverLook = { woman: false, shirt: 0x262a35, pants: 0x262a35, hair: 0x3a2618, hat: null, mustache: false, outfit: OUTFIT.SUIT };
/** The crowd's marks of the lightest and weakest and of the heaviest and strongest. */
const [LIGHT, HEAVY] = [8 | (8 << 4), 7 | (7 << 4)];
const SUITED_PEOPLE = {
  "a man": SUIT,
  "a slight man": { ...SUIT, marks: LIGHT },
  "a heavy man": { ...SUIT, marks: HEAVY },
  "a woman": { ...SUIT, woman: true },
  "a heavy woman": { ...SUIT, woman: true, marks: HEAVY },
  "the president": VIP_LOOK,
} as const;
const POSES = ["rest", "walk-a", "run-b", "sit", "arms-up", "head-left", "head-right", "head-up", "head-down", "phone", "thrown"] as const;
/** What eight eyes together may see of one layer through the next (cm²), about two an eye; of the shirt through the tie, one at most. */
const ALLOWED = 17;

describe("given people in suits", () => {
  // mutation: sed -i 's/for (const \[i, by\] of raised.entries()) offs\[i\]! += by;/void raised;/' src/game/present/dummy-clear.ts
  it("when they stand, walk, run, sit, raise their arms, turn and tip their heads and are thrown, then eight eyes see no shirt through the blazer, no neck through a collar, no blazer through the shirt and no shirt through the tie", () => {
    const faults: string[] = [];
    let shirt = 0;
    for (const [who, look] of Object.entries(SUITED_PEOPLE)) {
      for (const pose of POSES) {
        const seen = layersThrough(suitedIn(pose, look));
        shirt += seen.shirt;
        for (const what of ["shirtOut", "skinOut", "clothOut", "tieUnder"] as const) if (seen[what] > (what === "tieUnder" ? 1 : ALLOWED)) faults.push(`${who}, ${pose}: ${what} ${seen[what].toFixed(0)} cm²`);
      }
    }
    expect(shirt, "control: the shirt the eyes see (cm²)").toBeGreaterThan(20000);
    expect(faults.join("\n"), "layers out of order").toBe("");
  });
});

describe("given the suit on each build", () => {
  // mutation: sed -i 's/: \[aim\[0\], -aim\[1\], aim\[2\]\]);/: aim);/' src/game/present/dummy-lapel.ts
  it("when its shells are read, then the blazer's own cloth goes in one piece from the button up both sides of the shirt and round the nape, and the shirt's collar rises over it all the way round", () => {
    const geometry = dummyGeometry();
    const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
    for (const [build, shape] of [[BUILD.MAN, "position"], [BUILD.WOMAN, SHAPE_WOMAN_ATTRIBUTE], [BUILD.PORTLY, SHAPE_PORTLY_ATTRIBUTE]] as const) {
      const at = geometry.getAttribute(shape);
      // The highest each reaches in each eighth of a turn round the neck, front first.
      const tops = { [ROLE.SHIRT]: new Array<number>(8).fill(0), [ROLE.COLLAR]: new Array<number>(8).fill(0) };
      const lowest = { left: Infinity, right: Infinity };
      for (let v = 0; v < kinds.count; v++) {
        const role = kinds.getX(v);
        const [x, y, z] = [at.getX(v), at.getY(v), at.getZ(v)];
        if ((kinds.getY(v) & SUITED) === 0 || (kinds.getY(v) & build) === 0 || (role !== ROLE.SHIRT && role !== ROLE.COLLAR) || y < 1.06) continue;
        const eighth = Math.round((Math.atan2(x, z + 0.05) / (2 * Math.PI)) * 8 + 8) % 8;
        tops[role]![eighth] = Math.max(tops[role]![eighth]!, y);
        if (role === ROLE.SHIRT && z > 0 && x > 0) lowest.left = Math.min(lowest.left, y);
        if (role === ROLE.SHIRT && z > 0 && x < 0) lowest.right = Math.min(lowest.right, y);
      }
      expect(Math.max(lowest.left, lowest.right), `build ${build}: both lapels start at the button`).toBeLessThan(1.11);
      for (let eighth = 0; eighth < 8; eighth++) {
        const [blazer, shirt] = [tops[ROLE.SHIRT]![eighth]!, tops[ROLE.COLLAR]![eighth]!];
        if (eighth !== 0) expect(blazer, `build ${build}, eighth ${eighth}: the blazer's collar`).toBeGreaterThan(1.38);
        expect(shirt, `build ${build}, eighth ${eighth}: the shirt's collar over it`).toBeGreaterThan(blazer);
      }
    }
  });
});
