import { describe, expect, it } from "vitest";
import { CHASE_STEP, RUNG } from "./chase-ladder.ts";
import { CRIME_STREAM } from "./crime-constants.ts";
import { crimeDraw } from "./crime-draw.ts";
import { bustedResidents, FAR_TICK, type Harness, harness, runFor, runUntil } from "./crime-fixture.test-util.ts";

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
function staged(copX: number, carX: number): { run: Harness; car: number } {
  const run = harness([copX, 0, 0], { withCars: true, seed: getawaySeed() });
  run.street!.leaseAt = { x: CARS_FROM_X, z: 0, yaw: -WEST };
  const car = run.street!.parkCar(carX, 0, WEST);
  run.offences.x[SUSPECT] = SUSPECT_X;
  run.offences.commitCrime(SUSPECT);
  return { run, car };
}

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

  // mutation: sed -i 's/^    this.refused\[slot\] = this.table.getawayCar\[slot\]!;$//' src/game/ai/openworld-crime/getaways.ts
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
    const { run, car } = staged(106, 60);
    run.offences.nerves[SUSPECT]!.fitness = 0;
    let wentForIt = false;
    runUntil(run, 60, () => {
      wentForIt ||= run.scene.foot.table.getawayCar.includes(car);
      return run.busts.length > 0;
    });
    expect(wentForIt, "control: she was after the car").toBe(true);
    expect(bustedResidents(run)).toBe(String(SUSPECT));
    expect(run.droveOffs, "cars taken").toHaveLength(0);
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
