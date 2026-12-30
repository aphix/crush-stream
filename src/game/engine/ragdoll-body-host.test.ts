import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { BODY_POSTURE } from "../net/body-codec.ts";
import { driverLook } from "../present/driver-look.ts";
import { ORBS_AT, ROW_TEXELS } from "../present/dummy-rig.ts";
import { flatSystem, loadedRagdolls } from "../present/ragdoll-throws.test-util.ts";
import { SPRINT_SPEED } from "../present/walker-locomotion.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { placeProps } from "../world/placements.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { FOLLOW, followAnchor, TORSO_ABOVE_FEET } from "./body-follow.ts";
import { RagdollBodyHost } from "./ragdoll-body-host.ts";

describe("given a course that is up, its crowd being made", () => {
  it("when the pool is sized for the crowd's bodies, then the course's solids are listed there and then, and the first one to stand on it uses that list", async () => {
    const track = new Track(parseTrack(square({ props: [{ prefab: PREFAB.acornLamp, x: 60, z: 60, yaw: 0, scale: 1 }] })));
    const sys = await loadedRagdolls();
    setGround(track.ground());
    try {
      sys.setCourse(track, placeProps(track), null);
      const host = new RagdollBodyHost(() => sys);
      host.setCapacity(8);
      const listed = sys["solids"];
      expect(listed?.length ?? 0, "solids listed with the crowd").toBeGreaterThan(0);
      expect(host.start(58, track.ground().heightAt(58, 60), 60, 0, driverLook(1, 0), 0, 0, 0), "control: a body stood on the course").toBe(0);
      expect(sys["solids"], "the list the body's ground was built from").toBe(listed);
    } finally {
      sys.dispose();
      setGround(null);
    }
  });
});

describe("given a civilian's body standing on the ragdoll pool", () => {
  it("when its civilian looks 0.3 rad to her +x with her eyes and 0.1 down, then the pool's dummy in its slot carries that eye turn", async () => {
    const sys = await flatSystem();
    const host = new RagdollBodyHost(() => sys);
    const slot = host.start(0, 0, 0, 0, driverLook(1, 0), host.freeSlot(0), 0, 0);
    expect(slot, "a body stood").toBeGreaterThanOrEqual(0);
    host.look(slot, 0, 0, 0.3, 0.1, false);
    sys.update(1 / FRAME_HZ, [], true, true, null);
    const rows = sys.pickMesh["rows"];
    const at = (slot * ROW_TEXELS + ORBS_AT) * 4 + 3;
    expect(rows[at], "across (rad)").toBeCloseTo(0.3, 6);
    expect(rows[at + 4], "down (rad)").toBeCloseTo(0.1, 6);
    sys.dispose();
  });

  it("when it is veiled before the mesh first poses it, then it is never drawn, shown once unveiled, and the slot's next body is drawn", async () => {
    const sys = await flatSystem();
    const host = new RagdollBodyHost(() => sys);
    const slot = host.freeSlot(0);
    const stand = (): number => host.start(0, 0, 0, 0, driverLook(1, 0), slot, 0, 0);
    /** The size its slot's instance is drawn at (0: not at all) after a frame. */
    const drawnAt = (): number => {
      sys.update(1 / FRAME_HZ, [], true, false, null);
      return sys.pickMesh.instanceMatrix.array[slot * 16]!;
    };
    stand();
    host.veil(slot, true);
    expect([drawnAt(), drawnAt()], "veiled: its first frame, its second").toEqual([0, 0]);
    host.veil(slot, false);
    expect(drawnAt(), "unveiled").toBe(1);
    host.veil(slot, true);
    host.stop(slot);
    stand();
    expect(drawnAt(), "the slot's next body").toBe(1);
    sys.dispose();
  });
});

/** How often in 3 s the body that stands for a guest who runs straight on at `speed` m/s is taken away and stood again beside him, the host's dummies stepping `share` of each frame's time. */
async function restandsOfGuest(speed: number, share: number): Promise<number> {
  const FRAME = 1 / FRAME_HZ;
  const sys = await flatSystem();
  try {
    const host = new RagdollBodyHost(() => sys);
    const guest = { x: 0, y: TORSO_ABOVE_FEET, z: 0, vx: 0, vy: 0, vz: speed, heading: 0, posture: BODY_POSTURE.stand };
    let slot = host.start(0, 0, 0, 0, driverLook(1, 0), host.freeSlot(0), 0, speed);
    let restands = 0;
    for (let frame = 0; frame < 3 * FRAME_HZ; frame++) {
      guest.z += speed * FRAME;
      if (followAnchor(host, slot, guest, SPRINT_SPEED) === FOLLOW.restand) {
        restands++;
        host.stop(slot);
        slot = host.start(0, 0, guest.z, 0, driverLook(1, 0), slot, 0, speed);
      }
      sys.update(FRAME * share, [], true, true, null);
    }
    must(host.standing(slot), "he is on his feet");
    return restands;
  } finally {
    sys.dispose();
  }
}

describe("given a guest who runs past the host, whose machine steps its world a part of each frame's time while it is overloaded", () => {
  // mutation: sed -i 's/^export const CATCH_UP = 2.5;/export const CATCH_UP = 0;/' src/game/engine/body-follow.ts
  it("when the host keeps up, or steps two thirds of the time and the guest jogs, then the body that stands for him keeps up with him", async () => {
    expect(await restandsOfGuest(SPRINT_SPEED, 1), "a sprint, the host keeping up").toBe(0);
    expect(await restandsOfGuest(3.5, 2 / 3), "a run, the host stepping two thirds").toBe(0);
  });

  todoRow("when the host steps two thirds of the time and the guest sprints, then the body that stands for him keeps up with him", "the guest runs on his own machine's time, his body on the host's slower world and never over a sprint: it falls back until it is stood again beside him", async () => {
    expect(await restandsOfGuest(SPRINT_SPEED, 2 / 3), "a sprint, the host stepping two thirds").toBe(0);
  });
});
