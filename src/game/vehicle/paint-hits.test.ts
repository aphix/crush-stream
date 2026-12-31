import { describe, expect, it } from "vitest";
import { type Dint, dintPoke, HIT_BYTES, HIT_MAX, PaintHits, strikeFromPoke } from "./paint-hits.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

const SHOT: Dint = { radius: 0.03, depth: 0.003, holed: true };
const CLUB: Dint = { radius: 0.05, depth: 0.0095, holed: false };

describe("given the paint of a car that is shot at and struck", () => {
  it("when five shots land within two centimetres of each other, then it is pressed in more than three times as deep there as by one, with five holes", () => {
    const one = new PaintHits();
    one.strike(0.9, 0.7, 0.3, SHOT);
    const five = new PaintHits();
    for (const [y, z] of [[0.7, 0.3], [0.712, 0.3], [0.688, 0.3], [0.7, 0.312], [0.7, 0.288]] as const) five.strike(0.9, y, z, SHOT);
    expect(five.count, "holes").toBe(5);
    expect(five.depthAt(0.9, 0.7, 0.3) / one.depthAt(0.9, 0.7, 0.3), "times as deep").toBeGreaterThan(3);
    expect(five.depthAt(0.9, 0.7, 0.4), "and not at all 10 cm off").toBe(0);
  });

  it("when a club lands three times on one spot, then that is one dent three times as deep; a blow a hand away is another", () => {
    const hits = new PaintHits();
    for (let blow = 0; blow < 3; blow++) hits.strike(0.1, 0.9, 1.4, CLUB);
    expect(hits.count, "dents").toBe(1);
    expect(hits.depthAt(0.1, 0.9, 1.4), "m deep").toBeCloseTo(3 * CLUB.depth, 6);
    hits.strike(0.3, 0.9, 1.4, CLUB);
    expect(hits.count, "dents").toBe(2);
  });

  it("when it has as many as it keeps and is hit once more, then the oldest is gone and the newest is there", () => {
    const hits = new PaintHits();
    for (let hit = 0; hit <= HIT_MAX; hit++) hits.strike(0.9, 0.5, -2 + 0.12 * hit, SHOT);
    expect(hits.count).toBe(HIT_MAX);
    expect(hits.depthAt(0.9, 0.5, -2), "the oldest").toBe(0);
    expect(hits.depthAt(0.9, 0.5, -2 + 0.12 * HIT_MAX), "the newest, m deep").toBeCloseTo(SHOT.depth, 6);
  });

  it("when what a clip carries of its hits is read back, then the list is the same to the byte", () => {
    const [live, played] = [new PaintHits(), new PaintHits()];
    for (const [x, y, z, dint] of [[-0.93, 0.61, -2.31, SHOT], [0.4012, 1.4, 0.003, CLUB], [0.4, 1.4, 0, CLUB]] as const) {
      live.strike(x, y, z, dint);
      strikeFromPoke(played, ...dintPoke(x, y, z, dint));
    }
    expect(played.count, "control: hits").toBe(2);
    expect(firstMismatch(played.list, live.list)).toBeUndefined();
  });

  it("when a peer's list is taken twice, then only the first changes anything, and one longer than a car keeps is refused", () => {
    const [host, guest] = [new PaintHits(), new PaintHits()];
    host.strike(0.9, 0.7, 0.3, SHOT);
    guest.load(host.list, host.count);
    const { version } = guest;
    guest.load(host.list, host.count);
    expect(guest.version - version, "changes the second time").toBe(0);
    expect(guest.depthAt(0.9, 0.7, 0.3)).toBeCloseTo(SHOT.depth, 6);
    expect(() => guest.load(new Uint8Array((HIT_MAX + 1) * HIT_BYTES), HIT_MAX + 1)).toThrow(RangeError);
  });
});
