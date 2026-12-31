import { beforeAll, describe, expect, it } from "vitest";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { dayOf, hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import { EVENT_KIND, FLAG, NEED, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { POPULATION, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { ageOf, isNamed } from "../ai/civilians/civilian-state.ts";
import { isPerson } from "../ai/civilians/crowd-poses.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { WEAR } from "../ai/civilians/civilian-marks.ts";
import { HOUSE_CLOTHES, OUTING_WEAR, WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { fillCommuterFeed } from "../ai/civilians/society-commuters.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { CREW_CALL, isOnCall, isOnTowDuty } from "../ai/civilians/society-tow.ts";
import { REV_SECONDS } from "../ai/openworld-traffic/getaway-driver.ts";
import type { OpenWorldTraffic } from "../ai/openworld-traffic/openworld-traffic.ts";
import { AMBULANCE_CARS, KERB_CARS, MOVER_CARS, PATROL_CARS } from "../ai/openworld-traffic/traffic-constants.ts";
import { Clock, emptyFeed, FakeField, makeTraffic, stepField } from "../ai/openworld-traffic/traffic-world.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { packSeats, readSeats, SEATS_NOTICE } from "../net/seats-codec.ts";
import { blankStrike, felled } from "../scenes/figure-strike.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { SeatTable } from "../scenes/seat-table.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { MAX_SEATS, SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../world/openworld/openworld-programme.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import { type DriverLook, OUTFIT } from "../present/driver-look.ts";
import { CarPeople } from "./engine-openworld-car-people.ts";

const map = buildOpenWorldMap(layOutLots());
const PEOPLE = 150;
/** A game day (s). */
const DAY_S = 1440;
/** The city is stepped in these seconds, from five in the morning up to this one, seven the next: a day's trips are in it, and at its end several people are at home with time for a round. */
const STEP = 0.5;
const UNTIL = 1560;
/** The pool's cars: the first few go about town, the rest are residents' own. */
const FIRST_POOL = 8;
const ABOUT = 4;
/** The seconds each trip of theirs has left, at any time: as long as the longest ones are. */
const LONG_TRIP = 240;

/** What `CarPeople` asks of the traffic: cars about town (`ABOUT` of them, each on one long trip after another), and residents' cars, the rest of the pool given to the first owners there are. */
function trafficOf(crowd: CivilianCrowd) {
  const owners: number[] = [];
  const { state } = crowd;
  for (let resident = state.cast.length; resident < state.capacity; resident++) if ((state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hasCar) !== 0) owners.push(resident);
  const out = { left: new Set<number>(), parked: new Set<number>(), watched: new Set<number>() };
  const about = (car: number) => car >= FIRST_POOL && car < FIRST_POOL + ABOUT;
  const traffic = {
    cityOwnerOf: (car: number) => (car >= FIRST_POOL + ABOUT ? (owners[car - FIRST_POOL - ABOUT] ?? -1) : -1),
    goesAbout: (car: number) => about(car) && !out.parked.has(car),
    isLeftBehind: (car: number) => out.left.has(car),
    isStolen: () => false,
    isStolenParked: () => false,
    isUnwatched: (car: number) => !out.watched.has(car),
    secondsLeft: () => LONG_TRIP,
  } as unknown as OpenWorldTraffic;
  return { traffic, ...out };
}

/** One machine's crowd, its copy of the seat table, and who sits in the cars by them. */
function machine(seed = 7) {
  const table = new SeatTable();
  const crowd = newCrowd(map, PEOPLE, seed);
  const people = new CarPeople(() => table);
  people.start(crowd);
  return { table, crowd, people };
}

type Machine = ReturnType<typeof machine>;

/** Everybody in every seat, as this machine has it. */
function seatsOf({ people }: Machine): string {
  const seats: string[] = [];
  for (let car = 0; car < MAX_CARS; car++) for (let seat = 0; seat < MAX_SEATS; seat++) if (people.occupantAt(car, seat) >= 0) seats.push(`${car}/${seat}: ${people.occupantAt(car, seat)}`);
  return seats.join(", ");
}

/** The guest hears what the host has to tell, and both stand at `seconds`. */
function stepBoth(host: Machine, guest: Machine, traffic: OpenWorldTraffic, seconds: number): void {
  host.crowd.step(seconds, [], true);
  host.people.read();
  host.people.note(traffic);
  tell(host, guest, seconds);
}

function tell(host: Machine, guest: Machine, seconds: number): void {
  readSeats(packSeats(host.table, SEATS_NOTICE.none), guest.table);
  guest.crowd.hear(host.crowd.eventLog());
  guest.crowd.step(seconds, [], false);
  guest.people.read();
}

describe("given a car somebody got away from the police in", () => {
  // mutation: sed -i 's/^    if (code >= GETAWAY_CODE) return seat === SEAT_DRIVER ? this.getawayDriverOf(carIndex) : NOBODY;$//' src/game/engine/engine-openworld-car-people.ts
  it("when the guest has the host's word of it, then both have her at its wheel and nobody in its other seats, until she comes out of it", () => {
    const host = machine();
    const guest = machine();
    const CAR = FIRST_POOL + ABOUT;
    const thief = host.crowd.state.cast.length + 20;
    const { traffic } = trafficOf(host.crowd);
    Object.assign(traffic, { isStolen: (car: number) => car === CAR, occupantAt: (car: number, seat: number) => (car === CAR && seat === SEAT_DRIVER ? thief : -1) });
    stepBoth(host, guest, traffic, 1);
    for (const { people } of [host, guest]) expect([people.occupantAt(CAR, SEAT_DRIVER), people.takenMask(CAR), people.getawayCarOf(thief)].join(), "at the wheel, seats taken, her car").toBe([thief, 1 << SEAT_DRIVER, CAR].join());
    host.crowd.putOut(thief, OUT_HOW.fled, { x: 4, y: 0, z: 4 }, { x: 1, z: 0 });
    tell(host, guest, 1.5);
    for (const { people } of [host, guest]) expect(people.occupantAt(CAR, SEAT_DRIVER), "out of it").toBe(-1);
  });

  // mutation: sed -i 's/^    if (this.revved\[carIndex\]! >= REV_SECONDS) return false;$//' src/game/engine/engine-openworld-car-people.ts
  it("when the guest hears of it, then her engine screams there for as long as the host's does, once, and not in a car that is under way already", () => {
    const host = machine();
    const guest = machine();
    const [CAR, UNDER_WAY] = [FIRST_POOL + ABOUT, FIRST_POOL + ABOUT + 1];
    const thief = host.crowd.state.cast.length + 20;
    const { traffic } = trafficOf(host.crowd);
    const isStolen = (car: number): boolean => car === CAR || car === UNDER_WAY;
    Object.assign(traffic, { isStolen, occupantAt: (car: number, seat: number) => (isStolen(car) && seat === SEAT_DRIVER ? thief + car - CAR : -1) });
    const screams = (car: number, speed: number): number => {
      let seconds = 0;
      for (let frame = 0; frame < 3 * FRAME_HZ; frame++) if (guest.people.revsUp(car, { velocity: { x: speed, z: 0 } }, 1 / FRAME_HZ)) seconds += 1 / FRAME_HZ;
      return seconds;
    };
    expect(screams(CAR, 0), "before he hears of it (s)").toBe(0);
    stepBoth(host, guest, traffic, 1);
    expect(screams(CAR, 0), "after it (s)").toBeCloseTo(REV_SECONDS, 1);
    expect(screams(CAR, 0), "a second time (s)").toBe(0);
    expect(screams(UNDER_WAY, 12), "in one under way (s)").toBe(0);
  });
});

describe("given cars that set out about town at five in the morning, when nobody has time for a round", () => {
  // mutation: sed -i 's/ \&\& this.about(car) === NOBODY \&\& traffic.isUnwatched(car));/ \&\& this.about(car) === NOBODY);/' src/game/engine/engine-openworld-car-people.ts
  it("when somebody has time later, then a car nobody looks at gets her as its driver, and one that is watched keeps the figure it has", () => {
    const { crowd, people } = machine();
    const { traffic, watched } = trafficOf(crowd);
    watched.add(FIRST_POOL);
    const run = (until: number): void => {
      for (let seconds = crowd.crowdSeconds + STEP; seconds <= until; seconds += STEP) {
        crowd.step(seconds, [], true);
        people.read();
        people.note(traffic);
      }
    };
    run(STEP);
    for (let car = 0; car < ABOUT; car++) expect(people.occupantAt(FIRST_POOL + car, SEAT_DRIVER), `control: car ${car} as it sets out`).toBe(-1);
    // Nine o'clock: breakfast is over in every house.
    run(240);
    expect(people.occupantAt(FIRST_POOL, SEAT_DRIVER), "the watched one at nine").toBe(-1);
    for (let car = 1; car < ABOUT; car++) expect(people.occupantAt(FIRST_POOL + car, SEAT_DRIVER), `car ${car} at nine`).toBeGreaterThanOrEqual(0);
  });

  // mutation: sed -i 's/(asksAgain \&\& this.about(car) === NOBODY \&\& traffic/(asksAgain \&\& this.drivers[car] === NAMELESS \&\& traffic/' src/game/engine/engine-openworld-car-people.ts
  it("when a driver is called away while her car is still out, then a car nobody looks at is without one for ten seconds at most while somebody has the time, and one that is watched is given nobody else: it has a figure with no name until she herself is in again", () => {
    const CITIES = 8;
    let calledAway = 0;
    let calledFromWatched = 0;
    for (let seed = 1; seed <= CITIES; seed++) {
      const { crowd, people } = machine(seed);
      const { traffic, watched } = trafficOf(crowd);
      const wheel = (car: number): number => people.occupantAt(FIRST_POOL + car, SEAT_DRIVER);
      /** By car, who had the wheel a step ago, and for how long (s) it has had nobody though somebody was free for its whole trip. */
      const before = Array.from({ length: ABOUT }, () => -1);
      const idle = Array.from({ length: ABOUT }, () => 0);
      let longest = 0;
      let first = -1;
      const others = new Set<number>();
      for (let seconds = STEP; seconds <= 960; seconds += STEP) {
        crowd.step(seconds, [], true);
        people.read();
        people.note(traffic);
        const isAnyoneFree = people.spareTime() >= LONG_TRIP;
        for (let car = 0; car < ABOUT; car++) {
          const driver = wheel(car);
          if (before[car]! >= 0 && driver < 0) {
            if (car === 0) calledFromWatched++;
            else calledAway++;
          }
          before[car] = driver;
          idle[car] = driver < 0 && isAnyoneFree ? idle[car]! + STEP : 0;
          if (car > 0) longest = Math.max(longest, idle[car]!);
        }
        if (first < 0 && wheel(0) >= 0) {
          first = wheel(0);
          watched.add(FIRST_POOL);
        }
        if (first >= 0 && wheel(0) >= 0 && wheel(0) !== first) others.add(wheel(0));
      }
      expect(longest, `city ${seed}: seconds a car had nobody though somebody was free`).toBeLessThanOrEqual(10);
      expect([...others].join(), `city ${seed}: others at the wheel of the watched car`).toBe("");
    }
    expect(calledAway, "control: drivers called away").toBeGreaterThan(CITIES);
    expect(calledFromWatched, "control: called away from a watched car").toBeGreaterThan(0);
  });
});

/** The tow truck in the tests: a car of nobody's, out for as long (s) as a real trip takes; and how long (s) after it everybody has heard it is in. */
const TRUCK = FIRST_POOL - 2;
const TOW_TRIP = 300;
const HEARD = 10;

/** A host and a guest in the city `seed` whose garage has a tow truck. */
function towCity(seed: number) {
  const host = machine(seed);
  const guest = machine(seed);
  const { traffic } = trafficOf(host.crowd);
  const truck = { carIndex: -1 };
  Object.assign(traffic, { tow: truck, isStored: () => truck.carIndex < 0 });
  const step = (): void => stepBoth(host, guest, traffic, host.crowd.crowdSeconds + STEP);
  const garage = host.crowd.state.index.placeByName.get(PLACE_NAMES.garage);
  return {
    host,
    guest,
    truck,
    step,
    run: (seconds: number): void => {
      for (let at = 0; at < seconds; at += STEP) step();
    },
    /** `driver` sets out with it. */
    goOut: (driver: number): void => {
      truck.carIndex = TRUCK;
      host.people.takeTowTruck(TRUCK, driver);
    },
    comeIn: (): void => {
      host.people.leaveTowTruck(TRUCK);
      truck.carIndex = -1;
    },
    isGarages: (resident: number): boolean => host.crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work] === garage,
  };
}

/** A game day of trips of the tow truck, one after another, in the city `seed`: how many, by whom, and what must not be, by step and machine. */
function dayOfTrips(seed: number) {
  const { host, guest, step, run, goOut, comeIn, isGarages } = towCity(seed);
  const { state, poses } = host.crowd;
  const seen = { trips: 0, byGarage: 0, atNight: 0, fromBed: 0, nameless: 0, drawnToo: 0, underAge: 0, notBack: 0 };
  while (host.crowd.crowdSeconds < DAY_S) {
    step();
    const driver = host.people.towDriver();
    if (driver < 0) continue;
    const row = driver * RESIDENT_INT_STRIDE;
    const calledFrom = state.ints[row + RESIDENT_INT.place];
    const tick = tickAt(host.crowd.crowdSeconds);
    seen.trips++;
    if (isGarages(driver)) seen.byGarage++;
    if (hourOfDay(tick, state.startHour) < 5) seen.atNight++;
    if (poses.abed[driver] !== 0) seen.fromBed++;
    goOut(driver);
    for (let at = 0; at < TOW_TRIP; at += STEP) {
      step();
      for (const { people, crowd } of [host, guest]) {
        if (people.occupantAt(TRUCK, SEAT_DRIVER) !== driver) seen.nameless++;
        if (crowd.poses.shown[driver] !== 0 || crowd.poses.abed[driver] !== 0) seen.drawnToo++;
      }
      if (ageOf(state, driver, dayOf(tickAt(host.crowd.crowdSeconds), state.startHour)) < ADULT_AGE) seen.underAge++;
    }
    comeIn();
    run(HEARD);
    // Her next tick is hers to think again: she may have set out from there since.
    if (state.ints[row + RESIDENT_INT.fromPlace] !== calledFrom || isOnTowDuty(state, driver, tickAt(host.crowd.crowdSeconds)) || isOnTowDuty(guest.crowd.state, driver, tickAt(guest.crowd.crowdSeconds))) seen.notBack++;
  }
  return seen;
}

describe("given the garage's tow truck, which goes out by day and by night", () => {
  // mutation: sed -i 's/^  state.ints\[base + RESIDENT_INT.nextDecisionTick\] = until + 1;/  state.ints[base + RESIDENT_INT.nextDecisionTick] = tick + 1;/' src/game/ai/civilians/society-tow.ts
  // mutation: sed -i 's/ || this.isOnTow(resident)) ? resident : NOBODY;/) ? resident : NOBODY;/' src/game/engine/engine-openworld-car-people.ts
  it("when it is out all day long in four cities, then on every trip one living grown-up of the city is at its wheel from the bay to the bay, on the host's machine and the guest's, drawn nowhere else, called out of bed too, and back where she was called from after it", () => {
    const cities = [1, 2, 3, 4].map(dayOfTrips);
    const all = (what: keyof (typeof cities)[number]): number => cities.reduce((sum, city) => sum + city[what], 0);
    expect(cities.every(({ trips }) => trips >= 3), `control: trips by city: ${cities.map(({ trips }) => trips).join()}`).toBe(true);
    expect(all("atNight"), "control: trips at night").toBeGreaterThan(0);
    expect(all("fromBed"), "control: called out of bed").toBeGreaterThan(0);
    expect(all("nameless"), "steps with nobody, or somebody else, at the wheel").toBe(0);
    expect(all("drawnToo"), "steps she was drawn somewhere else").toBe(0);
    expect(all("underAge"), "steps with a child at the wheel").toBe(0);
    expect(all("notBack"), "trips she was not back from").toBe(0);
  });

  // mutation: sed -i 's/^  return atHome !== NOBODY ? atHome : other;/  return other;/' src/game/ai/civilians/society-tow.ts
  it("when it goes out at three in the morning in four cities, then somebody who works at the garage is got out of bed for it", () => {
    for (const seed of [1, 2, 3, 4]) {
      const { host, run, isGarages } = towCity(seed);
      while (hourOfDay(tickAt(host.crowd.crowdSeconds), host.crowd.state.startHour) !== 3) run(STEP);
      const driver = host.people.towDriver();
      expect([isGarages(driver), host.crowd.poses.abed[driver]].join(), `city ${seed}: the garage's, in bed`).toBe("true,1");
    }
  });

  // mutation: sed -i 's/ || (isDrawn \&\& isSeen(poses.x\[resident\]!, poses.z\[resident\]!))) continue;/) continue;/' src/game/ai/civilians/society-tow.ts
  it("when a player is near everybody, then nobody he could see is called, by day or in bed", () => {
    const { host, run } = towCity(1);
    const watched = new CarPeople(() => host.table, () => -1, () => true);
    watched.start(host.crowd);
    let called = 0;
    let before = 0;
    while (host.crowd.crowdSeconds < DAY_S) {
      run(HEARD);
      const driver = watched.towDriver();
      if (driver < 0) continue;
      called++;
      if (host.crowd.poses.shown[driver] !== 0 || host.crowd.poses.abed[driver] !== 0) before++;
    }
    expect(called, "control: somebody unseen was called").toBeGreaterThan(0);
    expect(before, "called from before his eyes").toBe(0);
  });

  // mutation: sed -i 's/^      if (!(state.hiddenUntilTick\[subject\]! > reactionTick)) continue;$//' src/game/ai/civilians/civilian-events.ts
  it("when she is hauled out of it on the way and the truck is told in after that, then she stays in the street, on both machines", () => {
    const { host, guest, run, step, goOut, comeIn } = towCity(1);
    run(STEP);
    while (host.people.towDriver() < 0) step();
    const driver = host.people.towDriver();
    goOut(driver);
    run(60);
    host.crowd.putOut(driver, OUT_HOW.fled, { x: 4, y: 0, z: 4 }, { x: 1, z: 0 });
    run(1);
    comeIn();
    let gone = 0;
    for (let at = 0; at < 2 * HEARD; at += STEP) {
      step();
      for (const { crowd } of [host, guest]) if (crowd.poses.shown[driver] === 0) gone++;
    }
    expect(gone, "steps she was not to be seen").toBe(0);
  });

  // mutation: sed -i '/^      this.callIn(crowd);$/d' src/game/engine/engine-openworld-car-people.ts
  it("when the truck is put away with her in it, then she has her day again", () => {
    const { host, truck, run, step, goOut } = towCity(1);
    run(STEP);
    while (host.people.towDriver() < 0) step();
    const driver = host.people.towDriver();
    goOut(driver);
    run(60);
    expect(isOnTowDuty(host.crowd.state, driver, tickAt(host.crowd.crowdSeconds)), "control: she is out with it").toBe(true);
    truck.carIndex = -1;
    run(3 * HEARD);
    expect(isOnTowDuty(host.crowd.state, driver, tickAt(host.crowd.crowdSeconds)), "half a minute later").toBe(false);
  });
});

describe.each([
  { truck: "street sweeper, out by night", service: SERVICE.sweeper, hour: 22, own: true },
  { truck: "ice cream truck, out in the afternoon", service: SERVICE.iceCream, hour: 16, own: false },
])("given the city's $truck", ({ service, hour, own }) => {
  const call = CREW_CALL[service]!;
  // mutation: sed -i 's/  \[EVENT_KIND.sweepOut\]: { depot: PLACE_NAMES.busStop,/  [EVENT_KIND.sweepOut]: { depot: PLACE_NAMES.garage,/' src/game/ai/civilians/society-tow.ts
  it("when it is out, then somebody of the city, one who works for its streets if it is theirs and one of them is free, is at its wheel on the host's machine, on a guest's and on the one of who joins, drawn nowhere on any, set down farther on as another car too, and is back after it", () => {
    let ofDepot = 0;
    for (const seed of [1, 2, 3, 4]) {
      const host = machine(seed);
      const guest = machine(seed);
      const { traffic } = trafficOf(host.crowd);
      let out = -1;
      const services = { crewedAs: (car: number): number => (car === out ? service : -1) };
      Object.assign(traffic, { services, isStored: () => false });
      const run = (seconds: number, each?: () => void): void => {
        for (let at = 0; at < seconds; at += STEP) {
          stepBoth(host, guest, traffic, host.crowd.crowdSeconds + STEP);
          each?.();
        }
      };
      const { state } = host.crowd;
      while (hourOfDay(tickAt(host.crowd.crowdSeconds), state.startHour) !== hour || host.people.towDriver(call) < 0) run(STEP);
      const driver = host.people.towDriver(call);
      const stop = state.index.placeByName.get(PLACE_NAMES.busStop)!;
      const isOwn = own && state.ints[driver * RESIDENT_INT_STRIDE + RESIDENT_INT.work] === stop;
      const { shown, atWheel } = host.crowd.poses;
      const hasOwn = own && Array.from({ length: state.capacity }, (_, resident) => resident).some((resident) => !isNamed(state, resident) && shown[resident] === 0 && atWheel[resident] === 0 && isOnCall(state, resident, stop, tickAt(host.crowd.crowdSeconds)));
      if (hasOwn) expect(isOwn, `city ${seed}: one of its own sweepers is free and drives`).toBe(true);
      if (isOwn) ofDepot++;
      let wrong = "";
      const check = (car: number, machines: readonly Machine[]): void => {
        for (const { people, crowd } of machines) if (people.occupantAt(car, SEAT_DRIVER) !== driver || crowd.poses.shown[driver] !== 0 || crowd.poses.abed[driver] !== 0) wrong += ` ${crowd.crowdSeconds}`;
      };
      const goOut = (car: number): void => {
        out = car;
        host.people.takeTowTruck(car, driver, call);
      };
      goOut(TRUCK);
      run(120, () => check(TRUCK, [host, guest]));
      goOut(TRUCK + 1);
      run(120, () => check(TRUCK + 1, [host, guest]));
      const joiner = machine(seed);
      // His first step is of the city before he has read the seats.
      for (let steps = 0; steps < 2; steps++) tell(host, joiner, host.crowd.crowdSeconds);
      check(TRUCK + 1, [joiner]);
      expect(wrong, `city ${seed}: seconds she was not at the wheel, or somewhere else too`).toBe("");
      expect(host.people.occupantAt(TRUCK, SEAT_DRIVER), "in the car she had").not.toBe(driver);
      for (const { crowd } of [host, guest]) expect(isOnTowDuty(crowd.state, driver, tickAt(crowd.crowdSeconds), call), "control: out with it").toBe(true);
      host.people.leaveTowTruck(TRUCK + 1);
      out = -1;
      run(HEARD);
      for (const { crowd } of [host, guest]) expect(isOnTowDuty(crowd.state, driver, tickAt(crowd.crowdSeconds), call), "out with it still").toBe(false);
    }
    expect(ofDepot > 0, "control: a city whose own sweeper drove").toBe(own);
  });
});

describe("given the city's sweepers, who work at the bus stop, out of doors", () => {
  // mutation: sed -i 's/^        if (poses.shown\[resident\] === 0 || state.map.places\[depot\]!.openAir === undefined) return resident;/        return resident;/' src/game/ai/civilians/society-tow.ts
  it("when a driver is looked for all day long, then nobody is taken who is drawn standing at the stop, and somebody else is found meanwhile", () => {
    const { crowd, people } = machine(2);
    const { state, poses } = crowd;
    const depot = state.index.placeByName.get(PLACE_NAMES.busStop)!;
    const stands = (resident: number): boolean => poses.shown[resident] !== 0 && state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] === depot;
    let vanished = 0;
    let others = 0;
    while (crowd.crowdSeconds < DAY_S) {
      crowd.step(crowd.crowdSeconds + STEP, [], true);
      let staffStand = 0;
      for (let resident = state.cast.length; resident < state.capacity; resident++) if (state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.work] === depot && stands(resident)) staffStand++;
      if (staffStand === 0) continue;
      const driver = people.towDriver(EVENT_KIND.sweepOut);
      if (driver >= 0 && stands(driver)) vanished++;
      else if (driver >= 0) others++;
    }
    expect(vanished, "times one was taken from the stop").toBe(0);
    expect(others, "control: times another was found with one of them standing there").toBeGreaterThan(0);
  });
});

/** From two to four in the afternoon in the city `seed` of `device`, a day old as the game opens it, with its real traffic, step by step: from three on, the cars out about town, those with somebody of the city at the wheel, and what must not be. */
function afternoon(device: "desktop" | "phone", seed: number) {
  const crowd = newCrowd(map, POPULATION[POPULATION_TIER[device]], seed);
  const { state, poses } = crowd;
  const table = new SeatTable();
  const people = new CarPeople(() => table);
  people.start(crowd);
  const clock = new Clock();
  const hour = (): number => hourOfDay(tickAt(clock.seconds), state.startHour);
  while (clock.seconds < DAY_S || hour() !== 14) crowd.step((clock.seconds += STEP), [], true);
  const feed = { ...emptyFeed(state.capacity), aboard: people };
  const field = new FakeField();
  field.cars[0]!.stand(0, 0, 0);
  const traffic = makeTraffic(field, { movers: MOVER_CARS[device], kerb: KERB_CARS[device], patrol: PATROL_CARS[device], ambulance: AMBULANCE_CARS[device] }, feed, map.places);
  traffic.setSpareTime(() => people.spareTime());
  const seen = { out: 0, named: 0, drawnToo: 0, twice: 0, atWork: 0 };
  for (let next = clock.seconds; hour() < 16; ) {
    if (clock.seconds >= next) {
      next += STEP;
      crowd.step(clock.seconds, [], true);
      fillCommuterFeed(state, tickAt(clock.seconds), feed.legs, feed.parked);
      people.read();
    }
    stepField(field, traffic, clock);
    people.note(traffic);
    if (hour() < 15) continue;
    const drivers = new Set<number>();
    for (let car = 0; car < field.cars.length; car++) {
      if (!traffic.goesAbout(car)) continue;
      seen.out++;
      const driver = people.occupantAt(car, SEAT_DRIVER);
      if (driver < 0) continue;
      seen.named++;
      if (poses.shown[driver] !== 0) seen.drawnToo++;
      if (drivers.has(driver)) seen.twice++;
      if (state.ints[driver * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose] === NEED.work) seen.atWork++;
      drivers.add(driver);
    }
  }
  return seen;
}

describe("given a city at three in the afternoon, when most people are at work and nobody is at home for hours", () => {
  /** A phone has three or four such cars: in one city alone a single one without a driver is a quarter of them. */
  const CITIES = [1, 2, 3, 4];

  // mutation: sed -i 's/ || isInAtWork(state, resident, tick);/;/' src/game/ai/civilians/society-aboard.ts
  // mutation: sed -i 's/^const SMALL_CITY_OFFICE = -5;/const SMALL_CITY_OFFICE = 0;/' src/game/ai/civilians/society.ts
  for (const device of ["desktop", "phone"] as const) {
    it(`when a ${device}'s cars go about town for an hour, then nine tenths of the time somebody of the city is at the wheel, out from work, drawn nowhere else and in no other car`, () => {
      const cities = CITIES.map((seed) => afternoon(device, seed));
      const all = (what: keyof (typeof cities)[number]): number => cities.reduce((sum, city) => sum + city[what], 0);
      const [out, named, drawnToo, twice, atWork] = [all("out"), all("named"), all("drawnToo"), all("twice"), all("atWork")];
      expect(out, "control: steps of cars out about town").toBeGreaterThan(1000);
      expect(named / out, "share with a name").toBeGreaterThanOrEqual(0.9);
      expect(atWork, "control: steps of those who are out from work").toBeGreaterThan(0);
      expect(drawnToo, "steps a driver was drawn on foot too").toBe(0);
      expect(twice, "steps one drove two cars").toBe(0);
    });
  }
});

describe("given a host's city and a guest's, and one who joins later", () => {
  const host = machine();
  const guest = machine();
  const { traffic, parked } = trafficOf(host.crowd);
  const apart: string[] = [];
  let passengers = 0;
  /** By car about town, when somebody first had time for it, and who was at its wheel in the minute from then on (-1: nobody with a name). */
  const namedAt = Array.from({ length: ABOUT }, () => Infinity);
  const names = Array.from({ length: ABOUT }, () => new Set<number>());

  beforeAll(() => {
    for (let seconds = STEP; seconds <= UNTIL; seconds += STEP) {
      stepBoth(host, guest, traffic, seconds);
      if (seatsOf(host) !== seatsOf(guest)) apart.push(`${seconds}: ${seatsOf(host)} | ${seatsOf(guest)}`);
      for (let car = 0; car < MAX_CARS; car++) for (let seat = SEAT_DRIVER + 1; seat < MAX_SEATS; seat++) if (host.people.occupantAt(car, seat) >= 0) passengers++;
      for (let car = 0; car < ABOUT; car++) {
        const driver = host.people.occupantAt(FIRST_POOL + car, SEAT_DRIVER);
        if (driver >= 0) namedAt[car] = Math.min(namedAt[car]!, seconds);
        if (seconds >= namedAt[car]! && seconds < namedAt[car]! + 60) names[car]!.add(driver);
      }
    }
  });

  // mutation: sed -i 's/^  for (let car = 0; car < MAX_CARS; car++) into.setCityCar(car, codes\[car\]!);/  void codes;/' src/game/net/seats-codec.ts
  it("when a day of trips has gone by, then guest and host had the same people in the same seats all the time, passengers among them, and so has one who joins now", () => {
    expect(apart.slice(0, 2), "moments they differ").toEqual([]);
    expect(passengers, "control: passengers seen").toBeGreaterThan(20);
    expect(seatsOf(host).length, "control: somebody sits somewhere now").toBeGreaterThan(0);
    const joiner = machine();
    tell(host, joiner, host.crowd.crowdSeconds);
    expect(seatsOf(joiner), "the joiner's seats").toBe(seatsOf(host));
  });

  // mutation: sed -i 's/Math.min(next, dogDueTick(state, home))/next/' src/game/ai/civilians/society-aboard.ts
  // mutation: sed -i 's/ \&\& this.drivers.indexOf(resident) === -1) return resident;/) return state.cast.length;/' src/game/engine/engine-openworld-car-people.ts
  it("when cars set out about town, then each has a grown-up of its own at the wheel for the whole round, who is in at home or at work by her row and drawn nowhere else", () => {
    const { state, poses, crowdSeconds } = host.crowd;
    for (const [car, seen] of names.entries()) expect([...seen].length, `at the wheel of car ${car} in the minute from its first driver on: ${[...seen].join()}`).toBe(1);
    const drivers = Array.from({ length: ABOUT }, (_, car) => host.people.occupantAt(FIRST_POOL + car, SEAT_DRIVER)).filter((driver) => driver >= 0);
    expect(new Set(drivers).size, "each another one").toBe(drivers.length);
    for (const driver of drivers) {
      const base = driver * RESIDENT_INT_STRIDE;
      expect(state.ints[base + RESIDENT_INT.species], `${driver} is a person`).toBe(SPECIES.person);
      expect(ageOf(state, driver, dayOf(tickAt(crowdSeconds), state.startHour)), `${driver}'s age`).toBeGreaterThanOrEqual(ADULT_AGE);
      expect([state.ints[base + RESIDENT_INT.home], state.ints[base + RESIDENT_INT.work]], `${driver}'s home and work`).toContain(state.ints[base + RESIDENT_INT.place]);
      expect(poses.shown[driver], `${driver} is not drawn on foot`).toBe(0);
    }
  });

  // mutation: sed -i 's/ (isUnseenInside(crowd\.state, resident, .*this\.isOnTow(resident)) ? resident : NOBODY;/ true ? resident : NOBODY;/' src/game/engine/engine-openworld-car-people.ts
  it("when one who drives about town is put out on the host, then the wheel is nobody's on both machines at once, and she is on the street on both", () => {
    for (let car = 0; car < ABOUT; car++) parked.add(FIRST_POOL + car);
    let seconds = host.crowd.crowdSeconds;
    stepBoth(host, guest, traffic, (seconds += STEP));
    parked.clear();
    stepBoth(host, guest, traffic, (seconds += STEP));
    const driver = host.people.occupantAt(FIRST_POOL, SEAT_DRIVER);
    expect(driver, "a new round, a driver").toBeGreaterThanOrEqual(0);
    const home = map.places[host.crowd.state.ints[driver * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!]!;
    host.crowd.putOut(driver, OUT_HOW.pulled, { x: home.doorX, y: 0, z: home.doorZ }, { x: 1, z: 0 });
    for (const [who, one] of [["host", host], ["guest", guest]] as const) {
      if (one === guest) tell(host, guest, seconds + STEP);
      expect(one.people.occupantAt(FIRST_POOL, SEAT_DRIVER), `the ${who}'s wheel`).toBe(-1);
      expect(one.crowd.poses.shown[driver], `she is seen by the ${who}`).toBe(1);
    }
  });

  // mutation: sed -i 's/shown\[resident\] !== 0 || tick < state.outOfCars.untilTick\[resident\]!) return false;/shown[resident] !== 0) return false;/' src/game/ai/civilians/society-aboard.ts
  it("when one who drives about town falls out of the car between two ticks of the rows, then the wheel is nobody's at once, though she is drawn nowhere", () => {
    const driven = (): number => Array.from({ length: ABOUT }, (_, at) => FIRST_POOL + at).find((at) => host.people.occupantAt(at, SEAT_DRIVER) >= 0) ?? -1;
    for (let { crowdSeconds: seconds } = host.crowd, tries = 0; driven() < 0 && tries < 600; tries++) stepBoth(host, guest, traffic, (seconds += STEP));
    const car = driven();
    expect(car, "control: a car with somebody at its wheel").toBeGreaterThanOrEqual(0);
    host.crowd.step(host.crowd.crowdSeconds + 0.2, [], true);
    const driver = host.people.occupantAt(car, SEAT_DRIVER);
    expect(driver, "control: somebody drives it").toBeGreaterThanOrEqual(0);
    const { doorX, doorZ } = map.places[host.crowd.state.ints[driver * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!]!;
    host.crowd.putOut(driver, OUT_HOW.fell, { x: doorX, y: 0, z: doorZ }, { x: 1, z: 0 });
    host.crowd.fellOut(driver, felled(driver, doorX, 0, doorZ, 1, 0, blankStrike()), false);
    expect(host.crowd.poses.shown[driver], "drawn on her feet").toBe(0);
    expect(host.people.occupantAt(car, SEAT_DRIVER), "at the wheel").toBe(-1);
  });
});

describe("given the hours in which households sit down to dinner", () => {
  // mutation: sed -i 's/if (poses.atWheel\[resident\] === 0) this.layAbed/this.layAbed/' src/game/ai/civilians/crowd-placing.ts
  // mutation: sed -i 's/if (abed\[resident\] !== 0 || stayLeft/if (stayLeft/' src/game/ai/civilians/society-aboard.ts
  it("when cars go about town meanwhile, then nobody who sits at a table is at a wheel too, and who is at one when the others sit down drives on", () => {
    let both = 0;
    let missed = 0;
    for (let seed = 1; seed <= 7; seed++) {
      const { crowd, people } = machine(seed);
      const { traffic } = trafficOf(crowd);
      const { state, poses } = crowd;
      const homeOf = (resident: number): number => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!;
      const isAtHome = (resident: number): boolean => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] === homeOf(resident);
      for (let seconds = STEP; seconds <= 14.5 * 60; seconds += STEP) {
        crowd.step(seconds, [], true);
        people.read();
        people.note(traffic);
        if (seconds < 12.5 * 60) continue;
        for (let car = 0; car < ABOUT; car++) {
          const driver = people.occupantAt(FIRST_POOL + car, SEAT_DRIVER);
          if (driver < 0) continue;
          both += poses.abed[driver]!;
          if (isAtHome(driver) && poses.abed.some((sits, other) => sits === 1 && other !== driver && homeOf(other) === homeOf(driver))) missed++;
        }
      }
    }
    expect(missed, "control: steps somebody drove while the rest of her house sat at table").toBeGreaterThan(20);
    expect(both, "steps somebody was both").toBe(0);
  });
});

describe("given the people of a city and how they are dressed in a car", () => {
  // mutation: sed -i 's/ marks, age, dress);/ marks, 40, dress);/' src/game/engine/engine-openworld-car-people.ts
  it("when a child and a grown-up are asked about, then each look carries her age by her row, so she sits as tall as she walks", () => {
    const { crowd, people } = machine();
    const { state } = crowd;
    const day = dayOf(tickAt(crowd.crowdSeconds), state.startHour);
    const isPerson = (resident: number) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person;
    const everybody = Array.from({ length: state.capacity }, (_, resident) => resident).filter(isPerson);
    const child = everybody.find((resident) => ageOf(state, resident, day) >= 3 && ageOf(state, resident, day) < 10)!;
    const grownUp = everybody.find((resident) => ageOf(state, resident, day) >= ADULT_AGE)!;
    expect([child, grownUp].every((resident) => resident !== undefined), "control: the city has both").toBe(true);
    for (const resident of [child, grownUp]) {
      crowd.dress(resident);
      expect(people.lookOf(resident).age, `resident ${resident}`).toBe(ageOf(state, resident, day));
    }
  });

  // mutation: sed -i 's/ | (poses.marks\[resident\]! \& OUTING_WEAR);/;/' src/game/engine/engine-openworld-car-people.ts
  it("when her row has her in winter clothes, in a funeral's or in her own, then in a car she wears what she wears in the street, called to it from her bed or not", () => {
    const { crowd, people } = machine();
    const { poses } = crowd;
    const street: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
    let bare = 0;
    for (let resident = 0; resident < poses.count; resident++) {
      if (!isPerson(poses, resident)) continue;
      crowd.dress(resident);
      for (const wear of [0, WINTER_WEAR, WEAR.funeral]) {
        poses.marks[resident] = (poses.marks[resident]! & ~(OUTING_WEAR | HOUSE_CLOTHES)) | wear;
        dressOfRow(poses, resident, street);
        poses.marks[resident] = poses.marks[resident]! | HOUSE_CLOTHES;
        const inCar = people.lookOf(resident);
        expect(inCar.outfit, `outfit of resident ${resident}, wear ${wear}`).toBe(street.outfit);
        expect(inCar.shirt, `top of resident ${resident}, wear ${wear}`).toBe(street.shirt);
        expect(inCar.hat, `cap of resident ${resident}, wear ${wear}`).toBe(street.hat);
        if (wear === 0 && (street.outfit === OUTFIT.TEE || street.outfit === OUTFIT.TOP)) bare++;
      }
    }
    expect(bare, "control: people in a tee or a top in the warm").toBeGreaterThan(5);
  });
});

describe("given a patrol car that drives somebody under arrest to the station", () => {
  // mutation: sed -i 's/^    if (this.isHeldAt(carIndex, seat)) return this.inCustody(carIndex);/    void CUSTODY_SEAT;/' src/game/engine/engine-openworld-car-people.ts
  it("when its seats are asked about, then she has the one behind on the far side, that seat is taken, and no other seat and no other car has anybody", () => {
    const table = new SeatTable();
    const people = new CarPeople(() => table, (car) => (car === 12 ? 88 : -1));
    expect([0, 1, 2, 3].map((seat) => people.occupantAt(12, seat)), "the patrol car's seats").toEqual([-1, -1, -1, 88]);
    expect([0, 1, 2, 3].map((seat) => people.isHeldAt(12, seat)), "whose hands are cuffed").toEqual([false, false, false, true]);
    expect(people.isHeldAt(13, 3), "in another car").toBe(false);
    expect(people.takenMask(12), "its taken seats").toBe(0b1000);
    expect(people.takenMask(13), "another car's").toBe(0);
  });
});

describe("given a car with somebody of the city's in the back and one beside the wheel", () => {
  /** A stand-in for the car: how fast it goes, whether it still runs, and who in it cannot get out by herself. */
  function scene(speed: number, wrecked: boolean, slumped = -1) {
    const table = new SeatTable();
    const people = new CarPeople(() => table);
    const inSeat = [-1, 61, -1, 63];
    people.at = (_owner, seat) => inSeat[seat]!;
    table.setCityCar(0, 60 * 2);
    const car = { velocity: { length: () => speed }, driverOut: null, deform: { drivetrainAlive: !wrecked }, group: { matrixWorld: { elements: [1, 0, 0, 0, 0, 1] } } } as unknown as DeformableCar;
    const outs: string[] = [];
    const run = (seconds: number): void => {
      for (let step = 0; step < Math.round(seconds * FRAME_HZ); step++) {
        people.letOut({ isLeftBehind: () => false, isStolenParked: () => false } as unknown as OpenWorldTraffic, [car], 1 / FRAME_HZ, (_car, seat) => {
          if (inSeat[seat] === slumped) return false;
          outs.push(`${inSeat[seat]} at ${((step + 1) / FRAME_HZ).toFixed(1)} s`);
          inSeat[seat] = NO_PLACE;
          return true;
        });
      }
    };
    return { table, outs, run };
  }

  // mutation: sed -i 's/^export const NEXT_OUT_SECONDS = 0.7;/export const NEXT_OUT_SECONDS = 0.01;/' src/game/ai/openworld-traffic/traffic-constants.ts
  it("when it is wrecked and stands, then they get out one after the other, the one in the back first; while it runs they stay in", () => {
    const well = scene(0, false);
    well.run(6);
    expect(well.outs, "a sound car").toEqual([]);
    const wreck = scene(0, true);
    wreck.run(6);
    expect(wreck.outs, "a wreck").toEqual(["63 at 0.7 s", "61 at 1.4 s"]);
    const shot = scene(0, true, 63);
    shot.run(6);
    expect(shot.outs, "with the one in the back shot").toEqual(["61 at 0.7 s"]);
  });

  // mutation: sed -i 's/^const LONGEST_SLIDE = 4;/const LONGEST_SLIDE = 0.1;/' src/game/engine/engine-openworld-car-people.ts
  it("when the wreck still slides, then the first gets out after four seconds; with a player at the wheel nobody jumps out of a rolling car, and they leave once he stops", () => {
    const sliding = scene(9, true);
    sliding.run(4.5);
    expect(sliding.outs, "a sliding wreck").toEqual(["63 at 4.0 s"]);
    const taken = scene(9, false);
    taken.table.sit(2, 0, SEAT_DRIVER);
    taken.run(20);
    expect(taken.outs, "a stolen car on the move").toEqual([]);
    const stopped = scene(0, false);
    stopped.table.sit(2, 0, SEAT_DRIVER);
    stopped.run(3);
    expect(stopped.outs, "a stolen car that stands").toEqual(["63 at 0.7 s", "61 at 1.4 s"]);
  });
});
