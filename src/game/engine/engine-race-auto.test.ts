import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { WATCH } from "../match/auto-watch.ts";
import { PILE_SLOMO, PileSlomo } from "../match/phase.ts";
import { TRACK_ID } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { blankPoint } from "../world/track.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";

const SPECTATE = { trackId: TRACK_ID.oval, laps: 12, aiCount: 7, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: true, noReset: false };
/** Past the lights: the field is racing. */
const UNDER_WAY_S = 6;
/** The pile: its cars, how far from its middle (m) they start, how fast they come (m/s), and where along the lap (m). */
const PILE = { cars: 5, from: 7, speed: 16, at: 60 };
const LOOK_S = 0.1;
/** Long enough for the wrecks of the last pile to be put back on the course. */
const SETTLE_S = 6;

/** `PILE.cars` cars, the watched one among them, run at one point from all sides. */
function throwTogether(engine: CrashEngine): void {
  const race = engine["race"];
  const middle = race["track"]!.pointAt(PILE.at, blankPoint());
  const watched = engine["seat"].carIndex;
  const others = race.racers.map((racer) => racer.id).filter((id) => id !== watched);
  for (const [k, id] of [watched, ...others].slice(0, PILE.cars).entries()) {
    const angle = (k * 2 * Math.PI) / PILE.cars;
    const car = engine["live"]()[id]!;
    car.spawnFacing(middle.x - PILE.from * Math.sin(angle), middle.z - PILE.from * Math.cos(angle), angle, PILE.speed);
    car.group.position.y = middle.y;
  }
}

/** The cars pile up; over the `seconds` that follow, the slowest time ran and the most cars in the pile on screen. */
function pileUp(engine: CrashEngine, seconds: number): { slowest: number; cars: number } {
  Object.assign(engine, { pileSlomo: new PileSlomo() });
  throwTogether(engine);
  let slowest = Infinity;
  let cars = 0;
  for (let at = 0; at < seconds; at += LOOK_S) {
    runSeconds(engine, LOOK_S);
    slowest = Math.min(slowest, engine["clock"].timeScale);
    cars = Math.max(cars, engine["race"]["autoWatch"].crash);
  }
  return { slowest, cars };
}

/** A race nobody drives, watched on Auto by somebody alone: a pile slows it. */
const WATCHED_ALONE = { driver: "ai", role: "off", slomo: true, pace: null, seat: "follow", view: "auto" } as const;

/** Puts the race, the viewer's settings and his camera as `given` says. */
function arrange(engine: CrashEngine, given: { driver: "ai" | "player"; role: "off" | "host"; slomo: boolean; pace: number | null; seat: "follow" | "global"; view: "auto" | "free" }): void {
  engine["race"]["entrants"].at(-1)!.kind = given.driver;
  Object.defineProperty(engine["net"], "role", { value: given.role, configurable: true, writable: true });
  engine.autoSlomo = given.slomo;
  engine.setTimeScale(given.pace);
  engine["seat"].mode = given.seat;
  engine["view"].spec = given.view;
}

const NEVER_SLOWS = [
  // mutation: sed -i 's/this.entrants.every((e) => e.kind === "ai")/true/' src/game/engine/engine-race.ts
  { it: "when somebody drives in the race, then a pile slows nothing", ...WATCHED_ALONE, driver: "player" },
  // mutation: sed -i 's/ \&\& this.net.role === "off" \&\& this.autoSlomo/ \&\& this.autoSlomo/' src/game/engine/engine.ts
  { it: "when the race is a room's, then a pile slows nothing", ...WATCHED_ALONE, role: "host" },
  // mutation: sed -i 's/this.net.role === "off" \&\& this.autoSlomo \&\& /this.net.role === "off" \&\& /' src/game/engine/engine.ts
  { it: "when the Slow-mo setting is off, then a pile slows nothing", ...WATCHED_ALONE, slomo: false },
  // mutation: sed -i 's/ \&\& c.userTimeScale === null \&\& this.seat/ \&\& this.seat/' src/game/engine/engine.ts
  { it: "when the viewer has picked half speed, then a pile leaves it at that", ...WATCHED_ALONE, pace: 0.5 },
  // mutation: sed -i 's/ \&\& this.seat.mode === "follow" \&\& !this.view.flying;/ \&\& !this.view.flying;/' src/game/engine/engine.ts
  { it: "when the camera looks at the whole scene and follows no car, then a pile slows nothing", ...WATCHED_ALONE, seat: "global" },
  // mutation: sed -i 's/ \&\& !this.view.flying;/;/' src/game/engine/engine.ts
  { it: "when the viewer flies freely, then a pile slows nothing", ...WATCHED_ALONE, view: "free" },
] as const;

const IN_TROUBLE = [
  // mutation: sed -i 's/car.deform.wheelsOn < 4 ||/false ||/' src/game/engine/engine-race.ts
  { it: "when a car drives on at 10 m/s short of a wheel, then Auto reads it as in trouble", speed: 10, tilt: 0, isWheelOff: true, expected: true },
  // mutation: sed -i 's/ || 1 - 2 \* (x \* x + z \* z) < LIMP.up//' src/game/engine/engine-race.ts
  { it: "when a car rides a wall at 10 m/s, tilted by 45 degrees, then Auto reads it as in trouble", speed: 10, tilt: Math.PI / 4, isWheelOff: false, expected: true },
  { it: "when a car leans by 25 degrees as on a banked bend, then Auto does not", speed: 10, tilt: (25 * Math.PI) / 180, isWheelOff: false, expected: false },
  { it: "when a car lies on its side, then Auto does not", speed: 0, tilt: Math.PI / 2, isWheelOff: false, expected: false },
] as const;

describe("given a spectator race on Auto on the real engine, five of its cars about to run into each other, the watched one among them", () => {
  let engine: CrashEngine;

  beforeAll(async () => {
    stubBrowser();
    engine = await bootEngine({ pacer: true });
    engine.toggleRace();
    engine.raceCommand({ type: "program", options: SPECTATE });
    engine.raceCommand({ type: "start" });
    runSeconds(engine, UNDER_WAY_S);
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i '/^        this.slowForPile(wallDt);/d' src/game/engine/engine.ts
  it("when they pile up, then time runs at 0.4 while the pile is young, and at its own pace again once 3 s are over", () => {
    const { slowest, cars } = pileUp(engine, PILE_SLOMO.hold - 0.5);
    expect(cars, "cars in the pile on screen").toBeGreaterThanOrEqual(WATCH.pile);
    expect(slowest, "the slowest time runs").toBeCloseTo(PILE_SLOMO.scale, 2);
    runSeconds(engine, 2);
    expect(engine["clock"].timeScale, "back at its own pace").toBe(1);
  });

  // mutation: sed -i 's/rec.place === 1 \&\& s.laps/s.laps/' src/game/engine/engine-race.ts
  // mutation: sed -i 's/ < hypot2(c.vx, c.vz) \* WATCH.finishS;/ < 0;/' src/game/engine/engine-race.ts
  it("when the first two are 60 m before the end of the last lap at 30 m/s, then Auto reads the leader alone as about to win, and nobody 200 m before it", () => {
    const race = engine["race"];
    const session = race["session"]!;
    const [first, second] = session.order();
    const winningAt = (left: number): number[] => {
      for (const id of [first!, second!]) {
        session.cars[race["rowOf"][id]!]!.progress = session.laps * race["track"]!.length - left;
        engine["live"]()[id]!.velocity.set(30, 0, 0);
      }
      race.autoStep(-1, true);
      return race["autoCands"].filter((cand) => cand.winning).map((cand) => cand.id);
    };
    expect(winningAt(200), "200 m before the line").toHaveLength(0);
    const near = winningAt(60);
    expect(near, "60 m before it").toHaveLength(1);
    expect(near[0], "the leader").toBe(first);
  });

  for (const testCase of IN_TROUBLE) {
    it(testCase.it, () => {
      const race = engine["race"];
      const id = race.racers.at(-1)!.id;
      const car = engine["live"]()[id]!;
      const hub = car.deform["at"].hubFL;
      const { popped } = hub;
      hub.popped = testCase.isWheelOff;
      car.velocity.set(testCase.speed, 0, 0);
      car.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), testCase.tilt);
      race.autoStep(-1, true);
      hub.popped = popped;
      expect(race["autoCands"][id]!.limp, "drives on in trouble").toBe(testCase.expected);
    });
  }

  for (const testCase of NEVER_SLOWS) {
    it(testCase.it, () => {
      runSeconds(engine, SETTLE_S);
      arrange(engine, testCase);
      try {
        const { slowest, cars } = pileUp(engine, 1.5);
        expect(cars, "the control: a pile is on screen").toBeGreaterThanOrEqual(WATCH.pile);
        expect(slowest, "the slowest time runs").toBe(testCase.pace ?? 1);
      } finally {
        arrange(engine, WATCHED_ALONE);
      }
    });
  }
});
