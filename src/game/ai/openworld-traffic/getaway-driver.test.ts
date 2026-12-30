import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { FLAT_GROUND } from "../../world/ground.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import { SHOVE } from "./getaway-driver.ts";
import type { OpenWorldTraffic } from "./openworld-traffic.ts";
import { WHEEL } from "./shot-wheel.ts";
import { DENTED_SPEED, FLEE_SPEED, MANNER } from "./traffic-constants.ts";
import { Clock, FakeField, type KinematicCar, makeTraffic, peopleAt, runSeconds, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const FAR = 1500;
const THIEF = 9;
/** The player's car, which stands in for the police car behind her. */
const POLICE = 0;
/** The street along the park's east side, on one of her courses, and her pace (m/s) on it. */
const ON_COURSE = { x: 65.1, z: -20, yaw: 0, speed: 12 };

/** How far (m) (x, z) is outside the body of `car`: 0 or less in it. */
function bodyGap(car: KinematicCar, x: number, z: number): number {
  const dx = x - car.group.position.x;
  const dz = z - car.group.position.z;
  const [sin, cos] = [detSin(car.yaw), detCos(car.yaw)];
  return Math.max(Math.abs(dx * sin + dz * cos) - HALF_LONG, Math.abs(dx * cos - dz * sin) - HALF_WIDE);
}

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

/** As `stolen`, and she has just come on to the course's first straight at speed. */
function onCourse(): Getaway {
  const run = stolen();
  runSeconds(run.field, run.traffic, run.clock, 1);
  run.car.stand(ON_COURSE.x, ON_COURSE.z, ON_COURSE.yaw);
  run.car.speed = ON_COURSE.speed;
  return run;
}

/** The share of `seconds` she is on an outer street with the police behind her, and the courses she takes, in turn. */
function flight({ field, traffic, clock, car }: Getaway, seconds: number): { outer: number; ways: number[] } {
  const { junctionX, junctionZ, boxHalf } = traffic.network;
  const edgeX = Math.max(...junctionX) - boxHalf;
  const edgeZ = Math.max(...junctionZ) - boxHalf;
  const course = traffic["movers"]["getaway"]["course"];
  const ways: number[] = [];
  let steps = 0;
  let outer = 0;
  runSeconds(field, traffic, clock, seconds, () => {
    const { x, z } = car.group.position;
    field.cars[POLICE]!.stand(x - 40 * detSin(car.yaw), z - 40 * detCos(car.yaw), car.yaw);
    steps++;
    if (Math.abs(x) > edgeX || Math.abs(z) > edgeZ) outer++;
    if (course["way"] >= 0 && ways.at(-1) !== course["way"]) ways.push(course["way"]);
  });
  return { outer: outer / steps, ways };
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

const BEFORE_HER = 3;
/** `people` cross the street before her both ways, one after the other `apart` s after the last at `pace` m/s, tried for every moment the first sets out, the city's or (`asPlayers`) bodies on foot: the nearest (m) any of them came to her moving car's body, her longest stand (s), the longest with none of them within `BEFORE_HER` m of her line (s), how far (m) off the middle of the street she came and her least speed (m/s, less than 0 backwards). */
function crossed(people: number, apart: number, pace: number, asPlayers = false): { nearest: number; longest: number; idle: number; aside: number; least: number } {
  const at = ON_COURSE.z + 40;
  const seen = { nearest: Infinity, longest: 0, idle: 0, aside: 0, least: Infinity };
  for (let sets = -5; sets <= 3; sets += 0.5) {
    const { field, traffic, clock, car } = onCourse();
    const { boxHalf, junctionX } = traffic.network;
    const middle = Math.min(...Array.from(junctionX).filter((line) => line > 0));
    const them = peopleAt(new Float32Array(people), new Float32Array(people));
    if (asPlayers) traffic.setWalkers(them);
    else traffic.setPeople(them);
    const from = clock.seconds;
    let stands = 0;
    let idles = 0;
    let isPast = false;
    runSeconds(field, traffic, clock, 20, () => {
      const { x, z } = car.group.position;
      isPast ||= z > at + 4;
      if (isPast) return;
      for (let one = 0; one < people; one++) {
        const way = one % 2 === 0 ? 1 : -1;
        const walked = Math.max(0, clock.seconds - from - sets - apart * one) * pace;
        them.x[one] = middle + way * (walked - boxHalf);
        them.z[one] = at + 0.6 * ((one * 7) % 5);
        them.yaw[one] = (way * Math.PI) / 2;
        them.speed[one] = walked > 0 ? pace : 0;
        them.velocityX[one] = way * them.speed[one]!;
        them.shown[one] = walked < 2 * boxHalf + 4 ? 1 : 0;
        if (them.shown[one] === 1 && Math.abs(car.speed) > 1.5) seen.nearest = Math.min(seen.nearest, bodyGap(car, them.x[one]!, them.z[one]!));
      }
      stands = Math.abs(car.speed) < 1 ? stands + STEP_SECONDS : 0;
      idles = stands > 0 && !them.x.some((theirs, one) => them.shown[one] === 1 && Math.abs(theirs - x) < BEFORE_HER) ? idles + STEP_SECONDS : 0;
      seen.idle = Math.max(seen.idle, idles);
      seen.longest = Math.max(seen.longest, stands);
      seen.aside = Math.max(seen.aside, Math.abs(x - middle));
      seen.least = Math.min(seen.least, car.speed);
    });
  }
  return seen;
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

  // mutation: sed -i 's/= self.crashed ? SHAKEN_SECONDS : 0;$/= 0;/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when it was dented on the run and she drives like anyone again, then she does not stop in the road to get over it after all", () => {
    const { field, traffic, clock, id, car } = stolen();
    car.crashed = true;
    traffic.endEvade(id);
    const { onTheRun } = traffic["driver"];
    const stopLatched = traffic["driver"]["stopLatched"];
    let stands = 0;
    let longest = 0;
    let after = 0;
    runSeconds(field, traffic, clock, 45, () => {
      if (onTheRun[id] === 1 || traffic.residentOf(id) !== THIEF) return;
      after += STEP_SECONDS;
      stands = car.speed < 0.5 && stopLatched[id]! < 0 ? stands + STEP_SECONDS : 0;
      longest = Math.max(longest, stands);
    });
    expect(after, "control: how long she drove like anyone (s)").toBeGreaterThan(10);
    expect(longest, "her longest stand with no red light to wait at (s)").toBeLessThan(5);
  });

  // mutation: sed -i 's/ || !snaps\[id\]!.alive) return FOOT_DOWN;/) return FOOT_DOWN;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when its engine is dead, then she gets no more out of it, not a rev and not a shove", () => {
    const { field, traffic, clock, car } = stolen();
    car.deform.drivetrainAlive = false;
    const { x, z } = car.group.position;
    runSeconds(field, traffic, clock, 6);
    expect(car.gridRev, "the revs").toBe(0);
    expect(wayFrom(car, x, z), "how far it got (m)").toBeLessThan(0.1);
  });

  const WAYS_OUT: Record<string, (run: Getaway) => void> = {
    "the police have lost her and she has got clear": ({ field, traffic, clock, id }) => {
      traffic.endEvade(id);
      runSeconds(field, traffic, clock, 20.5);
    },
    "she parks": ({ traffic, id }) => traffic["movers"]["park"](id - traffic["movers"].first),
    "she gets out": ({ traffic, id }) => void traffic.abandon(id),
    "it is put away": ({ traffic, id }) => traffic["movers"].bringBack(id),
    "a player takes it": ({ field, traffic, clock, id }) => {
      field.seats.add(id);
      runSeconds(field, traffic, clock, 1);
    },
  };
  for (const [way, leave] of Object.entries(WAYS_OUT)) {
    // mutation: sed -i 's/^\( *\)\(if (!flees) \)\?this.driver.onTheRun\[\(.*\)\] = 0;$//' src/game/ai/openworld-traffic/mover-fleet.ts
    it(`when ${way}, then whoever drives a car of that number next minds a dent again`, () => {
      const run = stolen();
      const { onTheRun } = run.traffic["driver"];
      expect(onTheRun[run.id], "control: she is on the run").toBe(1);
      leave(run);
      expect(onTheRun[run.id]).toBe(0);
    });
  }
});

describe("given somebody other than her at the wheel of a stolen car, or in her way", () => {
  const HOLDS = { throttle: 0, steer: 0, brake: 1, ebrake: false, boost: false };

  // mutation: sed -i 's/ \&\& this.handles\[slot\]!.driver === null;$/;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the police have her pull over on the course, then she stands and neither races on nor shoves", () => {
    const { field, traffic, clock, id, car } = onCourse();
    runSeconds(field, traffic, clock, 2);
    traffic.drivenCarAt(id)!.driver = () => HOLDS;
    runSeconds(field, traffic, clock, 5);
    const { x, z } = car.group.position;
    runSeconds(field, traffic, clock, 12);
    expect(wayFrom(car, x, z), "how far she got after she stood (m)").toBeLessThan(0.1);
    expect(traffic.isStolenParked(id), "she has not given the car up").toBe(false);
  });

  // mutation: sed -i 's/^    this.stood\[slot\] = 0;$/    this.stood[slot] = this.lost[slot] = 0;/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when they let her go again, then she finds herself a way from where the course has taken her", () => {
    const { field, traffic, clock, id } = onCourse();
    runSeconds(field, traffic, clock, 6);
    const route = (): number => traffic["driver"].offRoute(id, traffic["movers"]["routes"][id - traffic["movers"].first]!, field.cars[id]!.group.position.x, field.cars[id]!.group.position.z);
    traffic.drivenCarAt(id)!.driver = () => HOLDS;
    runSeconds(field, traffic, clock, 8);
    expect(route(), "control: her old way is somewhere else (m)").toBeGreaterThan(20);
    traffic.endEvade(id);
    traffic.drivenCarAt(id)!.driver = null;
    runSeconds(field, traffic, clock, 0.5);
    expect(route(), "how far she is from the way she has (m)").toBeLessThan(6);
  });

  const FOOT_OFF: Record<string, (run: Getaway) => void> = {
    "she is shot at": ({ traffic, id }) => void traffic.takeWheel(id, WHEEL.stop, 0, 0),
    "a player pulls at her door": ({ traffic, id }) => traffic.behave(id, MANNER.stands, 7),
  };
  for (const [how, takeFootOff] of Object.entries(FOOT_OFF)) {
    // mutation: sed -i 's/^    const revs = snaps.*$/    const revs = car.gridRev > 0.5 || this.getaway.isRevving(slot, this.seconds);/' src/game/ai/openworld-traffic/mover-fleet.ts
    it(`when ${how} while she revs the engine up, then it screams no longer`, () => {
      const run = stolen();
      runSeconds(run.field, run.traffic, run.clock, 0.5);
      expect(run.car.gridRev, "control: the revs").toBeGreaterThan(0.8);
      takeFootOff(run);
      runSeconds(run.field, run.traffic, run.clock, 2);
      expect(run.car.gridRev, "the revs two seconds later").toBeLessThan(0.05);
    });
  }

  // mutation: sed -i 's/^    return this.chaser\[slot\]! >= 0 || this.seconds < this.mannerUntil\[slot\]!;/    return this.seconds < this.mannerUntil[slot]!;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a player at her door has had her hurry for a moment only, then with the police behind her she is still at the race brain's pace long after", () => {
    const { field, traffic, clock, id, car } = onCourse();
    traffic.behave(id, MANNER.bolts, 1);
    let top = 0;
    runSeconds(field, traffic, clock, 12, () => {
      field.cars[POLICE]!.stand(car.group.position.x, car.group.position.z - 40, 0);
      top = Math.max(top, car.speed);
    });
    expect(top, "her best speed (m/s)").toBeGreaterThan(1.3 * FLEE_SPEED);
  });

  // mutation: sed -i 's/const isPressed = this.chaser\[slot\]! >= 0 || /const isPressed = /' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the same has happened and she is boxed in, then with the police behind her she shoves as soon as ever", () => {
    const run = stolen();
    run.traffic.behave(run.id, MANNER.bolts, 1);
    const { gaveUpAfter } = boxedIn(run, 20, () => false);
    expect(gaveUpAfter, "the seconds she held on").toBeLessThan(SHOVE.seconds + SHOVE.chased + 0.8);
  });

  // mutation: sed -i 's/ || this.getaway.isLost(slot);$/;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when she runs off the road just as she is clear of the police, then she makes her own way back to it", () => {
    const { field, traffic, clock, id, car } = onCourse();
    traffic.endEvade(id);
    runSeconds(field, traffic, clock, 19.9);
    car.stand(ON_COURSE.x + 8.5, ON_COURSE.z, 0);
    runSeconds(field, traffic, clock, 12);
    const { junctionX, junctionZ } = traffic.network;
    const { x, z } = car.group.position;
    const fromStreet = Math.min(...Array.from(junctionX, (line) => Math.abs(line - x)), ...Array.from(junctionZ, (line) => Math.abs(line - z)));
    expect(fromStreet, "from the middle of the nearest street (m)").toBeLessThan(traffic.network.boxHalf);
    expect(traffic.isStolenParked(id), "she has not given the car up").toBe(false);
  });

  // mutation: sed -i 's/ || this.movers.isStolen(id)) return false;/) return false;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when she has given the car up and got out, then it is not to be had again, by her or anyone", () => {
    const { traffic, id, car } = stolen();
    traffic.abandon(id);
    expect(traffic.isEmptyCar(id), "control: it stands empty").toBe(true);
    expect(traffic.canTake(id, true)).toBe(false);
    expect(traffic.carToTake(THIEF, car.group.position.x, car.group.position.z, true, () => true), "the car she goes for").not.toBe(id);
  });
});

describe("given somebody on the run at the wheel of a stolen car", () => {
  // mutation: sed -i 's/^export const REV_SECONDS = 0.7;$/export const REV_SECONDS = 0;/' src/game/ai/openworld-traffic/getaway-driver.ts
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
    const { field, traffic, clock, car } = onCourse();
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

  // mutation: sed -i 's/^    if (next !== OFF) this.take(.*$//' src/game/ai/openworld-traffic/city-course.ts
  it("when the police are after her for two minutes, then she turns off round one block and another, always by the streets round the park, and is on an outer street for less than a quarter of it", () => {
    const { outer, ways } = flight(onCourse(), 120);
    const beside = new Set(ways.filter((way) => way > 1));
    expect(beside.size, "ways round a block beside the park").toBeGreaterThan(2);
    expect(ways.every((way, at) => at === 0 || way > 1 !== ways[at - 1]! > 1), "the park's between any two").toBe(true);
    expect(outer, "the share of an outer street").toBeLessThan(0.25);
  });

  // mutation: sed -i 's/this.shunsOuter \&\& this.outer\[target\] === 1 ? OUTER_DETOUR : 0/0/' src/game/ai/openworld-traffic/trip-route.ts
  it("when she has only the streets' driver, on ice, then she keeps to the inner streets as well", () => {
    try {
      FLAT_GROUND.setFrost(1, 0);
      const { outer, ways } = flight(onCourse(), 240);
      expect(ways, "control: no course").toHaveLength(0);
      expect(outer, "the share of an outer street").toBeLessThan(0.25);
    } finally {
      FLAT_GROUND.setFrost(0, 0);
    }
  });

  // mutation: sed -i 's/ || activeGround().slick < 1) return false;/) return false;/' src/game/ai/openworld-traffic/city-course.ts
  it("when she is there at speed on an icy road, then the race's brain, which knows nothing of ice, does not take her", () => {
    const { field, traffic, clock, id, car } = onCourse();
    const { first } = traffic["movers"];
    const getaway = traffic["movers"]["getaway"];
    let raced = 0;
    try {
      FLAT_GROUND.setFrost(1, 0);
      runSeconds(field, traffic, clock, 3, () => (raced += getaway["does"][id - first] === 1 ? 1 : 0));
      expect(raced, "steps on the course on ice").toBe(0);
      FLAT_GROUND.setFrost(0, 0);
      car.stand(ON_COURSE.x, ON_COURSE.z, ON_COURSE.yaw);
      car.speed = ON_COURSE.speed;
      runSeconds(field, traffic, clock, 1, () => (raced += getaway["does"][id - first] === 1 ? 1 : 0));
      expect(raced, "control: steps on it once the ice is gone").toBeGreaterThan(0);
    } finally {
      FLAT_GROUND.setFrost(0, 0);
    }
  });

  // mutation: sed -i 's/this.field.length || activeGround().slick < 1) return null;/this.field.length) return null;/' src/game/ai/openworld-traffic/city-course.ts
  it("when the road freezes while the race's brain has her, then she is off the course at once", () => {
    const { field, traffic, clock, id } = onCourse();
    const { first } = traffic["movers"];
    const getaway = traffic["movers"]["getaway"];
    try {
      runSeconds(field, traffic, clock, 1);
      expect(getaway["does"][id - first], "control: the race's brain has her").toBe(1);
      FLAT_GROUND.setFrost(1, 0);
      stepField(field, traffic, clock);
      expect(getaway["does"][id - first], "she follows the streets").toBe(0);
    } finally {
      FLAT_GROUND.setFrost(0, 0);
    }
  });

  // mutation: sed -i 's/^    else this.passPeople(.*$//' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when somebody stands on the course ahead of her, then the race's brain does not take her over him", () => {
    const { field, traffic, clock, car } = onCourse();
    const him = peopleAt(Float32Array.of(ON_COURSE.x), Float32Array.of(ON_COURSE.z + 40));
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

  // mutation: sed -i 's/ ? Math.max(patience, SHOVE.free) : patience);/ ? Infinity : patience);/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when people stand right across the street for good, then she does not wait before them, and goes over nobody", () => {
    const { field, traffic, clock, id, car } = onCourse();
    const z = ON_COURSE.z + 40;
    const row = Float32Array.from({ length: 15 }, (_, at) => ON_COURSE.x - 14 + 2 * at);
    traffic.setWalkers(peopleAt(row, new Float32Array(row.length).fill(z)));
    let stands = 0;
    let longest = 0;
    let nearest = Infinity;
    runSeconds(field, traffic, clock, 25, () => {
      if (traffic.residentOf(id) !== THIEF || traffic.isStolenParked(id)) return;
      stands = car.speed < 0.5 ? stands + STEP_SECONDS : 0;
      longest = Math.max(longest, stands);
      for (const x of row) nearest = Math.min(nearest, wayFrom(car, x, z));
    });
    expect(longest, "her longest stand (s)").toBeLessThan(3);
    expect(nearest, "the nearest her car's middle came to anyone (m)").toBeGreaterThan(1.8);
  });

  // mutation: sed -i 's/clearAheadThen(people, x, z, yaw, look, side, this.pace, PERSON_GAP)/clearAhead(people, people?.shown ?? null, x, z, yaw, look, side)/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when two people hurry across before her, one each way, whenever they set out, then she is by without a stand, a metre and more from either", () => {
    const { nearest, longest, aside } = crossed(2, 0.6, 1.9);
    expect(nearest, "from her moving car to the nearest of them (m)").toBeGreaterThan(1);
    expect(longest, "her longest stand (s)").toBeLessThan(0.5);
    expect(aside, "how far off the middle of the street she came (m)").toBeLessThan(5.5);
  });

  // mutation: sed -i 's/walkersAheadThen(walkers, x, z, yaw, \(clearAheadThen(.*)\), side, this.pace, PERSON_GAP)/clearAhead(walkers, null, x, z, yaw, \1, side)/;s/import { clearAheadThen,/import { clearAhead, clearAheadThen,/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when it is two players on foot who hurry across, then she is by them as well", () => {
    const { nearest, longest } = crossed(2, 0.6, 1.9, true);
    expect(nearest, "from her moving car to the nearest of them (m)").toBeGreaterThan(1);
    expect(longest, "her longest stand (s)").toBeLessThan(0.5);
  });

  // mutation: sed -i 's/^    if (this.isCrossedBefore(self)) return false;$//' src/game/ai/openworld-traffic/getaway-driver.ts
  // mutation: sed -i 's/^    if (this.goesRound\[id\] === 0) this.wedge.watch(/    this.wedge.watch(/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when a crowd streams across before her, then she lets them by rather than shuttle about among them: she touches nobody, never rolls back, stays on the road and is off as soon as the last is by", () => {
    const { nearest, idle, aside, least } = crossed(8, 0.9, 1);
    expect(nearest, "from her moving car to the nearest of them (m)").toBeGreaterThan(0);
    expect(least, "her least speed (m/s)").toBeGreaterThanOrEqual(0);
    // How long she stands is up to them: they leave her no gap. With nobody before her she has no reason to.
    expect(idle, "her longest stand with nobody before her (s)").toBeLessThan(0.5);
    expect(aside, "how far off the middle of the street she came (m)").toBeLessThan(5.5);
  });

  // mutation: sed -i 's/^    if (ahead < look) {$/    if (look < 0) {/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when somebody stands there for good, then she finds a way round him in seconds, and touches him no more than before", () => {
    const { field, traffic, clock, car } = onCourse();
    const him = peopleAt(Float32Array.of(ON_COURSE.x), Float32Array.of(ON_COURSE.z + 40));
    traffic.setWalkers(him);
    let nearest = Infinity;
    let past = Infinity;
    const from = clock.seconds;
    runSeconds(field, traffic, clock, 25, () => {
      nearest = Math.min(nearest, wayFrom(car, him.x[0]!, him.z[0]!));
      if (car.group.position.z > him.z[0]! + 5) past = Math.min(past, clock.seconds - from);
    });
    expect(past, "past him after (s)").toBeLessThan(7);
    expect(nearest, "the nearest her car's middle came to him (m)").toBeGreaterThan(1.8);
  });

  // mutation: sed -i 's/^const GETS_CLEAR_SECONDS = 20;/const GETS_CLEAR_SECONDS = 0;/' src/game/ai/openworld-traffic/mover-fleet.ts
  // mutation: sed -i 's/^const GETS_CLEAR_SECONDS = 20;/const GETS_CLEAR_SECONDS = 180;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the police have lost her, then she waits at no light for twenty seconds more, and at the next red one after that like anyone", () => {
    let waited = 0;
    for (let run = 0; run < 6; run++) {
      const { field, traffic, clock, id, car } = onCourse();
      runSeconds(field, traffic, clock, 2 + run);
      traffic.endEvade(id);
      const stopLatched = traffic["driver"]["stopLatched"];
      let held = 0;
      runSeconds(field, traffic, clock, 19.5, () => void (held += stopLatched[id]! >= 0 ? 1 : 0));
      expect(held, `run ${run}: steps a light held her in`).toBe(0);
      runSeconds(field, traffic, clock, 60, () => void (waited += stopLatched[id]! >= 0 && car.speed < 1 ? STEP_SECONDS : 0));
    }
    expect(waited, "how long she waited at red lights after that, in all (s)").toBeGreaterThan(5);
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

  // mutation: sed -i 's/ > (SHOVE.speed \* easeNow()) \/ 2;/ > SHOVE.speed \/ 2;/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when the road is sheer ice and what boxes her in gives way after three seconds, then she gets away all the same", () => {
    const run = stolen();
    try {
      FLAT_GROUND.setFrost(1, 0);
      let held = 0;
      const { away, gaveUpAfter } = boxedIn(run, 14, () => ++held > 3 / STEP_SECONDS);
      expect(gaveUpAfter, "she has not given the car up").toBe(Infinity);
      expect(away, "how far she is from there (m)").toBeGreaterThan(SHOVE.out);
    } finally {
      FLAT_GROUND.setFrost(0, 0);
    }
  });

  // mutation: sed -i 's/^    if (since > SHOVE.seconds) {$/    if (false) {/' src/game/ai/openworld-traffic/getaway-driver.ts
  it("when nothing gives way, then she shoves for eight seconds and gives the car up", () => {
    const run = stolen();
    const { gaveUpAfter } = boxedIn(run, 20, () => false);
    expect(gaveUpAfter, "the seconds she held on").toBeGreaterThan(SHOVE.seconds);
    expect(gaveUpAfter, "the seconds she held on").toBeLessThan(SHOVE.seconds + SHOVE.chased + 2);
  });
});
