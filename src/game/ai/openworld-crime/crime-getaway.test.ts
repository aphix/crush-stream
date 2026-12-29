import { describe, expect, it } from "vitest";
import { SUBJECT_MODE } from "./case-table.ts";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { CRIME_STREAM } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import { bustedResidents, FAR_TICK, type Harness, harness, runFor, runUntil, STEP_SECONDS } from "./crime-fixture.test-util.ts";
import type { LineOfSight } from "./offence-source.ts";

const WEST = -Math.PI / 2;
const SUSPECT = 2;
const SUSPECT_X = 100;
/** Fewer than this share of all draws make an average person go for a car: a seed whose draw is under it stages one who does. */
const GOES_FOR_CAR = 0.04;

/** A seed with which the suspect, average in everything, goes for a car. */
function getawaySeed(): number {
  for (let seed = 1; seed < 1000; seed++) if (crimeDraw(seed, CRIME_STREAM.getaway, SUSPECT, FAR_TICK) < GOES_FOR_CAR) return seed;
  throw new Error("no seed under a thousand has a getaway");
}

/** The police cars set out so far off that the first cop there is the one on foot. */
const CARS_FROM_X = -200;

/** A suspect at x = 100 who runs when the cop at `copX` comes, and an empty car at `carX`. */
function staged(copX: number, carX: number, carZ = 0, sight?: LineOfSight): { run: Harness; car: number } {
  const run = harness([copX, 0, 0], { withCars: true, seed: getawaySeed(), sight });
  run.street!.leaseAt = { x: CARS_FROM_X, z: 0, yaw: -WEST };
  const car = run.street!.parkCar(carX, carZ, WEST);
  run.offences.x[SUSPECT] = SUSPECT_X;
  run.offences.commitCrime(SUSPECT);
  return { run, car };
}

/** A cop this far (m) up the street has her run and is long in coming. */
const FAR_COP_X = 135;

/** A tenth of a second of her run: where she is, and the car she goes for (-1: none). */
type Tenth = { x: number; z: number; car: number; boards: boolean };

/** The suspect's run up to `seconds` long, till she drives off, tenth by tenth; `each` after every one. */
function runOf(run: Harness, seconds: number, each?: (tenth: Tenth) => void): Tenth[] {
  const { table, walkers } = run.scene.foot;
  const tenths: Tenth[] = [];
  runUntil(run, seconds, () => {
    const slot = table.subjectOf[SUSPECT]!;
    if (slot < 0 || table.mode[slot] !== SUBJECT_MODE.fleeing) return run.droveOffs.length > 0;
    const at = run.scene.foot.walkerOf(slot);
    const tenth = { x: walkers.x[at]!, z: walkers.z[at]!, car: table.getawayCar[slot]!, boards: table.boardedAt[slot]! < Infinity };
    tenths.push(tenth);
    each?.(tenth);
    return run.droveOffs.length > 0;
  });
  return tenths;
}

/** The longest (s) she stayed within half a metre on her way to a car. */
function longestStand(tenths: readonly Tenth[]): number {
  let longest = 0;
  for (let from = 0; from < tenths.length; from++) {
    let to = from;
    while (to < tenths.length && !tenths[to]!.boards && Math.hypot(tenths[to]!.x - tenths[from]!.x, tenths[to]!.z - tenths[from]!.z) < 0.5) to++;
    longest = Math.max(longest, (to - from) * STEP_SECONDS);
  }
  return longest;
}

const rides = (run: Harness): string => run.droveOffs.map((ride) => `${ride.resident} in ${ride.car}`).join(", ");

/** The highest step any driver's chase has been on. */
const highest = (run: Harness): number => Math.max(...run.scene.foot.ladder.highest.subarray(RUNG.driver));

describe("given a suspect on the run who goes for a car", () => {
  // mutation: sed -i 's/^    this.ladder.open(rung, Math.min(CHASE_STEP.hunt, step + 1));$//' src/game/ai/openworld-crime/chases.ts
  it("when she gets to one ahead of the cop, then she drives off in it, the chase goes over to the car a step up and climbs to the whole force", () => {
    const { run, car } = staged(115, 90);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    expect(run.droveOffs.map((ride) => `${ride.resident} in ${ride.car}`).join(", ")).toBe(`${SUSPECT} in ${car}`);
    runFor(run, 0.2);
    expect(run.scene.foot.table.subjectOf[SUSPECT], "no suspect on foot any more").toBe(-1);
    expect(highest(run), "the step the chase of the car begins on").toBe(CHASE_STEP.pack);
    const her = run.street!.snaps[car]!;
    // Kept before a cop's eyes, as one is who does not shake them off.
    runUntil(run, 60, () => {
      her.x = run.scene.foot.walkers.x[0]! - 12;
      return highest(run) === CHASE_STEP.hunt;
    });
    expect(highest(run), "the step it comes to").toBe(CHASE_STEP.hunt);
  });

  // mutation: sed -i 's/^    this.refusedUntil\[slot \* MAX_CARS + .*$//' src/game/ai/openworld-crime/getaways.ts
  it("when the car she got into will not start, then she runs to the next one and drives off in that", () => {
    const { run, car } = staged(125, 95);
    const next = run.street!.parkCar(80, 0, WEST);
    run.street!.stalls.add(car);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    expect(run.droveOffs.map((ride) => `${ride.resident} in ${ride.car}`).join(", ")).toBe(`${SUSPECT} in ${next}`);
  });

  // mutation: sed -i 's/^    if (cop >= 0 \&\& this.cops.nearestGap <= BUST_REACH) {/    if (false) {/' src/game/ai/openworld-crime/suspects.ts
  it("when a cop is at the door while she is still getting in, then he has her and the car stays", () => {
    const { run } = staged(115, 90);
    const { table, walkers } = run.scene.foot;
    const boarding = (): number => table.boardedAt.findIndex((at, slot) => table.resident[slot] === SUSPECT && at < Infinity);
    runUntil(run, 60, () => boarding() >= 0);
    const slot = boarding();
    expect(slot, "control: she is getting in").toBeGreaterThanOrEqual(0);
    const at = run.scene.foot.walkerOf(slot);
    walkers.place(0, walkers.x[at]! + 0.5, walkers.z[at]!);
    runUntil(run, 20, () => run.busts.length > 0);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
    expect(run.droveOffs, "cars taken").toHaveLength(0);
  });

  // mutation: sed -i 's/^    if (cop >= 0 \&\& this.cops.nearestGap <= BUST_REACH) {/    if (false) {/' src/game/ai/openworld-crime/suspects.ts
  it("when the cop catches up with her before the door, then she is arrested on foot and the car stays where it is", () => {
    const { run, car } = staged(106, 76);
    const { table } = run.scene.foot;
    run.offences.nerves[SUSPECT]!.fitness = 0;
    let wentForIt = false;
    let gotIn = false;
    runUntil(run, 60, () => {
      wentForIt ||= table.getawayCar.includes(car);
      gotIn ||= table.boardedAt.some((at) => at !== Infinity);
      return run.busts.length > 0;
    });
    expect(wentForIt, "control: she was after the car").toBe(true);
    expect(gotIn, "she was at its door").toBe(false);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
    expect(run.droveOffs, "cars taken").toHaveLength(0);
  });
});

describe("given a suspect on the run and a car she cannot simply walk to", () => {
  // mutation: sed -i 's/^    this.refusedUntil\[slot \* MAX_CARS + /    this.refusedUntil.fill(0);&/' src/game/ai/openworld-crime/getaways.ts
  it("when two cars will not start, then she does not go back to the first but drives off in the third", () => {
    const { run, car } = staged(FAR_COP_X, 95);
    const second = run.street!.parkCar(90, 0, WEST);
    const third = run.street!.parkCar(76, 0, WEST);
    run.street!.stalls.add(car).add(second);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    expect(rides(run)).toBe(`${SUSPECT} in ${third}`);
  });

  // mutation: sed -i 's/^    return walkers.speed\[walker\]! > 0 || this.tryNext(.*$/    return true;/' src/game/ai/openworld-crime/getaways.ts
  it("when another car stands right in front of it, then she does not wait at the curb but drives off in the next one", () => {
    const { run, car } = staged(FAR_COP_X, 100, 14);
    const next = run.street!.parkCar(80, 0, WEST);
    run.street!.behind.add(car);
    const tenths = runOf(run, 60);
    expect(tenths.some((tenth) => tenth.car === car), "control: the nearer one was hers to go for").toBe(false);
    expect(rides(run)).toBe(`${SUSPECT} in ${next}`);
    expect(longestStand(tenths), "the longest she stood (s)").toBeLessThan(1);
  });

  // mutation: sed -i 's/ || gap + ROUND_CAR > AT_IT_WITHIN \* seeker.speed) return false;/) return false;/' src/game/ai/openworld-crime/getaways.ts
  it("when she is a slow runner, then she goes for it only from where she can be at its door in eight seconds", () => {
    const { run, car } = staged(FAR_COP_X, 72);
    run.offences.nerves[SUSPECT]!.fitness = 0;
    const tenths = runOf(run, 60);
    const sets = tenths.findIndex((tenth) => tenth.car === car);
    const door = tenths.findIndex((tenth) => tenth.boards);
    expect(sets, "control: she goes for it").toBeGreaterThan(0);
    expect(tenths[sets]!.x, "where from: not from where she first ran").toBeLessThan(SUSPECT_X - 1);
    expect((door - sets) * STEP_SECONDS, "how long it took her (s)").toBeLessThan(8);
  });

  // mutation: sed -i 's/^      if (metres \* CRIME_STEP_SECONDS > AT_IT_WITHIN \* pace) return .*$//' src/game/ai/openworld-crime/getaways.ts
  it("when it is near but the houses between make the way to it long, then she does not set out for it from there; with no houses she does", () => {
    const pastHouses: LineOfSight = (ax, az, bx, bz) => Math.abs(az - bz) < 1 || Math.abs(ax - bx) < 2;
    const goes = (sight?: LineOfSight): boolean => {
      const { run, car } = staged(FAR_COP_X, 80, 20, sight);
      return runOf(run, 60).slice(0, 5).some((tenth) => tenth.car === car);
    };
    expect(goes(), "no houses").toBe(true);
    expect(goes(pastHouses), "houses").toBe(false);
  });

  // mutation: sed -i 's/^    if (seconds - this.setOutAt\[slot\]! > AT_IT_WITHIN .*$//' src/game/ai/openworld-crime/getaways.ts
  it("when it rolls away before her, then she has given it up after eight seconds and does not go for it again at once", () => {
    const { run, car } = staged(FAR_COP_X, 88);
    const at = run.street!.snaps[car]!;
    const tenths = runOf(run, 17, ({ x, car: hers }) => {
      if (hers === car) at.x = Math.min(at.x, x - 9);
    });
    const goesFor = tenths.filter((tenth) => tenth.car === car).length * STEP_SECONDS;
    expect(goesFor, "how long she ran after it (s)").toBeGreaterThan(7);
    expect(goesFor, "and no longer than (s)").toBeLessThan(8.3);
  });

  // mutation: sed -i 's/^      this.offGraph\[slot\] = 1;$//' src/game/ai/openworld-crime/getaways.ts
  it("when a post hides its door from her for a moment on her way over, then she goes on to it and does not turn back", () => {
    const post: LineOfSight = (_ax, az, _bx, bz) => bz < 6 || az < 3 || az > 5;
    const { run, car } = staged(FAR_COP_X, 100, 14, post);
    const tenths = runOf(run, 60);
    expect(rides(run)).toBe(`${SUSPECT} in ${car}`);
    expect(longestStand(tenths), "the longest she stood (s)").toBeLessThan(1);
    expect(tenths.filter((tenth) => tenth.car === car && !tenth.boards).length * STEP_SECONDS, "her way to it (s)").toBeLessThan(6);
  });

  // mutation: sed -i 's/walkers.straightClear(x, z, aim.x, aim.z));/walkers.straightClear(x, z, door.x, door.z));/' src/game/ai/openworld-crime/getaways.ts
  it("when something stands on her way round the car's nose, though she sees the door past it, then she does not go through it", () => {
    const BOX = { x: 99.1, z: 6, half: 0.5 };
    const isIn = (x: number, z: number): boolean => Math.abs(x - BOX.x) < BOX.half && Math.abs(z - BOX.z) < BOX.half;
    const past: LineOfSight = (ax, az, bx, bz) => {
      for (let share = 0; share <= 1; share += 0.02) if (isIn(ax + (bx - ax) * share, az + (bz - az) * share)) return false;
      return true;
    };
    const { run, car } = staged(FAR_COP_X, 100, 12, past);
    const next = run.street!.parkCar(80, 0, WEST);
    const tenths = runOf(run, 60);
    expect(past(SUSPECT_X, 0, 101.5, 12), "control: she sees the door").toBe(true);
    expect(tenths.filter((tenth) => isIn(tenth.x, tenth.z)).length, "tenths in it").toBe(0);
    expect([car, next], "a car she drives off in").toContain(run.droveOffs[0]?.car);
  });
});

describe("given a suspect who drove off with the police behind her", () => {
  // mutation: sed -i 's/yields: (resident) => !this.chases.runsByCar(resident) \&\& /yields: (resident) => /' src/game/ai/openworld-crime/crime-scene.ts
  it("when the police car is right behind her, then she does not pull over, though her will is to give up", () => {
    const { run, car } = staged(115, 90);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    run.scene.foot["source"].willOf = () => 1;
    const her = run.street!.snaps[car]!;
    runUntil(run, 30, () => {
      her.x = 60;
      return run.street!.evading[car]! >= 0 && Math.abs(run.street!.snaps[run.street!.evading[car]!]!.x - her.x) < 10;
    });
    expect(run.street!.evading[car], "control: a police car is after her").toBeGreaterThanOrEqual(0);
    expect(run.street!.drivers[car], "nobody has taken the wheel from her").toBeNull();
  });

  // mutation: sed -i 's/^      this.ports.driverOut(carIndex, true);$//' src/game/ai/openworld-crime/crime-scene.ts
  it("when she is boxed in and the police have no case free for her, then she is arrested and out of the car all the same", () => {
    const { run, car } = staged(115, 90);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    run.scene.foot.takeDriver = () => -1;
    expect(run.street!.left.has(car), "control: she is at the wheel").toBe(false);
    run.scene["bustDriver"](SUSPECT, car, 0);
    expect(bustedResidents(run), "under arrest").toBe(String(SUSPECT));
    expect(run.street!.left.has(car), "she is out of it").toBe(true);
  });

  // mutation: sed -i 's/^      if (!there) this.goOnBeside(rung, car, seconds);/      if (!there) this.ladder.close(rung);/' src/game/ai/openworld-crime/chases.ts
  it("when she gets out of the car by herself with the police after her, then the chase goes on on foot", () => {
    const { run, car } = staged(115, 90);
    runUntil(run, 60, () => run.droveOffs.length > 0);
    runFor(run, 0.5);
    run.street!.residents[car] = -1;
    run.street!.left.add(car);
    run.offences.present[SUSPECT] = 1;
    run.offences.x[SUSPECT] = run.street!.snaps[car]!.x;
    run.offences.nerves[SUSPECT]!.fitness = 1;
    runFor(run, 0.2);
    const slot = run.scene.foot.table.subjectOf[SUSPECT]!;
    expect(run.scene.foot.table.nerve[slot]?.fitness, "she runs by her own nerve").toBe(1);
    expect(slot, "a suspect on foot again").toBeGreaterThanOrEqual(0);
    expect(run.scene.foot.ladder.step[RUNG.foot + Math.floor(slot / 2)], "the step of her chase").toBeGreaterThanOrEqual(CHASE_STEP.pack);
  });
});
