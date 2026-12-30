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
  // mutation: sed -i 's/again: 9 }/again: 0 }/' src/game/ai/openworld-traffic/horns.ts
  // mutation: sed -i 's/hothead: 3, careful: 10,/hothead: 3, careful: 3,/' src/game/ai/openworld-traffic/horns.ts
  // mutation: sed -i 's/person: 2, again/person: 1, again/' src/game/ai/openworld-traffic/horns.ts
  it("when a car nobody of the city drives stands before him, then a hothead honks after 3 s and every 9 s, a careful one after 10 s, and behind somebody on foot he waits twice as long", () => {
    expect(honks(14, {})).toEqual([3, 12]);
    expect(honks(14, { temper: 0 })).toEqual([10]);
    expect(honks(14, { lead: -1, person: true })).toEqual([6]);
  });

  // mutation: sed -i 's/atLight || speed/speed/' src/game/ai/openworld-traffic/horns.ts
  // mutation: sed -i 's/(lead >= 0 \&\& seconds - this.drivenAt\[lead\]! > DRIVEN_SECONDS)/lead >= 0/' src/game/ai/openworld-traffic/horns.ts
  it("when he waits for his light, or behind a car somebody of the city has in hand, or for nobody, then he does not honk", () => {
    expect(honks(60, { atLight: true }), "his light").toEqual([]);
    expect(honks(60, { isDriven: true }), "behind one who waits").toEqual([]);
    expect(honks(60, { lead: -1 }), "nobody there").toEqual([]);
  });
});
