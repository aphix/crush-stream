import { describe, expect, it } from "vitest";
import { EVENT_KIND } from "../ai/civilians/civilian-constants.ts";
import { CarHorns } from "./car-horns.ts";

/** A host's crowd and its log. */
function host() {
  const events: number[] = [];
  const crowd: { crowdSeconds: number; raiseEvent(kind: number, subject: number): boolean } = {
    crowdSeconds: 10,
    raiseEvent(kind: number, subject: number): boolean {
      events.push(kind, subject, crowd.crowdSeconds);
      return true;
    },
  };
  return { crowd, log: () => Float64Array.from(events) };
}
const heardBy = (ear: CarHorns, log: Float64Array, seconds: number): number[] => {
  const cars: number[] = [];
  ear.hear(log, seconds, (car) => cars.push(car));
  return cars;
};

describe("given a car's horn, told by the host", () => {
  it("when it is in the log, then a guest hears it once, and somebody who joins later does not hear it", () => {
    const { crowd, log } = host();
    new CarHorns().tell(crowd, { near: () => true }, 7, 0, 0);
    const guest = new CarHorns();
    expect(heardBy(guest, log(), 10.2)).toEqual([7]);
    expect(heardBy(guest, log(), 10.3), "a frame later").toEqual([]);
    expect(heardBy(new CarHorns(), log(), 60), "who joins").toEqual([]);
  });

  it("when cars honk far from every player, or right after another, then nothing is told", () => {
    const { crowd, log } = host();
    const horns = new CarHorns();
    horns.tell(crowd, { near: () => false }, 7, 0, 0);
    horns.tell(crowd, { near: () => true }, 8, 0, 0);
    crowd.crowdSeconds = 11;
    horns.tell(crowd, { near: () => true }, 9, 0, 0);
    expect(log().join()).toBe(`${EVENT_KIND.horn},8,10`);
  });
});
