import { describe, expect, it } from "vitest";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { openWorldCourse } from "../../world/openworld/openworld-course.ts";
import { Track } from "../../world/track.ts";
import { HunterBrain } from "../hunter.ts";
import type { MakeHunters } from "./chase-pack.ts";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { CAR_LOST_DISTANCE, HOME_CARS, MAX_PATROL_CARS, PATROL_SLOTS } from "./crime-constants.ts";
import { type Harness, harness, runFor } from "./crime-fixture.test-util.ts";

const EAST = Math.PI / 2;
const CAR_X = 60;

const course = new Track(openWorldCourse(layOutLots()));
/** Survival's own hunters on the city's course, without its solids: the fake street has none. */
const cityHunters: MakeHunters = (racers, units) => new HunterBrain(course, [], racers, racers, units, 7);

/** The player drives slowly round in the police's sight, the chase of him on step `step`; each foot cop has a car of his own at the kerb. `pool`: how many cars the city has in all. */
function chased(step: number, pool = Infinity, hunters: MakeHunters | undefined = cityHunters, leaseX = 20): { run: Harness; car: number } {
  const run = harness([50, 40, 70], { withCars: true, hunters });
  const street = run.street!;
  street.leaseAt = { x: leaseX, z: 0, yaw: EAST };
  const car = street.addCar(CAR_X, 0, EAST, 0, -1, false);
  runFor(run, 0.1);
  street.homeCars = HOME_CARS;
  street.pool = pool;
  run.scene.reportRedLight(car, CAR_X, 0);
  runFor(run, 0.6);
  run.scene.foot.ladder.open(RUNG.player, step);
  return { run, car };
}

/** He drives round in a circle of 20 m at 8 m/s for `seconds`; the most police cars after him at once. */
function drive({ run, car }: { run: Harness; car: number }, seconds: number): number {
  const him = run.street!.snaps[car]!;
  const out = { cops: 0, hold: 0, left: 0 };
  let most = 0;
  for (let tenth = 0; tenth < seconds * 10; tenth++) {
    const angle = tenth * 0.04;
    him.x = CAR_X + 20 * Math.sin(angle);
    him.z = 20 - 20 * Math.cos(angle);
    him.vx = 8 * Math.cos(angle);
    him.vz = 8 * Math.sin(angle);
    him.yaw = Math.atan2(him.vx, him.vz);
    runFor(run, 0.1);
    if (run.scene.chaseOf(car, out)) most = Math.max(most, out.cops);
  }
  return most;
}

describe("given a chase of the player that has come to the pack", () => {
  // mutation: sed -i 's/^    this.brain.most = most;/    this.brain.most = 99;/' src/game/ai/openworld-crime/chase-pack.ts
  it("when two cars are to work together, then two are after him, and no more", () => {
    expect(drive(chased(CHASE_STEP.pack), 12)).toBe(2);
  });

  // mutation: sed -i 's/^const PACK_AT = \[0, 0, 0, 2, PATROL_SLOTS\] as const;/const PACK_AT = [0, 0, 0, 2, 2] as const;/' src/game/ai/openworld-crime/chases.ts
  it("when the whole force is out, then every police car the city has is after him, the ones that stood at the cops' kerbs too", () => {
    expect(PATROL_SLOTS, "control: the called and the cops' own").toBe(MAX_PATROL_CARS + HOME_CARS);
    expect(drive(chased(CHASE_STEP.hunt), 20)).toBe(PATROL_SLOTS);
  });

  it("when the city has one car to spare, then that one hunts him alone", () => {
    expect(drive(chased(CHASE_STEP.hunt, 1), 12)).toBe(1);
  });

  // mutation: sed -i '/^      if (this.slotOf\[unit\]! >= 0 \&\& !this.patrol.isLeased(this.slotOf\[unit\]!)) this.slotOf\[unit\] = -1;$/d' src/game/ai/openworld-crime/chase-pack.ts
  it("when the clock jumps on just after the hunting cars were lost, so they are back in the city's pool while their wrecks still count, then the hunt goes on with others", () => {
    const hunt = chased(CHASE_STEP.hunt);
    expect(drive(hunt, 8), "control: the pack is out").toBeGreaterThan(2);
    const street = hunt.run.street!;
    for (const handle of street.leased) street.gone.add(handle);
    const before = street.released.length;
    drive(hunt, 0.3);
    hunt.run.now += 60;
    expect(drive(hunt, 12), "cars after him").toBeGreaterThan(0);
    expect(street.released.length, "control: lost cars were given back").toBeGreaterThan(before);
  });

  it("when the course has no hunters, then the cars that follow him stay on him", () => {
    expect(drive(chased(CHASE_STEP.hunt, Infinity, () => null), 6)).toBeGreaterThan(0);
  });
});

describe("given a car of the traffic the whole force hunts", () => {
  function hunted(): { run: Harness; car: number } {
    const hunt = chased(CHASE_STEP.hunt);
    hunt.run.street!.traffic[hunt.car] = true;
    drive(hunt, 12);
    return hunt;
  }

  /** The police car nearest `car` that can drive and is after somebody. */
  function nearestPolice({ run, car }: { run: Harness; car: number }): number {
    const { snaps, leased, sirens } = run.street!;
    const gap = (at: number): number => Math.hypot(snaps[at]!.x - snaps[car]!.x, snaps[at]!.z - snaps[car]!.z);
    return [...leased].filter((at) => snaps[at]!.alive && sirens[at]).sort((a, b) => gap(a) - gap(b))[0]!;
  }

  // mutation: sed -i 's/^      if (!car.alive || gap >= nearestGap) continue;/      if (gap >= nearestGap) continue;/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when the police car it runs from is wrecked, then it runs from the nearest of the others from the next step on", () => {
    const hunt = hunted();
    const { evading, snaps } = hunt.run.street!;
    const first = evading[hunt.car]!;
    expect(first, "the car it runs from at first").toBe(nearestPolice(hunt));
    snaps[first]!.alive = false;
    runFor(hunt.run, 0.1);
    expect(evading[hunt.car], "and after that one's wreck").toBe(nearestPolice(hunt));
    expect(evading[hunt.car], "control: another one").not.toBe(first);
  });

  // mutation: sed -i 's/^    this.ports.endEvade(carIndex);$//' src/game/ai/openworld-crime/patrol-cars.ts
  it("when the chase is over, then its driver is back in traffic at once, though the pack had sent its last car after somebody else", () => {
    const { run, car } = hunted();
    for (let slot = 0; slot < PATROL_SLOTS; slot++) run.scene["patrol"]!.setHunted(slot, -1);
    expect(run.street!.evading[car], "control: it was running").toBeGreaterThanOrEqual(0);
    run.scene.foot.ladder.close(RUNG.player);
    runFor(run, 0.2);
    expect(run.street!.evading[car], "nobody it runs from").toBe(-1);
  });

  // mutation: sed -i 's/^    if (this.isNearestAfter(slot, target)) this.ports.evade(target, this.handle\[slot\]!);$//' src/game/ai/openworld-crime/patrol-cars.ts
  it("when the pack takes it on from nobody, then its driver runs from the next step on", () => {
    const { run, car } = hunted();
    run.street!.evading[car] = -1;
    runFor(run, 0.1);
    expect(run.street!.evading[car]).toBeGreaterThanOrEqual(0);
  });

  // mutation: sed -i 's/ \&\& this.placeOf(PATROL_SLOTS, target) === 0) this.ports.endEvade(target);/) this.ports.endEvade(target);/' src/game/ai/openworld-crime/patrol-cars.ts
  it("when one police car goes off it and others stay, then its driver is not told that nobody is after it; when the last one goes, it is", () => {
    const { run, car } = hunted();
    const patrol = run.scene["patrol"]!;
    const [first, ...others] = Array.from({ length: PATROL_SLOTS }, (_, slot) => slot).filter((slot) => patrol.isHunting(slot));
    expect(others.length, "control: cars that stay").toBeGreaterThan(0);
    patrol.dismiss(first!, run.now);
    expect(run.street!.evading[car], "with others after it").toBeGreaterThanOrEqual(0);
    for (const slot of others) patrol.dismiss(slot, run.now);
    expect(run.street!.evading[car], "with none").toBe(-1);
  });
});

describe("given a player the whole force hunts who gets out of sight", () => {
  // mutation: sed -i 's/^    while (this.size > most) this.dropFarthest();/    void 0;/' src/game/ai/openworld-crime/chase-pack.ts
  it("when the chase comes down step by step, then the pack goes with it: two cars, then the ones that look for him, then none", () => {
    const hunt = chased(CHASE_STEP.hunt);
    drive(hunt, 12);
    const { run, car } = hunt;
    const ladder = run.scene.foot.ladder;
    const packed = (): number => {
      const out = { cops: 0, hold: 0, left: 0 };
      run.street!.snaps[car]!.x = 5 * CAR_LOST_DISTANCE;
      runFor(run, 0.5);
      return run.scene.chaseOf(car, out) ? out.cops : 0;
    };
    packed();
    while (ladder.step[RUNG.player] === CHASE_STEP.hunt) packed();
    expect(packed(), "cars on the third step").toBeLessThanOrEqual(2);
    for (let half = 0; half < 80 && ladder.step[RUNG.player] !== CHASE_STEP.none; half++) packed();
    expect(ladder.step[RUNG.player], "the chase is over").toBe(CHASE_STEP.none);
    runFor(run, 12);
    expect(run.street!.sirens.filter((on, handle) => on && run.street!.snaps[handle]!.alive), "sirens still on").toHaveLength(0);
  });
});

describe("given somebody standing in a hunting car's way", () => {
  // mutation: sed -i 's/ Math.max(0, near - PERSON_GAP))/ 999)/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when it comes at him from eighty metres off, then it stops for him: the pack runs nobody down", () => {
    const { run, car } = chased(CHASE_STEP.pack, 1, cityHunters, -40);
    const street = run.street!;
    street.people.count = 1;
    street.people.x[0] = 48;
    street.people.z[0] = 0;
    let nearest = Infinity;
    for (let tenth = 0; tenth < 120; tenth++) {
      runFor(run, 0.1);
      for (let handle = 0; handle < street.snaps.length; handle++) {
        if (handle === car || !street.leased.has(handle) || street.drivers[handle] === null) continue;
        nearest = Math.min(nearest, Math.hypot(street.snaps[handle]!.x - 48, street.snaps[handle]!.z));
      }
    }
    expect(nearest, "metres between a hunting car's middle and him").toBeGreaterThan(2.5);
    expect(nearest, "control: it did come at him").toBeLessThan(12);
  });
});
