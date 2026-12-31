import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { DOWNED_LIFE_SECONDS, LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { BODY_POSTURE } from "../net/body-codec.ts";
import type { FigureStrike } from "../scenes/figure-strike.ts";
import { sightWhere } from "../present/civilian-art.test-util.ts";
import type { CrowdSight } from "../present/civilian-art.ts";
import { FIST } from "../world/openworld/held-items.ts";
import type { Place } from "../world/openworld/walk-graph.ts";
import { dressOfPerson } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import { dressRow } from "../present/dummy-dress.ts";
import { ROW_TEXELS } from "../present/dummy-rig.ts";
import { BODY_COUNT, copyLook, OpenWorldBodies, PLAYER_CLASS } from "./openworld-bodies.ts";
import { FakeBodyHost } from "./openworld-bodies.test-util.ts";

const STEP = 1 / 30;
/** Bodies are given out this often (s); a few steps past it every candidate has been looked at. */
const SETTLE_STEPS = 12;
const CAPACITY = 12;
const SIZE = 4;
/** The first pool slot a body takes: the ones before it are the thrown figures' and the player's. */
const FIRST_SLOT = 4;
const LAG_BEYOND_LEASH_M = 5;
/** A body this far (m) beside and behind her spot, and the most its heading may be off her own (rad): her way is 1.4 m/s and the pull 2.5 per metre, so about 0.2 rad. */
const SIDE_ERROR_M = 0.1;
const BEHIND_ERROR_M = 0.2;
const MOST_OFF_HER_WAY_RAD = 0.35;

/** A civilian at (x, z) walking along +z at 1.4 m/s, on the street, shown. */
function walker(poses: ReturnType<typeof createCrowdPoses>, civilian: number, x: number, z: number): void {
  poses.x[civilian] = x;
  poses.z[civilian] = z;
  poses.yaw[civilian] = 0;
  poses.speed[civilian] = 1.4;
  poses.shown[civilian] = 1;
  poses.activity[civilian] = ACTIVITY.none;
  poses.feetY[civilian] = 0;
}

function world(places: readonly Place[] = [], sight: CrowdSight | null = null) {
  const host = new FakeBodyHost();
  const poses = createCrowdPoses(CAPACITY);
  const bodies = new OpenWorldBodies(host, places, CAPACITY, SIZE);
  let seconds = 0;
  return {
    host,
    poses,
    bodies,
    /** \`steps\` steps of the crowd's poses as they stand, the eye at (eyeX, eyeZ), the fake world walking what was steered. */
    run(steps: number, eyeX = 0, eyeZ = 0): void {
      for (let step = 0; step < steps; step++) {
        seconds += STEP;
        bodies.step(poses, eyeX, eyeZ, seconds, STEP, sight);
        host.advance(STEP);
      }
    },
    get seconds(): number {
      return seconds;
    },
  };
}

const strikeOn = (guard: number): FigureStrike => ({ guard, car: 0, x: 0, y: 0, z: 0, faceX: 0, faceZ: 1, vx: 0, vy: 0, vz: 8, wx: 0, wy: 0, wz: 0, loose: false });
/** A building at the origin, 10 m deep along x and 6 m wide along z, with a door. */
const HOUSE: Place = { kind: 0, name: "House", doorNode: 1, doorX: 0, doorZ: 3, yaw: 0, x: 0, z: 0, width: 6, depth: 10, storeys: 2, style: "rowbrick", sector: "" };

/** The pose row `look` is drawn from, as text. */
function drawnFrom(look: DriverLook): string {
  const row = new Float32Array(ROW_TEXELS * 4);
  dressRow(row, 0, false, look);
  return row.join();
}

describe("given people dressed for the street, warm and in the cold", () => {
  // mutation: sed -i '/^  to.accent = from.accent;/d' src/game/engine/openworld-bodies.ts
  it("when each one's look is copied to the body or the player's row that stands for her, over whoever had it before, then she is drawn in the same clothes", () => {
    const blank = (): DriverLook => ({ woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false });
    const [own, copy] = [blank(), blank()];
    const drawn = new Set<string>();
    for (let i = 1; i <= 400; i++) {
      dressOfPerson((Math.imul(i, 0x9e3779b1) >>> 0) & (2 ** 30 - 1), 0, i % 2 === 0 ? WINTER_WEAR : 0, 30, own);
      copyLook(own, copy);
      drawn.add(drawnFrom(own));
      expect(drawnFrom(copy) === drawnFrom(own), `person ${i} in the same clothes`).toBe(true);
    }
    expect(drawn.size, "control: different clothes seen").toBeGreaterThan(300);
  });
});

describe("given a 14-year-old walking by an eye", () => {
  // mutation: sed -i 's/poses.marks\[row\]!, poses.age\[row\]!, out);/poses.marks[row]!, 30, out);/' src/game/present/civilian-dress.ts
  it("when a body is stood for her, then it is dressed at her age, so it is as tall as she was drawn", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 3, 0);
    poses.age[0] = 14;
    run(SETTLE_STEPS);
    expect(host.bodies.get(bodies.slotOf(0))!.look.age).toBe(14);
  });
});

describe("given two people walking by an eye, one of whom is run down", () => {
  // mutation: sed -i 's/^      this.changeClothes(body, poses);$//' src/game/engine/openworld-bodies.ts
  it("when snow is picked, then the body of the one on her feet has winter clothes on at the next step, and the one lying keeps what she has", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 3, 0);
    walker(poses, 1, -3, 0);
    run(SETTLE_STEPS);
    bodies.knock(strikeOn(1));
    poses.marks[0] = poses.marks[1] = WINTER_WEAR;
    run(1);
    const marksOf = (civilian: number): number => host.bodies.get(bodies.slotOf(civilian))!.look.marks! & WINTER_WEAR;
    expect(marksOf(0), "on her feet").toBe(WINTER_WEAR);
    expect(marksOf(1), "lying").toBe(0);
  });

  // mutation: sed -i 's/ || poses.shown\[person\] === 0 || this.struckAt/ || this.struckAt/' src/game/engine/openworld-bodies.ts
  it("when a cable holds one of them and her row is home and dressed for later, then the body on the cable keeps what she has on", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 3, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    poses.shown[0] = 0;
    poses.marks[0] = WINTER_WEAR;
    run(SETTLE_STEPS);
    expect(bodies.slotOf(0), "control: her body is still on the cable").toBe(slot);
    expect(host.bodies.get(slot)!.look.marks! & WINTER_WEAR, "winter clothes").toBe(0);
  });
});

describe("given somebody of 3, 7, 14, 30 or 95 walking by an eye", () => {
  // mutation: sed -i 's/^    if (poses.shown\[civilian\] === 0) return false;/    if (poses.shown[civilian] === 0 || poses.age[civilian]! < 13) return false;/' src/game/engine/openworld-bodies.ts
  it.each([3, 7, 14, 30, 95])("when bodies are given out, then somebody of %i has one, which a punch thrown on her own ground reaches and one from a floor up does not", (age) => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 3, 0);
    poses.age[0] = age;
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    expect(slot, "the slot of her body").toBeGreaterThanOrEqual(FIRST_SLOT);
    const { x, z } = host.bodies.get(slot)!;
    expect(bodies.punch(x - 1, 3, z, 1, 0, FIST), "from a floor up").toBe(-1);
    expect(bodies.punch(x - 1, 0, z, 1, 0, FIST), "on her ground").toBe(0);
    expect(host.blows, "bodies struck").toHaveLength(1);
    expect(host.blows[0]!.slot, "the one struck").toBe(slot);
  });
});

describe("given two people walking near the eye, each with a body, one of them fallen", () => {
  it("when time runs too fast for passers-by to have bodies, then the one on her feet gives hers back and nobody is given one, the fallen one keeps his, and at normal speed she has one again", () => {
    const { bodies, host, poses, run } = world();
    walker(poses, 0, 3, 0);
    walker(poses, 1, -3, 0);
    run(SETTLE_STEPS);
    expect([bodies.held[0], bodies.held[1]], "both have a body").toEqual([1, 1]);
    host.bodies.get(bodies.slotOf(1))!.standing = false;
    run(2);
    bodies.passersHaveBodies = false;
    run(SETTLE_STEPS);
    expect([bodies.held[0], bodies.held[1]], "while time runs fast").toEqual([0, 1]);
    bodies.passersHaveBodies = true;
    run(SETTLE_STEPS);
    expect(bodies.held[0], "at normal speed again").toBe(1);
  });
});
describe("given a dog resting 3 m from the eye", () => {
  const OWN_SLOT = 3;
  const RUN_MPS = 3.5;
  const PLAIN = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
  const dogAt = (poses: CrowdPoses, row: number, x: number, z: number): void => {
    walker(poses, row, x, z);
    poses.speed[row] = 0;
    poses.look[row] = ((SPECIES.dog << LOOK.speciesShift) | 1) >>> 0;
  };
  /** The player on foot stands at (x, z), facing the dog's way (+x). */
  const playerAt = (host: FakeBodyHost, x: number, z: number): void => void host.start(x, 0, z, Math.PI / 2, PLAIN, OWN_SLOT, 0, 0);

  // mutation: sed -i 's/ || (animals \&\& !this.isMetSoon(poses, civilian))) continue;/) continue;/' src/game/engine/openworld-bodies.ts
  it("when nobody comes at it, or the player stands a metre from it, then it takes no body, and somebody 20 m off has one", () => {
    const { host, poses, bodies, run } = world();
    dogAt(poses, 0, 3, 0);
    walker(poses, 1, 20, 0);
    run(SETTLE_STEPS);
    playerAt(host, 2, 0);
    run(SETTLE_STEPS);
    expect(bodies.has(0), "the dog").toBe(false);
    expect(bodies.has(1), "the person").toBe(true);
  });

  // mutation: sed -i 's/ \&\& !this.isTouched(body, poses, civilian)) return this.release(body);/) void 0;/' src/game/engine/openworld-bodies.ts
  it("when the player runs at it, then it has a body before he is there, keeps it while he is at it, and none two seconds after he has gone", () => {
    const { host, poses, bodies, run } = world();
    dogAt(poses, 0, 3, 0);
    playerAt(host, -2, 0);
    host.steer(OWN_SLOT, Math.PI / 2, RUN_MPS);
    let gap = Infinity;
    while (!bodies.has(0) && gap > 0.6) {
      run(1);
      gap = 3 - host.bodies.get(OWN_SLOT)!.x;
    }
    expect(bodies.has(0), "a body for it").toBe(true);
    expect(gap, "how far off he still is (m)").toBeGreaterThan(0.8);
    while (host.bodies.get(OWN_SLOT)!.x < 2.6) run(1);
    host.steer(OWN_SLOT, Math.PI / 2, 0);
    run(3 / STEP);
    expect(bodies.has(0), "while he stands against it").toBe(true);
    host.steer(OWN_SLOT, -Math.PI / 2, RUN_MPS);
    run(2 / STEP);
    expect(bodies.has(0), "after he has gone").toBe(false);
  });

  // mutation: sed -i 's/^    for (let body = 0; body < this.size; body++) if (this.resident\[body\]! !== NOBODY \&\& this.classOf\[body\] === PLAYER_CLASS .*//' src/game/engine/openworld-bodies.ts
  it("when another player whose body stands here runs at it, then it has one too", () => {
    const { poses, bodies, run } = world();
    dogAt(poses, 0, 3, 0);
    const at = { x: 1.8, y: 1.1, z: 0, vx: RUN_MPS, vy: 0, vz: 0, heading: Math.PI / 2, posture: BODY_POSTURE.stand };
    expect(bodies.takeFor(CAPACITY, PLAYER_CLASS, PLAIN, at, 7, 0, 0), "his body").toBe(true);
    for (let step = 0; step < SETTLE_STEPS && !bodies.has(0); step++) {
      at.x += RUN_MPS * STEP;
      bodies.aim(CAPACITY, at, PLAYER_CLASS, 7);
      run(1);
    }
    expect(bodies.has(0)).toBe(true);
  });

  // mutation: sed -i 's/^    this.seat(body, civilian, started, isAnimal(poses, civilian) ? ANIMAL_CLASS : OWN_CLASS);/    this.seat(body, civilian, started, OWN_CLASS);/' src/game/engine/openworld-bodies.ts
  it("when dogs all about the player have every body and somebody walks by 20 m off, then one of them gives her his", () => {
    const { host, poses, bodies, run } = world();
    for (let dog = 0; dog < SIZE; dog++) dogAt(poses, dog, dog % 2 === 0 ? 0.4 : -0.4, dog < 2 ? 0.2 : -0.2);
    playerAt(host, 0, 0);
    run(SETTLE_STEPS);
    expect(bodies.count(), "control: every body in use").toBe(SIZE);
    walker(poses, SIZE, 20, 0);
    run(SETTLE_STEPS);
    expect(bodies.has(SIZE), "a body for her").toBe(true);
    expect(bodies.count(), "bodies").toBe(SIZE);
  });

  // mutation: sed -i 's/^    this.host.blow(this.slotOf(civilian), dirX, 0.3, dirZ, speed);/    void speed;/' src/game/engine/openworld-bodies.ts
  it("when a punch lands on it, then a body is stood that takes the blow; a person without one plays her own flinch and is stood none", () => {
    const { host, poses, bodies, run } = world();
    dogAt(poses, 0, 3, 0);
    walker(poses, 1, 60, 0);
    run(SETTLE_STEPS);
    bodies.flinch(poses, 0, 1, 0, 3);
    bodies.flinch(poses, 1, 1, 0, 3);
    expect(bodies.has(1), "the person").toBe(false);
    expect(host.blows, "blows").toHaveLength(1);
    expect(host.blows[0]!.slot, "the dog's").toBe(bodies.slotOf(0));
  });
});

describe("given civilians around an eye, and a pool with room for three bodies", () => {
  it("when the bodies are given out, then the four nearest within reach each have one (nearest first), in slots past the first four, and no one farther has", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 9, 0);
    walker(poses, 1, 3, 0);
    walker(poses, 2, 6, 0);
    walker(poses, 3, 4, 0);
    walker(poses, 4, 40, 0);
    walker(poses, 5, 11, 0);
    run(SETTLE_STEPS);
    expect(host.started.map((start) => start.x), "who got a body, in order").toEqual([3, 4, 6, 9]);
    for (const start of host.started) expect(start.slot, "pool slot").toBeGreaterThanOrEqual(FIRST_SLOT);
    expect(bodies.slotOf(5), "the fifth nearest has none (the pool holds four)").toBe(-1);
    expect(bodies.slotOf(4), "the one 40 m off has none").toBe(-1);
    expect([bodies.held[1], bodies.held[3], bodies.held[2], bodies.held[0], bodies.held[4], bodies.held[5]], "held by a body").toEqual([1, 1, 1, 1, 0, 0]);
    expect(host.capacity, "the pool's capacity: the first slots, the bodies and the lying reserve").toBeGreaterThanOrEqual(FIRST_SLOT + SIZE);
    expect(BODY_COUNT.desktop, "the desktop tier's bodies").toBeGreaterThan(BODY_COUNT.phone);
  });

  it("when somebody comes to a thing a body would knock over, then hers is let go, and she has one again once she is away from it", () => {
    const { poses, bodies, run } = world();
    walker(poses, 0, 3, 0);
    run(SETTLE_STEPS);
    expect(bodies.held[0], "control: she has one").toBe(1);
    bodies.posed = 0;
    run(SETTLE_STEPS);
    expect(bodies.held[0], "at it").toBe(0);
    bodies.posed = -1;
    run(SETTLE_STEPS);
    expect(bodies.held[0], "away from it").toBe(1);
  });

  it("when her spot moves on, then her body is steered at it, and keeps up with her", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    expect(slot, "she has a body").toBeGreaterThanOrEqual(FIRST_SLOT);
    for (let step = 0; step < 60; step++) {
      poses.z[0] = poses.z[0]! + 1.4 * STEP;
      run(1);
    }
    const body = host.bodies.get(slot)!;
    expect(Math.abs(body.z - poses.z[0]!), "how far she is ahead of her body (m)").toBeLessThan(0.4);
    expect(bodies.slotOf(0), "still hers").toBe(slot);
  });

  it("when her body is a hand's breadth beside her spot and a step behind it, then it still faces where she goes (her way plus a small pull), never the bearing to her spot", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    body.x = poses.x[0]! + SIDE_ERROR_M;
    body.z = poses.z[0]! - BEHIND_ERROR_M;
    bodies.step(poses, 0, 0, 10, STEP);
    expect(Math.abs(body.heading - poses.yaw[0]!), "heading off her way (rad)").toBeLessThan(MOST_OFF_HER_WAY_RAD);
    body.x = poses.x[0]! - SIDE_ERROR_M;
    body.z = poses.z[0]! + BEHIND_ERROR_M / 4;
    bodies.step(poses, 0, 0, 10.1, STEP);
    expect(Math.abs(body.heading - poses.yaw[0]!), "ahead and to the other side: still facing her way").toBeLessThan(MOST_OFF_HER_WAY_RAD);
  });

  it("when her body falls farther behind her than the leash (a car blocks it), then it is let go and she is drawn again", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    poses.z[0] = LAG_BEYOND_LEASH_M;
    run(2);
    expect(host.stopped, "the body went").toContain(slot);
    expect(bodies.slotOf(0), "she has none").toBe(-1);
    expect(bodies.held[0], "and is not held").toBe(0);
  });

  it("when the nearest civilian stands behind a building the eye cannot see past, then she has no body and the next nearest have; when she steps into view, then within 0.25 s she has one; and when she steps back out of view, then she keeps it", () => {
    const box = { hidden: true };
    const sight = sightWhere((x, z) => !(box.hidden && x >= 2 && x <= 4 && z >= -1 && z <= 1));
    const { poses, bodies, run } = world([], sight);
    walker(poses, 0, 3, 0);
    walker(poses, 1, 6, 0);
    walker(poses, 2, 9, 0);
    walker(poses, 3, 11, 0);
    run(SETTLE_STEPS);
    expect(bodies.slotOf(0), "the nearest, unseen: no body").toBe(-1);
    for (const next of [1, 2, 3]) expect(bodies.slotOf(next), `civilian ${next}, a next nearest, has a body`).toBeGreaterThanOrEqual(FIRST_SLOT);
    box.hidden = false;
    run(7);
    expect(bodies.slotOf(0), "in view: a body within 0.25 s").toBeGreaterThanOrEqual(FIRST_SLOT);
    const slot = bodies.slotOf(0);
    box.hidden = true;
    run(SETTLE_STEPS);
    expect(bodies.slotOf(0), "out of view again: she keeps it").toBe(slot);
  });

  it("when she buys at a counter, or stands on a stoop, or is shown no more, then she has no body, and one she had goes; and one flinching from a car keeps hers", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    walker(poses, 1, 3, 0);
    walker(poses, 2, 4, 0);
    walker(poses, 3, 5, 0);
    run(SETTLE_STEPS);
    expect([bodies.held[0], bodies.held[1], bodies.held[2], bodies.held[3]], "all four have one").toEqual([1, 1, 1, 1]);
    poses.activity[0] = ACTIVITY.buy;
    poses.feetY[1] = 0.5;
    poses.shown[2] = 0;
    poses.activity[3] = ACTIVITY.recoil;
    run(2);
    expect([bodies.held[0], bodies.held[1], bodies.held[2], bodies.held[3]], "the first three have none now; the flincher keeps hers").toEqual([0, 0, 0, 1]);
    expect(host.stopped.length, "three bodies went").toBe(3);
  });

  it("when she walks into a building's footprint, then she has no body there (the dummies' world has no floor inside)", () => {
    const { poses, bodies, run } = world([HOUSE]);
    walker(poses, 0, 1, 1);
    walker(poses, 1, 8, 1);
    run(SETTLE_STEPS);
    expect(bodies.held[0], "inside the house").toBe(0);
    expect(bodies.held[1], "outside it").toBe(1);
  });
});

describe("given a civilian a car runs down while her body stands for her", () => {
  it("when the crowd's strike lands, then it knocks her live body in its slot and says so; a civilian with no body is left to the throw", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const strike = strikeOn(0);
    expect(bodies.knock(strike), "her body took it").toBe(true);
    expect(host.knocks.length, "the one knock").toBe(1);
    expect(host.knocks[0]!.slot, "in her slot").toBe(slot);
    expect(host.knocks[0]!.strike, "with the crowd's strike").toBe(strike);
    expect(bodies.knock(strikeOn(5)), "someone with no body: thrown as a figure").toBe(false);
    expect(host.knocks.length, "no second knock").toBe(1);
  });

  it("when she has been run down, then her body lies where it fell for the time a figure does, not let go because the crowd hides her", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    bodies.knock(strikeOn(0));
    poses.shown[0] = 0;
    run(Math.round((DOWNED_LIFE_SECONDS - 5) / STEP), 0, 0);
    expect(host.stopped, "still lying").not.toContain(slot);
    expect(bodies.held[0], "and still hers").toBe(1);
    run(Math.round(10 / STEP));
    expect(host.stopped, "gone after its time").toContain(slot);
    expect(bodies.held[0], "let go").toBe(0);
  });

  it("when her body is knocked down by a bump the crowd did not judge a knockdown, then it is asked to get up, and let go if it does not", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.bodies.get(slot)!.standing = false;
    run(Math.round(1 / STEP));
    expect(host.gotUp, "not yet").toEqual([]);
    run(Math.round(1 / STEP));
    expect(host.gotUp.length, "asked to get up, once").toBe(1);
    expect(host.gotUp[0], "in her slot").toBe(slot);
    host.stubborn = true;
    host.bodies.get(slot)!.standing = false;
    run(Math.round(9 / STEP));
    expect(host.stopped, "let go after staying down").toContain(slot);
  });

  it("when her row goes in at her door the moment she falls, before it is told of it, then her body stays where it fell until it is up", () => {
    const { host, poses, bodies, run } = world();
    const told: number[] = [];
    bodies.fell = (_, x) => told.push(x) > 0;
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    host.bodies.get(bodies.slotOf(0))!.standing = false;
    poses.shown[0] = 0;
    run(Math.round(1.2 / STEP));
    expect(host.stopped, "bodies let go").toEqual([]);
    expect(told, "where her row is told she fell").toEqual([2]);
  });

  it("when a player stands by her as she lies, then she waits for his hand up to 5 s, and gets up at once when he gives it", () => {
    const upAfter = (isNear: boolean, hand: number): number => {
      const { host, poses, bodies, run } = world();
      bodies.handNear = () => isNear;
      walker(poses, 0, 2, 0);
      run(SETTLE_STEPS);
      const body = host.bodies.get(bodies.slotOf(0))!;
      body.standing = false;
      for (let steps = 1; steps * STEP < 8; steps++) {
        if (steps === Math.round(hand / STEP)) bodies.helpUp(0);
        run(1);
        if (body.standing) return steps * STEP;
      }
      return Infinity;
    };
    expect(upAfter(false, 99), "nobody near (s)").toBeLessThan(1.7);
    const alone = upAfter(true, 99);
    expect(alone, "he stands there and does nothing (s)").toBeGreaterThan(4.8);
    expect(alone, "he stands there and does nothing (s)").toBeLessThan(5.3);
    const helped = upAfter(true, 2.5);
    expect(helped, "his hand 2.5 s on (s)").toBeGreaterThan(2.4);
    expect(helped, "his hand 2.5 s on (s)").toBeLessThan(2.7);
  });

  it("when she cannot get up while a player stands by her, his hand given or not, then her body stays there however long it takes, and goes some seconds after he has left her", () => {
    for (const isHelped of [true, false]) {
      const { host, poses, bodies, run } = world();
      let isNear = true;
      bodies.handNear = () => isNear;
      walker(poses, 0, 2, 0);
      run(SETTLE_STEPS);
      host.stubborn = true;
      host.bodies.get(bodies.slotOf(0))!.standing = false;
      run(Math.round(4.9 / STEP));
      if (isHelped) bodies.helpUp(0);
      run(Math.round(20 / STEP));
      expect(host.stopped, "bodies let go beside him").toEqual([]);
      isNear = false;
      run(Math.round(3 / STEP));
      expect(host.stopped, "3 s after he left: she may still get up").toEqual([]);
      run(Math.round(5 / STEP));
      expect(host.stopped, "bodies let go 8 s after he left").toHaveLength(1);
    }
  });

  it("when a body is down while her spot walks on for 3 s, then she is still held, her body is not let go, and it is asked to get up", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.stubborn = true;
    host.bodies.get(slot)!.standing = false;
    for (let step = 0; step < Math.round(3 / STEP); step++) {
      poses.z[0] = poses.z[0]! + 1.4 * STEP;
      run(1);
    }
    expect(bodies.held[0], "still held").toBe(1);
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(host.gotUp.length, "asked to get up").toBeGreaterThan(0);
  });

  it("when a body that fell stands again 5 m behind her spot, then it is not let go and is steered at her spot faster than she walks", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    body.standing = false;
    run(2);
    body.standing = true;
    poses.z[0] = body.z + 5;
    run(2);
    expect(bodies.held[0], "still held").toBe(1);
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(body.speed, "steered faster than her walk (m/s)").toBeGreaterThan(1.4);
  });

  it("when she has rejoined her spot and is later 4 m behind it on her feet and steady, then her body is let go as before", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    body.standing = false;
    run(2);
    body.standing = true;
    run(2);
    poses.z[0] = poses.z[0]! + 4;
    run(Math.round(0.5 / STEP));
    expect(host.stopped, "let go").toContain(slot);
    expect(host.started.length, "the old body went and a new one was stood for her").toBe(2);
    expect(host.started[1]!.z, "the new one stands at her spot, not 4 m behind it").toBe(poses.z[0]);
  });

  it("when a cable holds her body and her spot walks 5 m on, then her body is not let go", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    host.bodies.get(slot)!.speed = 0;
    poses.z[0] = poses.z[0]! + 5;
    run(Math.round(0.5 / STEP));
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(bodies.held[0], "still held").toBe(1);
  });

  it("when a cable holds her body and it stays down 9 s, then it is not let go", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    host.stubborn = true;
    host.bodies.get(slot)!.standing = false;
    run(Math.round(9 / STEP));
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(bodies.held[0], "still held").toBe(1);
  });

  it("when her body staggers on its feet and her spot is 5 m on, then it is not let go: a stumble runs back as a fall does", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    body.steady = false;
    poses.z[0] = body.z + 5;
    run(2);
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(bodies.held[0], "still held").toBe(1);
  });

  it("when a body lies while her spot turns the corner of a house, then it runs after her round the corner, never into the house, and rejoins her", () => {
    const { host, poses, bodies, run } = world([HOUSE]);
    const halfX = HOUSE.depth / 2;
    const halfZ = HOUSE.width / 2;
    walker(poses, 0, -halfX - 1, -2);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    host.stubborn = true;
    body.standing = false;
    let inHouse = 0;
    for (let step = 0; step < Math.round(16 / STEP); step++) {
      // North past the house's corner, then east along its front.
      if (poses.z[0]! < halfZ + 1) poses.z[0] = poses.z[0]! + 1.4 * STEP;
      else {
        poses.yaw[0] = Math.PI / 2;
        poses.x[0] = poses.x[0]! + 1.4 * STEP;
      }
      if (step === Math.round(7 / STEP)) body.standing = true;
      run(1);
      if (Math.abs(body.x) < halfX && Math.abs(body.z) < halfZ) inHouse++;
      if (step === Math.round(7 / STEP)) {
        const clear = poses.x[0]! > -halfX && body.x < -halfX;
        expect(clear, "the control: she is round the corner, her body is not").toBe(true);
      }
    }
    expect(inHouse, "steps her body was steered through the house").toBe(0);
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(Math.hypot(poses.x[0]! - body.x, poses.z[0]! - body.z), "behind her at the end (m)").toBeLessThan(0.5);
  });

  it("when a body that was running after her follows a host's record elsewhere and is then this machine's own again, then it runs to her spot, not along the way of before", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const body = host.bodies.get(bodies.slotOf(0))!;
    host.stubborn = true;
    body.standing = false;
    for (let step = 0; step < Math.round(3 / STEP); step++) {
      poses.z[0] = poses.z[0]! + 1.4 * STEP;
      run(1);
    }
    body.standing = true;
    body.z = -4;
    bodies.aim(0, { x: body.x, y: 0, z: body.z, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 }, 1, 3.5);
    bodies.unfollow(0, true);
    poses.x[0] = -6;
    poses.z[0] = -4;
    poses.speed[0] = 0;
    run(1);
    expect(body.heading, "runs west to her, not north along the old way (rad)").toBeCloseTo(-Math.PI / 2, 3);
  });

  it("when a body that fell stands again 14 m behind her spot, then it is kept; 16 m behind, it is let go", () => {
    for (const [behind, kept] of [[14, true], [16, false]] as const) {
      const { host, poses, bodies, run } = world();
      walker(poses, 0, 2, 0);
      run(SETTLE_STEPS);
      const slot = bodies.slotOf(0);
      const body = host.bodies.get(slot)!;
      body.standing = false;
      run(2);
      body.standing = true;
      poses.z[0] = body.z + behind;
      run(1);
      expect(host.stopped.includes(slot), `${behind} m behind: let go`).toBe(!kept);
    }
  });

  it("when the body of one who fell is let go and given to another, then the new one is not recovering: 5 m behind her spot before she has rejoined it, it is let go", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const first = bodies.slotOf(0);
    host.bodies.get(first)!.standing = false;
    run(2);
    // Up again and still on her way back to her spot as her row goes in: nobody lying is let go.
    host.bodies.get(first)!.standing = true;
    poses.shown[0] = 0;
    run(1);
    expect(host.stopped, "control: the fallen body went").toContain(first);
    walker(poses, 1, 3, 0);
    for (let step = 0; step < SETTLE_STEPS && bodies.slotOf(1) < 0; step++) run(1);
    const slot = bodies.slotOf(1);
    expect(slot, "control: she has a body").toBeGreaterThanOrEqual(FIRST_SLOT);
    const stoppedBefore = host.stopped.length;
    poses.z[1] = poses.z[1]! + 5;
    run(1);
    expect(host.stopped.slice(stoppedBefore), "her body is let go (the pool slot is the fallen one's again)").toContain(slot);
  });
});

describe("given somebody knocked off her feet on her way whose row is told of it (the host's crowd)", () => {
  /** Her row walks on at 1.4 m/s until it hears of the fall, 6 s after it was told; from half a second later it goes on from there at 0.95 m/s. The metres her body moved in the fastest second of it all, and how it ended. */
  function fallen(shownAfter = 1) {
    const { host, poses, bodies, run } = world();
    const told: { x: number; z: number; step: number }[] = [];
    let step = 0;
    bodies.fell = (_, x, z) => told.push({ x, z, step }) > 0;
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    body.standing = false;
    const at: number[] = [];
    for (; step < 20 / STEP; step++) {
      const heard = told.length === 0 ? Infinity : told[0]!.step + 6 / STEP;
      if (step < heard) poses.z[0] = poses.z[0]! + 1.4 * STEP;
      else {
        poses.shown[0] = 1;
        poses.speed[0] = step < heard + 0.5 / STEP ? 0 : 0.95;
        poses.z[0] = told[0]!.z + Math.max(0, (step - heard) * STEP - 0.5) * 0.95;
      }
      if (step === 60) poses.shown[0] = shownAfter;
      run(1);
      at.push(body.z);
    }
    let fastest = 0;
    for (let from = 0; from + 30 < at.length; from++) fastest = Math.max(fastest, at[from + 30]! - at[from]!);
    return { host, bodies, told, slot, fastest, waited: at[Math.round(6.9 / STEP)]!, gap: hypot2(body.x - poses.x[0]!, body.z - poses.z[0]!) };
  }

  // mutation: sed -i 's/^    if (falls) {/    if (false) {/' src/game/engine/openworld-bodies.ts
  it("when she is up again, then she stands where she fell until her row has her there, goes on with it no faster than 1.5 m/s, and is in step with it again; it was told once", () => {
    const { host, bodies, told, slot, fastest, waited, gap } = fallen();
    expect(told.length, "falls told of").toBe(1);
    expect(Math.abs(waited - told[0]!.z), "metres from where she fell 6.9 s on").toBeLessThan(0.1);
    expect(fastest, "metres in her fastest second").toBeLessThanOrEqual(1.55);
    expect(gap, "metres from her row 20 s on").toBeLessThan(0.4);
    expect(host.stopped, "never let go").toEqual([]);
    expect(bodies.slotOf(0), "the same body").toBe(slot);
  });

  // mutation: sed -i 's/^    if (!falls \&\& !this.eligible(/    if (!this.eligible(/' src/game/engine/openworld-bodies.ts
  it("when her row goes in at a door while she lies there, then her body is not let go", () => {
    expect(fallen(0).host.stopped).toEqual([]);
  });

  // mutation: sed -i 's/ > LIMP_REACH) this.tellFall/ > 999) this.tellFall/' src/game/engine/openworld-bodies.ts
  it("when a cable drags her 30 m off and is cut, then her row is told of it once more, where she stands up", () => {
    const { host, poses, bodies, run } = world();
    const told: number[] = [];
    bodies.fell = (_, x) => told.push(x) > 0;
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    const body = host.bodies.get(slot)!;
    host.ropedSlots.add(slot);
    host.stubborn = true;
    body.standing = false;
    run(Math.round(9 / STEP));
    body.x = 32;
    host.ropedSlots.delete(slot);
    host.stubborn = false;
    run(Math.round(3 / STEP));
    expect(told, "where she was told to be").toEqual([2, 32]);
    expect(host.stopped, "not let go").toEqual([]);
  });

  // mutation: sed -i 's/this.recovering\[body\] === 0 \&\& this.limps\[body\] === 0 \&\& //' src/game/engine/openworld-bodies.ts
  it("when it is asked whether her body is where the crowd has her, then it says where the body is from the fall until the two are in step, and nothing before", () => {
    const { host, poses, bodies, run } = world();
    bodies.fell = () => true;
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const at = { x: 0, y: 0, z: 0 };
    expect(bodies.strayed(0, at), "walking").toBe(false);
    const body = host.bodies.get(bodies.slotOf(0))!;
    body.standing = false;
    run(1);
    expect(bodies.strayed(0, at), "lying").toBe(true);
    run(Math.round(4 / STEP));
    expect(body.standing, "control: up again").toBe(true);
    expect(bodies.strayed(0, at), "up, not on her way yet").toBe(true);
    expect(at.x, "where the body is").toBe(body.x);
  });
});

describe("given a civilian 50 m from the eye, past the bodies' reach, whom the hook takes", () => {
  const FAR = 50;

  it("when a body is stood for her, then she has one at once, it is kept 3 s though she is out of reach, and with no cable it is let go once the pin ends", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, FAR, 0);
    const slot = bodies.stand(poses, 0, 0, 0);
    expect(slot, "a body stood for her").toBeGreaterThanOrEqual(0);
    expect(bodies.held[0], "held").toBe(1);
    run(Math.round(3 / STEP));
    expect(host.stopped, "kept for the second fire").not.toContain(slot);
    run(Math.round(4 / STEP));
    expect(host.stopped, "let go once the pin ended with no cable").toContain(slot);
  });

  it("when a cable holds her body, then it is kept out of the bodies' reach past the pin", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, FAR, 0);
    const slot = bodies.stand(poses, 0, 0, 0);
    host.ropedSlots.add(slot);
    run(Math.round(10 / STEP));
    expect(host.stopped, "not let go").not.toContain(slot);
    expect(bodies.held[0], "still held").toBe(1);
  });

  it("when every body is in use, then the farthest one no cable holds is let go for her, and with every one roped she gets none", () => {
    const { host, poses, bodies, run } = world();
    for (let civilian = 1; civilian <= SIZE; civilian++) walker(poses, civilian, civilian, 0);
    run(SETTLE_STEPS);
    expect(bodies.count(), "every body in use").toBe(SIZE);
    for (let civilian = 1; civilian < SIZE; civilian++) host.ropedSlots.add(bodies.slotOf(civilian));
    const free = bodies.slotOf(SIZE);
    walker(poses, 0, FAR, 0);
    expect(bodies.stand(poses, 0, 0, 0), "her body takes the unroped one's place").toBeGreaterThanOrEqual(0);
    expect(host.stopped, "the unroped body went").toContain(free);
    expect(bodies.slotOf(SIZE), "its civilian has none").toBe(-1);
    for (let civilian = 0; civilian < SIZE; civilian++) host.ropedSlots.add(bodies.slotOf(civilian));
    walker(poses, SIZE + 1, FAR, 2);
    expect(bodies.stand(poses, SIZE + 1, 0, 0), "every body roped: none for her").toBe(-1);
  });

  it("when every body is in use and the farthest is down, then that one stays held and the farthest one on its feet is let go for her; with every other body down or pinned she gets none", () => {
    const { host, poses, bodies, run } = world();
    for (let civilian = 1; civilian <= SIZE; civilian++) walker(poses, civilian, civilian, 0);
    run(SETTLE_STEPS);
    const down = bodies.slotOf(SIZE);
    host.stubborn = true;
    host.bodies.get(down)!.standing = false;
    run(1);
    const standing = bodies.slotOf(SIZE - 1);
    walker(poses, 0, FAR, 0);
    expect(bodies.stand(poses, 0, 0, 0), "a body for her").toBeGreaterThanOrEqual(0);
    expect(host.stopped, "the downed body stays").not.toContain(down);
    expect(bodies.held[SIZE], "and she is still held").toBe(1);
    expect(host.stopped, "the farthest standing one went").toContain(standing);
    for (let civilian = 1; civilian < SIZE - 1; civilian++) host.bodies.get(bodies.slotOf(civilian))!.standing = false;
    run(1);
    walker(poses, SIZE + 1, FAR, 2);
    expect(bodies.stand(poses, SIZE + 1, 0, 0), "every other body down or pinned: none for her").toBe(-1);
  });
});

describe("given a civilian whose body a cable holds", () => {
  it("when the crowd takes her indoors (she is no longer shown), then her body is kept until the cable is cut, then let go", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    poses.shown[0] = 0;
    run(Math.round(5 / STEP));
    expect(host.stopped, "kept while roped").not.toContain(slot);
    expect(bodies.held[0], "still held").toBe(1);
    host.ropedSlots.delete(slot);
    run(1);
    expect(host.stopped, "let go once the cable is cut").toContain(slot);
  });

  it("when a car runs her down, then her body lies past a figure's time while the cable holds it, and is let go once it is cut", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    bodies.knock(strikeOn(0));
    run(Math.round((DOWNED_LIFE_SECONDS + 5) / STEP));
    expect(host.stopped, "kept while roped").not.toContain(slot);
    host.ropedSlots.delete(slot);
    run(1);
    expect(host.stopped, "let go once the cable is cut").toContain(slot);
  });

  it("when the ambulance takes her, then her body stays on the cable, and goes once the cable is cut", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    host.ropedSlots.add(slot);
    expect(bodies.remove(0), "she had a body").toBe(true);
    run(Math.round(2 / STEP));
    expect(host.stopped, "kept while roped").not.toContain(slot);
    host.ropedSlots.delete(slot);
    run(1);
    expect(host.stopped, "let go once the cable is cut").toContain(slot);
  });
});

describe("given a civilian standing on a stoop 0.9 m over the street, 50 m from the eye", () => {
  it("when the hook takes her, then a body is stood for her at her feet on the stoop", () => {
    const { host, poses, bodies } = world();
    walker(poses, 0, 50, 0);
    poses.feetY[0] = 0.9;
    const slot = bodies.stand(poses, 0, 0, 0);
    expect(slot, "a body stood for her").toBeGreaterThanOrEqual(0);
    expect(host.started[0]!.y, "at her feet (m)").toBe(poses.feetY[0]);
  });
});

describe("given the hook taking a civilian wherever she is drawn, 30 m from the eye", () => {
  type HookedBody = { slot: number; started: { x: number; y: number; z: number } | undefined; kept: boolean; poses: CrowdPoses };

  /** She stands still at (0, feetY, 0) doing `activity`; the hook takes her, a cable holds the body, and ten seconds run. */
  function hooked(activity: number, feetY: number, places: readonly Place[] = []): HookedBody {
    const { host, poses, bodies, run } = world(places);
    walker(poses, 0, 0, 0);
    poses.speed[0] = 0;
    poses.activity[0] = activity;
    poses.feetY[0] = feetY;
    const slot = bodies.stand(poses, 0, 0, -30);
    if (slot >= 0) host.ropedSlots.add(slot);
    run(Math.round(10 / STEP), 0, -30);
    return { slot, started: host.started[0], kept: slot >= 0 && !host.stopped.includes(slot), poses };
  }

  /** Her body stood where she is drawn, feet and all, and the cable kept it. */
  function expectBodyAtHerFeet(made: HookedBody): void {
    expect(made.slot, "a body for her").toBeGreaterThanOrEqual(0);
    expect(made.started?.x, "at her drawn x").toBe(made.poses.x[0]);
    expect(made.started?.y, "at her drawn feet").toBe(made.poses.feetY[0]);
    expect(made.started?.z, "at her drawn z").toBe(made.poses.z[0]);
    expect(made.kept, "kept on the cable").toBe(true);
  }

  it("when she wipes or rubs her forehead as she walks, then the crowd draws her with the gesture, and she has a body again after it", () => {
    const { poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const held = [bodies.held[0]];
    for (const activity of [ACTIVITY.wipeSweat, ACTIVITY.none]) {
      poses.activity[0] = activity;
      run(SETTLE_STEPS);
      held.push(bodies.held[0]);
    }
    expect(held.join(), "before, while and after").toBe("1,0,1");
  });

  it("when she buys at a counter indoors, then a body is stood at her drawn feet and the cable keeps it", () => {
    expectBodyAtHerFeet(hooked(ACTIVITY.buy, 0.9, [HOUSE]));
  });

  it("when she sits on a bench in the street, then a body is stood at her drawn spot and the cable keeps it", () => {
    expectBodyAtHerFeet(hooked(ACTIVITY.sit, 0));
  });

  it("when she is being cuffed by a cop in the street, then a body is stood at her drawn spot and the cable keeps it", () => {
    expectBodyAtHerFeet(hooked(ACTIVITY.cuffing, 0));
  });

  it("when she sits out on a stoop, then a body is stood at her drawn feet on the stoop and the cable keeps it", () => {
    expectBodyAtHerFeet(hooked(ACTIVITY.sitSteps, 0.9));
  });

  it("when a body is hooked and not yet roped, then its spot is listed for the interiors until the pin ends", () => {
    const { poses, bodies, run } = world();
    walker(poses, 0, 7, -3);
    const xs = new Float32Array(2);
    const zs = new Float32Array(2);
    expect(bodies.stand(poses, 0, 0, 0), "a body for her").toBeGreaterThanOrEqual(0);
    run(1);
    expect(bodies.hookedSpots(xs, zs), "spots while pinned").toBe(1);
    expect(xs[0]!, "her body's x (m)").toBeGreaterThan(5);
    run(Math.round(7 / STEP));
    expect(bodies.hookedSpots(xs, zs), "spots once the pin ended and no cable holds it").toBe(0);
  });
});

describe("given every body in use and the hook holding the farthest standing one as a first end", () => {
  it("when the second fire takes a far civilian with no body, then the held body stays and the next farthest standing one makes room", () => {
    const { host, poses, bodies, run } = world();
    for (let civilian = 1; civilian <= SIZE; civilian++) walker(poses, civilian, civilian, 0);
    run(SETTLE_STEPS);
    const heldSlot = bodies.slotOf(SIZE);
    const next = bodies.slotOf(SIZE - 1);
    bodies.pin(heldSlot);
    walker(poses, 0, 50, 0);
    const slot = bodies.stand(poses, 0, 0, 0);
    expect(slot, "a body for her").toBeGreaterThanOrEqual(0);
    expect(slot, "not the held one's slot").not.toBe(heldSlot);
    expect(host.stopped, "the held body stays").not.toContain(heldSlot);
    expect(bodies.slotOf(SIZE), "its civilian keeps it").toBe(heldSlot);
    expect(host.stopped, "the next farthest went").toContain(next);
  });
});

describe("given every body in use and each held by a cable", () => {
  it("when the hook asks whether it can take another civilian, then it cannot, and stands none for her, until one body's cable is cut", () => {
    const { host, poses, bodies, run } = world();
    for (let civilian = 1; civilian <= SIZE; civilian++) walker(poses, civilian, civilian, 0);
    run(SETTLE_STEPS);
    expect(bodies.canStand(0, 0), "control: with every body free to let go, she can be taken").toBe(true);
    for (let civilian = 1; civilian <= SIZE; civilian++) host.ropedSlots.add(bodies.slotOf(civilian));
    walker(poses, 0, 50, 0);
    expect(bodies.canStand(0, 0), "every body on a cable").toBe(false);
    expect(bodies.stand(poses, 0, 0, 0), "no body for her").toBe(-1);
    host.ropedSlots.delete(bodies.slotOf(SIZE));
    expect(bodies.canStand(0, 0), "one cable cut").toBe(true);
    expect(bodies.stand(poses, 0, 0, 0), "a body for her").toBeGreaterThanOrEqual(0);
  });

  it("when every body is pinned by the hook's first fire, then a second civilian cannot be taken", () => {
    const { poses, bodies, run } = world();
    for (let civilian = 1; civilian <= SIZE; civilian++) walker(poses, civilian, civilian, 0);
    run(SETTLE_STEPS);
    for (let civilian = 1; civilian <= SIZE; civilian++) bodies.pin(bodies.slotOf(civilian));
    expect(bodies.canStand(0, 0), "all pinned").toBe(false);
  });
});

describe("given thrown figures filling every pool slot a body could take", () => {
  it("when the hook asks whether it can take a civilian, then it cannot, and stands none for her, until a slot is free", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 1, 1, 0);
    run(SETTLE_STEPS);
    const body = bodies.slotOf(1);
    for (let slot = FIRST_SLOT; slot < 12; slot++) if (slot !== body) host.occupied.add(slot);
    walker(poses, 0, 50, 0);
    expect(bodies.canStand(0, 0), "a body is free but no slot").toBe(false);
    expect(bodies.stand(poses, 0, 0, 0), "no body for her").toBe(-1);
    host.occupied.delete(FIRST_SLOT + 3);
    expect(bodies.canStand(0, 0), "a slot is free").toBe(true);
    expect(bodies.stand(poses, 0, 0, 0), "a body for her").toBeGreaterThanOrEqual(0);
  });
});

describe("given bodies and the scene is left", () => {
  it("when the bodies are disposed, then every body goes and no civilian is held", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    walker(poses, 1, 3, 0);
    run(SETTLE_STEPS);
    expect(bodies.count(), "bodies out").toBe(2);
    bodies.dispose();
    expect(bodies.count(), "bodies out after").toBe(0);
    expect(host.stopped.length, "bodies stopped").toBe(2);
    expect([bodies.held[0], bodies.held[1]], "held").toEqual([0, 0]);
  });
});

describe("given a body whose civilian stops to stand about", () => {
  // mutation: sed -i 's/^const POSED_AFTER = 0.5;/const POSED_AFTER = 5000;/' src/game/engine/openworld-bodies.ts
  it("when she has stood for a second, then the crowd draws her where the body stands and the body is not drawn; when she walks on, then the body is drawn again and she is not", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    run(SETTLE_STEPS);
    const slot = bodies.slotOf(0);
    expect([bodies.drawn[0], host.veiled.has(slot)], "walking: the body is what is drawn").toEqual([1, false]);
    const body = host.bodies.get(slot)!;
    poses.x[0] = body.x + SIDE_ERROR_M;
    poses.z[0] = body.z;
    poses.speed[0] = 0;
    poses.activity[0] = ACTIVITY.handsInPockets;
    run(Math.round(1 / STEP));
    expect([bodies.drawn[0], host.veiled.has(slot)], "standing: the crowd draws her").toEqual([0, true]);
    expect(bodies.held[0], "the body still stands for her, to be met").toBe(1);
    expect(Math.hypot(poses.x[0]! - body.x, poses.z[0]! - body.z), "she is drawn off her body (m)").toBeLessThan(0.05);
    poses.speed[0] = 1.4;
    poses.activity[0] = ACTIVITY.none;
    run(1);
    expect([bodies.drawn[0], host.veiled.has(slot)], "walking on").toEqual([1, false]);
  });
});

describe("given bodies standing for two civilians whose gaze is turned", () => {
  it("when the necks are aimed, then each body's neck turns by its civilian's head and torso turn together and nods by her pitch, and a civilian with no body turns none", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    walker(poses, 1, 3, 0);
    walker(poses, 5, 40, 0);
    run(SETTLE_STEPS);
    const headYaw = new Float32Array(CAPACITY);
    const torsoTwist = new Float32Array(CAPACITY);
    const headPitch = new Float32Array(CAPACITY);
    headYaw[0] = 0.5;
    torsoTwist[0] = 0.25;
    headPitch[0] = 0.25;
    headYaw[1] = -0.5;
    headYaw[5] = 1;
    bodies.aimNecks({ headYaw, torsoTwist, headPitch, eyeYaw: new Float32Array(CAPACITY), eyePitch: new Float32Array(CAPACITY), aimless: new Uint8Array(CAPACITY) });
    expect(host.necks.get(bodies.slotOf(0)), "her neck").toEqual({ turn: 0.75, nod: 0.25 });
    expect(host.necks.get(bodies.slotOf(1)), "his neck").toEqual({ turn: -0.5, nod: 0 });
    expect(host.necks.size, "necks turned: the one 40 m off has no body").toBe(2);
  });

  it("when the necks are aimed, then each body's eyes turn in its head by its civilian's eye turn: the nearest faces move their eyes too", () => {
    const { host, poses, bodies, run } = world();
    walker(poses, 0, 2, 0);
    walker(poses, 1, 3, 0);
    run(SETTLE_STEPS);
    const eyeYaw = new Float32Array(CAPACITY);
    const eyePitch = new Float32Array(CAPACITY);
    eyeYaw[0] = 0.25;
    eyePitch[0] = -0.125;
    eyeYaw[1] = -0.5;
    const still = new Float32Array(CAPACITY);
    bodies.aimNecks({ headYaw: still, torsoTwist: still, headPitch: still, eyeYaw, eyePitch, aimless: new Uint8Array(CAPACITY) });
    expect(host.eyes.get(bodies.slotOf(0)), "her eyes").toEqual({ yaw: 0.25, pitch: -0.125 });
    expect(host.eyes.get(bodies.slotOf(1)), "his eyes").toEqual({ yaw: -0.5, pitch: 0 });
  });
});
