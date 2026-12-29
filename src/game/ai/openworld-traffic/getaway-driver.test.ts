import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { SHOVE } from "./getaway-driver.ts";
import type { OpenWorldTraffic } from "./openworld-traffic.ts";
import { DENTED_SPEED } from "./traffic-constants.ts";
import { Clock, FakeField, type KinematicCar, makeTraffic, runSeconds, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const FAR = 1500;
const THIEF = 9;
/** The player's car, which stands in for the police car behind her. */
const POLICE = 0;
/** The first straight of the city's course, on its way round, and her pace (m/s) on it. */
const ON_COURSE = { x: 195.3, z: -72.5, yaw: 0, speed: 12 };

type City = { field: FakeField; traffic: OpenWorldTraffic; clock: Clock };
type Getaway = City & { id: number; car: KinematicCar };

function city(): City {
  const field = new FakeField();
  field.cars[POLICE]!.stand(FAR, FAR, 0);
  return { field, traffic: makeTraffic(field, { movers: 8, kerb: 0, patrol: 1 }), clock: new Clock() };
}

/** Steps until one of the city's cars is as `wanted` says; its id. */
function findCar({ field, traffic, clock }: City, wanted: (id: number) => boolean): number {
  for (let step = 0; step < 300 / STEP_SECONDS; step++) {
    stepField(field, traffic, clock);
    for (let id = 1; id < field.cars.length; id++) if (wanted(id)) return id;
  }
  throw new Error("no such car in five minutes");
}

/** She has just got the wheel of a car parked in its space, a police car after her. */
function stolen(): Getaway {
  const run = city();
  const id = run.traffic.stealCar(findCar(run, (at) => run.traffic.canTake(at, false)), THIEF);
  expect(run.traffic.residentOf(id), "control: she is at the wheel").toBe(THIEF);
  run.traffic.evade(id, POLICE);
  return { ...run, id, car: run.field.cars[id]! };
}

const wayFrom = (car: KinematicCar, x: number, z: number): number => hypot2(car.group.position.x - x, car.group.position.z - z);

/** She stands where she is until `givesWay` to the speed (m/s) she has got up in a step; how far (m) she is from there at the end, and after how long (s) she has given the car up. */
function boxedIn({ field, traffic, clock, id, car }: Getaway, seconds: number, givesWay: (speed: number) => boolean): { away: number; gaveUpAfter: number } {
  const { x, z } = car.group.position;
  const { yaw } = car;
  let isHeld = true;
  let gaveUpAfter = Infinity;
  const from = clock.seconds;
  runSeconds(field, traffic, clock, seconds, () => {
    isHeld &&= !givesWay(Math.abs(car.speed));
    if (isHeld) car.stand(x, z, yaw);
    if (traffic.isStolenParked(id)) gaveUpAfter = Math.min(gaveUpAfter, clock.seconds - from);
  });
  return { away: wayFrom(car, x, z), gaveUpAfter };
}

describe("given a car that waits in traffic with its driver at the wheel", () => {
  // mutation: sed -i 's/^    if (this.state\[slot\] === MOVER.driving) this.behave(id, MANNER.stands, seconds);$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when somebody on the run makes for it, then it stays where it is and can be had until she is there, and drives on once nobody comes", () => {
    const run = city();
    const { field, traffic, clock } = run;
    const id = findCar(run, (at) => !traffic.isEmptyCar(at) && traffic.canTake(at, true));
    const car = field.cars[id]!;
    const { x, z } = car.group.position;
    let refusals = 0;
    traffic.keepCar(id);
    runSeconds(field, traffic, clock, 40, () => {
      if (!traffic.canTake(id, true)) refusals++;
      traffic.keepCar(id);
    });
    expect(refusals, "steps it was not to be had in").toBe(0);
    expect(wayFrom(car, x, z), "how far it got (m)").toBeLessThan(1);
    runSeconds(field, traffic, clock, 60);
    expect(wayFrom(car, x, z), "how far it got once nobody came (m)").toBeGreaterThan(10);
  });
});

describe("given two empty cars somebody on the run could have", () => {
  // mutation: sed -i 's/^const HEMMED_COST = 10;$/const HEMMED_COST = 0;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when the nearer one has another car right ahead of it, then she goes for the one she can simply drive away in", () => {
    const { field, traffic, clock } = city();
    runSeconds(field, traffic, clock, 5);
    const [near, other] = field.cars.map((_, id) => id).filter((id) => id > 0 && traffic.canTake(id, false));
    const { x, z } = field.cars[near!]!.group.position;
    field.cars[near!]!.stand(x, z, 0);
    field.cars[other!]!.stand(x + 6, z, 0);
    const pick = (): number => {
      stepField(field, traffic, clock);
      return traffic.carToTake(THIEF, x, z, false, () => true);
    };
    expect(pick(), "with room ahead of both").toBe(near);
    field.cars[POLICE]!.stand(x, z + 5.5, 0);
    expect(pick(), "with the nearer one boxed in ahead").toBe(other);
  });
});

describe("given a stolen car that has been hit", () => {
  // mutation: sed -i 's/^    const minds = self.crashed \&\& this.onTheRun\[id\] === 0;/    const minds = self.crashed;/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when it is dented, then she neither sits there shaken nor drives like somebody who minds the dent", () => {
    const { field, traffic, clock, car } = stolen();
    car.crashed = true;
    let top = 0;
    runSeconds(field, traffic, clock, 10, () => void (top = Math.max(top, car.speed)));
    expect(top, "her best speed (m/s)").toBeGreaterThan(1.5 * DENTED_SPEED);
  });

  // mutation: sed -i 's/^    if (revs || !alive) return FOOT_DOWN;/    if (revs) return FOOT_DOWN;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when its engine is dead, then she gets no more out of it, not a rev and not a shove", () => {
    const { field, traffic, clock, car } = stolen();
    car.deform.drivetrainAlive = false;
    const { x, z } = car.group.position;
    runSeconds(field, traffic, clock, 6);
    expect(car.gridRev, "the revs").toBe(0);
    expect(wayFrom(car, x, z), "how far it got (m)").toBeLessThan(0.1);
  });

  const WAYS_OUT: Record<string, (run: Getaway) => void> = {
    "the police have lost her": ({ traffic, id }) => traffic.endEvade(id),
    "she parks": ({ traffic, id }) => traffic["movers"]["park"](id - traffic["movers"].first),
    "she gets out": ({ traffic, id }) => void traffic.abandon(id),
    "it is put away": ({ traffic, id }) => traffic["movers"].bringBack(id),
    "a player takes it": ({ field, traffic, clock, id }) => {
      field.seats.add(id);
      runSeconds(field, traffic, clock, 1);
    },
  };
  for (const [way, leave] of Object.entries(WAYS_OUT)) {
    // mutation: sed -i 's/^\( *\)this.driver.onTheRun\[\(.*\)\] = 0;$//' src/game/ai/openworld-traffic/mover-fleet.ts
    it(`when ${way}, then whoever drives a car of that number next minds a dent again`, () => {
      const run = stolen();
      const { onTheRun } = run.traffic["driver"];
      expect(onTheRun[run.id], "control: she is on the run").toBe(1);
      leave(run);
      expect(onTheRun[run.id]).toBe(0);
    });
  }
});

describe("given somebody on the run at the wheel of a stolen car", () => {
  // mutation: sed -i 's/^const REV_SECONDS = 0.7;$/const REV_SECONDS = 0;/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when she has just got in, then the engine screams while the car still stands, and then she is off", () => {
    const { field, traffic, clock, car } = stolen();
    const { x, z } = car.group.position;
    runSeconds(field, traffic, clock, 0.6);
    expect(car.gridRev, "the revs, 0 to 1").toBeGreaterThan(0.8);
    expect(wayFrom(car, x, z), "how far the car has rolled (m)").toBeLessThan(0.1);
    runSeconds(field, traffic, clock, 6);
    expect(car.gridRev, "the revs under way").toBeLessThan(0.01);
    expect(wayFrom(car, x, z), "how far she is six seconds later (m)").toBeGreaterThan(15);
  });

  // mutation: sed -i 's/^const ENTERS = { speed: 9,/const ENTERS = { speed: 900,/' src/game/ai/openworld-traffic/city-course.ts
  it("when she is on the city's course at speed, then the race's brain drives her round it faster than a police car that does 25 m/s all the way", () => {
    const { field, traffic, clock, car } = stolen();
    runSeconds(field, traffic, clock, 1);
    car.stand(ON_COURSE.x, ON_COURSE.z, ON_COURSE.yaw);
    car.speed = ON_COURSE.speed;
    let way = 0;
    let least = Infinity;
    const from = clock.seconds;
    runSeconds(field, traffic, clock, 25, () => {
      way += Math.abs(car.speed) * STEP_SECONDS;
      const police = 25 * (clock.seconds - from) - 20;
      if (clock.seconds - from > 5) least = Math.min(least, way - police);
      field.cars[POLICE]!.stand(car.group.position.x, car.group.position.z - 40, 0);
    });
    expect(least, "the least she is ahead of it (m)").toBeGreaterThan(0);
  });

  // mutation: sed -i 's/^    else brakeForPeople(.*$//' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when somebody stands on the course ahead of her, then the race's brain does not take her over him", () => {
    const { field, traffic, clock, car } = stolen();
    runSeconds(field, traffic, clock, 1);
    car.stand(ON_COURSE.x, ON_COURSE.z, ON_COURSE.yaw);
    car.speed = ON_COURSE.speed;
    const him = { count: 1, x: Float32Array.of(ON_COURSE.x), z: Float32Array.of(ON_COURSE.z + 90) };
    traffic.setWalkers(him);
    let nearest = Infinity;
    let top = 0;
    runSeconds(field, traffic, clock, 12, () => {
      top = Math.max(top, car.speed);
      nearest = Math.min(nearest, wayFrom(car, him.x[0]!, him.z[0]!));
    });
    expect(top, "control: at the race brain's pace (m/s)").toBeGreaterThan(ON_COURSE.speed);
    expect(nearest, "the nearest her car's middle came to him (m)").toBeGreaterThan(3);
  });

  // mutation: sed -i 's/^export const SHOVE = { moved: 0.5, chased: 1,/export const SHOVE = { moved: 0.5, chased: 1e9,/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when she is boxed in by what gives way only to a car driven hard at it, then she shoves herself free and drives on", () => {
    const run = stolen();
    const { x, z } = run.car.group.position;
    run.field.cars[POLICE]!.stand(x + 5.5 * detSin(run.car.yaw), z + 5.5 * detCos(run.car.yaw), run.car.yaw);
    let pushes = 0;
    const { away, gaveUpAfter } = boxedIn(run, 8, (speed) => (speed > 0.4 ? ++pushes : pushes) > 20);
    expect(away, "how far she is from there (m)").toBeGreaterThan(SHOVE.out);
    expect(gaveUpAfter, "she has not given the car up").toBe(Infinity);
  });

  // mutation: sed -i 's/^    if (since > SHOVE.seconds) {$/    if (false) {/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when nothing gives way, then she shoves for eight seconds and gives the car up", () => {
    const run = stolen();
    const { gaveUpAfter } = boxedIn(run, 20, () => false);
    expect(gaveUpAfter, "the seconds she held on").toBeGreaterThan(SHOVE.seconds);
    expect(gaveUpAfter, "the seconds she held on").toBeLessThan(SHOVE.seconds + SHOVE.chased + 2);
  });
});
