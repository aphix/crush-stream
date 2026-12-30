import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUBJECT } from "../ai/openworld-auto/auto-director.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** Seconds the crowd needs to be out and shown. */
const SETTLE_S = 3;
/** The box moves by whole texels of its map, so it stands this near (m) what it is asked to stand round. */
const TEXEL = 0.1;

describe("given the real engine in the open world, the player's car parked at one end of town", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const boxFrom = (at: { x: number; z: number }): number => {
    const { x, y, z } = rig.engine["sun"].target.position;
    // Where the light through the box's middle meets the ground.
    const { x: offX, y: offY, z: offZ } = rig.engine["stage"].sunOffset;
    return hypot2(x - (y / offY) * offX - at.x, z - (y / offY) * offZ - at.z);
  };
  const carAt = () => rig.cars()[0]!.group.position;

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
    rig.run(SETTLE_S);
  });
  afterAll(() => rig.dispose());

  it("when he drives, then the sun's shadow box stands round his car", () => {
    expect(boxFrom(carAt())).toBeLessThan(TEXEL);
  });

  // mutation: sed -i 's/^    return this.cine.groundSeen(this.camera, SHADE_AHEAD \* this.sun.shadow.camera.right);/    return this.cars[0]!.group.position;/' src/game/engine/engine.ts
  it("when a free eye looks down at a street corner, then the box stands round the ground it looks at", () => {
    const { view, camera } = { view: rig.engine["view"], camera: rig.engine["camera"] };
    const corner = { x: carAt().x - 40, z: carAt().z + 12 };
    rig.engine["seat"].esc();
    view.enterFree();
    camera.position.set(corner.x + 6, 9, corner.z + 4);
    camera.lookAt(corner.x, 0, corner.z);
    view.free.begun = false;
    rig.run(FRAME * 2);
    expect(boxFrom(corner)).toBeLessThan(0.5);
    view.leaveFree();
    rig.sit(0);
  });

  // mutation: sed -i 's/^      if (this.autoCamOn) return this.view.look;/      if (this.autoCamOn) return this.cars[0]!.group.position;/' src/game/engine/engine.ts
  it("when the Auto camera films a person far from his car, then the box stands round her", () => {
    const world = rig.engine["openWorld"];
    const { poses } = world["crowd"]!;
    let her = -1;
    for (let id = 0; id < poses.count; id++) if (poses.shown[id] === 1 && hypot2(poses.x[id]! - carAt().x, poses.z[id]! - carAt().z) > 60) her = id;
    expect(her, "somebody is out over 60 m from his car").toBeGreaterThanOrEqual(0);
    world.setAuto(true);
    world["auto"]!["director"]["take"](SUBJECT.civilian, her);
    rig.run(FRAME * 2);
    expect(world["auto"]!.subject?.id, "whom it films").toBe(her);
    expect(boxFrom({ x: poses.x[her]!, z: poses.z[her]! }), "the box from her (her drawn body lags her spot a little)").toBeLessThan(0.5);
    world.setAuto(false);
  });

  // mutation: sed -i 's/^      if (this.onFoot.active \&\& this.ragdolls.walkerTorso(_p)) return _p;/      if (this.onFoot.active) return this.cars[0]!.group.position;/' src/game/engine/engine.ts
  it("when he is out on foot and his car is towed 80 m away, then the box stays round him", () => {
    rig.getOut();
    rig.place(0, carAt().x + 80, carAt().z);
    rig.run(FRAME * 2);
    expect(boxFrom(carAt()), "his car is outside the box").toBeGreaterThan(rig.engine["sun"].shadow.camera.right);
    expect(boxFrom(rig.torso())).toBeLessThan(TEXEL);
  });
});
