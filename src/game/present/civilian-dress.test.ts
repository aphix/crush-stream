import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { BACKGROUND } from "../ai/civilians/civilian-backgrounds.ts";
import { LOOK, POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { colouringOf, descentOf } from "../ai/civilians/civilian-descent.ts";
import { MARK, WEAR } from "../ai/civilians/civilian-marks.ts";
import { HOUSE_CLOTHES, WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { ATTIRE, ATTIRE_DRAWS, LOUD_TOPS, MOURNING_COLOURS, QUIET_TOPS, TIE_COLOURS, TROUSERS_GAP, WINTER_COLOURS } from "./civilian-art-constants.ts";
import { colourGap, dressOfLook, dressOfPerson, isPoliceLook, skinOfLook } from "./civilian-dress.ts";
import { FRONT, GREY_HAIRS, HAIRS, OUTFIT, type DriverLook } from "./driver-look.ts";
import { COP_LOOK, dressRow, GLOVED_SHIFT } from "./dummy-dress.ts";
import { FACE, FACES } from "./dummy-faces.ts";
import { CAPPED, CUTS_AT, FLAGS_AT, HEELS, PEAKED, ROW_TEXELS, SHORT_SLEEVES, TIED } from "./dummy-rig.ts";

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

/** Look `look` as a person of `age` with marks `marks` is dressed, over whatever `out` held. */
function personOf(look: number, age: number, marks: number, out: DriverLook = blankLook()): DriverLook {
  dressOfPerson(look, 0, marks, age, out);
  return out;
}

/** What sets a person apart from others in her attire, as text. */
const setApart = (person: DriverLook): string => `tie ${person.tie}, accent ${person.accent}, front ${person.front}`;
const PLAIN = "tie undefined, accent undefined, front undefined";
/** The pose row `person` is drawn from. */
function rowOf(person: DriverLook): Float32Array {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, false, person);
  return row;
}
/** Whether a colour (sRGB) is a dark grey, black or navy: no channel past a quarter. */
const isDark = (colour: number): boolean => Math.max(colour >>> 16, (colour >>> 8) & 255, colour & 255) < 64;

describe("given the crowd's wardrobe", () => {
  const grown = looks.map((look) => ({ person: personOf(look, 30, 0), attire: dressed(look).attire }));
  const free = grown.filter(({ attire }) => attire === ATTIRE.CASUAL || attire === ATTIRE.HOODIE);

  // mutation: sed -i 's/^export const LOUD_ONE_IN = 7;/export const LOUD_ONE_IN = 3;/' src/game/present/civilian-art-constants.ts
  it("when two thousand people are dressed, then between one in nine and one in five has a loud top or a rider's jacket on, and the rest have quiet ones", () => {
    const loud = grown.filter(({ person, attire }) => attire === ATTIRE.DELIVERY || LOUD_TOPS.includes(person.shirt)).length / LOOKS;
    expect(loud, "share with a loud piece").toBeGreaterThan(1 / 9);
    expect(loud, "share with a loud piece").toBeLessThan(1 / 5);
    const tees = free.filter(({ attire }) => attire === ATTIRE.CASUAL).map(({ person }) => person.shirt);
    expect(tees.filter((shirt) => !QUIET_TOPS.includes(shirt) && !LOUD_TOPS.includes(shirt)), "tops of no table").toHaveLength(0);
    for (const colour of [...QUIET_TOPS, ...LOUD_TOPS]) expect(tees.includes(colour), `${colour.toString(16)} worn`).toBe(true);
  });

  // mutation: sed -i 's/^  if (colourGap(top, own) >= TROUSERS_GAP) return own;/  return own;/' src/game/present/civilian-dress.ts
  it("when they are dressed, warm or for the cold, then the trousers under a top of her own choice are of another colour than it", () => {
    for (const { person } of free) expect(colourGap(person.shirt, person.pants), `${person.shirt.toString(16)} over ${person.pants.toString(16)}`).toBeGreaterThanOrEqual(TROUSERS_GAP);
    for (const look of looks) {
      const cold = personOf(look, 30, WINTER_WEAR);
      if (cold.outfit !== OUTFIT.SUIT) expect(colourGap(cold.shirt, cold.pants), `in the cold ${cold.shirt.toString(16)} over ${cold.pants.toString(16)}`).toBeGreaterThanOrEqual(TROUSERS_GAP);
    }
  });

  // mutation: sed -i 's/  const attire = crew ? ATTIRE.SCRUBS : ATTIRE_DRAWS/  const attire = (look \& 15) === 0 ? ATTIRE.SCRUBS : ATTIRE_DRAWS/' src/game/present/civilian-dress.ts
  it("when residents and an ambulance's crew are dressed, then the crew has scrubs on, one colour head to toe, and nobody else", () => {
    expect(grown.filter(({ attire }) => attire === ATTIRE.SCRUBS), "residents in scrubs").toHaveLength(0);
    const crew = looks.slice(0, 200).map((look) => personOf(look, 30, WEAR.crew));
    expect(new Set(crew.map((medic) => `${medic.shirt} ${medic.outfit}`)).size, "one uniform").toBe(1);
    expect(crew.filter((medic) => medic.pants !== medic.shirt), "other trousers than the top").toHaveLength(0);
  });
});

describe("given grown-ups in the same attire", () => {
  const grown = looks.map((look) => personOf(look, 30, 0));

  // mutation: sed -i 's/^    out.tie = third < TIELESS_DRAWS ? null : .*/    out.tie = 0x7a2d16;/' src/game/present/civilian-dress.ts
  it("when they are dressed, then suits have ties of every colour and some have none, and tees and long sleeves have every front but a coat's", () => {
    const suits = grown.filter((person) => person.outfit === OUTFIT.SUIT);
    for (const colour of TIE_COLOURS) expect(suits.some((person) => person.tie === colour), `a tie of ${colour.toString(16)}`).toBe(true);
    expect(suits.some((person) => person.tie === null), "a suit with no tie").toBe(true);
    for (const [name, front] of Object.entries(FRONT).filter(([, each]) => each !== FRONT.COAT)) expect(grown.filter((person) => person.front === front).length, `tops: ${name}`).toBeGreaterThan(LOOKS / 50);
  });

  // mutation: sed -i 's/^  out.boots = undefined;//' src/game/present/civilian-dress.ts
  it("when one is dressed over whoever was dressed there before, for the cold, then nothing of the other's clothes is left on her", () => {
    const reused = blankLook();
    const everything = (person: DriverLook): string => `${setApart(person)}, gloves ${person.gloves}, knitted ${person.knitted}, boots ${person.boots}`;
    for (const [i, look] of looks.entries()) {
      personOf(looks[(i + 1) % LOOKS]!, 30, WINTER_WEAR, reused);
      expect(everything(personOf(look, 30, 0, reused)), `look ${i}`).toBe(everything(grown[i]!));
    }
  });

  // mutation: sed -i 's/^const WARDROBE_SALT = 0x3c6ef372;/const WARDROBE_SALT = 0;/; s/  const draws = scrambleLook(look ^ WARDROBE_SALT);/  const draws = scrambleLook(look ^ WARDROBE_SALT); out.shirt = draws;/' src/game/present/civilian-dress.ts
  it("when what sets them apart is left out, then everything else about them is as their look alone draws it", () => {
    for (const [i, look] of looks.entries()) {
      const { person } = dressed(look);
      const kept = [person.woman, person.outfit, person.shirt, person.pants, person.hat, person.shades, person.face, person.skin].join();
      const now = grown[i]!;
      expect([now.woman, now.outfit, now.shirt, now.pants, now.hat, now.shades, now.face, now.skin].join(), `look ${i}`).toBe(kept);
    }
  });
});

describe("given those whose clothes are not theirs to choose", () => {
  // mutation: sed -i 's/^  else if (!young) vary(look, attire, out);/  else vary(look, attire, out);/' src/game/present/civilian-dress.ts
  it("when children, medics, riders and foot cops are dressed, then no tie, front or second colour is drawn for them", () => {
    for (const look of looks) {
      expect(setApart(personOf(look, 9, 0)), "a child").toBe(PLAIN);
      expect(setApart(personOf(look, 30, WEAR.crew)), "a medic").toBe(PLAIN);
      if (dressed(look).attire === ATTIRE.DELIVERY) expect(setApart(personOf(look, 30, 0)), "a rider").toBe(PLAIN);
    }
    expect(setApart(personOf(POLICE_HASH, 30, 0)), "a foot cop").toBe(PLAIN);
  });

  // mutation: sed -i 's/outfit === OUTFIT.SUIT \&\& look.tie !== null ? TIED : 0/TIED/' src/game/present/dummy-dress.ts
  it("when somebody in a suit has no tie, then none is drawn on him, and one is on everybody else in a suit", () => {
    for (const look of looks) {
      const person = personOf(look, 30, 0);
      expect((rowOf(person)[FLAGS_AT * 4]! & TIED) !== 0, "a tie drawn").toBe(person.outfit === OUTFIT.SUIT && person.tie !== null);
    }
  });
});

describe("given two thousand crowd looks", () => {
  const everyone = looks.map(dressed);

  it("when they are dressed, then every attire a resident draws is worn", () => {
    const worn = [...new Set(everyone.map((one) => one.attire))].sort();
    expect(firstMismatch(worn, [...new Set(ATTIRE_DRAWS)].sort()), "attires worn").toBeUndefined();
  });

  it("when they are dressed, then both builds, caps, shades and moustaches appear", () => {
    expect(everyone.some((one) => one.person.woman), "a woman").toBe(true);
    expect(everyone.some((one) => !one.person.woman), "a man").toBe(true);
    expect(everyone.some((one) => one.person.hat !== null), "a cap").toBe(true);
    expect(everyone.some((one) => one.person.shades === true), "shades").toBe(true);
    expect(everyone.some((one) => one.person.mustache), "a moustache").toBe(true);
  });

  // mutation: sed -i 's/attire === ATTIRE.SUIT \&\& woman ? SUIT_TROUSERS_WOMAN : wear.trousers/wear.trousers/' src/game/present/civilian-dress.ts
  it("when they are dressed, then a man's suit trousers match his jacket, a woman's are of another colour than hers, and a woman's moustache never grows", () => {
    const suited = everyone.filter((one) => one.attire === ATTIRE.SUIT);
    expect(new Set(suited.map((one) => one.person.woman)).size, "suits worn by both").toBe(2);
    for (const { person } of suited) expect(colourGap(person.shirt, person.pants) >= TROUSERS_GAP, person.woman ? "her trousers another colour" : "his trousers another colour").toBe(person.woman);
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
    dressOfPerson(look, 0, 0, age, person);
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

describe("given two thousand crowd looks in the cold, as children and grown up", () => {
  const worn = (look: number, age: number, marks: number): DriverLook => {
    const person = blankLook();
    dressOfPerson(look, 0, marks, age, person);
    return person;
  };
  const AGES = [4, 12, 30, 70] as const;
  /** Whether the garments drawn for `person` leave arms or legs bare. */
  const isBare = (person: DriverLook): boolean => {
    const row = rowOf(person);
    return (row[FLAGS_AT * 4]! & (SHORT_SLEEVES | HEELS)) !== 0 || row[CUTS_AT * 4 + 1]! > 0;
  };

  // mutation: sed -i 's/^  out.outfit = OUTFIT.LONG_SLEEVE;/  out.outfit ??= OUTFIT.LONG_SLEEVE;/' src/game/present/civilian-dress.ts
  it("when they are dressed for it, then nobody has bare arms or legs, as many have in the warm", () => {
    for (const age of AGES) {
      expect(looks.filter((look) => isBare(worn(look, age, 0))).length, `bare arms or legs at ${age} in the warm`).toBeGreaterThan(LOOKS / 4);
      expect(looks.filter((look) => isBare(worn(look, age, WINTER_WEAR))), `bare arms or legs at ${age} in the cold`).toHaveLength(0);
    }
  });

  // mutation: sed -i 's/^  if (!works \&\& !mourns) out.shirt = WINTER_COLOURS/  if (works) out.shirt = WINTER_COLOURS/' src/game/present/civilian-dress.ts
  it("when they are dressed for it, then everybody without a suit has a coat, a jacket or a hoodie closed over her top in a colour of winter's, a rider his own jacket, and boots on", () => {
    const fronts = new Set<string>();
    for (const [look, age] of looks.flatMap((each) => AGES.map((years) => [each, years] as const))) {
      const [warm, cold] = [worn(look, age, 0), worn(look, age, WINTER_WEAR)];
      expect(cold.hair, "her hair").toBe(warm.hair);
      if (cold.outfit === OUTFIT.SUIT) continue;
      expect(cold.front === FRONT.COAT || cold.front === FRONT.HOODIE, "closed in front").toBe(true);
      expect(cold.boots, "boots").toBeDefined();
      if (dressed(look).attire === ATTIRE.DELIVERY) expect(cold.shirt, "a rider's own jacket").toBe(warm.shirt);
      else expect(WINTER_COLOURS.includes(cold.shirt), `${cold.shirt.toString(16)} is winter's`).toBe(true);
      fronts.add(`${cold.front} ${cold.accent === undefined}`);
    }
    expect(fronts.size, "coats, hoodies and jackets").toBe(3);
  });

  // mutation: sed -i 's/ \&\& !isUnderAge(out);/;/' src/game/present/civilian-dress.ts
  it("when children are dressed for it, then every one has a coat, a jacket or a hoodie and boots on, whatever her look drew", () => {
    const suits = looks.filter((look) => dressed(look).attire === ATTIRE.SUIT);
    expect(suits.length, "control: looks that drew a suit").toBeGreaterThan(LOOKS / 20);
    for (const age of [4, 12]) {
      const bare = looks.map((look) => worn(look, age, WINTER_WEAR)).filter((child) => child.outfit !== OUTFIT.LONG_SLEEVE || (child.front !== FRONT.COAT && child.front !== FRONT.HOODIE) || child.boots === undefined);
      expect(bare, `without a coat at ${age}`).toHaveLength(0);
    }
  });

  // mutation: sed -i 's/ ? (look.knitted === true ? CAPPED : CAPPED | PEAKED) : BARE)/ ? CAPPED | PEAKED : BARE)/' src/game/present/dummy-dress.ts
  it("when they are dressed for it, then about half have gloves and about half a knitted cap, drawn with no peak, and in the warm nobody has either", () => {
    const share = (marks: number, has: (row: Float32Array) => boolean): number => looks.filter((look) => has(rowOf(worn(look, 30, marks)))).length / LOOKS;
    const gloved = (row: Float32Array): boolean => ((row[(CUTS_AT + 1) * 4 + 3]! >> GLOVED_SHIFT) & 1) === 1;
    const knitted = (row: Float32Array): boolean => (row[FLAGS_AT * 4]! & (CAPPED | PEAKED)) === CAPPED;
    for (const [name, has] of [["gloves", gloved], ["knitted caps", knitted]] as const) {
      expect(share(WINTER_WEAR, has), `${name} in the cold`).toBeGreaterThan(0.4);
      expect(share(WINTER_WEAR, has), `${name} in the cold`).toBeLessThan(0.6);
      expect(share(0, has), `${name} in the warm`).toBe(0);
    }
  });

  it("when they have a coat on with a scarf in its collar, then the scarf is of another colour than the skin over it, whoever they were born to", () => {
    let scarves = 0;
    for (const look of looks) {
      for (const colouring of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55]) {
        const person = blankLook();
        dressOfPerson(look, colouring, WINTER_WEAR, 14, person);
        if (person.front !== FRONT.COAT || person.accent === undefined) continue;
        scarves++;
        expect(colourGap(person.accent, skinOfLook(person)), `a scarf of ${person.accent.toString(16)} on skin of ${skinOfLook(person).toString(16)}`).toBeGreaterThanOrEqual(TROUSERS_GAP);
      }
    }
    expect(scarves, "control: scarves seen").toBeGreaterThan(LOOKS);
  });

  it("when they have gloves on, then these are near black, never the brown of leather or of skin; boots without gloves are brown too", () => {
    const boots = (gloves: boolean): Set<number> => new Set(looks.map((look) => worn(look, 30, WINTER_WEAR)).filter((person) => person.gloves === gloves && person.boots !== undefined).map((person) => person.boots!));
    const redOverBlue = (colour: number): number => (colour >> 16) - (colour & 255);
    for (const colour of boots(true)) expect(redOverBlue(colour), `gloves of ${colour.toString(16)}: red over blue`).toBeLessThanOrEqual(0);
    expect(Math.max(...Array.from(boots(false), redOverBlue)), "control: boots without gloves").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^  if (mourns || attire === ATTIRE.DELIVERY) return;/  if (attire === ATTIRE.DELIVERY) return;/' src/game/present/civilian-dress.ts
  it("when they mourn or go to a funeral, warm or cold, then everything they have on is dark and long, and nobody has a cap on; to the funeral every grown-up goes in a suit with a dark tie", () => {
    const cases = [MARK.mourning, WEAR.funeral, MARK.mourning | WEAR.funeral].flatMap((marks) => [9, 30].map((age) => ({ marks, age })));
    for (const { marks, age } of cases) {
      for (const look of looks) {
        const [warm, cold] = [worn(look, age, marks), worn(look, age, marks | WINTER_WEAR)];
        for (const person of [warm, cold]) {
          expect(isDark(person.shirt) && isDark(person.pants), `${person.shirt.toString(16)} over ${person.pants.toString(16)} is dark`).toBe(true);
          expect(isBare(person), "bare arms or legs").toBe(false);
          expect(person.hat, "a cap").toBeNull();
        }
        if (age === 30 && (marks & WEAR.funeral) !== 0) expect(warm.outfit === OUTFIT.SUIT && isDark(warm.tie!), "in a suit with a dark tie").toBe(true);
      }
    }
    expect(new Set(looks.map((look) => worn(look, 30, WEAR.funeral).shirt)).size, "charcoal, black and navy").toBe(MOURNING_COLOURS.length);
  });

  // mutation: sed -i 's/^  const isOut = (marks \& HOUSE_CLOTHES) === 0;/  const isOut = true;/' src/game/present/civilian-dress.ts
  it("when they are in bed or at their own table, in the cold or on the day of a funeral, then each wears what she wears on any other day in the warm", () => {
    let others = 0;
    for (const look of looks) {
      const warm = worn(look, 30, 0);
      for (const wear of [WINTER_WEAR, WEAR.funeral, MARK.mourning]) {
        const inside = worn(look, 30, wear | HOUSE_CLOTHES);
        expect(inside.outfit, `outfit, wear ${wear}`).toBe(warm.outfit);
        expect(inside.shirt, `top, wear ${wear}`).toBe(warm.shirt);
        expect(inside.hat, `cap, wear ${wear}`).toBe(warm.hat);
      }
      others += Number(worn(look, 30, WINTER_WEAR).outfit !== warm.outfit);
    }
    expect(others, "control: people who wear something else outside").toBeGreaterThan(LOOKS / 4);
  });
});

describe("given people born with a skin and natural hair of their own", () => {
  const TONES = Array.from({ length: 16 }, (_, tone) => tone);
  const BLACK_HAIR = 0;
  const born = (look: number, tone: number, hair: number, age: number): DriverLook => {
    const person = blankLook();
    dressOfPerson(look, colouringOf(descentOf(BACKGROUND.latino, tone, hair)), 0, age, person);
    return person;
  };
  const brightness = (skin: number): number => 0.3 * (skin >> 16) + 0.59 * ((skin >> 8) & 0xff) + 0.11 * (skin & 0xff);

  // mutation: sed -i 's/^  out.skin = SKINS\[toneOf(colouring)\]!;//' src/game/present/civilian-dress.ts
  it("when they are dressed at any age, then each has her own tone's skin whatever her look draws, darker with every step of the scale or as dark", () => {
    const skins = TONES.map((tone) => skinOfLook(born(looks[0]!, tone, BLACK_HAIR, 30)));
    expect(new Set(skins).size, "skins of the scale").toBeGreaterThan(12);
    for (const tone of TONES) {
      if (tone > 0) expect(brightness(skins[tone]!), `brightness of tone ${tone}`).toBeLessThanOrEqual(brightness(skins[tone - 1]!));
      for (const look of looks.slice(0, 20)) for (const age of [1, 30, 80]) expect(skinOfLook(born(look, tone, BLACK_HAIR, age)), `tone ${tone} at ${age}`).toBe(skins[tone]);
    }
  });

  // mutation: sed -i 's/ : young || !DYED_HAIRS.includes(out.hair)) out.hair/ : !DYED_HAIRS.includes(out.hair)) out.hair/' src/game/present/civilian-dress.ts
  it("when their hair is black by birth, then every child's is, a few grown-ups have dyed theirs, and only the old are grey", () => {
    const others = (age: number): number[] => looks.map((look) => born(look, 3, BLACK_HAIR, age).hair).filter((hair) => hair !== HAIRS[BLACK_HAIR]);
    expect(others(10), "children whose hair is not black").toHaveLength(0);
    const grown = others(30);
    expect(grown.length / LOOKS, "share of the grown-ups with other hair").toBeGreaterThan(0.01);
    expect(grown.length / LOOKS, "share of the grown-ups with other hair").toBeLessThan(0.15);
    expect(grown.filter((hair) => GREY_HAIRS.includes(hair) || HAIRS.indexOf(hair) < HAIRS.indexOf(GREY_HAIRS[0]!)), "grown-ups with grey hair or a natural colour not theirs").toHaveLength(0);
    expect(others(70).filter((hair) => GREY_HAIRS.includes(hair)).length, "grey at 70").toBeGreaterThan(20);
  });
});

describe("given consecutive look seeds", () => {
  it("when they are dressed, then neighbours do not wear the same attire all the time", () => {
    const attires = Array.from({ length: CONSECUTIVE_LOOKS }, (_, look) => dressed(look).attire);
    expect(new Set(attires).size, "attires among consecutive seeds").toBeGreaterThanOrEqual(4);
  });
});

describe("given a player whose saved look names no face", () => {
  it.each([
    { who: "a man", woman: false, face: FACE.MAN },
    { who: "a woman", woman: true, face: FACE.WOMAN },
  ])("when $who is far enough away to be a small figure, then the skin is the one seen close by", ({ woman, face }) => {
    expect(skinOfLook({ ...blankLook(), woman })).toBe(FACES[face]!.skin);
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
