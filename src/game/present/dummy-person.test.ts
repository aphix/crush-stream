import { describe, expect, it } from "vitest";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { dressRow } from "./dummy-dress.ts";
import { writePerson } from "./dummy-person.ts";
import { BONES_ATTRIBUTE, FACE_AT, KINDS_ATTRIBUTE, LEFT_ARM, PERSON_AT, PRINT_ATTRIBUTE, RIGHT_ARM, ROLE, ROW_TEXELS } from "./dummy-rig.ts";
import { dummyGeometry } from "./dummy-skin.ts";

/** An arm's forearm is the part after its upper arm. */
const [LEFT_FOREARM, RIGHT_FOREARM] = [LEFT_ARM + 1, RIGHT_ARM + 1];
/** The elbow bends at 1.07 m on the resting arm, its blend 5 cm either way. */
const ELBOW_TOP = 1.13;

describe("given the body every person is drawn on", () => {
  // mutation: sed -i 's/NO_PRINT\[2\], -fit.elbowWeight\[i\]!\];/NO_PRINT[2], y < 1.16 ? -1 : 0];/' src/game/present/dummy-skin.ts
  it("when a cast or a bandage goes on, then it is on the two forearms under the elbow, by as much as each point rides the forearm, and on no trousers, shirt or hip beside them", () => {
    const geometry = dummyGeometry();
    const [print, bones, kinds, rest] = [PRINT_ATTRIBUTE, BONES_ATTRIBUTE, KINDS_ATTRIBUTE, "position"].map((name) => geometry.getAttribute(name));
    const wrapped = { left: 0, right: 0 };
    let astray = 0;
    for (let v = 0; v < rest!.count; v++) {
      const share = Math.max(0, -print!.getW(v));
      if (share === 0) continue;
      const forearm = rest!.getX(v) < 0 ? LEFT_FOREARM : RIGHT_FOREARM;
      const [first, second, onSecond] = [bones!.getX(v), bones!.getY(v), bones!.getZ(v)];
      const rides = (first === forearm ? 1 - onSecond : 0) + (second === forearm ? onSecond : 0);
      const role = kinds!.getX(v);
      if (v >= BODY_VERTICES || Math.abs(rides - share) > 1e-6 || rest!.getY(v) > ELBOW_TOP || (role !== ROLE.SKIN && role !== ROLE.ARM)) astray++;
      wrapped[forearm === LEFT_FOREARM ? "left" : "right"]++;
    }
    expect(astray, "points a wrap would colour off the forearm").toBe(0);
    expect(wrapped.left, "points on the -x forearm").toBeGreaterThan(100);
    expect(wrapped.right, "points on the +x forearm").toBeGreaterThan(100);
  });
});

/** The age bands of a marks word: 6 to 11 years, and 65 to 74. */
const CHILD = (1 ^ 3) << 11;
const OLD = (5 ^ 3) << 11;
const PEOPLE = 400;

describe("given four hundred people's look numbers", () => {
  /** The face texels and the years of person \`who\`. */
  function faceOf(who: number, woman: boolean, marks = 0): { brow: number; beard: number; eyes: string; freckles: number; makeup: number; years: number } {
    const look: DriverLook = { woman, shirt: 0, pants: 0, hair: 0x5a3a22, hat: null, mustache: false, who, marks };
    const row = new Float32Array(ROW_TEXELS * 4);
    dressRow(row, 0, false, look);
    writePerson(row, 0, look);
    const at = FACE_AT * 4;
    return { brow: row[at]!, beard: row[at + 3]!, eyes: row.slice(at + 4, at + 7).join(), freckles: row[at + 7]!, makeup: row[at + 11]!, years: row[PERSON_AT * 4 + 2]! };
  }
  const everyone = Array.from({ length: PEOPLE }, (_, who) => ({ man: faceOf(who, false), woman: faceOf(who, true), child: faceOf(who, false, CHILD), girl: faceOf(who, true, CHILD), old: faceOf(who, false, OLD) }));

  // mutation: sed -i 's/rows\[face + 3\] = look.woman || !grown ? 0 : stubbleOf(who);/rows[face + 3] = stubbleOf(who);/' src/game/present/dummy-person.ts
  it("when their faces are drawn, then only grown men have beards and only grown women make-up, while eyes, brows and freckles differ, and an old man's years are his band's", () => {
    expect(everyone.filter((one) => one.man.beard > 0).length, "bearded men").toBeGreaterThan(PEOPLE / 4);
    expect(everyone.filter((one) => one.woman.makeup > 0).length, "made-up women").toBeGreaterThan(PEOPLE / 4);
    expect(everyone.filter((one) => one.woman.beard > 0 || one.man.makeup > 0 || one.child.beard > 0 || one.girl.makeup > 0), "beards on women or children, make-up on men or girls").toHaveLength(0);
    expect(new Set(everyone.map((one) => one.man.eyes)).size, "eye colours").toBeGreaterThanOrEqual(5);
    expect(new Set(everyone.map((one) => one.man.brow)).size, "brow weights").toBeGreaterThan(PEOPLE / 2);
    expect(everyone.filter((one) => one.man.freckles > 0).length, "freckled").toBeGreaterThan(PEOPLE / 8);
    expect(everyone.filter((one) => one.old.years < 65 || one.old.years >= 75), "old men out of their band").toHaveLength(0);
  });
});
