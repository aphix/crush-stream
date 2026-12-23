import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { CAR_STYLE_IDS } from "./car-variants.ts";
import { builtFit, CarFit } from "./fit-read.test-util.ts";
import { carInFitState } from "./fit-states.test-util.ts";

/** What no data of the game binds to a drawn surface: a bumper's exhaust tips and tow hitch keep the bumper's own pose. */
const NO_SOURCE = /^(front|rear) pipes$/;

describe("given each style's car as built", () => {
  for (const id of CAR_STYLE_IDS) {
    it(`when every part drawn on the ${id} is looked up, then the table names what it sits on by the game's own data, or says that nothing does, and each is read and calibrated there`, () => {
      const fit = builtFit(id);
      const rows = fit.held.flatMap(({ part }) => fit.rows(part));
      expect(rows.length, "the control: parts looked up").toBeGreaterThan(20);
      expect(fit.unclaimed().other.join(), "drawn, and in no line of the table").toBe("");
      const unread = rows.filter(({ note, part }) => note !== "" && !(note === "no source" && NO_SOURCE.test(part)));
      expect(unread.map(({ part, note }) => `${part}: ${note}`).join("; "), "parts with no source or no reading").toBe("");
      expect(new Set(fit.held.map(({ part }) => part)).size, "parts, each by its own name").toBe(fit.held.length);
    });
  }
});

describe("given a far sedan whose front corner a 20 km/h hit pushed in, its dent owed to its skin until the camera comes near", () => {
  it("when it is read, then every part is where the game draws it that frame, not where it stood before", () => {
    const [late, laid] = [carInFitState("sedan", "corner hard"), carInFitState("sedan", "corner hard")];
    const built = builtFit("sedan").wholeBody();
    (late.body.geometry.getAttribute("position").array as Float32Array).set(late.deform.restSkin);
    late.deform.skinOwed = true;
    late.deform.skinDeferred = true;
    const [read, drawn] = [new CarFit("sedan", "corner hard", late), new CarFit("sedan", "corner hard", laid)];
    expect(firstMismatch(drawn.wholeBody(), built, 0.05), "the control: laid, its skin is over 5 cm off the built one somewhere").toBeDefined();
    expect(firstMismatch(read.wholeBody(), drawn.wholeBody(), 1e-6), "its skin as read and as drawn").toBeUndefined();
    expect(read.readingOf("front cover")!.moved.cm, "how far its front cover has moved (cm)").toBeCloseTo(drawn.readingOf("front cover")!.moved.cm, 4);
  });
});
