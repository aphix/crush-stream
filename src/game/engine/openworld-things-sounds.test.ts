import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { EFFECT } from "../present/effect-synth.ts";
import type { HeldArt } from "../present/held-art.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { OpenWorldThings } from "./openworld-things.ts";

const HAND = new THREE.Vector3(2, 1.1, 3);
const TABLE = new THREE.Vector3(2.5, 0.75, 3);

type Heard = { kind: number; strength: number; x: number; y: number; z: number; seconds: number };

/** What is heard in the two seconds after thing `id` leaves a hand at `HAND`: put on the table, or let fall on the street. */
function heardOf(id: number, how: "put down" | "dropped"): Heard[] {
  const heard: Heard[] = [];
  let seconds = 0;
  const note = (kind: number, strength: number, x: number, y: number, z: number): void => void heard.push({ kind, strength, x, y, z, seconds });
  const things = new OpenWorldThings({
    sounds: () => ({ cityEffect: note, cityHit: () => {}, cityLanding: (kind, strength, _surface, x, y, z) => note(kind, strength, x, y, z) }),
    thrownAt: (_actor, _ray, range) => range,
    sightClear: (_x, _y, _z, _dx, _dy, _dz, length) => length,
    lies: () => {},
    gone: () => {},
    cityHas: () => false,
    carUnder: () => -1,
    carAt: () => null,
    floor: () => null,
  });
  if (how === "dropped") things.fly(0, id, HAND, new THREE.Vector3());
  else things.stand(0, id, HAND, TABLE);
  things.dt = 1 / FRAME_HZ;
  const art: Pick<HeldArt, "add"> = { add: () => {} };
  for (; seconds < 2; seconds += things.dt) things.frame(art as HeldArt);
  return heard;
}

describe("given a glass in a player's hand", () => {
  it("when he puts it on a table, then it clinks once, quietly, where it stands", () => {
    const heard = heardOf(HELD.glass, "put down");
    expect(heard, "sounds").toHaveLength(1);
    expect(heard[0]!.kind, "a clink").toBe(EFFECT.clink);
    expect(heard[0]!.strength, "how loud").toBeLessThan(0.5);
    expect(Math.hypot(heard[0]!.x - TABLE.x, heard[0]!.z - TABLE.z), "m from its place").toBeLessThan(0.01);
    expect(heard[0]!.y, "on the table").toBeGreaterThanOrEqual(TABLE.y);
  });

  it("when he drops it, then it clinks as it reaches the street, louder than one put down, and lies there in silence", () => {
    const heard = heardOf(HELD.glass, "dropped");
    expect(heard[0]!.seconds, "s it falls from his hand").toBeCloseTo(0.45, 1);
    expect(heard[0]!.y, "m over the street").toBeLessThan(0.1);
    expect(heard[0]!.strength, "how loud").toBeGreaterThan(2 * heardOf(HELD.glass, "put down")[0]!.strength);
    expect(heard.filter(({ seconds }) => seconds > 1.2), "once it lies").toHaveLength(0);
  });
});

describe("given other things in a player's hand", () => {
  for (const { thing, kind } of [{ thing: "can", kind: "dink" }, { thing: "bat", kind: "tock" }, { thing: "bagel", kind: null }] as const) {
    it(`when he drops a ${thing}, then what is heard first is ${kind ?? "nothing"}`, () => {
      expect(heardOf(HELD[thing], "dropped")[0]?.kind).toBe(kind === null ? undefined : EFFECT[kind]);
    });
  }
});
