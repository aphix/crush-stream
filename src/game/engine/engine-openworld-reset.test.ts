import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { CROWD_TIER_SCALE, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { EVERYDAY_BODIES } from "../ai/openworld-traffic/traffic-constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ, QUIET_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { RAPIER, THING, thingCode } from "../contact/tether.ts";
import { DRIVER_CARS } from "../match/types.ts";
import { makeFootRecord } from "../net/body-codec.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { blankPoint, pointOn } from "../world/track.ts";
import { INITIAL_HUD } from "../hud/hud-store.ts";
import { CrashEngine } from "./engine.ts";
import { bootEngine, nearestRoad, pressKey, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

/** The seed the link pins (hex): the city of this run. */
const SEED = 0x993868;
/** Seconds the traffic runs after a reset before the layout is read again. */
const AFTER_RESET_S = 3;
/** Seconds after the clock was set in which residents walk to their cars, wait for who rides along and pull out. */
const PULL_OUT_S = 10;
/** Seconds after a reset until cars stand at the kerbs by his start. */
const CARS_COME_S = 1;
/** Seconds of history one tab has and another has not. */
const LONG_HISTORY_S = 30;
const SKIPPED_TO_HOUR = 15;
/** Seconds the camera takes to come to a car set down elsewhere and rest behind it. */
const CAMERA_COMES_S = 0.5;
/** A car this near (m) to where he set out is one he left behind: from `FAR_FROM_START_M` off it is out of the traffic's keep (`KERB_KEEP`). */
const LEFT_BEHIND_M = 30;

let engine: CrashEngine;
/** How many times each car slot was built while the engine booted into the open world. */
const bootBuilds = new Map<number, number>();

beforeAll(async () => {
  stubBrowser();
  globalThis.location.hash = `#scene=openworld&seed=${SEED.toString(16)}`;
  const build = CrashEngine.prototype["buildCar"];
  CrashEngine.prototype["buildCar"] = function (this: CrashEngine, ...args: Parameters<typeof build>) {
    bootBuilds.set(args[0], (bootBuilds.get(args[0]) ?? 0) + 1);
    return build.apply(this, args);
  };
  try {
    engine = await bootEngine();
    runSeconds(engine, 0.5);
  } finally {
    CrashEngine.prototype["buildCar"] = build;
  }
});

describe("given the engine booted into the open world", () => {
  it("when its traffic grows the pool, then every car of an everyday body past the boot fleet was built once: as its slot's pick, not built and then rebuilt", () => {
    const everyday = engine["live"]().flatMap((car, slot) => (EVERYDAY_BODIES.includes(car.style.id) && slot >= INITIAL_HUD.carCount ? [slot] : []));
    expect(everyday.length, "control: pool cars past the boot fleet").toBeGreaterThan(4);
    for (const slot of everyday) expect(bootBuilds.get(slot), `slot ${slot} (${engine["live"]()[slot]!.style.id}) builds`).toBe(1);
  });
});
afterAll(() => {
  engine.dispose();
  setGround(null);
});

/** Every pool car as one string: its slot, body, place and whether it is put away. */
function layout(): string[] {
  return engine["live"]().map((car, slot) => `${slot} ${car.style.id} ${car.group.position.x.toFixed(2)} ${car.group.position.z.toFixed(2)} ${car.stored ? "away" : "out"}`);
}

/** The page API's reset with the seed pinned (`window.__crush.reset()`), as the bench and capture tooling calls it. */
function reset(): void {
  expect(Reflect.get(globalThis, "__crush"), "the page's handle is this engine").toBe(engine);
  engine["pinnedSeed"] = SEED;
  try {
    engine.reset();
  } finally {
    engine["pinnedSeed"] = null;
  }
}

describe("given the open world on a pinned seed that has run for different lengths of time", () => {
  it("when it is reset, then the city starts as it does on a fresh page: the cars in the same slots, bodies and places, the clock at its start, now and three seconds on", () => {
    runSeconds(engine, 1);
    reset();
    const short = { now: layout(), clock: engine["openWorld"].crowdTime() };
    runSeconds(engine, AFTER_RESET_S);
    const shortLater = layout();

    runSeconds(engine, LONG_HISTORY_S);
    expect(engine["openWorld"].setHour(SKIPPED_TO_HOUR), "control: the clock was skipped").toBe(true);
    runSeconds(engine, 1);
    expect(layout().join("|"), "control: that history moved the traffic").not.toBe(shortLater.join("|"));
    reset();
    const long = { now: layout(), clock: engine["openWorld"].crowdTime() };
    runSeconds(engine, AFTER_RESET_S);

    expect(long.clock, "the clock right after the reset").toBe(short.clock);
    expect(firstMismatch(long.now, short.now), "the layout right after the reset").toBeUndefined();
    expect(firstMismatch(layout(), shortLater), "the layout three seconds after it").toBeUndefined();
  });

  it("when the clock is set to 17:00 a second in and parked cars pull out, then no car is stood on one leaving: every car nobody drives stands still and nothing sparks", () => {
    reset();
    runSeconds(engine, 1);
    expect(engine["openWorld"].setHour(17), "control: the clock was set").toBe(true);
    const traffic = engine["openWorld"]["traffic"];
    must(traffic, "the city has traffic");
    const showers = vi.spyOn(engine["sparks"], "hear");
    let setOut = 0;
    let fastest = 0;
    try {
      for (let frame = 0; frame < PULL_OUT_S * FRAME_HZ; frame++) {
        runSeconds(engine, 1 / FRAME_HZ);
        setOut = Math.max(setOut, traffic.counts().driving);
        for (const [id, car] of engine["live"]().entries()) if (!car.stored && traffic.drivenCarAt(id) === null) fastest = Math.max(fastest, car.velocity.length());
      }
      expect(setOut, "control: cars that set out").toBeGreaterThan(3);
      expect(fastest, "the fastest a car nobody drives went (m/s)").toBeLessThan(0.02);
      expect(showers, "spark showers").toHaveBeenCalledTimes(0);
    } finally {
      showers.mockRestore();
    }
  });

  // mutation: sed -i 's/!sight.near(x, z, KERB_KEEP) \&\& sight.unseenFor(sightId, this.seconds)/!sight.near(x, z, KERB_KEEP) \&\& sight.unseenFor(sightId, sight.now)/; s/sight.observe(sightId, x, z, SIGHT_RADIUS, this.seconds)/sight.observe(sightId, x, z, SIGHT_RADIUS)/' src/game/ai/openworld-traffic/kerb-cars.ts
  it("when he is set down far up the road on a machine that keeps up and on one that gives up three quarters of its sim time, then at the same city second the same cars stand in the same places, those he left put away", () => {
    const home = engine["race"]["lobbySlot"](0);
    const two = 2 / QUIET_HZ;
    /** The cars at each of 6 whole seconds of the city's clock after he was set down and the camera came to him, in frames of `frameS` that each run two steps. */
    const run = (frameS: number): string[] => {
      reset();
      for (let frame = 0; frame < CARS_COME_S / two; frame++) engine.advance(two, { frameDt: two });
      standAcross(0, farRoadPoint());
      for (let frame = 0; frame < CAMERA_COMES_S / two; frame++) engine.advance(two, { frameDt: two });
      const start = engine["openWorld"].crowdTime();
      const seconds: string[] = [];
      while (seconds.length < 6) {
        engine.advance(frameS, { frameDt: frameS });
        if (engine["openWorld"].crowdTime() - start > seconds.length + 1 - 1e-6) seconds.push(layout().join("|"));
      }
      return seconds;
    };
    /** How many cars of a `layout` stand near where he set out. */
    const leftBehind = (cars: string): number =>
      cars.split("|").filter((line) => {
        const [, , x, z, state] = line.split(" ");
        return state === "out" && hypot2(Number(x) - home.x, Number(z) - home.z) < LEFT_BEHIND_M;
      }).length;
    const pace = engine.pace;
    const now = Reflect.get(pace, "now");
    let tick = 0;
    // Two steps fill a frame of `two`, on both. Finer ones, which a car being crushed anywhere asks for, would be three, and the slow machine, cut after two, would be set down at an earlier second of the city.
    pace.pin = true;
    try {
      // A clock that hardly moves cuts no frame; one a second ahead of the deadline's ends each after its two steps.
      Reflect.set(pace, "now", () => (tick += 0.001));
      const fast = run(two);
      Reflect.set(pace, "now", () => performance.now() + 1000);
      const { lost } = pace;
      const slow = run(4 * two);
      expect(pace.lost - lost, "control: sim seconds the slow machine gave up").toBeGreaterThan(15);
      expect(leftBehind(fast[0]!), "control: cars standing where he set out").toBeGreaterThan(leftBehind(fast[5]!));
      expect(firstMismatch(slow, fast), "the cars, second by second").toBeUndefined();
    } finally {
      pace.pin = null;
      Reflect.set(pace, "now", now);
    }
  });

  it("when a pool car wears another everyday body than its slot's before the reset, then the reset gives it its slot's body", () => {
    reset();
    const slot = engine["live"]().findIndex((car, id) => id > 0 && EVERYDAY_BODIES.includes(car.style.id));
    const fresh = engine["live"]()[slot]!.style.id;
    const other = fresh === "wagon" ? "sedan" : "wagon";
    engine.matchCar(slot, other, STYLE_CLASS[other]);
    expect(engine["live"]()[slot]!.style.id, "control: the history changed its body").toBe(other);
    reset();
    expect(engine["live"]()[slot]!.style.id, `slot ${slot}'s body`).toBe(fresh);
  });

  it("when the FX pick moves the population tier during the run, then the reset makes the city at the tier of now, as a fresh page would", () => {
    const tierOf = (): number => Math.floor(engine["openWorld"]["crowdKey"] / CROWD_TIER_SCALE);
    reset();
    expect(tierOf(), "control: the city's tier before").toBe(POPULATION_TIER.desktop);
    engine["ultraWanted"] = true;
    try {
      runSeconds(engine, 0.2);
      expect(tierOf(), "control: the pick alone keeps the running city's tier").toBe(POPULATION_TIER.desktop);
      reset();
      expect(tierOf(), "the city's tier after the reset").toBe(POPULATION_TIER.ultra);
    } finally {
      engine["ultraWanted"] = false;
      reset();
    }
  });
});

/** The player's car is put this far (m) or more from its start, and as near past it as a road goes. */
const FAR_FROM_START_M = 120;
/** The farthest (m) a reset may put him from a spot on a road's centre line: `roadSpotNear` tries seven steps of 6 m each way along that road. */
const SEARCH_REACH_M = 42;
/** The sine of the most a car's heading may be off its road's direction (either way along it). */
const ALONG_MAX = 0.2;

/** Car `slot` stands at rest across the road at `far`. */
function standAcross(slot: number, far: { x: number; z: number; across: number }): void {
  const car = engine["live"]()[slot]!;
  car.spawnFacing(far.x, far.z, far.across, 0);
  car.group.position.y = activeGround().heightAt(far.x, far.z, 0.5);
}

/** The road point nearest the player's start among those `atLeast` m or more from it, and the yaw across that road. */
function farRoadPoint(atLeast = FAR_FROM_START_M): { x: number; z: number; across: number } {
  const start = engine["race"]["lobbySlot"](0);
  const track = engine["race"]["track"];
  must(track, "the city's course is up");
  const point = blankPoint();
  const far = { x: 0, z: 0, across: 0 };
  let nearest = Infinity;
  for (const path of track.paths()) {
    for (let s = 0; s < path.length; s += 5) {
      pointOn(path, s, point);
      const away = hypot2(point.x - start.x, point.z - start.z);
      if (away < atLeast || away >= nearest) continue;
      nearest = away;
      Object.assign(far, { x: point.x, z: point.z, across: Math.atan2(point.tx, point.tz) + Math.PI / 2 });
    }
  }
  expect(nearest, "control: a road reaches that far").toBeLessThan(Infinity);
  return far;
}

/** What a reset must leave as it is: the city (`crowd`, by identity), its seed and clock, where its people are, and its cars but the player's (`layout`'s lines). */
interface CityState {
  crowd: unknown;
  seed: number;
  clock: number;
  minute: number | null;
  people: number[];
  cars: string[];
}

/** The city now, read with no step in between, without the cars in `his`. */
function cityWithout(his: readonly number[]): CityState {
  const city = engine["openWorld"];
  const crowd = city["crowd"];
  must(crowd, "the crowd is up");
  return {
    crowd,
    seed: engine["sceneSeed"],
    clock: city.crowdTime(),
    minute: city.gameMinute(),
    people: Array.from(crowd.poses.x),
    cars: layout().filter((_, slot) => !his.includes(slot)),
  };
}

function expectSameCity(his: readonly number[], before: CityState): void {
  const after = cityWithout(his);
  expect(before.cars.length, "control: other cars in the city").toBeGreaterThan(10);
  expect(before.minute, "control: the clock runs").not.toBeNull();
  expect(after.crowd === before.crowd, "the same city, not one made again").toBe(true);
  expect(after.seed, "its seed").toBe(before.seed);
  expect(after.clock, "the crowd's clock").toBe(before.clock);
  expect(after.minute, "the game minute").toBe(before.minute);
  expect(firstMismatch(after.people, before.people), "where the people are").toBeUndefined();
  expect(firstMismatch(after.cars, before.cars), "the other cars' slots, bodies and places").toBeUndefined();
}

function paneStates(slot: number): string {
  return engine["live"]()[slot]!.glassPanes.map((pane) => pane.state).join();
}

/** Car `slot`, the one he drives, across a road far from his start, wrecked with its windshield hit, and the clock an hour on; where it lies and how its panes were before the hit. */
function wreckedFarAway(slot = 0) {
  runSeconds(engine, 0.2);
  expect(engine["openWorld"].skipDay(1), "control: the clock was moved on").toBe(true);
  const far = farRoadPoint();
  const car = engine["live"]()[slot]!;
  car.stored = false;
  car.group.visible = true;
  standAcross(slot, far);
  const whole = paneStates(slot);
  car.hitGlass("windshield");
  car.disable();
  runSeconds(engine, 0.2);
  expect(car.crashed && !car.deform.drivetrainAlive && car.deform.massActive, "control: the car is a wreck with a dead engine").toBe(true);
  expect(paneStates(slot), "control: its windshield is broken").not.toBe(whole);
  return { x: car.group.position.x, z: car.group.position.z, whole };
}

/** Car `slot` is repaired and at rest along the road by `from`, its panes `panes`. */
function expectRepairedNear(slot: number, from: { x: number; z: number }, panes: string): void {
  const car = engine["live"]()[slot]!;
  const { x, z } = car.group.position;
  const road = nearestRoad(engine, x, z);
  const reach = nearestRoad(engine, from.x, from.z).distance + SEARCH_REACH_M;
  expect(hypot2(x - from.x, z - from.z), "how far from where he was (m)").toBeLessThanOrEqual(reach);
  expect(road.distance, "off the road's centre line (m)").toBeLessThan(1);
  const heading = car.group.getWorldDirection(new THREE.Vector3());
  expect(Math.abs(heading.x * road.tz - heading.z * road.tx), "turned off the road's direction (sine)").toBeLessThan(ALONG_MAX);
  expect(car.velocity.length(), "at rest").toBe(0);
  expect(car.crashed, "a wreck").toBe(false);
  expect(car.deform.drivetrainAlive, "its engine runs").toBe(true);
  expect(car.deform.massActive, "its body is crushing").toBe(false);
  expect(car.driverOut, "its driver is in").toBeNull();
  expect(paneStates(slot), "its glass").toBe(panes);
}

/** This machine's player is at the wheel of car `slot`, repaired and at rest along the road by `from`. */
function expectFreshNear(slot: number, from: { x: number; z: number }, panes: string): void {
  expectRepairedNear(slot, from, panes);
  expect(engine["seat"].mode, "the seat").toBe("drive");
  expect(engine["seat"].carIndex, "the car he is at the wheel of").toBe(slot);
  expect(engine["race"].self, "the car his pedals drive").toBe(slot);
}

/** The control pressed and let go, with no sim step in between (two input polls: a tap acts on its release). */
function pressReset(control: "button" | "R" | "D-pad down"): void {
  if (control === "button") {
    engine.playerReset();
    return;
  }
  if (control === "D-pad down") engine.touch.tapped |= 1 << PAD_BUTTON.down;
  else pressKey(engine, "KeyR");
  engine["keys"].delete("KeyR");
  engine["pollInput"](1 / FRAME_HZ);
  engine["pollInput"](1 / FRAME_HZ);
}

/** A car of the driver's list whose body is not the one car 0 has. */
function anotherCar() {
  const worn = engine["live"]()[0]!.style.id;
  const pick = DRIVER_CARS.find((car) => car.style !== worn);
  must(pick, "the list has another body");
  return pick;
}

describe("given the open world, the player's car wrecked across a road far from its start and the clock an hour on", () => {
  const resets = [
    { it: "when he presses the HUD's Reset button, then he is in the car repaired on the road by where he was, and the city, its clock, people and other cars are as they were", control: "button" },
    { it: "when he taps R, then he is in the car repaired on the road by where he was, and the city, its clock, people and other cars are as they were", control: "R" },
    { it: "when he taps D-pad down, then he is in the car repaired on the road by where he was, and the city, its clock, people and other cars are as they were", control: "D-pad down" },
  ] as const;
  for (const testCase of resets) {
    it(testCase.it, () => {
      const wreck = wreckedFarAway();
      const before = cityWithout([0]);
      pressReset(testCase.control);
      expectFreshNear(0, wreck, wreck.whole);
      expectSameCity([0], before);
    });
  }

  it("when he presses Reset and no road spot near him is clear, then his car is repaired at its start, and the city is as it was", () => {
    wreckedFarAway();
    const before = cityWithout([0]);
    const search = vi.spyOn(engine["race"], "placeNear").mockReturnValue(false);
    try {
      pressReset("button");
    } finally {
      search.mockRestore();
    }
    const start = engine["race"]["lobbySlot"](0);
    const car = engine["live"]()[0]!;
    expect(hypot2(car.group.position.x - start.x, car.group.position.z - start.z), "off its start (m)").toBeLessThan(0.5);
    expect(car.crashed, "a wreck").toBe(false);
    expect(engine["seat"].mode, "the seat").toBe("drive");
    expectSameCity([0], before);
  });
});

describe("given the open world, the player's car wrecked far from its start, and a setting that starts other scenes over", () => {
  const picks = [
    { it: "when he picks another car in the settings, then he is in it on the road by where he was, and the city and its clock run on", setting: "settings car" },
    { it: "when he picks another car in the race setup, then he is in it on the road by where he was, and the city and its clock run on", setting: "setup car" },
  ] as const;
  for (const testCase of picks) {
    it(testCase.it, () => {
      const wreck = wreckedFarAway();
      const before = cityWithout([0]);
      const pick = anotherCar();
      if (testCase.setting === "settings car") engine.setPlayerCar(pick.id);
      else {
        // The first pick an engine hears is the saved one of its boot: the car he has, which changes nothing.
        engine.setDriver("", engine["playerCar"].id);
        engine.setDriver("", pick.id);
      }
      expect(engine["live"]()[0]!.style.id, "his car's body").toBe(pick.style);
      expectFreshNear(0, wreck, engine["live"]()[0]!.glassPanes.map(() => "intact").join());
      expectSameCity([0], before);
    });
  }

  it("when the saved car reaches the engine at boot, then it stands on his start seat, he is at its wheel, and the city starts again from the same seed", () => {
    wreckedFarAway();
    const { seed, clock } = cityWithout([0]);
    const pick = anotherCar();
    engine["driverCar"] = null;
    engine.setDriver("", pick.id);
    const start = engine["race"]["lobbySlot"](0);
    const car = engine["live"]()[0]!;
    expect(car.style.id, "his car's body").toBe(pick.style);
    expect(hypot2(car.group.position.x - start.x, car.group.position.z - start.z), "off his start seat (m)").toBeLessThan(0.01);
    expect(car.yaw, "its heading").toBeCloseTo(start.yaw, 6);
    expect(car.crashed, "a wreck").toBe(false);
    expect(engine["seat"].mode, "the seat").toBe("drive");
    expect(engine["seat"].carIndex, "the car he is at the wheel of").toBe(0);
    expect(engine["sceneSeed"], "the seed").toBe(seed);
    expect(engine["openWorld"].crowdTime(), "the clock is back at its start").toBeLessThan(clock);
  });

  it("when he switches the deform mode with another wreck in the street, then that wreck stays on the solver that dented it until it is stood again, and every car that is no wreck takes the new one", () => {
    reset();
    runSeconds(engine, 0.2);
    const slot = engine["live"]().length - 1;
    engine["openWorld"].adopt(slot);
    const other = engine["live"]()[slot]!;
    // Stood once in its own paint, so standing it again below dresses nothing: only the standing itself can set its solver.
    const far = farRoadPoint();
    engine["standTrafficCar"](other, far.x, far.z, far.across, null);
    wreckedFarAway(slot);
    const was = engine["deformMode"];
    const now = was === "shape" ? "lattice" : "shape";
    const whole = engine["live"]().filter((car) => !car.deform.massActive);
    const before = cityWithout([0]);
    engine.toggleDeformMode();
    try {
      expect(other.deform.mode, "the wreck's solver").toBe(was);
      expect(other.crashed, "it is still a wreck").toBe(true);
      expect(whole.length, "control: cars that are no wrecks").toBeGreaterThan(10);
      expect(whole.filter((car) => car.deform.mode !== now), "whole cars on the old solver").toHaveLength(0);
      expect(engine["live"]()[0]!.deform.mode, "his own car's solver").toBe(now);
      expectSameCity([0], before);
      const { x, z } = other.group.position;
      engine["standTrafficCar"](other, x, z, 0, null);
      expect(other.crashed, "stood again it is repaired").toBe(false);
      expect(other.deform.mode, "and takes the picked solver").toBe(now);
    } finally {
      engine.toggleDeformMode();
    }
  });

  it("when he switches the deform mode, then his car is repaired on the road by where he was in the new mode, and the city and its clock run on", () => {
    const wreck = wreckedFarAway();
    const before = cityWithout([0]);
    const mode = engine["deformMode"];
    engine.toggleDeformMode();
    expect(engine["live"]()[0]!.deform.mode, "the solver").toBe(mode === "shape" ? "lattice" : "shape");
    expectFreshNear(0, wreck, wreck.whole);
    expectSameCity([0], before);
  });

  it("when he puts every setting back to its default, then his car is repaired on the road by where he was, and the city, its clock and its traffic run on", () => {
    const wreck = wreckedFarAway();
    const before = cityWithout([0]);
    engine.resetDefaults();
    expect(engine["deformMode"], "the solver").toBe(INITIAL_HUD.deformMode);
    expectFreshNear(0, wreck, engine["live"]()[0]!.glassPanes.map(() => "intact").join());
    expectSameCity([0], before);
  });
});

describe("given the open world, the player at the wheel of a city car he took, wrecked far from his start", () => {
  /** He has the last car of the pool, as getting in at its door gives it to him. */
  function takeCityCar(): number {
    const taken = engine["live"]().length - 1;
    const desk = engine["desk"];
    expect(desk.table.sit(0, taken, 0), "control: its driver's seat is free").toBe(true);
    desk["drives"](0, taken, engine["live"]()[taken]!);
    engine["onFoot"]["host"].adopt(taken);
    engine["seat"].focus(taken);
    engine["seat"].mode = "drive";
    return taken;
  }

  it("when he presses Reset, then that car is the one repaired by where he was; when he then picks another car for his own, then he is in his own beside it", () => {
    // His own car goes back to its start: an earlier row left it where this one lays the taken car.
    reset();
    runSeconds(engine, 0.2);
    const taken = takeCityCar();
    const wreck = wreckedFarAway(taken);
    const before = cityWithout([0, taken]);
    pressReset("button");
    expectFreshNear(taken, wreck, wreck.whole);
    const { x, z } = engine["live"]()[taken]!.group.position;
    engine.setPlayerCar(anotherCar().id);
    expectFreshNear(0, { x, z }, engine["live"]()[0]!.glassPanes.map(() => "intact").join());
    expectSameCity([0, taken], before);
    reset();
  });
});

describe("given the open world with a guest in the room, the host at the wheel of his own car at the start", () => {
  const GUEST = 1;
  /** The guest on foot stands on a road this far (m) or more from the start, so farther from his wreck than a reset's search reaches. */
  const GUEST_STANDS_M = 220;

  afterEach(() => {
    engine["desk"].table.leave(GUEST);
    engine["desk"]["lastDriven"][GUEST] = -1;
  });

  /** The guest drives the last car of the pool, wrecked far from the start. */
  function guestWrecked() {
    reset();
    runSeconds(engine, 0.2);
    const slot = engine["live"]().length - 1;
    expect(engine["desk"].table.sit(GUEST, slot, 0), "control: its driver's seat is free").toBe(true);
    engine["desk"]["drives"](GUEST, slot, engine["live"]()[slot]!);
    return { slot, ...wreckedFarAway(slot) };
  }

  /** Runs `act` with the guest in the room's roster, as every guest is once his join is done. */
  function withGuestInRoster(act: () => void): void {
    const seats = engine["netSeats"];
    engine["netSeats"] = new Map([[GUEST, "Zed"]]);
    try {
      act();
    } finally {
      engine["netSeats"] = seats;
    }
  }

  /** Runs `act` with the guest heard on foot at `stands` at crowd second `clock`. */
  function withGuestOnFoot(stands: { x: number; z: number; across: number }, clock: number, act: () => void): void {
    const foot = makeFootRecord();
    Object.assign(foot, { seq: 1, x: stands.x, z: stands.z, heading: stands.across, crowdTime: clock });
    engine["openWorld"].hearFoot(GUEST, foot);
    try {
      act();
    } finally {
      engine["openWorld"].hearFoot(GUEST, { ...foot, seq: 2, left: true });
    }
  }

  function expectHostAtHisWheel(): void {
    expect(engine["seat"].mode, "the host's seat").toBe("drive");
    expect(engine["seat"].carIndex, "the host's car").toBe(0);
    expect(engine["desk"].table.driverOf(0), "who the seat table has at its wheel").toBe(0);
  }

  it("when the guest's reset reaches the host while he drives, then his car is repaired on the road by where he was, he is still at its wheel, and the host's car, the city and its clock are as they were", () => {
    const guest = guestWrecked();
    const before = cityWithout([guest.slot]);
    engine["net"]["game"].resetLobbyCar(GUEST);
    expectRepairedNear(guest.slot, guest, guest.whole);
    expect(engine["desk"].table.driverOf(guest.slot), "who drives it").toBe(GUEST);
    expectHostAtHisWheel();
    expectSameCity([guest.slot], before);
  });

  it("when the guest's reset reaches the host while he is on foot far from his car, then that car is repaired on the road by where he stands and he is at its wheel", () => {
    const guest = guestWrecked();
    engine["desk"].table.leave(GUEST);
    const stands = farRoadPoint(GUEST_STANDS_M);
    const before = cityWithout([guest.slot]);
    withGuestOnFoot(stands, before.clock, () => engine["net"]["game"].resetLobbyCar(GUEST));
    expectRepairedNear(guest.slot, stands, guest.whole);
    expect(engine["desk"].table.driverOf(guest.slot), "who drives it").toBe(GUEST);
    expectHostAtHisWheel();
    expectSameCity([guest.slot], before);
  });

  it("when others drive both the car the guest last drove and his own and his reset reaches the host while he is on foot, then a car nobody used is repaired on the road by where he stands with him at its wheel, and no other car moves", () => {
    const guest = guestWrecked();
    const { table } = engine["desk"];
    const others = [[2, guest.slot], [3, GUEST]] as const;
    table.leave(GUEST);
    for (const [actor, car] of others) expect(table.sit(actor, car, 0), `control: car ${car}'s wheel is free`).toBe(true);
    const stands = farRoadPoint(GUEST_STANDS_M);
    const before = cityWithout([]);
    try {
      withGuestOnFoot(stands, before.clock, () => engine["net"]["game"].resetLobbyCar(GUEST));
      const given = table.carOf(GUEST);
      expect([-1, 0, GUEST, guest.slot].includes(given), `car ${given} is nobody's`).toBe(false);
      expect(table.driverOf(given), "who drives it").toBe(GUEST);
      expectRepairedNear(given, stands, engine["live"]()[given]!.glassPanes.map(() => "intact").join());
      expect(engine["live"]()[given]!.stored, "it is put away").toBe(false);
      for (const [actor, car] of others) expect(table.driverOf(car), `who drives car ${car}`).toBe(actor);
      expectHostAtHisWheel();
      expectSameCity([given], { ...before, cars: before.cars.filter((_, slot) => slot !== given) });
    } finally {
      for (const [actor] of others) table.leave(actor);
    }
  });

  it("when the guest has just been thrown from his car and his reset reaches the host before his first place on foot, then that car is repaired on the road by where it lay and he is at its wheel", () => {
    const guest = guestWrecked();
    engine["live"]()[guest.slot]!.driverOut = "windshield";
    engine["desk"].driverEjected(guest.slot);
    expect(engine["desk"].table.carOf(GUEST), "control: he sits nowhere").toBe(-1);
    const before = cityWithout([guest.slot]);
    withGuestInRoster(() => engine["net"]["game"].resetLobbyCar(GUEST));
    expectRepairedNear(guest.slot, guest, guest.whole);
    expect(engine["desk"].table.driverOf(guest.slot), "who drives it").toBe(GUEST);
    expectHostAtHisWheel();
    expectSameCity([guest.slot], before);
  });

  it("when the guest rides beside the host and his reset reaches the host, then no car moves and he keeps his seat", () => {
    reset();
    runSeconds(engine, 0.2);
    expect(engine["desk"].table.sit(GUEST, 0, 1), "control: the seat beside the host is free").toBe(true);
    const before = cityWithout([]);
    engine["net"]["game"].resetLobbyCar(GUEST);
    expect(engine["desk"].table.holderOf(0, 1), "who sits beside the host").toBe(GUEST);
    expectHostAtHisWheel();
    expectSameCity([], before);
  });

  it("when a guest has just joined and sits nowhere yet, then his car is put on his start seat and he is at its wheel", () => {
    reset();
    runSeconds(engine, 0.2);
    engine["openWorld"].adopt(GUEST);
    const before = cityWithout([GUEST]);
    engine["net"]["game"].resetLobbyCar(GUEST);
    const start = engine["race"]["lobbySlot"](GUEST);
    const car = engine["live"]()[GUEST]!;
    expect(hypot2(car.group.position.x - start.x, car.group.position.z - start.z), "off his start seat (m)").toBeLessThan(0.01);
    expect(engine["desk"].table.driverOf(GUEST), "who drives it").toBe(GUEST);
    expectHostAtHisWheel();
    expectSameCity([GUEST], before);
  });

  it("when the host presses Reset scene, then his car and the guest's are each repaired on the road by where they were, and the city, its seed, its clock and its other cars are as they were", () => {
    const guest = guestWrecked();
    const { x, z } = engine["live"]()[0]!.group.position;
    const before = cityWithout([0, guest.slot]);
    withGuestInRoster(() => engine["net"]["game"].resetLobbyScene());
    expectFreshNear(0, { x, z }, engine["live"]()[0]!.glassPanes.map(() => "intact").join());
    expectRepairedNear(guest.slot, guest, guest.whole);
    expect(engine["desk"].table.driverOf(guest.slot), "who drives the guest's car").toBe(GUEST);
    expectSameCity([0, guest.slot], before);
  });

  // mutation: sed -i 's/^    this.race.mendAll();/    void 0;/' src/game/engine/engine.ts
  // mutation: sed -i 's/^      mendProp: (index, swing) => this.ragdolls.mendProp(index, swing),/      mendProp: () => {},/' src/game/engine/engine.ts
  // mutation: sed -i 's/^      hooked: (index) => this.tether.ties(index),/      hooked: () => false,/' src/game/engine/engine.ts
  // mutation: sed -i 's/ || \[...this.netSeats.keys()\].some(.*isThere(_actorSpot.x, _actorSpot.y, _actorSpot.z, false)),/,/' src/game/engine/engine.ts
  it("when the host presses Reset scene with four benches and a lamp off their spots, a guest on foot at the first bench and a hook held on the second, then those two stay down and the others are drawn as they were", async () => {
    await engine["ragdolls"].preload();
    reset();
    runSeconds(engine, 0.2);
    engine["desk"].table.leave(GUEST);
    const race = engine["race"];
    const benches = race.props.flatMap((prop, index) => (prop.prefab === PREFAB.bench && race.canStand(index) ? [index] : [])).slice(0, 4);
    const things = [...benches, race.props.findIndex((prop, index) => prop.prefab === PREFAB.acornLamp && race.canStand(index))];
    const moved = (): boolean[] => things.map((index) => race["art"]!.props["moved"][index] !== 0);
    for (const index of things) race["flyFrom"](index);
    runSeconds(engine, 0.5);
    expect(moved(), "control: drawn off their spots").toEqual([true, true, true, true, true]);
    const { x, z } = race.props[things[0]!]!;
    const hold = engine.tether["holds"][GUEST]!;
    Object.assign(hold, { held: true, car: RAPIER, thing: thingCode(THING.prop, things[1]!) });
    try {
      withGuestOnFoot({ x, z, across: 0 }, engine["openWorld"].crowdTime(), () => withGuestInRoster(() => engine["net"]["game"].resetLobbyScene()));
    } finally {
      hold.held = false;
    }
    runSeconds(engine, 2);
    expect(things.map((index) => race.propKnocked(index)), "off their spots").toEqual([true, true, false, false, false]);
    expect(moved(), "drawn off their spots").toEqual([true, true, false, false, false]);
    expectHostAtHisWheel();
    race.resetProps();
  });
});

describe("given the open world, the player having taken a city car far down the pool", () => {
  it("when he picks the race and starts it with Drive, then he is the race's player in car 0, at the wheel, and nobody is spectated", () => {
    const race = engine["race"];
    const taken = engine["live"]().length - 1;
    expect(taken, "control: the taken car is past any race field").toBeGreaterThan(race.options.aiCount + 1);
    expect(race.adoptCar(taken), "control: the free roam gave him that car").toBe(true);
    expect(race.self, "control: his car in the open world").toBe(taken);
    engine["looping"] = false;
    engine.toggleRace();
    runSeconds(engine, 0.2);
    expect(race["menu"], "the menu up").toBe("setup");
    expect(engine["live"]().length, "the cars behind the setup menu: the race's field, none of the city's").toBe(race.options.aiCount + 1);
    engine.raceCommand({ type: "options", options: { spectate: false } });
    engine.raceCommand({ type: "start" });
    runSeconds(engine, 0.5);
    expect(race.self, "his car in the race").toBe(0);
    expect(race["entrants"].map((entrant) => entrant.kind).join(), "the field").toBe(["player", ...Array.from({ length: race.options.aiCount }, () => "ai")].join());
    expect(race["spectating"], "spectating").toBe(false);
    expect(engine["seat"].mode, "the seat").toBe("drive");
    expect(engine["seat"].drivable?.(0), "car 0 is his to drive").toBe(true);
  });
});
