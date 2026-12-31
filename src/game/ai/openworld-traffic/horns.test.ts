import { describe, expect, it } from "vitest";
import { Horns } from "./horns.ts";

const STEP = 1 / 8;
const [MINE, AHEAD] = [3, 4];

/** The seconds, from 0 to `until`, at which car 3 honks: standing behind `lead`, `lead` driven by somebody of the city or not. */
function honks(until: number, { lead = AHEAD, person = false, atLight = false, temper = 1, isDriven = false }): number[] {
  const horns = new Horns();
  const heard: number[] = [];
  let now = 0;
  horns.onHonk = (car) => {
    if (car === MINE) heard.push(now);
  };
  for (now = 0; now < until; now += STEP) {
    if (isDriven) horns.inHand(AHEAD, now);
    horns.tend(MINE, 0, lead, person, atLight, temper, now);
  }
  return heard;
}

describe("given a driver of the city who cannot go on", () => {
  it("when a car nobody of the city drives stands before him, then a hothead honks after 3 s and every 9 s, a careful one after 10 s, and behind somebody on foot he waits twice as long", () => {
    expect(honks(14, {})).toEqual([3, 12]);
    expect(honks(14, { temper: 0 })).toEqual([10]);
    expect(honks(14, { lead: -1, person: true })).toEqual([6]);
  });

  it("when the car before him is held up itself, then he honks too, after half as long again; and when that one is let go or only waits for its light, he does not", () => {
    /** The seconds at which the second in the queue honks, both hotheads, the first one behind a car nobody drives until `freeAt`. */
    const second = (until: number, freeAt: number, atLight = false): number[] => {
      const horns = new Horns();
      const heard: number[] = [];
      let now = 0;
      horns.onHonk = (car) => {
        if (car === MINE) heard.push(now);
      };
      for (now = 0; now < until; now += STEP) {
        horns.inHand(AHEAD, now);
        horns.tend(AHEAD, 0, now < freeAt ? AHEAD + 1 : -1, false, atLight, 1, now);
        horns.tend(MINE, 0, AHEAD, false, false, 1, now);
      }
      return heard;
    };
    expect(second(16, Infinity), "held up").toEqual([4.5, 13.5]);
    expect(second(16, 4), "let go after 4 s").toEqual([]);
    expect(second(16, Infinity, true), "the first one's red light").toEqual([]);
  });

  it("when he waits for his light, or behind a car somebody of the city has in hand, or for nobody, then he does not honk", () => {
    expect(honks(60, { atLight: true }), "his light").toEqual([]);
    expect(honks(60, { isDriven: true }), "behind one who waits").toEqual([]);
    expect(honks(60, { lead: -1 }), "nobody there").toEqual([]);
  });
});
