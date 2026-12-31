import { describe, expect, it, vi } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { wrapPi } from "../../kernel/scalar.ts";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildRoadNetwork, HEADING, HEADING_COUNT, junctionIndex, laneLength } from "../../world/openworld/openworld-roads.ts";
import { OpenWorldTraffic, type DrivenCar } from "./openworld-traffic.ts";
import { fleetStyle } from "../../scenes/fleet.ts";
import { KERB_CANDIDATES } from "../../world/openworld/openworld-parking.ts";
import { AMBULANCE } from "./ambulance.ts";
import { HALF_LONG, HALF_WIDE } from "../contact-guard.ts";
import { DWELL_SECONDS, NOSE_OVERHANG, OFF_SPACE_M, PERSON_GAP, STUCK_SECONDS, TOW_SECONDS } from "./traffic-constants.ts";
import { AMBULANCE_COLOUR, AMBULANCE_DEPOT_METRES, AMBULANCE_LOAD_MOST,
  AMBULANCE_LOAD_SECONDS, AMBULANCE_QUEUE, EVERYDAY_BODIES, KERB_JITTER_SIDE, KERB_KEEP, KERB_REACH } from "./traffic-constants.ts";
import { LIGHT, lightState, SIGNAL_PHASE } from "./traffic-lights.ts";
import { kerbSpotsNear, laneOfSpot, residentSpotAt } from "../../world/openworld/openworld-parking.ts";
import { residentBody, residentColour, type ResidentCarPose } from "./traffic-look.ts";
import { spotUnseen, STANDING } from "./traffic-ports.ts";
import type { PeopleField, WalkerField } from "./traffic-sight.ts";
import { spawnSeats } from "../../world/openworld/openworld-spawn.ts";
import { maskSeatSpaces } from "./spawn-mask.ts";
import { Clock, cornerGap, CYCLE_SECONDS, emptyFeed, FakeField, HOLD, homeAt, KinematicCar, makeTraffic, peopleAt, ProximitySight, runSeconds, STEP_SECONDS, stepField } from "./traffic-world.test-util.ts";

const FAR = 1500;
const HOME = { x: -100, z: -45 };
const WORK = { x: 120, z: 60 };
/** A home on the east side, mirroring `HOME`: the start formation keeps the spaces beside `HOME` empty, and these rows count the spaces by a door. */
const KERB_HOME = { x: 100, z: -45 };
const MOST_SECONDS = 900;
const SPOT_REACH = 1.5;

/** A field with the local player's car far from every street, so no space is in its sight. */
function quietField(): FakeField {
  const field = new FakeField();
  field.cars[0]!.stand(FAR, FAR, 0);
  return field;
}

/** Steps until `done` or `MOST_SECONDS` of sim have passed. */
function runUntil(run: { field: FakeField; traffic: OpenWorldTraffic; clock: Clock }, done: () => boolean): void {
  for (let step = 0; step < MOST_SECONDS / STEP_SECONDS && !done(); step++) stepField(run.field, run.traffic, run.clock);
}

describe("given a field whose pool cars the engine has just built (shown and simulated where it builds a car: the map's middle)", () => {
  it("when traffic starts, then every pool car is put away (hidden and not simulated) before anything else reads them", () => {
    const field = quietField();
    makeTraffic(field, { movers: 12, kerb: 10, patrol: 2, ambulance: 0 });
    expect(field.cars.length, "the pool's cars were built").toBe(1 + 12 + 10);
    for (let id = 1; id < field.cars.length; id++) {
      const car = field.cars[id]!;
      expect(car.stored && !car.group.visible, `car ${id} at (${car.group.position.x}, ${car.group.position.z}) is ${car.stored ? "stored" : "simulated"} and ${car.group.visible ? "shown" : "hidden"}`).toBe(true);
    }
  });

  it("when something outside traffic shows a car traffic put away and wakes it, then traffic puts it away again within a pass", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 2, kerb: 2, patrol: 1, ambulance: 0 });
    const clock = new Clock();
    const woken = [2, 3, 4];
    for (const id of woken) {
      const car = field.cars[id]!;
      car.stand(0, 0, 0);
      car.stored = false;
      car.group.visible = true;
    }
    runSeconds(field, traffic, clock, 0.5);
    for (const id of woken) {
      const car = field.cars[id]!;
      expect(car.stored && !car.group.visible, `car ${id} at (${car.group.position.x}, ${car.group.position.z})`).toBe(true);
    }
  });
});

describe("given traffic rebuilt on the same sight field (a new crowd key mid-session)", () => {
  it("when traffic is let go, then it gives back every sight id it claimed", () => {
    const field = quietField();
    const sight = new ProximitySight(field.ports);
    const traffic = new OpenWorldTraffic([], field.ports, sight, { movers: 4, kerb: 3, patrol: 1, ambulance: 0, service: 0 }, null);
    traffic.dispose();
    expect(sight.claims.length, "claims").toBe(1);
    expect(sight.releases.length, "releases").toBe(1);
    expect(sight.releases[0]!.first, "first id given back").toBe(sight.claims[0]!.first);
    expect(sight.releases[0]!.count, "ids given back").toBe(sight.claims[0]!.count);
  });

  // mutation: sed -i 's/ if (ports.seated(id) || ports.ridden(id)) first = id + 1;/ if (ports.seated(id)) first = id + 1;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when it is let go and starts again while a player rides beside the driver of a car, then the car is left to him: not put away, and none of the new pool's", () => {
    const field = quietField();
    const before = makeTraffic(field, { movers: 2, kerb: 2 });
    const ridden = field.cars[2]!;
    field.ports.place(2, 0, 0, 0, 0);
    field.ridden.add(2);
    before.dispose();
    expect(ridden.group.visible, "on the street once the old city is gone").toBe(true);
    const after = makeTraffic(field, { movers: 2, kerb: 2 });
    expect(ridden.group.visible, "on the street once the new one has started").toBe(true);
    expect(after.owns(2), "the new pool's").toBe(false);
  });
});

describe("given the open world's traffic on a field with the local player's car", () => {
  it("when traffic starts, then the field holds the seated car and one real car for every mover and kerb car, the pool past the seats", () => {
    const field = quietField();
    makeTraffic(field, { movers: 5, kerb: 3 });
    expect(field.cars.length).toBe(1 + 5 + 3);
  });

  it("when a resident's car is sent from a space by home to the nearest free space by work, then it parks in that space, near work, and holds it", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 4, kerb: 0 });
    const clock = new Clock();
    const from = traffic.nearestSpot(HOME.x, HOME.z);
    const to = traffic.nearestSpot(WORK.x, WORK.z);
    const car = traffic.spawnDrivenCar(7, from, to);
    expect(car, "a car was leased").not.toBeNull();
    runUntil({ field, traffic, clock }, () => car!.arrived);
    const spots = traffic.parkingSpots;
    expect(car!.arrived, "the car arrived").toBe(true);
    expect(hypot2(field.cars[car!.index]!.group.position.x - spots.x[to]!, field.cars[car!.index]!.group.position.z - spots.z[to]!), "the car's distance from the space's middle").toBeLessThan(SPOT_REACH);
    expect(spots.stays[to], "the space was empty, not one a car stands in for good").toBe(0);
    expect(hypot2(spots.x[to]! - WORK.x, spots.z[to]! - WORK.z), "the space's distance from work").toBeLessThan(40);
    expect(traffic.claimedSpots[to], "the car holds its space").toBe(1);
    expect(traffic.claimedSpots[from], "the space it left is free").toBe(0);
  });

  it("when two residents are sent to the same workplace, then each parks in a space of its own", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 4, kerb: 0 });
    const clock = new Clock();
    const cars: DrivenCar[] = [];
    for (const [resident, home] of [[1, HOME], [2, { x: HOME.x + 40, z: HOME.z }]] as const) {
      const car = traffic.spawnDrivenCar(resident, traffic.nearestSpot(home.x, home.z), traffic.nearestSpot(WORK.x, WORK.z));
      expect(car, `resident ${resident}'s car`).not.toBeNull();
      cars.push(car!);
    }
    runUntil({ field, traffic, clock }, () => cars.every((car) => car.arrived));
    const spots = traffic.parkingSpots;
    const held = cars.map((car) => {
      const at = field.cars[car.index]!.group.position;
      let best = -1;
      for (let spot = 0; spot < spots.count; spot++) if (best < 0 || hypot2(spots.x[spot]! - at.x, spots.z[spot]! - at.z) < hypot2(spots.x[best]! - at.x, spots.z[best]! - at.z)) best = spot;
      return best;
    });
    expect(cars.every((car) => car.arrived), "both arrived").toBe(true);
    expect(held[0], "the two cars' spaces").not.toBe(held[1]);
  });

  it("when ambient traffic runs for minutes, then no space ever holds two parked cars", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 8, kerb: 0 });
    const clock = new Clock();
    const spots = traffic.parkingSpots;
    let parkedSeen = 0;
    runSeconds(field, traffic, clock, 420, () => {
      if (Math.round(clock.seconds / STEP_SECONDS) % 30 !== 0) return;
      const taken = new Map<number, number>();
      for (let id = 1; id < field.cars.length; id++) {
        const car = field.cars[id]!;
        if (car.stored || car.speed > 0.2) continue;
        for (let spot = 0; spot < spots.count; spot++) {
          if (hypot2(spots.x[spot]! - car.group.position.x, spots.z[spot]! - car.group.position.z) > SPOT_REACH) continue;
          expect(taken.has(spot), `at ${clock.seconds.toFixed(0)} s cars ${taken.get(spot)} and ${id} stand in space ${spot}`).toBe(false);
          taken.set(spot, id);
          parkedSeen++;
        }
      }
    });
    expect(parkedSeen, "parked cars looked at").toBeGreaterThan(20);
  });

  // mutation: sed -i 's/^    if (this.spare < tripSeconds(this.routes\[slot\]!.length)) {/    if (false) {/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when nobody of the city has more than two and a half minutes, then every trip about town takes no longer; when nobody has any time, no car sets out", () => {
    /** What each trip of ten minutes would take (s) as it began, with somebody free for `spare` seconds. */
    const trips = (spare: number): number[] => {
      const field = new FakeField();
      const traffic = makeTraffic(field, { movers: 8, kerb: 4 });
      traffic.setSpareTime(() => spare);
      field.cars[0]!.stand(0, 0, 0);
      const out = new Set<number>();
      const lengths: number[] = [];
      const clock = new Clock();
      runSeconds(field, traffic, clock, 600, () => {
        for (let id = 1; id < field.cars.length; id++) {
          if (!traffic.goesAbout(id)) out.delete(id);
          else if (!out.has(id)) {
            out.add(id);
            lengths.push(traffic.secondsLeft(id));
          }
        }
      });
      return lengths;
    };
    const free = trips(Infinity);
    expect(free.filter((seconds) => seconds > 150).length, "control: longer trips when somebody has all day").toBeGreaterThan(5);
    const fitting = trips(150);
    expect(fitting.length, "trips begun").toBeGreaterThan(10);
    expect(Math.max(...fitting), "the longest (s)").toBeLessThanOrEqual(150);
    expect(trips(0).length, "begun with nobody free").toBe(0);
  });

  // mutation: sed -i 's/^    if (this.spareTime !== null) this.spare = 0;$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when somebody comes free while several parked cars wait to go about, then they set out one after another: she can drive only one", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 8, kerb: 4 });
    let spare = 0;
    traffic.setSpareTime(() => spare);
    field.cars[0]!.stand(0, 0, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 60);
    const about = (): number => field.cars.reduce((sum, _car, id) => sum + (id > 0 && traffic.goesAbout(id) ? 1 : 0), 0);
    expect(about(), "control: out while nobody is free").toBe(0);
    traffic["movers"]["readyAt"].fill(0);
    spare = Infinity;
    let before = 0;
    let most = 0;
    runSeconds(field, traffic, clock, 5, () => {
      most = Math.max(most, about() - before);
      before = about();
    });
    expect(before, "control: out five seconds later").toBeGreaterThan(2);
    expect(most, "set out in one step at most").toBe(1);
  });

  // mutation: sed -i 's/ || this.context.ports.ridden(this.first + slot) || this.kindOf(slot) !== kind/ || this.kindOf(slot) !== kind/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a player sits in the passenger seat of the pool's one parked car, then no trip from another space takes it from under him", () => {
    for (const rides of [false, true]) {
      const field = quietField();
      const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
      runSeconds(field, traffic, new Clock(), 1);
      const car = field.cars.findIndex((one, id) => id > 0 && one.group.visible);
      expect(car, "control: the pool's car stands somewhere").toBeGreaterThan(0);
      if (rides) field.ridden.add(car);
      const { x, z } = field.cars[car]!.group.position;
      const trip = traffic.spawnDrivenCar(0, traffic.nearestSpot(x + 60, z), traffic.nearestSpot(WORK.x, WORK.z));
      expect(trip === null, rides ? "refused with him in it" : "control: taken with nobody in it").toBe(rides);
      if (rides) expect(`${field.cars[car]!.group.position.x} ${field.cars[car]!.group.position.z}`, "where it stands").toBe(`${x} ${z}`);
    }
  });

  it("when every car of the pool is leased, then a further lease is refused", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 2, kerb: 0 });
    const taken: DrivenCar[] = [];
    for (let resident = 0; resident < 2; resident++) {
      const car = traffic.spawnDrivenCar(resident, traffic.nearestSpot(HOME.x + resident * 30, HOME.z), traffic.nearestSpot(WORK.x, WORK.z));
      expect(car, `lease ${resident}`).not.toBeNull();
      taken.push(car!);
    }
    expect(traffic.spawnDrivenCar(9, traffic.nearestSpot(HOME.x, HOME.z + 60), traffic.nearestSpot(WORK.x, WORK.z))).toBeNull();
  });

  it("when the owner of a leased car sets its driver, then the car takes that driver's input until it is set to null", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 2, kerb: 0, patrol: 1, ambulance: 0 });
    const clock = new Clock();
    const car = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    const own = { throttle: 0.9, steer: 0, brake: 0, ebrake: false, boost: false };
    car.driver = () => own;
    stepField(field, traffic, clock);
    expect(traffic.inputOf(car.index, STEP_SECONDS), "the owner's input").toBe(own);
    car.driver = null;
    stepField(field, traffic, clock);
    expect(traffic.inputOf(car.index, STEP_SECONDS), "traffic's own driver again").not.toBe(own);
  });
});

describe("given a resident whose car stands at the kerb near a player and then drives off", () => {
  /** A resident whose car is a hatchback or a wagon: both stand in the test's kerb pool and its movers, so nothing is rebuilt for him and a car that reports the sedan's body is caught. */
  const RESIDENT = Array.from({ length: 64 }, (_, number) => number).find((number) => residentBody(number) === "hatchback" || residentBody(number) === "wagon") ?? 0;

  /** The space resident `resident`'s car stands in (found from its pose), -1 when it stands in none. */
  function residentSpotIndex(traffic: OpenWorldTraffic, resident: number): number {
    const pose: ResidentCarPose = { x: 0, z: 0, yaw: 0, groundY: 0, bodyStyle: "sedan" };
    if (!traffic.carPoseOf(resident, pose)) return -1;
    const spots = traffic.parkingSpots;
    for (let spot = 0; spot < spots.count; spot++) if (hypot2(spots.x[spot]! - pose.x, spots.z[spot]! - pose.z) < 0.01) return spot;
    return -1;
  }

  /** The car standing within a metre of space `spot`: its id, or -1. */
  function carAt(field: FakeField, traffic: OpenWorldTraffic, spot: number): number {
    const spots = traffic.parkingSpots;
    for (let id = 1; id < field.cars.length; id++) {
      const car = field.cars[id]!;
      if (!car.stored && hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!) < 1) return id;
    }
    return -1;
  }

  // mutation: sed -i 's/, kerbCar >= 0 ? this.context.snaps\[kerbCar\]! : null);/, null);/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when the kerb car that stood there is replaced by the car that drives off, then both wear his body and his paint and stand on the same spot, turned alike", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    feed.parked.count = 1;
    feed.parked.resident[0] = RESIDENT;
    feed.parked.place[0] = 0;
    const clock = new Clock();
    runSeconds(field, traffic, clock, 3);
    const spot = residentSpotIndex(traffic, RESIDENT);
    expect(spot, "his car's space").toBeGreaterThanOrEqual(0);
    const kerbId = carAt(field, traffic, spot);
    expect(kerbId, "a car stands at his space").toBeGreaterThan(0);
    expect(field.cars[kerbId]!.style.id, "the kerb car's body").toBe(residentBody(RESIDENT));
    expect(field.colours[kerbId], "the kerb car's paint").toBe(residentColour(RESIDENT));
    const { position } = field.cars[kerbId]!.group;
    const stood = { x: position.x, z: position.z, yaw: field.cars[kerbId]!.yaw };
    expect(hypot2(position.x - traffic.parkingSpots.x[spot]!, position.z - traffic.parkingSpots.z[spot]!), "control: it stands a little off the middle (m)").toBeGreaterThan(0.01);
    const to = traffic.nearestSpot(WORK.x, WORK.z);
    const car = traffic.spawnDrivenCar(RESIDENT, spot, to);
    expect(car, "he drives off").not.toBeNull();
    expect(field.cars[car!.index]!.style.id, "the driven car's body").toBe(residentBody(RESIDENT));
    expect(field.colours[car!.index], "the driven car's paint").toBe(residentColour(RESIDENT));
    const driven = field.cars[car!.index]!;
    expect(driven.group.position.x, "where it stands (x)").toBe(stood.x);
    expect(driven.group.position.z, "where it stands (z)").toBe(stood.z);
    expect(driven.yaw, "how it is turned (rad)").toBe(stood.yaw);
  });

  // mutation: in openworld-traffic.ts `clockJumped`, leave out `residentSpot[resident] = -1;`
  it("when the clock is moved by hand to an hour he is elsewhere, then his car stands by the door he is at and no longer where it was, his trip under way is over, and a neighbour's car on the hook stays where it is", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const neighbour = RESIDENT + 1;
    const driver = RESIDENT + 2;
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z), homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const clock = new Clock();
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    feed.parked.count = 2;
    for (const [index, resident] of [RESIDENT, neighbour].entries()) {
      feed.parked.resident[index] = resident;
      feed.parked.place[index] = 0;
    }
    runSeconds(field, traffic, clock, 4);
    const before = residentSpotIndex(traffic, RESIDENT);
    const hooked = residentSpotIndex(traffic, neighbour);
    const roped = carAt(field, traffic, hooked);
    expect(carAt(field, traffic, before), "control: his car stands by the first door").toBeGreaterThan(0);
    expect(roped, "control: so does the neighbour's").toBeGreaterThan(0);
    field.roped.add(roped);
    const trip = traffic.spawnDrivenCar(driver, traffic.nearestSpot(WORK.x, WORK.z), traffic.nearestSpot(-WORK.x, -WORK.z))!;
    runSeconds(field, traffic, clock, 2);
    expect(traffic.counts().driving, "control: a third is on the road").toBe(1);
    feed.parked.place[0] = 1;
    feed.parked.place[1] = 1;
    runSeconds(field, traffic, clock, 2);
    expect(residentSpotIndex(traffic, RESIDENT), "control: without a jump his car stays where he left it").toBe(before);
    traffic.clockJumped();
    expect(trip.lost, "the trip under way is over").toBe(true);
    expect(traffic.counts().driving, "nobody is on the road from the hour before").toBe(0);
    field.cars[0]!.stand(KERB_HOME.x, KERB_HOME.z + 10, 0);
    runSeconds(field, traffic, clock, 4);
    const after = residentSpotIndex(traffic, RESIDENT);
    expect(hypot2(traffic.parkingSpots.x[after]! - KERB_HOME.x, traffic.parkingSpots.z[after]! - KERB_HOME.z), "metres from the door he is at to his car's space").toBeLessThan(40);
    expect(field.colours[carAt(field, traffic, after)], "a car in his paint stands there").toBe(residentColour(RESIDENT));
    expect(carAt(field, traffic, before), "where it stood").toBe(-1);
    expect(carAt(field, traffic, hooked), "the neighbour's car on the hook").toBe(roped);
  });

  // mutation: in openworld-traffic.ts `readFeed`, leave out `&& !this.movers.hasTripFor(resident)`
  it("when the clock is moved by hand while his car hangs on the hook on its way, and the new hour has him parked, then no second car of his turns up at the kerb", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
    const clock = new Clock();
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    const trip = traffic.spawnDrivenCar(RESIDENT, traffic.nearestSpot(WORK.x, WORK.z), traffic.nearestSpot(-WORK.x, -WORK.z))!;
    runSeconds(field, traffic, clock, 2);
    field.roped.add(trip.index);
    traffic.clockJumped();
    feed.parked.count = 1;
    feed.parked.resident[0] = RESIDENT;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, clock, 4);
    expect(trip.lost, "control: his car is still out there").toBe(false);
    expect(residentSpotIndex(traffic, RESIDENT), "a space claimed for a second one").toBe(-1);
  });

  // mutation: sed -i 's/^    this.leftEmpty\[slot\] = 1;/    this.leftEmpty[slot] = 0;/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when his driver is out of his car on the road, then it stands there empty, in view, for longer than a wreck does, and is no more his once a player takes it", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, emptyFeed(8), [homeAt(HOME.x, HOME.z)]);
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 1);
    const car = traffic.spawnDrivenCar(RESIDENT, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    expect(traffic.isEmptyCar(car.index), "control: driven").toBe(false);
    traffic.abandon(car.index);
    runSeconds(field, traffic, clock, 2 * TOW_SECONDS);
    expect([traffic.isEmptyCar(car.index), field.cars[car.index]!.stored, traffic.inputOf(car.index, 1 / FRAME_HZ)], "empty, put away, driven by the traffic").toEqual([true, false, null]);
    expect(traffic.takeCar(car.index), "whose it was").toBe(RESIDENT);
  });

  // mutation: sed -i '/^    if (this.occupantAt(id, SEAT_DRIVER) >= 0) return false;/d' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when a housemate has got in his standing car, then she is the one at its wheel, it is no empty car, and she drives it on its trip; with nobody in it it is empty", () => {
    const HOUSEMATE = RESIDENT + 1;
    const field = new FakeField();
    const seated = { driver: -1 };
    const feed = { ...emptyFeed(8), aboard: { at: (owner: number, seat: number) => (owner === RESIDENT && seat === SEAT_DRIVER ? seated.driver : -1), about: () => -1 } };
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    feed.parked.count = 1;
    feed.parked.resident[0] = RESIDENT;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, new Clock(), 3);
    const spot = residentSpotIndex(traffic, RESIDENT);
    const kerbId = carAt(field, traffic, spot);
    expect([traffic.occupantAt(kerbId, SEAT_DRIVER), traffic.isEmptyCar(kerbId)], "nobody in it").toEqual([-1, true]);
    seated.driver = HOUSEMATE;
    expect(traffic.occupantAt(kerbId, SEAT_DRIVER), "she has got in").toBe(HOUSEMATE);
    expect(traffic.isEmptyCar(kerbId), "empty with her in it").toBe(false);
    expect(traffic.occupantAt(kerbId, SEAT_DRIVER + 1), "beside her").toBe(-1);
    const car = traffic.spawnDrivenCar(RESIDENT, spot, traffic.nearestSpot(WORK.x, WORK.z))!;
    expect(traffic.occupantAt(car.index, SEAT_DRIVER), "on the road").toBe(HOUSEMATE);
  });

  // mutation: sed -i '/^    this.context.ports.carBecomes(kerbCar, mover);/d' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when she drives off from the kerb with a player beside her, then he goes along in the car that drives; when no car is free for the trip, hers stays there with him in it", () => {
    for (const movers of [1, 2]) {
      const field = new FakeField();
      const feed = emptyFeed(8);
      const traffic = makeTraffic(field, { movers, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
      field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
      feed.parked.count = 1;
      feed.parked.resident[0] = RESIDENT;
      feed.parked.place[0] = 0;
      runSeconds(field, traffic, new Clock(), 3);
      const spot = residentSpotIndex(traffic, RESIDENT);
      const kerbId = carAt(field, traffic, spot);
      field.ridden.add(kerbId);
      const away = traffic.nearestSpot(WORK.x, WORK.z);
      // Somebody else is out with one of the pool's cars.
      expect(traffic.spawnDrivenCar(RESIDENT + 1, away, traffic.nearestSpot(-WORK.x, -WORK.z)), "control: a trip of another's").not.toBeNull();
      const trip = traffic.spawnDrivenCar(RESIDENT, spot, traffic.nearestSpot(-WORK.x, -WORK.z));
      if (movers === 1) {
        expect(trip, "control: no car for her trip").toBeNull();
        expect(field.cars[kerbId]!.group.visible, "her car at the kerb").toBe(true);
        expect(field.ridden.has(kerbId), "he sits in it").toBe(true);
      } else {
        expect(field.became.join(), "what drives on as what").toBe(`${kerbId} as ${trip!.index}`);
        expect(field.cars[kerbId]!.stored, "the one at the kerb is put away").toBe(true);
        expect(field.ridden.has(trip!.index), "he sits in the one that drives").toBe(true);
      }
    }
  });

  it("when the kerb car that stands for him wears another body, then the car that drives off wears that one, though a car of his own body is free too", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 2, kerb: 1 });
    const [, his, other, kerbCar] = field.cars;
    his!.style = { id: residentBody(RESIDENT) };
    other!.style = { id: "coupe" };
    kerbCar!.style = { id: "coupe" };
    const from = traffic.nearestSpot(HOME.x, HOME.z);
    traffic["kerb"]["show"](from);
    expect(carAt(field, traffic, from), "control: the kerb car stands there").toBe(3);
    const car = traffic.spawnDrivenCar(RESIDENT, from, traffic.nearestSpot(WORK.x, WORK.z));
    expect(car, "he drives off").not.toBeNull();
    expect(field.cars[car!.index]!.style.id, "the driven car's body").toBe("coupe");
  });

  it("when another's car has only begun to pull out of his space, then his is stood there once that one is clear of it, not on it", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 1, kerb: 1 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    // Within a kerb car's reach, and within `SPAWN_CLEAR` (27 m): only the first passes may stand a car here, so all of this row runs inside them but its last second.
    field.cars[0]!.stand(KERB_HOME.x + 45, KERB_HOME.z, 0);
    const space = residentSpotAt(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, RESIDENT);
    const leaving = traffic.spawnDrivenCar(RESIDENT + 1, space, traffic.nearestSpot(HOME.x, HOME.z));
    expect(leaving, "control: the other's car sets out from that space").not.toBeNull();
    feed.parked.count = 1;
    feed.parked.resident[0] = RESIDENT;
    feed.parked.place[0] = 0;
    const other = field.cars[leaving!.index]!;
    const { x, z, yaw } = traffic.parkingSpots;
    const clock = new Clock();
    /** The other's car held `metres` on from the space for 2 s, longer than his car takes to be stood there. */
    const holdOther = (metres: number): void => runSeconds(field, traffic, clock, 2, () => other.stand(x[space]! + detSin(yaw[space]!) * metres, z[space]! + detCos(yaw[space]!) * metres, yaw[space]!));
    holdOther(2.3);
    expect(carAt(field, traffic, space), "the car stood in the space while the other is half out of it").toBe(-1);
    holdOther(12);
    expect(carAt(field, traffic, space), "his car stands in the space once it is clear").toBeGreaterThan(0);
  });

  it("when his car's pose and door are asked, then the pose is its space's and the door opens on the car that stands there", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 4, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    feed.parked.count = 1;
    feed.parked.resident[0] = RESIDENT;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, new Clock(), 3);
    const pose: ResidentCarPose = { x: 0, z: 0, yaw: 0, groundY: -1, bodyStyle: "monster" };
    expect(traffic.carPoseOf(RESIDENT, pose), "his car is at a space").toBe(true);
    const spot = residentSpotIndex(traffic, RESIDENT);
    expect(pose.x, "x").toBeCloseTo(traffic.parkingSpots.x[spot]!, 3);
    expect(pose.yaw, "yaw").toBeCloseTo(traffic.parkingSpots.yaw[spot]!, 3);
    expect(pose.groundY, "ground").toBe(0);
    expect(pose.bodyStyle, "his car's body").toBe(residentBody(RESIDENT));
    expect(traffic.setCarDoor(RESIDENT, 0.8), "the door of the car there").toBe(true);
    const id = carAt(field, traffic, spot);
    expect(field.doors[id], "its angle").toBe(0.8);
    expect(traffic.carPoseOf(RESIDENT + 1, pose), "someone with no car here").toBe(false);
  });
});

describe("given a traffic car a patrol car chases", () => {
  const SHORT_TRIP_FROM = { x: HOME.x, z: HOME.z };
  const SHORT_TRIP_TO = { x: HOME.x + 60, z: HOME.z };

  /** A commuter's short trip with the player's car (the chaser's stand-in) just behind it. */
  function chasedWorld(): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock; car: DrivenCar } {
    const field = new FakeField();
    field.cars[0]!.stand(HOME.x - 20, HOME.z, Math.PI / 2);
    const traffic = makeTraffic(field, { movers: 4, kerb: 0, patrol: 1 });
    const car = traffic.spawnDrivenCar(7, traffic.nearestSpot(SHORT_TRIP_FROM.x, SHORT_TRIP_FROM.z), traffic.nearestSpot(SHORT_TRIP_TO.x, SHORT_TRIP_TO.z))!;
    return { field, traffic, clock: new Clock(), car };
  }

  it("when a parked car, a patrol car or a human's car is named as chased, then it is refused; a car on a trip is taken", () => {
    const { field, traffic, car } = chasedWorld();
    expect(traffic.evade(car.index, 0), "a car on a trip").toBe(true);
    const parked = field.cars.findIndex((other, id) => id > 0 && id !== car.index && !other.stored);
    if (parked > 0) expect(traffic.evade(parked, 0), "a car standing parked").toBe(false);
    const patrol = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z + 40), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    expect(traffic.evade(patrol.index, 0), "a patrol car").toBe(false);
    expect(traffic.evade(0, 0), "the human's car").toBe(false);
  });

  it("when the chaser is on it, then it runs on past the end of its trip to far spaces and does not park", () => {
    const { field, traffic, clock, car } = chasedWorld();
    expect(traffic.evade(car.index, 0)).toBe(true);
    runSeconds(field, traffic, clock, 40);
    expect(traffic.isFleeing(car.index), "it noticed the chaser and runs").toBe(true);
    expect(car.arrived, "a run of a few hundred metres is not over").toBe(false);
    expect(field.cars[car.index]!.speed, "still driving").toBeGreaterThan(5);
  });

  it("when the chase ends, then it finishes its run, drives as traffic and parks", () => {
    const { field, traffic, clock, car } = chasedWorld();
    traffic.evade(car.index, 0);
    runSeconds(field, traffic, clock, 10);
    traffic.endEvade(car.index);
    expect(traffic.isFleeing(car.index), "no longer running").toBe(false);
    runUntil({ field, traffic, clock }, () => car.arrived);
    expect(car.arrived, "it parks").toBe(true);
  });
});

describe("given the open world's ambulance", () => {
  const SCENE = { x: 20, z: -45 };
  const SECOND_SCENE = { x: -60, z: 40 };
  const FLEET = { movers: 5, kerb: 0, patrol: 1, ambulance: 1 };

  function ambulanceWorld(): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock } {
    const field = quietField();
    return { field, traffic: makeTraffic(field, FLEET), clock: new Clock() };
  }

  function ambulanceId(field: FakeField): number {
    const [id] = [...field.sirens];
    return id ?? -1;
  }

  it("when it is called to a scene, then a white car with its lights on sets out from a space far away and comes to the space nearest the scene", () => {
    const { field, traffic, clock } = ambulanceWorld();
    expect(traffic.callAmbulance(SCENE.x, SCENE.z, clock.seconds), "the call was taken").toBe(true);
    expect(traffic.ambulanceState(), "on its way").toBe(AMBULANCE.coming);
    const id = ambulanceId(field);
    expect(id, "a car has its lights on").toBeGreaterThan(0);
    expect(field.colours[id], "its paint").toBe(AMBULANCE_COLOUR);
    const spots = traffic.parkingSpots;
    const scene = traffic.ambulanceSpot();
    expect(hypot2(spots.x[scene]! - SCENE.x, spots.z[scene]! - SCENE.z), "the space it comes to is near the scene").toBeLessThan(20);
    const start = field.cars[id]!.group.position;
    expect(hypot2(start.x - spots.x[scene]!, start.z - spots.z[scene]!), "it sets out from far away").toBeGreaterThanOrEqual(AMBULANCE_DEPOT_METRES);
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
    expect(traffic.ambulanceState(), "it arrived").toBe(AMBULANCE.loading);
    const at = field.cars[id]!.group.position;
    expect(hypot2(at.x - spots.x[scene]!, at.z - spots.z[scene]!), "it stands in the space").toBeLessThan(SPOT_REACH);
    expect(field.sirens.has(id), "lights still on at the scene").toBe(true);
  });

  it("when it has stood at the scene for its loading time, then it drives off to another far space and is put away there, lights off, the pool car free again", () => {
    const { field, traffic, clock } = ambulanceWorld();
    traffic.callAmbulance(SCENE.x, SCENE.z, clock.seconds);
    const id = ambulanceId(field);
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
    const arrivedAt = clock.seconds;
    runSeconds(field, traffic, clock, AMBULANCE_LOAD_SECONDS - 2);
    expect(traffic.ambulanceState(), "still loading shortly before its time").toBe(AMBULANCE.loading);
    expect(clock.seconds - arrivedAt, "stood").toBeGreaterThan(AMBULANCE_LOAD_SECONDS - 3);
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.idle);
    expect(traffic.ambulanceState(), "it left and was put away").toBe(AMBULANCE.idle);
    expect(field.cars[id]!.stored, "put away").toBe(true);
    expect(field.sirens.has(id), "lights off").toBe(false);
    expect(traffic.callAmbulance(SCENE.x, SCENE.z, clock.seconds), "a new call is taken again").toBe(true);
  });

  /** Where it is on a straight street, driving east at `MID_STREET_S` s of its call with the road clear. */
  const MID_STREET_S = 11.3;
  const WALKS_MPS = 1.4;

  /** One who only comes up to the curb is at it this long (s) after she sets out. */
  const TO_CURB_S = 1.5;

  /** Somebody at a curb of the street it comes down sets out to the other one `early` s before it is there: `north` of its lane or south of it, and across, or only up to the curb; one of the city's or a body on foot (`asPlayer`). Whether it ran her down, and when (s) it passed. */
  function walksAcross(early: number, from: "north" | "south", isCrossing: boolean, asPlayer = false): { isRunDown: boolean; passed: number } {
    const drive = ambulanceWorld();
    drive.traffic.callAmbulance(SCENE.x, SCENE.z, 0);
    const id = ambulanceId(drive.field);
    runSeconds(drive.field, drive.traffic, drive.clock, MID_STREET_S);
    const { x } = drive.field.cars[id]!.group.position;
    const { network } = drive.traffic;
    const middle = drive.field.cars[id]!.group.position.z - network.laneOffset;
    const { field, traffic, clock } = ambulanceWorld();
    traffic.callAmbulance(SCENE.x, SCENE.z, 0);
    const way = from === "north" ? 1 : -1;
    const starts = -way * (network.boxHalf + (isCrossing ? 0 : WALKS_MPS * TO_CURB_S));
    const ends = way * (isCrossing ? 1 : -1) * network.boxHalf;
    const her = peopleAt(Float32Array.of(x), Float32Array.of(middle + starts));
    her.yaw[0] = way === 1 ? 0 : Math.PI;
    if (asPlayer) traffic.setWalkers(her);
    else traffic.setPeople(her);
    const car = field.cars[id]!;
    let isRunDown = false;
    let passed = Infinity;
    runSeconds(field, traffic, clock, MID_STREET_S + 12, () => {
      const walked = Math.max(0, clock.seconds - (MID_STREET_S - early)) * WALKS_MPS;
      const isThere = walked >= Math.abs(ends - starts);
      her.speed[0] = walked > 0 && !isThere ? WALKS_MPS : 0;
      her.velocityZ[0] = way * her.speed[0]!;
      her.z[0] = middle + (isThere ? ends : starts + way * walked);
      const ahead = x - car.group.position.x;
      if (ahead < -5) passed = Math.min(passed, clock.seconds);
      isRunDown ||= car.speed > 1.5 && Math.abs(ahead) < HALF_LONG + 0.3 && Math.abs(her.z[0]! - car.group.position.z) < HALF_WIDE + 0.3;
    });
    return { isRunDown, passed };
  }

  it("when somebody walks across the road before it on its way to a call, from either curb and whenever she sets out, then it is not run over her", () => {
    const runDown: string[] = [];
    for (const from of ["north", "south"] as const) {
      for (let early = 1.5; early <= 9; early += 0.25) if (walksAcross(early, from, true).isRunDown) runDown.push(`${from} ${early} s before`);
    }
    expect(runDown.join(), "run down").toBe("");
  });

  // mutation: sed -i 's/walkers.velocityZ\[index\]! \* later - z/0 - z/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when it is a player on foot who walks across before it, from either curb and whenever he sets out, then it does not run him over either", () => {
    const runDown: string[] = [];
    for (const from of ["north", "south"] as const) {
      for (let early = 1.5; early <= 9; early += 0.25) if (walksAcross(early, from, true, true).isRunDown) runDown.push(`${from} ${early} s before`);
    }
    expect(runDown.join(), "run down").toBe("");
  });

  // mutation: sed -i 's/^      if (isWithinStreet(this.network, people.x\[index\]!, .*$/      return true;/' src/game/ai/openworld-traffic/traffic-driver.ts
  it("when somebody only walks up to the curb and stands there, then it slows for her no more than for nobody", () => {
    const asEver = walksAcross(-8, "south", false).passed;
    expect(asEver, "control: it comes by").toBeLessThan(MID_STREET_S + 1);
    expect(walksAcross(3, "south", false).passed - asEver, "how much later it is past her (s)").toBeLessThan(0.02);
  });

  // mutation: sed -i 's/this.crewIsOut?.() === true ? AMBULANCE_LOAD_MOST : AMBULANCE_LOAD_SECONDS/AMBULANCE_LOAD_SECONDS/' src/game/ai/openworld-traffic/ambulance.ts
  it("when its crew are still out past its loading time, then it waits for them and leaves once they are in, and not for ever", () => {
    for (const isBack of [true, false]) {
      const { field, traffic, clock } = ambulanceWorld();
      let isOut = true;
      traffic.setAmbulanceCrew(() => isOut);
      traffic.callAmbulance(SCENE.x, SCENE.z, clock.seconds);
      runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
      runSeconds(field, traffic, clock, AMBULANCE_LOAD_SECONDS + 10);
      expect(traffic.ambulanceState(), "it waits").toBe(AMBULANCE.loading);
      if (isBack) isOut = false;
      runSeconds(field, traffic, clock, isBack ? 1 : AMBULANCE_LOAD_MOST - AMBULANCE_LOAD_SECONDS);
      expect(traffic.ambulanceState(), "off it goes").not.toBe(AMBULANCE.loading);
    }
  });

  // mutation: sed -i 's/    return id >= this.serviceFrom \&\& id < this.patrolEnd ?/    return id >= this.serviceFrom \&\& id < this.patrolFrom ?/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when the pool is made, then the ambulance is the pickup its body is hung on, and only the cruisers are the law's", () => {
    const field = quietField();
    const marked: number[][] = [];
    field.ports.markPolice = (from, count) => void marked.push([from, count]);
    const traffic = makeTraffic(field, FLEET);
    expect(field.cars[traffic.ambulanceBody()]!.style.id).toBe("pickup");
    expect(marked.map((from) => from.join(" and ")).join(), "the first of them and how many").toBe(`${field.cars.length - FLEET.patrol} and ${FLEET.patrol}`);
  });

  /** Scenes at the curb of a street parked full, no free space within `clear` m; `lane` is the one along it. */
  function fullCurbs(traffic: OpenWorldTraffic, clear: number): { x: number; z: number; lane: number; along: number }[] {
    const { parkingSpots: spots, network } = traffic;
    const nearestFree = (at: number): number => {
      let nearest = Infinity;
      for (let spot = 0; spot < spots.count; spot++) if (spots.stays[spot] === 0) nearest = Math.min(nearest, hypot2(spots.x[spot]! - spots.x[at]!, spots.z[spot]! - spots.z[at]!));
      return nearest;
    };
    const curbs: ReturnType<typeof fullCurbs> = [];
    for (let spot = 0; spot < spots.count; spot++) {
      const along = spots.along[spot]!;
      if (nearestFree(spot) > clear && along > 45 && along < laneLength(network, spots.heading[spot]!) - 45) curbs.push({ x: spots.x[spot]!, z: spots.z[spot]!, lane: laneOfSpot(spots, spot), along });
    }
    return curbs;
  }

  it("when every space near the scene is taken, then it halts in the lane beside it, others drive round it, and once it has loaded it drives off and is put away", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const scene = fullCurbs(traffic, 20)[0]!;
    let isOut = true;
    traffic.setAmbulanceCrew(() => isOut);
    traffic.callAmbulance(scene.x, scene.z, clock.seconds);
    const id = ambulanceId(field);
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
    const { x, z } = field.cars[id]!.group.position;
    expect(hypot2(x - scene.x, z - scene.z), "from the scene (m)").toBeLessThan(9);
    const { parkingSpots: spots } = traffic;
    const inLane = Array.from({ length: spots.count }, (_, spot) => spot).filter((spot) => laneOfSpot(spots, spot) === scene.lane);
    const behind = inLane.filter((spot) => spots.along[spot]! < scene.along - 30).at(-1)!;
    const ahead = inLane.find((spot) => spots.along[spot]! > scene.along + 30)!;
    const other = traffic.spawnDrivenCar(7, behind, ahead)!;
    runSeconds(field, traffic, clock, 40);
    expect(traffic.ambulanceState(), "control: it still stands there").toBe(AMBULANCE.loading);
    expect(hypot2(field.cars[id]!.group.position.x - x, field.cars[id]!.group.position.z - z), "it has moved (m)").toBeLessThan(0.5);
    expect(other.arrived, "the other car is past it and parked").toBe(true);
    isOut = false;
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.idle);
    expect(field.cars[id]!.stored, "put away").toBe(true);
  });

  it("when it is shoved across the street as it stands there, then it still drives off once its crew are in", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const scene = fullCurbs(traffic, 20)[0]!;
    let isOut = true;
    traffic.setAmbulanceCrew(() => isOut);
    traffic.callAmbulance(scene.x, scene.z, clock.seconds);
    const car = field.cars[ambulanceId(field)]!;
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
    const { x, z } = car.group.position;
    // He stands by it, so it is not put away unseen.
    field.cars[0]!.stand(x + 9, z + 9, 0);
    car.stand(x, z, car.yaw + Math.PI / 2);
    runSeconds(field, traffic, clock, 5);
    isOut = false;
    runSeconds(field, traffic, clock, 60);
    expect(hypot2(car.group.position.x - x, car.group.position.z - z), "from where it stood a minute on (m)").toBeGreaterThan(20);
  });

  it("when it is called to any curb of the city with no free space within 15 m, then it comes nearer than that", () => {
    const curbs = fullCurbs(ambulanceWorld().traffic, 15);
    expect(curbs.length, "control: such curbs").toBeGreaterThan(10);
    const far = curbs.filter((scene) => {
      const { field, traffic, clock } = ambulanceWorld();
      traffic.callAmbulance(scene.x, scene.z, clock.seconds);
      runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
      const { x, z } = field.cars[ambulanceId(field)]!.group.position;
      return hypot2(x - scene.x, z - scene.z) > 13;
    });
    expect(far.map((scene) => `${scene.x} ${scene.z}`).join(), "curbs it stays far from").toBe("");
  });

  it("when a call comes while the last ambulance is still on its way back, then it waits and is answered", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const loaded: number[] = [];
    traffic.onAmbulanceLoaded((victim) => loaded.push(victim));
    traffic.callAmbulance(SCENE.x, SCENE.z, 0, 11);
    const id = ambulanceId(field);
    runUntil({ field, traffic, clock }, () => loaded.length === 1);
    const car = field.cars[id]!;
    field.cars[0]!.stand(car.group.position.x + 6, car.group.position.z, 0);
    runUntil({ field, traffic, clock }, () => {
      field.cars[0]!.stand(car.group.position.x + 6, car.group.position.z + 6, 0);
      return traffic.ambulanceState() === AMBULANCE.idle;
    });
    expect(car.stored, "control: in his sight it is not put away yet").toBe(false);
    expect(traffic.callAmbulance(SECOND_SCENE.x, SECOND_SCENE.z, clock.seconds, 22), "the call is taken").toBe(true);
    const looked = vi.spyOn(traffic["ambulance"]["fleet"], "haltOnWay");
    let looks = 0;
    for (let step = 0; step < 5 / STEP_SECONDS; step++) {
      field.cars[0]!.stand(car.group.position.x + 6, car.group.position.z + 6, 0);
      looked.mockClear();
      stepField(field, traffic, clock);
      if (looked.mock.calls.length > 0) looks++;
    }
    looked.mockRestore();
    expect(car.stored, "control: it is still not put away 5 s on").toBe(false);
    expect(looks, "steps of those 5 s in which it looked for a way").toBeGreaterThan(0);
    expect(looks, "steps of those 5 s in which it looked for a way").toBeLessThanOrEqual(6);
    field.cars[0]!.stand(FAR, FAR, 0);
    runUntil({ field, traffic, clock }, () => loaded.length === 2);
    expect(loaded[1], "whom it came for").toBe(22);
  });

  it("when the pool has no ambulance, then a call is refused", () => {
    const none = makeTraffic(quietField(), { movers: 3, kerb: 0, patrol: 1, ambulance: 0 });
    expect(none.callAmbulance(SCENE.x, SCENE.z, 0), "a pool with no ambulance").toBe(false);
  });

  it("when a second call comes while the ambulance is out, then it waits its turn: the ambulance goes to it after the first has been loaded and left, and the medics' scene follows the call it is out on", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const loaded: number[] = [];
    traffic.onAmbulanceLoaded((victim) => loaded.push(victim));
    expect(traffic.callAmbulance(SCENE.x, SCENE.z, 0, 11), "first").toBe(true);
    expect(traffic.callAmbulance(SECOND_SCENE.x, SECOND_SCENE.z, 0, 22), "second while one is out: queued").toBe(true);
    const scene = { x: 0, z: 0 };
    expect(traffic.ambulanceScene(scene), "the first call's scene").toBe(true);
    expect(scene.x, "x of the call it is out on").toBe(SCENE.x);
    runUntil({ field, traffic, clock }, () => loaded.length === 1);
    expect(loaded.length, "the first call was loaded").toBe(1);
    expect(loaded[0], "its victim").toBe(11);
    runUntil({ field, traffic, clock }, () => loaded.length === 2);
    expect(loaded[1], "then the second call's victim").toBe(22);
    expect(traffic.ambulanceScene(scene), "out on the second call").toBe(true);
    expect(scene.x, "its scene").toBe(SECOND_SCENE.x);
  });

  it("when players call while it is out and as many of the city's calls wait as may, then it finishes the one it is out on, comes to the players' next in their order, and then to the city's in theirs", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const loaded: number[] = [];
    traffic.onAmbulanceLoaded((victim) => loaded.push(victim));
    traffic.callAmbulance(SCENE.x, SCENE.z, 0, 1);
    for (let waiting = 0; waiting < AMBULANCE_QUEUE; waiting++) traffic.callAmbulance(SCENE.x, SCENE.z, 0, 10 + waiting);
    expect(traffic.callAmbulance(SECOND_SCENE.x, SECOND_SCENE.z, 0, 77, true), "a player's call is taken").toBe(true);
    expect(traffic.callAmbulance(SECOND_SCENE.x, SECOND_SCENE.z, 0, 78, true), "and another player's").toBe(true);
    expect(traffic.callAmbulance(SCENE.x, SCENE.z, 0, 99), "one more of the city's").toBe(false);
    for (let done = 1; done <= 7; done++) runUntil({ field, traffic, clock }, () => loaded.length === done);
    expect(loaded.join(), "whom it came for").toBe("1,77,78,10,11,12,13");
  });

  it("when more calls wait than the queue holds, then the one past it is refused", () => {
    const { traffic } = ambulanceWorld();
    expect(traffic.callAmbulance(SCENE.x, SCENE.z, 0), "the one it goes to").toBe(true);
    for (let waiting = 0; waiting < AMBULANCE_QUEUE; waiting++) expect(traffic.callAmbulance(SCENE.x + 10 + waiting, SCENE.z, 0), `waiting call ${waiting}`).toBe(true);
    expect(traffic.callAmbulance(SCENE.x + 50, SCENE.z, 0), "past the queue").toBe(false);
  });

  it("when the ambulance has loaded, then the victim is told once, at the end of the loading time and not before", () => {
    const { field, traffic, clock } = ambulanceWorld();
    const told: number[] = [];
    traffic.onAmbulanceLoaded((victim) => told.push(victim));
    traffic.callAmbulance(SCENE.x, SCENE.z, 0, 7);
    runUntil({ field, traffic, clock }, () => traffic.ambulanceState() === AMBULANCE.loading);
    const arrived = clock.seconds;
    runSeconds(field, traffic, clock, AMBULANCE_LOAD_SECONDS - 3);
    expect(told.length, "not told while loading").toBe(0);
    runSeconds(field, traffic, clock, 5);
    expect(told.length, "told once at the end").toBe(1);
    expect(told[0], "of the victim").toBe(7);
    expect(clock.seconds - arrived, "after the loading time").toBeGreaterThanOrEqual(AMBULANCE_LOAD_SECONDS);
  });

  it("when a patrol is leased, then it gets the cruiser and never the ambulance", () => {
    const { field, traffic } = ambulanceWorld();
    const patrol = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    expect(patrol.index, "the last mover slot").toBe(field.cars.length - 1 - 0);
    expect(field.colours[patrol.index], "no white paint").not.toBe(AMBULANCE_COLOUR);
  });
});

/** The space resident `resident`'s car stands in (from its pose), -1 when it stands in none. */
function residentSpace(traffic: OpenWorldTraffic, resident: number): number {
  const pose: ResidentCarPose = { x: 0, z: 0, yaw: 0, groundY: 0, bodyStyle: "sedan" };
  if (!traffic.carPoseOf(resident, pose)) return -1;
  const spots = traffic.parkingSpots;
  for (let spot = 0; spot < spots.count; spot++) if (hypot2(spots.x[spot]! - pose.x, spots.z[spot]! - pose.z) < 0.01) return spot;
  return -1;
}

/** A sight field in which every space is seen: nothing may be rebuilt there. */
class SeenSight extends ProximitySight {
  override observe(): boolean {
    return true;
  }
}

describe("given the player takes a resident's kerb car on foot", () => {
  const OWNER = Array.from({ length: 64 }, (_, number) => number).find((number) => residentBody(number) === "hatchback" || residentBody(number) === "wagon") ?? 0;

  function takenWorld(): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock; id: number; spot: number } {
    const field = new FakeField();
    const feed = emptyFeed(8);
    feed.parked.count = 1;
    feed.parked.resident[0] = OWNER;
    feed.parked.place[0] = 0;
    const traffic = makeTraffic(field, { movers: 2, kerb: 4 }, feed, [homeAt(HOME.x, HOME.z)]);
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 3);
    const spot = residentSpace(traffic, OWNER);
    const id = field.cars.findIndex((car, index) => index > 0 && !car.stored && hypot2(car.group.position.x - traffic.parkingSpots.x[spot]!, car.group.position.z - traffic.parkingSpots.z[spot]!) < 1);
    expect(id, "his car stands at his space").toBeGreaterThan(0);
    expect(traffic.isEmptyCar(id), "an empty kerb car").toBe(true);
    return { field, traffic, clock, id, spot };
  }

  it("when he takes it, then its owner has no car (none is claimed for him again), the space is free and the car stays where it is, no longer traffic's", () => {
    const { field, traffic, clock, id, spot } = takenWorld();
    expect(traffic.takeCar(id), "the owner").toBe(OWNER);
    runSeconds(field, traffic, clock, 20);
    const pose: ResidentCarPose = { x: 0, z: 0, yaw: 0, groundY: 0, bodyStyle: "sedan" };
    expect(traffic.carPoseOf(OWNER, pose), "the owner has no car at a space").toBe(false);
    expect(traffic.claimedSpots[spot], "his space is free").toBe(0);
    expect(field.cars[id]!.stored, "the car was not put away").toBe(false);
    expect(traffic.owns(id), "it is not traffic's").toBe(false);
  });

  // mutation: sed -i 's/^    if (owner !== NO_RESIDENT \&\& residentSpot\[owner\] === CARLESS) residentSpot\[owner\] = -1;$//' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when somebody on the run drives off in it instead, then she is at its wheel and it is still the owner's, who has none until it was left and nobody saw it go", () => {
    const THIEF = OWNER + 1;
    const { field, traffic, clock, id, spot } = takenWorld();
    const { x, z } = traffic.parkingSpots;
    expect(traffic.carToTake(THIEF, x[spot]! + 2, z[spot]!, false, () => true), "the car she goes for").toBe(id);
    const now = traffic.stealCar(id, THIEF);
    expect([traffic.residentOf(now), traffic.occupantAt(now, SEAT_DRIVER), traffic.cityOwnerOf(now)].join(), "driven by, at the wheel, whose").toBe([THIEF, THIEF, OWNER].join());
    runSeconds(field, traffic, clock, 20);
    const car = field.cars[now]!.group.position;
    expect(hypot2(car.x - x[spot]!, car.z - z[spot]!), "how far she got in twenty seconds (m)").toBeGreaterThan(20);
    const pose: ResidentCarPose = { x: 0, z: 0, yaw: 0, groundY: 0, bodyStyle: "sedan" };
    expect(traffic.carPoseOf(OWNER, pose), "the owner has a car meanwhile").toBe(false);
    traffic.abandon(now);
    expect([traffic.isEmptyCar(now), traffic.isLeftBehind(now)], "empty, left behind").toEqual([true, true]);
    field.cars[0]!.stand(car.x + 3 * KERB_KEEP, car.z, 0);
    runSeconds(field, traffic, clock, 30);
    expect(traffic.carPoseOf(OWNER, pose), "the owner has his car again").toBe(true);
  });

  // mutation: sed -i 's/(id === own ? OWN_CAR_NEAR : Math.min(CAR_NEAR, bestCost))/Math.min(CAR_NEAR, bestCost)/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when its owner is on the run and a stranger's car stands nearer to her, then she goes for her own", () => {
    const { field, traffic, id, spot } = takenWorld();
    const x = traffic.parkingSpots.x[spot]! + 10;
    const z = traffic.parkingSpots.z[spot]!;
    const strangers = field.cars.findIndex((_, index) => index !== id && traffic.canTake(index, false));
    expect(strangers, "control: a stranger's car, tried before hers").toBeLessThan(id);
    field.cars[strangers]!.stand(x + 3, z, 0);
    expect(traffic.carToTake(OWNER + 1, x, z, false, () => true), "control: anyone else takes the nearer").toBe(strangers);
    expect(traffic.carToTake(OWNER, x, z, false, () => true)).toBe(id);
  });

  // mutation: sed -i 's/ || heldByHuman(this.context, id) || this.isOnDuty(id) || ports.roped(id)/ || ports.roped(id)/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when a player has it, rides in it or has left it, or a car is the police's, then nobody on the run can have it", () => {
    const { field, traffic, id } = takenWorld();
    expect(traffic.canTake(id, true), "control: a resident's car at the kerb").toBe(true);
    field.ridden.add(id);
    expect(traffic.canTake(id, true), "a player rides in it").toBe(false);
    field.ridden.clear();
    traffic.takeCar(id);
    expect(traffic.canTake(id, true), "a player took it and left it standing").toBe(false);
    const police = new FakeField();
    const patrolled = makeTraffic(police, { movers: 3, kerb: 0, patrol: 1 });
    runSeconds(police, patrolled, new Clock(), 1);
    const cruiser = patrolled.spawnDrivenCar(-1, patrolled.nearestSpot(HOME.x, HOME.z), patrolled.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    expect(patrolled.canTake(cruiser.index, true), "a police car, standing").toBe(false);
  });

  it("when it is taken and left, then it stays an empty car anyone may take, and a car on a trip is no such car", () => {
    const { field, traffic, clock, id } = takenWorld();
    traffic.takeCar(id);
    runSeconds(field, traffic, clock, 5);
    expect(traffic.isEmptyCar(id), "the car he left").toBe(true);
    const trip = traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z + 40), traffic.nearestSpot(WORK.x, WORK.z))!;
    expect(traffic.isEmptyCar(trip.index), "a car on a trip has its driver").toBe(false);
  });
});

describe("given residents whose cars show at the kerb and drive off, over a minute", () => {
  const BODIES_ASKED = 4;
  /** One resident for each everyday body. */
  const residents = EVERYDAY_BODIES.map((body) => Array.from({ length: 200 }, (_, number) => number).find((number) => residentBody(number) === body) ?? 0);

  function parkedFeed(count: number): ReturnType<typeof emptyFeed> {
    const feed = emptyFeed(8);
    feed.parked.count = count;
    for (let index = 0; index < count; index++) {
      feed.parked.resident[index] = residents[index]!;
      feed.parked.place[index] = 0;
    }
    return feed;
  }

  it("when a car of each body is among the pool, then no car is rebuilt for a body: each resident gets a pool car that wears his", () => {
    const field = new FakeField();
    const feed = parkedFeed(BODIES_ASKED);
    const traffic = makeTraffic(field, { movers: 6, kerb: 6 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const base = field.rebuilt.length;
    field.cars[0]!.stand(KERB_HOME.x, KERB_HOME.z + 10, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 30);
    for (const resident of residents) {
      const from = residentSpace(traffic, resident);
      expect(from, `resident ${resident}'s space`).toBeGreaterThanOrEqual(0);
      expect(traffic.spawnDrivenCar(resident, from, traffic.nearestSpot(WORK.x, WORK.z)), `resident ${resident} drives off`).not.toBeNull();
    }
    runSeconds(field, traffic, clock, 30);
    expect(field.rebuilt.length - base, "cars rebuilt for a body").toBe(0);
  });

  it("when the spare cars of the pool wear other bodies and one of his stands for good at a space no eye sees, then that one becomes his car and none is rebuilt", () => {
    const field = new FakeField();
    const feed = parkedFeed(0);
    const traffic = makeTraffic(field, { movers: 0, kerb: 24 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    field.cars[0]!.stand(KERB_HOME.x, KERB_HOME.z + 30, 0);
    const clock = new Clock();
    // Two cars are stood a pass, four passes a second: most of the pool is still spare, now and as his car is stood.
    runSeconds(field, traffic, clock, 1);
    const pool = field.cars.slice(1);
    const spare = pool.filter((car) => car.stored);
    expect(spare.length, "control: spare cars").toBeGreaterThan(0);
    expect(spare.length, "control: cars standing").toBeLessThan(pool.length);
    const [resident] = residents;
    const his = residentBody(resident!);
    for (const car of pool) car.style = { id: car.stored ? "coupe" : his };
    const base = field.rebuilt.length;
    feed.parked.resident[0] = resident!;
    feed.parked.place[0] = 0;
    feed.parked.count = 1;
    runSeconds(field, traffic, clock, 1);
    const spot = residentSpace(traffic, resident!);
    expect(spot, "his space").toBeGreaterThanOrEqual(0);
    const { x, z } = traffic.parkingSpots;
    const stands = pool.find((car) => !car.stored && hypot2(car.group.position.x - x[spot]!, car.group.position.z - z[spot]!) < 1);
    expect(stands?.style.id, "the body of the car at his space").toBe(his);
    expect(field.rebuilt.length - base, "cars rebuilt").toBe(0);
  });

  it("when no pool car wears his body and no eye sees his space, then his car stands there as it is: none is rebuilt once traffic runs", () => {
    const field = new FakeField();
    const feed = parkedFeed(1);
    const traffic = makeTraffic(field, { movers: 2, kerb: 4 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    for (const car of field.cars.slice(1)) car.style = { id: "coupe" };
    const base = field.rebuilt.length;
    field.cars[0]!.stand(KERB_HOME.x, KERB_HOME.z + 40, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 3);
    const from = residentSpace(traffic, residents[0]!);
    expect(from, "his car has a space").toBeGreaterThanOrEqual(0);
    expect(traffic.counts().kerb, "kerb cars stand").toBeGreaterThan(0);
    expect(traffic.spawnDrivenCar(residents[0]!, from, traffic.nearestSpot(WORK.x, WORK.z)), "he drives off").not.toBeNull();
    runSeconds(field, traffic, clock, 1);
    expect(field.rebuilt.length - base, "cars rebuilt").toBe(0);
  });

  it("when no pool car wears his body and every space is seen, then his car stands there as it is: nothing is rebuilt where an eye is", () => {
    const field = new FakeField();
    const feed = emptyFeed(8);
    const mismatched = Array.from({ length: 200 }, (_, number) => number).find((number) => residentBody(number) === "pickup" || residentBody(number) === "sedan") ?? 0;
    feed.parked.count = 1;
    feed.parked.resident[0] = mismatched;
    feed.parked.place[0] = 0;
    const traffic = new OpenWorldTraffic([homeAt(HOME.x, HOME.z)], field.ports, new SeenSight(field.ports), { movers: 0, kerb: 2, patrol: 0, ambulance: 0, service: 0 }, feed);
    const base = field.rebuilt.length;
    field.cars[0]!.stand(HOME.x, HOME.z + 10, 0);
    runSeconds(field, traffic, new Clock(), 3);
    expect(residentSpace(traffic, mismatched), "his car has a space").toBeGreaterThanOrEqual(0);
    expect(traffic.counts().kerb, "kerb cars stand").toBeGreaterThan(0);
    expect(field.rebuilt.length - base, "cars rebuilt in view").toBe(0);
  });
});

describe("given a resident's car leased for a drive whose rider is due at the far end at a set second", () => {
  const FAR_AWAY = { x: 140, z: 90 };
  const DUE_SECONDS = 20;

  /** An eye on everything within 10 m of (x, z), and on nothing else. */
  class SpotSight extends ProximitySight {
    x = 0;
    z = 0;
    override observe(_id = 0, x = 0, z = 0): boolean {
      return hypot2(x - this.x, z - this.z) < 10;
    }
  }

  it("when somebody has its space in view at that second though not the car, then the car does not appear there: it drives on and parks, with no jump on the way", () => {
    const field = new FakeField();
    field.cars[0]!.stand(FAR, FAR, 0);
    const sight = new SpotSight(field.ports);
    const traffic = new OpenWorldTraffic([], field.ports, sight, { movers: 3, kerb: 0, patrol: 0, ambulance: 0, service: 0 }, null);
    const to = traffic.nearestSpot(WORK.x, WORK.z);
    sight.x = traffic.parkingSpots.x[to]!;
    sight.z = traffic.parkingSpots.z[to]!;
    const car = traffic.spawnDrivenCar(7, traffic.nearestSpot(HOME.x, HOME.z), to, { dueSeconds: DUE_SECONDS })!;
    const clock = new Clock();
    runSeconds(field, traffic, clock, DUE_SECONDS + 1);
    expect(car.arrived, "it appeared before somebody's eyes").toBe(false);
    const at = field.cars[car.index]!.group.position;
    let farthest = 0;
    for (let waited = 0; waited < 10 * MOST_SECONDS && !car.arrived; waited++) {
      const { x, z } = at;
      runSeconds(field, traffic, clock, 0.1);
      farthest = Math.max(farthest, hypot2(at.x - x, at.z - z));
    }
    expect(car.arrived, "it got there").toBe(true);
    expect(farthest, "the farthest it went in a tenth of a second (m)").toBeLessThan(3);
  });

  function dueCar(playerAt: { x: number; z: number }): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock; car: DrivenCar; to: number } {
    const field = new FakeField();
    field.cars[0]!.stand(playerAt.x, playerAt.z, 0);
    const traffic = makeTraffic(field, { movers: 3, kerb: 0 });
    const to = traffic.nearestSpot(WORK.x, WORK.z);
    const car = traffic.spawnDrivenCar(7, traffic.nearestSpot(HOME.x, HOME.z), to, { dueSeconds: DUE_SECONDS })!;
    expect(car, "a car was leased").not.toBeNull();
    return { field, traffic, clock: new Clock(), car, to };
  }

  it("when the rider's second comes with the car still on the road and no one near it, then the car stands in its space, parked and still", () => {
    const { field, traffic, clock, car, to } = dueCar({ x: FAR, z: FAR });
    runSeconds(field, traffic, clock, DUE_SECONDS + 1);
    const spots = traffic.parkingSpots;
    const at = field.cars[car.index]!.group.position;
    expect(car.arrived, "arrived").toBe(true);
    expect(hypot2(at.x - spots.x[to]!, at.z - spots.z[to]!), "the car's distance from its space's middle").toBeLessThan(0.01);
    expect(field.cars[car.index]!.speed, "standing").toBeLessThan(0.01);
  });

  it("when a cable is on it at that second, then the car is not put in its space (it dragged what it was tied to across the city)", () => {
    const { field, traffic, clock, car } = dueCar({ x: FAR, z: FAR });
    field.roped.add(car.index);
    runSeconds(field, traffic, clock, DUE_SECONDS + 1);
    expect(car.arrived, "stood in its space").toBe(false);
  });

  it("when his own thing stands in its space at that second, then the car is not put in it, and is once that is gone", () => {
    const { field, traffic, clock, car } = dueCar({ x: FAR, z: FAR });
    traffic.haltFor(7);
    runSeconds(field, traffic, clock, DUE_SECONDS + 1);
    expect(car.arrived, "stood in its space").toBe(false);
    traffic.haltFor(-1);
    runSeconds(field, traffic, clock, 1);
    expect(car.arrived, "control: it is put there otherwise").toBe(true);
  });

  it("when a player's car stands in its space at that second, then the car is not put in it", () => {
    const { field, traffic, clock, car, to } = dueCar({ x: FAR, z: FAR });
    const spots = traffic.parkingSpots;
    field.cars[0]!.stand(spots.x[to]!, spots.z[to]!, spots.yaw[to]!);
    runSeconds(field, traffic, clock, DUE_SECONDS + 1);
    expect(car.arrived, "stood in its space").toBe(false);
  });

  // mutation: sed -i 's/ \&\& this.unseenAndFar(slot, car) \&\& !spotBlocked(this.context, this.spot\[slot\]!, id)) this.standInSpace(slot);/ \&\& !spotBlocked(this.context, this.spot[slot]!, id)) this.standInSpace(slot);/' src/game/ai/openworld-traffic/mover-fleet.ts
  it("when a player's car is near it at that second, then the car is not moved: it drives on and parks when it gets there", () => {
    const { field, traffic, clock, car } = dueCar(FAR_AWAY);
    runSeconds(field, traffic, clock, DUE_SECONDS - 1);
    const { x, z } = field.cars[car.index]!.group.position;
    expect(car.arrived, "control: on the road the second before").toBe(false);
    field.cars[0]!.stand(x - 30, z, Math.PI / 2);
    runSeconds(field, traffic, clock, 2);
    expect(car.arrived, "still on the road at the second").toBe(false);
  });
});

describe("given a car that comes to its space with a car parked in the one behind it or in the one before that", () => {
  /**
   * `stays`: the other is a car that stands for good, in the real city there only once a player is near, so nobody knows of it as the trip is planned. `person`: somebody stands on the sidewalk by the
   * space's front end, a metre in from the kerb. `hit`: something runs into the car as it shuffles.
   */
  type Beside = { stays?: boolean; person?: boolean; hit?: boolean };

  /** How it stands once parked (rad off its space's line), how near it came to the other on the way in (m, below 0: into it), that one `spaces` behind it, and whether it was hit. */
  function pulledIn(spaces: number, { stays = false, person = false, hit = false }: Beside = {}): { turned: number; clear: number; crashed: boolean } {
    const field = quietField();
    const other = new KinematicCar();
    field.cars.push(other);
    field.seats.add(1);
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const { parkingSpots: spots } = traffic;
    const nextToOneThatStays = spots.stays.findIndex((stay, at) => stay === 1 && spots.stays[at + 1] === 0 && hypot2(spots.x[at]! - spots.x[at + 1]!, spots.z[at]! - spots.z[at + 1]!) < 9) + 1;
    const spot = stays ? nextToOneThatStays : traffic.nearestSpot(WORK.x, WORK.z);
    const behind = spot - spaces;
    other.stand(spots.x[behind]!, spots.z[behind]!, spots.yaw[behind]!);
    if (!stays) traffic.claimedSpots[behind] = 1;
    if (person) {
      const dirX = detSin(spots.yaw[spot]!);
      const dirZ = detCos(spots.yaw[spot]!);
      traffic.setWalkers(peopleAt(Float32Array.of(spots.x[spot]! + 2.5 * dirX - 2.2 * dirZ), Float32Array.of(spots.z[spot]! + 2.5 * dirZ + 2.2 * dirX)));
    }
    const handle = traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z), spot)!;
    const car = field.cars[handle.index]!;
    let clear = Infinity;
    runSeconds(field, traffic, new Clock(), 200, () => {
      if (handle.arrived) return;
      if (hit && traffic["movers"]["driver"]["stroke"][handle.index] !== 0) car.crashed = true;
      const snap = car.snapshot(handle.index);
      clear = Math.min(clear, cornerGap(snap, other.snapshot(0)), cornerGap(other.snapshot(0), snap));
    });
    expect(handle.arrived, `control: it parked, the other ${spaces} behind`).toBe(true);
    return { turned: Math.abs(wrapPi(car.yaw - spots.yaw[spot]!)), clear, crashed: car.crashed };
  }

  it("when the space behind is free, then it stands along the kerb and touched nobody (every car stood 26 degrees off its space)", () => {
    const { turned, clear } = pulledIn(2);
    expect(turned, "rad off its space's line").toBeLessThan(0.15);
    expect(clear, "metres to the other").toBeGreaterThan(0.3);
  });

  // mutation: in traffic-driver.ts `think`, leave out the call of `straighten`
  it("when a car stands in the space behind, then it swings in wide of that one's corner and shuffles ahead and back until it stands along the kerb too (it stayed slantwise, its nose over the kerb)", () => {
    const { turned, clear } = pulledIn(1);
    expect(clear, "metres into the other's corner").toBeGreaterThan(-0.3);
    expect(turned, "rad off its space's line").toBeLessThan(0.06);
  });

  // mutation: in trip-route.ts `emitPullIn`, `const isStayBehind = false;`
  it("when the car that stands for good in the space behind is not there yet as the trip is planned, then it swings in wide of that one's corner all the same (it drove 0.9 m into it before the player's eyes)", () => {
    const { turned, clear } = pulledIn(1, { stays: true });
    expect(clear, "metres into the other's corner").toBeGreaterThan(-0.3);
    expect(turned, "rad off its space's line").toBeLessThan(0.06);
  });

  // mutation: in traffic-driver.ts `straighten`, `const yaw = way > 0 ? self.yaw : self.yaw + Math.PI;` and LINE_W for PERSON_REACH
  it("when somebody stands on the sidewalk by its nose, then it straightens up all the same (it waited 14 s for him and stayed 22 degrees off)", () => {
    expect(pulledIn(1, { person: true }).turned, "rad off its space's line").toBeLessThan(0.06);
  });

  // mutation: in traffic-driver.ts `think`, leave out `this.stroke[id] = 0;` for a crashed car
  it("when something runs into it as it shuffles, then it stays as it stands and counts as parked (it was towed away in view a minute and a half later)", () => {
    expect(pulledIn(1, { hit: true }).crashed, "control: it was hit, and it parked").toBe(true);
  });

  it("when a mover picks where to go, then it picks no space with a car behind it", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 12, kerb: 0 });
    const clock = new Clock();
    const tight = traffic["movers"]["planner"];
    const picked = new Set<number>();
    runSeconds(field, traffic, clock, 300, () => {
      for (let slot = 0; slot < 12; slot++) picked.add(traffic["movers"]["spot"][slot]!);
    });
    expect(picked.size, "control: spaces picked").toBeGreaterThan(20);
    for (let slot = 0; slot < 12; slot++) expect(tight.isTight(traffic["movers"]["spot"][slot]!), `mover ${slot}'s space has a car behind it`).toBe(false);
  });
});

describe("given a car told to leave its kerb space while the player's car drives down the street", () => {
  /** The player's car starts `from` m along the street from the space, at `speed` m/s that way, `offLane` m past the lane's line. `every`: two cars take turns, one passing each `every` s, so the next is on its way as one passes. `crooked`: the car in the space stands turned by this much (rad). */
  type Approach = { from: number; speed: number; offLane?: number; every?: number; siren?: boolean; crooked?: number };

  /** `left`: the second the car is out of its space, Infinity when it still stands there after `seconds`; `held`: whether the space is held then. */
  function told({ from, speed, offLane = 0, every = Infinity, siren = false, crooked = 0 }: Approach, seconds = 10): { left: number; held: boolean } {
    const field = quietField();
    if (every !== Infinity) {
      field.cars.push(new KinematicCar());
      field.seats.add(1);
    }
    const players = field.cars.slice();
    const traffic = makeTraffic(field, { movers: 2, kerb: 0, patrol: 1 });
    const clock = new Clock();
    const { parkingSpots: spots } = traffic;
    const { network } = traffic["context"];
    const spot = traffic.nearestSpot(HOME.x, HOME.z);
    const dirX = detSin(spots.yaw[spot]!);
    const dirZ = detCos(spots.yaw[spot]!);
    const across = network.parkingOffset - network.laneOffset + offLane;
    const approach = (): void => {
      for (const [turn, player] of players.entries()) {
        const along = from + speed * (every === Infinity ? clock.seconds : (clock.seconds + turn * every) % (2 * every));
        player.stand(spots.x[spot]! + dirX * along + dirZ * across, spots.z[spot]! + dirZ * along - dirX * across, spots.yaw[spot]!);
        player.velocity.x = dirX * speed;
        player.velocity.z = dirZ * speed;
      }
    };
    approach();
    const leased = traffic.spawnDrivenCar(-1, spot, traffic.nearestSpot(WORK.x, WORK.z), { urgent: siren });
    must(leased, "a car was leased");
    leased.onCall = siren;
    const car = field.cars[leased.index]!;
    car.yaw += crooked;
    let left = Infinity;
    runSeconds(field, traffic, clock, seconds, () => {
      approach();
      if (left === Infinity && hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!) > 0.1) left = clock.seconds;
    });
    return { left, held: traffic.claimedSpots[spot] === 1 };
  }

  it("when the player comes up its lane at 20 m/s from 80 m behind, then it waits until he is past; at 10 m/s there is time, and it goes at once", () => {
    const { left } = told({ from: -80, speed: 20 });
    expect(left, "at 20 m/s: he passes at 4 s").toBeGreaterThan(4);
    expect(left, "it goes once he is past").toBeLessThan(6);
    expect(told({ from: -80, speed: 10 }).left, "at 10 m/s").toBeLessThan(1);
  });

  it("when the player comes the other way on the street's centre line, then it waits until he is past; in his own lane he holds nobody up", () => {
    const { laneOffset } = makeTraffic(quietField(), { movers: 0, kerb: 0 })["context"].network;
    const { left } = told({ from: 80, speed: -20, offLane: laneOffset });
    expect(left, "on the centre line: he passes at 4 s").toBeGreaterThan(4);
    expect(left, "it goes once he is past").toBeLessThan(6);
    expect(told({ from: 80, speed: -20, offLane: 2 * laneOffset }).left, "in the oncoming lane").toBeLessThan(1);
  });

  it("when it stands crooked in its space and the player comes up its lane at 20 m/s, then it waits until he is past all the same", () => {
    expect(told({ from: -80, speed: 20, crooked: 0.6 }).left, "he passes at 4 s").toBeGreaterThan(4);
  });

  it("when a car drives slowly away from beside its space, then it waits until that one is a car's gap ahead", () => {
    const { left } = told({ from: 1, speed: 4 });
    expect(left, "the other is 7 m on after 1.5 s").toBeGreaterThan(1.4);
    expect(left, "it goes then").toBeLessThan(3);
  });

  it("when a car going its way comes up in the oncoming lane, passing somebody, then it waits until that one is past, since it is coming back into the lane", () => {
    const { laneOffset } = makeTraffic(quietField(), { movers: 0, kerb: 0 })["context"].network;
    const { left } = told({ from: -25, speed: 5, offLane: 2 * laneOffset });
    expect(left, "it passes at 5 s").toBeGreaterThan(5);
    expect(left, "it goes once that one is past").toBeLessThan(7);
  });

  it("when a car stands held up in the lane 9 m behind it, then it leaves that one the room to start for a while and only then goes", () => {
    const { left } = told({ from: -9, speed: 0 }, 30);
    expect(left, "seconds it waited").toBeGreaterThan(15);
    expect(left, "it went").toBeLessThan(25);
  });

  it("when a car stands close up behind it, waiting for it to be gone, then it goes after a while all the same (the two waited for each other for good); one beside it holds it as long as it stands there", () => {
    const { left } = told({ from: -5, speed: 0 }, 30);
    expect(left, "seconds it waited").toBeGreaterThan(15);
    expect(left, "it went").toBeLessThan(25);
    expect(told({ from: -2, speed: 0 }, 30).left, "one beside it").toBe(Infinity);
  });

  it("when cars come one after another with 2 s between them, then it waits 20 s for a longer gap and then takes one of those; with 0.7 s between them it takes none", () => {
    const { left } = told({ from: -100, speed: 20, every: 2.5 }, 30);
    expect(left, "it waited for a longer gap").toBeGreaterThan(20);
    expect(left, "it took a gap of over 1.5 s").toBeLessThan(24);
    expect(told({ from: -40, speed: 20, every: 1 }, 30).left, "no gap long enough").toBe(Infinity);
  });

  it("when its siren is on, then it goes at once whoever comes", () => {
    expect(told({ from: -80, speed: 20, siren: true }).left).toBeLessThan(1);
  });

  it("when the player stands at a red in the lane beside its space, level with it or 5 m behind or ahead, then it stays; 12 m behind him or ahead it goes", () => {
    for (const from of [-5, 0, 5]) expect(told({ from, speed: 0 }).left, `he stands ${from} m along`).toBe(Infinity);
    for (const from of [-12, 12]) expect(told({ from, speed: 0 }).left, `he stands ${from} m along`).toBeLessThan(1);
  });

  it("when the player never leaves the lane beside its space, then after two minutes it still stands there, not towed, and holds its space; once it goes the space is free", () => {
    const beside = told({ from: 0, speed: 0 }, 120);
    expect(beside.left, "it stands in its space").toBe(Infinity);
    expect(beside.held, "the space it waits in is held").toBe(true);
    expect(told({ from: -80, speed: 10 }).held, "the space it left is held").toBe(false);
  });
});

describe("given residents whose cars stand at a place's kerb", () => {
  it("when two residents of one place have cars, then each holds a different one of the four empty spaces nearest its door, the one he is by number", () => {
    const field = quietField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const clock = new Clock();
    feed.parked.count = 2;
    feed.parked.resident[0] = 1;
    feed.parked.place[0] = 0;
    feed.parked.resident[1] = 2;
    feed.parked.place[1] = 0;
    runSeconds(field, traffic, clock, 1);
    const near = new Int32Array(KERB_CANDIDATES);
    const count = kerbSpotsNear(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, near);
    // The spaces beside the start formation are held for good (`maskedSpaces`): every held space is one of those or one of the two wanted.
    const masked = new Uint8Array(traffic.parkingSpots.count);
    maskSeatSpaces(traffic.parkingSpots, spawnSeats(openWorldGeometry(LAYOUT)), masked);
    const held = Array.from(traffic.claimedSpots.keys()).filter((spot) => traffic.claimedSpots[spot] === 1);
    const unmasked = held.filter((spot) => masked[spot] === 0);
    const wanted = [near[1 % count]!, near[2 % count]!].sort((a, b) => a - b);
    unmasked.sort((a, b) => a - b);
    expect(held.length, "spaces held: the two and the masked").toBe(2 + traffic.maskedSpaces);
    expect(unmasked.length, "spaces held that are not masked").toBe(2);
    expect(unmasked[0], "the lower space held").toBe(wanted[0]);
    expect(unmasked[1], "the higher space held").toBe(wanted[1]);
  });

  it("when a space is kept for a resident, then a neighbour whose pick it is gets another, he gets it once he is home, and one nobody claimed is free when it is kept no more", () => {
    const field = quietField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const clock = new Clock();
    // 1 and 5 both pick this one.
    const his = residentSpotAt(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, 1);
    expect(traffic.saveSpace(his, 1), "it is free").toBe(true);
    expect(traffic.saveSpace(his, 1), "asked again").toBe(true);
    feed.parked.count = 1;
    feed.parked.resident[0] = 5;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, clock, 1);
    expect(residentSpace(traffic, 5), "the neighbour has one").toBeGreaterThanOrEqual(0);
    expect(residentSpace(traffic, 5), "another than his").not.toBe(his);
    feed.parked.count = 2;
    feed.parked.resident[1] = 1;
    feed.parked.place[1] = 0;
    runSeconds(field, traffic, clock, 1);
    expect(residentSpace(traffic, 1), "he is home").toBe(his);
    traffic.saveSpace(-1, 1);
    expect(traffic.claimedSpots[his], "still his while he is home").toBe(1);
    const free = traffic.nearestSpot(KERB_HOME.x, KERB_HOME.z);
    traffic.saveSpace(free, 2);
    traffic.saveSpace(-1, 2);
    expect(traffic.claimedSpots[free], "one nobody claimed, kept no more").toBe(0);
  });

  it("when the space to be kept is a neighbour's, then with his car in it it is refused, and as a mere claim, as all are after a jump of the clock, it is kept and he gets another", () => {
    const field = quietField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const clock = new Clock();
    // 1 and 5 both pick this one.
    const his = residentSpotAt(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, 1);
    feed.parked.count = 1;
    feed.parked.resident[0] = 5;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, clock, 1);
    expect(residentSpace(traffic, 5), "control: the neighbour has claimed it").toBe(his);
    const { standing } = traffic["context"];
    standing[his] = STANDING.kerb;
    expect(traffic.saveSpace(his, 1), "his car in it").toBe(false);
    expect(residentSpace(traffic, 5), "it stays his").toBe(his);
    standing[his] = STANDING.none;
    expect(traffic.saveSpace(his, 1), "no car in it").toBe(true);
    const other = residentSpace(traffic, 5);
    expect(other, "the neighbour has one").toBeGreaterThanOrEqual(0);
    expect(other, "another").not.toBe(his);
    expect(traffic.claimedSpots[other], "and it is held for him").toBe(1);
  });

  it("when his own claim is on the space and no car stands there, then it counts as kept for him and the claim stays; with his car in it it does not", () => {
    const field = quietField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const his = residentSpotAt(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, 1);
    feed.parked.count = 1;
    feed.parked.resident[0] = 1;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, new Clock(), 1);
    expect(residentSpace(traffic, 1), "control: he has claimed it").toBe(his);
    const { standing } = traffic["context"];
    standing[his] = STANDING.none;
    expect(traffic.saveSpace(his, 1), "no car in it").toBe(true);
    expect(residentSpace(traffic, 1), "his claim").toBe(his);
    standing[his] = STANDING.kerb;
    expect(traffic.saveSpace(his, 1), "his car in it").toBe(false);
  });

  it("when a resident's own space is held by another's claim only as his fallback, then she gets her own space, as the brain draws her, and he moves on; a claim that is its holder's own pick is kept", () => {
    const field = quietField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
    const clock = new Clock();
    const near = new Int32Array(KERB_CANDIDATES);
    const count = kerbSpotsNear(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, near);
    expect(count, "control: four spaces by the door").toBe(4);
    // 1 and 5 both pick near[1]: 1 claims it first, 5 falls back to near[2], which is 2's own pick.
    feed.parked.count = 3;
    for (const [at, resident] of [1, 5, 2].entries()) {
      feed.parked.resident[at] = resident;
      feed.parked.place[at] = 0;
    }
    runSeconds(field, traffic, clock, 1);
    expect(residentSpace(traffic, 1), "1 keeps his own pick").toBe(near[1]);
    expect(residentSpace(traffic, 2), "2 has her own pick").toBe(near[2]);
    expect(residentSpace(traffic, 5), "5 moved on to the next free one").toBe(near[3]);
  });

  it("when a neighbour next door picks the space a resident holds as his own pick at his own door, then he keeps it: his claim is judged by his door, not hers", () => {
    const field = quietField();
    const probe = makeTraffic(field, { movers: 0, kerb: 0 });
    const spots = probe.parkingSpots;
    // A door a few metres along from his, and a neighbour there, whose pick is his own pick while his pick by her door is another space.
    let found: { holder: number; dx: number; dz: number; neighbour: number } | null = null;
    for (let holder = 0; holder < 8 && found === null; holder++) {
      const his = residentSpotAt(spots, KERB_HOME.x, KERB_HOME.z, holder);
      for (let step = 1; step <= 48 && found === null; step++) {
        const dx = (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 4) * 1.5 * (step % 4 < 2 ? 1 : 0);
        const dz = (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 4) * 1.5 * (step % 4 < 2 ? 0 : 1);
        if (residentSpotAt(spots, KERB_HOME.x + dx, KERB_HOME.z + dz, holder) === his) continue;
        for (let neighbour = 0; neighbour < 16 && found === null; neighbour++) if (neighbour !== holder && residentSpotAt(spots, KERB_HOME.x + dx, KERB_HOME.z + dz, neighbour) === his) found = { holder, dx, dz, neighbour };
      }
    }
    expect(found, "control: adjacent doors whose candidates are shifted").not.toBeNull();
    const feed = emptyFeed(8);
    const HOLDER = found!.holder;
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z), homeAt(KERB_HOME.x + found!.dx, KERB_HOME.z + found!.dz)]);
    const clock = new Clock();
    feed.parked.count = 1;
    feed.parked.resident[0] = HOLDER;
    feed.parked.place[0] = 0;
    runSeconds(field, traffic, clock, 1);
    const his = residentSpace(traffic, HOLDER);
    expect(his, "control: he holds his own pick").toBe(residentSpotAt(spots, KERB_HOME.x, KERB_HOME.z, HOLDER));
    feed.parked.count = 2;
    feed.parked.resident[1] = found!.neighbour;
    feed.parked.place[1] = 1;
    runSeconds(field, traffic, clock, 1);
    expect(residentSpace(traffic, HOLDER), "he keeps his own pick").toBe(his);
    expect(residentSpace(traffic, found!.neighbour), "she has another space").not.toBe(his);
  });
});

describe("given a patrol car on an urgent trip that is sent somewhere else on its way", () => {
  const ELSEWHERE = { x: -150, z: 80 };

  it("when it is redirected mid-trip, then it drives on along the streets from where it is and parks in the new space, which it holds; the old one is free again", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 2, kerb: 0, patrol: 1, ambulance: 0 });
    const clock = new Clock();
    const first = traffic.nearestSpot(WORK.x, WORK.z);
    const car = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), first, { urgent: true })!;
    runSeconds(field, traffic, clock, 6);
    expect(car.arrived, "still on its way when redirected").toBe(false);
    const next = traffic.nearestSpot(ELSEWHERE.x, ELSEWHERE.z);
    expect(traffic.redirect(car, next), "redirected").toBe(true);
    runUntil({ field, traffic, clock }, () => car.arrived);
    const spots = traffic.parkingSpots;
    const at = field.cars[car.index]!.group.position;
    expect(car.arrived, "arrived").toBe(true);
    expect(hypot2(at.x - spots.x[next]!, at.z - spots.z[next]!), "distance from the new space's middle").toBeLessThan(SPOT_REACH);
    expect(traffic.claimedSpots[next], "the new space is held").toBe(1);
    expect(traffic.claimedSpots[first], "the first space is free again").toBe(0);
  });

  it("when it is redirected to a space another car holds, then the redirect is refused and its trip stands", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 3, kerb: 0, patrol: 1, ambulance: 0 });
    const other = traffic.spawnDrivenCar(4, traffic.nearestSpot(HOME.x, HOME.z + 40), traffic.nearestSpot(ELSEWHERE.x, ELSEWHERE.z))!;
    expect(other, "a car leased").not.toBeNull();
    const held = traffic.claimedSpots.indexOf(1);
    expect(held, "the space the other car is going to").toBeGreaterThanOrEqual(0);
    const patrol = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    stepField(field, traffic, new Clock());
    expect(traffic.redirect(patrol, held)).toBe(false);
  });
});

describe("given the player's car crossing a junction's stop bar", () => {
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const junction = junctionIndex(network, 1, 1);
  const barX = network.junctionX[junction]! - network.stopBar;
  const laneZ = network.junctionZ[junction]! + network.laneOffset;
  const through = SIGNAL_PHASE.eastWestThrough;

  function timeWhere(red: boolean): number {
    for (let seconds = 0; seconds < CYCLE_SECONDS; seconds += 0.5) {
      const blocked = lightState(junction, through, seconds) === LIGHT.red && lightState(junction, through + 1, seconds) === LIGHT.red;
      const free = lightState(junction, through, seconds) === LIGHT.green;
      if (red ? blocked : free) return seconds;
    }
    throw new Error("no such instant");
  }

  /** The local player's car walked over x positions `route` along the east-west lane, the clock held at `seconds`; the runs the traffic reported. */
  function walk(route: readonly number[], seconds: number, isUnlit = false): { id: number; x: number }[] {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 });
    if (isUnlit) traffic.darken(() => true);
    const runs: { id: number; x: number }[] = [];
    traffic.onRedLightRun((id, x) => runs.push({ id, x }));
    const player = field.cars[0]!;
    for (const x of route) {
      player.stand(x, laneZ, Math.PI / 2);
      traffic.step(seconds, STEP_SECONDS);
    }
    return runs;
  }

  const crossing = [barX - 3, barX - 2.5, barX - 2, barX - 1.5, barX - 1, barX - 0.5, barX, barX + 0.5, barX + 1, barX + 2, barX + 3];

  it("when it crosses on red, then the red-light run is raised once, for the player's car", () => {
    const runs = walk(crossing, timeWhere(true));
    expect(runs.length).toBe(1);
    expect(runs[0]!.id).toBe(0);
    expect(Math.abs(runs[0]!.x - barX)).toBeLessThan(1);
  });

  it("when it crosses back and forth on red, then the run is still raised once", () => {
    const back = [...crossing].reverse();
    expect(walk([...crossing, ...back, ...crossing], timeWhere(true)).length).toBe(1);
  });

  it("when it crosses where the light would be red but has no power, then no run is raised", () => {
    expect(walk(crossing, timeWhere(true), true).length).toBe(0);
  });

  it("when it crosses on green, then no run is raised", () => {
    expect(walk(crossing, timeWhere(false)).length).toBe(0);
  });

  it("when traffic itself drives for minutes, then none of its cars runs a red light", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 8, kerb: 0 });
    const clock = new Clock();
    const runs: number[] = [];
    traffic.onRedLightRun((id) => runs.push(id));
    runSeconds(field, traffic, clock, 420);
    expect(traffic.counts().driving + runs.length, "cars drove at all").toBeGreaterThan(0);
    expect(runs, "cars that ran a red").toEqual([]);
  });
});

describe("given traffic that starts with a player already parked or on foot in a parking space", () => {
  /** A pool car standing in space `spot`, -1 for none. */
  function poolCarIn(field: FakeField, traffic: OpenWorldTraffic, spot: number): number {
    const { x, z } = traffic.parkingSpots;
    return field.cars.findIndex((car, id) => id > 0 && !car.stored && hypot2(car.group.position.x - x[spot]!, car.group.position.z - z[spot]!) < SPOT_REACH);
  }

  /** The nearest space to (x, z), and at least `beyond` m from it, where a car stands for good. */
  function stayingSpace(traffic: OpenWorldTraffic, x: number, z: number, beyond = 0): number {
    const spots = traffic.parkingSpots;
    const away = (spot: number): number => hypot2(spots.x[spot]! - x, spots.z[spot]! - z);
    let best = -1;
    for (let spot = 0; spot < spots.count; spot++) if (spots.stays[spot] === 1 && traffic.claimedSpots[spot] === 0 && away(spot) >= beyond && (best < 0 || away(spot) < away(best))) best = spot;
    return best;
  }

  /** The player's car stands in space `spot`. */
  function park(field: FakeField, traffic: OpenWorldTraffic, spot: number): void {
    const spots = traffic.parkingSpots;
    field.cars[0]!.stand(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!);
  }

  it("when his car is in a space where a car stands for good, then no kerb car is put in it, and others stand in the street", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 6 });
    const own = stayingSpace(traffic, KERB_HOME.x, KERB_HOME.z);
    park(field, traffic, own);
    runSeconds(field, traffic, new Clock(), 1);
    expect(poolCarIn(field, traffic, own), "a car put in his").toBe(-1);
    expect(traffic.counts().kerb, "kerb cars standing").toBeGreaterThan(0);
  });

  /** The kerb car standing 2 s after traffic starts in a space 12 m or more from the player's car, with a body on foot in that space or not. */
  function kerbCarOver(onFoot: boolean): number {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 12 });
    const own = stayingSpace(traffic, KERB_HOME.x, KERB_HOME.z);
    park(field, traffic, own);
    const { x, z } = traffic.parkingSpots;
    const other = stayingSpace(traffic, x[own]!, z[own]!, 12);
    if (onFoot) traffic.setWalkers(peopleAt(Float32Array.of(x[other]!), Float32Array.of(z[other]!)));
    runSeconds(field, traffic, new Clock(), 2);
    return poolCarIn(field, traffic, other);
  }

  it("when he is on foot in such a space, then no kerb car is put on him, though one stands there when he is not", () => {
    expect(kerbCarOver(false), "control: the space gets a car").toBeGreaterThan(0);
    expect(kerbCarOver(true), "a car put on him").toBe(-1);
  });

  it("when his car is in the space a car that drives would start from, then that car starts from another", () => {
    const free = quietField();
    const picked = makeTraffic(free, { movers: 1, kerb: 0 });
    runSeconds(free, picked, new Clock(), 0.5);
    const start = picked.parkingSpots.x.findIndex((_, spot) => poolCarIn(free, picked, spot) === 1);
    expect(start, "control: it starts from a space").toBeGreaterThanOrEqual(0);
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    park(field, traffic, start);
    runSeconds(field, traffic, new Clock(), 0.5);
    expect(field.cars[1]!.stored, "it is on the street").toBe(false);
    expect(poolCarIn(field, traffic, start), "a car put in his").toBe(-1);
  });

  it("when his car is in the space of a resident who is on a drive, then her car is not put in it, and she drives off once his is gone", () => {
    const RESIDENT = 7;
    const field = new FakeField();
    const feed = emptyFeed(8);
    const traffic = makeTraffic(field, { movers: 2, kerb: 0 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z), homeAt(WORK.x, WORK.z)]);
    const clock = new Clock();
    const hers = residentSpotAt(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, RESIDENT);
    park(field, traffic, hers);
    feed.legs.count = 1;
    feed.legs.resident[0] = RESIDENT;
    feed.legs.fromPlace[0] = 0;
    feed.legs.toPlace[0] = 1;
    feed.legs.arriveSeconds[0] = MOST_SECONDS;
    runSeconds(field, traffic, clock, 2);
    // First: a car of hers that has set out holds no space.
    expect(traffic["movers"].hasTripFor(RESIDENT), "she drives while he stands there").toBe(false);
    expect(traffic["context"].residentSpot[RESIDENT], "control: that space is hers").toBe(hers);
    expect(poolCarIn(field, traffic, hers), "a car put in his").toBe(-1);
    field.cars[0]!.stand(FAR, FAR, 0);
    runSeconds(field, traffic, clock, 2);
    expect(traffic["movers"].hasTripFor(RESIDENT), "she drives once he is gone").toBe(true);
  });
});

describe("given kerb cars standing near the local player", () => {
  function kerbWorld(): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock } {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 4 });
    field.cars[0]!.stand(0, 0, 0);
    return { field, traffic, clock: new Clock() };
  }

  it("when the player has been in a street for a few seconds, then kerb cars stand in spaces where a car stands for good, within reach of it", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const spots = traffic.parkingSpots;
    expect(traffic.counts().kerb, "kerb cars standing").toBeGreaterThan(0);
    for (let id = 1; id < field.cars.length; id++) {
      const car = field.cars[id]!;
      if (car.stored) continue;
      let nearest = -1;
      for (let spot = 0; spot < spots.count; spot++) if (nearest < 0 || hypot2(spots.x[spot]! - car.group.position.x, spots.z[spot]! - car.group.position.z) < hypot2(spots.x[nearest]! - car.group.position.x, spots.z[nearest]! - car.group.position.z)) nearest = spot;
      expect(spots.stays[nearest], `the space car ${id} stands in is one a car stands in for good`).toBe(1);
      expect(hypot2(car.group.position.x, car.group.position.z), `car ${id}'s distance from the player (the space's, and the nudge off it)`).toBeLessThan(KERB_REACH + KERB_JITTER_SIDE);
    }
  });

  it("when a player with no car is given spare ones until none is left, then each is another kerb car: those put away first, then the standing ones from the farthest in, and never one a player has", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    // One of the four is put away: its space is given up and nothing steps again.
    const away = field.cars.findIndex((car, id) => id > 0 && !car.stored);
    traffic["kerb"].clearSpot(traffic["kerb"].spotOf(away));
    const standing = field.cars.flatMap((car, id) => (id > 0 && !car.stored ? [id] : []));
    expect(standing.length, "control: cars still standing").toBeGreaterThan(1);
    const given: number[] = [];
    const kept = (id: number): boolean => given.includes(id);
    for (let id = traffic.spareCar(0, 0, kept); id >= 0 && given.length < field.cars.length; id = traffic.spareCar(0, 0, kept)) {
      given.push(id);
      traffic.takeCar(id);
    }
    expect([...given].sort((a, b) => a - b).join(), "every kerb car, once").toBe(field.cars.flatMap((_, id) => (id > 0 ? [id] : [])).join());
    const lastAway = given.length - standing.length;
    expect(given.slice(0, lastAway).every((id) => field.cars[id]!.stored), "the ones put away come first").toBe(true);
    const reach = given.slice(lastAway).map((id) => hypot2(field.cars[id]!.group.position.x, field.cars[id]!.group.position.z));
    for (let at = 1; at < reach.length; at++) expect(reach[at]!, "each standing one is nearer him than the last").toBeLessThanOrEqual(reach[at - 1]!);
  });

  // mutation: sed -i 's/ || ports.ridden(id) || kept(id)) continue;/ || kept(id)) continue;/' src/game/ai/openworld-traffic/openworld-traffic.ts
  it("when players have taken every kerb car, then a player with no car is given the farthest of those left with nobody in them, not one somebody sits in nor one a player last drove, and none when all are such", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const [near, far, sat, last] = [1, 2, 3, 4] as const;
    expect(field.cars.length, "control: the player's car and the four kerb cars").toBe(5);
    for (const id of [near, far, sat, last]) {
      traffic.takeCar(id);
      field.cars[id]!.stand(20 * id, 0, 0);
    }
    field.seats.add(sat);
    expect(traffic.spareCar(0, 0, (id) => id === last), "the car he is given").toBe(far);
    expect(traffic.spareCar(0, 0, (id) => id === last || id === far), "that one kept too: the car he is given").toBe(near);
    field.ridden.add(far);
    expect(traffic.spareCar(0, 0, (id) => id === last), "a player sits beside its empty wheel: the car he is given").toBe(near);
    expect(traffic.spareCar(0, 0, () => true), "all kept").toBe(-1);
  });

  it("when the player drives far away, then the kerb cars are put away", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    field.cars[0]!.stand(FAR, FAR, 0);
    runSeconds(field, traffic, clock, 2);
    expect(traffic.counts().kerb).toBe(0);
    for (let id = 1; id < field.cars.length; id++) expect(field.cars[id]!.stored, `car ${id} put away`).toBe(true);
  });

  it("when a resident's clip starts at an empty space no eye sees, then a kerb car stands there in her colour as hers, her door opens, the space is refused to another resident, and the car is kept through the clip though no player is near, then put away", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const spots = traffic.parkingSpots;
    const RESIDENT = 7;
    let spot = -1;
    for (let at = 0; at < spots.count; at++) if (spots.stays[at] !== 1 && (spot < 0 || hypot2(spots.x[at]!, spots.z[at]!) > hypot2(spots.x[spot]!, spots.z[spot]!))) spot = at;
    expect(hypot2(spots.x[spot]!, spots.z[spot]!), "control: the space is past KERB_KEEP of the player, where a car nobody holds is put away").toBeGreaterThan(KERB_KEEP);
    expect(traffic.clipSpot(RESIDENT, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, 0), "a car stands for her, at that space").toBe(spot);
    // The pool stands a put-away car at another kerb space in the same pass, so her car's id is no mark of it: what stands at her space is.
    const standsAtHerSpace = (): boolean => field.cars.some((car, id) => id > 0 && !car.stored && hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!) < KERB_JITTER_SIDE + 0.1);
    let hers = -1;
    for (let id = 1; id < field.cars.length; id++) if (!field.cars[id]!.stored && hypot2(field.cars[id]!.group.position.x - spots.x[spot]!, field.cars[id]!.group.position.z - spots.z[spot]!) < KERB_JITTER_SIDE + 0.1) hers = id;
    expect(hers, "a pool car stands at her space").toBeGreaterThan(0);
    expect(field.colours[hers], "in her colour").toBe(residentColour(RESIDENT));
    expect(traffic.setCarDoor(RESIDENT, 1), "it is hers: her door is set").toBe(true);
    expect(field.doors[hers], "her door").toBe(1);
    expect(traffic.clipSpot(RESIDENT, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, 0), "asked again: it is there").toBe(spot);
    expect(traffic.clipSpot(RESIDENT + 1, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, 0), "the space is hers: refused to another").toBe(-1);
    runSeconds(field, traffic, clock, 1);
    expect(standsAtHerSpace(), "kept through the clip").toBe(true);
    runSeconds(field, traffic, clock, 5);
    expect(standsAtHerSpace(), "put away after the hold").toBe(false);
  });

  it("when her car is on a trip and her clip starts at an empty unseen space, then no car is brought there and the space stays free", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 4 });
    field.cars[0]!.stand(0, 0, 0);
    const clock = new Clock();
    const RESIDENT = 7;
    expect(traffic.spawnDrivenCar(RESIDENT, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z)), "her car leaves on a trip").not.toBeNull();
    runSeconds(field, traffic, clock, 4);
    expect(traffic.counts().driving, "control: it is on its trip").toBe(1);
    const spots = traffic.parkingSpots;
    let spot = -1;
    for (let at = 0; at < spots.count; at++) if (spots.stays[at] !== 1 && (spot < 0 || hypot2(spots.x[at]!, spots.z[at]!) > hypot2(spots.x[spot]!, spots.z[spot]!))) spot = at;
    expect(traffic.clipSpot(RESIDENT, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, 0), "no car stands for her: hers is on the road").toBe(-1);
    runSeconds(field, traffic, clock, 1);
    expect(field.cars.some((car, id) => id > 0 && !car.stored && hypot2(car.group.position.x - spots.x[spot]!, car.group.position.z - spots.z[spot]!) < KERB_JITTER_SIDE + 0.1), "nothing stands at that space").toBe(false);
    expect(traffic["context"].taken[spot], "the space stays free").toBe(0);
  });

  /** Two unclaimed spaces where no car stands for good, far from the player: `spot` the farthest, `own` the next. */
  function twoSpaces(traffic: OpenWorldTraffic): { spot: number; own: number } {
    const spots = traffic.parkingSpots;
    const reach = (at: number): number => hypot2(spots.x[at]!, spots.z[at]!);
    let spot = -1;
    for (let at = 0; at < spots.count; at++) if (spots.stays[at] !== 1 && (spot < 0 || reach(at) > reach(spot))) spot = at;
    let own = -1;
    for (let at = 0; at < spots.count; at++) if (at !== spot && spots.stays[at] !== 1 && (own < 0 || reach(at) > reach(own))) own = at;
    const context = traffic["context"];
    expect([context.standing[spot], context.standing[own], context.taken[spot], context.taken[own]].join("/"), "control: both spaces are empty and free").toBe("0/0/0/0");
    return { spot, own };
  }

  /** Resident `resident` holds space `at` as her car's. */
  function claim(traffic: OpenWorldTraffic, resident: number, at: number): void {
    traffic["context"].residentSpot[resident] = at;
    traffic["context"].taken[at] = 1;
  }

  /** The space the clip for `resident` at `at` is drawn at, -1 when it is not drawn. */
  function clipSpaceAt(traffic: OpenWorldTraffic, resident: number, at: number): number {
    const spots = traffic.parkingSpots;
    return traffic.clipSpot(resident, spots.x[at]!, spots.z[at]!, spots.yaw[at]!, 0, 0);
  }

  /** Whether the clip for `resident` at `at` is drawn. */
  function clipAt(traffic: OpenWorldTraffic, resident: number, at: number): boolean {
    return clipSpaceAt(traffic, resident, at) >= 0;
  }

  /** The pool car that stands at space `at`, -1 for none. */
  function carAtSpace(field: FakeField, traffic: OpenWorldTraffic, at: number): number {
    const spots = traffic.parkingSpots;
    for (let id = 1; id < field.cars.length; id++) if (!field.cars[id]!.stored && hypot2(field.cars[id]!.group.position.x - spots.x[at]!, field.cars[id]!.group.position.z - spots.z[at]!) < KERB_JITTER_SIDE + 0.1) return id;
    return -1;
  }

  it("when a resident's claim is at another space with no car at either and the space her clip is at is another resident's claim, then a car stands there as hers, her claim is that space and the other's is her old one", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const RESIDENT = 7;
    const OTHER = 9;
    claim(traffic, RESIDENT, own);
    claim(traffic, OTHER, spot);
    expect(clipAt(traffic, RESIDENT, spot), "her clip is drawn").toBe(true);
    const hers = carAtSpace(field, traffic, spot);
    expect(hers, "a car stands at the space").toBeGreaterThan(0);
    expect(field.colours[hers], "in her colour").toBe(residentColour(RESIDENT));
    const context = traffic["context"];
    expect(context.residentSpot[RESIDENT], "her claim").toBe(spot);
    expect(context.residentSpot[OTHER], "the other's claim").toBe(own);
    expect([context.taken[spot], context.taken[own]].join("/"), "both spaces are still held").toBe("1/1");
  });

  it("when a resident's claim is at another space with no car at either and the space her clip is at is free, then her claim is that space and her old one is free", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const RESIDENT = 7;
    claim(traffic, RESIDENT, own);
    expect(clipAt(traffic, RESIDENT, spot), "her clip is drawn").toBe(true);
    const context = traffic["context"];
    expect(context.residentSpot[RESIDENT], "her claim").toBe(spot);
    expect([context.taken[spot], context.taken[own]].join("/"), "hers held, her old one free").toBe("1/0");
  });

  it("when her car is on a trip and her claim is at another space, then no clip is drawn and neither her claim nor the holder of the clip's space has moved", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 4 });
    field.cars[0]!.stand(0, 0, 0);
    const clock = new Clock();
    const RESIDENT = 7;
    const OTHER = 9;
    expect(traffic.spawnDrivenCar(RESIDENT, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z)), "her car leaves on a trip").not.toBeNull();
    runSeconds(field, traffic, clock, 4);
    expect(traffic.counts().driving, "control: it is on its trip").toBe(1);
    const { spot, own } = twoSpaces(traffic);
    claim(traffic, RESIDENT, own);
    claim(traffic, OTHER, spot);
    expect(clipAt(traffic, RESIDENT, spot), "no clip while her car is on the road").toBe(false);
    const context = traffic["context"];
    expect([context.residentSpot[RESIDENT], context.residentSpot[OTHER]].join("/"), "no claim moved").toBe(`${own}/${spot}`);
    expect(carAtSpace(field, traffic, spot), "no car was brought").toBe(-1);
  });

  it("when the clip's space is one the player's car is at, so no car may be brought, then no clip is drawn and no claim has moved", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const spots = traffic.parkingSpots;
    const RESIDENT = 7;
    const OTHER = 9;
    claim(traffic, RESIDENT, own);
    claim(traffic, OTHER, spot);
    field.cars[0]!.stand(spots.x[spot]!, spots.z[spot]!, 0);
    traffic.drive(field.cars);
    expect(spotUnseen(traffic["context"], spot), "control: the space is not one a car may appear in").toBe(false);
    expect(clipAt(traffic, RESIDENT, spot), "no clip").toBe(false);
    const context = traffic["context"];
    expect([context.residentSpot[RESIDENT], context.residentSpot[OTHER]].join("/"), "no claim moved").toBe(`${own}/${spot}`);
    expect(carAtSpace(field, traffic, spot), "no car was brought").toBe(-1);
  });

  it("when a car stands at her claimed space and her pick is another resident's empty claim, then her clip is drawn at the space her car stands in, no claim has moved and no car is brought to her pick", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const RESIDENT = 7;
    const OTHER = 9;
    expect(clipAt(traffic, RESIDENT, own), "control: a car is brought to her claimed space").toBe(true);
    const hers = carAtSpace(field, traffic, own);
    expect(hers, "control: it stands there").toBeGreaterThan(0);
    claim(traffic, OTHER, spot);
    expect(clipSpaceAt(traffic, RESIDENT, spot), "the clip is where her car stands").toBe(own);
    const context = traffic["context"];
    expect([context.residentSpot[RESIDENT], context.residentSpot[OTHER]].join("/"), "no claim moved").toBe(`${own}/${spot}`);
    expect(carAtSpace(field, traffic, spot), "no car was brought to her pick").toBe(-1);
    expect(carAtSpace(field, traffic, own), "her own car, not another").toBe(hers);
  });

  it("when no kerb car wears her body and nobody else is in the room, then a car of another body is brought and her clip is drawn", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot } = twoSpaces(traffic);
    for (const car of field.cars.slice(1)) car.style = { id: "coupe" };
    expect(clipSpaceAt(traffic, 7, spot), "the clip's space").toBe(spot);
    expect(carAtSpace(field, traffic, spot), "a car was brought").toBeGreaterThan(0);
  });

  it("when no kerb car wears her body and a guest is in the room, then no clip is drawn, no car is brought and her claim has not moved", () => {
    const { field, traffic, clock } = kerbWorld();
    field.guest = true;
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const RESIDENT = 7;
    claim(traffic, RESIDENT, own);
    for (const car of field.cars.slice(1)) car.style = { id: "coupe" };
    expect(clipAt(traffic, RESIDENT, spot), "a clip beside a car a guest cannot tell is hers").toBe(false);
    expect(carAtSpace(field, traffic, spot), "no car was brought").toBe(-1);
    expect(traffic["context"].residentSpot[RESIDENT], "her claim").toBe(own);
  });

  it("when the car at her space, or at her claim, wears another body than hers and a guest is in the room, then no clip is drawn there", () => {
    const { field, traffic, clock } = kerbWorld();
    field.guest = true;
    runSeconds(field, traffic, clock, 4);
    const { spot, own } = twoSpaces(traffic);
    const RESIDENT = 7;
    expect(clipSpaceAt(traffic, RESIDENT, own), "control: a clip beside the car brought for her").toBe(own);
    claim(traffic, 9, spot);
    expect(clipSpaceAt(traffic, RESIDENT, spot), "control: at her claim too").toBe(own);
    field.cars[carAtSpace(field, traffic, own)]!.style = { id: "coupe" };
    expect(clipAt(traffic, RESIDENT, own), "a clip at her space").toBe(false);
    expect(clipAt(traffic, RESIDENT, spot), "a clip at her claim").toBe(false);
  });

  it("when a peer sits in the one kerb car of her body, then her clip does not take it from under him", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { spot } = twoSpaces(traffic);
    const RESIDENT = 7;
    const taken = field.cars.findIndex((car, id) => id > 0 && car.style.id === residentBody(RESIDENT));
    expect(field.cars[taken]!.stored, "control: it stands").toBe(false);
    const { x, z } = field.cars[taken]!.group.position;
    field.seats.add(taken);
    field.guest = true;
    expect(clipAt(traffic, RESIDENT, spot), "a clip").toBe(false);
    expect(field.cars[taken]!.group.position.x, "his car's x").toBe(x);
    expect(field.cars[taken]!.group.position.z, "his car's z").toBe(z);
  });

  it("when the player's own car is parked in a kerb space, then that space is not free for a lease, and the next one is", () => {
    const { field, traffic } = kerbWorld();
    const { spot, own } = twoSpaces(traffic);
    const spots = traffic.parkingSpots;
    expect(traffic.spotIsFree(spot), "control: empty before").toBe(true);
    field.cars[0]!.stand(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!);
    expect(traffic.spotIsFree(spot), "the player's car is in it").toBe(false);
    expect(traffic.spotIsFree(own), "another space is free").toBe(true);
  });

  it("when a car of traffic's waits in the lane beside a kerb space, then the space is free; when it stands across the street there, it is not", () => {
    const { field, traffic } = kerbWorld();
    const { spot } = twoSpaces(traffic);
    const spots = traffic.parkingSpots;
    const yaw = spots.yaw[spot]!;
    const car = field.cars[1]!;
    car.stored = false;
    const standBeside = (turn: number): void => car.stand(spots.x[spot]! + detCos(yaw) * 2.8, spots.z[spot]! - detSin(yaw) * 2.8, yaw + turn);
    standBeside(0);
    expect(traffic.spotIsFree(spot), "a queue in the lane, clear of the kerb").toBe(true);
    standBeside(Math.PI / 2);
    expect(traffic.spotIsFree(spot), "its nose or tail is in the space").toBe(false);
  });

  describe("given two residents of one place whose picks are one space", () => {
    /** Residents 1 and 5 pick the same of the four spaces by their door: 1 holds it, and 5's car has taken another. */
    function collidingResidents() {
      const field = quietField();
      const feed = emptyFeed(8);
      // Two cars of each body: the two may want the same.
      const traffic = makeTraffic(field, { movers: 0, kerb: 8 }, feed, [homeAt(KERB_HOME.x, KERB_HOME.z)]);
      const clock = new Clock();
      feed.parked.count = 2;
      for (const [at, resident] of [1, 5].entries()) {
        feed.parked.resident[at] = resident;
        feed.parked.place[at] = 0;
      }
      runSeconds(field, traffic, clock, 1);
      const near = new Int32Array(KERB_CANDIDATES);
      const pick = near[1 % kerbSpotsNear(traffic.parkingSpots, KERB_HOME.x, KERB_HOME.z, near)]!;
      const fallback = residentSpace(traffic, 5);
      expect(residentSpace(traffic, 1), "control: 1 holds the pick").toBe(pick);
      expect(fallback, "control: 5's car is at another space").not.toBe(pick);
      return { field, traffic, clock, pick, fallback };
    }

    it("when both get into their cars, then each clip is drawn beside her own car: 1's at the pick, 5's at the space her car took, in her colour, her door opening", () => {
      const { field, traffic, pick, fallback } = collidingResidents();
      expect(clipSpaceAt(traffic, 1, pick), "1's clip").toBe(pick);
      expect(clipSpaceAt(traffic, 5, pick), "5's clip, asked at the brain's pick").toBe(fallback);
      const first = carAtSpace(field, traffic, pick);
      const second = carAtSpace(field, traffic, fallback);
      expect(first, "a car stands at the pick").toBeGreaterThan(0);
      expect(second, "a car stands at the fallback").toBeGreaterThan(0);
      expect(field.colours[first], "1's colour at the pick").toBe(residentColour(1));
      expect(field.colours[second], "5's colour at the fallback").toBe(residentColour(5));
      expect(traffic.setCarDoor(5, 1), "5's door is set").toBe(true);
      expect(field.doors[second], "on her own car").toBe(1);
      expect(field.doors[first], "not on 1's").not.toBe(1);
    });

    it("when 5's clip is asked again, then it is the same space and the same car: no second car is brought", () => {
      const { field, traffic, pick, fallback } = collidingResidents();
      expect(clipSpaceAt(traffic, 1, pick), "1's clip").toBe(pick);
      expect(clipSpaceAt(traffic, 5, pick), "5's clip").toBe(fallback);
      const second = carAtSpace(field, traffic, fallback);
      expect(clipSpaceAt(traffic, 5, pick), "5's clip again").toBe(fallback);
      expect(carAtSpace(field, traffic, fallback), "the same car").toBe(second);
      expect(residentSpace(traffic, 5), "her claim has not moved").toBe(fallback);
    });
  });

  /** Every kerb car of the pool standing (after 4 s), all in the body the clip wants, an empty unseen space far off, and the eye at the first kerb car: its cars' ids nearest the eye first, and a way to make a car seen. */
  function fullPool() {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const kerb = traffic["kerb"];
    expect(kerb.shownCount(), "control: every kerb car stands").toBe(kerb.size);
    const { spot } = twoSpaces(traffic);
    for (const car of field.cars.slice(kerb.first)) car.style = { id: residentBody(7) };
    const eye = field.cars[kerb.first]!.group.position;
    const eyeX = eye.x;
    const eyeZ = eye.z;
    const away = (id: number): number => hypot2(field.cars[id]!.group.position.x - eyeX, field.cars[id]!.group.position.z - eyeZ);
    const ids = Array.from({ length: kerb.size }, (_, slot) => kerb.first + slot).sort((a, b) => away(a) - away(b));
    expect(away(ids[ids.length - 1]!) > away(ids[ids.length - 2]!), "control: one car is the farthest").toBe(true);
    const context = traffic["context"];
    const seen = new Set<number>();
    Object.assign(context.sight, { hideGrace: 1, unseenFor: (sightId: number) => (seen.has(sightId) ? 0 : Infinity) });
    const see = (id: number): void => void seen.add(context.sightBase + context.movers + id - kerb.first);
    const bring = (): boolean => traffic.clipSpot(7, traffic.parkingSpots.x[spot]!, traffic.parkingSpots.z[spot]!, traffic.parkingSpots.yaw[spot]!, eyeX, eyeZ) >= 0;
    return { field, traffic, spot, ids, see, bring };
  }

  it("when every kerb car stands and a clip needs a car at an empty unseen space, then the spare farthest from the eye is moved there", () => {
    const { field, traffic, spot, ids, bring } = fullPool();
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the farthest spare").toBe(ids[ids.length - 1]);
  });

  it("when the farthest spare is seen and the others are not, then the farthest unseen spare is moved, not the seen one", () => {
    const { field, traffic, spot, ids, see, bring } = fullPool();
    see(ids[ids.length - 1]!);
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the farthest unseen spare").toBe(ids[ids.length - 2]);
  });

  it("when the farthest spare stands as a resident's car, then it is never taken: the next farthest is moved", () => {
    const { field, traffic, spot, ids, bring } = fullPool();
    const kerb = traffic["kerb"];
    kerb["residentOfSlot"][ids[ids.length - 1]! - kerb.first] = 5;
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the next farthest").toBe(ids[ids.length - 2]);
  });

  it("when the farthest spare has had its driver thrown from it, then it is never taken: the next farthest is moved", () => {
    const { field, traffic, spot, ids, bring } = fullPool();
    Object.assign(field.cars[ids[ids.length - 1]!]!, { driverOut: {} });
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the next farthest").toBe(ids[ids.length - 2]);
  });

  it("when the farthest spare has a cable on it, then it is never taken: the next farthest is moved (it was gone from the hook)", () => {
    const { field, traffic, spot, ids, bring } = fullPool();
    field.roped.add(ids[ids.length - 1]!);
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the next farthest").toBe(ids[ids.length - 2]);
  });

  it("when a parked car is wrecked while it is dragged by a cable, then it stays, off the cable too while the player is near, and is cleared away once he is gone", () => {
    const { field, traffic, clock } = kerbWorld();
    runSeconds(field, traffic, clock, 4);
    const { first } = traffic["kerb"];
    const car = field.cars[first]!;
    let cleared = false;
    const putAway = field.ports.putAway;
    field.ports.putAway = (id) => {
      cleared ||= id === first;
      putAway(id);
    };
    field.roped.add(first);
    car.deform.drivetrainAlive = false;
    runSeconds(field, traffic, clock, 3 * TOW_SECONDS);
    expect(cleared, "cleared away off the cable").toBe(false);
    field.roped.clear();
    runSeconds(field, traffic, clock, 60);
    expect(cleared, "cleared away before the player's eyes").toBe(false);
    field.cars[0]!.stand(4000, 4000, 0);
    runSeconds(field, traffic, clock, 2);
    expect(cleared, "cleared away with nobody near").toBe(true);
  });

  it("when the farthest spare is a human's, then it is never taken: the next farthest is moved", () => {
    const { field, traffic, spot, ids, bring } = fullPool();
    traffic["context"].humans[ids[ids.length - 1]!] = 1;
    expect(bring(), "a car stands for her").toBe(true);
    expect(carAtSpace(field, traffic, spot), "the next farthest").toBe(ids[ids.length - 2]);
  });
});

describe("given a peer that joins while traffic runs", () => {
  it("when the peer takes the id a driving traffic car held, then traffic stops driving it, its car is left alone and no car has two drivers", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 4, kerb: 2 });
    const clock = new Clock();
    const lease = traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    traffic.spawnDrivenCar(6, traffic.nearestSpot(HOME.x, HOME.z + 40), traffic.nearestSpot(WORK.x, WORK.z));
    runSeconds(field, traffic, clock, 5);
    expect(traffic.inputOf(lease.index, STEP_SECONDS), "driven before the peer").not.toBeNull();
    field.seats.add(lease.index);
    field.ports.place(lease.index, 500, 500, 0, null);
    runSeconds(field, traffic, clock, 10, () => {
      for (let id = 0; id < field.cars.length; id++) {
        if (field.seats.has(id)) expect(traffic.inputOf(id, STEP_SECONDS), `car ${id} is a human's: traffic has no input for it`).toBeNull();
      }
    });
    const peer = field.cars[lease.index]!;
    expect(lease.lost, "the lease was ended").toBe(true);
    expect(peer.stored || !peer.group.visible, "the peer's car was not put away").toBe(false);
    expect(hypot2(peer.group.position.x - 500, peer.group.position.z - 500), "the peer's car stayed where it was put").toBeLessThan(0.01);
  });

  it("when a leased car is lost and the next owner leases the same car, then it stays lost to the first, who can neither send it nor put it away", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0, patrol: 1 });
    const clock = new Clock();
    const [from, to] = [traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z)];
    const first = traffic.spawnDrivenCar(-1, from, to, { urgent: true })!;
    runSeconds(field, traffic, clock, 1);
    field.seats.add(first.index);
    runSeconds(field, traffic, clock, 2);
    field.seats.delete(first.index);
    runSeconds(field, traffic, clock, 2);
    const second = traffic.spawnDrivenCar(-1, from, to, { urgent: true })!;
    expect(second.index, "control: the same car").toBe(first.index);
    expect([first.lost, second.lost], "lost to the first, the second's").toEqual([true, false]);
    expect(traffic.redirect(first, from), "the first cannot send it").toBe(false);
    traffic.despawn(first);
    expect(second.lost, "nor put it away").toBe(false);
  });

  it("when a player has taken one of the law's three cars, then the law is told of two, and an ambulance he takes does not count", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 5, kerb: 0, patrol: 3, ambulance: 1 });
    expect(traffic.patrolPool, "control: all of them").toBe(3);
    const cruiser = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    traffic.takeCar(cruiser.index);
    expect(traffic.patrolPool, "one taken").toBe(2);
    traffic.takeCar(traffic["patrolFrom"]);
    expect(traffic.patrolPool, "the ambulance taken too").toBe(2);
  });

  it("when the peer takes the id a standing kerb car held, then that kerb car is no longer traffic's", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 3 });
    field.cars[0]!.stand(0, 0, 0);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 4);
    const before = traffic.counts().kerb;
    expect(before, "kerb cars standing before the peer").toBeGreaterThan(0);
    const shown = field.cars.findIndex((car, id) => id > 0 && !car.stored);
    field.seats.add(shown);
    runSeconds(field, traffic, clock, 1);
    expect(traffic.counts().kerb, "kerb cars standing after the peer took one").toBeLessThan(before);
    expect(field.cars[shown]!.stored, "the peer's car is not put away").toBe(false);
  });
});

describe("given nobody stepping a peer's seat", () => {
  it("when the seated car is the only one on the field, then traffic has nothing to hold for it", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 0 });
    stepField(field, traffic, new Clock(), HOLD);
    expect(traffic.inputOf(0, STEP_SECONDS)).toBeNull();
  });
});

describe("given a pool the engine built as the fleet's mix, a coupe and a monster truck among its bodies", () => {
  const fleet = { movers: 12, kerb: 10, patrol: 2, ambulance: 0 };
  const patrolIds = [11, 12];
  /** Car `id`'s everyday body: dealt in turn by the car's number. */
  const pick = (id: number): string => EVERYDAY_BODIES[id % EVERYDAY_BODIES.length]!;

  it("when traffic starts, then every mover and kerb car wears an everyday body (the patrol cruisers apart)", () => {
    const field = quietField();
    makeTraffic(field, fleet);
    for (let id = 1; id < field.cars.length; id++) {
      if (patrolIds.includes(id)) continue;
      expect(EVERYDAY_BODIES, `car ${id} wears ${field.cars[id]!.style.id}`).toContain(field.cars[id]!.style.id);
    }
  });

  it("when traffic starts again on the same cars with car 1 now a player's, as when a guest takes the city over, then only a car that was a patrol cruiser may be rebuilt", () => {
    const field = quietField();
    makeTraffic(field, fleet).dispose();
    field.seats.add(1);
    const traffic = makeTraffic(field, fleet);
    expect(traffic["first"], "control: the pool begins a car later").toBe(2);
    expect(field.rebuilt.filter((id) => !patrolIds.includes(id)), "everyday cars rebuilt").toHaveLength(0);
  });

  it("when traffic starts with a phone's four kerb cars, then each everyday body is among them", () => {
    const field = quietField();
    makeTraffic(field, { movers: 6, kerb: 4, patrol: 1, ambulance: 1 });
    expect(new Set(field.cars.slice(7).map((car) => car.style.id)).size, "bodies among the kerb cars").toBe(EVERYDAY_BODIES.length);
  });

  it("when traffic starts on a pool the engine already built, then every car wears its slot's body whatever it wore, and only a car wearing another body is rebuilt", () => {
    const field = quietField();
    field.ports.ensureCars(1 + fleet.movers + fleet.kerb);
    makeTraffic(field, fleet);
    let kept = 0;
    for (let id = 1; id < field.cars.length; id++) {
      if (patrolIds.includes(id)) continue;
      expect(field.cars[id]!.style.id, `car ${id}'s body`).toBe(pick(id));
      expect(field.rebuilt.includes(id), `car ${id} (fleet body ${fleetStyle(id)}) rebuilt`).toBe(fleetStyle(id) !== pick(id));
      if (fleetStyle(id) === pick(id)) kept++;
    }
    expect(kept, "control: some car already wore its pick").toBeGreaterThan(0);
  });

  it("when traffic builds its pool itself, then each car is built in its slot's body and none is rebuilt", () => {
    const field = quietField();
    makeTraffic(field, fleet);
    for (let id = 1; id < field.cars.length; id++) if (!patrolIds.includes(id)) expect(field.cars[id]!.style.id, `car ${id}'s body`).toBe(pick(id));
    expect(field.rebuilt, "cars built twice").toHaveLength(0);
  });

  it("when the patrol cruisers are marked, then traffic leaves their bodies alone", () => {
    const field = quietField();
    makeTraffic(field, fleet);
    for (const id of patrolIds) expect(field.rebuilt, `patrol car ${id}`).not.toContain(id);
  });
});

/** A sight that is looking at everything when `watched` (a player is near every car), and at nothing otherwise. */
class WatchedSight extends ProximitySight {
  watched = true;
  override near(x: number, z: number, radius: number): boolean {
    return this.watched || super.near(x, z, radius);
  }
}

describe("given a car of the traffic held still in its lane by a walker for longer than it is let stand", () => {
  const AHEAD_M = 30;
  const HELD_S = 100;
  /** By this many seconds the car has braked to a stop short of the walker. */
  const SETTLED_S = 20;

  function held(watched: boolean): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock; id: number; walkers: WalkerField & { count: number } } {
    const field = quietField();
    const sight = new WatchedSight(field.ports);
    sight.watched = watched;
    const traffic = new OpenWorldTraffic([], field.ports, sight, { movers: 3, kerb: 0, patrol: 0, ambulance: 0, service: 0 }, null);
    const car = traffic.spawnDrivenCar(3, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    const walkers = { ...peopleAt(new Float32Array(1), new Float32Array(1)), count: 0 };
    traffic.setWalkers(walkers);
    const clock = new Clock();
    runSeconds(field, traffic, clock, 6);
    const body = field.cars[car.index]!;
    walkers.x[0] = body.group.position.x + detSin(body.yaw) * AHEAD_M;
    walkers.z[0] = body.group.position.z + detCos(body.yaw) * AHEAD_M;
    walkers.count = 1;
    return { field, traffic, clock, id: car.index, walkers };
  }

  it("when a player's eye is on it for 100 s, then the car is still there, and it drives on when he steps off", () => {
    const { field, traffic, clock, id, walkers } = held(true);
    const body = field.cars[id]!;
    runSeconds(field, traffic, clock, SETTLED_S);
    const at = { x: body.group.position.x, z: body.group.position.z };
    runSeconds(field, traffic, clock, HELD_S - SETTLED_S);
    expect(hypot2(body.group.position.x - at.x, body.group.position.z - at.z), "metres from where it was held: it stayed").toBeLessThan(1);
    expect(body.speed, "still held").toBeLessThan(0.3);
    walkers.count = 0;
    for (let waited = 0; waited < CYCLE_SECONDS && body.speed < 2; waited++) runSeconds(field, traffic, clock, 1);
    expect(body.speed, "under way again").toBeGreaterThan(2);
  });

  it("when no eye sees it and no player is near for 100 s, then the car is towed as before", () => {
    const { field, traffic, clock, id } = held(false);
    // Put away, the pool may stand it again at once as another trip's car, anywhere: the tow is the put-away itself.
    let towedAt = -1;
    const putAway = field.ports.putAway;
    field.ports.putAway = (car) => {
      if (car === id && towedAt < 0) towedAt = clock.seconds;
      putAway(car);
    };
    runSeconds(field, traffic, clock, SETTLED_S);
    expect(towedAt, "control: not put away before it had stood").toBe(-1);
    expect(field.cars[id]!.speed, "control: held still").toBeLessThan(0.3);
    runSeconds(field, traffic, clock, HELD_S - SETTLED_S);
    expect(towedAt, "crowd second it was put away").toBeGreaterThan(0);
  });
});

describe("given cars of the traffic held still in view for longer than they are let stand, a player in view of them", () => {
  const AHEAD_M = 30;
  const HELD_S = 100;
  const SETTLED_S = 25;
  const GAP_S = 3;
  /** Nobody stands longer than this at one spot: two game hours. */
  const LONGEST_WAIT_S = 120;

  function lane(): { field: FakeField; sight: WatchedSight; traffic: OpenWorldTraffic; clock: Clock; first: number; walkers: WalkerField & { count: number } } {
    const field = quietField();
    const sight = new WatchedSight(field.ports);
    const traffic = new OpenWorldTraffic([], field.ports, sight, { movers: 4, kerb: 0, patrol: 0, ambulance: 0, service: 0 }, null);
    const walkers = { ...peopleAt(new Float32Array(1), new Float32Array(1)), count: 0 };
    traffic.setWalkers(walkers);
    const clock = new Clock();
    const first = traffic.spawnDrivenCar(3, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    runSeconds(field, traffic, clock, 4);
    return { field, sight, traffic, clock, first: first.index, walkers };
  }

  /** Runs `seconds` and tells of cars `ids` whether one was ever put away, and the longest (s) each stood within 3 m of one spot. */
  function watchHeld(run: { field: FakeField; traffic: OpenWorldTraffic; clock: Clock }, ids: number[], seconds: number): { putAway: boolean; stood: number[] } {
    const seen = { putAway: false, stood: ids.map(() => 0) };
    const from = ids.map(() => ({ x: Infinity, z: 0, at: 0 }));
    runSeconds(run.field, run.traffic, run.clock, seconds, () => {
      for (const [at, id] of ids.entries()) {
        const { x, z } = run.field.cars[id]!.group.position;
        seen.putAway ||= run.field.cars[id]!.stored;
        if (hypot2(x - from[at]!.x, z - from[at]!.z) > 3) from[at] = { x, z, at: run.clock.seconds };
        if (!run.traffic.isEmptyCar(id)) seen.stood[at] = Math.max(seen.stood[at]!, run.clock.seconds - from[at]!.at);
      }
    });
    return seen;
  }

  /** How far (m) car `id` moved over `seconds`, after `SETTLED_S` of braking. */
  function movedWhile(run: { field: FakeField; traffic: OpenWorldTraffic; clock: Clock }, ids: number[], seconds: number): number[] {
    const before = ids.map((id) => ({ x: run.field.cars[id]!.group.position.x, z: run.field.cars[id]!.group.position.z }));
    runSeconds(run.field, run.traffic, run.clock, seconds);
    return ids.map((id, at) => hypot2(run.field.cars[id]!.group.position.x - before[at]!.x, run.field.cars[id]!.group.position.z - before[at]!.z));
  }

  it("when a car nobody drives stands in a mover's lane, then the mover goes round it and is never put away", () => {
    const run = lane();
    const body = run.field.cars[run.first]!;
    const [fromX, fromZ, yaw] = [body.group.position.x, body.group.position.z, body.yaw];
    run.field.cars[0]!.stand(fromX + detSin(yaw) * AHEAD_M, fromZ + detCos(yaw) * AHEAD_M, yaw);
    let putAway = false;
    let farthest = 0;
    runSeconds(run.field, run.traffic, run.clock, HELD_S, () => {
      putAway ||= body.stored;
      farthest = Math.max(farthest, (body.group.position.x - fromX) * detSin(yaw) + (body.group.position.z - fromZ) * detCos(yaw));
    });
    expect(putAway, "it was put away").toBe(false);
    expect(farthest, "metres it got along the street").toBeGreaterThan(AHEAD_M + 10);
  });

  it("when somebody stands on the other side of the street beside a car nobody drives, then the mover behind it waits, and goes round when he has gone within a game hour; when he stays, it turns back within two and is never put away in view", () => {
    const run = lane();
    const body = run.field.cars[run.first]!;
    const { laneOffset } = run.traffic["context"].network;
    const [aheadX, aheadZ] = [body.group.position.x + detSin(body.yaw) * AHEAD_M, body.group.position.z + detCos(body.yaw) * AHEAD_M];
    run.field.cars[0]!.stand(aheadX, aheadZ, body.yaw);
    run.walkers.x[0] = aheadX + 2 * laneOffset * detCos(body.yaw);
    run.walkers.z[0] = aheadZ - 2 * laneOffset * detSin(body.yaw);
    run.walkers.count = 1;
    runSeconds(run.field, run.traffic, run.clock, SETTLED_S);
    expect(movedWhile(run, [run.first], 60 - SETTLED_S)[0], "metres it moved in the first game hour he stood there").toBeLessThan(1);
    run.walkers.count = 0;
    expect(movedWhile(run, [run.first], HELD_S / 4)[0], "metres it got once he had gone").toBeGreaterThan(AHEAD_M / 2);
    expect(body.stored, "it was put away").toBe(false);
    const other = lane();
    const held = other.field.cars[other.first]!;
    other.field.cars[0]!.stand(aheadX, aheadZ, held.yaw);
    other.walkers.x[0] = run.walkers.x[0]!;
    other.walkers.z[0] = run.walkers.z[0]!;
    other.walkers.count = 1;
    const seen = watchHeld(other, [other.first], 2 * LONGEST_WAIT_S);
    expect(seen.putAway, "with him there for good: it was put away").toBe(false);
    expect(seen.stood[0], "with him there for good: seconds it stood at one spot").toBeLessThan(LONGEST_WAIT_S);
  });

  it.each([
    { light: "the light has power", isUnlit: false },
    { light: "the light has none", isUnlit: true },
  ])("when a player's car stands at the stop bar in front of a mover that is to turn right there and $light, then the mover goes straight on round it and still parks where it was going", ({ isUnlit }) => {
    const field = quietField();
    const traffic = new OpenWorldTraffic([], field.ports, new WatchedSight(field.ports), { movers: 1, kerb: 0, patrol: 0, ambulance: 0, service: 0 }, null);
    if (isUnlit) traffic.darken(() => true);
    const { network } = traffic["context"];
    const { laneStart } = traffic.parkingSpots;
    const junction = junctionIndex(network, 1, 1);
    const car = traffic.spawnDrivenCar(3, laneStart[junctionIndex(network, 0, 1) * HEADING_COUNT + HEADING.east]! + 1, laneStart[junction * HEADING_COUNT + HEADING.south]! + 3);
    must(car, "a car was leased");
    field.cars[0]!.stand(network.junctionX[junction]! - network.stopBar - NOSE_OVERHANG, network.junctionZ[junction]! + network.laneOffset, Math.PI / 2);
    const body = field.cars[car.index]!;
    let farthestEast = -Infinity;
    const run = { field, traffic, clock: new Clock() };
    runUntil(run, () => {
      farthestEast = Math.max(farthestEast, body.stored ? -Infinity : body.group.position.x);
      return car.arrived || car.lost;
    });
    expect(car.lost, "it was towed").toBe(false);
    expect(car.arrived, "it came to its space").toBe(true);
    expect(farthestEast, "how far east it went: over the junction").toBeGreaterThan(network.junctionX[junction]! + 20);
  });

  it("when a car nobody drives stands across the road in front of a mover, then the mover turns back within two game hours and is never put away in view (it was towed after a minute and a half)", () => {
    const run = lane();
    const body = run.field.cars[run.first]!;
    run.field.cars[0]!.stand(body.group.position.x + detSin(body.yaw) * AHEAD_M, body.group.position.z + detCos(body.yaw) * AHEAD_M, body.yaw + Math.PI / 2);
    runSeconds(run.field, run.traffic, run.clock, SETTLED_S);
    const { x, z } = body.group.position;
    const seen = watchHeld(run, [run.first], 2 * LONGEST_WAIT_S);
    expect(seen.putAway, "it was put away").toBe(false);
    expect(seen.stood[0], "seconds it stood at one spot").toBeLessThan(LONGEST_WAIT_S);
    expect(hypot2(body.group.position.x - x, body.group.position.z - z), "metres from where it stood").toBeGreaterThan(AHEAD_M / 2);
  });

  it("when such a mover has a cable on it, then it is not towed away from the hook", () => {
    const run = lane();
    const body = run.field.cars[run.first]!;
    run.field.cars[0]!.stand(body.group.position.x + detSin(body.yaw) * AHEAD_M, body.group.position.z + detCos(body.yaw) * AHEAD_M, body.yaw + Math.PI / 2);
    run.field.roped.add(run.first);
    runSeconds(run.field, run.traffic, run.clock, SETTLED_S);
    expect(movedWhile(run, [run.first], HELD_S)[0], "metres it moved while held").toBeLessThan(1);
  });

  it("when a parked mover has a cable on it, then it neither sets off nor is sent on a trip; with the cable off it is", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const clock = new Clock();
    runSeconds(field, traffic, clock, 2);
    const id = traffic["first"];
    expect(field.cars[id]!.stored, "control: it stands at a kerb").toBe(false);
    field.roped.add(id);
    const { x, z } = field.cars[id]!.group.position;
    const send = () => traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z));
    expect(send(), "sent on a trip").toBe(null);
    runSeconds(field, traffic, clock, 2 * DWELL_SECONDS.most);
    expect(hypot2(field.cars[id]!.group.position.x - x, field.cars[id]!.group.position.z - z), "metres it went by itself").toBe(0);
    field.roped.clear();
    expect(send(), "control: with the cable off").not.toBe(null);
  });

  it("when a resident's kerb car is on the hook, then she drives off in no car and hers stays where it is (it was gone from the hook and a copy left her space)", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 4 });
    const clock = new Clock();
    runSeconds(field, traffic, clock, 4);
    const kerb = traffic["kerb"];
    let from = 0;
    while (kerb.carAt(from) < 0) from++;
    const to = traffic.nearestSpot(WORK.x, WORK.z);
    const id = kerb.carAt(from);
    const { x, z } = field.cars[id]!.group.position;
    field.roped.add(id);
    expect(traffic.spawnDrivenCar(5, from, to), "her trip").toBe(null);
    expect(hypot2(field.cars[id]!.group.position.x - x, field.cars[id]!.group.position.z - z), "metres her car went").toBe(0);
    expect(field.cars[id]!.stored, "her car put away").toBe(false);
    field.roped.clear();
    expect(traffic.spawnDrivenCar(5, from, to), "control: off the hook").not.toBe(null);
  });

  /** A patrol car on its way with the player beside it, on the hook. */
  function hookedPatrol() {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0, patrol: 1 });
    const clock = new Clock();
    const handle = traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true })!;
    runSeconds(field, traffic, clock, 3);
    const car = field.cars[handle.index]!;
    field.cars[0]!.stand(car.group.position.x + 5, car.group.position.z, 0);
    field.roped.add(handle.index);
    return { field, traffic, clock, handle, car };
  }

  it("when the law is done with a patrol car on the hook, then it stays on it, and goes once it is off it and the player is far away", () => {
    const { field, traffic, clock, handle, car } = hookedPatrol();
    traffic.despawn(handle);
    runSeconds(field, traffic, clock, 5);
    expect(car.stored, "on the hook").toBe(false);
    field.roped.clear();
    runSeconds(field, traffic, clock, 5);
    expect(car.stored, "cut loose beside him").toBe(false);
    field.cars[0]!.stand(car.group.position.x + 2 * KERB_KEEP, car.group.position.z, 0);
    runSeconds(field, traffic, clock, 5);
    expect(car.stored, "with him far away").toBe(true);
  });

  it("when a patrol car has been on the hook for a minute and a half, then it is the law's no more and still stands there (one hooked ambulance kept every later call waiting)", () => {
    const { field, traffic, clock, handle, car } = hookedPatrol();
    runSeconds(field, traffic, clock, STUCK_SECONDS - 5);
    expect(handle.lost, "control: before that it is still the law's").toBe(false);
    runSeconds(field, traffic, clock, 10);
    expect(handle.lost, "the law's no more").toBe(true);
    expect(car.stored, "gone from the hook").toBe(false);
  });

  it("when a parked car was dragged off and cut loose, then it stands where it was left while the player is near and sets off nowhere, and is gone once he is far away (it drove straight at its old space, through the walls)", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const clock = new Clock();
    runSeconds(field, traffic, clock, 2);
    const id = traffic["first"];
    const car = field.cars[id]!;
    field.roped.add(id);
    runSeconds(field, traffic, clock, 1);
    const left = { x: car.group.position.x + 40, z: car.group.position.z + 15 };
    car.stand(left.x, left.z, 1);
    field.cars[0]!.stand(left.x + 5, left.z, 0);
    field.roped.clear();
    runSeconds(field, traffic, clock, 2 * DWELL_SECONDS.most);
    expect(hypot2(car.group.position.x - left.x, car.group.position.z - left.z), "metres it went by itself").toBe(0);
    field.cars[0]!.stand(left.x + 3 * KERB_KEEP, left.z, 0);
    runSeconds(field, traffic, clock, 2);
    expect(hypot2(car.group.position.x - left.x, car.group.position.z - left.z), "metres from there with him far away").toBeGreaterThan(OFF_SPACE_M);
  });

  it("when the law is done with a patrol car that stands empty on the hook, then it stays empty and is sent to no call while the player is near; far from him it is the law's again (a policeman sat in it, and the next call took it from in front of him)", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0, patrol: 1 });
    const clock = new Clock();
    const call = () => traffic.spawnDrivenCar(-1, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z), { urgent: true });
    const handle = call()!;
    for (let s = 0; s < 120 && !handle.arrived; s++) runSeconds(field, traffic, clock, 1);
    expect(handle.arrived, "control: it is parked").toBe(true);
    const car = field.cars[handle.index]!;
    const { x, z } = car.group.position;
    field.cars[0]!.stand(x + 5, z, 0);
    field.roped.add(handle.index);
    runSeconds(field, traffic, clock, 1);
    traffic.despawn(handle);
    runSeconds(field, traffic, clock, 1);
    expect(traffic.isEmptyCar(handle.index), "nobody in it").toBe(true);
    expect(traffic.patrolPool, "cars the law has").toBe(0);
    field.roped.clear();
    runSeconds(field, traffic, clock, 1);
    expect(call(), "the next call, with it cut loose beside him").toBe(null);
    expect(hypot2(car.group.position.x - x, car.group.position.z - z), "metres it went").toBeLessThan(1);
    field.cars[0]!.stand(x + 3 * KERB_KEEP, z, 0);
    runSeconds(field, traffic, clock, 5);
    expect(traffic.patrolPool, "cars the law has with him far away").toBe(1);
    expect(call(), "a call then").not.toBe(null);
  });

  it("when a driver is dragged off the street and cut loose there, then he stays where he is and nobody waits for him (he drove straight back through the houses)", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const clock = new Clock();
    const handle = traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    runSeconds(field, traffic, clock, 6);
    const car = field.cars[handle.index]!;
    expect(car.speed, "control: he is on his way (m/s)").toBeGreaterThan(1);
    field.roped.add(handle.index);
    runSeconds(field, traffic, clock, 1);
    const left = { x: car.group.position.x + 25, z: car.group.position.z + 25 };
    car.stand(left.x, left.z, 1);
    field.cars[0]!.stand(left.x + 8, left.z, 0);
    field.roped.clear();
    runSeconds(field, traffic, clock, 10);
    expect(hypot2(car.group.position.x - left.x, car.group.position.z - left.z), "metres he went by himself").toBeLessThan(1);
    expect(handle.lost, "his trip is off").toBe(true);
    expect(traffic.isEmptyCar(handle.index), "he sits in it").toBe(false);
  });

  it("when a driver on his route is cut loose where no new way can be planned (inside a box with no street straight on), then he drives on as he was going", () => {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 1, kerb: 0 });
    const clock = new Clock();
    const handle = traffic.spawnDrivenCar(5, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    runSeconds(field, traffic, clock, 6);
    const car = field.cars[handle.index]!;
    field.roped.add(handle.index);
    runSeconds(field, traffic, clock, 1);
    vi.spyOn(traffic["movers"]["planner"], "planFrom").mockReturnValue(false);
    const { x, z } = car.group.position;
    field.roped.clear();
    runSeconds(field, traffic, clock, 5);
    expect(handle.lost, "his trip is off").toBe(false);
    expect(hypot2(car.group.position.x - x, car.group.position.z - z), "metres he drove on").toBeGreaterThan(5);
  });

  it("when a resident's kerb car is dragged off, then no clip of her is drawn at the empty space and its door stays shut", () => {
    const field = new FakeField();
    const traffic = makeTraffic(field, { movers: 0, kerb: 4 });
    const clock = new Clock();
    runSeconds(field, traffic, clock, 4);
    const spots = traffic.parkingSpots;
    const RESIDENT = 7;
    let spot = -1;
    for (let at = 0; at < spots.count; at++) if (spots.stays[at] !== 1 && (spot < 0 || hypot2(spots.x[at]!, spots.z[at]!) > hypot2(spots.x[spot]!, spots.z[spot]!))) spot = at;
    const clip = () => traffic.clipSpot(RESIDENT, spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, 0);
    expect(clip(), "control: her car stands there").toBe(spot);
    const id = traffic["kerb"].carAt(spot);
    field.cars[id]!.stand(spots.x[spot]! + 3 * OFF_SPACE_M, spots.z[spot]!, 0);
    field.roped.add(id);
    expect(clip(), "her clip").toBe(-1);
    expect(traffic.setCarDoor(RESIDENT, 1), "her door").toBe(false);
  });

  it("when a mover is queued behind a mover a walker holds, then both wait a game hour for him, both turn back within two, and neither is ever put away in view", () => {
    const run = lane();
    const lead = run.field.cars[run.first]!;
    run.sight.watched = false;
    const second = run.traffic.spawnDrivenCar(4, run.traffic.nearestSpot(HOME.x, HOME.z), run.traffic.nearestSpot(WORK.x, WORK.z))!;
    run.sight.watched = true;
    run.walkers.x[0] = lead.group.position.x + detSin(lead.yaw) * AHEAD_M;
    run.walkers.z[0] = lead.group.position.z + detCos(lead.yaw) * AHEAD_M;
    run.walkers.count = 1;
    runSeconds(run.field, run.traffic, run.clock, SETTLED_S + 3 * GAP_S);
    const moved = movedWhile(run, [run.first, second.index], 60 - SETTLED_S);
    expect(moved[0], "the leader stayed for a game hour").toBeLessThan(1);
    expect(moved[1], "and the car queued behind him").toBeLessThan(1);
    const seen = watchHeld(run, [run.first, second.index], 2 * LONGEST_WAIT_S);
    expect(seen.putAway, "one was put away").toBe(false);
    expect(Math.max(...seen.stood) + 60 - SETTLED_S, "seconds the longer of the two stood at one spot").toBeLessThan(LONGEST_WAIT_S + SETTLED_S);
  });
});

describe("given two cars of the traffic tied together by a cable in a street, their drivers at the wheel, a player in view of them", () => {
  const LONGEST_WAIT_S = 120;
  const DAY_PART_S = 420;
  const TOWED_MPS = 2;
  const TOWED_SECONDS = 8;
  const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
  const junction = junctionIndex(network, 1, 1);
  const middleZ = network.junctionZ[junction]!;
  /** Where the pair's first car stands: in the street of row 1, 65 m before its second junction. */
  const pairX = network.junctionX[junction]! - 65;
  const { laneOffset: IN_LANE, boxHalf } = network;
  const AT_KERB = boxHalf - 0.9;

  /** That street with the pair in it: each car so far (m) on from `pairX`, so far right of the street's middle, facing east on the right of it and west on the left; and trips along it both ways. */
  function street(...places: readonly [readonly [along: number, right: number], readonly [along: number, right: number]]) {
    const field = quietField();
    const sight = new WatchedSight(field.ports);
    const traffic = new OpenWorldTraffic([], field.ports, sight, { movers: 10, kerb: 0, patrol: 2, ambulance: 0, service: 0 }, null);
    const clock = new Clock();
    const { laneStart } = traffic.parkingSpots;
    const spotIn = (column: number, row: number, heading: number, at: number): number => laneStart[junctionIndex(network, column, row) * HEADING_COUNT + heading]! + at;
    const drive = (from: number, to: number, urgent = false, resident = -1): DrivenCar => {
      // The pool's parked cars are the ones sent: none is taken from under somebody's eyes.
      sight.watched = false;
      const car = traffic.spawnDrivenCar(resident, from, to, { urgent });
      sight.watched = true;
      must(car, "a car sets off");
      return car;
    };
    const eastward = (at: number, urgent = false, resident = -1): DrivenCar => drive(spotIn(0, 1, HEADING.east, 1), spotIn(1, 1, HEADING.east, at), urgent, resident);
    const westward = (at: number): DrivenCar => drive(spotIn(1, 1, HEADING.west, 1), spotIn(0, 1, HEADING.west, at));
    /** From the street south of it, by a right turn at its first junction. */
    const fromSouth = (at: number): DrivenCar => drive(spotIn(0, 2, HEADING.north, 1), spotIn(1, 1, HEADING.east, at));
    const pair: DrivenCar[] = [];
    for (let sent = 0; sent < places.length; sent++) {
      pair.push(eastward(8 + sent));
      runSeconds(field, traffic, clock, 3);
    }
    for (const [at, [along, right]] of places.entries()) field.cars[pair[at]!.index]!.stand(pairX + along, middleZ + right, right > 0 ? Math.PI / 2 : -Math.PI / 2);
    field.tie(pair[0]!.index, pair[1]!.index);
    return { field, sight, traffic, clock, eastward, westward, fromSouth, pair };
  }

  type Way = {
    /** Crowd seconds: first past the pair in the street, first seen facing back the way it came in it (Infinity: never). */
    pastAt: number;
    turnedAt: number;
    /** How often it came up to the pair, and the longest (s) it stood within 3 m of one spot. */
    visits: number;
    stood: number;
  };

  /** Runs `seconds`, or until all of `cars` are at their spaces, and tells how it went: each one's way, whether one vanished, and how near (m) any came to another car. */
  function watch(run: ReturnType<typeof street>, cars: readonly DrivenCar[], seconds: number, each?: () => void) {
    const { field, clock } = run;
    const seen = { vanished: false, clear: Infinity, ways: cars.map((): Way => ({ pastAt: Infinity, turnedAt: Infinity, visits: 0, stood: 0 })) };
    const from = cars.map(() => ({ x: Infinity, z: 0, at: 0, isNear: false, facing: 0 }));
    for (const end = clock.seconds + seconds; clock.seconds < end && cars.some((car) => !car.arrived); ) {
      stepField(field, run.traffic, clock);
      each?.();
      for (const [at, car] of cars.entries()) {
        const body = field.cars[car.index]!;
        const { x, z } = body.group.position;
        const way = seen.ways[at]!;
        const last = from[at]!;
        seen.vanished ||= body.stored || car.lost;
        if (car.arrived || hypot2(x - last.x, z - last.z) > 3) Object.assign(last, { x, z, at: clock.seconds });
        way.stood = Math.max(way.stood, clock.seconds - last.at);
        const isIn = Math.abs(z - middleZ) < boxHalf && Math.abs(pairX - x) < 60;
        // Which way it goes the first time it is in the street.
        if (isIn && last.facing === 0 && Math.abs(detSin(body.yaw)) > 0.9) last.facing = Math.sign(detSin(body.yaw));
        const before = (pairX - x) * last.facing;
        if (isIn && before < -20 && way.visits > 0) way.pastAt = Math.min(way.pastAt, clock.seconds);
        if (isIn && way.visits > 0 && detSin(body.yaw) * last.facing < -0.7) way.turnedAt = Math.min(way.turnedAt, clock.seconds);
        if (isIn && before > 0 && before < 25 && !last.isNear) way.visits++;
        last.isNear = isIn && before > 0 && before < (last.isNear ? 45 : 25);
        const mine = body.snapshot(car.index);
        for (let id = 1; id < field.cars.length; id++) if (id !== car.index && !field.cars[id]!.stored) seen.clear = Math.min(seen.clear, cornerGap(mine, field.cars[id]!.snapshot(id)), cornerGap(field.cars[id]!.snapshot(id), mine));
      }
    }
    return seen;
  }

  it("when the pair stands in one lane, 13 m apart, then the cars behind go round both, one after the other, none turning back, and park where they were going", () => {
    const run = street([0, IN_LANE], [13, IN_LANE]);
    const cars: DrivenCar[] = [];
    for (let sent = 0; sent < 3; sent++) {
      cars.push(run.eastward(2 + 2 * sent));
      runSeconds(run.field, run.traffic, run.clock, 5);
    }
    const seen = watch(run, cars, DAY_PART_S);
    expect(cars.map((car) => car.arrived), "parked").toEqual([true, true, true]);
    expect(seen.ways.some((way) => way.turnedAt < Infinity), "one turned back").toBe(false);
    expect(seen.ways.every((way) => way.pastAt < Infinity), "all went past the pair").toBe(true);
    expect(seen.vanished, "one was put away").toBe(false);
    expect(seen.clear, "metres between any two at their nearest").toBeGreaterThan(0.1);
  });

  it("when the pair stands in one lane, 32 m apart, then the car behind stays out in the other lane past both: it does not turn in between them, over the cable", () => {
    const run = street([0, IN_LANE], [32, IN_LANE]);
    const car = run.eastward(2);
    const { position } = run.field.cars[car.index]!.group;
    let nearest = Infinity;
    const seen = watch(run, [car], DAY_PART_S, () => {
      if (position.x > pairX + 3 && position.x < pairX + 29) nearest = Math.min(nearest, middleZ + IN_LANE - position.z);
    });
    expect(seen.ways[0]!.pastAt, "past them at crowd second").toBeLessThan(Infinity);
    expect(nearest, "metres its middle kept to the cable").toBeGreaterThan(1.2);
  });

  it("when the pair stands at the two kerbs and only the cable lies across the road, then nobody drives over it, from either side: all turn back and park", () => {
    const run = street([0, AT_KERB], [1, -AT_KERB]);
    const cars = [run.eastward(2), run.westward(2)];
    const seen = watch(run, cars, 2 * DAY_PART_S);
    expect(seen.ways.some((way) => way.pastAt < Infinity), "one drove over it").toBe(false);
    expect(seen.ways.every((way) => way.visits > 0), "control: both came up to it").toBe(true);
    expect(cars.every((car) => car.arrived), "both parked").toBe(true);
  });

  it("when one of the pair stands in the lane and the cable runs from it over the other lane to a car at the far kerb, then the driver behind sees that no way leads round: he never pulls out, and turns back", () => {
    const run = street([0, IN_LANE], [5, -AT_KERB]);
    const car = run.eastward(2);
    let pulledOut = false;
    const seen = watch(run, [car], DAY_PART_S, () => {
      pulledOut ||= run.traffic["driver"].pass.passes(car.index);
    });
    expect(seen.ways[0]!.visits, "control: he came up to it").toBe(1);
    expect(pulledOut, "he set out to go round").toBe(false);
    expect(seen.ways[0]!.turnedAt, "turned back at crowd second").toBeLessThan(Infinity);
  });

  it("when the first tows the second down the street at 2 m/s and waits 40 s, as at a red light, then the car behind follows them and does not pull out", () => {
    const run = street([0, IN_LANE], [-13, IN_LANE]);
    const { field, traffic, clock, pair } = run;
    const [lead, load] = [field.cars[pair[0]!.index]!, field.cars[pair[1]!.index]!];
    field.letTiedGo();
    const behind = run.eastward(2);
    let out = 0;
    let gap = Infinity;
    const startsAt = clock.seconds;
    runSeconds(field, traffic, clock, TOWED_SECONDS + 40, () => {
      // It stops in the middle of the street, where there would be a way round.
      const isTowing = clock.seconds - startsAt < TOWED_SECONDS;
      const along = TOWED_MPS * Math.min(TOWED_SECONDS, clock.seconds - startsAt);
      lead.stand(pairX + along, middleZ + IN_LANE, Math.PI / 2);
      load.stand(pairX + along - 13, middleZ + IN_LANE, Math.PI / 2);
      for (const car of [lead, load]) car.velocity.x = isTowing ? TOWED_MPS : 0;
      const { x, z } = field.cars[behind.index]!.group.position;
      // Its pull-out from the kerb is not a way round anybody.
      if (x < pairX - 35) return;
      out = Math.max(out, middleZ + IN_LANE - z);
      gap = Math.min(gap, load.group.position.x - x);
    });
    expect(gap, "control: metres it came up behind them").toBeLessThan(25);
    expect(out, "metres it was out of its lane").toBeLessThan(1);
  });

  it("when the pair stands across both lanes, then the street empties from both sides, nobody standing two game hours: nobody gets through or vanishes, nobody comes twice, and all park", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const cars: DrivenCar[] = [];
    for (let sent = 0; sent < 3; sent++) {
      cars.push(run.eastward(2 + 2 * sent), run.westward(2 + 2 * sent));
      runSeconds(run.field, run.traffic, run.clock, 6);
    }
    const seen = watch(run, cars, 2 * DAY_PART_S);
    expect(cars.every((car) => car.arrived), "all parked").toBe(true);
    expect(seen.vanished, "one was put away").toBe(false);
    expect(seen.ways.every((way) => way.pastAt === Infinity), "nobody got through").toBe(true);
    expect(Math.max(...seen.ways.map((way) => way.stood)), "the longest (s) one stood at one spot").toBeLessThan(LONGEST_WAIT_S);
    expect(Math.max(...seen.ways.map((way) => way.visits)), "the most times one came up to the pair").toBeLessThanOrEqual(1);
    expect(seen.clear, "metres between any two at their nearest").toBeGreaterThan(0.1);
  });

  it("when a careful driver before the pair across both lanes is given a new way every 20 s, as one held before his light is at every green, then he turns back within two game hours all the same", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const { traffic, clock } = run;
    const car = run.eastward(2);
    traffic["driver"].back.temper[car.index] = 0;
    const goals = traffic.parkingSpots.laneStart[junction * HEADING_COUNT + HEADING.east]!;
    let given = 0;
    let next = clock.seconds + 20;
    const [way] = watch(run, [car], DAY_PART_S, () => {
      if (clock.seconds < next || traffic["driver"].back.isBusy(car.index)) return;
      next = clock.seconds + 20;
      if (traffic.redirect(car, goals + 4 + (given % 2))) given++;
    }).ways;
    expect(given, "control: new ways he was given").toBeGreaterThan(3);
    expect(way!.turnedAt, "turned back at crowd second").toBeLessThan(Infinity);
    expect(way!.stood, "the longest (s) he stood at one spot").toBeLessThan(LONGEST_WAIT_S);
  });

  it("when a street is shut 12 m past the crossing a car turns in from, then the car, its tail still in the crossing, gets out of it and parks: it stands there for no two game hours and is not put away", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const { field, traffic } = run;
    // Two cars nobody drives across the mouth of the street, far from the pair.
    const mouthX = network.junctionX[junctionIndex(network, 0, 1)]! + 12;
    field.ports.ensureCars(field.cars.length + 2, () => null);
    for (const [id, right] of [[field.cars.length - 2, 2.4], [field.cars.length - 1, -2.4]] as const) {
      field.seats.add(id);
      field.cars[id]!.stored = false;
      field.cars[id]!.stand(mouthX, middleZ + right, 0);
    }
    const car = run.fromSouth(2);
    traffic["driver"].back.temper[car.index] = 1;
    const body = field.cars[car.index]!;
    const edgeX = mouthX - 12;
    let west = Infinity;
    const seen = watch(run, [car], DAY_PART_S, () => {
      const { x, z } = body.group.position;
      if (x < edgeX + 12 && Math.abs(z - middleZ) < boxHalf) west = Math.min(west, x - edgeX - HALF_LONG * Math.abs(detSin(body.yaw)) - HALF_WIDE * Math.abs(detCos(body.yaw)));
    });
    // Its tail comes to a stand at the kerb, a hand's breadth more or less.
    expect(west, "metres its body reached west of the crossing's middle, where no street goes on").toBeGreaterThan(-boxHalf - 0.1);
    expect(car.arrived, "parked").toBe(true);
    expect(seen.vanished, "put away").toBe(false);
    expect(seen.ways[0]!.stood, "the longest (s) it stood at one spot").toBeLessThan(LONGEST_WAIT_S);
  });

  it("when a driver before the pair can go neither on nor back, a car behind him and people beside him, then he is not taken away while a player looks on, and is as soon as nobody does", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const { field, traffic, clock } = run;
    const car = run.eastward(2);
    const body = field.cars[car.index]!;
    runSeconds(field, traffic, clock, 20);
    const { x } = body.group.position;
    const PEOPLE = 8;
    traffic.setPeople(peopleAt(Float32Array.from({ length: PEOPLE }, (_, at) => x + 8 - 3 * at), new Float32Array(PEOPLE).fill(middleZ - IN_LANE)));
    field.cars[0]!.stand(x - 6, middleZ + IN_LANE, Math.PI / 2);
    const stands = clock.seconds;
    let goneAt = Infinity;
    runSeconds(field, traffic, clock, 200, () => {
      if (body.stored || hypot2(body.group.position.x - x, body.group.position.z - middleZ) > 20) goneAt = Math.min(goneAt, clock.seconds - stands);
    });
    expect(goneAt, "seconds until he was gone, a player looking on").toBe(Infinity);
    run.sight.watched = false;
    field.cars[0]!.stand(4000, 4000, 0);
    runSeconds(field, traffic, clock, 1);
    expect(body.stored || hypot2(body.group.position.x - x, body.group.position.z - middleZ) > 20, "gone once nobody looks").toBe(true);
  });

  it("when a driver has backed down the shut street past where his trip began and can turn nowhere, for people stand all along it, then he goes on from where he is and stops behind a car that has come to stand before him", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const { field, traffic, clock } = run;
    const car = run.eastward(2);
    const body = field.cars[car.index]!;
    const startX = body.group.position.x;
    const { back } = traffic["driver"];
    const PEOPLE = 14;
    traffic.setPeople(peopleAt(Float32Array.from({ length: PEOPLE }, (_, at) => pairX - 6 - 5 * at), new Float32Array(PEOPLE).fill(middleZ - IN_LANE)));
    let backed = false;
    for (const end = clock.seconds + DAY_PART_S; clock.seconds < end && !(backed && !back.isBusy(car.index)); ) {
      stepField(field, traffic, clock);
      backed ||= back.isBusy(car.index);
    }
    const { x } = body.group.position;
    expect(x, "control: he is behind where his trip began").toBeLessThan(startX - 5);
    expect(Math.sin(body.yaw), "control: he has not turned").toBeGreaterThan(0.9);
    field.cars[0]!.stand(x + 9, middleZ + IN_LANE, Math.PI / 2);
    let clear = Infinity;
    runSeconds(field, traffic, clock, 6, () => {
      clear = Math.min(clear, cornerGap(body.snapshot(car.index), field.cars[0]!.snapshot(0)), cornerGap(field.cars[0]!.snapshot(0), body.snapshot(car.index)));
    });
    expect(clear, "metres to that car at the nearest").toBeGreaterThan(1);
  });

  it("when three cars stand in a queue before the pair across both lanes, then the last turns back first and the first last", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const cars: DrivenCar[] = [];
    for (let sent = 0; sent < 3; sent++) {
      cars.push(run.eastward(2 + 2 * sent));
      runSeconds(run.field, run.traffic, run.clock, 5);
    }
    const [first, second, third] = watch(run, cars, DAY_PART_S).ways.map((way) => way.turnedAt);
    expect(first!, "the first turned at crowd second").toBeLessThan(Infinity);
    expect(second!, "the second before it").toBeLessThan(first!);
    expect(third!, "the third before that").toBeLessThan(second!);
  });

  it("when a car comes to the mouth of the street after another gave up in it, then its driver sees that it is shut and goes another way; before that he drives in", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    const early = run.fromSouth(2);
    const before = watch(run, [early], DAY_PART_S);
    expect(before.ways[0]!.visits, "control: the first one drove up to the pair").toBe(1);
    const late = run.fromSouth(4);
    const after = watch(run, [late], DAY_PART_S);
    expect(late.arrived, "the later one parked").toBe(true);
    expect(after.ways[0]!.visits, "times it drove up to the pair").toBe(0);
  });

  it("when a hothead stands before the shut street, then he turns back at least 20 s before a careful driver does", () => {
    const turnedAfter = (aggression: number): number => {
      const run = street([0, IN_LANE], [2, -IN_LANE]);
      run.traffic.setTempers(() => aggression);
      // The pair has lain there a while: until it has, nobody knows whether it is only being towed.
      runSeconds(run.field, run.traffic, run.clock, 60);
      const startsAt = run.clock.seconds;
      return watch(run, [run.eastward(2, false, 7)], DAY_PART_S).ways[0]!.turnedAt - startsAt;
    };
    const [hothead, careful] = [turnedAfter(1), turnedAfter(0)];
    expect(careful, "the careful one turned after (s)").toBeLessThan(LONGEST_WAIT_S + 20);
    expect(hothead, "the hothead").toBeLessThan(careful - 20);
  });

  it("when a patrol car on a call comes up behind a queue at the pair, then it is past queue and pair 30 s after it set off, and the cars that stood there first go after it", () => {
    const run = street([0, IN_LANE], [13, IN_LANE]);
    const queue = [run.eastward(2)];
    runSeconds(run.field, run.traffic, run.clock, 5);
    queue.push(run.eastward(4));
    runSeconds(run.field, run.traffic, run.clock, 6);
    const startsAt = run.clock.seconds;
    const [patrol, ...stood] = watch(run, [run.eastward(6, true), ...queue], DAY_PART_S).ways;
    expect(patrol!.pastAt - startsAt, "seconds from its start until it was past").toBeLessThan(30);
    expect(Math.min(...stood.map((way) => way.pastAt)), "the first of the others past at crowd second").toBeGreaterThan(patrol!.pastAt);
  });

  it("when a patrol car on a call stops behind a car that is about to go round the pair, then that one lets it go first", () => {
    const run = street([0, IN_LANE], [13, IN_LANE]);
    runSeconds(run.field, run.traffic, run.clock, 60);
    const car = run.eastward(2);
    runSeconds(run.field, run.traffic, run.clock, 3.5);
    const [patrol, other] = watch(run, [run.eastward(6, true), car], DAY_PART_S).ways;
    expect(other!.pastAt, "control: the other one went past too").toBeLessThan(Infinity);
    expect(patrol!.pastAt, "the patrol car past at crowd second").toBeLessThan(other!.pastAt);
  });

  it("when a patrol car on a call finds both lanes shut, then it has turned within 30 s, however careful a driver sits in it", () => {
    const run = street([0, IN_LANE], [2, -IN_LANE]);
    runSeconds(run.field, run.traffic, run.clock, 60);
    const startsAt = run.clock.seconds;
    const car = run.eastward(6, true);
    run.traffic["driver"].back.temper[car.index] = 0;
    const [patrol] = watch(run, [car], DAY_PART_S).ways;
    expect(patrol!.visits, "control: it came up to the pair").toBeGreaterThan(0);
    expect(patrol!.turnedAt - startsAt, "seconds from its start").toBeLessThan(30);
  });
});

describe("given people on the streets and a car of the traffic on its trip", () => {
  const AHEAD_M = 30;
  const WAIT_S = 8;
  const UNDER_WAY_MPS = 2;

  function onTheWay(): { field: FakeField; traffic: OpenWorldTraffic; clock: Clock; car: DrivenCar; people: PeopleField } {
    const field = quietField();
    const traffic = makeTraffic(field, { movers: 3, kerb: 0 });
    const car = traffic.spawnDrivenCar(3, traffic.nearestSpot(HOME.x, HOME.z), traffic.nearestSpot(WORK.x, WORK.z))!;
    const people = peopleAt(new Float32Array(1), new Float32Array(1), 0);
    traffic.setPeople(people);
    return { field, traffic, clock: new Clock(), car, people };
  }

  it("when its resident's own thing stands in the space it goes to, then it stops in its lane 6 to 10 m short of it and waits there; when it is gone, it parks", () => {
    const { field, traffic, clock, car } = onTheWay();
    const { parkingSpots } = traffic;
    const to = traffic["movers"].spotOf(car.index);
    const body = field.cars[car.index]!;
    const short = (): number => hypot2(body.group.position.x - parkingSpots.x[to]!, body.group.position.z - parkingSpots.z[to]!);
    traffic.haltFor(3);
    for (let waited = 0; waited < MOST_SECONDS && (short() > 12 || body.speed > 0.1); waited++) runSeconds(field, traffic, clock, 1);
    expect(short(), "m short of it").toBeGreaterThan(6);
    expect(short(), "m short of it").toBeLessThan(10);
    const was = short();
    runSeconds(field, traffic, clock, 60);
    expect(Math.abs(short() - was), "m it rolled meanwhile").toBeLessThan(0.5);
    traffic.haltFor(-1);
    for (let waited = 0; waited < 60 && !car.arrived; waited++) runSeconds(field, traffic, clock, 1);
    expect(car.arrived, "parked").toBe(true);
    expect(short(), "m from its middle").toBeLessThan(SPOT_REACH);
  });

  it("when someone steps into its lane ahead, then the car stops short of her and waits, and goes on when she has crossed", () => {
    const { field, traffic, clock, car, people } = onTheWay();
    runSeconds(field, traffic, clock, 6);
    const body = field.cars[car.index]!;
    expect(body.speed, "it is under way").toBeGreaterThan(3);
    people.x[0] = body.group.position.x + detSin(body.yaw) * AHEAD_M;
    people.z[0] = body.group.position.z + detCos(body.yaw) * AHEAD_M;
    people.shown[0] = 1;
    runSeconds(field, traffic, clock, WAIT_S);
    expect(body.speed, "it waits for her").toBeLessThan(0.3);
    expect(hypot2(people.x[0]! - body.group.position.x, people.z[0]! - body.group.position.z), "clear of her").toBeGreaterThan(PERSON_GAP - 1);
    people.shown[0] = 0;
    // The signal ahead may be red for a while (the clock is early in the cycle): the wait is up to a whole cycle.
    for (let waited = 0; waited < CYCLE_SECONDS && body.speed < UNDER_WAY_MPS; waited++) runSeconds(field, traffic, clock, 1);
    expect(body.speed, "it is under way again").toBeGreaterThan(UNDER_WAY_MPS);
  });
});
