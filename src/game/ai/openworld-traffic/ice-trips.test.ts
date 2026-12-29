import { afterEach, describe, expect, it } from "vitest";
import { QUIET_HZ } from "../../kernel/constants.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { applyDrive, idleDrive, type DriveInput } from "../../vehicle/car-drive.ts";
import type { CarStyleId } from "../../vehicle/car-variants.ts";
import { makeCar } from "../../vehicle/ground-probe.test-util.ts";
import { carClass, classStats } from "../../vehicle/vehicle-classes.ts";
import { FLAT_GROUND } from "../../world/ground.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildParkingSpots } from "../../world/openworld/openworld-parking.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex } from "../../world/openworld/openworld-roads.ts";
import { blankAiCar } from "../derby-ai.ts";
import { Obstacles } from "../obstacles.ts";
import { FAR, rig } from "../hunter-rig.test-util.ts";
import { applyAiDrive } from "../input-fade.ts";
import { PursuitDriver } from "../openworld-crime/pursuit-driver.ts";
import { CRUISE_SPEED, EVERYDAY_BODIES } from "./traffic-constants.ts";
import { TrafficDriver } from "./traffic-driver.ts";
import { LIGHT, lightState } from "./traffic-lights.ts";
import { cornerGap, KinematicCar } from "./traffic-world.test-util.ts";
import { RoutePlanner, TripRoute } from "./trip-route.ts";

const DT = 1 / QUIET_HZ;
const TRIPS = 14;
const SAMPLE_STEPS = 80;
const TRIP_LIMIT_SECONDS = 400;
/** How far (m) along its way to both sides of a car the nearest point of it is looked for. */
const NEAR_ALONG = 8;

const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
const spots = buildParkingSpots(network);
const planner = new RoutePlanner(network, spots);

/** A car of the game on its own tires, where the traffic's rows else have a plain one that never slides. */
class RealCar extends KinematicCar {
  readonly real;

  constructor(style: CarStyleId) {
    super();
    this.style = { id: style };
    this.real = makeCar(carClass(this));
  }

  override stand(x: number, z: number, yaw: number): void {
    super.stand(x, z, yaw);
    this.real.spawnFacing(x, z, yaw, 0);
  }

  override run(input: DriveInput, dt: number): void {
    const { real } = this;
    applyAiDrive(real, input, dt);
    real.integrate(dt);
    this.group.position.x = real.group.position.x;
    this.group.position.z = real.group.position.z;
    this.velocity.x = real.velocity.x;
    this.velocity.z = real.velocity.z;
    this.yaw = real.yaw;
    this.speed = real.velocity.x * real.fwdFlat.x + real.velocity.z * real.fwdFlat.z;
  }
}

type Trip = { widest: number; top: number; reds: number; hasEnded: boolean; track: number[] };

/** Metres from (x, z) to `route` where it passes `arc`. */
function offWay(route: TripRoute, x: number, z: number, arc: number): number {
  let nearest = Infinity;
  for (let k = 0; k + 1 < route.count; k++) {
    if (route.arc[k + 1]! < arc - NEAR_ALONG || route.arc[k]! > arc + NEAR_ALONG) continue;
    const dx = route.x[k + 1]! - route.x[k]!;
    const dz = route.z[k + 1]! - route.z[k]!;
    const share = Math.max(0, Math.min(1, ((x - route.x[k]!) * dx + (z - route.z[k]!) * dz) / (dx * dx + dz * dz)));
    nearest = Math.min(nearest, hypot2(x - route.x[k]! - dx * share, z - route.z[k]! - dz * share));
  }
  return nearest;
}

/** Trip `trip` across the city in a real `style`, its driver as hot-headed as `temper`, alone on the streets with their lights. */
function drive(trip: number, style: CarStyleId, temper: number, onCall = false): Trip {
  const route = new TripRoute();
  const from = (trip * 37) % spots.count;
  if (!planner.plan(route, from, (from + 61 + trip * 53) % spots.count)) throw new Error(`fixture: trip ${trip} has no way`);
  const car = new RealCar(style);
  car.stand(spots.x[from]!, spots.z[from]!, spots.yaw[from]!);
  const driver = new TrafficDriver(network);
  const self = blankAiCar(1);
  driver.forget(self.id);
  driver.back.temper[self.id] = temper;
  const out: Trip = { widest: 0, top: 0, reds: 0, hasEnded: false, track: [] };
  let signal = 0;
  for (let step = 0; step * DT < TRIP_LIMIT_SECONDS && !out.hasEnded; step++) {
    const seconds = step * DT;
    car.snapshot(self.id, self);
    car.run(driver.think(self, route, classStats(carClass(car)), [self], seconds, DT, onCall), DT);
    const { x, z } = car.group.position;
    const arc = route.length - driver.remaining(self.id, route);
    out.widest = Math.max(out.widest, offWay(route, x, z, arc));
    out.top = Math.max(out.top, car.speed);
    if (signal < route.signalCount && arc > route.boxArc[signal]!) {
      if (lightState(route.signalJunction[signal]!, route.signalPhase[signal]!, seconds) === LIGHT.red) out.reds++;
      signal++;
    }
    if (step % SAMPLE_STEPS === 0) out.track.push(x, z, car.yaw, car.speed);
    out.hasEnded = driver.arrived(self.id, route, Math.abs(car.speed));
  }
  return out;
}

function digest(values: readonly number[]): string {
  let hash = 0x811c9dc5;
  for (const byte of new Uint8Array(Float64Array.from(values).buffer)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16);
}

/** The trips in the city's everyday cars, their drivers from careful to hot-headed. */
function everydayTrips(): Trip[] {
  return Array.from({ length: TRIPS }, (_, trip) => drive(trip, EVERYDAY_BODIES[trip % EVERYDAY_BODIES.length]!, (trip % 5) / 4));
}

afterEach(() => {
  FLAT_GROUND.setFrost(0, 0);
});

describe("given fourteen trips across the city in real cars", () => {
  // The number is that of the build before anybody drove on ice.
  // mutation: sed -i 's/^  return 1 - EASES_OFF \* (1 - activeGround().slick);/  return 0.99 - EASES_OFF * (1 - activeGround().slick);/' src/game/ai/road-grip.ts
  it("when the road is dry, or only wet, then every car goes as it did before there was ice, to the bit", () => {
    expect(digest(everydayTrips().flatMap(({ track }) => track))).toBe("bf2d3146");
  });

  // mutation: sed -i 's/^  applyDrive(car, _limited, dt, topScale, true);/  applyDrive(car, _limited, dt, topScale);/' src/game/ai/input-fade.ts
  // mutation: sed -i 's/2 \* STOP_BRAKE_YELLOW \* Math.max(0, distance)/2 * STOP_BRAKE_YELLOW * this.ease * Math.max(0, distance)/' src/game/ai/openworld-traffic/traffic-driver.ts
  // mutation: sed -i 's/^const EASES_OFF = 2 \/ 3;/const EASES_OFF = 0;/' src/game/ai/road-grip.ts
  it("when the road is sheer ice, then each keeps to its way within half a meter of what it does on a wet road, none runs a red light, and all get there", () => {
    const wet = everydayTrips();
    FLAT_GROUND.setFrost(1, 0);
    for (const [trip, { widest, reds, hasEnded }] of everydayTrips().entries()) {
      expect(widest, `trip ${trip}: metres off its way`).toBeLessThan(wet[trip]!.widest + 0.5);
      expect(reds, `trip ${trip}: red lights run`).toBe(0);
      expect(hasEnded, `trip ${trip}: it got there`).toBe(true);
    }
  });

  // mutation: sed -i 's/^const CALL_TURN_ON_ICE = 2.4;/const CALL_TURN_ON_ICE = 1;/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when a police car on a call makes them on sheer ice, then it runs wider in all than the traffic does, and gets there", () => {
    FLAT_GROUND.setFrost(1, 0);
    let wider = 0;
    for (let trip = 0; trip < TRIPS; trip++) {
      const police = drive(trip, "police", 0.5, true);
      wider += police.widest - drive(trip, "police", 0.5).widest;
      expect(police.hasEnded, `trip ${trip}: it got there`).toBe(true);
    }
    expect(wider / TRIPS, "metres wider, on average").toBeGreaterThan(0.25);
  });
});

describe("given a careful driver and a hothead on one trip", () => {
  // mutation: sed -i 's/careful: 0.6, hothead: 0.36,/careful: 0.36, hothead: 0.36,/' src/game/ai/openworld-traffic/traffic-constants.ts
  it("when the road is sheer ice, then the careful one goes slower by a meter a second and more, and in the dry both do the same", () => {
    expect(drive(0, "sedan", 0).top, "in the dry").toBe(drive(0, "sedan", 1).top);
    FLAT_GROUND.setFrost(1, 0);
    expect(drive(0, "sedan", 0).top, "on ice").toBeLessThan(drive(0, "sedan", 1).top - 1);
  });
});

describe("given a car at 7 m/s with another standing in its lane 15 m ahead", () => {
  // mutation: sed -i 's/return leadSpeed + Math.sqrt(2 \* FOLLOW_BRAKE \* this.ease \*/return leadSpeed + Math.sqrt(2 * FOLLOW_BRAKE */' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when the road is sheer ice, then its driver is on the brake there already, where in the dry he is not yet", () => {
    const route = new TripRoute();
    for (const z of [0, 100, 200]) {
      route.z[route.count] = z;
      route.arc[route.count] = z;
      route.cap[route.count++] = CRUISE_SPEED;
    }
    const brakes = [0, 1].map((ice) => {
      FLAT_GROUND.setFrost(ice, 0);
      const self = { ...blankAiCar(1), z: 20, vz: 7 };
      return new TrafficDriver(network).think(self, route, classStats("sedan"), [self, { ...blankAiCar(2), z: 35 }], 0, DT, false).brake > 0;
    });
    expect(brakes, "on the brake: dry, on ice").toEqual([false, true]);
  });
});

/** How far (m) past its aim's line a police car runs that goes 15 m/s when the aim is 60 m off to its left and 20 m ahead, and whether it gets within 5 m of it. */
function policeBend(): { past: number; isThere: boolean } {
  const car = new RealCar("police");
  car.real.spawnFacing(0, 0, 0, 15);
  const police = new PursuitDriver(null, { clearOfPeople: (_x, _z, _yaw, look) => look });
  const self = blankAiCar(1);
  const out = idleDrive();
  car.velocity.z = 15;
  let farthest = 0;
  for (let step = 0; step * DT < 15; step++) {
    car.snapshot(self.id, self);
    police.drive(0, self, [self], -1, 60, 20, 0, 0, 0, Infinity, DT, out);
    car.run(out, DT);
    farthest = Math.max(farthest, self.z);
    if (hypot2(self.x - 60, self.z - 20) < 5) return { past: farthest - 20, isThere: true };
  }
  return { past: farthest - 20, isThere: false };
}

describe("given a police car that steers itself round a bend", () => {
  // mutation: sed -i 's/^const ICE_RISK = 0.33;/const ICE_RISK = 0;/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when the road is sheer ice, then it runs wide of the bend it takes in the dry, and gets there", () => {
    const dry = policeBend();
    FLAT_GROUND.setFrost(1, 0);
    const icy = policeBend();
    expect([dry.isThere, icy.isThere], "it got there: dry, on ice").toEqual([true, true]);
    expect(icy.past - dry.past, "metres wider").toBeGreaterThan(15);
  });
});

describe("given a hothead whose street is shut by a car in either lane", () => {
  // mutation: sed -i 's/^    const target = dryPace \* easeNow();/    const target = dryPace;/' src/game/ai/openworld-traffic/turn-back.ts
  it("when the road is sheer ice, then he turns round in the road all the same and touches neither", () => {
    FLAT_GROUND.setFrost(1, 0);
    const junction = junctionIndex(network, 1, 1);
    const route = new TripRoute();
    const from = spots.laneStart[junctionIndex(network, 0, 1) * HEADING_COUNT + HEADING.east]! + 1;
    if (!planner.plan(route, from, spots.laneStart[junction * HEADING_COUNT + HEADING.east]! + 3)) throw new Error("fixture: no way east");
    const middle = (network.junctionX[junctionIndex(network, 0, 1)]! + network.junctionX[junction]!) / 2;
    const street = network.junctionZ[junction]!;
    const inLane = { ...blankAiCar(2), x: middle, z: street + network.laneOffset, yaw: Math.PI / 2 };
    const oncoming = { ...blankAiCar(3), x: middle, z: street - network.laneOffset, yaw: -Math.PI / 2 };
    const car = new RealCar("sedan");
    car.stand(middle - 8, inLane.z, Math.PI / 2);
    const driver = new TrafficDriver(network);
    const self = blankAiCar(1);
    driver.forget(self.id);
    driver.back.temper[self.id] = 1;
    let gap = Infinity;
    let step = 0;
    for (; step * DT < 60 && !driver.back.wantsWay(self.id); step++) {
      car.snapshot(self.id, self);
      car.run(driver.think(self, route, classStats("sedan"), [self, inLane, oncoming], step * DT, DT, false), DT);
      for (const other of [inLane, oncoming]) gap = Math.min(gap, cornerGap(self, other), cornerGap(other, self));
    }
    expect(Math.sin(self.yaw), "he faces the way he came").toBeLessThan(-0.7);
    expect(gap, "metres to the nearer of the two").toBeGreaterThan(0.1);
  });
});

describe("given a police car of the pack at 20 m/s, whom it hunts 30 m off to its left", () => {
  // mutation: sed -i 's/^      easeWheel(cls, speed, this.surf, out);//' src/game/ai/cop-brain.ts
  it("when the road is sheer ice, then it turns its wheel no farther than the tires follow, where in the dry it is hard over", () => {
    const steers = [0, 1].map((ice) => {
      const pack = rig();
      pack.run(0.25);
      FLAT_GROUND.setFrost(ice, 0);
      const [quarry, cop] = pack.cars;
      Object.assign(cop!, { x: 0, z: 0, yaw: 0, vx: 0, vz: 20 });
      Object.assign(quarry!, { x: 30, z: 0, vx: 0, vz: 0 });
      return Math.abs(pack.brain.think(cop!, pack.cars, DT).steer);
    });
    expect(steers[0], "of its lock, in the dry").toBeGreaterThan(0.9);
    expect(steers[1], "of its lock, on ice").toBeLessThan(0.6);
    expect(steers[1], "it still turns").toBeGreaterThan(0.1);
  });
});

/** How fast (m/s) a police car of the pack that comes up at 25 m/s meets a player `gap` m ahead of it who does `pace` m/s and stands on his brakes: the difference of their speeds as they touch, 0 when they do not. */
function meets(gap: number, pace: number): number {
  const pack = rig();
  pack.run(0.25);
  for (const unit of pack.cars.slice(2)) Object.assign(unit, { x: FAR, z: FAR });
  const [quarry, cop] = [pack.cars[0]!, pack.cars[1]!];
  const police = new RealCar("police");
  police.real.spawnFacing(0, 0, 0, 25);
  police.velocity.z = 25;
  const player = makeCar("sedan");
  player.spawnFacing(0, gap, 0, pace);
  for (let step = 0; step * DT < 20; step++) {
    police.snapshot(cop.id, cop);
    Object.assign(quarry, { x: player.group.position.x, z: player.group.position.z, yaw: player.yaw, vx: player.velocity.x, vz: player.velocity.z });
    if (hypot2(quarry.x - cop.x, quarry.z - cop.z) < 4.7) return hypot2(quarry.vx - cop.vx, quarry.vz - cop.vz);
    police.run(pack.brain.think(cop, pack.cars, DT), DT);
    applyDrive(player, { ...idleDrive(), brake: 1 }, DT);
    player.integrate(DT);
  }
  return 0;
}

describe("given a police car of the pack at 25 m/s behind a player on sheer ice", () => {
  // mutation: sed -i 's/^  return DRIVE.brake \* ease \* ease;/  return DRIVE.brake + 0 * ease;/' src/game/ai/road-grip.ts
  it("when he has stopped 80 m ahead to give up, then it touches him at no more than a walking pace", () => {
    FLAT_GROUND.setFrost(1, 0);
    expect(meets(80, 0), "m/s").toBeLessThan(5);
  });

  // mutation: sed -i 's/away > 0 \&\& activeGround().slick < 1/false/' src/game/ai/hunter.ts
  it("when he drives 50 m ahead of it and stands on his brakes, then it has kept back far enough to touch him slower than would throw him out", () => {
    FLAT_GROUND.setFrost(1, 0);
    expect(meets(50, 25), "m/s").toBeLessThan(9);
  });
});

describe("given a police car on its way along a street in which a car stands", () => {
  // mutation: sed -i 's/ahead > CAR_AVOID_LOOK \/ easeNow() ||/ahead > CAR_AVOID_LOOK ||/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when the road is sheer ice and that car is 100 m ahead, then it stops short of it", () => {
    FLAT_GROUND.setFrost(1, 0);
    const car = new RealCar("police");
    car.stand(0, 0, 0);
    const police = new PursuitDriver(null, { clearOfPeople: (_x, _z, _yaw, look) => look });
    const self = blankAiCar(1);
    const stander = { ...blankAiCar(2), z: 100 };
    const out = idleDrive();
    let gap = Infinity;
    let top = 0;
    for (let step = 0; step * DT < 20; step++) {
      car.snapshot(self.id, self);
      police.drive(0, self, [self, stander], -1, 0, 300, 0, 0, 0, Infinity, DT, out);
      car.run(out, DT);
      gap = Math.min(gap, cornerGap(self, stander));
      top = Math.max(top, car.speed);
    }
    expect(top, "control: it came fast (m/s)").toBeGreaterThan(12);
    expect(gap, "metres short of it").toBeGreaterThan(0.2);
    expect(gap, "control: it came up to it").toBeLessThan(5);
  });
});

describe("given a police car on its way to somebody behind a house 24 m wide", () => {
  // mutation: sed -i 's/LOOK_MIN, LOOK_MAX) \/ easeNow()/LOOK_MIN, LOOK_MAX)/' src/game/ai/openworld-crime/pursuit-driver.ts
  it("when the road is sheer ice and the house is 150 m ahead, then it goes round it", () => {
    FLAT_GROUND.setFrost(1, 0);
    const house = { index: 0, prefab: "building", body: "solid", x: 0, z: 155, yaw: 0, kind: "box", r: 13, hx: 12, hz: 5, mass: 0, base: 0, top: 14, ends: 3 } as const;
    const police = new PursuitDriver(new Obstacles([house]), { clearOfPeople: (_x, _z, _yaw, look) => look });
    const car = new RealCar("police");
    car.stand(0, 0, 0);
    const self = blankAiCar(1);
    const out = idleDrive();
    let clear = Infinity;
    for (let step = 0; step * DT < 40 && self.z < 175; step++) {
      car.snapshot(self.id, self);
      police.drive(0, self, [self], -1, 0, 250, 0, 0, 0, Infinity, DT, out);
      car.run(out, DT);
      clear = Math.min(clear, Math.max(Math.abs(self.x - house.x) - house.hx, Math.abs(self.z - house.z) - house.hz));
    }
    expect(self.z, "it is past the house").toBeGreaterThan(170);
    expect(clear, "metres from its middle to the walls").toBeGreaterThan(1);
  });
});

describe("given a car that comes up behind one that stands for good in the middle of its street", () => {
  // mutation: sed -i 's/PASS_SPEED \* easeNow()/PASS_SPEED/' src/game/ai/openworld-traffic/standing-pass.ts
  it("when the road is sheer ice, then it goes round it at half its dry pace, clear of it, and on along its lane", () => {
    FLAT_GROUND.setFrost(1, 0);
    const junction = junctionIndex(network, 1, 1);
    const from = junctionIndex(network, 0, 1);
    const route = new TripRoute();
    if (!planner.plan(route, spots.laneStart[from * HEADING_COUNT + HEADING.east]! + 1, spots.laneStart[junction * HEADING_COUNT + HEADING.east]! + 3)) throw new Error("fixture: no way east");
    const lane = network.junctionZ[junction]! + network.laneOffset;
    const stander = { ...blankAiCar(2), x: (network.junctionX[from]! + network.junctionX[junction]!) / 2 - 10, z: lane, yaw: Math.PI / 2 };
    const car = new RealCar("sedan");
    car.stand(stander.x - 15, lane, Math.PI / 2);
    const driver = new TrafficDriver(network);
    const self = blankAiCar(1);
    driver.forget(self.id);
    car.snapshot(self.id, self);
    let gap = Infinity;
    let beside = 0;
    for (let step = 0; step * DT < 60 && self.x < stander.x + 25; step++) {
      car.snapshot(self.id, self);
      car.run(driver.think(self, route, classStats("sedan"), [self, stander], step * DT, DT, false), DT);
      gap = Math.min(gap, cornerGap(self, stander), cornerGap(stander, self));
      if (driver.pass.passes(self.id)) beside = Math.max(beside, car.speed);
    }
    expect(self.x, "it is past").toBeGreaterThanOrEqual(stander.x + 25);
    expect(gap, "metres between the two").toBeGreaterThan(0.2);
    expect(beside, "control: m/s on its way round").toBeGreaterThan(1);
    expect(beside, "m/s on its way round").toBeLessThan(2.6);
    expect(Math.abs(self.z - lane), "metres off its lane's line").toBeLessThan(0.6);
  });
});
