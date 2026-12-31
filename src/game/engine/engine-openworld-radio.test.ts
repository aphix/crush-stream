import { describe, expect, it } from "vitest";
import { HEARD_METRES } from "../ai/civilians/society-radio.ts";
import { onTheAir } from "./engine-openworld-air.test-util.ts";
import { RadioCaption } from "./engine-openworld-radio.ts";

const SECOND = 1;

describe("given the pirate radio telling what the player did", () => {
  it("when he comes within the reach of its mast, then he reads it, and before that and with nothing to hear it on he does not", () => {
    const { crowd, x, z } = onTheAir();
    const caption = new RadioCaption();
    caption.frame(crowd, x + HEARD_METRES + 1, z, true, SECOND);
    expect(caption.said, "out of reach").toBe(null);
    caption.frame(crowd, x, z, false, SECOND);
    expect(caption.said, "in a car with the music off").toBe(null);
    caption.frame(crowd, x + HEARD_METRES - 1, z, true, SECOND);
    expect(caption.said?.line).toMatch(/^Word is, a stranger stole a car near .+, and .+\.$/);
  });

  it("when he stays, then it goes after twelve seconds and the same story does not come again", () => {
    const { crowd, x, z } = onTheAir();
    const caption = new RadioCaption();
    const shown = Array.from({ length: 40 }, () => {
      caption.frame(crowd, x, z, true, SECOND);
      return caption.said !== null;
    });
    expect(shown.indexOf(false), "seconds it shows").toBe(12);
    expect(shown.lastIndexOf(true), "shown last").toBe(11);
  });
});
