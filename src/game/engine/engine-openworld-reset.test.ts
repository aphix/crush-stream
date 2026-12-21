import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { CROWD_TIER_SCALE, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { EVERYDAY_BODIES } from "../ai/openworld-traffic/traffic-constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { setGround } from "../world/ground.ts";
import { INITIAL_HUD } from "../hud/hud-store.ts";
import { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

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

/** The Reset button with the seed pinned, as a pasted link's tab has it. */
function reset(): void {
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
