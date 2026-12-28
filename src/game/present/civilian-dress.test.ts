import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { LOOK, POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { ATTIRE } from "./civilian-art-constants.ts";
import { dressOfLook, dressOfPerson, isPoliceLook, skinOfLook } from "./civilian-dress.ts";
import { GREY_HAIRS, OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK } from "./dummy-dress.ts";
import { FACE } from "./dummy-faces.ts";

const LOOKS = 2000;
const LOOK_STEP = 0x9e3779b1;
const CONSECUTIVE_LOOKS = 64;
const blankLook = (): DriverLook => ({ woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false });
const looks = Array.from({ length: LOOKS }, (_, index) => Math.imul(index + 1, LOOK_STEP) >>> 0);

/** Look `look` dressed: the person and the attire it drew. */
function dressed(look: number): { person: DriverLook; attire: number } {
  const person = blankLook();
  return { person, attire: dressOfLook(look, person) };
}

describe("given two thousand crowd looks", () => {
  const everyone = looks.map(dressed);

  it("when they are dressed, then every attire of the city's wardrobe is worn", () => {
    const worn = [...new Set(everyone.map((one) => one.attire))].sort();
    expect(firstMismatch(worn, Object.values(ATTIRE).sort()), "attires worn").toBeUndefined();
  });

  it("when they are dressed, then both builds, caps, shades and moustaches appear", () => {
    expect(everyone.some((one) => one.person.woman), "a woman").toBe(true);
    expect(everyone.some((one) => !one.person.woman), "a man").toBe(true);
    expect(everyone.some((one) => one.person.hat !== null), "a cap").toBe(true);
    expect(everyone.some((one) => one.person.shades === true), "shades").toBe(true);
    expect(everyone.some((one) => one.person.mustache), "a moustache").toBe(true);
  });

  it("when they are dressed, then a suit's trousers match its jacket and a woman's moustache never grows", () => {
    const suited = everyone.filter((one) => one.attire === ATTIRE.SUIT);
    expect(suited.length, "suits worn").toBeGreaterThan(0);
    for (const one of suited) expect(one.person.pants, "suit trousers").toBe(one.person.shirt);
    expect(everyone.filter((one) => one.person.woman && one.person.mustache), "women with a moustache").toHaveLength(0);
    expect(everyone.some((one) => one.person.outfit === OUTFIT.SUIT), "a suit outfit").toBe(true);
  });

  it("when a look's woman bit is set or clear, then she is drawn a woman or he a man, whatever else the word holds", () => {
    const wrong = looks.filter((look) => dressed(look).person.woman !== (((look >>> LOOK.womanShift) & 1) === 1));
    expect(wrong, "looks drawn against their woman bit").toHaveLength(0);
    const womanBit = 1 << LOOK.womanShift;
    for (const look of looks.slice(0, 50)) {
      expect(dressed(look | womanBit).person.woman, "bit set").toBe(true);
      expect(dressed(look & ~womanBit).person.woman, "bit clear").toBe(false);
    }
  });

  it("when a look is dressed twice, then it is dressed the same", () => {
    const again = dressed(looks[7]!);
    expect(again.attire, "attire").toBe(everyone[7]!.attire);
    expect(again.person.shirt, "shirt").toBe(everyone[7]!.person.shirt);
    expect(again.person.hair, "hair").toBe(everyone[7]!.person.hair);
    expect(again.person.face, "face").toBe(everyone[7]!.person.face);
    expect(skinOfLook(again.person), "skin").toBe(skinOfLook(everyone[7]!.person));
  });
});

describe("given two thousand crowd looks at every age", () => {
  const at = (look: number, age: number): DriverLook => {
    const person = blankLook();
    dressOfPerson(look, 0, age, person);
    return person;
  };

  it("when they are dressed, then nobody under 45 is grey and some of the old are, no child has a moustache and some men do, and whoever is not grey keeps the hair her look drew", () => {
    const grey = (age: number): number => looks.filter((look) => GREY_HAIRS.includes(at(look, age).hair)).length;
    const moustaches = (age: number): number => looks.filter((look) => at(look, age).mustache).length;
    expect([0, 15, 30, 44].map(grey).join(), "grey at 0, 15, 30 and 44").toBe("0,0,0,0");
    expect(grey(70), "grey at 70").toBeGreaterThan(20);
    expect([0, 12, 17].map(moustaches).join(), "moustaches at 0, 12 and 17").toBe("0,0,0");
    expect(moustaches(30), "moustaches at 30").toBeGreaterThan(20);
    const changed = looks.filter((look) => !GREY_HAIRS.includes(at(look, 70).hair) && at(look, 70).hair !== at(look, 5).hair);
    expect(changed.length, "looks whose colour changes though it is not grey").toBe(0);
  });
});

describe("given consecutive look seeds", () => {
  it("when they are dressed, then neighbours do not wear the same attire all the time", () => {
    const attires = Array.from({ length: CONSECUTIVE_LOOKS }, (_, look) => dressed(look).attire);
    expect(new Set(attires).size, "attires among consecutive seeds").toBeGreaterThanOrEqual(4);
  });
});

describe("given the look word of a foot cop", () => {
  it("when it is dressed, then it wears the uniformed division's colours, a man's face or a woman's by its woman bit", () => {
    const man = dressed(POLICE_HASH).person;
    expect(firstMismatch([man.shirt, man.pants, man.outfit, man.face, man.woman], [COP_LOOK.shirt, COP_LOOK.pants, OUTFIT.UNIFORM, FACE.COP, false]), "the man").toBeUndefined();
    const woman = dressed(POLICE_HASH | (1 << LOOK.womanShift)).person;
    expect(firstMismatch([woman.shirt, woman.face, woman.woman], [COP_LOOK.shirt, FACE.WOMAN, true]), "the woman").toBeUndefined();
  });

  it("when two thousand civilians' looks are asked, then none of them is a cop's", () => {
    expect(looks.filter(isPoliceLook), "looks that read as a cop's").toHaveLength(0);
  });
});
