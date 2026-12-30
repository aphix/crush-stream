import { describe, expect, it } from "vitest";
import { MOOD, MOOD_WORDS } from "../ai/civilians/civilian-names.ts";
import { type SpeechFacts, speechLine } from "./speech-lines.ts";

/** The longest line the prompt shows on one row of a phone (characters). */
const LONGEST = 60;
const RESIDENT = 41;
const calm: SpeechFacts = { resident: RESIDENT, mood: MOOD.fine, gun: false, cup: false, trouble: false, thought: null, rumor: null, shuns: false };

describe("given a resident he talks to", () => {
  it("when each mood speaks twice, then it has two different lines that fit the prompt, and the third turn is goodbye", () => {
    const wrong: string[] = [];
    for (const [mood, word] of MOOD_WORDS.entries()) {
      const [first, second, third] = [0, 1, 2].map((turn) => speechLine({ ...calm, mood }, turn));
      if (first === undefined || second === undefined || first === second) wrong.push(`${word}: ${first} / ${second}`);
      for (const line of [first, second]) if ((line?.length ?? 0) === 0 || (line?.length ?? 0) > LONGEST) wrong.push(`${word}: "${line}"`);
      if (third !== "I've really got to go.") wrong.push(`${word} ends with ${third}`);
    }
    expect(wrong.join("; "), "moods with lines that do not fit").toBe("");
  });

  it("when a gun is in his hand, then she speaks of it whatever else she has to say, and one afraid begs", () => {
    expect(speechLine({ ...calm, gun: true, trouble: true, thought: "I'm starving." }, 0)).toBe("Whoa. Put that away.");
    expect(speechLine({ ...calm, mood: MOOD.afraid, gun: true }, 0)).toBe("Please, just take what you want.");
  });

  it("when he has just hurt somebody, then she says so, in other words the second time", () => {
    const said = [0, 1].map((turn) => speechLine({ ...calm, trouble: true, thought: "I'm starving." }, turn)).sort();
    expect(said).toEqual(["I saw what you did.", "Stay away from me."]);
  });

  it("when he holds a cup, then one resident in four asks about it at once, and the others speak as ever", () => {
    const asked = [0, 1, 2, 3, 4, 5, 6, 7].filter((resident) => speechLine({ ...calm, resident, cup: true }, 0) === "Is that from the Grind?");
    expect(asked, "who asks").toHaveLength(2);
    expect(speechLine({ ...calm, cup: true, gun: true }, 3), "a gun comes first").toBe("Whoa. Put that away.");
  });

  // mutation: sed -i 's/^  const openers = \[rumor, thought\]/  const openers = [thought]/' src/game/present/speech-lines.ts
  it("when she has heard something and has something on her mind, then she tells the news first and her thought next", () => {
    const said = [0, 1, 2, 3, 4].map((turn) => speechLine({ ...calm, rumor: "Did you hear?", thought: "I'm starving." }, turn));
    expect(said.slice(0, 2)).toEqual(["Did you hear?", "I'm starving."]);
    expect(said[4], "after her mood's two").toBe("I've really got to go.");
  });

  // mutation: sed -i '/^  if (facts.shuns) return SHUN_LINES/d' src/game/present/speech-lines.ts
  // mutation: sed -i 's/ \&\& (turn === 0 || !facts.shuns)) return openers/) return openers/' src/game/present/speech-lines.ts
  it("when she has heard bad things of him, then she says what, and has nothing more to say to him, whatever is on her mind", () => {
    const said = [0, 1, 2].map((turn) => speechLine({ ...calm, rumor: "You're the one.", thought: "I'm starving.", shuns: true }, turn));
    expect(said[0]).toBe("You're the one.");
    expect(said.slice(1).sort()).toEqual(["I don't want any trouble.", "Just leave me alone."]);
  });

  it("when something is on her mind, then that comes first, her mood's two lines after it and goodbye last", () => {
    const said = [0, 1, 2, 3].map((turn) => speechLine({ ...calm, thought: "I'm starving." }, turn));
    expect(said[0], "first").toBe("I'm starving.");
    expect([said[1]!, said[2]!].sort(), "then her mood").toEqual(["Hey. How's it going?", "Nice day for it."]);
    expect(said[3], "last").toBe("I've really got to go.");
  });
});
