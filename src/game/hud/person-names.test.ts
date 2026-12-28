import { describe, expect, it } from "vitest";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { societyMap } from "../ai/civilians/society-scenes.test-util.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { namesIn, peopleByName, searchPeople } from "./person-names.ts";

const PEOPLE = new Map([["June Bell", [7]], ["Ana Ramos", [3, 9]]]);

/** What `namesIn` cuts `text` into, a name as `<name#resident>`. */
const cut = (text: string, own?: number): string[] => namesIn(text, PEOPLE, own).map((part) => (typeof part === "string" ? part : `<${part.name}#${part.resident}>`));

describe("given the lines of the thoughts and society panels", () => {
  it("when a name stands anywhere in one, right behind a time or a title too, then it is cut out and the rest is left as it was", () => {
    expect(cut("8:22 AM June Bell was fined").join("|")).toBe("8:22 AM |<June Bell#7>| was fined");
    expect(cut("June Bell, 0").join("|")).toBe("<June Bell#7>|, 0");
    expect(cut("got into a fight with June Bell").join("|")).toBe("got into a fight with |<June Bell#7>");
    expect(cut("June Bell married Ana Ramos").join("|")).toBe("<June Bell#7>| married |<Ana Ramos#3>");
  });

  it("when a line names nobody alive, then it stays one piece of text", () => {
    for (const text of ["an errand at Martinez Grocery & Deli", "was mugged by Old Name", "", "June"]) expect(cut(text).join("|"), text).toBe(text);
  });

  it("when two share a name, then the line's own is meant where she is one of them, else the first", () => {
    expect(cut("Ana Ramos, 40", 9).join("|")).toBe("<Ana Ramos#9>|, 40");
    expect(cut("Ana Ramos, 40", 5).join("|")).toBe("<Ana Ramos#3>|, 40");
  });
});

describe("given a name typed into the society panel's search", () => {
  const found = (wanted: string, most = 5): string => searchPeople(PEOPLE, wanted, most).map(({ name, resident }) => `${name}#${resident}`).join("|");

  it("when it starts a first or a last name, in any case and order, then whoever is called so is found, namesakes each by themselves", () => {
    expect(found("ju")).toBe("June Bell#7");
    expect(found("BELL")).toBe("June Bell#7");
    expect(found("be ju")).toBe("June Bell#7");
    expect(found("ana")).toBe("Ana Ramos#3|Ana Ramos#9");
  });

  it("when nothing, only spaces or nobody's name is typed, then nobody is, and no more than are asked for", () => {
    for (const wanted of ["", "   ", "une", "june ramos"]) expect(found(wanted), `"${wanted}"`).toBe("");
    expect(found("ana", 1)).toBe("Ana Ramos#3");
  });
});

describe("given a city", () => {
  it("when its people are listed by name, then everybody alive is under her own and the dead and the animals under none", () => {
    const state = createCityState(5, societyMap, 60);
    const dead = state.cast.length;
    const name = residentNameText(state, dead);
    expect(peopleByName(state).get(name), "control: alive she is listed").toContain(dead);
    state.ints[dead * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    const people = peopleByName(state);
    expect(people.get(name) ?? [], "dead").not.toContain(dead);
    for (const [listed, residents] of people) for (const resident of residents) expect(residentNameText(state, resident), "whose name it is").toBe(listed);
    expect([...people.values()].flat().length, "everybody alive").toBe(state.alive - 1);
  });
});
