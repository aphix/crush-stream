import { describe, expect, it, vi } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { CivilianArt } from "../present/civilian-art.ts";
import { emptyPoses, FRAME_SECONDS, IN_SIGHT } from "../present/civilian-art.test-util.ts";
import { DummyMesh } from "../present/ragdoll-mesh.ts";
import { BODY_REACH_M } from "../present/dummy-rig.ts";
import { DrawnMet, type DrawnPeople } from "./drawn-met.ts";

/** A full bar: this many guests in rows of five, half a metre apart down the line of the shot. */
const GUESTS = 30;
const SHOTS = 20;
const SHOT_BOUND_BYTES = 8 * 1024;
const PELLETS = 8;
const SIDES = 24;
/** About 2,300 as measured; 160,000 when a ray skinned every bone group it might touch. */
const SHOT_VERTICES = 5000;

describe("given a guest's shot at a point on somebody whose hand has moved on since", () => {
  const met = new DrawnMet();
  const ray = Object.assign(new LookRay(), { eyeX: 0, eyeY: 1, eyeZ: 0, dirX: 1, dirY: 0, dirZ: 0 });
  /** Whom the ray meets when person 7 was hit `beside` m off its line, 5 m on, and something else stands at `reach` m. */
  const metAt = (beside: number, reach: number): number => {
    met.aim(ray, 40);
    met.takeNear(7, 5, 1, beside, 0.12, reach);
    return met.person;
  };

  it("when the ray passes within the slack of the point, then it meets her there; farther off, or behind what stands before her, it does not", () => {
    expect(metAt(0.1, 40), "0.1 m off").toBe(7);
    expect(met.along, "how far along (m)").toBeCloseTo(5, 6);
    expect(metAt(0.2, 40), "0.2 m off").toBe(-1);
    expect(metAt(0, 4), "a car 4 m on").toBe(-1);
  });
});

describe("given thirty people in a bar and a shot down its length", () => {
  const poses = emptyPoses(GUESTS);
  for (let guest = 0; guest < GUESTS; guest++) {
    poses.x[guest] = 3 + 0.5 * Math.floor(guest / 5);
    poses.z[guest] = (guest % 5) * 0.8;
    poses.yaw[guest] = guest;
    poses.age[guest] = 30;
  }
  const art = new CivilianArt(12, GUESTS);
  art.warmPicks();
  for (let frame = 0; frame < 30; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  const met = new DrawnMet();
  const ray = Object.assign(new LookRay(), { eyeX: 0, eyeY: 1.2, eyeZ: 0, dirX: 1, dirY: 0, dirZ: 0 });
  const shoot = (): void => {
    met.aim(ray, 40);
    met.ask(0, poses, GUESTS, null, art, null, 0.35);
  };

  it("when it is fired at the first column, then the guest nearest the muzzle is met", () => {
    shoot();
    expect(met.person).toBe(0);
    expect(met.along, "how far along (m)").toBeLessThan(3);
  });

  it("when it is fired from the far end, then nobody who stands a body's reach behind the one it meets is asked", () => {
    const eyeX = 10;
    const asked: number[] = [];
    const counting: DrawnPeople = {
      meets: (of, row, line, reach, out) => {
        asked.push(row);
        return art.meets(of, row, line, reach, out);
      },
    };
    met.aim(Object.assign(new LookRay(), { eyeX, eyeY: 1.2, eyeZ: 0, dirX: -1, dirY: 0, dirZ: 0 }), 40);
    met.ask(0, poses, GUESTS, null, counting, null, 0.35);
    expect(met.person, "the last guest of the first column").toBe(GUESTS - 5);
    expect(asked.filter((guest) => eyeX - poses.x[guest]! - BODY_REACH_M > met.along), "asked for nothing").toEqual([]);
  });

  it("when a shotgun's eight pellets go in from 24 sides, then a shot skins fewer than 5000 vertices, though several people are near its way and some are met", () => {
    const posedFrom = vi.spyOn(DummyMesh.prototype as unknown as { posedFrom(): boolean }, "posedFrom");
    const pellet = new LookRay();
    let hits = 0;
    try {
      for (let side = 0; side < SIDES; side++) {
        const yaw = (side / SIDES) * 2 * Math.PI;
        for (let n = 0; n < PELLETS; n++) {
          const turn = yaw + ((n % 3) - 1) * 0.05;
          Object.assign(pellet, { eyeX: 4.2 - Math.sin(yaw) * 2.2, eyeY: 1.45, eyeZ: 1.6 - Math.cos(yaw) * 2.2, dirX: Math.sin(turn), dirZ: Math.cos(turn) });
          met.aim(pellet, 40);
          met.ask(0, poses, GUESTS, null, art, null, 0.35);
          if (met.person >= 0) hits++;
        }
      }
      expect(hits, "pellets that met somebody").toBeGreaterThan(SIDES);
      expect(posedFrom.mock.calls.length / SIDES, "vertices skinned a shot").toBeLessThan(SHOT_VERTICES);
    } finally {
      posedFrom.mockRestore();
    }
  });

  it("when it goes down between two columns, near everybody in both, then it meets nobody and allocates under 8 KB, warm", () => {
    ray.eyeZ = 0.45;
    for (let shot = 0; shot < 400; shot++) shoot();
    expect(met.person).toBe(-1);
    const bytes = untilQuiet(() => allocatedBytes(() => {
      for (let shot = 0; shot < SHOTS; shot++) shoot();
    }), SHOT_BOUND_BYTES * SHOTS);
    expect(bytes / SHOTS, "heap bytes a shot").toBeLessThan(SHOT_BOUND_BYTES);
  });
});
