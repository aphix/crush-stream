import { describe, expect, it } from "vitest";
import { RADIO_FOUNDER } from "../ai/civilians/civilian-cast.ts";
import { birthDayFor, TEEN_AGE } from "../ai/civilians/civilian-ages.ts";
import { dayOf } from "../ai/civilians/civilian-clock.ts";
import { GENDER, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { ageOf } from "../ai/civilians/civilian-state.ts";
import { CHILDS_VOICE, DEE_VOICE, MENS_VOICES, WOMENS_VOICES } from "../present/voice-model.ts";
import { onTheAir } from "./engine-openworld-air.test-util.ts";
import { voiceOfPerson } from "./person-voice.ts";

describe("given the people of a city of three hundred", () => {
  const { crowd, tick } = onTheAir(300);
  const { state } = crowd;
  const people = Array.from({ length: state.capacity }, (_, resident) => resident)
    .filter((resident) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] === 1 && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person && state.cast[resident]?.member.key !== RADIO_FOUNDER)
    .map((resident) => ({ isWoman: state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] === GENDER.female, age: ageOf(state, resident, dayOf(tick, state.startHour)), ...voiceOfPerson(state, resident, tick) }));
  const grownUps = people.filter(({ age }) => age >= TEEN_AGE);

  it("when each is given a voice, then women have women's, men men's, children under thirteen the child's, and nobody but Dee has Dee's", () => {
    expect(grownUps.filter(({ isWoman, voice }) => !(isWoman ? WOMENS_VOICES : MENS_VOICES).includes(voice))).toEqual([]);
    expect(people.filter(({ age, voice }) => age < TEEN_AGE && voice !== CHILDS_VOICE)).toEqual([]);
    expect(people.filter(({ voice }) => voice === DEE_VOICE)).toEqual([]);
    const dee = state.cast.findIndex((who) => who.member.key === RADIO_FOUNDER);
    expect(voiceOfPerson(state, dee, tick).voice).toBe(DEE_VOICE);
    expect(voiceOfPerson(state, dee, tick).pace).toBe(1);
  });

  it("when a girl grows up, then from thirteen on she has the voice she will have as a woman, a little quicker, and before that a child's that never drags", () => {
    const girl = Array.from({ length: state.capacity }, (_, resident) => resident).find((resident) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] === GENDER.female && state.cast[resident] === undefined && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person)!;
    const row = girl * RESIDENT_INT_STRIDE;
    const born = [state.ints[row + RESIDENT_INT.birthDay]!, state.ints[row + RESIDENT_INT.agelessDays]!] as const;
    const at = (age: number) => {
      Object.assign(state.ints, { [row + RESIDENT_INT.birthDay]: birthDayFor(age, dayOf(tick, state.startHour)), [row + RESIDENT_INT.agelessDays]: 0 });
      return voiceOfPerson(state, girl, tick);
    };
    const [woman, sixteen, five, twelve] = [at(30), at(16), at(5), at(12)];
    Object.assign(state.ints, { [row + RESIDENT_INT.birthDay]: born[0], [row + RESIDENT_INT.agelessDays]: born[1] });
    expect(WOMENS_VOICES).toContain(woman.voice);
    expect(sixteen.voice, "at sixteen").toBe(woman.voice);
    expect(sixteen.pace / woman.pace).toBeGreaterThan(1.02);
    expect(sixteen.pace / woman.pace).toBeLessThan(1.09);
    expect(`${five.voice} ${twelve.voice}`, "at five and at twelve").toBe(`${CHILDS_VOICE} ${CHILDS_VOICE}`);
    expect(five.pace).toBeGreaterThan(twelve.pace);
    expect(twelve.pace).toBeGreaterThanOrEqual(1);
  });

  it("when their voices are counted, then every one of the catalog is heard, and hardly two people sound alike", () => {
    expect(new Set(grownUps.map(({ voice }) => voice)).size).toBe(WOMENS_VOICES.length + MENS_VOICES.length);
    expect(new Set(grownUps.map(({ voice, pace }) => `${voice} ${pace.toFixed(3)}`)).size).toBeGreaterThan(grownUps.length * 0.8);
  });
});
