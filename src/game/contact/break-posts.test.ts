import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFAB } from "../world/constants.ts";
import { SIGNAL_POLE } from "../world/openworld/openworld-signal-poles.ts";
import { propColliders, solidsOf, type Placed } from "../world/placements.ts";
import { postOf, ROOT_GIVES, SIGNAL_POST_STYLE } from "../world/posts.ts";
import { armSolids, staticTop, type Surface } from "../world/surfaces.ts";
import { armedCar } from "../world/solid-parity.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { launch, makeCar, makeWorld, tickWorld } from "./crash-scenarios.test-util.ts";
import { propContact } from "./prop-contact.ts";

/** How far (m) ahead of the car's middle the post stands, and how long (s) a run lasts: past the post and settled. */
const AHEAD = 3.2;
const RUN_S = 1.5;
/** A post standing at the origin of the run, at its own size. */
const post = (prefab: Placed["prefab"]): Placed => ({ prefab, x: 0, y: 0, z: AHEAD, yaw: 0, sx: 1, sy: 1, sz: 1 });
const SIGNAL: Placed = { ...post(PREFAB.invisibleWall), sx: SIGNAL_POLE.width, sy: SIGNAL_POLE.poleHeight, sz: SIGNAL_POLE.width, style: SIGNAL_POST_STYLE };
const LAMP = post(PREFAB.acornLamp);
const SIGN = post(PREFAB.streetSign);
const KINDS: readonly { name: string; placed: Placed }[] = [
  ...[PREFAB.streetSign, PREFAB.busStopSign, PREFAB.parkingMeter, PREFAB.lamp, PREFAB.acornLamp, PREFAB.hydrant, PREFAB.bollard].map((prefab) => ({ name: prefab, placed: post(prefab) })),
  { name: "traffic signal pole", placed: SIGNAL },
];

type Outcome = { car: DeformableCar; solids: Surface; breaks: number; lean: number; dent: number; corner: number; thrown: number };

/** How far back (m) the farthest-pushed point of the front corner on side `side` (1: +x) went from where it was in `before`. */
function cornerPush(car: DeformableCar, before: ArrayLike<number>, side: -1 | 1): number {
  const { pos } = car.cage.fields;
  let most = 0;
  for (let k = 0; k < pos.length; k += 3) if (side * before[k]! > 0.4 && before[k + 2]! > 1) most = Math.max(most, before[k + 2]! - pos[k + 2]!);
  return most;
}

/** A sedan driven at `placed` at `speed` m/s, its wheels `high` m over the road, once per entry of `speeds` at the same post (a fresh car each). The last car's outcome, the breaks of all. */
function driveAt(placed: Placed, speeds: readonly number[], high = 0): Outcome {
  const solids = solidsOf([], propColliders([placed]));
  const knocked = new Uint8Array(1);
  let breaks = 0;
  let last: Outcome | null = null;
  for (const speed of speeds) {
    const car = makeCar("shape");
    const world = makeWorld([car], false, false, null);
    world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => void breaks++, fx: () => {}, wall: () => {} }, h);
    launch(car, 0, 0, 0, 0, speed);
    car.group.position.y = high;
    car.deform.bindKinematic(car.group, car.velocity, car.angular);
    const nose = car.cage.fields.planBox[3]!;
    const whole = car.cage.fields.pos.slice();
    armSolids(solids);
    for (let f = 0; f < RUN_S * FRAME_HZ; f++) tickWorld(world);
    last = { car, solids, breaks, lean: solids.posts!.lean(0), dent: nose - car.cage.fields.planBox[3]!, corner: cornerPush(car, whole, 1) - cornerPush(car, whole, -1), thrown: world.ejections.length };
  }
  return last!;
}

for (const { name, placed } of KINDS) {
  const { leanMps, breakMps } = postOf(placed.prefab, placed.style)!;
  describe(`given a sedan driven at a ${name}`, () => {
    afterEach(() => armSolids(null));

    it("when it closes just under the lean speed, then the post stands upright and the car does not pass", () => {
      const { car, breaks, lean } = driveAt(placed, [leanMps * 0.9]);
      expect(breaks, "breaks").toBe(0);
      expect(lean, "lean (rad)").toBe(0);
      expect(car.group.position.z, "the car's middle (m)").toBeLessThan(AHEAD);
    });

    it("when it closes just under the break speed, then the post leans over a tenth of a radian, stays rooted and stops the car", () => {
      const { car, breaks, lean } = driveAt(placed, [breakMps * 0.95]);
      expect(breaks, "breaks").toBe(0);
      expect(lean, "lean (rad)").toBeGreaterThan(0.1);
      expect(lean, "lean (rad)").toBeLessThan(ROOT_GIVES);
      expect(car.group.position.z, "the car's middle (m)").toBeLessThan(AHEAD);
      expect(car.velocity.z, "the car is stopped, not thrown back (m/s)").toBeGreaterThan(-0.1);
    });

    it("when it closes at the break speed, then the post breaks once and the car drives through", () => {
      const { car, breaks } = driveAt(placed, [breakMps]);
      expect(breaks, "breaks").toBe(1);
      expect(car.group.position.z, "the car's middle (m)").toBeGreaterThan(AHEAD);
    });
  });
}

describe("given a post hit harder than it can take", () => {
  afterEach(() => armSolids(null));

  it("when a street sign is met at 25 m/s, then it costs the car under 1 m/s and scratches: no dent over 10 cm, its engine whole, its driver in his seat", () => {
    const { car, breaks, dent, thrown } = driveAt(SIGN, [25]);
    expect(breaks, "breaks").toBe(1);
    expect(car.velocity.z, "speed after (m/s)").toBeGreaterThan(24);
    expect(dent, "nose dent (m)").toBeLessThan(0.1);
    expect(car.deform.engineTravel, "engine travel (m)").toBe(0);
    expect(thrown, "drivers thrown").toBe(0);
  });

  it("when a lamp post is met at 15 m/s, then the car is dented at the nose, 2 to 3.5 m/s slower and still running", () => {
    const { car, dent, thrown } = driveAt(LAMP, [15]);
    expect(car.velocity.z, "speed after (m/s)").toBeGreaterThan(11.5);
    expect(car.velocity.z, "speed after (m/s)").toBeLessThan(13);
    expect(dent, "nose dent (m)").toBeGreaterThan(0.1);
    expect(dent, "nose dent (m)").toBeLessThan(0.4);
    expect(car.deform.drivetrainAlive, "its engine runs").toBe(true);
    expect(thrown, "drivers thrown").toBe(0);
  });

  it("when the lamp post meets a front corner at 15 m/s, then that corner is pushed in over 5 cm farther than the other", () => {
    const { breaks, corner } = driveAt({ ...LAMP, x: 0.6 }, [15]);
    expect(breaks, "breaks").toBe(1);
    expect(corner, "how much farther the struck corner went (m)").toBeGreaterThan(0.05);
  });

  it("when a sign and a lamp break at 25 m/s, then each hit is reported at what the post took, 0.3 and 8 m/s, not as a wall met at 25", () => {
    const felt = (placed: Placed): number => {
      const solids = solidsOf([], propColliders([placed]));
      const knocked = new Uint8Array(1);
      const car = makeCar("shape");
      const world = makeWorld([car], false, false, null);
      let most = 0;
      world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => {}, fx: () => {}, wall: (_index, _car, closing) => void (most = Math.max(most, closing)) }, h);
      launch(car, 0, 0, 0, 0, 25);
      armSolids(solids);
      for (let f = 0; f < FRAME_HZ / 4; f++) tickWorld(world);
      expect(knocked[0], "control: it broke").toBe(1);
      return most;
    };
    expect(felt(SIGN), "the sign (m/s)").toBeCloseTo(0.3, 6);
    expect(felt(LAMP), "the lamp (m/s)").toBeCloseTo(8, 6);
  });

  it("when the height bounds are first read with a lamp broken, then its top is out of them, and back in them once it stands", () => {
    const bound = (solids: Surface): number => staticTop(solids, -0.05, 0.05, AHEAD - 0.05, AHEAD + 0.05);
    const whole = bound(solidsOf([], propColliders([LAMP])));
    const solids = solidsOf([], propColliders([LAMP]));
    solids.fellPost(0);
    expect(whole, "control: a standing lamp's top (m)").toBeGreaterThan(3);
    expect(bound(solids), "broken (m)").toBeLessThan(1);
    solids.standPosts();
    expect(bound(solids), "standing again (m)").toBe(whole);
  });

  it("when a lamp post takes two hits it leans at, then the second breaks it", () => {
    expect(driveAt(LAMP, [8]).breaks, "after one").toBe(0);
    expect(driveAt(LAMP, [8, 8]).breaks, "after two").toBe(1);
  });

  it("when a lamp post leaned one way takes as hard a hit from the other side, then that breaks it: bent back is bent again", () => {
    const { solids } = driveAt(LAMP, [8]);
    const knocked = new Uint8Array(1);
    expect(solids.posts!.lean(0), "control: leaned by the first (rad)").toBeGreaterThan(0.2);
    const car = makeCar("shape");
    const world = makeWorld([car], false, false, null);
    let breaks = 0;
    world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => void breaks++, fx: () => {}, wall: () => {} }, h);
    launch(car, 0, 2 * AHEAD, Math.PI, 0, -8);
    armSolids(solids);
    for (let f = 0; f < RUN_S * FRAME_HZ; f++) tickWorld(world);
    expect(breaks, "breaks").toBe(1);
    expect(car.group.position.z, "the car's middle (m)").toBeLessThan(AHEAD);
  });

  it("when the car meets a lamp post at 7 m/s with its wheels 2 m up, then it snaps the post it only leans from the road", () => {
    const road = driveAt(LAMP, [7]);
    expect(road.breaks, "breaks from the road").toBe(0);
    expect(road.lean, "lean from the road (rad)").toBeGreaterThan(0);
    expect(driveAt(LAMP, [7], 2).breaks, "breaks 2 m up").toBe(1);
  });

  it("when the posts are stood up again, then the broken one leans at a hit and stops the car as it did whole", () => {
    const { solids } = driveAt(LAMP, [15]);
    const knocked = new Uint8Array(1);
    const car = makeCar("shape");
    const world = makeWorld([car], false, false, null);
    world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => {}, fx: () => {}, wall: () => {} }, h);
    solids.standPosts();
    expect(solids.posts!.lean(0), "lean (rad)").toBe(0);
    launch(car, 0, 0, 0, 0, 8);
    armSolids(solids);
    for (let f = 0; f < RUN_S * FRAME_HZ; f++) tickWorld(world);
    expect(car.group.position.z, "the car's middle (m)").toBeLessThan(AHEAD);
    expect(solids.posts!.lean(0), "its lean at the new hit (rad)").toBeCloseTo(driveAt(LAMP, [8]).lean, 5);
  });
});

describe("given a monster truck, whose body stands higher than another car's", () => {
  afterEach(() => armSolids(null));

  /** A car of `cls`, whole or a wreck, meets a lamp of kind `prefab`, `side` m off its middle, at 24 m/s: its speed ahead (m/s) and its nose's dent (m) half a second on, and how often the lamp broke. */
  function through(cls: "sedan" | "monster", prefab: Placed["prefab"], side: number, wreck: boolean): { left: number; breaks: number; dent: number } {
    const solids = solidsOf([], propColliders([{ ...post(prefab), x: side }]));
    const knocked = new Uint8Array(1);
    let breaks = 0;
    const car = armedCar(cls);
    const world = makeWorld([car], false, false, null);
    world.world.collide = (c, i, h) => propContact(c, i, solids, knocked, { knock: () => void breaks++, fx: () => {}, wall: () => {} }, h);
    launch(car, 0, 0, 0, 0, 24);
    if (wreck) car.deform.armMasses(car.group, car.velocity, car.angular);
    const nose = car.cage.fields.planBox[3]!;
    armSolids(solids);
    for (let f = 0; f < FRAME_HZ / 2; f++) tickWorld(world);
    return { left: car.velocity.z, breaks, dent: nose - car.cage.fields.planBox[3]! };
  }

  for (const prefab of [PREFAB.lamp, PREFAB.acornLamp]) {
    for (const wreck of [false, true]) {
      it(`when ${wreck ? "its wreck slides" : "it drives"} into a ${prefab} at 24 m/s, then the lamp breaks and the truck goes on, as much slower as a sedan and with its nose dented`, () => {
        for (const side of [0, 0.5]) {
          const truck = through("monster", prefab, side, wreck);
          expect(truck.breaks, `${side} m off: breaks`).toBe(1);
          expect(truck.left, `${side} m off: speed ahead (m/s)`).toBeCloseTo(through("sedan", prefab, side, wreck).left, 0);
          if (side === 0) expect(truck.dent, "head-on: nose dent (m)").toBeGreaterThan(0.1);
        }
      });
    }
  }
});
