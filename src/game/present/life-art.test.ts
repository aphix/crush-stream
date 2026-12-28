import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { newCast } from "../ai/civilians/society-scenes.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { LifeArt } from "./life-art.ts";

describe("given somebody pushing a baby in a pram down the street", () => {
  const { state, tick } = newCast(12);
  const art = new LifeArt(1, []);
  const poses = createCrowdPoses(1);
  poses.shown[0] = 1;
  poses.activity[0] = ACTIVITY.pushPram;
  /** How many prams are drawn, with the body `held` says she has. */
  const drawn = (held: number): number => {
    art.update(poses, Uint8Array.of(held), state, tick, 0, 5, 1 / FRAME_HZ);
    const prams = art.group.children.find((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh)!;
    return prams.visible ? prams.count : 0;
  };

  // mutation: sed -i 's/ || (held !== null \&\& held\[civilian\] === 1)) continue;/) continue;/' src/game/present/life-art.ts
  it("when a cable has her, or a car has run her down, then no pram is left in the street", () => {
    expect(drawn(0), "control: as she walks").toBe(1);
    expect(drawn(1), "with a cable on her").toBe(0);
    poses.shown[0] = 0;
    expect(drawn(0), "run down").toBe(0);
  });
});
