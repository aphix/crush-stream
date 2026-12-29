import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../kernel/constants.ts";
import { activeGround, FLAT_GROUND } from "../world/ground.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { RUN_SPEED, SPRINT_SPEED } from "./walker-locomotion.ts";

const FRAME = 1 / FRAME_HZ;
const SOMEBODY_ELSE = 0;
/** A room's floor laid on the ground all round him. */
const ROOM = [{ x0: -100, x1: 100, z0: -100, z1: 100, y0: -0.2, y1: 0 }];

let system: RagdollSystem | null = null;

afterEach(() => {
  system?.dispose();
  system = null;
  FLAT_GROUND.setFrost(0, 0);
});

type Run = { metres: number; stayedUp: boolean };

/** How far (m) the body in `slot` goes on after its control is let go at `speed` over a street with this much `ice`. */
async function stopFrom(speed: number, ice: number, { slot = WALKER_SLOT, inRoom = false } = {}): Promise<Run> {
  system?.dispose();
  const sys = (system = await flatSystem());
  activeGround().setFrost(ice, 0);
  sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: driverLook(0, 0) }, slot);
  const walker = sys.walkers[slot]!;
  if (inRoom) walker.floor.boxes = ROOM;
  let stayedUp = true;
  const go = (seconds: number, command: number): void => {
    for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) {
      walker.heading = 0;
      walker.command = command;
      walker.ask();
      sys.update(FRAME, [], true, true, null);
      stayedUp &&= walker.state === "stand";
    }
  };
  const at = (): number => sys["dolls"][slot]!.bodies[0]!.translation().z;
  go(1, 0);
  go(5, speed);
  const from = at();
  go(6, 0);
  return { metres: at() - from, stayedUp };
}

describe("given a street under a full glaze of ice", () => {
  // mutation: sed -i 's/ ? activeGround().slick : 1;/ ? 1 : 1;/' src/game/present/ragdoll-walker.ts
  it("when the player lets go in a run or a sprint, then he slides on over 1.5 m or over 6 m, on his feet; in the dry he stops in a third of it", async () => {
    for (const { speed, least } of [{ speed: RUN_SPEED, least: 1.5 }, { speed: SPRINT_SPEED, least: 6 }]) {
      const dry = await stopFrom(speed, 0);
      const icy = await stopFrom(speed, 1);
      expect(icy.metres, `from ${speed} m/s on ice`).toBeGreaterThan(least);
      expect(icy.stayedUp, `on his feet from ${speed} m/s`).toBe(true);
      expect(dry.metres, `from ${speed} m/s in the dry`).toBeLessThan(icy.metres / 3);
    }
  });

  // mutation: sed -i 's/ \&\& !this.floor.indoors(this.gait.pathX, this.floor.level, this.gait.pathZ);/;/' src/game/present/ragdoll-walker.ts
  // mutation: sed -i 's/(_, slot) => new Walker(slot === WALKER_SLOT)/() => new Walker(true)/' src/game/present/ragdoll-pool.ts
  it("when he lets go on a shop's floor, or somebody else does in the street, then each stops as in the dry", async () => {
    const dry = await stopFrom(RUN_SPEED, 0);
    expect(dry.metres, "in the dry").toBeGreaterThan(0.1);
    expect((await stopFrom(RUN_SPEED, 1, { inRoom: true })).metres, "in the shop").toBeCloseTo(dry.metres, 2);
    expect((await stopFrom(RUN_SPEED, 1, { slot: SOMEBODY_ELSE })).metres, "somebody else").toBeCloseTo((await stopFrom(RUN_SPEED, 0, { slot: SOMEBODY_ELSE })).metres, 2);
  });
});
