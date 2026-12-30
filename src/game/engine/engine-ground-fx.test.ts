import * as THREE from "three";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FIGURE_TIME } from "../present/dummy-jiggle.ts";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { CAR_HIT } from "../present/hit-foot.ts";
import { WHEEL_PUFF } from "../present/engine-fx.ts";
import { MATERIAL_SNOW } from "../vehicle/material-class.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { Ground, setGround } from "../world/ground.ts";
import { C_SURF, HIT_SIZE } from "../world/surfaces.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const ROAD_HEIGHT = 10;
class RaisedRoad extends Ground {
  constructor() {
    super();
    this.addPlane(ROAD_HEIGHT, -1e4, 1e4, -1e4, 1e4, Infinity);
  }
}
const ROADS = [
  { road: "flat ground", height: 0 },
  { road: "a road 10 m up", height: ROAD_HEIGHT },
] as const;
/** Open ground well away from the sandbox's barrier, lamp posts and balls. */
const SPOT = { x: 90, z: 90 };
/** How far (m) a wheel moves between two frames: 18 m/s, a slide and no jump. */
const STEP_M = 0.3;

// One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
let engine: CrashEngine;
beforeAll(async () => {
  stubBrowser();
  engine = await bootEngine();
  engine.setFxTier("high");
});
afterEach(() => {
  vi.restoreAllMocks();
  setGround(null);
});
afterAll(() => engine.dispose());

/** Car 0 at rest on the road at `height`, its origin `over` m above it, rolled by `roll` rad, its wheels' contact as a slice there would leave it. */
function standCar(height: number, over = 0, roll = 0): DeformableCar {
  setGround(height === 0 ? null : new RaisedRoad());
  const car = engine["live"]()[0]!;
  car.spawnFacing(SPOT.x, SPOT.z, 0, 0);
  car.group.position.y = height + over;
  car.group.rotation.set(0, 0, roll);
  car.group.updateMatrixWorld(true);
  car.refreshBasis();
  car.restoreContact();
  return car;
}

/** The heights (m) at which the sight test is asked and the tyre smoke and hub sparks are born over one wheel pass in which `move` carries the wheels on. */
function slipFxHeights(car: DeformableCar, move: () => void): { asked: number[]; smoke: number[]; sparks: number[] } {
  const heights = { asked: [] as number[], smoke: [] as number[], sparks: [] as number[] };
  const cine = engine["cine"];
  vi.spyOn(engine["witness"], "sees").mockImplementation((at) => heights.asked.push(at.y) > 0);
  vi.spyOn(cine.tyreSmoke, "emitAt").mockImplementation((at) => void heights.smoke.push(at.y));
  vi.spyOn(engine["sparks"], "poof").mockImplementation((at) => void heights.sparks.push(at.y));
  // One array for both frames, as the game passes: another array is other cars, and the wheels' last places are forgotten.
  const cars = [car];
  cine.marks.update(cars, FRAME);
  move();
  cine.marks.update(cars, FRAME);
  cine["emitSlipFx"](1, 1, 1);
  return heights;
}

/** The heights (m) one puff of `car`'s engine smoke is born at, one a mass of its engine, and those masses' own. */
function plumeHeights(car: DeformableCar): { plume: number[]; engine: number[] } {
  const plume: number[] = [];
  vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
  vi.spyOn(engine["smoke"], "plume").mockImplementation((at) => void plume.push(at.y));
  car.disable();
  engine["puffEngine"](car);
  return { plume, engine: [car.deform.massWorld("engineL").y, car.deform.massWorld("engineR").y] };
}

describe("given a wreck with a dead engine on flat ground and on a road 10 m up", () => {
  for (const { road, height } of ROADS) {
    it(`when it smokes on its wheels on ${road}, then the plume is born 0.12 m over the road`, () => {
      const { plume } = plumeHeights(standCar(height));
      expect(plume, "one plume a side of the engine").toHaveLength(2);
      for (const y of plume) expect(y, "height over the world's zero (m)").toBeCloseTo(height + 0.12, 5);
    });

    const poses = [
      { it: `when it smokes on its roof on ${road}, then the plume is born at its engine`, over: 1.3, roll: Math.PI },
      { it: `when it smokes standing on another car on ${road}, then the plume is born at its engine`, over: 1.3, roll: 0 },
    ];
    for (const pose of poses) {
      it(pose.it, () => {
        const heights = plumeHeights(standCar(height, pose.over, pose.roll));
        expect(heights.plume, "one plume a side of the engine").toHaveLength(2);
        for (const [side, y] of heights.plume.entries()) expect(y, `side ${side}, the engine's height (m)`).toBeCloseTo(heights.engine[side]!, 5);
      });
    }

    it(`when its crushed engine lies 0.1 m over ${road}, then its thin smoke is born 0.35 m over the road`, () => {
      const wisps: number[] = [];
      vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
      vi.spyOn(engine["smoke"], "wisp").mockImplementation((at) => void wisps.push(at.y));
      const car = standCar(height);
      car.disable();
      car.deform.massWorld("engineL").y = height + 0.1;
      engine["puffDeadEngine"](car);
      expect(wisps, "wisps").toHaveLength(1);
      expect(wisps[0], "height over the world's zero (m)").toBeCloseTo(height + 0.35, 5);
    });

    it(`when two cars meet 0.5 m over ${road}, then the hit's flash stands 0.8 m over the road`, () => {
      standCar(height);
      engine["beginCinematic"](new THREE.Vector3(SPOT.x, height + 0.5, SPOT.z), new THREE.Vector3(1, 0, 0), 12, false, CAR_HIT);
      expect(engine["impactLight"].position.y, "height over the world's zero (m)").toBeCloseTo(height + 0.8, 5);
    });
  }
});

describe("given the game with its sound on", () => {
  /** The sim's rate that times a landing, as the last frame handed it to the contact feed, the drive camera and the tyres. */
  function landingRates(): { feed: number; camera: number; tyres: number | undefined } {
    const feed = vi.spyOn(engine["audioFeed"], "frame");
    const audio = vi.spyOn(engine["audio"], "frame").mockImplementation(() => {});
    engine.advance(FRAME, { frameDt: FRAME });
    return { feed: feed.mock.calls.at(-1)![1], camera: engine["view"].drive.land.rate, tyres: audio.mock.calls.at(-1)![8] };
  }
  const clocks = [
    { it: "when it runs at a tenth of the speed, then a landing is timed at that rate by the feed, the camera and the tyres, and the crowd walks at it", playing: true, expectedRate: 0.1 },
    { it: "when it is paused, then a landing's clock stands still for all three, and so does the crowd's walk", playing: false, expectedRate: 0 },
  ] as const;
  for (const clock of clocks) {
    // mutation: sed -i 's/^    FIGURE_TIME.walk = stepping ? FIGURE_TIME.scale : 0;/    FIGURE_TIME.walk = 1;/' src/game/engine/engine.ts
    // mutation: sed -i 's/^    FIGURE_TIME.walk = stepping ? FIGURE_TIME.scale : 0;/    FIGURE_TIME.walk = FIGURE_TIME.scale;/' src/game/engine/engine.ts
    it(clock.it, () => {
      Object.assign(engine["clock"], { timeScale: 0.1, targetScale: 0.1, userTimeScale: 0.1 });
      engine.audioOn = true;
      engine.playing = clock.playing;
      try {
        const rates = landingRates();
        expect(rates.feed, "the feed's rate").toBeCloseTo(clock.expectedRate, 6);
        expect(rates.camera, "the camera's rate").toBe(rates.feed);
        expect(rates.tyres, "the tyres' rate").toBe(rates.feed);
        expect(FIGURE_TIME.walk, "the crowd's rate").toBeCloseTo(clock.expectedRate, 6);
      } finally {
        engine.audioOn = false;
        engine.playing = true;
        Object.assign(engine["clock"], { timeScale: 1, targetScale: 1, userTimeScale: null });
      }
    });
  }
});

describe("given a car sliding on flat ground and on a road 10 m up", () => {
  for (const { road, height } of ROADS) {
    it(`when its four wheels lock on ${road}, then each wheel's smoke is born 0.14 m over the road and the camera is asked about that same place`, () => {
      const car = standCar(height);
      car.drive.lock = 1;
      const { asked, smoke } = slipFxHeights(car, () => void (car.group.position.z += STEP_M));
      expect(smoke, "wheels that smoke").toHaveLength(4);
      for (const y of [...smoke, ...asked]) expect(y, "height over the world's zero (m)").toBeCloseTo(height + 0.14, 5);
    });

    it(`when a bare hub scrapes along ${road}, then its sparks are born 0.05 m over the road`, () => {
      const car = standCar(height);
      car.disable();
      const hub = car.deform.masses.find((mass) => mass.name === "hubFL")!;
      hub.popped = true;
      hub.local.y = 0.1;
      const { sparks } = slipFxHeights(car, () => void (hub.local.x += STEP_M));
      expect(sparks, "showers off the hub").toHaveLength(1);
      expect(sparks[0], "height over the world's zero (m)").toBeCloseTo(height + 0.05, 5);
    });
  }

  it("when its locked wheels hang 12 cm over the road, past what their springs reach, then they grip nothing and leave no smoke and no surface to squeal on", () => {
    const car = standCar(0, 0.12);
    expect(car.wheelsDown, "control: the sim has no wheel down").toBe(0);
    car.drive.lock = 1;
    const { smoke } = slipFxHeights(car, () => void (car.group.position.z += STEP_M));
    const { surface } = engine["cine"].marks.wheels;
    expect([surface[0], surface[1], surface[2], surface[3]], "what its wheels stand on (255: nothing)").toEqual([255, 255, 255, 255]);
    expect(smoke, "wheels that smoke").toHaveLength(0);
  });

  it("when the sim holds its front left tyre on grass with asphalt under the hub, then that wheel tears turf and the other three leave rubber", () => {
    const car = standCar(0);
    car.wheelHit[C_SURF] = SURFACE_IDS.indexOf("grass");
    car.drive.lock = 1;
    slipFxHeights(car, () => void (car.group.position.z += STEP_M));
    const { surface, channel } = engine["cine"].marks.wheels;
    expect([channel[0], channel[1], channel[2], channel[3]], "0 rubber, 2 turf").toEqual([2, 0, 0, 0]);
    expect(surface[0], "the surface its tyre voice and spatter read").toBe(SURFACE_IDS.indexOf("grass"));
  });

  it("when this machine is a guest and only mirrors the car, then its wheels read the ground they are drawn on, not a contact nobody stepped", () => {
    const net = engine["net"];
    const role = net.role;
    Object.defineProperty(net, "role", { value: "client", configurable: true, writable: true });
    try {
      standCar(0).wheelsDown = 0;
      engine["wheelFrame"](FRAME, null);
      const { surface } = engine["cine"].marks.wheels;
      expect([surface[0], surface[1], surface[2], surface[3]], "what its wheels stand on (0: asphalt, 255: nothing)").toEqual([0, 0, 0, 0]);
    } finally {
      Object.defineProperty(net, "role", { value: role, configurable: true, writable: true });
    }
  });
});

describe("given a car rolling straight with no wheel slipping", () => {
  const PACES = [
    { it: "when it goes 18 m/s over dirt, then its rear wheels alone raise dust", surface: "dirt", snow: 0, speed: 18, expected: WHEEL_PUFF.dust },
    { it: "when it goes 18 m/s over sand, then its rear wheels alone raise dust", surface: "sand", snow: 0, speed: 18, expected: WHEEL_PUFF.dust },
    { it: "when it goes 5 m/s over dirt, then it raises nothing", surface: "dirt", snow: 0, speed: 5, expected: null },
    { it: "when it goes 18 m/s over dry asphalt, then it raises nothing", surface: "asphalt", snow: 0, speed: 18, expected: null },
    { it: "when it goes 18 m/s over asphalt under snow, then its rear wheels alone raise powder", surface: "asphalt", snow: 1, speed: 18, expected: WHEEL_PUFF.powder },
  ] as const;
  for (const pace of PACES) {
    // mutation: sed -i 's/^const DUST_PACE = { from: 6, full: 20 }/const DUST_PACE = { from: 600, full: 700 }/; s/^const POWDER_PACE = { from: 4, full: 15 }/const POWDER_PACE = { from: 1, full: 1 }/; s/ && (powder || DUSTY\[surface\] === true)//' src/game/present/engine-cine.ts
    it(pace.it, () => {
      const car = standCar(0);
      const { marks, tyreSmoke } = engine["cine"];
      vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
      const looks: (typeof WHEEL_PUFF)[keyof typeof WHEEL_PUFF][] = [];
      vi.spyOn(tyreSmoke, "emitAt").mockImplementation((_at, _inherit, _count, look) => void looks.push(look));
      for (let wheel = 0; wheel < 4; wheel++) car.wheelHit[wheel * HIT_SIZE + C_SURF] = SURFACE_IDS.indexOf(pace.surface);
      const cars = [car];
      MATERIAL_SNOW.value = pace.snow;
      try {
        marks.update(cars, FRAME);
        car.group.position.z += pace.speed * FRAME;
        marks.update(cars, FRAME);
        engine["cine"]["emitSlipFx"](1, 1, 1);
      } finally {
        MATERIAL_SNOW.value = 0;
      }
      expect(Math.hypot(marks.wheels.vx[2]!, marks.wheels.vz[2]!), "control: the wheels' speed (m/s)").toBeCloseTo(pace.speed, 1);
      expect(looks, "wheels that raise something").toHaveLength(pace.expected === null ? 0 : 2);
      for (const look of looks) expect(look, "what it raises").toBe(pace.expected);
    });
  }
});

describe("given a car at 15 m/s over dirt with the camera beside it", () => {
  // mutation: sed -i 's/perMetre: 1.8 }/perMetre: 0.5 }/' src/game/present/engine-cine.ts
  it("when a second passes, then each rear wheel leaves its puffs nearer to one another than half a new puff is wide: one cloud, not a row of balls", () => {
    const SPEED = 15;
    const car = standCar(0);
    const { marks, tyreSmoke } = engine["cine"];
    vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
    const counts: number[] = [];
    vi.spyOn(tyreSmoke, "emitAt").mockImplementation((_at, _inherit, count) => void counts.push(count));
    for (let wheel = 0; wheel < 4; wheel++) car.wheelHit[wheel * HIT_SIZE + C_SURF] = SURFACE_IDS.indexOf("dirt");
    const { camera } = engine["view"];
    const stood = camera.position.clone();
    camera.position.set(SPOT.x + 5, 2, SPOT.z);
    try {
      // One array: another is another set of cars to the marks.
      const cars = [car];
      marks.update(cars, FRAME);
      car.group.position.z += SPEED * FRAME;
      marks.update(cars, FRAME);
      engine["cine"]["emitSlipFx"](1, 1, 1);
    } finally {
      camera.position.copy(stood);
    }
    expect(counts, "wheels that raise dust").toHaveLength(2);
    // A new puff of dust is 1.3 m or more by nine tenths.
    for (const count of counts) expect(SPEED / count, "metres from puff to puff").toBeLessThan((WHEEL_PUFF.dust.size * 0.9) / 2);
  });
});

describe("given a wreck whose dead engine smokes", () => {
  const clocks = [
    { it: "when the game runs at full speed for 2 s, then it lets a thread go about every 0.14 s", playing: true, scale: 1, least: 11, most: 15 },
    { it: "when the game runs at a twentieth of the speed for 2 s, then no thread or one is let go: slow motion piles no smoke up", playing: true, scale: 0.05, least: 0, most: 1 },
    { it: "when the game is paused for 2 s, then no thread is let go", playing: false, scale: 1, least: 0, most: 0 },
  ] as const;
  for (const clock of clocks) {
    // mutation: sed -i 's/(this.deadSmokeAcc\[i\] ?? 0) + fxDt/(this.deadSmokeAcc[i] ?? 0) + wallDt/' src/game/engine/engine.ts
    it(clock.it, () => {
      vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
      // The other cars go on driving, and one that gets hurt lets a thread go too: only the wreck's own count.
      let threads = 0;
      vi.spyOn(engine["smoke"], "wisp").mockImplementation((at) => void (threads += Number(Math.hypot(at.x - SPOT.x, at.z - SPOT.z) < 5)));
      const wreck = standCar(0);
      wreck.disable();
      Object.assign(engine["clock"], { timeScale: clock.scale, targetScale: clock.scale, userTimeScale: clock.scale });
      engine["deadSmokeAcc"].length = 0;
      engine.playing = clock.playing;
      try {
        engine.advance(2, { frameDt: FRAME });
      } finally {
        engine.playing = true;
        Object.assign(engine["clock"], { timeScale: 1, targetScale: 1, userTimeScale: null });
      }
      expect(wreck.deform.drivetrainAlive, "control: its engine is dead").toBe(false);
      expect(threads).toBeGreaterThanOrEqual(clock.least);
      expect(threads).toBeLessThanOrEqual(clock.most);
    });
  }
});

/** Runs `run` with the game's clock at `scale`, then puts the clock back. */
function atRate(scale: number, run: () => void): void {
  Object.assign(engine["clock"], { timeScale: scale, targetScale: scale, userTimeScale: scale });
  try {
    run();
  } finally {
    Object.assign(engine["clock"], { timeScale: 1, targetScale: 1, userTimeScale: null });
  }
}

describe("given a car whose engine still runs after a crash", () => {
  // mutation: sed -i 's/this.smokeLeft\[i\] = Math.max(0, burns - fxDt);/this.smokeLeft[i] = Math.max(0, burns - wallDt);/' src/game/engine/engine.ts
  it("when 4 s pass at a twentieth of the speed and then 3 s at full speed, then it still burns after the slow motion and has stopped after the rest", () => {
    vi.spyOn(engine["witness"], "sees").mockReturnValue(true);
    const plume = vi.spyOn(engine["smoke"], "plume");
    const car = standCar(0);
    // It smokes once its hood is pushed in.
    car.crashed = car.deform.massActive = car.deform.drivetrainAlive = true;
    vi.spyOn(car.deform, "partCompression").mockReturnValue(0.2);
    engine["armEngineSmoke"](car);
    // The sandbox's other cars go on crashing, and every crash lights all the wrecks again: this row follows one burn.
    Object.assign(engine, { armEngineSmoke: () => {} });
    try {
      const at = engine["cars"].indexOf(car);
      atRate(0.05, () => engine.advance(4, { frameDt: FRAME }));
      expect(engine["smokeLeft"][at], "seconds left to burn after 0.2 s of its own").toBeGreaterThan(1.5);
      plume.mockClear();
      // Held at full speed: the sandbox's own crash would slow it again.
      atRate(1, () => engine.advance(1, { frameDt: FRAME }));
      expect(plume.mock.calls.length, "puffs in the next second").toBeGreaterThanOrEqual(8);
      atRate(1, () => engine.advance(2, { frameDt: FRAME }));
      expect(engine["smokeLeft"][at], "burnt out").toBe(0);
    } finally {
      Reflect.deleteProperty(engine, "armEngineSmoke");
    }
  });
});

describe("given sparks and smoke in the air as the game is paused", () => {
  // mutation: sed -i '/^    this.sparks.face(this.camera);/d; /^    this.smoke.face(this.camera);/d; /^    this.cine.tyreSmoke.face(this.camera);/d' src/game/engine/engine.ts
  it("when frames are drawn, then each pool is still turned to the camera, once a frame, and none is moved on", () => {
    const pools = [engine["sparks"], engine["smoke"], engine["cine"].tyreSmoke];
    const faced = pools.map((pool) => vi.spyOn(pool, "face"));
    const moved = pools.map((pool) => vi.spyOn(pool, "update"));
    engine.playing = false;
    try {
      engine.advance(3 * FRAME, { frameDt: FRAME });
    } finally {
      engine.playing = true;
    }
    for (const face of faced) expect(face.mock.calls.map(([camera]) => camera === engine["camera"]).join(), "turned to the frame's camera").toBe("true,true,true");
    for (const update of moved) expect(update, "moved").not.toHaveBeenCalled();
  });
});
