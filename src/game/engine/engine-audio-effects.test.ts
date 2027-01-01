import { afterEach, describe, expect, it, vi } from "vitest";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { POOF_LOG } from "../present/engine-fx.ts";
import type { HitEvent, SoundMat } from "../present/hit-sound.ts";
import { BODY_HIT_FLOATS, BODY_HIT_LOG } from "../present/ragdoll-step.ts";
import { flapAmp } from "../vehicle/car-wear.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";
import { AudioEffects, type EffectPart, type EffectSink } from "./engine-audio-effects.ts";
import { makeCar, makePart, makeWheels, type TestCar } from "./engine-audio-effects.test-util.ts";

const FRAME = 1 / FRAME_HZ;

type Played = { kind: number; strength: number; x: number; y: number; z: number };
type Scraped = { id: number; speed: number; force: number; x: number; y: number; z: number; a: SoundMat; b: SoundMat };

function recorder(): EffectSink & { played: Played[]; hits: HitEvent[]; scrapes: Scraped[] } {
  const played: Played[] = [];
  const hits: HitEvent[] = [];
  const scrapes: Scraped[] = [];
  return {
    played,
    hits,
    scrapes,
    effect: (e) => void played.push({ kind: e.kind, strength: e.strength, x: e.x, y: e.y, z: e.z }),
    hit: (e) => void hits.push({ ...e }),
    scrape: (e) => void scrapes.push({ id: e.id, speed: e.speed, force: e.force, x: e.x, y: e.y, z: e.z, a: e.a, b: e.b }),
  };
}

function setup() {
  const sink = recorder();
  const effects = new AudioEffects(sink);
  const cars = [makeCar(), makeCar()];
  const wheels = makeWheels();
  const sparks = { poofLog: new Float32Array(POOF_LOG * 4), poofs: 0 };
  const bodies = { bodyHitLog: new Float32Array(BODY_HIT_LOG * BODY_HIT_FLOATS), bodyHits: 0 };
  const frame = (rate = 1, dt = FRAME): void => effects.frame(dt, rate, cars, wheels, sparks, bodies);
  frame();
  return { sink, effects, cars, wheels, sparks, bodies, frame };
}

function expectKinds(played: readonly Played[], ...kinds: number[]): void {
  expect(firstMismatch(played.map((p) => p.kind), kinds), "effects heard, in order").toBeUndefined();
}

function expectAt(p: Played, x: number, y: number, z: number, digits: number): void {
  expect(firstMismatch([p.x, p.y, p.z], [x, y, z], 10 ** -digits), "where it sounded").toBeUndefined();
}

afterEach(() => vi.restoreAllMocks());

describe("given two spouts of a broken hydrant's water, one of them run dry", () => {
  // mutation: sed -i 's/^      if (spouts\[at + SPOUT.flow\]! <= 0) continue;//' src/game/engine/engine-audio-effects.ts
  it("when they are heard, then the one that runs hisses at its foot by its flow, under an id of its own, and the other is silent", () => {
    const { sink, effects } = setup();
    effects.hearWater(Float64Array.of(9, 0, 9, 0, 40, 3, 0.1, 4, 0.5, 2));
    expect(sink.scrapes, "hisses").toHaveLength(1);
    const { id, force, x, y, z, a } = sink.scrapes[0]!;
    expect([force, x, y, z], "its force and where it is").toEqual([0.5, 3, 0.1, 4]);
    expect(a, "what slides").toBe("water");
    expect(id, "clear of the cars' own").toBeGreaterThanOrEqual(4 << 20);
  });
});

describe("given the sparks' log", () => {
  it("when a shower of 56 sparks and one of 14 were poofed, then the biggest zings once at full strength where it was, and the log is emptied", () => {
    const { sink, sparks, frame } = setup();
    sparks.poofLog.set([1, 2, 3, 14, 7, 0.5, 9, 56]);
    sparks.poofs = 2;
    frame();
    expect(sink.played).toHaveLength(1);
    expectKinds(sink.played, EFFECT.spark);
    expect(sink.played[0]!.strength).toBe(1);
    expectAt(sink.played[0]!, 7, 0.5, 9, 6);
    expect(sparks.poofs, "emptied").toBe(0);
  });

  it("when a shower of 14 sparks is poofed, then it zings at a quarter strength; with none poofed, nothing sounds", () => {
    const { sink, sparks, frame } = setup();
    frame();
    expect(sink.played, "none poofed").toHaveLength(0);
    sparks.poofLog.set([1, 2, 3, 14]);
    sparks.poofs = 1;
    frame();
    expect(sink.played[0]!.strength).toBeCloseTo(0.25, 6);
  });

  it("when showers come every frame, then they sound at most every 50 ms", () => {
    const { sink, sparks, frame } = setup();
    for (let f = 0; f < 6; f++) {
      sparks.poofLog.set([0, 0, 0, 30]);
      sparks.poofs = 1;
      frame();
    }
    expect(sink.played.length).toBeLessThanOrEqual(2);
  });
});

describe("given bodies that hit a surface", () => {
  it("when a body changed speed by 14 m/s on paving, then a hard thud sounds at full strength where it hit, and the log is emptied", () => {
    const { sink, bodies, frame } = setup();
    bodies.bodyHitLog.set([5, 0.2, 6, 14, 0]);
    bodies.bodyHits = 1;
    frame();
    expectKinds(sink.played, EFFECT.thudHard);
    expect(sink.played[0]!.strength).toBe(1);
    expectAt(sink.played[0]!, 5, 0.2, 6, 6);
    expect(bodies.bodyHits, "emptied").toBe(0);
  });

  it("when a body hits gently and when it hits hard, then the hard one is louder; with none hit, nothing sounds", () => {
    const { sink, bodies, frame } = setup();
    frame();
    expect(sink.played, "none hit").toHaveLength(0);
    bodies.bodyHitLog.set([0, 0, 0, 4.5, 0, 0, 0, 0, 12, 1]);
    bodies.bodyHits = 2;
    frame();
    expect(sink.played[1]!.strength).toBeGreaterThan(sink.played[0]!.strength * 1.5);
  });

  it("when the body hits loose ground and then grass, then the thud is loose ground's and then grass's", () => {
    const { sink, bodies, frame } = setup();
    const surface = vi.spyOn(activeGround(), "surfaceAtPoint");
    for (const [slot, id] of (["gravel", "grass"] as const).entries()) {
      surface.mockReturnValue(id);
      bodies.bodyHitLog.set([0, 0, 0, 8, slot]);
      bodies.bodyHits = 1;
      frame();
    }
    expectKinds(sink.played, EFFECT.thudLoose, EFFECT.thudSoft);
  });

  it("when one doll's hit comes on each of three frames, then it thuds once inside 0.1 s and again after; two dolls hitting in one frame both thud", () => {
    const { sink, bodies, frame } = setup();
    for (let f = 0; f < 3; f++) {
      bodies.bodyHitLog.set([0, 0, 0, 10, 4]);
      bodies.bodyHits = 1;
      frame();
    }
    expect(sink.played, "three frames, 0.05 s").toHaveLength(1);
    for (let f = 0; f < 6; f++) frame();
    bodies.bodyHitLog.set([0, 0, 0, 10, 4]);
    bodies.bodyHits = 1;
    frame();
    expect(sink.played, "after the gap").toHaveLength(2);
    bodies.bodyHitLog.set([0, 0, 0, 10, 5, 3, 0, 3, 10, 6]);
    bodies.bodyHits = 2;
    frame();
    expect(sink.played, "two other dolls").toHaveLength(4);
  });
});

describe("given a car's paint and body", () => {
  it("when its paint takes a stroke of severity 0.6, then a scratch sounds at that strength; unchanged, none does; a stroke that the paint lost (repaired) is none", () => {
    const { sink, cars, frame } = setup();
    frame();
    expect(sink.played, "unchanged").toHaveLength(0);
    cars[0]!.scratches.count = 1;
    cars[0]!.scratches.version = 1;
    cars[0]!.severity = 0.6;
    frame();
    expect(sink.played).toHaveLength(1);
    expectKinds(sink.played, EFFECT.scratch);
    expect(sink.played[0]!.strength).toBeCloseTo(0.6, 6);
    cars[0]!.scratches.count = 0;
    cars[0]!.scratches.version = 2;
    for (let f = 0; f < 10; f++) frame();
    expect(sink.played, "repaired").toHaveLength(1);
  });

  it("when its crush deepens by 5 cm, then a bend sounds at half strength; by 1 mm or while it recovers, none does", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.deform.crushAmount = 0.001;
    frame();
    expect(sink.played, "a millimetre").toHaveLength(0);
    cars[0]!.deform.crushAmount = 0.051;
    frame();
    expect(sink.played).toHaveLength(1);
    expectKinds(sink.played, EFFECT.bend);
    expect(sink.played[0]!.strength).toBeCloseTo(0.5, 6);
    cars[0]!.deform.crushAmount = 0.02;
    for (let f = 0; f < 12; f++) frame();
    expect(sink.played, "recovering").toHaveLength(1);
  });

  it("when a car is placed 10 m away in a frame, then what it holds then is not heard as made", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.group.position.set(10, 0, 0);
    cars[0]!.deform.crushAmount = 0.3;
    cars[0]!.scratches.version = 4;
    cars[0]!.scratches.count = 3;
    frame();
    frame();
    expect(sink.played).toHaveLength(0);
  });

  it("when the sim stands still (rate 0), then no car's state is heard", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.deform.crushAmount = 0.3;
    frame(0);
    expect(sink.played).toHaveLength(0);
  });
});

describe("given parts that tear off, fly and drag", () => {
  it("when a door tears off, then one snap sounds where it was, and not again while it flies; a mirror's is half as strong", () => {
    const { sink, cars, frame } = setup();
    cars[0]!.partList[2]!.detached = true;
    cars[0]!.partList[3]!.detached = true;
    cars[0]!.partList[3]!.mirror = true;
    frame();
    frame();
    expectKinds(sink.played, EFFECT.snap, EFFECT.snap);
    expect(sink.played[0]!.strength).toBe(1);
    expect(sink.played[1]!.strength).toBe(0.5);
    expectAt(sink.played[0]!, 3, 1, 4, 6);
  });

  it("when a torn panel comes down at 6 m/s and one comes down at 1 m/s, then the fast one hits the surface at that speed as fibreglass, and the slow one is silent", () => {
    const { sink, cars, frame } = setup();
    const [fast, slow] = [cars[0]!.partList[2]!, cars[0]!.partList[3]!];
    fast.detached = true;
    slow.detached = true;
    fast.velocity.set(2, -5.6, 0);
    slow.velocity.set(0, -1, 0);
    frame();
    fast.shape.airborne = false;
    slow.shape.airborne = false;
    frame();
    expect(sink.hits).toHaveLength(1);
    expect(sink.hits[0]!.impulse, "the fall speed, not the slide's").toBeCloseTo(5.6, 5);
    expect([sink.hits[0]!.a, sink.hits[0]!.b]).toEqual(["fibreglass", "asphalt"]);
  });

  it("when a torn panel sliding at 10 m/s hops and lands on each of two frames, then it hits once at the fall speed; landing with no fall is silent", () => {
    const { sink, cars, frame } = setup();
    const part = cars[0]!.partList[2]!;
    part.detached = true;
    part.velocity.set(10, -4, 0);
    frame();
    part.shape.airborne = false;
    frame();
    part.shape.airborne = true;
    frame();
    part.shape.airborne = false;
    frame();
    expect(sink.hits, "two landings 0.03 s apart").toHaveLength(1);
    part.velocity.set(10, 0, 0);
    for (let f = 0; f < 12; f++) {
      part.shape.airborne = true;
      frame();
      part.shape.airborne = false;
      frame();
    }
    expect(sink.hits, "a slide's hops fall nowhere").toHaveLength(1);
  });

  it("when a torn panel slides at 4 m/s, then it scrapes every frame; asleep or in the air, it does not", () => {
    const { sink, cars, frame } = setup();
    const part = cars[0]!.partList[2]!;
    part.detached = true;
    part.shape.airborne = false;
    part.velocity.set(4, 0, 0);
    frame();
    frame();
    expect(sink.scrapes).toHaveLength(2);
    expect(sink.scrapes[0]).toMatchObject({ speed: 4, a: "fibreglass", b: "asphalt" });
    part.shape.asleep = true;
    frame();
    part.shape.asleep = false;
    part.shape.airborne = true;
    frame();
    expect(sink.scrapes).toHaveLength(2);
  });

  it("when a popped wheel lands and rolls, then it is rubber on the surface", () => {
    const { sink, cars, frame } = setup();
    const wheel = cars[0]!.wheelList[1]!;
    wheel.loose = true;
    wheel.velocity.set(3, -4, 0);
    frame();
    wheel.shape.airborne = false;
    frame();
    expect(sink.hits[0]).toMatchObject({ a: "rubber", b: "asphalt" });
    expect(sink.scrapes[0]!.a).toBe("rubber");
  });

  it("when a hung panel rests on the road at 5 m/s, then it drags: a scrape of fibreglass on the surface each frame; not held, or crawling, it does not", () => {
    const { sink, cars, frame } = setup();
    const part = cars[0]!.partList[4]!;
    part.folding = true;
    cars[0]!.velocity.set(5, 0, 0);
    frame();
    expect(sink.scrapes, "not held").toHaveLength(0);
    part.held = true;
    frame();
    frame();
    expect(sink.scrapes).toHaveLength(2);
    expect(sink.scrapes[0]).toMatchObject({ speed: 5, a: "fibreglass", b: "asphalt" });
    cars[0]!.velocity.set(0.5, 0, 0);
    frame();
    expect(sink.scrapes, "crawling").toHaveLength(2);
  });
});

describe("given hinges that swing and a panel that flaps", () => {
  const swinging = (omega: number, load = 0): EffectPart => ({ ...makePart(), swing: { omega, latched: false, load } });

  it("when a door swings open at 2 rad/s, then it creaks at two thirds strength, at most every 0.22 s; latched, or at 0.1 rad/s, it is silent", () => {
    const { sink, cars, frame } = setup();
    const doors = cars[0]!.partList;
    doors[0] = swinging(2);
    doors[1] = swinging(0.1);
    doors[5] = { ...swinging(2), swing: { omega: 2, latched: true, load: 0 } };
    for (let f = 0; f < 10; f++) frame();
    const creaks = sink.played.filter((p) => p.kind === EFFECT.creak);
    expect(creaks.length, "10 frames is 0.17 s").toBe(1);
    expect(creaks[0]!.strength).toBeCloseTo(2 / 3, 6);
  });

  it("when the stop takes 10 J, then the swing dinks at half strength where it hangs; with its load unchanged it does not", () => {
    const { sink, cars, frame } = setup();
    const door = swinging(0);
    cars[0]!.partList[0] = door;
    frame();
    expect(sink.played, "no blow").toHaveLength(0);
    door.swing!.load = 10;
    frame();
    frame();
    expect(sink.played).toHaveLength(1);
    expectKinds(sink.played, EFFECT.dink);
    expect(sink.played[0]!.strength).toBeCloseTo(0.5, 6);
    expectAt(sink.played[0]!, 3, 1, 4, 6);
  });

  it("when the stop takes more load on every frame, as a door pushed along a wall does, then it dinks at most every 0.12 s", () => {
    const { sink, cars, frame } = setup();
    const door = swinging(0);
    cars[0]!.partList[0] = door;
    frame();
    for (let f = 1; f <= 12; f++) {
      door.swing!.load = f * 10;
      frame();
    }
    expect(sink.played.filter((p) => p.kind === EFFECT.dink).length, "12 frames is 0.2 s").toBeLessThanOrEqual(2);
    expect(sink.played.filter((p) => p.kind === EFFECT.dink).length, "it dinks").toBeGreaterThan(0);
  });

  it("when a tailgate lies wedged against something for 5 s and its stop takes a little on every frame, then it dinks once; struck again after a second of rest, it dinks again", () => {
    const { sink, cars, frame } = setup();
    const gate = swinging(0);
    cars[0]!.partList[0] = gate;
    frame();
    const dinks = () => sink.played.filter((p) => p.kind === EFFECT.dink).length;
    for (let f = 0; f < 300; f++) {
      gate.swing!.load += 2 + (f % 3) * 0.5;
      frame();
    }
    expect(dinks()).toBe(1);
    for (let f = 0; f < 60; f++) frame();
    gate.swing!.load += 2;
    frame();
    expect(dinks()).toBe(2);
  });

  it("when a wedged tailgate is then struck hard, then the blow is heard over the wedging", () => {
    const { sink, cars, frame } = setup();
    const gate = swinging(0);
    cars[0]!.partList[0] = gate;
    frame();
    for (let f = 0; f < 60; f++) {
      gate.swing!.load += 2;
      frame();
    }
    gate.swing!.load += 15;
    frame();
    expect(sink.played.filter((p) => p.kind === EFFECT.dink).map((p) => p.strength)).toEqual([0.1, 0.75]);
  });

  it("when a hung panel flaps in a 30 m/s wind, then it creaks in step with the flap; in still air it does not", () => {
    const { sink, cars, frame } = setup();
    const panel = cars[0]!.partList[6]!;
    panel.folding = true;
    panel.hingeT = 0.5;
    frame();
    expect(sink.played, "still air").toHaveLength(0);
    cars[0]!.flapSpeed = 30;
    frame();
    expect(sink.played).toHaveLength(1);
    expectKinds(sink.played, EFFECT.creak);
    expect(sink.played[0]!.strength).toBeCloseTo(flapAmp(30, 0.5) / 0.3, 6);
  });
});

describe("given the springs", () => {
  /** One frame with wheel `w` compressing by `by` m (from where it stood) at `speed` m/s. */
  function compress(run: { cars: TestCar[]; frame: () => void }, w: number, by: number, speed: number): void {
    run.cars[0]!.velocity.set(speed, 0, 0);
    run.cars[0]!.suspension.offset[w] = run.cars[0]!.suspension.offset[w]! - by;
    run.frame();
  }

  it("when a spring compresses at 2.4 m/s at speed, then the chassis rattles, scaled by the rate; at 1.8 m/s it rattles at a smaller strength", () => {
    const hard = setup();
    compress(hard, 0, 0.04, 12);
    expectKinds(hard.sink.played, EFFECT.rattle);
    const soft = setup();
    compress(soft, 0, 0.03, 12);
    expect(soft.sink.played[0]!.strength).toBeLessThan(hard.sink.played[0]!.strength);
  });

  it("when it compresses at 0.6 m/s onto its bump stop, then it knocks, scaled by the rate, at the wheel", () => {
    const run = setup();
    run.cars[0]!.suspension.offset[1] = -0.05;
    run.frame();
    compress(run, 1, 0.01, 12);
    expectKinds(run.sink.played, EFFECT.knock);
    expect(run.sink.played[0]!.strength).toBeCloseTo(0.3, 6);
    expectAt(run.sink.played[0]!, 1, 0.3, 1.5, 6);
  });

  it("when it compresses at 1.0 m/s (a kerb), then it squeaks, and not again within 0.4 s; at 0.3 m/s, as a cornering car's ride moves it, it is silent", () => {
    const run = setup();
    compress(run, 2, 0.017, 12);
    expectKinds(run.sink.played, EFFECT.squeak);
    expect(run.sink.played[0]!.strength).toBeCloseTo(0.017 / FRAME / 1.6, 6);
    compress(run, 2, 0.017, 12);
    expect(run.sink.played, "within 0.4 s").toHaveLength(1);
    const quiet = setup();
    compress(quiet, 2, 0.005, 12);
    expect(quiet.sink.played).toHaveLength(0);
  });

  it("when it rebounds (the spring lengthens), or the car crawls under 3 m/s at a bump, then neither rattles nor knocks", () => {
    const run = setup();
    run.cars[0]!.suspension.offset[0] = -0.03;
    run.frame();
    compress(run, 0, -0.01, 12);
    expect(run.sink.played, "rebound").toHaveLength(0);
    const crawl = setup();
    compress(crawl, 0, 0.04, 1);
    expect(crawl.sink.played, "crawling").toHaveLength(0);
  });

  it("when a spring rolls through a banked lap's compression (0.2 m peak to peak a second, with a 2 mm ripple a frame) at race speed for 4 s, then nothing squeaks, rattles or knocks", () => {
    const run = setup();
    run.cars[0]!.suspension.room = 0.5;
    run.cars[0]!.velocity.set(35, 0, 0);
    for (let f = 0; f < 4 * FRAME_HZ; f++) {
      run.cars[0]!.suspension.offset[0] = -(0.1 * (1 - Math.cos((2 * Math.PI * f) / FRAME_HZ)) + (f % 2 === 0 ? 0.002 : -0.002));
      run.frame();
    }
    expect(run.sink.played).toHaveLength(0);
  });

  it("when a wheel hangs 5 cm in the air and lands, then the chassis rattles at full strength once, at the wheel", () => {
    const run = setup();
    run.cars[0]!.velocity.set(20, 0, 0);
    for (const offset of [0.05, 0.05, -0.03, -0.035]) {
      run.cars[0]!.suspension.offset[0] = offset;
      run.frame();
    }
    expectKinds(run.sink.played, EFFECT.rattle);
    expect(run.sink.played[0]!.strength).toBe(1);
    expectAt(run.sink.played[0]!, 1, 0.3, 1.5, 6);
  });
});

describe("given a bare hub scraping the ground", () => {
  it("when the hub's flag is up over gravel, then steel scrapes gravel every frame at the hub's slide speed, where it is; flag down, silence", () => {
    const { sink, wheels, frame } = setup();
    wheels.surface[2] = SURFACE_IDS.indexOf("gravel");
    wheels.px[2] = 8;
    wheels.py[2] = 5.5;
    wheels.pz[2] = -3;
    wheels.vx[2] = 3;
    wheels.vz[2] = 4;
    frame();
    expect(sink.scrapes, "flag down").toHaveLength(0);
    wheels.scrape[2] = 1;
    frame();
    frame();
    expect(sink.scrapes).toHaveLength(2);
    expect(sink.scrapes[0]).toMatchObject({ speed: 5, a: "steel", b: "gravel", x: 8, y: 5.5, z: -3 });
    expect(sink.scrapes[0]!.id, "one id a slot").toBe(sink.scrapes[1]!.id);
  });

  it("when two hubs of one car scrape at 3 and 5 m/s, then one scrape sounds a car, at the faster hub, under one id; the other car's hub has its own id", () => {
    const { sink, wheels, frame } = setup();
    wheels.scrape[0] = 1;
    wheels.vx[0] = 3;
    wheels.px[0] = 1;
    wheels.scrape[1] = 1;
    wheels.vx[1] = 5;
    wheels.px[1] = 2;
    wheels.scrape[5] = 1;
    wheels.vx[5] = 2;
    frame();
    expect(sink.scrapes, "one a car").toHaveLength(2);
    expect(sink.scrapes[0]).toMatchObject({ speed: 5, x: 2 });
    expect(sink.scrapes[0]!.id, "a car's own id").not.toBe(sink.scrapes[1]!.id);
  });
});

describe("given a car whose parts are whole and shut", () => {
  it("when it is heard frame after frame, then no part's matrix is read; once a door swings, it is", () => {
    const { cars, frame } = setup();
    let reads = 0;
    for (const part of cars[0]!.partList) {
      const object = part.object;
      Object.defineProperty(part, "object", {
        get: () => {
          reads++;
          return object;
        },
      });
    }
    for (let f = 0; f < 5; f++) frame();
    expect(reads, "reads while whole").toBe(0);
    cars[0]!.partList[0]!.swing = { omega: 2, latched: false, load: 0 };
    frame();
    expect(reads, "reads once a door swings").toBeGreaterThan(0);
  });
});

describe("given the feed running every frame", () => {
  it("when states change and every effect fires (fractional places, speeds and strengths), then a frame allocates nothing", () => {
    const effects = new AudioEffects({ effect: () => {}, hit: () => {}, scrape: () => {} });
    const cars = [makeCar()];
    const wheels = makeWheels();
    wheels.scrape[1] = 1;
    wheels.vx[1] = 4.37;
    wheels.vz[1] = 1.21;
    wheels.px[1] = 2.31;
    wheels.pz[1] = -3.07;
    const sparks = { poofLog: new Float32Array(POOF_LOG * 4), poofs: 0 };
    const bodies = { bodyHitLog: new Float32Array(BODY_HIT_LOG * BODY_HIT_FLOATS), bodyHits: 0 };
    const car = cars[0]!;
    car.group.position.set(1.3, 0.2, 4.1);
    for (const part of car.partList) part.object.matrixWorld.setPosition(3.7, 1.3, 4.2);
    car.partList[0]!.swing = { omega: 2.3, latched: false, load: 0 };
    car.partList[1]!.held = true;
    car.partList[2]!.velocity.set(3.3, -2.6, 1.1);
    car.velocity.set(10.3, 0, 0.7);
    const run = (call: number): void => {
      sparks.poofLog.set([1.3, 1.1, 1.7, 20.5]);
      sparks.poofs = 1;
      bodies.bodyHitLog.set([1.9, 0.4, 1.1, 9.3, 0]);
      bodies.bodyHits = 1;
      car.deform.crushAmount = (call % 40) * 0.01;
      car.scratches.version = call;
      car.scratches.count = 1 + (call % 5);
      car.severity = 0.3 + (call % 7) * 0.1;
      car.suspension.offset[call % 4] = (call % 2 === 0 ? -1 : 1) * 0.04;
      car.partList[0]!.swing!.load = call * 1.7;
      car.partList[2]!.detached = call % 50 < 25;
      car.partList[2]!.shape.airborne = call % 2 === 0;
      effects.frame(FRAME, 1, cars, wheels, sparks, bodies);
    };
    let next = 0;
    const bytes = untilQuiet(() => {
      const from = next;
      next += 4000;
      return allocatedBytes(() => {
        for (let call = from; call < next; call++) run(call);
      }, { fn: "frame", file: "engine-audio-effects.ts" }) / 4000;
    }, 16);
    expect(bytes, "bytes a frame").toBeLessThanOrEqual(16);
  });
});
