import { describe, expect, it } from "vitest";
import { must } from "../../kernel/must.test-util.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { idleDrive } from "../../vehicle/car-drive.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, HEADING_DX, HEADING_DZ, junctionIndex } from "../../world/openworld/openworld-roads.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import { CrossingOrder } from "./crossing-order.ts";
import { PursuitDriver } from "../openworld-crime/pursuit-driver.ts";
import { OpenWorldTraffic, type DrivenCar } from "./openworld-traffic.ts";
import { WHEEL } from "./shot-wheel.ts";
import { BOX_PATIENCE } from "./traffic-constants.ts";
import { Clock, cornerGap, FakeField, makeTraffic, peopleAt, ProximitySight, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
/** The crossing the cars meet at, in the middle of the city, and its place among the crossings. */
const AT = [1, 1] as const;
const CROSSING = junctionIndex(network, ...AT);
const FAR = 3000;
/** A car this far (m) from the crossing's middle once it has been in it is over it. */
const OVER_M = 18;
/** Two bodies are in each other when a corner is this deep (m) in: by the drivers' measure, wider than any body, one that turns past another that waits at its bar brushes it by 8 cm. */
const TOUCH_M = 0.12;

type Way = keyof typeof HEADING;
/**
 * A car sent over the crossing, coming the way `from` and leaving it the way `to`, `after` s into the row; from the `space`th space of its street, with its siren on or not. `drives` (undefined: the traffic's trip driver): the wheel
 * is its own. `stops`: its driver stands on the brake. `sentOn`: half a second later it is sent that way instead. `visits`: the time over the crossing that counts, for one whose way goes over it more than once.
 */
type Sent = { from: Way; to: Way; after?: number; space?: number; is?: "patrol" | "ambulance" | "car"; siren?: boolean; drives?: DrivenCar["driver"]; at?: readonly [x: number, z: number, yaw: number]; stops?: boolean; sentOn?: Way; visits?: number };

const STRAIGHT_YAW: Record<Way, number> = { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 };

/** `sent` meet at the crossing: how near (m) any two come, when (crowd s) each comes into the box and is over it, how long (s) each waits for another, how fast (m/s) each ever backs, and how slow (m/s) each gets just before the box. `isUnlit`: the lights have no power. */
function meet(sent: readonly Sent[], seconds = 40, isUnlit = false) {
  const field = new FakeField();
  field.cars[0]!.stand(FAR, FAR, 0);
  const traffic = new OpenWorldTraffic([], field.ports, new ProximitySight(field.ports), { movers: Math.max(8, sent.length + 4), kerb: 0, patrol: 3, ambulance: 1, service: 0 }, null);
  if (isUnlit) traffic.darken(() => true);
  const clock = new Clock();
  const { laneStart } = traffic.parkingSpots;
  const trips: (DrivenCar | null)[] = sent.map(() => null);
  const seen = { least: Infinity, inBox: sent.map(() => Infinity), over: sent.map(() => Infinity), waited: sent.map(() => 0), backs: sent.map(() => 0), slowest: sent.map(() => Infinity) };
  const visits = sent.map(() => 0);
  const isIn = sent.map(() => false);
  const spaceOn = (way: Way, index: number): number => laneStart[CROSSING * HEADING_COUNT + HEADING[way]]! + 3 + 2 * index;
  while (clock.seconds < seconds && seen.over.some((at) => at === Infinity)) {
    for (const [index, { from, to, after = 0, space = 3, is = "patrol", siren = true, drives, at, stops = false, sentOn }] of sent.entries()) {
      const running = trips[index]!;
      // Not before it has left its space: a driver who stops there has not set off.
      if (running !== null && stops && Math.round((clock.seconds - after - 0.1) / STEP_SECONDS) === 0) traffic.takeWheel(running.index, WHEEL.stop, 0, 0);
      if (running !== null && sentOn !== undefined && Math.round((clock.seconds - after - 0.5) / STEP_SECONDS) === 0) {
        let spot = spaceOn(sentOn, sent.length);
        while (!traffic.redirect(running, spot)) spot++;
      }
      if (running !== null || clock.seconds < after) continue;
      const start = junctionIndex(network, AT[0] - HEADING_DX[HEADING[from]]!, AT[1] - HEADING_DZ[HEADING[from]]!);
      const trip = traffic.spawnDrivenCar(-1, laneStart[start * HEADING_COUNT + HEADING[from]]! + space, spaceOn(to, index), is === "ambulance" ? { ambulance: true } : { urgent: is === "patrol" });
      must(trip, `car ${index} sets off`);
      trip.onCall = siren;
      trips[index] = trip;
      if (drives !== undefined) trip.driver = drives;
      if (at !== undefined) field.cars[trip.index]!.stand(...at);
    }
    const before = clock.seconds;
    stepField(field, traffic, clock);
    const cars = trips.map((trip): AiCar | null => (trip === null ? null : field.cars[trip.index]!.snapshot(trip.index)));
    for (const [index, car] of cars.entries()) {
      if (car === null) continue;
      const off = Math.max(Math.abs(car.x - network.junctionX[CROSSING]!), Math.abs(car.z - network.junctionZ[CROSSING]!));
      if (off < network.boxHalf && !isIn[index]!) visits[index]!++;
      isIn[index] = off < network.boxHalf;
      if (isIn[index]! && visits[index] === (sent[index]!.visits ?? 1)) seen.inBox[index] = Math.min(seen.inBox[index]!, clock.seconds);
      seen.backs[index] = Math.max(seen.backs[index]!, -(car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw)));
      if (off < OVER_M && seen.inBox[index] === Infinity) seen.slowest[index] = Math.min(seen.slowest[index]!, hypot2(car.vx, car.vz));
      if (off > OVER_M && seen.inBox[index]! < Infinity) seen.over[index] = Math.min(seen.over[index]!, clock.seconds);
      if (traffic["movers"]["driver"].order.cap[car.id]! < Infinity) seen.waited[index]! += clock.seconds - before;
      for (const other of cars.slice(0, index)) if (other !== null) seen.least = Math.min(seen.least, cornerGap(car, other), cornerGap(other, car));
    }
  }
  return seen;
}

const WAYS: readonly Way[] = ["east", "south", "west", "north"];
const OPPOSITE: Record<Way, Way> = { east: "west", west: "east", south: "north", north: "south" };

/** Whoever steers a hunting car: gas on, straight ahead, whatever stands there. */
function straightOn(): NonNullable<DrivenCar["driver"]> {
  const out = idleDrive();
  return () => {
    Object.assign(out, idleDrive());
    out.throttle = 0.8;
    return out;
  };
}

/** A police car's own driver on a hunt (`PursuitDriver`, with nobody on foot about), after somebody who stands at (x, z). */
function hunts(x: number, z: number): NonNullable<DrivenCar["driver"]> {
  const driver = new PursuitDriver(null, { clearOfPeople: (_x, _z, _yaw, look) => look });
  const out = idleDrive();
  return (self, others, dt) => {
    driver.drive(0, self, others, -1, x, z, 0, 0, 3, Infinity, dt, out);
    return out;
  };
}

/** Such a car's place on its lane `before` m from the crossing's middle. */
function onLane(from: Way, before: number): readonly [number, number, number] {
  const [dx, dz] = [HEADING_DX[HEADING[from]]!, HEADING_DZ[HEADING[from]]!];
  // The right side of the street, seen the way the car goes.
  return [network.junctionX[CROSSING]! - dx * before - dz * network.laneOffset, network.junctionZ[CROSSING]! - dz * before + dx * network.laneOffset, STRAIGHT_YAW[from]];
}

describe("given two cars that no light holds, sent over one crossing from different streets", () => {
  const pairs = [
    { of: "two patrol cars on call", one: { siren: true }, two: { siren: true } },
    { of: "two patrol cars with their sirens off", one: { siren: false }, two: { siren: false } },
    { of: "a patrol car on call and one with its siren off", one: { siren: true }, two: { siren: false } },
    { of: "a patrol car on call and the ambulance", one: { siren: true }, two: { siren: true, is: "ambulance" } },
  ] as const;
  for (const { of, one, two } of pairs) {
    // mutation: sed -i 's/^    if (this.urgent\[slot\] === 1) order.ask(.*$//' src/game/ai/openworld-traffic/mover-fleet.ts
    it(`when they are ${of} and meet there on every pair of ways, at many moments, then they never drive into each other (one in sixteen did) and both get over it`, () => {
      let waits = 0;
      let nearest = Infinity;
      for (const from of WAYS.filter((way) => way !== "east"))
        for (const to of WAYS.filter((way) => way !== "west"))
          for (const on of WAYS.filter((way) => way !== OPPOSITE[from]))
            for (let after = 0; after <= 4; after += 0.5) {
              const seen = meet([{ from: "east", to, ...one }, { from, to: on, after, ...two }]);
              const told = `east to ${to}, and ${after} s later ${from} to ${on}`;
              nearest = Math.min(nearest, seen.least);
              expect(seen.least, `${told}: metres between them`).toBeGreaterThan(-TOUCH_M);
              expect(Math.max(...seen.over), `${told}: both over the crossing by (s)`).toBeLessThan(40);
              if (Math.max(...seen.waited) > 0) waits++;
            }
      expect(waits, "control: meetings in which one waited for the other").toBeGreaterThan(20);
    });
  }

  // mutation: sed -i '/^    if (this.onCall\[self.id\] !== this.onCall\[other.id\]) return /d' src/game/ai/openworld-traffic/crossing-order.ts
  it("when one is on call and the other, its siren off, is nearer, then the one on call goes first and never waits; with both on call the nearer one goes", () => {
    const [near, far] = [{ from: "south", to: "south", space: 5 }, { from: "east", to: "east" }] as const;
    const called = meet([{ ...near, siren: false, after: 3.5 }, { ...far, siren: true }]);
    expect(called.inBox[1], "the one on call is in the box before the other").toBeLessThan(called.inBox[0]!);
    expect(called.waited[1], "seconds it waited").toBe(0);
    expect(called.waited[0], "seconds the other waited").toBeGreaterThan(0.5);
    const both = meet([{ ...near, siren: true, after: 3.5 }, { ...far, siren: true }]);
    expect(both.inBox[0], "control: with both on call the nearer one is first").toBeLessThan(both.inBox[1]!);
  });

  // mutation: sed -i 's/^    if (facing > CROSS_FIRST.inLine) return false;//' src/game/ai/openworld-traffic/crossing-order.ts
  it("when one is behind the other and turns off to the left where that one goes straight on, then neither waits", () => {
    expect(meet([{ from: "east", to: "east" }, { from: "east", to: "north", after: 1 }]).waited).toEqual([0, 0]);
  });

  // mutation: sed -i 's/return nearer === 0 ? other.id < self.id : nearer > 0;/return nearer > 0;/' src/game/ai/openworld-traffic/crossing-order.ts
  it("when they are exactly as far from it, as fast and both on call, then the one of the lower number goes and only the other stops", () => {
    const order = new CrossingOrder(network, new Float64Array(10));
    const cars = [blankAiCar(4), blankAiCar(9)];
    // The same number of metres either side of it, to the last bit.
    const far = network.junctionX[CROSSING]! - 30;
    const gap = network.junctionX[CROSSING]! - far;
    Object.assign(cars[0]!, { x: far, z: network.junctionZ[CROSSING]! + network.laneOffset, yaw: Math.PI / 2, vx: 8 });
    Object.assign(cars[1]!, { x: network.junctionX[CROSSING]! - network.laneOffset, z: network.junctionZ[CROSSING]! - gap, yaw: 0, vz: 8 });
    for (const seconds of [0, STEP_SECONDS]) for (const car of cars) order.ask(car, null, true, cars, seconds, STEP_SECONDS);
    expect(order["gap"][4], "control: as far from the box to the last bit").toBe(order["gap"][9]);
    expect([order.cap[4]! < Infinity, order.cap[9]! < Infinity], "who stops").toEqual([false, true]);
  });

  // mutation: sed -i 's/^    if (mine >= 0 \&\& mine === theirs) return false;//' src/game/ai/openworld-traffic/crossing-order.ts
  it("when they come the opposite ways and both go straight on or right, or one is behind the other, then neither waits", () => {
    for (const to of ["west", "north"] as const) expect(meet([{ from: "east", to: "east" }, { from: "west", to }]).waited, `east, and west to ${to}`).toEqual([0, 0]);
    for (const to of ["east", "south"] as const) expect(meet([{ from: "east", to: "east" }, { from: "east", to, after: 2 }]).waited[0], `the one ahead of one that goes ${to}`).toBe(0);
  });
});

describe("given ordinary cars before a crossing whose lights have no power", () => {
  it("when two come there on every pair of ways, at many moments, then each stops at the bar first, they never drive into each other, and both get over it", () => {
    let waits = 0;
    for (const from of WAYS.filter((way) => way !== "east"))
      for (const to of WAYS.filter((way) => way !== "west"))
        for (const on of WAYS.filter((way) => way !== OPPOSITE[from]))
          for (let after = 0; after <= 4; after++) {
            const seen = meet([{ from: "east", to, is: "car" }, { from, to: on, after, is: "car" }], 60, true);
            const told = `east to ${to}, and ${after} s later ${from} to ${on}`;
            expect(seen.least, `${told}: metres between them`).toBeGreaterThan(-TOUCH_M);
            expect(Math.max(...seen.over), `${told}: both over the crossing by (s)`).toBeLessThan(60);
            expect(Math.max(...seen.slowest), `${told}: the slowest each got before the box (m/s)`).toBeLessThan(0.5);
            if (Math.max(...seen.waited) > 0) waits++;
          }
    expect(waits, "control: meetings in which one waited for the other").toBeGreaterThan(10);
  });

  const WALKS_MPS = 1.4;

  /** A car goes over the crossing, eastward on `to`; somebody sets out `at` s (null: nobody) over the crosswalk before it or behind it, from its left or its right. When it is in the box and over it, and whether it drove into her. */
  function crossedBy(to: Way, isFar: boolean, side: 1 | -1, at: number | null) {
    const field = new FakeField();
    field.cars[0]!.stand(FAR, FAR, 0);
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    traffic.darken(() => true);
    const clock = new Clock();
    const { laneStart } = traffic.parkingSpots;
    const west = junctionIndex(network, AT[0] - 1, AT[1]);
    const trip = traffic.spawnDrivenCar(-1, laneStart[west * HEADING_COUNT + HEADING.east]! + 3, laneStart[CROSSING * HEADING_COUNT + HEADING[to]]! + 3);
    must(trip, "the car sets off");
    const car = field.cars[trip.index]!;
    const [x, z] = [network.junctionX[CROSSING]!, network.junctionZ[CROSSING]!];
    const { pathFromStreet } = openWorldGeometry(LAYOUT);
    const [dx, dz] = isFar ? [HEADING_DX[HEADING[to]]!, HEADING_DZ[HEADING[to]]!] : [-1, 0];
    const her = peopleAt(Float32Array.of(FAR), Float32Array.of(0));
    traffic.setPeople(her);
    const seen = { inBox: Infinity, over: Infinity, isRunInto: false };
    while (clock.seconds < 60 && seen.over === Infinity) {
      if (at !== null && clock.seconds >= at) {
        const across = side * Math.min(network.boxHalf, WALKS_MPS * (clock.seconds - at) - network.boxHalf);
        her.x[0] = x + dx * pathFromStreet - dz * across;
        her.z[0] = z + dz * pathFromStreet + dx * across;
        her.yaw[0] = detAtan2(-dz * side, dx * side);
        her.speed[0] = Math.abs(across) < network.boxHalf ? WALKS_MPS : 0;
      }
      stepField(field, traffic, clock);
      const [carX, carZ] = [car.group.position.x, car.group.position.z];
      const off = Math.max(Math.abs(carX - x), Math.abs(carZ - z));
      if (off < network.boxHalf) seen.inBox = Math.min(seen.inBox, clock.seconds);
      if (off > OVER_M && seen.inBox < Infinity) seen.over = clock.seconds;
      const [sin, cos] = [detSin(car.yaw), detCos(car.yaw)];
      const along = (her.x[0]! - carX) * sin + (her.z[0]! - carZ) * cos;
      const aside = (her.x[0]! - carX) * cos - (her.z[0]! - carZ) * sin;
      seen.isRunInto ||= car.speed > 1 && along > 0 && along < HALF_LONG + 0.25 && Math.abs(aside) < HALF_WIDE + 0.25;
    }
    return seen;
  }

  it("when somebody walks over the crosswalk before it or behind it, from either curb and at any moment of a car's turn, then the car does not drive into her and is over the crossing within a minute", () => {
    const runInto: string[] = [];
    for (const to of WAYS.filter((way) => way !== "west")) {
      const alone = crossedBy(to, false, 1, null);
      expect(alone.over, `control: ${to} with nobody about, over it at (s)`).toBeLessThan(60);
      for (const isFar of [false, true])
        for (const side of [1, -1] as const)
          for (let at = alone.inBox - 9; at < alone.over; at += 0.5) {
            const seen = crossedBy(to, isFar, side, at);
            const told = `${to}, ${isFar ? "behind" : "before"} it, side ${side}, ${(at - alone.inBox).toFixed(1)} s from the box`;
            if (seen.isRunInto) runInto.push(told);
            expect(seen.over, `${told}: over it at (s)`).toBeLessThan(60);
          }
    }
    expect(runInto.join("; "), "run into").toBe("");
  });

  it("when two from each of the four sides are there at once, then all eight are over it within a minute and a half and none touches another; an ambulance on call among them goes first and does not stop", () => {
    const eight = WAYS.flatMap((from, side): Sent[] => [
      { from, to: WAYS[(side + 1) % 4]!, is: "car", space: 4 },
      { from, to: from, is: "car", space: 2 },
    ]);
    const seen = meet(eight, 90, true);
    expect(Math.max(...seen.over), "the last over it (s)").toBeLessThan(90);
    expect(seen.least, "metres between any two").toBeGreaterThan(-TOUCH_M);
    const called = meet([{ from: "south", to: "south", is: "car", space: 4 }, { from: "east", to: "east", is: "ambulance" }], 60, true);
    expect(called.slowest[1], "the slowest the ambulance got (m/s)").toBeGreaterThan(3);
    expect(called.least, "metres between them").toBeGreaterThan(-TOUCH_M);
  });
});

describe("given a patrol car sent to the other side of the street it stands in, round the block and over one crossing twice", () => {
  // mutation: sed -i 's/ \&\& Math.abs(route.boxArc\[signal\]! - arc) < reach) return/) return/' src/game/ai/openworld-traffic/crossing-order.ts
  it("when another on call comes straight over it as it comes there the second time, from the side now, then they never drive into each other", () => {
    let waits = 0;
    for (const from of WAYS) {
      const round = { from, to: OPPOSITE[from], visits: 2 } as const;
      const [again] = meet([round], 200).inBox;
      expect(again, `sent off ${from}: control: it comes over the crossing twice (s)`).toBeLessThan(200);
      for (const way of [from, OPPOSITE[from]])
        for (let sooner = 3; sooner <= 8; sooner += 0.5) {
          const seen = meet([round, { from: way, to: way, after: again! - sooner, at: onLane(way, 45) }], 240);
          expect(seen.least, `sent off ${from}, the other going ${way} from ${sooner} s before: metres between them`).toBeGreaterThan(-TOUCH_M);
          if (Math.max(...seen.waited) > 0) waits++;
        }
    }
    expect(waits, "control: meetings in which one waited").toBeGreaterThan(20);
  });
});

describe("given a police car that stands in the crossing and another that comes to it", () => {
  const held = idleDrive();
  held.brake = 1;
  const stander: Sent = { from: "south", to: "south", drives: () => held, at: [network.junctionX[CROSSING]! - network.laneOffset, network.junctionZ[CROSSING]! - 2, 0] };

  // mutation: sed -i 's/^        if (this.waited\[id\]! > BOX_PATIENCE) continue;//' src/game/ai/openworld-traffic/crossing-order.ts
  it("when it stands there for good, then the other waits for it as long as anybody waits for a blocked box, and no longer", () => {
    const { waited } = meet([stander, { from: "east", to: "east" }]);
    expect(waited[1], "seconds it waited").toBeGreaterThan(BOX_PATIENCE);
    expect(waited[1], "and no more than that and the way up to the bar").toBeLessThan(BOX_PATIENCE + 5);
  });

  // mutation: sed -i 's/if (route !== null \&\& phase < 0 \&\& gap > 0) continue;/if (route !== null \&\& phase < 0) continue;/' src/game/ai/openworld-traffic/crossing-order.ts
  it("when the one that stands there is sent another way meanwhile, then the other still waits for it: it is in the crossing, though its new way begins past it", () => {
    const { waited } = meet([{ ...stander, drives: undefined, stops: true, sentOn: "east" }, { from: "east", to: "east" }]);
    expect(waited[1], "seconds it waited").toBeGreaterThan(BOX_PATIENCE);
  });

  /** From here (m) a car is at the bar in two seconds; one from farther off has waited `BOX_PATIENCE` out as it rolls up. */
  const NEAR_BAR_M = 18;
  const beyond = [network.junctionX[CROSSING]! + 90, network.junctionZ[CROSSING]! + network.laneOffset] as const;

  // mutation: sed -i '/^    if (handle.driver !== null \&\& this.urgent\[slot\] === 1 \&\& order.isHeld(/d' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the other hunts somebody beyond the crossing, then it waits at the bar and goes on over the crossing, and never backs (it took itself for wedged after 1.2 s and shot backwards)", () => {
    const { waited, over, backs } = meet([{ ...stander, drives: undefined, stops: true }, { from: "east", to: "east", drives: hunts(...beyond), at: onLane("east", NEAR_BAR_M) }]);
    expect(waited[1], "control: seconds it waited").toBeGreaterThan(BOX_PATIENCE);
    expect(backs[1], "the fastest it backed (m/s)").toBeLessThan(0.1);
    expect(over[1], "over the crossing by (s)").toBeLessThan(BOX_PATIENCE + 15);
  });

  // mutation: sed -i '/^        if (route === null \&\& this.routes\[other.id\] === null) continue;/d' src/game/ai/openworld-traffic/crossing-order.ts
  it("when both hunt somebody who has stopped in the crossing, then the other does not wait but closes in on him too, and touches neither", () => {
    const { waited, inBox, least } = meet([stander, { from: "east", to: "east", drives: hunts(network.junctionX[CROSSING]! + 3, network.junctionZ[CROSSING]! + network.laneOffset), at: onLane("east", 45) }], 15);
    expect(waited[1], "seconds it waited").toBe(0);
    expect(inBox[1], "in the crossing by (s)").toBeLessThan(10);
    expect(least, "metres between the two").toBeGreaterThan(-TOUCH_M);
  });
});

describe("given a hunting police car, which steers itself, on its lane before the crossing", () => {
  // mutation: sed -i '/^    if (handle.driver !== null \&\& this.urgent\[slot\] === 1) order.brake(/d' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when another that steers itself, or one on its trip, comes to it from the side at any moment, then they never drive into each other, and both get over it", () => {
    let waits = 0;
    for (let before = 20; before <= 60; before += 2) {
      const hunter = { from: "east", to: "east", drives: straightOn(), at: onLane("east", 40) } as const;
      for (const other of [{ from: "south", to: "south", drives: straightOn(), at: onLane("south", before) }, { from: "south", to: "south", space: 4, at: onLane("south", before) }] as const) {
        const seen = meet([hunter, other]);
        const told = `${"drives" in other ? "a hunter" : "one on its trip"} ${before} m before it`;
        expect(seen.least, `${told}: metres between them`).toBeGreaterThan(-TOUCH_M);
        expect(Math.max(...seen.over), `${told}: both over the crossing by (s)`).toBeLessThan(40);
        if (Math.max(...seen.waited) > 0) waits++;
      }
    }
    expect(waits, "control: meetings in which one waited").toBeGreaterThan(8);
  });

  // mutation: sed -i 's/ || isLeftPhase(mine) || isLeftPhase(theirs);/;/' src/game/ai/openworld-traffic/crossing-order.ts
  it("when the ambulance comes towards it and turns left across its way at any moment, then they never drive into each other, and both get over it", () => {
    let waits = 0;
    for (const [from, to] of [["west", "south"], ["north", "west"]] as const)
      for (let before = 20; before <= 60; before += 2) {
        const seen = meet([{ from: OPPOSITE[from], to: OPPOSITE[from], drives: straightOn(), at: onLane(OPPOSITE[from], 40) }, { from, to, is: "ambulance", at: onLane(from, before) }]);
        const told = `the ambulance ${before} m before it, ${from} to ${to}`;
        expect(seen.least, `${told}: metres between them`).toBeGreaterThan(-TOUCH_M);
        expect(Math.max(...seen.over), `${told}: both over the crossing by (s)`).toBeLessThan(40);
        if (Math.max(...seen.waited) > 0) waits++;
      }
    expect(waits, "control: meetings in which one waited").toBeGreaterThan(8);
  });
});
