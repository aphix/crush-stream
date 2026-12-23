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

describe("given a hatchback whose tail a 22 km/h hit pushed in, and a police car whose front a 20 km/h one did", () => {
  it("when the hatchback's rear cover is read, then the skin it has moved most from looks out of the car there, and is not the arch's inner wall", () => {
    const { fit } = new CarFit("hatchback", "rear hard", carInFitState("hatchback", "rear hard")).rows("rear cover")[0]!;
    const { cm, at, normal } = fit!.moved;
    expect(cm, "the control: it has moved (cm)").not.toBe(0);
    expect(normal[0]! * Math.sign(at[0]!), `how far that skin looks outboard, at ${at.join()}`).toBeGreaterThan(-0.5);
  });

  it("when the police car's push bar is read, folded onto its cover as it is built to, then that is no fault, and what the cover hides of it is told", () => {
    const { fit, through, off } = new CarFit("police", "corner hard", carInFitState("police", "corner hard")).rows("push bar")[0]!;
    expect(Math.abs(fit!.moved.cm), "the control: it has folded (cm)").toBeGreaterThan(2);
    expect(off, "how far off it is told to be (cm)").toBe(0);
    expect(through, "what of it the cover hides").not.toBeNull();
  });

  it("when the police car's light bar is read, tipped up on its feet's front edge as it is built to, then it is as far off as that edge is, not as the edge that rose", () => {
    const fit = new CarFit("police", "front hard", carInFitState("police", "front hard"));
    const { note, off } = fit.rows("light bar")[0]!;
    const whole = Math.abs(fit.readingOf("light bar")!.moved.cm);
    expect(note, "why it was not read").toBe("");
    expect(whole, "the control: the edge that rose (cm)").toBeGreaterThan(2);
    expect(off, "how far off it is told to be (cm)").toBeLessThan(whole);
  });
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
