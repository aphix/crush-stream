import * as THREE from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { AudioFeed } from "../engine/engine-audio-feed.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { paint } from "../vehicle/test-support.ts";
import { DriveCam } from "./drive-cam.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { ROAD, SCRUB, TYRE } from "./audio-mix.ts";
import type { SkidMarks } from "./engine-marks.ts";
import { SPEED_OF_SOUND } from "./motor-layers.ts";
import { REF_DISTANCE, ROLLOFF_FACTOR, VOICE_MAX_DISTANCE } from "./motor-sound.ts";
import { Ear } from "./spatial-pan.ts";
import { TyreSound } from "./tyre-sound.ts";

type Wheels = SkidMarks["wheels"];
type Surface = (typeof SURFACE_IDS)[number] | null;
/** One wheel as the skid marks read it: the surface under it (null: in the air), its slip, its speed (m/s, along x) and whether a bare hub scrapes. */
type Wheel = { surface: Surface; slip: number; speed?: number; scrape?: boolean };

/** An AudioParam that keeps the last level it was aimed at, and the sets and ramps it was given. */
function param(value = 0) {
  return {
    level: value,
    get value(): number {
      return this.level;
    },
    set value(to: number) {
      this.level = to;
      this.target = to;
    },
    target: value,
    setTargetAtTime(to: number, at = 0, tau = 0) {
      this.target = to;
      this.targets.push([to, at, tau]);
    },
    targets: [] as number[][],
    sets: [] as number[][],
    ramps: [] as number[][],
    setValueAtTime(to: number, at: number) {
      this.sets.push([to, at]);
    },
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
    linearRampToValueAtTime(to: number, at: number) {
      this.ramps.push([to, at]);
    },
  };
}

/** Every connection made between the fake context's nodes, from and to. */
const edges: [unknown, unknown][] = [];
beforeEach(() => {
  edges.length = 0;
});
const node = () => ({
  connect(this: unknown, next: unknown) {
    edges.push([this, next]);
    return next;
  },
  disconnect(this: unknown, next: unknown) {
    const at = edges.findIndex(([from, to]) => from === this && to === next);
    if (at >= 0) edges.splice(at, 1);
  },
  start() {},
  stop() {},
});

/** As much of an AudioContext as the tyre voices build on. */
function fakeContext(): AudioContext {
  const context = {
    sampleRate: 48000,
    currentTime: 0,
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), buffer: null, loop: false, playbackRate: param(1) }),
    createGain: () => ({ ...node(), gain: param(1) }),
    createDelay: () => ({ ...node(), delayTime: param() }),
    createBiquadFilter: () => ({ ...node(), type: "", frequency: param(), Q: param(), detune: param() }),
    createOscillator: () => ({ ...node(), frequency: param() }),
    createStereoPanner: () => ({ ...node(), pan: param() }),
  };
  return context as unknown as AudioContext;
}

/** The wheel state of cars (index = car), four wheels each; a car with fewer wheels listed has the rest in the air. */
function wheelsOf(cars: readonly (readonly Wheel[])[]): Wheels {
  const slots = cars.length * 4;
  const wheels: Wheels = {
    slip: new Float32Array(slots),
    scrape: new Uint8Array(slots),
    channel: new Uint8Array(slots),
    surface: new Uint8Array(slots).fill(255),
    px: new Float32Array(slots),
    py: new Float32Array(slots),
    pz: new Float32Array(slots),
    vx: new Float32Array(slots),
    vz: new Float32Array(slots),
  };
  for (let c = 0; c < cars.length; c++) {
    for (let k = 0; k < cars[c]!.length; k++) {
      const wheel = cars[c]![k]!;
      const s = c * 4 + k;
      if (wheel.surface !== null) wheels.surface[s] = SURFACE_IDS.indexOf(wheel.surface);
      wheels.slip[s] = wheel.slip;
      wheels.vx[s] = wheel.speed ?? 0;
      wheels.scrape[s] = wheel.scrape ? 1 : 0;
    }
  }
  return wheels;
}

/** Four wheels, each as given. */
const four = (wheel: Wheel): Wheel[] => [wheel, wheel, wheel, wheel];

/** A car at (x, 1, 20) facing +x and moving along it at `speed` m/s, with the drive state the pitch reads. */
function carAt(x: number, speed = 0, drive = { slide: 0, lock: 0, spin: 0 }): DeformableCar {
  const car = { drive, velocity: { x: speed, y: 0, z: 0 }, airborne: false, wheelsDown: 15, fwdFlat: { x: 1, z: 0 }, group: { position: new THREE.Vector3(x, 1, 20) } };
  return car as unknown as DeformableCar;
}

const LISTENER_AT = new THREE.Object3D();

/** The tyre voices after one second with `cars` (the first is the focus car) and their wheels, read from `camera` (`firstPerson`: the focus car seen from its cabin). */
function heardBy(cars: readonly DeformableCar[], wheels: Wheels, firstPerson = false, camera: THREE.Object3D = LISTENER_AT, read = true): TyreSound {
  const context = fakeContext();
  const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
  // The first tick hands the voices their cars and the second reads them.
  tyres.frame(1, cars, cars[0] ?? null, firstPerson, camera as unknown as THREE.Camera, wheels, read);
  tyres.frame(1, cars, cars[0] ?? null, firstPerson, camera as unknown as THREE.Camera, wheels, read);
  return tyres;
}

/** The level an `AudioParam` of the fake context was last aimed at. */
const aimedAt = (aimed: AudioParam): number => (aimed as unknown as { target: number }).target;

/** The sets (jumps) and ramps a delay `AudioParam` of the fake context was given, each as [value, time]. */
const delayed = (aimed: AudioParam): { sets: number[][]; ramps: number[][] } => aimed as unknown as { sets: number[][]; ramps: number[][] };

/** The targets an `AudioParam` of the fake context was aimed at, each as [value, time, time constant]. */
const targeted = (aimed: AudioParam): number[][] => (aimed as unknown as { targets: number[][] }).targets;

/** The levels voice `v` was last aimed at (gain targets), its scrub band (Hz) and the car it holds. */
function voice(tyres: TyreSound, v: number) {
  const aimed = tyres["voices"][v]!;
  return { car: aimed.car, squeal: aimedAt(aimed.squeal.gain), scrub: aimedAt(aimed.scrub.gain), scrubHz: aimedAt(aimed.scrubBand.frequency), road: aimedAt(aimed.road.gain) };
}

/** A lone focus car with `wheels`, and its voice 0. */
const focusHears = (wheels: readonly Wheel[], speed = 0) => voice(heardBy([carAt(0, speed)], wheelsOf([wheels.map((w) => ({ speed, ...w }))])), 0);

const ASPHALT = four({ surface: "asphalt", slip: 0 });

describe("given the focus car's wheels as the skid marks read them", () => {
  it("when all four wheels slip fully on asphalt, then it squeals at full level", () => {
    expect(focusHears(four({ surface: "asphalt", slip: 1 }), 20).squeal).toBeCloseTo(TYRE.squealGain, 9);
  });

  it("when all four wheels slip fully on grass, then nothing squeals and the scrub sounds in the grass's band", () => {
    const on = focusHears(four({ surface: "grass", slip: 1 }), 20);
    expect(on.squeal, "squeal").toBe(0);
    expect(on.scrub, "scrub").toBeCloseTo(SCRUB.gain * SCRUB.level.grass!, 9);
    expect(on.scrubHz, "the scrub's band (Hz)").toBe(SCRUB.hz.grass);
  });

  it("when two wheels slip on asphalt and two on gravel, then it squeals at full level (two wheels' ink) over half a scrub in the gravel's band", () => {
    const on = focusHears([{ surface: "asphalt", slip: 1 }, { surface: "gravel", slip: 1 }, { surface: "asphalt", slip: 1 }, { surface: "gravel", slip: 1 }], 20);
    expect(on.squeal, "squeal").toBeCloseTo(TYRE.squealGain, 9);
    expect(on.scrub, "scrub").toBeCloseTo((SCRUB.gain * SCRUB.level.gravel!) / 2, 9);
    expect(on.scrubHz, "the scrub's band (Hz)").toBe(SCRUB.hz.gravel);
  });

  it("when only one wheel is on the ground and it is on dirt, then nothing squeals: the wheels in the air are not tyres on a road", () => {
    expect(focusHears([{ surface: null, slip: 1 }, { surface: null, slip: 1 }, { surface: "dirt", slip: 1 }, { surface: null, slip: 1 }], 20).squeal).toBe(0);
  });

  it("when every wheel is in the air, then nothing sounds", () => {
    const air = focusHears(four({ surface: null, slip: 1 }), 20);
    expect([air.squeal, air.scrub, air.road]).toEqual([0, 0, 0]);
  });
});

describe("given the marks the wheels of a real driver's car lay on asphalt", () => {
  const FULL = TYRE.squealGain;
  it("when he handbrake-turns at 20 m/s (the rears slip 1, the fronts 0.4), then the tyres squeal at full level", () => {
    const wheels = [{ surface: "asphalt", slip: 0.4 }, { surface: "asphalt", slip: 0.4 }, { surface: "asphalt", slip: 1 }, { surface: "asphalt", slip: 1 }] as const;
    expect(focusHears(wheels, 20).squeal).toBeCloseTo(FULL, 9);
  });

  it("when a hard corner takes the tyres past their grip (slip 0.6 all round), then they squeal over half level", () => {
    expect(focusHears(four({ surface: "asphalt", slip: 0.6 }), 20).squeal).toBeGreaterThan(FULL / 2);
  });

  it("when a launch spins the driven rear wheels (slip 0.7) at 3 m/s, then they squeal over a third of full level", () => {
    const wheels = [{ surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 0.7 }, { surface: "asphalt", slip: 0.7 }] as const;
    expect(focusHears(wheels, 3).squeal).toBeGreaterThan(FULL / 3);
  });

  it("when the brake locks the wheels (slip 0.45, the arcade end's ABS ceiling) at 20 m/s, then they squeal over a third of full level", () => {
    expect(focusHears(four({ surface: "asphalt", slip: 0.45 }), 20).squeal).toBeGreaterThan(FULL / 3);
  });

  it("when he cruises straight (no slip) or takes a gentle corner (slip under the marks' threshold), then there is no squeal", () => {
    expect(focusHears(ASPHALT, 22).squeal, "straight").toBe(0);
    expect(focusHears(four({ surface: "asphalt", slip: 0.03 }), 22).squeal, "gentle corner").toBe(0);
  });
});

describe("given the focus car rolling on asphalt without slipping", () => {
  const roar = (speed: number, surfaces: readonly Surface[] = ["asphalt", "asphalt", "asphalt", "asphalt"]) => focusHears(surfaces.map((surface) => ({ surface, slip: 0 })), speed).road;

  it("when it goes from 8 to 22 to 36 m/s, then the road roar rises about 15 dB and then 7 dB more (Sandberg CPX: +15 dB from 30 to 80 km/h, +7 dB to 130)", () => {
    const db = (speed: number): number => 20 * Math.log10(roar(speed));
    expect(db(22) - db(8), "30 to 80 km/h").toBeGreaterThan(13);
    expect(db(22) - db(8), "30 to 80 km/h").toBeLessThan(17);
    expect(db(36) - db(22), "80 to 130 km/h").toBeGreaterThan(5.5);
    expect(db(36) - db(22), "80 to 130 km/h").toBeLessThan(8.5);
  });

  it("when it stands, then there is no roar", () => {
    expect(roar(0.5)).toBe(0);
  });

  it("when it rolls at 22 m/s on grass or gravel, then the road does not roar there: its wheels crunch instead", () => {
    expect(roar(22, ["grass", "grass", "grass", "grass"]), "grass").toBe(0);
    expect(roar(22, ["gravel", "gravel", "gravel", "gravel"]), "gravel").toBe(0);
    expect(focusHears(four({ surface: "gravel", slip: 0 }), 22).scrub, "gravel crunch").toBeGreaterThan(0);
  });

  it("when two wheels are on asphalt and two on dirt, then the roar is half of the all-asphalt roar", () => {
    expect(roar(22, ["asphalt", "dirt", "asphalt", "dirt"]) / roar(22)).toBeCloseTo(0.5, 9);
  });

  it("when the marks' wheel speeds read double the car's (a frame that ran several slices), then the roar follows the car's speed", () => {
    const doubled = voice(heardBy([carAt(0, 22)], wheelsOf([four({ surface: "asphalt", slip: 0, speed: 44 })])), 0);
    expect(doubled.road).toBeCloseTo(ROAD.gain, 9);
  });

  it("when it rolls at 22 m/s, then the roar is the reference gain and never past three times it, whatever the speed", () => {
    expect(roar(22)).toBeCloseTo(ROAD.gain, 9);
    expect(roar(200)).toBeCloseTo(ROAD.gain * ROAD.maxShare, 9);
  });
});

describe("given the tyre voices placed in the world", () => {
  it("when the focus car is seen from outside, then its voice sits at its rear axle, below its origin", () => {
    const at = heardBy([carAt(10)], wheelsOf([ASPHALT]))["voices"][0]!.position;
    expect(at.x, "1.3 m behind the origin").toBeCloseTo(10 - 1.3, 9);
    expect(at.y, "0.3 m below it").toBeCloseTo(1 - 0.3, 9);
    expect(at.z, "level with it").toBe(20);
  });

  it("when the focus car is seen from its cabin, then its voice sits on the listener", () => {
    const camera = new THREE.Object3D();
    camera.position.set(3, 4, 5);
    camera.updateMatrixWorld(true);
    const at = heardBy([carAt(10)], wheelsOf([ASPHALT]), true, camera)["voices"][0]!.position;
    expect([at.x, at.y, at.z]).toEqual([3, 4, 5]);
  });

  it("when the voices are built, then they pan and attenuate as the engine voices do (the equal-power pan and inverse distance gain of the engines' reference distance and rolloff), so a tyre is attenuated once", () => {
    const tyres = heardBy([carAt(10)], wheelsOf([ASPHALT]));
    const voice0 = tyres["voices"][0]!;
    const ear = new Ear();
    ear.set(LISTENER_AT.matrixWorld.elements);
    ear.hear(voice0.position.x, voice0.position.y, voice0.position.z, REF_DISTANCE, ROLLOFF_FACTOR);
    expect(ear.gain, "control: the tyres are past the reference distance").toBeLessThan(1);
    expect(delayed(voice0["distance"].gain).sets.at(-1)![0], "distance gain").toBe(ear.gain);
    expect(delayed(voice0["pan"].pan).sets.at(-1)![0], "pan").toBe(ear.pan);
  });

  it("when a voice is placed on a frame whose context clock is stale, then its pan and distance gain are written as jumps at the clock, never a ramp that ends later", () => {
    const context = fakeContext();
    Object.assign(context, { currentTime: 2.5 });
    const tyres = new TyreSound(context, node() as unknown as AudioNode, 1);
    const cars = [carAt(10)];
    const camera = LISTENER_AT as unknown as THREE.Camera;
    tyres.frame(1, cars, cars[0]!, false, camera, wheelsOf([ASPHALT]), true);
    tyres.frame(1, cars, cars[0]!, false, camera, wheelsOf([ASPHALT]), true);
    const voice0 = tyres["voices"][0]!;
    for (const written of [delayed(voice0["pan"].pan), delayed(voice0["distance"].gain)]) {
      expect(written.ramps, "ramps").toHaveLength(0);
      expect(written.sets.at(-1)![1], "at the clock").toBe(2.5);
    }
  });
});

describe("given a car that is not the focus car", () => {
  const SHOVED: Wheel[] = [{ surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 1, speed: 0.3 }, { surface: "asphalt", slip: 1, speed: 0.3 }];
  const CRUISING = four({ surface: "asphalt", slip: 0, speed: 15 });
  const squeals = (tyres: TyreSound): number[] => [0, 1, 2].map((v) => voice(tyres, v).squeal);

  it("when it stands and is shoved sideways (its rear wheels lay marks at 0.3 m/s), then a voice squeals at it; rolling straight, nothing squeals", () => {
    const shoved = heardBy([carAt(0), carAt(8)], wheelsOf([ASPHALT, SHOVED]));
    expect(voice(shoved, 1).car, "a voice holds the shoved car").toBe(1);
    expect(voice(shoved, 1).squeal, "it squeals").toBeGreaterThan(0);
    const rolling = heardBy([carAt(0), carAt(8, 15)], wheelsOf([ASPHALT, CRUISING]));
    expect(Math.max(...squeals(rolling)), "rolling straight").toBe(0);
  });

  it("when five cars lay marks at once, then three voices sound: the focus car's and the two nearest others'", () => {
    const cars = [carAt(0), carAt(60), carAt(8), carAt(30), carAt(15), carAt(45)];
    const tyres = heardBy(cars, wheelsOf(cars.map(() => SHOVED)));
    expect(voice(tyres, 0).car, "the focus car").toBe(0);
    expect([voice(tyres, 1).car, voice(tyres, 2).car].sort()).toEqual([2, 4]);
    expect(squeals(tyres).every((level) => level > 0)).toBe(true);
  });

  it("when another car's tyres are heard, then their voice sets its delay to the car's distance over 343 m/s when it takes the car and never ramps it from 0, and the focus voice does the same for its distance from the camera", () => {
    const cars = [carAt(0), carAt(8)];
    const wheels = wheelsOf([SHOVED, SHOVED]);
    const tyres = heardBy(cars, wheels);
    for (const v of [0, 1]) {
      const at = tyres["voices"][v]!.position;
      const distance = Math.hypot(at.x, at.y, at.z);
      const aimed = delayed(tyres["voices"][v]!.delay.delayTime);
      expect(aimed.sets, `voice ${v}: one start, when it took the car`).toHaveLength(1);
      expect(aimed.sets[0]![0], `voice ${v}: the start (s)`).toBeCloseTo(distance / SPEED_OF_SOUND, 9);
      expect(aimed.ramps, `voice ${v}: no ramp`).toHaveLength(0);
    }
  });

  it("when a voice's wiring is followed, then its mix feeds its delay, only the delay feeds its pan, the pan feeds its distance gain, and the mix does not bypass the delay", () => {
    const tyres = heardBy([carAt(0), carAt(8)], wheelsOf([SHOVED, SHOVED]));
    for (const v of [0, 1]) {
      const { mix, delay, pan, distance } = tyres["voices"][v]!;
      const wired = (from: unknown, to: unknown): boolean => edges.some(([a, b]) => a === from && b === to);
      expect(wired(mix, delay), `voice ${v}: the mix feeds the delay`).toBe(true);
      expect(wired(delay, pan), `voice ${v}: the delay feeds the pan`).toBe(true);
      expect(wired(pan, distance), `voice ${v}: the pan feeds the distance gain`).toBe(true);
      expect(wired(mix, pan), `voice ${v}: the mix feeds the pan`).toBe(false);
      expect(edges.filter(([, to]) => to === pan).length, `voice ${v}: the pan's feeds`).toBe(1);
    }
  });

  describe("given a voice that is asked for nothing", () => {
    const cars = [carAt(0)];
    /** A tyre sound with one focus car, run in 1/30 s frames over `wheels`. */
    function silentRun() {
      const tyres = new TyreSound(fakeContext(), node() as unknown as AudioNode, cars.length);
      const camera = LISTENER_AT as unknown as THREE.Camera;
      const first = tyres["voices"][0]!;
      const run = (wheels: Wheels, seconds: number): void => {
        for (let t = 0; t < seconds; t += 1 / 30) tyres.frame(1 / 30, cars, cars[0]!, false, camera, wheels, true);
      };
      const joined = (): boolean => edges.some(([from, to]) => from === first.mix && to === first.delay);
      return { tyres, first, run, joined };
    }

    it("when it has been silent longer than its levels take to fade and its delay to drain, then its mix leaves the graph and nothing is written to it, and when a car squeals it is back and aimed", () => {
      const { first, run, joined } = silentRun();
      run(wheelsOf([ASPHALT]), 0.3);
      expect(joined(), "silent a moment: still in the graph, its levels fading").toBe(true);
      run(wheelsOf([ASPHALT]), 0.5);
      expect(joined(), "silent for the fade and the drain: out of the graph").toBe(false);
      Object.assign(first.squeal.gain, { target: -1 });
      run(wheelsOf([ASPHALT]), 0.5);
      expect(aimedAt(first.squeal.gain), "nothing is written to a voice out of the graph").toBe(-1);
      run(wheelsOf([four({ surface: "asphalt", slip: 1, speed: 0.3 })]), 0.2);
      expect(joined(), "a squeal brings it back").toBe(true);
      expect(aimedAt(first.squeal.gain), "and it is aimed").toBeGreaterThan(0);
    });

    it("when a landing thuds while it is out of the graph, then it is back for the thud and its tail, and leaves again after", () => {
      const { tyres, run, joined } = silentRun();
      run(wheelsOf([ASPHALT]), 1);
      expect(joined(), "control: out of the graph").toBe(false);
      tyres["thud"](0.5, LISTENER_AT.matrixWorld.elements);
      expect(joined(), "the thud's own voice is in the graph").toBe(true);
      run(wheelsOf([ASPHALT]), TYRE.thudS);
      expect(joined(), "through the thud").toBe(true);
      run(wheelsOf([ASPHALT]), 1.5);
      expect(joined(), "out again after it").toBe(false);
    });

    it("when a landing thuds while it is out of the graph and the camera has moved since, then its delay is written once, at the thud, to the camera's distance now, and no later tick writes it again", () => {
      const context = fakeContext();
      const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
      const camera = new THREE.PerspectiveCamera();
      camera.updateMatrixWorld(true);
      const run = (seconds: number): void => {
        for (let t = 0; t < seconds; t += 1 / 30) tyres.frame(1 / 30, cars, cars[0]!, false, camera, wheelsOf([ASPHALT]), true);
      };
      run(1);
      const first = tyres["voices"][0]!;
      expect(edges.some(([from, to]) => from === first.mix && to === first.delay), "control: out of the graph").toBe(false);
      const aimed = delayed(first.delay.delayTime);
      const before = aimed.sets.length;
      Object.assign(context, { currentTime: 3 });
      camera.position.set(40, 1, 20);
      camera.updateMatrixWorld(true);
      tyres["thud"](0.5, camera.matrixWorld.elements);
      expect(aimed.sets.length, "one write at the thud").toBe(before + 1);
      const at = first.position;
      expect(aimed.sets.at(-1)![1], "at the thud's own start").toBe(3);
      expect(aimed.sets.at(-1)![0], "the camera's distance now").toBeCloseTo(Math.hypot(at.x - 40, at.y - 1, at.z - 20) / SPEED_OF_SOUND, 9);
      Object.assign(context, { currentTime: 3.2 });
      run(0.3);
      expect(aimed.sets.length, "none after it").toBe(before + 1);
      expect(aimed.ramps, "no ramp under the thud").toHaveLength(0);
    });

    it("when it rejoins at its first sound after slow time began while it was out of the graph, then its band centres, loop rates and wobble jump to the slow-time values at that time, and its pan and distance gain are written then too", () => {
      const context = fakeContext();
      const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
      const camera = new THREE.PerspectiveCamera();
      camera.updateMatrixWorld(true);
      const frame = (wheels: Wheels, rate: number): void => tyres.frame(1 / 30, cars, cars[0]!, false, camera, wheels, true, rate);
      for (let t = 0; t < 1; t += 1 / 30) frame(wheelsOf([ASPHALT]), 1);
      const first = tyres["voices"][0]!;
      expect(edges.some(([from, to]) => from === first.mix && to === first.delay), "control: out of the graph").toBe(false);
      for (let t = 0; t < 0.5; t += 1 / 30) frame(wheelsOf([ASPHALT]), 0.25);
      Object.assign(context, { currentTime: 4 });
      frame(wheelsOf([four({ surface: "asphalt", slip: 1, speed: 0.3 })]), 0.25);
      expect(edges.some(([from, to]) => from === first.mix && to === first.delay), "the squeal brought it back").toBe(true);
      const slow = heardAtRates(0.25);
      expect(firstMismatch(targeted(first.band.frequency).at(-1)!, [slow.squealHz, 4, 0]), "squeal band: slow-time pitch, a jump, at the rejoin").toBeUndefined();
      expect(firstMismatch(targeted(first["loops"][0]!.playbackRate).at(-1)!, [0.25, 4, 0]), "a noise loop: a quarter of its speed, a jump, at the rejoin").toBeUndefined();
      expect(firstMismatch(targeted(first["wobble"]!.frequency).at(-1)!, [TYRE.wobbleHz * 0.25, 4, 0]), "wobble: slow-time rate, a jump, at the rejoin").toBeUndefined();
      expect(delayed(first.pan.pan).sets.at(-1)![1], "pan written at the rejoin").toBe(4);
      expect(delayed(first.distance.gain).sets.at(-1)![1], "distance gain written at the rejoin").toBe(4);
    });
  });

  it("when a voice's scrub flutter is followed, then the slow noise reaches the flutter through a lowpass at the grain rate and a depth that keeps the level over 0.6 of itself", () => {
    const tyres = heardBy([carAt(0)], wheelsOf([ASPHALT]));
    for (let v = 0; v < 3; v++) {
      const { grainSmooth } = tyres["voices"][v]!;
      const feeds = edges.filter(([, to]) => to === grainSmooth);
      expect(feeds.length, `voice ${v}: one source feeds the smoothing`).toBe(1);
      const out = edges.filter(([from]) => from === grainSmooth);
      expect(out.length, `voice ${v}: the smoothing feeds the depth`).toBe(1);
      const depth: unknown = out[0]![1];
      const gain: unknown = depth && typeof depth === "object" && "gain" in depth ? depth.gain : null;
      const value: unknown = gain && typeof gain === "object" && "value" in gain ? gain.value : null;
      expect(value, `voice ${v}: the depth`).toBe(SCRUB.grain);
      expect(1 - SCRUB.grain, `voice ${v}: the flutter's lowest gain`).toBeGreaterThanOrEqual(0.6);
      expect(grainSmooth.frequency.value, `voice ${v}: the smoothing corner`).toBe(SCRUB.grainSmoothHz);
    }
  });

  it("when a car beyond the engines' range lays marks, then it gets no voice", () => {
    const tyres = heardBy([carAt(0), carAt(VOICE_MAX_DISTANCE + 20)], wheelsOf([ASPHALT, SHOVED]));
    expect(voice(tyres, 1).car).toBe(-1);
  });

  it("when a voice's car stops marking and another's starts, then the voice fades out first and takes the new car only after its handover: the fade and the new car's own delay", () => {
    const cars = [carAt(0), carAt(8), carAt(10)];
    const context = fakeContext();
    const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
    const camera = LISTENER_AT as unknown as THREE.Camera;
    const run = (wheels: Wheels, seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 30) tyres.frame(1 / 30, cars, cars[0]!, false, camera, wheels, true);
    };
    run(wheelsOf([ASPHALT, SHOVED, ASPHALT]), 0.2);
    expect(voice(tyres, 1).car, "first car").toBe(1);
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 1 / 30);
    expect(voice(tyres, 1).car, "still the first car while it fades").toBe(1);
    expect(voice(tyres, 1).squeal, "faded out").toBe(0);
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 0.1);
    expect(voice(tyres, 1).car, "still silent and holding the first car while its line empties").toBe(1);
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 0.2);
    const holders = [1, 2].filter((v) => voice(tyres, v).car === 2);
    expect(holders.length, "then a voice holds the new car").toBe(1);
    expect(voice(tyres, holders[0]!).squeal, "and squeals at it").toBeGreaterThan(0);
  });

  it("when a voice's car stops marking and another's starts, then its delay stays where it was through the fade and the hold, and jumps to the new car's distance once it is taken", () => {
    const cars = [carAt(0), carAt(8), carAt(10)];
    const context = fakeContext();
    const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
    const camera = LISTENER_AT as unknown as THREE.Camera;
    const run = (wheels: Wheels, seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 30) tyres.frame(1 / 30, cars, cars[0]!, false, camera, wheels, true);
    };
    run(wheelsOf([ASPHALT, SHOVED, ASPHALT]), 0.2);
    const aimed = delayed(tyres["voices"][1]!.delay.delayTime);
    const before = [aimed.sets.length, aimed.ramps.length];
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 0.07);
    expect(firstMismatch([aimed.sets.length, aimed.ramps.length], before), "the delay writes through the fade").toBeUndefined();
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 0.03);
    expect(firstMismatch([aimed.sets.length, aimed.ramps.length], before), "the delay writes through the hold").toBeUndefined();
    run(wheelsOf([ASPHALT, ASPHALT, SHOVED]), 0.4);
    expect(aimed.sets.length, "one start once the new car is taken").toBe(before[0]! + 1);
    const at = tyres["voices"][1]!.position;
    expect(aimed.sets.at(-1)![0], "at the new car's distance").toBeCloseTo(Math.hypot(at.x, at.y, at.z) / SPEED_OF_SOUND, 9);
  });

  /** Seconds the focus voice is silent from the tick the focus moves from car `from` to car `to` (every car lays marks) until it squeals at `to`; the fade, the new car's delay and a tick bound it. */
  function silenceOnFocusChange(from: number, to: number): { silentS: number; delayS: number } {
    const cars = [carAt(0), carAt(8), carAt(10)];
    const context = fakeContext();
    const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
    const camera = LISTENER_AT as unknown as THREE.Camera;
    const wheels = wheelsOf([SHOVED, SHOVED, SHOVED]);
    for (let k = 0; k < 12; k++) tyres.frame(1 / 30, cars, cars[from]!, false, camera, wheels, true);
    expect(voice(tyres, 0).car, "control: the focus voice holds the car it followed").toBe(from);
    let silentS = 0;
    for (let k = 0; k < 30; k++) {
      tyres.frame(1 / 30, cars, cars[to]!, false, camera, wheels, true);
      if (voice(tyres, 0).car === to && voice(tyres, 0).squeal > 0) break;
      silentS += 1 / 30;
    }
    const p = cars[to]!.group.position;
    return { silentS, delayS: Math.hypot(p.x, p.y, p.z) / SPEED_OF_SOUND };
  }

  it("when the focus moves to a car that holds a voice, or to one with none, then the focus voice is silent for no more than the fade (0.1 s), the new car's own delay and two ticks, not the longest delay's", () => {
    for (const to of [1, 2]) {
      const { silentS, delayS } = silenceOnFocusChange(0, to);
      expect(silentS, `focus 0 to car ${to}: silent after the change (s)`).toBeGreaterThan(0.1);
      expect(silentS, `focus 0 to car ${to}: silent after the change (s)`).toBeLessThanOrEqual(0.1 + delayS + 2 / 30);
    }
  });

  it("when the focus car's distance jumps 40 m in one tick, then its delay is set at once with no ramp and the mix dips to a tenth at that tick; steady, nothing dips", () => {
    const cars = [carAt(0)];
    const context = fakeContext();
    const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
    const wheels = wheelsOf([SHOVED]);
    const frame = (): void => tyres.frame(1 / 30, cars, cars[0]!, false, LISTENER_AT as unknown as THREE.Camera, wheels, true);
    for (let k = 0; k < 9; k++) frame();
    const first = tyres["voices"][0]!;
    expect(delayed(first.mix.gain).sets, "steady: no dip").toHaveLength(0);
    cars[0]!.group.position.x += 40;
    frame();
    const at = first.position;
    const aimed = delayed(first.delay.delayTime);
    expect(aimed.ramps, "no ramp: a glide would bend the pitch by a third").toHaveLength(0);
    expect(aimed.sets.at(-1)![0], "the delay at its new distance").toBeCloseTo(Math.hypot(at.x, at.y, at.z) / SPEED_OF_SOUND, 9);
    expect(delayed(first.mix.gain).sets, "one dip, to a tenth").toEqual([[0.1, 0]]);
  });

  it("when a quiet car holds a voice and a car twice as loud lays marks while the other voices are held, then the loud car takes it after the handover", () => {
    const cars = [carAt(0), carAt(8), carAt(9), carAt(10)];
    const context = fakeContext();
    const tyres = new TyreSound(context, node() as unknown as AudioNode, cars.length);
    const faint: Wheel[] = [{ surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 0 }, { surface: "asphalt", slip: 0.44 }, { surface: "asphalt", slip: 0.44 }];
    const run = (wheels: Wheels, seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 30) tyres.frame(1 / 30, cars, cars[0]!, false, LISTENER_AT as unknown as THREE.Camera, wheels, true);
    };
    run(wheelsOf([ASPHALT, faint, faint, ASPHALT]), 0.5);
    expect([voice(tyres, 1).car, voice(tyres, 2).car].sort(), "the faint cars hold both voices").toEqual([1, 2]);
    run(wheelsOf([ASPHALT, faint, faint, SHOVED]), 0.5);
    expect([1, 2].filter((v) => voice(tyres, v).car === 3).length, "exactly one voice holds the loud car: two never fade to it in the same handover").toBe(1);
  });

  it("when the wheel state is not these cars' (a replay's cars), then nothing sounds", () => {
    const tyres = heardBy([carAt(0), carAt(8)], wheelsOf([SHOVED, SHOVED]), false, LISTENER_AT, false);
    expect(squeals(tyres)).toEqual([0, 0, 0]);
  });
});

/** Voice 0 after one tick at each presented-time rate in turn (a sliding focus car, two wheels on asphalt and two on gravel): each noise loop's playback rate over its own, and its squeal, scrub and wobble pitches (Hz). */
function heardAtRates(...rates: number[]) {
  const cars = [carAt(0, 20)];
  const context = fakeContext();
  const tyres = new TyreSound(context, node() as unknown as AudioNode, 1);
  const sliding = (surface: Surface): Wheel => ({ surface, slip: 1, speed: 20 });
  const wheels = wheelsOf([[sliding("asphalt"), sliding("asphalt"), sliding("gravel"), sliding("gravel")]]);
  for (const rate of rates) tyres.frame(1, cars, cars[0]!, false, LISTENER_AT as unknown as THREE.Camera, wheels, true, rate);
  const v = tyres["voices"][0]!;
  return {
    loopRates: v["loops"].map((source) => aimedAt(source.playbackRate) / source.playbackRate.value),
    squealHz: aimedAt(v.band.frequency),
    scrubHz: aimedAt(v.scrubBand.frequency),
    wobbleHz: aimedAt(v["wobble"]!.frequency),
  };
}

/** How many landings the drive camera, the tyres and the contact feed each report of one jump at time rate `rate`: `airS` sim s falling at 8 m/s, then 0.05 sim s on the nose before the rear wheels are down. */
function landingsHeard(rate: number, airS: number): { camera: number; thuds: number; feed: number } {
  const heard = { camera: 0, thuds: 0, feed: 0 };
  const car = new DeformableCar(paint(), new THREE.Scene());
  const cars = [car];
  const wheels = wheelsOf([ASPHALT]);
  const camera = new THREE.PerspectiveCamera();
  const drive = new DriveCam();
  drive.land.rate = rate;
  const tyres = heardBy(cars, wheels);
  tyres["thud"] = () => void heard.thuds++;
  const feed = new AudioFeed({ hit: (event) => void (heard.feed += event.a === "rubber" ? 1 : 0), scrape: () => {} }, () => cars);
  const run = (simS: number, airborne: boolean, wheelsDown: number): void => {
    car.airborne = airborne;
    car.wheelsDown = wheelsDown;
    for (let f = 0; f < Math.round((simS * FRAME_HZ) / rate); f++) {
      drive.update(camera, car, "third", 1 / FRAME_HZ, 0, 0);
      if (drive.landFall > 0) heard.camera++;
      drive.landFall = 0;
      tyres.frame(1 / FRAME_HZ, cars, car, false, camera, wheels, true, rate);
      feed.frame(1 / FRAME_HZ, rate, null, 0, 0, 0);
    }
  };
  run(0.1, false, 15);
  car.velocity.y = -8;
  run(airS, true, 0);
  run(0.05, false, 3);
  run(0.1, false, 15);
  return heard;
}

describe("given one jump watched by the drive camera, the tyres and the contact feed", () => {
  const jumps = [
    { it: "when it is flown at normal speed, then each reports one landing", rate: 1, airS: 0.5, expectedLandings: 1 },
    { it: "when it is flown at a tenth of the speed, its rear wheels half a real second behind its nose, then each still reports one landing", rate: 0.1, airS: 0.5, expectedLandings: 1 },
    { it: "when it is a 0.1 s hop at a tenth of the speed, a real second long, then none reports a landing", rate: 0.1, airS: 0.1, expectedLandings: 0 },
  ] as const;
  for (const jump of jumps) {
    it(jump.it, () => {
      const heard = landingsHeard(jump.rate, jump.airS);
      expect(heard.camera, "the camera's landings").toBe(jump.expectedLandings);
      expect(heard.thuds, "the tyres' thuds").toBe(jump.expectedLandings);
      expect(heard.feed, "the contact feed's landings").toBe(jump.expectedLandings);
    });
  }
});

describe("given the game runs in slow time", () => {
  it("when the time rate is 0.5, then every tyre loop plays at half its speed and the squeal, the scrub and the wobble sit at half their pitch", () => {
    const normal = heardAtRates(1, 1);
    const slow = heardAtRates(1, 0.5);
    expect(firstMismatch(slow.loopRates, [0.5, 0.5, 0.5, 0.5]), "loop rates over their own").toBeUndefined();
    expect(slow.squealHz, "squeal band (Hz)").toBeCloseTo(normal.squealHz * 0.5, 6);
    expect(slow.scrubHz, "scrub band (Hz)").toBeCloseTo(normal.scrubHz * 0.5, 6);
    expect(slow.wobbleHz, "wobble (Hz)").toBeCloseTo(TYRE.wobbleHz * 0.5, 6);
  });

  it("when the game is nearly stopped, then the tyre loops stop at a quarter of their speed and no lower", () => {
    expect(firstMismatch(heardAtRates(0.02).loopRates, [0.25, 0.25, 0.25, 0.25])).toBeUndefined();
  });

  it("when slow time ends, then every tyre loop is back at its own speed", () => {
    expect(firstMismatch(heardAtRates(0.5, 1).loopRates, [1, 1, 1, 1])).toBeUndefined();
  });
});
