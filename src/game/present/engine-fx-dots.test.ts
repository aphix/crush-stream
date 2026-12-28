import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ, GRAVITY } from "../kernel/constants.ts";
import { DebrisSystem, GlassDotSystem, SparkSystem, TireSmokeSystem } from "./engine-fx.ts";
import { sparkLives } from "./fountain-sparks.test-util.ts";
import { FountainSystem, JET_FADE_S, REBASE_S } from "./fountain-system.ts";
import { drawQueued } from "./fx-uploads.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import { Ground, setGround, STEP_UP } from "../world/ground.ts";

/** A point sprite never draws under one pixel however far it is, so the dot pools must hand the GPU only their live dots; every crash FX pool uploads only those. */

// The fx pools paint their dot sprites on a canvas; the headless run lends them one that takes any draw.
const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: "" };
const CANVAS = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };

const STEP = 1 / FRAME_HZ;
const ORIGIN = new THREE.Vector3(0, 1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const STILL = new THREE.Vector3();
/** Longer than any dot lives here (a spark 0.63 s, a glass chip 2.2 s, a power-1 jet's spark 2 x 16 m/s / g = 3.3 s, the jet's 0.5 s run on top), so every dot of a shower has died. */
const ALL_DEAD_S = 6;
/** Drawn dots are on or near the ground (m); a dead dot parked high in the sky is far above this. */
const NEAR_WORLD_M = 50;
const CAMERA = new THREE.PerspectiveCamera();
const DUST_BOX = new THREE.Vector3(0.3, 0.3, 0.3);
/** Past a glass-dust puff's 0.35 s, inside a plume puff's 2.2 s. */
const DUST_GONE_S = 0.5;
/** Past a plume puff's 3.3 s. */
const SMOKE_GONE_S = 4;
const PUFFS = 10;
const MATRIX_FLOATS = 16;
const RGB = 3;

type Dots = SparkSystem | GlassDotSystem;
type PoolName = "spark" | "glass chip";

const POOLS: readonly { name: PoolName }[] = [{ name: "spark" }, { name: "glass chip" }];

function makePool(name: PoolName, scene: THREE.Scene): { sys: Dots; shower: () => void } {
  if (name === "spark") {
    const sys = new SparkSystem(scene);
    return { sys, shower: () => sys.poof(ORIGIN, UP, 48, 48) };
  }
  const sys = new GlassDotSystem(scene);
  return { sys, shower: () => sys.burst(ORIGIN, STILL, 40) };
}

beforeAll(() => {
  Object.defineProperty(globalThis, "document", { value: CANVAS, configurable: true });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "document");
});

/** `seconds` of frames, each drawn but the last (three sends and clears a drawn frame's queued uploads): the last frame's queue is what a row reads. */
const run = (sys: Dots | FountainSystem, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    if (i > 0) drawQueued(sys instanceof FountainSystem ? sys["points"] : sys["points"]);
    sys.update(STEP);
  }
};
const alive = (sys: Dots): number => sys["life"].filter((life) => life > 0).length;
const drawn = (sys: Dots): number => sys["geo"].drawRange.count;
const drawnY = (sys: Dots): number[] => {
  const pos = sys["geo"].getAttribute("position");
  return Array.from({ length: drawn(sys) }, (_, k) => pos.getY(k));
};

/** `attr` is a dynamic buffer with exactly one queued upload: the first `floats` floats, where the live entries are packed. */
function assertFrontUpload(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, floats: number, label: string): void {
  must(attr instanceof THREE.BufferAttribute, `${label} is a plain buffer`);
  expect(attr.usage, `${label} usage`).toBe(THREE.DynamicDrawUsage);
  expect(attr.updateRanges.length, `${label} ranges`).toBe(1);
  expect(attr.updateRanges[0]!.start, `${label} range start`).toBe(0);
  expect(attr.updateRanges[0]!.count, `${label} range count`).toBe(floats);
}

for (const { name } of POOLS) {
  describe(`given a ${name} pool`, () => {
    it("when nothing has been thrown, then the GPU draws no dot", () => {
      const { sys } = makePool(name, new THREE.Scene());
      expect(drawn(sys)).toBe(0);
    });

    it("when the pool is made, then its material reads vertex colours exactly when it has a colour attribute", () => {
      const { sys } = makePool(name, new THREE.Scene());
      const material = sys["points"].material;
      must(material instanceof THREE.PointsMaterial, "the pool's material is a points material");
      expect(material.vertexColors).toBe(sys["geo"].getAttribute("color") !== undefined);
    });

    it("when a shower is in the air, then the GPU draws exactly its live dots, all near the world", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      shower();
      run(sys, 0.2);
      const live = alive(sys);
      expect(live, "the shower is still up").toBeGreaterThan(0);
      expect(drawn(sys), "one drawn dot per live dot").toBe(live);
      expect(Math.max(...drawnY(sys)), "no drawn dot is parked high above the world").toBeLessThan(NEAR_WORLD_M);
    });

    it("when a shower is in the air, then only the live dots' floats are queued for the GPU, into dynamic buffers", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      shower();
      run(sys, 0.2);
      const live = alive(sys);
      for (const attrName of Object.keys(sys["geo"].attributes)) assertFrontUpload(sys["geo"].getAttribute(attrName), live * RGB, attrName);
    });

    it("when every dot of the shower has died, then the GPU draws none", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      shower();
      run(sys, ALL_DEAD_S);
      expect(drawn(sys)).toBe(0);
    });

    it("when the pool is reset in mid-air, then the GPU draws none", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      shower();
      run(sys, 0.2);
      sys.reset();
      expect(drawn(sys)).toBe(0);
    });

    it("when nothing has been thrown, and after every dot of a shower has died, then the pool is not drawn; while the shower is up it is", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      expect(sys["points"].visible, "nothing thrown").toBe(false);
      shower();
      run(sys, 0.2);
      expect(alive(sys), "control: the shower is up").toBeGreaterThan(0);
      expect(sys["points"].visible, "shower up").toBe(true);
      run(sys, ALL_DEAD_S);
      expect(alive(sys), "control: all dead").toBe(0);
      expect(sys["points"].visible, "all dead").toBe(false);
    });

    it("when the pool is reset in mid-air, then it is not drawn", () => {
      const { sys, shower } = makePool(name, new THREE.Scene());
      shower();
      run(sys, 0.2);
      sys.reset();
      expect(sys["points"].visible).toBe(false);
    });
  });
}

/** A fountain's sparks are not packed by the CPU: each slot's launch is written once at spawn and the vertex shader flies it, so what the GPU is sent is the spawned slots. */
const ITEM_SIZE = { position: 3, aVel: 3, aSpan: 2, color: 3 } as const;

function fountainRanges(sys: FountainSystem): { name: string; attr: THREE.BufferAttribute; item: number }[] {
  return Object.entries(ITEM_SIZE).map(([name, item]) => {
    const attr = sys["geo"].getAttribute(name);
    must(attr instanceof THREE.BufferAttribute, `${name} is a plain buffer`);
    return { name, attr, item };
  });
}

/** The shader the pool compiles, from a stand-in carrying the three.js chunks it edits. */
function compiledVertex(sys: FountainSystem): { vertexShader: string; uniforms: Record<string, { value: number }> } {
  const shader = { vertexShader: "#include <common>\n#include <color_vertex>\n#include <begin_vertex>\n#include <project_vertex>", uniforms: {} };
  // The material's hook takes three's whole program-parameters type, of which it reads these two fields.
  (sys["points"].material as THREE.PointsMaterial).onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return shader;
}

describe("given a fountain pool", () => {
  it("when nothing has been thrown, then it draws no spark and is not drawn", () => {
    const sys = new FountainSystem(new THREE.Scene());
    expect(sys["geo"].drawRange.count).toBe(0);
    expect(sys["points"].visible).toBe(false);
  });

  it("when it is made, then its material reads vertex colours and the geometry carries each spark's colour", () => {
    const sys = new FountainSystem(new THREE.Scene());
    const material = sys["points"].material;
    must(material instanceof THREE.PointsMaterial, "the pool's material is a points material");
    expect(material.vertexColors).toBe(true);
    expect(sys["geo"].getAttribute("color")).not.toBe(undefined);
  });

  it("when a jet has thrown for a frame, then each attribute queues exactly the slots it spawned and the draw reaches them", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.jet(0, 0, 0, 0, 5);
    run(sys, STEP);
    const spawned = sys["cursor"];
    expect(spawned, "the jet threw").toBeGreaterThan(0);
    for (const { name, attr, item } of fountainRanges(sys)) {
      expect(attr.usage, `${name} usage`).toBe(THREE.DynamicDrawUsage);
      expect(attr.updateRanges.length, `${name} ranges`).toBe(1);
      expect(attr.updateRanges[0]!.start, `${name} range start`).toBe(0);
      expect(attr.updateRanges[0]!.count, `${name} range count`).toBe(spawned * item);
    }
    expect(sys["geo"].drawRange.count).toBe(spawned);
    drawQueued(sys["points"]);
    run(sys, STEP);
    const second = sys["cursor"] - spawned;
    expect(second, "the jet threw again").toBeGreaterThan(0);
    for (const { name, attr, item } of fountainRanges(sys)) {
      expect(attr.updateRanges[0]!.start, `${name} second range start`).toBe(spawned * item);
      expect(attr.updateRanges[0]!.count, `${name} second range count`).toBe(second * item);
    }
    expect(sys["geo"].drawRange.count).toBe(spawned + second);
  });

  it("when a frame spawns nothing, then no attribute is sent to the GPU", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.jet(0, 0, 0, 1, 5);
    const before = fountainRanges(sys).map(({ attr }) => attr.version);
    run(sys, 0.5);
    for (const [i, { name, attr }] of fountainRanges(sys).entries()) expect(attr.version, `${name} was sent`).toBe(before[i]);
  });

  it("when the ring wraps, then the spawn that crosses its end sends every slot and the draw stays inside the ring", () => {
    const ring = 21;
    const sys = new FountainSystem(new THREE.Scene(), false, ring);
    sys.jet(0, 0, 0, 0, 5);
    let sentWhole = false;
    for (let f = 0; f < 30; f++) {
      sys.update(STEP);
      const position = sys["geo"].getAttribute("position") as THREE.BufferAttribute;
      if (position.updateRanges[0]!.count === ring * ITEM_SIZE.position && position.updateRanges[0]!.start === 0) sentWhole = true;
      expect(sys["geo"].drawRange.count, "the draw stays inside the ring").toBeLessThanOrEqual(ring);
    }
    expect(sentWhole, "a frame sent the whole ring").toBeTruthy();
  });

  it("when the fountain is stepped at slow-mo rates or not at all, then the shader's clock advances by exactly the FX time it was given", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.update(STEP / 4);
    sys.update(STEP / 4);
    sys.update(0);
    expect(Math.abs(sys["clock"].value - STEP / 2), `the clock reads ${sys["clock"].value}`).toBeLessThan(1e-12);
  });

  it("when every spark has landed, then the pool is not drawn", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.jet(0, 0, 0, 0, 0.5);
    run(sys, 0.2);
    expect(sys["points"].visible).toBe(true);
    run(sys, ALL_DEAD_S);
    expect(sys["points"].visible).toBe(false);
    expect(sparkLives(sys).every((life) => life <= 0)).toBeTruthy();
  });

  it("when the pool is reset in mid-air, then the GPU draws none and every spark is gone", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.jet(0, 0, 0, 0, 2);
    run(sys, 0.2);
    sys.reset();
    expect(sys["geo"].drawRange.count).toBe(0);
    expect(sys["points"].visible).toBe(false);
    expect(sparkLives(sys).every((life) => life <= 0)).toBeTruthy();
  });

  it("when the clock passes the rebase, then every spark in flight keeps the time it had left", () => {
    const sys = new FountainSystem(new THREE.Scene());
    sys.jet(0, 0, 0, 0, 1000);
    while (sys["clock"].value + STEP < REBASE_S) sys.update(STEP);
    const before = sparkLives(sys);
    expect(before.some((life) => life > 0), "the control: sparks are in flight").toBeTruthy();
    sys.update(STEP);
    expect(sys["clock"].value, `the clock restarted at ${sys["clock"].value}`).toBeLessThan(1);
    for (const [k, life] of sparkLives(sys).entries()) {
      if (before[k]! > STEP * 2) expect(Math.abs(life - (before[k]! - STEP)), `slot ${k} had ${before[k]} s and has ${life} s a frame later`).toBeLessThan(1e-3);
    }
  });

  it("when the vertex shader is built, then it flies each spark by the pool's clock, fades it over the end of its flight and culls a slot not in flight", () => {
    const sys = new FountainSystem(new THREE.Scene());
    const shader = compiledVertex(sys);
    expect(shader.uniforms.uFxTime, "the pool's own clock is the uniform").toBe(sys["clock"]);
    expect(shader.vertexShader.includes("uniform float uFxTime")).toBeTruthy();
    expect(shader.vertexShader.includes(`/ ${JET_FADE_S.toFixed(6)}`), "the fade runs over JET_FADE_S").toBeTruthy();
    expect(shader.vertexShader.includes(`${(GRAVITY / 2).toFixed(6)} * fxAge * fxAge`), "the arc falls at GRAVITY").toBeTruthy();
    expect(/if \(fxAge < 0\.0 \|\| fxAge >= aSpan\.y\) gl_Position/.test(shader.vertexShader), "a slot outside its flight is clipped").toBeTruthy();
  });
});

const runSmoke = (smoke: TireSmokeSystem, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    if (i > 0) drawQueued(smoke["mesh"]);
    smoke.update(STEP, CAMERA);
  }
};
const liveSlots = (life: Float32Array): number[] => Array.from(life.keys()).filter((i) => life[i]! > 0);

/** Short glass-dust puffs in slots 0-9 and 20-29, long plume puffs in 10-19 and 30-39: the dust dies first and leaves gaps. */
function gappedSmoke(): TireSmokeSystem {
  const smoke = new TireSmokeSystem(new THREE.Scene());
  for (let band = 0; band < 2; band++) {
    smoke.glassDust(ORIGIN, new THREE.Quaternion(), DUST_BOX, PUFFS);
    smoke.plume(ORIGIN, UP, PUFFS);
  }
  runSmoke(smoke, DUST_GONE_S);
  return smoke;
}

describe("given a crash smoke pool with dead puffs among live ones", () => {
  it("when it draws, then it draws one instance per live puff, in slot order", () => {
    const smoke = gappedSmoke();
    const mesh = smoke["mesh"];
    const live = liveSlots(smoke["life"]);
    expect(live.length, "the plumes are up, the dust is gone").toBe(2 * PUFFS);
    expect(mesh.count, "instances drawn").toBe(live.length);
    const m = new THREE.Matrix4();
    const at = new THREE.Vector3();
    for (let k = 0; k < live.length; k++) {
      at.setFromMatrixPosition(m.fromArray(mesh.instanceMatrix.array, k * MATRIX_FLOATS));
      const slot = live[k]!;
      expect(at.x, `instance ${k} x is slot ${slot}'s`).toBe(smoke["px"][slot]);
      expect(at.y, `instance ${k} y is slot ${slot}'s`).toBe(smoke["py"][slot]);
      expect(at.z, `instance ${k} z is slot ${slot}'s`).toBe(smoke["pz"][slot]);
    }
  });

  it("when it draws, then only the live puffs' matrices and colours are queued for the GPU, into dynamic buffers", () => {
    const smoke = gappedSmoke();
    const mesh = smoke["mesh"];
    const live = liveSlots(smoke["life"]).length;
    assertFrontUpload(mesh.instanceMatrix, live * MATRIX_FLOATS, "matrix");
    assertFrontUpload(mesh.instanceColor!, live * RGB, "colour");
  });

  it("when every puff has died, then it draws none", () => {
    const smoke = gappedSmoke();
    runSmoke(smoke, SMOKE_GONE_S);
    expect(liveSlots(smoke["life"]).length, "all gone").toBe(0);
    expect(smoke["mesh"].count, "instances drawn").toBe(0);
  });
});

class RoadAt extends Ground {
  constructor(height: number) {
    super();
    this.addPlane(height, -1e4, 1e4, -1e4, 1e4, Infinity);
  }
}

const bornHeights = (sys: Dots): number[] => liveSlots(sys["life"]).map((slot) => sys["pos"][slot * 3 + 1]!);

function expectBorn(heights: readonly number[], low: number, high: number, what: string): void {
  expect(heights, `${what} thrown`).toHaveLength(PUFFS);
  expect(Math.min(...heights), `the lowest of the ${what} (m)`).toBeGreaterThanOrEqual(low - 1e-5);
  expect(Math.max(...heights), `the highest of the ${what} (m)`).toBeLessThanOrEqual(high + 1e-5);
}

describe("given effects thrown right at the road's surface", () => {
  afterEach(() => setGround(null));
  const roads = [
    { road: "flat ground", height: 0 },
    { road: "a pit 0.5 m deep", height: -0.5 },
    { road: "a road 10 m up", height: 10 },
  ] as const;
  for (const { road, height } of roads) {
    const at = new THREE.Vector3(0, height, 0);
    it(`when sparks are thrown on ${road}, then they are born 0.08 to 0.2 m over it`, () => {
      setGround(new RoadAt(height));
      const sparks = new SparkSystem(new THREE.Scene());
      sparks.poof(at, UP, PUFFS, 0);
      expectBorn(bornHeights(sparks), height + 0.08, height + 0.2, "sparks");
    });

    it(`when a pane bursts or a driver's glass shatters on ${road}, then the shards are born about 0.12 m over it`, () => {
      setGround(new RoadAt(height));
      const burst = new GlassDotSystem(new THREE.Scene());
      burst.burst(at, STILL, PUFFS);
      expectBorn(bornHeights(burst), height + 0.12 - 0.056, height + 0.12 + 0.224, "chips");
      const shatter = new GlassDotSystem(new THREE.Scene());
      shatter.shatter(at, new THREE.Quaternion(), STILL, STILL, PUFFS);
      expectBorn(bornHeights(shatter), height + 0.12, height + 0.12, "shards");
    });

    it(`when smoke is thrown on ${road}, then it is born 0.08 m over it`, () => {
      setGround(new RoadAt(height));
      const smoke = new TireSmokeSystem(new THREE.Scene());
      smoke.plume(at, STILL, PUFFS);
      expectBorn(liveSlots(smoke["life"]).map((slot) => smoke["py"][slot]!), height + 0.08, height + 0.08, "puffs");
    });

    it(`when a spark flies up off ${road}, then its streak's tail stops 0.02 m over it`, () => {
      setGround(new RoadAt(height));
      const sparks = new SparkSystem(new THREE.Scene());
      sparks.streaked = true;
      sparks.poof(at, UP, 1, 0);
      sparks["vy"][0] = 5;
      sparks.update(1e-3);
      expect(sparks["streakPos"][4], "the tail's height (m)").toBeCloseTo(height + 0.02, 5);
    });
  }
});

const DECK_M = 6;
class RoadUnderDeck extends Ground {
  constructor() {
    super();
    this.addPlane(0, -1e4, 1e4, -1e4, 1e4, Infinity);
    this.addPlane(DECK_M, -1e4, 1e4, -1e4, 1e4, STEP_UP);
  }
}

describe("given a road with a bridge deck 6 m over it", () => {
  afterEach(() => setGround(null));
  const layers = [
    { it: "when smoke is thrown on the road under the deck, then it is born 0.08 m over the road", y: 0 },
    { it: "when smoke is thrown on the deck, then it is born 0.08 m over the deck", y: DECK_M },
  ] as const;
  for (const layer of layers) {
    it(layer.it, () => {
      setGround(new RoadUnderDeck());
      const smoke = new TireSmokeSystem(new THREE.Scene());
      smoke.plume(new THREE.Vector3(0, layer.y, 0), STILL, PUFFS);
      expectBorn(liveSlots(smoke["life"]).map((slot) => smoke["py"][slot]!), layer.y + 0.08, layer.y + 0.08, "puffs");
    });
  }
});

describe("given a debris burst in the air", () => {
  it("when it moves, then only the burst's matrices are queued for the GPU", () => {
    const debris = new DebrisSystem(new THREE.Scene());
    debris.burst(ORIGIN, UP, PUFFS);
    debris.update(STEP);
    expect(debris["mesh"].count, "instances drawn").toBe(PUFFS);
    assertFrontUpload(debris["mesh"].instanceMatrix, PUFFS * MATRIX_FLOATS, "matrix");
  });
});

describe("given a debris pool", () => {
  it("when nothing has burst, then it is not drawn, and once it has burst it is, and after a reset it is not", () => {
    const debris = new DebrisSystem(new THREE.Scene());
    expect(debris["mesh"].visible, "before any burst").toBe(false);
    debris.burst(ORIGIN, UP, PUFFS);
    expect(debris["mesh"].visible, "after a burst").toBe(true);
    debris.reset();
    expect(debris["mesh"].visible, "after a reset").toBe(false);
  });
});

describe("given a spark pool with its motion streaks on", () => {
  /** A spark pool with its motion streaks on, as a cinematic tier has it. */
  function streakingSparks(): SparkSystem {
    const sparks = new SparkSystem(new THREE.Scene());
    sparks.streaked = true;
    return sparks;
  }

  it("when no spark is alive, then neither the dots nor the streaks are drawn", () => {
    const sparks = streakingSparks();
    sparks.update(STEP);
    expect(sparks["points"].visible, "dots").toBe(false);
    expect(sparks["streaks"].visible, "streaks").toBe(false);
  });

  it("when a shower is in the air, then dots and streaks are drawn, a streak two vertices a spark", () => {
    const sparks = streakingSparks();
    sparks.poof(ORIGIN, UP, 48, 48);
    run(sparks, 0.2);
    const live = alive(sparks);
    expect(live, "the shower is still up").toBeGreaterThan(0);
    expect(sparks["points"].visible, "dots").toBe(true);
    expect(sparks["streaks"].visible, "streaks").toBe(true);
    expect(sparks["streakGeo"].drawRange.count, "streak vertices").toBe(live * 2);
  });

  it("when every spark has died and a second shower is thrown, then nothing is drawn between them and the second shower's streaks carry its sparks", () => {
    const sparks = streakingSparks();
    sparks.poof(ORIGIN, UP, 48, 48);
    run(sparks, ALL_DEAD_S);
    expect(sparks["points"].visible, "dots between showers").toBe(false);
    expect(sparks["streaks"].visible, "streaks between showers").toBe(false);
    sparks.poof(ORIGIN, UP, 24, 24);
    run(sparks, 0.2);
    const live = alive(sparks);
    expect(live, "the second shower is up").toBeGreaterThan(0);
    expect(sparks["streaks"].visible, "streaks of the second shower").toBe(true);
    expect(sparks["streakGeo"].drawRange.count, "streak vertices of the second shower").toBe(live * 2);
    expect(sparks["streakPos"].slice(0, 6).some((value) => value !== 0), "the first streak was packed").toBe(true);
  });

  it("when the streaks are switched off while sparks fly, then no streak is drawn and the dots are", () => {
    const sparks = streakingSparks();
    sparks.poof(ORIGIN, UP, 48, 48);
    run(sparks, 0.1);
    sparks.streaked = false;
    run(sparks, 0.1);
    expect(sparks["streaks"].visible, "streaks").toBe(false);
    expect(sparks["points"].visible, "dots").toBe(true);
  });
});
