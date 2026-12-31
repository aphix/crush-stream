import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { driverLook } from "./driver-look.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { RUN_SPEED, WALK_SPEED } from "./walker-locomotion.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detAcos, detAtan2, hypot2, hypot3 } from "../kernel/physics-core.js";

const FRAME = 1 / FRAME_HZ;
/** The pool slot the walker takes. */
const WALKER = WALKER_SLOT;
const SETTLE_SECONDS = 1;

type Shove = "none" | "tipForward" | "tipSideways" | "tipHard" | "carHit";
type Outcome = "stands" | "falls" | "standsAfterFalling";

/** What a shove does to the torso: a twist (N·m·s) about an axis, or a straight blow (N·s) along +x at chest height. */
const SHOVES: Record<Shove, { torque: { x: number; y: number; z: number }; blow: { x: number; y: number; z: number } }> = {
  none: { torque: { x: 0, y: 0, z: 0 }, blow: { x: 0, y: 0, z: 0 } },
  tipForward: { torque: { x: 160, y: 0, z: 0 }, blow: { x: 0, y: 0, z: 0 } },
  tipSideways: { torque: { x: 0, y: 0, z: 160 }, blow: { x: 0, y: 0, z: 0 } },
  tipHard: { torque: { x: 320, y: 0, z: 0 }, blow: { x: 0, y: 0, z: 0 } },
  carHit: { torque: { x: 0, y: 0, z: 0 }, blow: { x: 1200, y: 0, z: 0 } },
};

let system: RagdollSystem;

async function stoodUp(): Promise<RagdollSystem> {
  const sys = await flatSystem();
  expect(sys.startWalker(new THREE.Vector3(0, 0, 0), 0, { cop: false, look: driverLook(0, 0) }), "the walker is placed in his slot").toBe(WALKER);
  return sys;
}

/** The torso and what it reads: height, tilt from upright (deg) and the facing angle about the vertical (rad, 0 along +z). */
function readTorso(sys: RagdollSystem) {
  const body = sys["dolls"][WALKER]!.bodies[0]!;
  const p = body.translation();
  const q = body.rotation();
  const up = 1 - 2 * (q.x * q.x + q.z * q.z);
  const forwardX = 2 * (q.x * q.z + q.w * q.y);
  const forwardZ = 1 - 2 * (q.x * q.x + q.y * q.y);
  return { x: p.x, y: p.y, z: p.z, tilt: (detAcos(Math.max(-1, Math.min(1, up))) * 180) / Math.PI, facing: detAtan2(forwardX, forwardZ) };
}

function frames(sys: RagdollSystem, seconds: number, each?: () => void): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
    each?.();
    sys.update(FRAME, [], true, true, null);
  }
}

function shove(sys: RagdollSystem, kind: Shove): void {
  const body = sys["dolls"][WALKER]!.bodies[0]!;
  const { torque, blow } = SHOVES[kind];
  body.applyTorqueImpulse(torque, true);
  body.applyImpulse(blow, true);
}

beforeEach(async () => {
  system = await stoodUp();
});

afterEach(() => {
  system.dispose();
});

const standingCases: readonly { it: string; shove: Shove; expectedOutcome: Outcome; expectedMaxTilt: number }[] = [
  { it: "when nothing touches him, then he stays up", shove: "none", expectedOutcome: "stands", expectedMaxTilt: 5 },
  { it: "when he is twisted forward, then he straightens up again", shove: "tipForward", expectedOutcome: "stands", expectedMaxTilt: 40 },
  { it: "when he is twisted sideways, then he straightens up again", shove: "tipSideways", expectedOutcome: "stands", expectedMaxTilt: 40 },
  { it: "when he is twisted hard, then he still straightens up again", shove: "tipHard", expectedOutcome: "stands", expectedMaxTilt: 60 },
  { it: "when a car's blow takes his legs out from under him, then he goes down and, the player holding a walking control, gets up again", shove: "carHit", expectedOutcome: "standsAfterFalling", expectedMaxTilt: 180 },
];

describe("given a walker standing on open ground", () => {
  for (const testCase of standingCases) {
    it(testCase.it, () => {
      frames(system, SETTLE_SECONDS);
      shove(system, testCase.shove);
      let worstTilt = 0;
      let fell = false;
      frames(system, 8, () => {
        system.walker.ask();
        const t = readTorso(system);
        worstTilt = Math.max(worstTilt, t.tilt);
        fell ||= system.walker.state !== "stand";
      });
      const end = readTorso(system);
      expect(system.walker.state, "state at the end").toBe("stand");
      expect(end.tilt, `upright at the end: tilt ${end.tilt.toFixed(1)} deg`).toBeLessThan(15);
      expect(end.y, `standing height at the end: ${end.y.toFixed(2)} m`).toBeGreaterThan(1);
      expect(worstTilt, `worst tilt ${worstTilt.toFixed(1)} deg within ${testCase.expectedMaxTilt}`).toBeLessThanOrEqual(testCase.expectedMaxTilt);
      expect(fell, "whether he went down").toBe(testCase.expectedOutcome === "standsAfterFalling");
    });
  }

  it("when a standing walker is blown at 3 m/s on the chest and staggered to half, then his strength reads 0.5 or less at once and he is on his feet a frame later at 0.6 or less", () => {
    const chest = system["dolls"][WALKER]!.bodies[0]!.translation();
    system.blowWalker(WALKER, new THREE.Vector3(chest.x, chest.y, chest.z), new THREE.Vector3(0, 0.3, 1).normalize(), 3);
    system.staggerWalker(WALKER, 0.5);
    expect(system.walker.strength, "at once").toBeLessThanOrEqual(0.5);
    frames(system, FRAME);
    expect(system.walker.state, "a frame later").toBe("stand");
    expect(system.walker.strength, "a frame later").toBeLessThanOrEqual(0.6);
  });

  it("when a standing walker is blown at 3 m/s on the chest, then his torso gains 3 m/s along the blow at once and he is on his feet a frame later", () => {
    const torso = system["dolls"][WALKER]!.bodies[0]!;
    const chest = torso.translation();
    const direction = new THREE.Vector3(0, 0.3, 1).normalize();
    const before = torso.linvel().z;
    system.blowWalker(WALKER, new THREE.Vector3(chest.x, chest.y, chest.z), direction, 3);
    expect(torso.linvel().z, "his torso's speed along +z (m/s)").toBeCloseTo(before + direction.z * 3, 4);
    frames(system, FRAME);
    expect(system.walker.state, "a frame later").toBe("stand");
  });
});

describe("given a walker struck off his feet as he stands", () => {
  const HEAD = 1;
  /** Under this (m) the head's middle is near enough the ground to be stopped by it, or by the arms that keep it off. */
  const NEAR_GROUND = 0.35;

  // mutation: sed -i 's/    if (this.state !== "down") this.doll?.fall.begin(cold || this.onPaws, .*//' src/game/present/ragdoll-walker.ts
  it.each([["on his face", 1], ["on his back", -1]] as const)("when the blow puts him %s, then his arms and neck keep his head from being stopped by the ground at more than 4 m/s", (_, way) => {
    frames(system, SETTLE_SECONDS);
    const { x, y, z } = system["dolls"][WALKER]!.bodies[0]!.translation();
    system.strikeWalker(WALKER, new THREE.Vector3(x, y + 0.12, z), new THREE.Vector3(0, 0.1, way).normalize(), 6);
    const head = system["dolls"][WALKER]!.bodies[HEAD]!;
    let before = 0;
    let hardest = 0;
    let lowest = Infinity;
    frames(system, 2, () => {
      const v = head.linvel();
      const speed = hypot3(v.x, v.y, v.z);
      const height = head.translation().y;
      lowest = Math.min(lowest, height);
      if (height < NEAR_GROUND) hardest = Math.max(hardest, before - speed);
      before = speed;
    });
    expect(system.walker.state, "he is down").toBe("down");
    expect(lowest, "control: his head came near the ground (m)").toBeLessThan(NEAR_GROUND);
    expect(hardest, "the most his head's speed fell in a frame there (m/s)").toBeLessThan(4);
  });
});

const walkCases: readonly { it: string; command: number; headingTurn: number; expectedMinSpeed: number; expectedMaxSpeed: number }[] = [
  { it: "when he is asked to walk along +z, then he covers ground at about a walk without falling", command: WALK_SPEED, headingTurn: 0, expectedMinSpeed: 0.8, expectedMaxSpeed: 2 },
  { it: "when he is asked to run along +z, then he covers ground faster than a walk without falling", command: RUN_SPEED, headingTurn: 0, expectedMinSpeed: 1.6, expectedMaxSpeed: 3.6 },
  { it: "when he is asked to walk a quarter turn to the left of his facing, then he turns and walks that way", command: WALK_SPEED, headingTurn: Math.PI / 2, expectedMinSpeed: 0.6, expectedMaxSpeed: 2 },
];

describe("given a walker asked to go", () => {
  for (const testCase of walkCases) {
    it(testCase.it, () => {
      frames(system, SETTLE_SECONDS);
      system.walker.heading = testCase.headingTurn;
      system.walker.command = testCase.command;
      let worstTilt = 0;
      frames(system, 3);
      const from = readTorso(system);
      frames(system, 6, () => {
        worstTilt = Math.max(worstTilt, readTorso(system).tilt);
        system.walker.ask();
      });
      const to = readTorso(system);
      const speed = hypot2(to.x - from.x, to.z - from.z) / 6;
      expect(system.walker.state, "still on his feet").toBe("stand");
      expect(worstTilt, `never tipped far: ${worstTilt.toFixed(1)} deg`).toBeLessThan(25);
      expect(speed >= testCase.expectedMinSpeed && speed <= testCase.expectedMaxSpeed, `speed ${speed.toFixed(2)} m/s within ${testCase.expectedMinSpeed}-${testCase.expectedMaxSpeed}`).toBeTruthy();
      const bearing = detAtan2(to.x - from.x, to.z - from.z);
      expect(Math.abs(bearing - testCase.headingTurn), `walked toward ${testCase.headingTurn.toFixed(2)} rad, went ${bearing.toFixed(2)}`).toBeLessThan(0.5);
    });
  }
});

describe("given a walker and a man standing still 2 m ahead of him", () => {
  const STANDER = 0;
  /** The player walks along +x at `command` toward a man standing at x = 2, for `seconds`. */
  function meet(command: number, seconds: number, is: { age?: number; species?: number } = {}): void {
    system.startWalker(new THREE.Vector3(2, 0, 0), -Math.PI / 2, { cop: false, look: { ...driverLook(1, 0), ...is } }, STANDER);
    frames(system, 1);
    frames(system, seconds, () => {
      system.walker.heading = Math.PI / 2;
      system.walker.command = command;
      system.walker.ask();
    });
  }

  it("when he walks into the man at 1.4 m/s, then after 2 s both are on their feet (guard)", () => {
    meet(1.4, 2);
    expect([system.walker.state, system.walkers[STANDER]!.state]).toEqual(["stand", "stand"]);
  });

  it("when he walks into the man at 1.4 m/s, then he reaches him and pushes him on without felling him: his torso is past x 1.5 and the man's past x 2.1", () => {
    meet(1.4, 2);
    expect(system["dolls"][WALKER]!.bodies[0]!.translation().x, "his torso's x").toBeGreaterThan(1.5);
    expect(system["dolls"][STANDER]!.bodies[0]!.translation().x, "the man's torso's x").toBeGreaterThan(2.1);
    expect(system.walkers[STANDER]!.state, "the man pushed").toBe("stand");
  });

  // mutation: sed -i 's/if (Math.min(closing, Math.max(towardA, towardB)) < MEET_LEAST/if (closing < MEET_LEAST/' src/game/present/ragdoll-throw.ts
  it.each([
    ["head on", new THREE.Vector3(3, 0, 0), -Math.PI / 2],
    ["across his way", new THREE.Vector3(1.5, 0, -1.4), 0],
  ])("when he walks at 1.8 m/s and the other at 1.4 m/s %s, then they touch and neither is felled: nobody ran", (_, from, yaw) => {
    system.startWalker(from, yaw, { cop: false, look: driverLook(1, 0) }, STANDER);
    frames(system, 1);
    const other = system.walkers[STANDER]!;
    let touched = false;
    let felled = 0;
    const strike = system.strikeWalker.bind(system);
    system.strikeWalker = (...blow) => {
      felled++;
      strike(...blow);
    };
    frames(system, 2.5, () => {
      for (const [walker, heading, pace] of [[system.walker, Math.PI / 2, 1.8], [other, yaw, 1.4]] as const) {
        walker.heading = heading;
        walker.command = pace;
        walker.ask();
      }
      touched ||= other.beside;
    });
    expect(touched, "control: they met").toBe(true);
    expect(felled, "knocked down").toBe(0);
  });

  /** How often whoever `is` stands there is felled by him. */
  function felledAt(command: number, seconds: number, is: { age?: number; species?: number }): number {
    let felled = 0;
    const strike = system.strikeWalker.bind(system);
    system.strikeWalker = (slot, ...blow) => {
      if (slot === STANDER) felled++;
      strike(slot, ...blow);
    };
    meet(command, seconds, is);
    return felled;
  }

  const SMALL = [
    ["a child of 4", { age: 4 }],
    ["a cat", { species: SPECIES.cat }],
    ["a dog", { species: SPECIES.dog }],
  ] as const;

  // mutation: sed -i 's/^const MEET_LEAST = 2;/const MEET_LEAST = 0;/' src/game/present/ragdoll-throw.ts
  it.each(SMALL)("when it is %s and he walks into it at 1.4 m/s, then it is not felled, as a man would not be", (_, is) => {
    expect(felledAt(1.4, 2, is)).toBe(0);
  });

  // mutation: sed -i 's/^const MEET_LEAST = 2;/const MEET_LEAST = 20;/' src/game/present/ragdoll-throw.ts
  it.each(SMALL)("when it is %s and he runs into it at 3.5 m/s, then it is knocked down as a man is", (_, is) => {
    expect(felledAt(3.5, 1.2, is)).toBeGreaterThan(0);
  });

  it("when he runs into the man at 3.5 m/s, then the man is knocked down and the runner is on his feet", () => {
    meet(3.5, 1.2);
    expect(system.walkers[STANDER]!.state, "the man run into").not.toBe("stand");
    expect(system.walker.state, "the runner").toBe("stand");
  });

  it("when he has run the man down, then the man's fall is laid to him, once; a man he only pushes, or who falls by another blow, has nobody to blame", () => {
    meet(3.5, 1.2);
    expect(system.takeRunner(STANDER), "who ran into the man").toBe(WALKER);
    expect(system.takeRunner(STANDER), "asked again").toBe(-1);
    expect(system.takeRunner(WALKER), "who ran into the runner").toBe(-1);
  });

  /** He runs into the man at 3.5 m/s, a frame at a time, until the man leaves his feet: the man's torso's speed along +x (away from the runner) that frame, and the runner's least strength up to it, read as the meeting is judged (before the frame's recovery). */
  function runInto(): { away: number; runnerLeast: number } {
    system.startWalker(new THREE.Vector3(2, 0, 0), -Math.PI / 2, { cop: false, look: driverLook(1, 0) }, STANDER);
    frames(system, 1);
    let runnerLeast = 1;
    const meet = system["meetWalkers"].bind(system);
    system["meetWalkers"] = (dt: number) => {
      meet(dt);
      runnerLeast = Math.min(runnerLeast, system.walker.strength);
    };
    for (let f = 0; f < 1.2 * FRAME_HZ && system.walkers[STANDER]!.state === "stand"; f++) {
      frames(system, FRAME, () => {
        system.walker.heading = Math.PI / 2;
        system.walker.command = RUN_SPEED;
        system.walker.ask();
      });
    }
    expect(system.walkers[STANDER]!.state, "control: the man run into left his feet").not.toBe("stand");
    return { away: system["dolls"][STANDER]!.bodies[0]!.linvel().x, runnerLeast };
  }

  it("when he runs into the man, then the man is thrown away from him: his torso leaves along +x the frame he goes down", () => {
    expect(runInto().away, "the man's torso's speed along +x (m/s)").toBeGreaterThan(0.5);
  });

  it("when he runs into the man and knocks him down, then the runner staggers: his strength falls to a half", () => {
    expect(runInto().runnerLeast, "the runner's least strength").toBeLessThanOrEqual(0.55);
  });

  it("when his torso is moved off its root as hard as a felling blow, then beside another body he keeps his feet, weakened, and with nobody beside him he falls", () => {
    frames(system, SETTLE_SECONDS);
    const walker = system.walker;
    const doll = system["dolls"][WALKER]!;
    const fell = (beside: boolean): boolean => {
      doll.vel[0] = 20;
      walker.beside = beside;
      walker["feelHits"](doll, FRAME);
      return walker.state !== "stand";
    };
    expect(fell(true), "beside another body").toBe(false);
    expect(walker.strength, "beside another body: weakened").toBeLessThan(0.5);
    expect(fell(false), "with nobody beside him").toBe(true);
  });
});

describe("given a walker standing on a floor 4 m up", () => {
  it("when his torso is half a metre over that floor, then he is fallen; at 0.9 m over it he is not", () => {
    const walker = system.walker;
    const doll = system["dolls"][WALKER]!;
    walker["floor"].level = 4;
    walker["decideState"](doll, 1, 4.9, FRAME);
    expect(walker.state, "0.9 m over his floor").toBe("stand");
    walker["decideState"](doll, 1, 4.5, FRAME);
    expect(walker.state, "0.5 m over his floor").toBe("down");
  });

  it("when one foot is planted a 0.36 m tread up and his torso is 1.1 m over the lower floor, then he is not fallen; with both feet on that tread he is", () => {
    const walker = system.walker;
    const doll = system["dolls"][WALKER]!;
    walker["floor"].level = 0.36;
    walker["floor"].rise = 0.36;
    walker["decideState"](doll, 1, 1.1, FRAME);
    expect(walker.state, "mid-step up the tread").toBe("stand");
    walker["floor"].rise = 0;
    walker["decideState"](doll, 1, 1.1, FRAME);
    expect(walker.state, "both feet on the tread, torso 0.74 m over it").toBe("down");
  });
});

describe("given a walker on a ladder that goes up through a closed roof 3 m up", () => {
  const ROOF = { x0: -3, x1: 3, z0: -3, z1: 3, y0: 2.5, y1: 3 };
  const CLIMBS = 1.3;
  /** He is hung a little higher every frame until his feet are level with the roof, then steps off; how far (m) his torso was from where he was hung, at most. */
  function climbThrough(): number {
    system.setFixedBoxes([ROOF]);
    frames(system, SETTLE_SECONDS);
    let height = readTorso(system).y;
    let most = 0;
    frames(system, ROOF.y1 / CLIMBS, () => {
      most = Math.max(most, Math.abs(readTorso(system).y - height));
      height += CLIMBS * FRAME;
      system.walker.hang(0, height, 0, 0);
    });
    system.walker.stepOff();
    return most;
  }

  // mutation: sed -i 's/^      this.touch(doll, 0);/      void 0;/' src/game/present/ragdoll-walker.ts
  it("when he climbs up through it, then the roof does not hold his body back: it is where he climbs all the way, for the camera and the other players follow it", () => {
    expect(climbThrough()).toBeLessThan(0.05);
  });

  // mutation: sed -i 's/^    if (this.state === "climb") this.touch(this.doll!, this.touches);/    void 0;/' src/game/present/ragdoll-walker.ts
  it("when he has stepped off onto it and goes limp there, then he lies on it: his body is solid again", () => {
    climbThrough();
    frames(system, 0.5);
    expect(system.walker.state, "on his feet up there").toBe("stand");
    system.walker.drop();
    frames(system, 1.5);
    expect(readTorso(system).y, "his torso's height, lying (m)").toBeGreaterThan(ROOF.y1);
  });
});

describe("given a walker standing on open ground, a part of him being carried out of something", () => {
  it("when the carry runs through a 0.05 s frame and then turns back in quarter frames, then it keeps its way and moves him no more than a walk's step a frame", () => {
    const walker = system.walker;
    const gait = walker["gait"];
    const carry = (dt: number, x: number): number => {
      const from = gait["pathX"];
      walker["getOut"](dt, Float64Array.of(x, 0, 0), 0);
      return gait["pathX"] - from;
    };
    expect(carry(0.05, 1), "the hitch's step (m)").toBeCloseTo(WALK_SPEED * 0.05, 6);
    for (let f = 0; f < 4; f++) {
      const step = carry(FRAME / 4, -1);
      expect(step, `frame ${f} after the hitch: still along +x (m)`).toBeGreaterThan(0);
      expect(step, `frame ${f} after the hitch: no more than a walk's step (m)`).toBeLessThanOrEqual((WALK_SPEED * FRAME) / 4 + 1e-9);
    }
  });
});
