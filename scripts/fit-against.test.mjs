import { describe, expect, it } from "vitest";
import { thereBeside } from "./lib/fit-against.mjs";

describe("given a part read in this checkout and in another", () => {
  it("when less of its surface shows through it there, then the word is of the other checkout: less shown there, never more", () => {
    expect(thereBeside({ cm: 1.1, cm2: 464.8 }, { cm: 1.1, cm2: 104.3 })).toBe("there: less shown");
    expect(thereBeside({ cm: 1.1, cm2: 209.2 }, { cm: 1.1, cm2: 281.2 })).toBe("there: more shown");
  });

  it("when it shows less there but stands further off, then both are told; when the two are within a square centimetre and half a centimetre, then they are the same", () => {
    expect(thereBeside({ cm: 0.2, cm2: 30 }, { cm: 2.4, cm2: 3 })).toBe("there: less shown, more off");
    expect(thereBeside({ cm: 0.2, cm2: 3 }, { cm: 0.6, cm2: 3.9 })).toBe("there: the same");
  });
});
