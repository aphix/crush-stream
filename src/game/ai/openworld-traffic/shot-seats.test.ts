import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { BARRIER } from "../../vehicle/seat-body.ts";
import { SHOT, ShotSeats, TEMPER, woundOf } from "./shot-seats.ts";
import { WHEEL } from "./shot-wheel.ts";
import { TOW_SECONDS } from "./traffic-constants.ts";
import { Clock, FakeField, makeTraffic, runSeconds } from "./traffic-world.test-util.ts";

const CAR = 5;
const RIDER = SEAT_DRIVER + 1;
const STEP = 1 / 30;

/** A car with people in `seats`, at `speed`; what is told and done to it is written down. */
class Scene {
  readonly seats = new Set<number>([SEAT_DRIVER]);
  speed = 10;
  onTrip = true;
  thrown = false;
  wheel: number = WHEEL.his;
  readonly told: [seat: number, state: number][] = [];
  readonly out: string[] = [];
  readonly shot: ShotSeats = new ShotSeats(this);
  seconds = 0;

  inSeat(car: number, seat: number): boolean {
    return car === CAR && this.seats.has(seat) && !(this.thrown && seat === SEAT_DRIVER);
  }
  thrownOut(): boolean {
    return this.thrown;
  }
  speedOf(): number {
    return this.speed;
  }
  takeWheel(_car: number, wheel: number): boolean {
    if (this.onTrip) this.wheel = wheel;
    return this.onTrip;
  }
  putOut(_car: number, seat: number, how: "fled" | "fell"): void {
    this.out.push(`${seat} ${how}`);
    this.seats.delete(seat);
  }
  tell(_car: number, seat: number, state: number): void {
    this.told.push([seat, state]);
  }
  run(seconds: number): void {
    for (let step = 0; step < Math.round(seconds / STEP); step++) this.shot.step((this.seconds += STEP), STEP);
  }
}

describe("given the wounds a gun gives somebody in a seat", () => {
  // mutation: sed -i 's/ \* (barrier === BARRIER.sheet ? row.sheet : 1);/;/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when a pistol hits the head through glass, then one shot does it; in the body two do, and through the door more than three", () => {
    expect(woundOf("Pistol", true, BARRIER.glass), "head").toBeGreaterThanOrEqual(1);
    const body = woundOf("Pistol", false, BARRIER.glass);
    expect([body < 1, 2 * body >= 1], "body: not one, but two").toEqual([true, true]);
    expect(3 * woundOf("Pistol", false, BARRIER.sheet), "three through the door").toBeLessThan(1);
    expect(woundOf("Rifle", false, BARRIER.glass), "a rifle in the body").toBeGreaterThanOrEqual(1);
  });
});

describe("given a driver on the road who is shot at", () => {
  // mutation: sed -i 's/^    if (this.temper\[car\] === TEMPER.bolts) this.makeOff(car);/    if (this.temper[car] !== TEMPER.bolts) this.makeOff(car);/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he is grazed, then an anxious one ducks and stops, and makes off after a while; the other makes off at once; both drive on as ever in the end", () => {
    const anxious = new Scene();
    anxious.shot.hit(CAR, SEAT_DRIVER, 0.5, TEMPER.ducks, 0, 0);
    expectDriver(anxious, SHOT.ducked, WHEEL.stop, "he ducks");
    anxious.run(5);
    expectDriver(anxious, SHOT.fleeing, WHEEL.flee, "then he is off");
    const bold = new Scene();
    bold.shot.hit(CAR, SEAT_DRIVER, 0.5, TEMPER.bolts, 0, 0);
    expect(bold.wheel, "the other is off at once").toBe(WHEEL.flee);
    for (const scene of [anxious, bold]) {
      scene.run(30);
      expectDriver(scene, SHOT.well, WHEEL.his, "in the end");
      expect(scene.out, "he kept his seat").toHaveLength(0);
    }
  });

  // mutation: sed -i 's/^    this.wound\[at\] = this.wound\[at\]! + wound;/    this.wound[at] = wound;/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he is grazed twice, then he slumps, nobody has the wheel, he falls out only once the car has stood a while, and he does it once", () => {
    const scene = new Scene();
    expect(scene.shot.hit(CAR, SEAT_DRIVER, 0.55, TEMPER.bolts, 0, 0), "the first").toBe(false);
    expect(scene.shot.hit(CAR, SEAT_DRIVER, 0.55, TEMPER.bolts, 0, 0), "the second").toBe(true);
    expect(scene.wheel === WHEEL.limp || scene.wheel === WHEEL.stuck, "nobody drives").toBe(true);
    scene.run(12);
    expect(scene.wheel, "his foot has slid off the gas").toBe(WHEEL.limp);
    expect(scene.out, "still rolling").toHaveLength(0);
    scene.speed = 0;
    scene.run(3);
    expect(scene.out, "it has only just stopped").toHaveLength(0);
    scene.run(3);
    expect(scene.out).toEqual(["0 fell"]);
    scene.run(10);
    expect(scene.out, "once").toHaveLength(1);
    const [seat, state] = scene.told.at(-1)!;
    expect(seat, "the last seat told").toBe(SEAT_DRIVER);
    expect(state, "is well again, for whoever sits there next").toBe(SHOT.well);
  });

  // mutation: sed -i '/^    if (this.thrownFor\[car\]! > LANDS_SECONDS) this.leave(car, SEAT_DRIVER, "fell");/d' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he has slumped and the crash throws him out of the car, then he is a casualty all the same, and not gone with the car", () => {
    const scene = new Scene();
    scene.shot.hit(CAR, SEAT_DRIVER, 1, TEMPER.bolts, 0, 0);
    scene.run(1);
    scene.thrown = true;
    scene.run(3);
    expect(scene.out).toEqual(["0 fell"]);
  });

  // mutation: sed -i 's/^    if (!this.ports.takeWheel(car, WHEEL.flee, \(.*\))) this.leave(car, SEAT_DRIVER, "fled");/    this.ports.takeWheel(car, WHEEL.flee, \1);/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when his car is parked and he is grazed in it, then he runs from it on foot", () => {
    const scene = new Scene();
    scene.onTrip = false;
    scene.speed = 0;
    scene.shot.hit(CAR, SEAT_DRIVER, 0.5, TEMPER.bolts, 0, 0);
    expect(scene.out).toEqual(["0 fled"]);
  });
});

describe("given a car whose driver was grazed a while ago", () => {
  // mutation: sed -i 's/^    if (state === SHOT.well) this.wound\[at\] = 0;/    void at;/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when the one at its wheel is grazed again, then he does not slump by the other's wound", () => {
    const scene = new Scene();
    scene.shot.hit(CAR, SEAT_DRIVER, 0.55, TEMPER.bolts, 0, 0);
    scene.run(30);
    expect(scene.shot.stateOf(CAR, SEAT_DRIVER), "control: it is over").toBe(SHOT.well);
    expect(scene.shot.hit(CAR, SEAT_DRIVER, 0.55, TEMPER.bolts, 0, 0)).toBe(false);
  });
});

describe("given a cop at the wheel of a standing cruiser", () => {
  // mutation: sed -i '/^      if (slumped < 0 \&\& this.temper\[car\] === TEMPER.stays) this.calm(car);/d; s/^      else if (slumped < 0) this.makeOff(car);/      if (slumped < 0) this.makeOff(car);/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he is grazed, then he ducks a moment and stays at his post: he neither drives off nor leaves the car", () => {
    const scene = new Scene();
    scene.onTrip = false;
    scene.speed = 0;
    scene.shot.hit(CAR, SEAT_DRIVER, 0.5, TEMPER.stays, 0, 0);
    expect(scene.shot.stateOf(CAR, SEAT_DRIVER), "control: he ducks").toBe(SHOT.ducked);
    scene.run(8);
    expect(scene.shot.stateOf(CAR, SEAT_DRIVER)).toBe(SHOT.well);
    expect(scene.out, "he kept his seat").toHaveLength(0);
  });
});

describe("given a room whose host left while a driver sat slumped in his car", () => {
  // mutation: sed -i 's/^    if (this.state\[at\] === SHOT.well \&\& state !== SHOT.well) this.busy\[car\] = this.busy\[car\]! + 1;//' src/game/ai/openworld-traffic/shot-seats.ts
  it("when the next host has put that car away, then the seat is told well, so nobody is drawn slumped in it when the car comes back with another at the wheel", () => {
    const scene = new Scene();
    scene.shot.adopt(CAR, SEAT_DRIVER, SHOT.slumped, 0);
    scene.speed = -1;
    scene.run(0.1);
    expect(scene.told, "told once").toHaveLength(1);
    expect(scene.told[0]![0], "the seat").toBe(SEAT_DRIVER);
    expect(scene.told[0]![1], "how it is").toBe(SHOT.well);
  });
});

describe("given a driver with others in the car", () => {
  // mutation: sed -i 's/ this.leave(car, seat, "fled");$/ continue;/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he slumps, then they get out by their doors one after another as soon as it is slow, before he falls out of it", () => {
    const scene = new Scene();
    scene.seats.add(RIDER).add(RIDER + 1);
    scene.shot.hit(CAR, SEAT_DRIVER, 1, TEMPER.bolts, 0, 0);
    scene.run(4);
    expect(scene.out, "not at 10 m/s").toHaveLength(0);
    scene.speed = 0;
    scene.run(6);
    expect(scene.out).toEqual(["1 fled", "2 fled", "0 fell"]);
  });

  // mutation: sed -i 's/^    if (this.stateOf(car, SEAT_DRIVER) === SHOT.slumped || !ports.inSeat(car, SEAT_DRIVER)) this.tendAdrift(car, speed);/    if (this.stateOf(car, SEAT_DRIVER) === SHOT.slumped) this.tendAdrift(car, speed);/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he is thrown out while it still rolls fast, or runs from it parked, then those left in it get out as well: the unhurt one by herself, the slumped one limp", () => {
    const crashed = new Scene();
    crashed.seats.add(RIDER);
    crashed.shot.hit(CAR, SEAT_DRIVER, 1, TEMPER.bolts, 0, 0);
    crashed.thrown = true;
    crashed.run(3);
    expect(crashed.out, "control: he is out, she is not, at 10 m/s").toEqual(["0 fell"]);
    crashed.seats.delete(SEAT_DRIVER);
    crashed.speed = 0;
    crashed.run(3);
    expect(crashed.out).toEqual(["0 fell", "1 fled"]);
    const parked = new Scene();
    parked.seats.add(RIDER);
    parked.onTrip = false;
    parked.speed = 0;
    parked.shot.hit(CAR, RIDER, 1, TEMPER.bolts, 0, 0);
    expect(parked.out, "control: the driver runs").toEqual(["0 fled"]);
    parked.run(6);
    expect(parked.out).toEqual(["0 fled", "1 fell"]);
  });

  // mutation: sed -i '/^    for (let other = SEAT_DRIVER + 1; other < MAX_SEATS; other++) if (this.stateOf(car, other) === SHOT.well/d' src/game/ai/openworld-traffic/shot-seats.ts
  it("when he is grazed, then they duck with him, and all sit up again once it is over", () => {
    const scene = new Scene();
    scene.seats.add(RIDER);
    scene.shot.hit(CAR, SEAT_DRIVER, 0.5, TEMPER.bolts, 0, 0);
    expect(scene.shot.stateOf(CAR, RIDER), "beside him").toBe(SHOT.ducked);
    scene.run(30);
    expect(scene.shot.stateOf(CAR, RIDER), "in the end").toBe(SHOT.well);
    expect(scene.out, "nobody got out").toHaveLength(0);
  });

  // mutation: sed -i 's/^    if (driver === SHOT.fleeing \&\& slumped >= 0 \&\& age > CARRY_SECONDS) {/    if (false) {/' src/game/ai/openworld-traffic/shot-seats.ts
  it("when one of them slumps, then the driver makes off with him, pulls up a way on, and he falls out there; the driver keeps his seat", () => {
    const scene = new Scene();
    scene.seats.add(RIDER);
    scene.shot.hit(CAR, RIDER, 1, TEMPER.bolts, 0, 0);
    expect(scene.shot.stateOf(CAR, RIDER), "the rider").toBe(SHOT.slumped);
    expect(scene.wheel, "the driver makes off").toBe(WHEEL.flee);
    scene.run(10);
    expect(scene.wheel, "he pulls up").toBe(WHEEL.stop);
    scene.speed = 0;
    scene.run(6);
    expect(scene.out).toEqual(["1 fell"]);
    expect(scene.seats.has(SEAT_DRIVER), "the driver is in his seat").toBe(true);
  });

  // mutation: sed -i 's/ || !(ports.inSeat(car, seat) || (thrown \&\& seat === SEAT_DRIVER))//' src/game/ai/openworld-traffic/shot-seats.ts
  it("when somebody else takes the slumped driver out of the car, then his seat is well for the next one in it", () => {
    const scene = new Scene();
    scene.shot.hit(CAR, SEAT_DRIVER, 1, TEMPER.bolts, 0, 0);
    scene.seats.delete(SEAT_DRIVER);
    scene.run(0.1);
    scene.seats.add(SEAT_DRIVER);
    expect(scene.shot.stateOf(CAR, SEAT_DRIVER)).toBe(SHOT.well);
    scene.speed = 0;
    scene.run(30);
    expect(scene.out, "nobody falls out").toHaveLength(0);
  });
});

/** How the driver is, and who has the wheel. */
function expectDriver(scene: Scene, state: number, wheel: number, when: string): void {
  expect(scene.shot.stateOf(CAR, SEAT_DRIVER), `${when}: the driver`).toBe(state);
  expect(scene.wheel, `${when}: the wheel`).toBe(wheel);
}

/** Traffic with one car on its way to `goal`, the space farthest from where it set off. */
function onTheRoad() {
  const field = new FakeField();
  const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
  const clock = new Clock();
  const { parkingSpots: spots } = traffic;
  let far = 0;
  for (let spot = 0; spot < spots.count; spot++) if (spots.stays[spot] !== 1 && hypot2(spots.x[spot]! - spots.x[0]!, spots.z[spot]! - spots.z[0]!) > hypot2(spots.x[far]! - spots.x[0]!, spots.z[far]! - spots.z[0]!)) far = spot;
  const car = traffic.spawnDrivenCar(7, 0, far);
  expect(car, "a car sets off").not.toBeNull();
  const id = car!.index;
  for (let second = 0; second < 40 && field.cars[id]!.speed < 5; second++) runSeconds(field, traffic, clock, 1);
  expect(field.cars[id]!.speed, "control: it is on its way (m/s)").toBeGreaterThan(5);
  return { field, traffic, clock, id, body: field.cars[id]!, goal: { x: spots.x[far]!, z: spots.z[far]! } };
}

describe("given a car of the traffic on its trip when its driver is shot at", () => {
  // mutation: sed -i '/^    if (this.wheels.isAdrift(slot)) return this.wheels.adrift(slot, dt);/d' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when nobody has the wheel, then it slows down and wanders off its line; and wrecked, it is not towed with him in it, but is once he is out", () => {
    const { field, traffic, clock, id, body } = onTheRoad();
    const { speed, yaw } = body;
    expect(traffic.takeWheel(id, WHEEL.limp, 0, 0)).toBe(true);
    runSeconds(field, traffic, clock, 3);
    expect(body.speed, "slower (m/s)").toBeLessThan(speed);
    expect(Math.abs(body.yaw - yaw), "turned off its line (rad)").toBeGreaterThan(0.05);
    body.deform.drivetrainAlive = false;
    const { putAway } = field.ports;
    let towed = 0;
    // A towed car's slot is filled again at once: the tow itself is counted.
    field.ports.putAway = (car) => {
      towed++;
      putAway(car);
    };
    runSeconds(field, traffic, clock, TOW_SECONDS + 4);
    expect(towed, "it stands there with him in it").toBe(0);
    traffic.takeWheel(id, WHEEL.his, 0, 0);
    runSeconds(field, traffic, clock, TOW_SECONDS + 4);
    expect(towed, "towed").toBe(1);
  });

  // mutation: sed -i 's/^    return this.wheels.mode\[slot\] === WHEEL.stop ? this.wheels.braked(input) : input;/    return input;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when he ducks, then the car stops and waits; driving as ever again it goes on", () => {
    const { field, traffic, clock, id, body } = onTheRoad();
    traffic.takeWheel(id, WHEEL.stop, 0, 0);
    runSeconds(field, traffic, clock, 4);
    expect(body.speed, "stopped (m/s)").toBeLessThan(0.2);
    traffic.takeWheel(id, WHEEL.his, 0, 0);
    let fastest = 0;
    runSeconds(field, traffic, clock, 25, () => {
      fastest = Math.max(fastest, body.speed);
    });
    expect(fastest, "on its way again (m/s)").toBeGreaterThan(5);
  });

  // mutation: sed -i 's/^    if (wheel === WHEEL.flee \&\& was !== wheel) this.planRun(slot, this.context.snaps\[id\]!, this.wheels.from\[slot\]!);/    void was;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when he makes off from a shot fired at the very place he was driving to, then he goes elsewhere, and faster than traffic does", () => {
    const { field, traffic, clock, id, body, goal } = onTheRoad();
    let fastest = 0;
    let nearest = Infinity;
    traffic.takeWheel(id, WHEEL.flee, goal.x, goal.z);
    runSeconds(field, traffic, clock, 40, () => {
      fastest = Math.max(fastest, body.speed);
      nearest = Math.min(nearest, hypot2(body.group.position.x - goal.x, body.group.position.z - goal.z));
    });
    expect(nearest, "the nearest he came to the shot (m); on his old route he drives up to it").toBeGreaterThan(150);
    expect(fastest, "his fastest (m/s)").toBeGreaterThan(14);
  });

  it("when the car is on no trip, then nobody can take its wheel", () => {
    const { field, traffic } = onTheRoad();
    expect(traffic.takeWheel(field.cars.length + 3, WHEEL.limp, 0, 0)).toBe(false);
    expect(traffic.takeWheel(0, WHEEL.limp, 0, 0), "the player's own").toBe(false);
  });
});
