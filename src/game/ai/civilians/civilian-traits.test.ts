import { describe, expect, it } from "vitest";
import { mulberry32 } from "../../world/placements.ts";
import { LOOK } from "./civilian-crowd-constants.ts";
import { CROWD_RESIDENTS, CROWD_SEED, newCrowd, stepUntilShown } from "./civilian-crowd.test-util.ts";
import { buildFixtureMap } from "./civilian-graph.test-util.ts";
import { GENDER, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import { lookOf } from "./civilian-look-word.ts";
import { runTicks, tickOfHour } from "./civilian-run.test-util.ts";
import { createCityState } from "./society.ts";
import { TRAIT, traitOf, traitOfLook } from "./civilian-traits.ts";

const LOOKS = 4000;
const TRAITS = Object.entries(TRAIT);

/** Look words as the crowd makes them: a who-hash of 29 bits, the woman bit, the species bits (person). */
function looks(): number[] {
  const draw = mulberry32(CROWD_SEED);
  return Array.from({ length: LOOKS }, () => ((Math.floor(draw() * (LOOK.hashMask + 1)) & LOOK.hashMask) | (draw() < 0.5 ? 1 << LOOK.womanShift : 0)) >>> 0);
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

describe("given four thousand people", () => {
  const people = looks();

  it("when any trait of theirs is read, then most are near the middle of it, and the ends are rare but there", () => {
    for (const [name, trait] of TRAITS) {
      const values = people.map((look) => traitOfLook(look, trait));
      expect(mean(values), `${name}: mean`).toBeCloseTo(0.5, 1);
      expect(values.filter((value) => value > 0.25 && value < 0.75).length / LOOKS, `${name}: share in the middle half`).toBeGreaterThan(0.8);
      const far = values.filter((value) => value < 0.1 || value > 0.9).length / LOOKS;
      expect(far, `${name}: share in the outer tenths`).toBeLessThan(0.02);
      expect(far, `${name}: share in the outer tenths`).toBeGreaterThan(0.002);
      expect(Math.min(...values), `${name}: least`).toBeGreaterThanOrEqual(0);
      expect(Math.max(...values), `${name}: most`).toBeLessThanOrEqual(1);
    }
  });

  it("when two traits are compared, then neither tells the other", () => {
    const spread = 1 / 36;
    for (const [name, trait] of TRAITS) {
      for (const [otherName, other] of TRAITS) {
        if (other <= trait) continue;
        const together = mean(people.map((look) => (traitOfLook(look, trait) - 0.5) * (traitOfLook(look, other) - 0.5))) / spread;
        expect(Math.abs(together), `correlation of ${name} and ${otherName}`).toBeLessThan(0.06);
      }
    }
  });

  it("when the same look is read with another gender or species, then the trait is the same: it is the who-hash's alone", () => {
    const look = people[0]!;
    expect(traitOfLook(look | (1 << LOOK.womanShift), TRAIT.thrill), "with the woman bit").toBe(traitOfLook(look & ~(1 << LOOK.womanShift), TRAIT.thrill));
    expect(traitOfLook(look | (1 << LOOK.speciesShift), TRAIT.thrill), "as another species").toBe(traitOfLook(look & ~(1 << LOOK.speciesShift), TRAIT.thrill));
  });
});

describe("given a crowd with a civilian shown", () => {
  it("when the drawing's look word and the brain's are read, then both give the same neuroticism", () => {
    const crowd = newCrowd(buildFixtureMap(), CROWD_RESIDENTS);
    stepUntilShown(crowd);
    let shown = 0;
    for (let resident = 0; resident < crowd.poses.count; resident++) {
      if (crowd.poses.shown[resident] === 0) continue;
      shown++;
      expect(traitOfLook(crowd.poses.look[resident]!, TRAIT.neuroticism), `neuroticism of resident ${resident} from the drawing's look`).toBe(traitOf(crowd.state, resident, TRAIT.neuroticism));
      expect(lookOf(crowd.state.seed, crowd.state.ints, resident * RESIDENT_INT_STRIDE), `the brain's look word of resident ${resident}`).toBe(crowd.poses.look[resident]);
    }
    expect(shown, "civilians checked").toBeGreaterThan(0);
  });
});

describe("given three cities of 60 that live forty days", () => {
  // mutation: sed -i 's/RESIDENT_INT.who\]!, MIX_SALT/RESIDENT_INT.familyName]!, MIX_SALT/' src/game/ai/civilians/civilian-look-word.ts
  it("when women have married and taken their husbands' names, then their looks and traits are those they were born with", () => {
    let renamed = 0;
    for (const seed of [11, 12, 13]) renamed += renamedAfterForty(seed);
    expect(renamed, "women who took a new name").toBeGreaterThan(0);
  });

  /** How many women of `seed`'s city took a new name in forty days; each has the look and temper she was born with. */
  function renamedAfterForty(seed: number): number {
    const state = createCityState(seed, buildFixtureMap(), 60);
    const born = Array.from({ length: state.capacity }, (_, resident) => ({ look: lookOf(state.seed, state.ints, resident * RESIDENT_INT_STRIDE), birthDay: state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.birthDay], familyName: state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.familyName], temper: traitOf(state, resident, TRAIT.aggression) }));
    runTicks(state, tickOfHour(state, 40, 0));
    let renamed = 0;
    for (let resident = state.cast.length; resident < state.capacity; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      if (state.ints[base + RESIDENT_INT.birthDay] !== born[resident]!.birthDay || state.ints[base + RESIDENT_INT.gender] !== GENDER.female || state.ints[base + RESIDENT_INT.partner] === NO_PLACE) continue;
      if (state.ints[base + RESIDENT_INT.familyName] === born[resident]!.familyName) continue;
      renamed++;
      expect(lookOf(state.seed, state.ints, base), `the look of resident ${resident}`).toBe(born[resident]!.look);
      expect(traitOf(state, resident, TRAIT.aggression), `the temper of resident ${resident}`).toBe(born[resident]!.temper);
    }
    return renamed;
  }
});
