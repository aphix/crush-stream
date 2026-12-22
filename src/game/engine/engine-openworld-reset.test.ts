import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { CROWD_TIER_SCALE, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { EVERYDAY_BODIES } from "../ai/openworld-traffic/traffic-constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { DRIVER_CARS } from "../match/types.ts";
import { PAD_BUTTON } from "../vehicle/gamepad.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { activeGround, setGround } from "../world/ground.ts";
import { blankPoint, pointOn } from "../world/track.ts";
import { INITIAL_HUD } from "../hud/hud-store.ts";
import { CrashEngine } from "./engine.ts";
import { bootEngine, nearestRoad, pressKey, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

/** The seed the link pins (hex): the city of this run. */
const SEED = 0x993868;
/** Seconds the traffic runs after a reset before the layout is read again. */
const AFTER_RESET_S = 3;
/** Seconds of history one tab has and another has not. */
const LONG_HISTORY_S = 30;
const SKIPPED_TO_HOUR = 15;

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
    engine = await bootEngine({ device: "desktop" });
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

/** The road point nearest the player's start among those past `FAR_FROM_START_M`, and the yaw across that road. */
function farRoadPoint(): { x: number; z: number; across: number } {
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
      if (away < FAR_FROM_START_M || away >= nearest) continue;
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
  car.spawnFacing(far.x, far.z, far.across, 0);
  car.group.position.y = activeGround().heightAt(far.x, far.z, 0.5);
  const whole = paneStates(slot);
  car.hitGlass("windshield");
  car.disable();
  runSeconds(engine, 0.2);
  expect(car.crashed && !car.deform.drivetrainAlive && car.deform.massActive, "control: the car is a wreck with a dead engine").toBe(true);
  expect(paneStates(slot), "control: its windshield is broken").not.toBe(whole);
  return { x: car.group.position.x, z: car.group.position.z, whole };
}

/** He is at the wheel of car `slot`, repaired and at rest along the road by `wreck`. */
function expectFreshNear(slot: number, wreck: { x: number; z: number }, panes: string): void {
  const car = engine["live"]()[slot]!;
  const { x, z } = car.group.position;
  const road = nearestRoad(engine, x, z);
  const reach = nearestRoad(engine, wreck.x, wreck.z).distance + SEARCH_REACH_M;
  expect(hypot2(x - wreck.x, z - wreck.z), "how far from where he was (m)").toBeLessThanOrEqual(reach);
  expect(road.distance, "off the road's centre line (m)").toBeLessThan(1);
  const heading = car.group.getWorldDirection(new THREE.Vector3());
  expect(Math.abs(heading.x * road.tz - heading.z * road.tx), "turned off the road's direction (sine)").toBeLessThan(ALONG_MAX);
  expect(car.velocity.length(), "at rest").toBe(0);
  expect(car.crashed, "a wreck").toBe(false);
  expect(car.deform.drivetrainAlive, "its engine runs").toBe(true);
  expect(car.deform.massActive, "its body is crushing").toBe(false);
  expect(car.driverOut, "its driver is in").toBeNull();
  expect(paneStates(slot), "its glass").toBe(panes);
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
      else engine.setDriver("", pick.id);
      expect(engine["live"]()[0]!.style.id, "his car's body").toBe(pick.style);
      expectFreshNear(0, wreck, engine["live"]()[0]!.glassPanes.map(() => "intact").join());
      expectSameCity([0], before);
    });
  }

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
