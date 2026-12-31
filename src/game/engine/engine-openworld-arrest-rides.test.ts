import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { FRAME_SECONDS } from "../ai/civilians/civilian-crowd.test-util.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { EVENT_KIND, NO_CAR_COMES, playerSubject } from "../ai/civilians/civilian-constants.ts";
import { queueEvents } from "../ai/civilians/civilian-events.ts";
import { createCityState } from "../ai/civilians/society.ts";
import type { DoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { CAR_AWAITED } from "../ai/openworld-crime/arrests.ts";
import { PAIR_SECONDS } from "../ai/openworld-crime/car-boarding.ts";
import { ESCORT_TO, SUBJECT_MODE } from "../ai/openworld-crime/case-table.ts";
import { CRIME_HZ } from "../ai/openworld-crime/crime-constants.ts";
import { harness, IDLE_FOOT_ARREST, playerStrikes, runFor, runUntil, STATION_X, type Harness, type Ride } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import type { FakeStreet } from "../ai/openworld-crime/crime-street.test-util.ts";
import { launch, pooledCar } from "../contact/crash-scenarios.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { DeformableCar } from "../vehicle/car.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { ArrestRides } from "./engine-openworld-arrest-rides.ts";
import { OpenWorldClientDoors } from "./engine-openworld-door-clips.ts";
import { OpenWorldDirector, type OpenWorldPorts } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

const map = buildFixtureMap();
const CRIMINAL = 1;
const CRIME_X = 60;
/** How far (m) short of the station's door the guest's car stands, so the pair have some way to walk in. */
const CAR_SHORT_OF_DOOR_M = 12;
/** The longest any stage of the arrest takes in these rows (s). */
const STAGE_LIMIT_SECONDS = 120;
/** The car's index in the engine's list: the one patrol car of the host's street, the one car of the guest's. */
const CAR = 0;
const blankDoor = (): DoorSpot => ({ x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 });
/** A car this peer does not have. */
const MISSING_CAR = 7;

function streetOf(run: Harness): FakeStreet {
  must(run.street, "the harness has a street");
  return run.street;
}

/** A crime at x = 60 with a cop standing on it and a patrol car that reaches the scene before the cuffs are on, on a map with a station: the host's arrest rides to the station in that car. */
function hostArrest(): Harness {
  const run = harness([CRIME_X, 0, 0], { station: true, withCars: true });
  streetOf(run).leaseAt = { x: CRIME_X, z: -20, yaw: 0 };
  run.offences.x[CRIMINAL] = CRIME_X;
  run.offences.commitCrime(CRIMINAL);
  return run;
}

/** The same crime on a client's law: no patrol cars, only the real `car` it hears the host's pair board and leave. */
function guestArrest(car: DeformableCar): { guest: Harness; rides: ArrestRides } {
  const rides = new ArrestRides(() => [car]);
  const guest = harness([CRIME_X, 0, 0], { station: true, authority: false, rides });
  guest.offences.x[CRIMINAL] = CRIME_X;
  guest.offences.commitCrime(CRIMINAL);
  return { guest, rides };
}

/** The host's log of rides or alightings as the engine writes it: the resident, then the car, at one second. */
function logOf(kind: number, ...told: readonly Ride[]): Float64Array {
  return Float64Array.from(told.flatMap((ride) => [kind, ride.resident, ride.seconds, kind, ride.car, ride.seconds]));
}

/** The host's arrest run until the pair gets into the car, and then until it gets out at the station. */
function hostTold(): { rode: Ride; alighted: Ride } {
  const run = hostArrest();
  runUntil(run, STAGE_LIMIT_SECONDS, () => run.rodes.length > 0);
  runUntil(run, STAGE_LIMIT_SECONDS, () => run.alighteds.length > 0);
  return { rode: run.rodes[0]!, alighted: run.alighteds[0]! };
}

function runUntilLawSecond(run: Harness, seconds: number): void {
  runUntil(run, STAGE_LIMIT_SECONDS, () => run.scene.foot.seconds >= seconds);
}

/** Tells the guest's law of `log` at its own crowd second. */
function hear(guest: Harness, rides: ArrestRides, log: Float64Array): void {
  rides.hear(log, guest.scene.foot.arrests, guest.scene.foot.seconds);
}

/** The angle (rad) this peer draws the driver's door of `car` at, by what the guest's people are seen to do at it. */
function drawnDoor(guest: Harness, car: DeformableCar): number {
  new OpenWorldClientDoors().frame(guest.poses, guest.scene.copPoses, [car], 1);
  return Math.abs(car.doorHinge(DRIVER_SIDE).theta);
}

/** A car standing `CAR_SHORT_OF_DOOR_M` short of the station's door with its door shut: where the host's car delivers the pair. */
function carAtStation(): DeformableCar {
  const car = pooledCar(0);
  launch(car, STATION_X - CAR_SHORT_OF_DOOR_M, 0, 0, 0, 0);
  car.setDoorOpen(DRIVER_SIDE, 0);
  return car;
}

describe("given the host's arrest of a civilian by a patrol car that has come, on a map with a police station", () => {
  it("when the pair starts getting into the car, then the engine is told once of the resident and the car's place in its list", () => {
    const run = hostArrest();
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.rodes.length > 0);
    expect(run.scene.foot.table.mode[0], "she is getting in as it is told").toBe(SUBJECT_MODE.boarding);
    expect(run.rodes[0]?.resident, "who").toBe(CRIMINAL);
    expect(run.rodes[0]?.car, "which car").toBe(CAR);
    runFor(run, PAIR_SECONDS.boarding + 1);
    expect(run.scene.foot.table.mode[0], "she is in the car").toBe(SUBJECT_MODE.conveyed);
    expect(run.rodes, "told once").toHaveLength(1);
    expect(run.alighteds, "nobody has got out").toHaveLength(0);
  });

  it("when the car has come to the station, then the engine is told once more, later, that she gets out of the same car", () => {
    const { rode, alighted } = hostTold();
    expect(alighted.resident, "who").toBe(CRIMINAL);
    expect(alighted.car, "which car").toBe(CAR);
    expect(alighted.seconds, "after the ride began").toBeGreaterThan(rode.seconds);
  });
});

describe("given the player on foot held by a cop and taken to the station in the cop's own patrol car", () => {
  it("when the pair gets into the car, then the engine is told of the player's own arrest by the resident no one is", () => {
    const run = harness([40, 0, 0], { station: true, withCars: true });
    const street = streetOf(run);
    street.homeCars = 3;
    street.leaseAt = { x: -300, z: 0, yaw: Math.PI / 2 };
    run.scene.setFoot(true, 65, 0, 1, 0, 0);
    playerStrikes(run);
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.rodes.length > 0);
    expect(run.rodes[0]?.resident, "no resident").toBe(playerSubject(0));
  });
});

describe("given a client whose own law waits with an arrested civilian for the host's patrol car", () => {
  // mutation: sed -i 's/^    return CAR_AWAITED;/    return -1;/' src/game/engine/engine-openworld-arrest-rides.ts
  it("when it hears which car has come, then all the way from the cuffs to that car her cop is where the host's is: he does not set off for the station and jump back", () => {
    const host = harness([CRIME_X, 0, 0], { station: true, withCars: true });
    const street = streetOf(host);
    street.homeCars = 1;
    street.leaseAt = { x: -100, z: 0, yaw: Math.PI / 2 };
    // None could be sent to the scene; the cop's own comes once she is cuffed.
    street.pool = 0;
    host.offences.x[CRIMINAL] = CRIME_X;
    host.offences.commitCrime(CRIMINAL);
    runUntil(host, STAGE_LIMIT_SECONDS, () => host.scene.foot.table.mode[0] === SUBJECT_MODE.gripped);
    street.pool = Infinity;
    const walked: { seconds: number; x: number; z: number }[] = [];
    const holderOf = (run: Harness): number => run.scene.foot.table.holder[0]!;
    runUntil(host, STAGE_LIMIT_SECONDS, () => {
      const { table, walkers, seconds } = host.scene.foot;
      if (table.mode[0] === SUBJECT_MODE.escorted) walked.push({ seconds, x: walkers.x[holderOf(host)]!, z: walkers.z[holderOf(host)]! });
      return host.rodes.length > 0;
    });
    expect(host.carsCame, "told once which car").toHaveLength(1);
    expect(host.carsCame[0]!.seconds - walked[0]!.seconds, "seconds they waited").toBeGreaterThan(2);
    // The guest's car stands with its door where the fake street has the host's.
    const door = blankDoor();
    const guestDoor = blankDoor();
    street.doorSpot(host.carsCame[0]!.car, door);
    const car = pooledCar(0);
    const rides = new ArrestRides(() => [car]);
    launch(car, 0, 0, 0, 0, 0);
    rides.doorSpot(CAR, guestDoor);
    launch(car, door.x - guestDoor.x, door.z - guestDoor.z, 0, 0, 0);
    const guest = harness([CRIME_X, 0, 0], { station: true, authority: false, rides });
    guest.offences.x[CRIMINAL] = CRIME_X;
    guest.offences.commitCrime(CRIMINAL);
    let furthest = 0;
    for (const at of walked) {
      runUntilLawSecond(guest, at.seconds);
      hear(guest, rides, logOf(EVENT_KIND.arrestCar, { ...host.carsCame[0]!, car: CAR }));
      const { walkers } = guest.scene.foot;
      furthest = Math.max(furthest, hypot2(walkers.x[holderOf(guest)]! - at.x, walkers.z[holderOf(guest)]! - at.z));
    }
    expect(furthest, "the farthest the two machines' cops are apart (m)").toBeLessThan(0.3);
  });

  // mutation: sed -i 's/^    if (carIndex === NO_CAR_COMES) this.walkToStation/    if (carIndex === -9) this.walkToStation/' src/game/ai/openworld-crime/arrests.ts
  it("when it hears that no car comes, then they walk to the station there and then", () => {
    const { guest, rides } = guestArrest(carAtStation());
    const { table } = guest.scene.foot;
    runUntil(guest, STAGE_LIMIT_SECONDS, () => table.mode[0] === SUBJECT_MODE.escorted);
    expect(table.escortTo[0], "they wait").toBe(ESCORT_TO.car);
    hear(guest, rides, logOf(EVENT_KIND.arrestCar, { resident: CRIMINAL, car: NO_CAR_COMES, seconds: guest.scene.foot.seconds }));
    expect(table.escortTo[0], "they walk").toBe(ESCORT_TO.station);
  });

  // mutation: sed -i 's/if (table.mode\[slot\] === SUBJECT_MODE.conveyed \&\& cars.carIndexOf/if (table.mode[slot]! >= SUBJECT_MODE.boarding \&\& cars.carIndexOf/' src/game/ai/openworld-crime/arrests.ts
  it("when the two have got in and later out, then she is either drawn on the street or named as the car's rider, never both and never neither", () => {
    const { rode, alighted } = hostTold();
    const { guest, rides } = guestArrest(carAtStation());
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    let rideSteps = 0;
    for (let step = 0; step < 400 && guest.scene.foot.table.mode[0] !== SUBJECT_MODE.escorted; step++) {
      runFor(guest, 0.1);
      const { seconds, arrests } = guest.scene.foot;
      if (seconds >= alighted.seconds) hear(guest, rides, logOf(EVENT_KIND.arrestAlight, alighted));
      runFor(guest, 0.1);
      const rider = arrests.riderOf(CAR);
      if (rider === CRIMINAL) rideSteps++;
      expect(Number(rider === CRIMINAL) + guest.poses.shown[CRIMINAL]!, `${seconds.toFixed(1)} s: places she is in`).toBe(1);
    }
    expect(rideSteps, "control: she rode").toBeGreaterThan(5);
  });
});

describe("given a client whose arrested civilian rides in the host's patrol car", () => {
  /** The client's law with her in the car, and what it hears next. */
  function aboard(): { guest: Harness; rides: ArrestRides } {
    const { rode } = hostTold();
    const { guest, rides } = guestArrest(carAtStation());
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    runUntil(guest, STAGE_LIMIT_SECONDS, () => guest.scene.foot.table.mode[0] === SUBJECT_MODE.conveyed);
    return { guest, rides };
  }

  // mutation: sed -i 's/^      else if (kind === EVENT_KIND.brokeOut) arrests.breakHeard(resident, when);/      else if (kind === EVENT_KIND.brokeOut) void when;/' src/game/engine/engine-openworld-arrest-rides.ts
  it("when it hears that the car crashed, then she stays in it until the host says she broke out, and then she runs here too, once", () => {
    const { guest, rides } = aboard();
    const { table, arrests } = guest.scene.foot;
    const log = [...logOf(EVENT_KIND.arrestWreck, { resident: CRIMINAL, car: CAR, seconds: guest.scene.foot.seconds })];
    hear(guest, rides, Float64Array.from(log));
    runFor(guest, 10);
    expect(arrests.riderOf(CAR), "ten seconds after the crash she still sits in it").toBe(CRIMINAL);
    log.push(EVENT_KIND.brokeOut, CRIMINAL, guest.scene.foot.seconds);
    for (let frame = 0; frame < 3; frame++) hear(guest, rides, Float64Array.from(log));
    expect(table.mode[0], "she runs").toBe(SUBJECT_MODE.fleeing);
    expect(arrests.riderOf(CAR), "nobody is drawn in the car").toBe(-1);
    expect(guest.scene.stats.breakouts, "breaks counted").toBe(1);
    expect(guest.brokeOuts, "a client raises no event of its own").toHaveLength(0);
  });
});

describe("given a client whose own law is walking an arrested civilian to the station on foot while the host drives her there", () => {
  it("when it reads the host's ride, then she and her cop get into that car at its door, one after the other, its door open, and are then off the street", () => {
    const { rode } = hostTold();
    const car = carAtStation();
    const { guest, rides } = guestArrest(car);
    const { table, cops } = guest.scene.foot;
    runUntilLawSecond(guest, rode.seconds);
    expect(table.mode[0], "on her way on foot until the ride is heard").toBe(SUBJECT_MODE.escorted);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    runFor(guest, 0.5);
    expect(guest.scene.copPoses.activity[table.holder[0]!], "he is at the handle").toBe(ACTIVITY.carIn);
    runFor(guest, 1);
    expect(table.mode[0], "getting in").toBe(SUBJECT_MODE.boarding);
    expect(table.carOf[0], "that car").toBe(CAR);
    expect(guest.poses.shown[CRIMINAL], "seen").toBe(1);
    expect(guest.poses.activity[CRIMINAL], "her clip").toBe(ACTIVITY.carInLed);
    expect(hypot2(guest.poses.x[CRIMINAL]! - car.group.position.x, guest.poses.z[CRIMINAL]! - car.group.position.z), "at that car (m from its middle)").toBeLessThan(2);
    expect(drawnDoor(guest, car), "its door is open (rad)").toBeGreaterThan(0.5);
    runFor(guest, PAIR_SECONDS.boarding);
    expect(table.mode[0], "in the car").toBe(SUBJECT_MODE.conveyed);
    expect(guest.poses.shown[CRIMINAL], "off the street").toBe(0);
    expect(cops.onStreet(table.holder[0]!), "her cop with her").toBe(false);
  });

  it("when the ride is in the log before this peer's law has reached its second, then she gets in only once it has", () => {
    const { rode } = hostTold();
    const { guest, rides } = guestArrest(carAtStation());
    const { table } = guest.scene.foot;
    runUntilLawSecond(guest, rode.seconds - 1);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    expect(table.mode[0], "not yet").toBe(SUBJECT_MODE.escorted);
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    expect(table.mode[0], "now").toBe(SUBJECT_MODE.boarding);
  });

  it("when the host's car finds no way with the two in it, then on the host they get out of it again and walk to the station, and on this peer too: nobody stays hidden", () => {
    const run = hostArrest();
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.rodes.length > 0);
    streetOf(run).redirect = () => false;
    runFor(run, PAIR_SECONDS.boarding + 0.2);
    expect(run.alighteds, "the engine is told").toHaveLength(1);
    expect(run.scene.foot.table.mode[0], "the host's pair gets out").toBe(SUBJECT_MODE.alighting);
    runFor(run, PAIR_SECONDS.alighting);
    expect(run.scene.foot.table.escortTo[0], "and walks to the station").toBe(ESCORT_TO.station);
    expect(run.poses.shown[CRIMINAL], "seen").toBe(1);

    const { guest, rides } = guestArrest(carAtStation());
    const { table } = guest.scene.foot;
    const log = Float64Array.from([...logOf(EVENT_KIND.arrestRide, run.rodes[0]!), ...logOf(EVENT_KIND.arrestAlight, run.alighteds[0]!)]);
    runUntilLawSecond(guest, run.rodes[0]!.seconds);
    for (let step = 0; step < Math.round((PAIR_SECONDS.boarding + 0.5) * CRIME_HZ); step++) {
      hear(guest, rides, log);
      runFor(guest, 1 / CRIME_HZ);
    }
    expect(table.mode[0], "this peer's pair gets out").toBe(SUBJECT_MODE.alighting);
    runFor(guest, PAIR_SECONDS.alighting);
    expect(table.mode[0], "and walks").toBe(SUBJECT_MODE.escorted);
    expect(guest.poses.shown[CRIMINAL], "seen").toBe(1);
  });

  it.each([
    ["her own cop here", true],
    ["another cop here", false],
  ] as const)("when the host's cop is shot as they get in and this peer hears it a second late, the two in the car by its own clock, then nobody stays hidden: the host's word is of %s", (_whose, isHers) => {
    const run = hostArrest();
    runUntil(run, STAGE_LIMIT_SECONDS, () => run.rodes.length > 0);
    runFor(run, PAIR_SECONDS.boarding - 0.4);
    run.scene.shootCop(run.scene.foot.table.holder[0]!, 1, 0, run.now);
    expect(run.alighteds, "the engine is told that she does not ride").toHaveLength(1);

    const { guest, rides } = guestArrest(carAtStation());
    const { table, cops } = guest.scene.foot;
    runUntilLawSecond(guest, run.rodes[0]!.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, run.rodes[0]!));
    runUntilLawSecond(guest, run.alighteds[0]!.seconds + 1);
    expect(table.mode[0], "control: in the car by this peer's clock").toBe(SUBJECT_MODE.conveyed);
    const hers = table.holder[0]!;
    guest.scene.hearCopDown(isHers ? hers : (hers + 1) % 3, run.copDowns[0]!.seconds);
    runFor(guest, 1 / CRIME_HZ);
    hear(guest, rides, Float64Array.from([...logOf(EVENT_KIND.arrestRide, run.rodes[0]!), ...logOf(EVENT_KIND.arrestAlight, run.alighteds[0]!)]));
    runFor(guest, 0.2);
    expect(guest.poses.shown[CRIMINAL], "she is seen").toBe(1);
    expect(table.mode[0], isHers ? "let go, as on the host" : "they get out").toBe(isHers ? SUBJECT_MODE.free : SUBJECT_MODE.alighting);
    expect(cops.onStreet(hers), "her cop is down with the host's, else out of the car").toBe(!isHers);
  });

  it("when the log that had her get in is read again while she is led away in a later arrest, then the old ride takes her no more", () => {
    const { rode } = hostTold();
    const { guest, rides } = guestArrest(carAtStation());
    const { table } = guest.scene.foot;
    const log = logOf(EVENT_KIND.arrestRide, rode);
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, log);
    expect(table.mode[0], "taken by the ride").toBe(SUBJECT_MODE.boarding);
    table.mode[0] = SUBJECT_MODE.escorted;
    hear(guest, rides, log);
    expect(table.mode[0], "the heard ride is not heard again").toBe(SUBJECT_MODE.escorted);
  });

  it("when it reads the host's alighting at the station, then she and her cop get out at the car's door, its door swinging, and walk in at the station, telling the engine of nothing", () => {
    const { rode, alighted } = hostTold();
    const car = carAtStation();
    const { guest, rides } = guestArrest(car);
    const { table } = guest.scene.foot;
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, rode));
    runUntilLawSecond(guest, alighted.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestAlight, alighted));
    runFor(guest, 1);
    expect(table.mode[0], "getting out").toBe(SUBJECT_MODE.alighting);
    expect(guest.poses.activity[CRIMINAL], "her clip").toBe(ACTIVITY.carOutLed);
    expect(drawnDoor(guest, car), "the door is open").toBeGreaterThan(0.1);
    runFor(guest, PAIR_SECONDS.alighting);
    expect(table.mode[0], "led on").toBe(SUBJECT_MODE.escorted);
    expect(table.escortTo[0], "to the station's door").toBe(ESCORT_TO.station);
    runUntil(guest, STAGE_LIMIT_SECONDS, () => table.mode[0] === SUBJECT_MODE.free);
    expect(table.mode[0], "she has walked in: gone from the street").toBe(SUBJECT_MODE.free);
    expect(guest.alighteds, "a client tells the engine of nothing").toHaveLength(0);
  });

  it("when the log names a car this peer does not have, or the player's own arrest, then nothing changes", () => {
    const { rode } = hostTold();
    const { guest, rides } = guestArrest(carAtStation());
    const { table } = guest.scene.foot;
    runUntilLawSecond(guest, rode.seconds);
    hear(guest, rides, logOf(EVENT_KIND.arrestRide, { ...rode, car: MISSING_CAR }, { ...rode, resident: playerSubject(0) }));
    expect(table.mode[0], "still led on foot").toBe(SUBJECT_MODE.escorted);
    expect(table.carOf[0], "in no car: they wait for the host's word").toBe(CAR_AWAITED);
  });
});

describe("given the host's log with rides and alightings among the other events", () => {
  const BUST = [EVENT_KIND.bust, 5, 100];

  it("when the brain queues it, then it has the bust alone: the same as without them", () => {
    const told: Ride = { resident: 3, car: 1, seconds: 100 };
    const withRides = createCityState(9, map, 60);
    queueEvents(withRides, 0, Float64Array.from([...logOf(EVENT_KIND.arrestRide, told), ...logOf(EVENT_KIND.arrestAlight, told), ...BUST]));
    const bare = createCityState(9, map, 60);
    queueEvents(bare, 0, Float64Array.from(BUST));
    expect(bare.events, "the control: the bust is queued").toHaveLength(1);
    expect(withRides.events, "and only the bust with the rides").toHaveLength(1);
    expect(withRides.events[0]?.kind, "the bust").toBe(EVENT_KIND.bust);
    expect(withRides.events[0]?.subject, "of her").toBe(BUST[1]);
    expect(firstMismatch(withRides.hiddenUntilTick, bare.hiddenUntilTick), "the same custody").toBeUndefined();
  });
});

/** The police's engine ports with no course solids, nobody to bust and no light bars. */
function idleLawPorts(): NonNullable<OpenWorldPorts["law"]> {
  return { solids: () => null, playerBusted: () => {}, sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: IDLE_FOOT_ARREST };
}

/** A director with police in the open world on the fixture map, past its first frame: a client that has heard a host's clock, or a solo host. */
function lawDirector(client: boolean): OpenWorldDirector {
  const director = new OpenWorldDirector({ ...idleOpenWorldPorts(), isClient: () => client, makeArt: () => ({ update: () => {}, dispose: () => {} }), law: idleLawPorts() });
  director.startOpenWorld(map);
  if (client) director.hear(5, 1000, 40, new Float64Array(0));
  director.step(FRAME_SECONDS);
  director.frame(FRAME_SECONDS);
  director.step(FRAME_SECONDS);
  return director;
}

/** The times the law reads the host's rides in one more frame of a director. */
function ridesReadInAFrame(client: boolean): number {
  const director = lawDirector(client);
  let reads = 0;
  director["law"]!["rides"]!.hear = () => void reads++;
  director.step(FRAME_SECONDS);
  director.frame(FRAME_SECONDS);
  return reads;
}

describe("given the open world's director with police", () => {
  it("when it is a client's frame, then the law reads the host's rides from the crowd's log, and a host's frame reads none", () => {
    expect(ridesReadInAFrame(true), "a client reads once a frame").toBe(1);
    expect(ridesReadInAFrame(false), "a host has none to read").toBe(0);
  });

  it("when the host's law tells of a ride and an alighting, then the crowd's log has each as two entries of one kind at one second: the resident, then the car", () => {
    const director = lawDirector(false);
    const ports = director["law"]!["scene"]["ports"];
    ports.rode(5, 2, 7.5);
    ports.alighted(6, 3, 9);
    const told = Float64Array.of(EVENT_KIND.arrestRide, 5, 7.5, EVENT_KIND.arrestRide, 2, 7.5, EVENT_KIND.arrestAlight, 6, 9, EVENT_KIND.arrestAlight, 3, 9);
    const log = director["crowd"]!.eventLog();
    expect(firstMismatch(log.subarray(log.length - told.length), told), "the log's newest four entries").toBeUndefined();
  });
});
