import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";
import { CrewPose } from "../ai/civilians/city-transit.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import { type DriverLook, FRONT } from "../present/driver-look.ts";
import { FRAME_DT } from "./bench-frame.ts";
import { MEDICS, OpenWorldMedics, placeMedics } from "./engine-openworld-medics.ts";

const DOWN = { x: 12.5, z: -40.25 };
/** The figures before the rubbish truck's man are the medics. */
const KNEELING = MEDICS.collector;

describe("given someone run down and an ambulance called for them", () => {
  it("when the ambulance is loading at the scene, then both medics kneel either side of where it was called to, facing them", () => {
    const poses = createCrowdPoses(MEDICS.count);
    placeMedics(poses, DOWN.x, DOWN.z, AMBULANCE.loading, FRAME_DT);
    for (let medic = 0; medic < KNEELING; medic++) {
      expect(poses.shown[medic], `medic ${medic} drawn`).toBe(1);
      expect(poses.activity[medic], "kneeling").toBe(ACTIVITY.kneel);
      expect(hypot2(poses.x[medic]! - DOWN.x, poses.z[medic]! - DOWN.z), "beside them").toBeCloseTo(MEDICS.beside, 5);
      const toX = DOWN.x - poses.x[medic]!;
      const toZ = DOWN.z - poses.z[medic]!;
      expect(detSin(poses.yaw[medic]!) * toX + detCos(poses.yaw[medic]!) * toZ, "facing them").toBeCloseTo(MEDICS.beside, 5);
    }
    expect(Math.sign(poses.x[0]! - DOWN.x), "one each side").toBe(-Math.sign(poses.x[1]! - DOWN.x));
  });

  it("when the ambulance is on its way or driving off, then no medic is drawn", () => {
    const poses = createCrowdPoses(MEDICS.count);
    for (const state of [AMBULANCE.idle, AMBULANCE.coming, AMBULANCE.leaving]) {
      placeMedics(poses, DOWN.x, DOWN.z, state, FRAME_DT);
      expect(Array.from(poses.shown), `state ${state}`).toEqual([0, 0, 0, 0]);
    }
  });

  it("when someone else is run down while the ambulance is loading and no second one is sent, then the medics stay at the first scene", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];
    medics.call(DOWN.x, DOWN.z, true);
    medics.call(DOWN.x + 30, DOWN.z + 30, false);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    expect((medics.poses.x[0]! + medics.poses.x[1]!) / 2, "x of the scene they kneel at").toBeCloseTo(DOWN.x, 5);
    expect(medics.poses.z[0], "z of the scene they kneel at").toBeCloseTo(DOWN.z, 5);
  });

  it("when the traffic gives them the scene the ambulance is out on, then the medics kneel at it", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];
    medics.setScene(DOWN.x, DOWN.z);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    expect((medics.poses.x[0]! + medics.poses.x[1]!) / 2, "x of the scene they kneel at").toBeCloseTo(DOWN.x, 5);
    expect(medics.poses.z[0], "z of the scene they kneel at").toBeCloseTo(DOWN.z, 5);
  });
});

describe("given an ambulance's crew and the rubbish truck's man in mild weather, and then frost", () => {
  // mutation: sed -i 's/this.crew === null : ambulanceState === AMBULANCE.idle) marks/true : true) marks/' src/game/engine/engine-openworld-medics.ts
  it("when it freezes while they are out, then nobody changes until he is out of sight; from then on both medics, the driver and the rubbish man have boots on, the crew under a coat in their scrubs' colour", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];
    const crew = new CrewPose();
    const worn = (medic: number): DriverLook => {
      const look: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
      dressOfRow(medics.poses, medic, look);
      return look;
    };
    const everybody = (): DriverLook[] => [worn(0), worn(1), worn(MEDICS.collector), medics.driver];
    const frame = (state: number, man: CrewPose | null): void => {
      medics.crew = man;
      medics.frame(state, 0, 0, sight, FRAME_DT);
    };
    frame(AMBULANCE.idle, null);
    const scrubs = worn(0).shirt;
    frame(AMBULANCE.loading, crew);
    medics.isCold = true;
    for (const state of [AMBULANCE.coming, AMBULANCE.loading, AMBULANCE.leaving]) {
      frame(state, crew);
      expect(everybody().filter((look) => look.boots !== undefined), `changed in view, state ${state}`).toHaveLength(0);
    }
    frame(AMBULANCE.idle, null);
    expect(everybody().filter((look) => look.boots === undefined), "without boots in the frost").toHaveLength(0);
    for (const look of [worn(0), worn(1), medics.driver]) {
      expect(look.shirt, "the coat in the scrubs' colour").toBe(scrubs);
      expect(look.front === FRONT.COAT || look.front === FRONT.HOODIE, "closed in front").toBe(true);
    }
    medics.isCold = false;
    frame(AMBULANCE.idle, null);
    expect(everybody().filter((look) => look.boots !== undefined), "in boots once it is mild").toHaveLength(0);
  });
});

describe("given a full room on foot, every foot cop out and both medics kneeling at a scene", () => {
  it("when the bodies on foot are listed, then both medics are among them where they are drawn, and neither is once the ambulance leaves", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];
    const others = PLAYER_ACTORS + FOOT_COP_COUNT;
    const onFoot = new CrowdWalkers();
    for (let other = 0; other < others; other++) onFoot.addBody(0, 0, 0, 0);
    medics.setScene(DOWN.x, DOWN.z);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    medics.feed(onFoot);
    expect(onFoot.count, "bodies on foot").toBe(others + KNEELING);
    for (let medic = 0; medic < KNEELING; medic++) {
      expect(onFoot.x[others + medic], `medic ${medic}'s x`).toBe(medics.poses.x[medic]);
      expect(onFoot.z[others + medic], `medic ${medic}'s z`).toBe(medics.poses.z[medic]);
    }
    onFoot.clear();
    medics.frame(AMBULANCE.leaving, 0, 0, sight, FRAME_DT);
    medics.feed(onFoot);
    expect(onFoot.count, "medics on foot once the ambulance leaves").toBe(0);
  });
});

describe("given somebody down on a roof 9 m up and an ambulance loading for them", () => {
  // mutation: sed -i 's/^    this.sceneY = y;/    this.sceneY = 0;/' src/game/engine/engine-openworld-medics.ts
  it("when the crew kneels, then it kneels up there with them, and stops nobody in the street below", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const onFoot = new CrowdWalkers();
    medics.setScene(DOWN.x, DOWN.z, 9);
    medics.frame(AMBULANCE.loading, 0, 0, {} as Parameters<OpenWorldMedics["frame"]>[3], FRAME_DT);
    medics.feed(onFoot);
    for (let medic = 0; medic < KNEELING; medic++) expect(medics.poses.feetY[medic], `medic ${medic}'s feet (m)`).toBe(9);
    expect(onFoot.count, "bodies in the street").toBe(0);
  });
});

describe("given the hook has taken one of the two medics kneeling at a scene", () => {
  const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];

  it("when the ambulance goes on loading, then he is not drawn and his partner still is", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    medics.setScene(DOWN.x, DOWN.z);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    medics.take(1);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    expect(Array.from(medics.poses.shown), "medics drawn").toEqual([1, 0, 0, 0]);
  });

  it("when the ambulance has left and comes to another scene, then both medics kneel there again", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    medics.setScene(DOWN.x, DOWN.z);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    medics.take(1);
    medics.frame(AMBULANCE.leaving, 0, 0, sight, FRAME_DT);
    medics.frame(AMBULANCE.loading, 0, 0, sight, FRAME_DT);
    expect(Array.from(medics.poses.shown), "medics drawn").toEqual([1, 1, 0, 0]);
  });
});

describe("given the rubbish truck's man off his truck", () => {
  // mutation: sed -i 's/^  poses.stride\[at\] = crew.walked \* STRIDE_RADIANS_PER_METRE;/  poses.stride[at] = crew.walked;/' src/game/engine/engine-openworld-medics.ts
  it("when he walks four strides' length, then he is drawn four strides on, as anybody who walks so far", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const crew = new CrewPose();
    medics.crew = crew;
    const stride = (2 * Math.PI) / STRIDE_RADIANS_PER_METRE;
    for (let share = 0; share <= 1; share += 0.25) {
      crew.walked = 4 * stride * share;
      crew.x = crew.walked;
      medics.frame(AMBULANCE.idle, 0, 0, {} as Parameters<OpenWorldMedics["frame"]>[3], FRAME_DT);
      expect(medics.poses.stride[MEDICS.collector]! / (2 * Math.PI), `strides after ${crew.walked} m`).toBeCloseTo(4 * share, 5);
    }
  });

  // mutation: sed -i 's/^  poses.shown\[at\] = crew === null ? 0 : 1;/  poses.shown[at] = 0;/' src/game/engine/engine-openworld-medics.ts
  it("when he walks to a bin, then he is drawn there and is a body cars stop for; back on the truck he is neither", () => {
    const medics = new OpenWorldMedics({ update() {}, dispose() {} });
    const sight = {} as Parameters<OpenWorldMedics["frame"]>[3];
    const onFoot = new CrowdWalkers();
    const crew = new CrewPose();
    Object.assign(crew, { x: 20, z: 5, speed: 1.8 });
    medics.crew = crew;
    medics.frame(AMBULANCE.idle, 0, 0, sight, FRAME_DT);
    medics.feed(onFoot);
    expect(Array.from(medics.poses.shown), "drawn").toEqual([0, 0, 1, 0]);
    expect([onFoot.count, onFoot.x[0], onFoot.z[0]], "the body on foot").toEqual([1, 20, 5]);
    onFoot.clear();
    medics.crew = null;
    medics.frame(AMBULANCE.idle, 0, 0, sight, FRAME_DT);
    medics.feed(onFoot);
    expect([medics.poses.shown[MEDICS.collector], onFoot.count], "riding").toEqual([0, 0]);
  });
});
