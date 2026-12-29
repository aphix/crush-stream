import * as THREE from "three";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Impairment } from "../net/net-hub.test-util.ts";
import { setGround } from "../world/ground.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { mulberry32 } from "../world/placements.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { BadRoom, course } from "./bad-link.test-util.ts";
import { LET_GO } from "./openworld-loads.ts";

const QUIET_FRAMES = 10 * 30;
const SILENCE_MS = 1000;
/** Net frames between two things he does: a fifth of a second to two thirds. */
const GAP = { least: 6, more: 14 };
/** What he throws lies within this far (m) of him. */
const THROW_REACH = 15;

type Link = Omit<Impairment, "seed"> & { name: string; seeds: readonly number[]; silent: boolean };

const LINKS: readonly Link[] = [
  { name: "a good link (40 ms)", delay: 40, jitter: 0, loss: 0, double: 0, silent: false, seeds: [1] },
  { name: "a poor link (120 to 160 ms, 5 % lost)", delay: 120, jitter: 40, loss: 0.05, double: 0.05, silent: false, seeds: [2, 3] },
  { name: "an awful link (250 to 330 ms, 15 % lost, silent for a second)", delay: 250, jitter: 80, loss: 0.15, double: 0.05, silent: true, seeds: [4, 5, 6] },
];

let room: BadRoom | null = null;
beforeAll(() => void (OFF_MENU as unknown[]).push(course));
afterAll(() => void (OFF_MENU as unknown[]).splice((OFF_MENU as unknown[]).indexOf(course), 1));
afterEach(() => {
  room?.close();
  room = null;
  setGround(null);
});

/** The guest does everything the host decides, one thing after another at gaps drawn from \`seed\`, the host's player at the same bench; a silence falls on one of the gaps. How much litter he left. */
function doEverything(r: BadRoom, seed: number, silent: boolean): number {
  const { host, guest } = r;
  const random = mulberry32(seed);
  let gaps = 0;
  const silentAt = silent ? Math.floor(random() * 20) : -1;
  const gap = (): void => {
    if (gaps++ === silentAt) r.silence(SILENCE_MS);
    r.step(GAP.least + Math.floor(random() * GAP.more));
  };
  guest.bench(true);
  gap();
  guest.bench(false);
  gap();
  guest.bench(true);
  host.bench(true);
  gap();
  gap();
  guest.bench(false);
  expect(r.until(() => guest.holdsBin(r.bin)), "he gets the bin").toBe(true);
  gap();
  guest.letsGoOfBin(LET_GO.throw);
  gap();
  for (const box of [0, 1]) {
    guest.firesHook(box);
    gap();
  }
  guest.cutsHook();
  gap();
  for (const box of [1, 0, 1]) {
    guest.firesHook(box);
    gap();
  }
  let left = 0;
  for (const id of [HELD.can, HELD.bottle, HELD.cup]) {
    guest.takesThing(id, guest.palm().setY(50));
    // As long as his empty hand is seen on the worst of the links.
    r.step(45);
    guest.throwsThing(id, new THREE.Vector3(2 + left, 2, 5));
    left++;
    r.step(45);
    gap();
  }
  guest.standsAtDoor();
  gap();
  for (const wantsIn of [true, false, true]) {
    expect(r.until(() => guest.seatAs(wantsIn)), `he gets ${wantsIn ? "in" : "out"}`).toBe(true);
    gap();
  }
  expect(gaps, "gaps the silence can fall on").toBeGreaterThan(silentAt);
  return left;
}

describe("given a host and a guest on foot by a bin, a bench and a parked car", () => {
  for (const { name, seeds, silent, ...link } of LINKS) {
    for (const seed of seeds) {
      // mutation: sed -i 's/^    this.transport?.send(data, this.hostId, true);/    this.transport?.send(data, this.hostId);/' src/game/net/net-play-client.ts
      it(`when the guest sits, throws the bin, ties cables, litters and takes the car over ${name}, then ten seconds later both machines have it all the same (seed ${seed})`, async () => {
        const r = (room = new BadRoom());
        await r.start({ ...link, seed });
        const before = r.litterNearHome(THROW_REACH);
        const left = doEverything(r, seed, silent);
        r.step(QUIET_FRAMES);
        expect(r.differences().join("; "), "what differs").toBe("");
        expect(r.cablesOf(1), "control: his cables").toBe(1);
        expect(r.host.desk.table.carOf(1), "control: the car he sits in").toBe(3);
        expect(r.litterNearHome(THROW_REACH) - before, "control: the litter he left").toBe(left);
      });
    }
  }
});
