import { describe, expect, it } from "vitest";
import type { DeformableCar } from "../vehicle/car.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { C_SURF, HIT_SIZE } from "../world/surfaces.ts";
import { SCRUB, TYRE } from "./audio-mix.ts";
import { TyreSound } from "./tyre-sound.ts";

/** An AudioParam that keeps the last level it was aimed at. */
function param(value = 0) {
  return {
    value,
    target: value,
    setTargetAtTime(to: number) {
      this.target = to;
    },
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
}

const node = () => ({ connect: (next: unknown) => next, start() {}, stop() {} });

/** As much of an AudioContext as the tyre voices build on. */
function fakeContext(): AudioContext {
  const context = {
    sampleRate: 48000,
    currentTime: 0,
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), buffer: null, loop: false, playbackRate: param(1) }),
    createGain: () => ({ ...node(), gain: param(1) }),
    createBiquadFilter: () => ({ ...node(), type: "", frequency: param(), Q: param(), detune: param() }),
    createOscillator: () => ({ ...node(), frequency: param() }),
  };
  return context as unknown as AudioContext;
}

/** A car in a full slide at 30 m/s, each wheel standing on the surface named for it (null: that wheel is in the air). */
function sliding(surfaces: readonly ((typeof SURFACE_IDS)[number] | null)[]): DeformableCar {
  const wheelHit = new Float64Array(4 * HIT_SIZE);
  let wheelsDown = 0;
  for (let wheel = 0; wheel < 4; wheel++) {
    const surface = surfaces[wheel]!;
    if (surface === null) continue;
    wheelsDown |= 1 << wheel;
    wheelHit[wheel * HIT_SIZE + C_SURF] = SURFACE_IDS.indexOf(surface);
  }
  return { drive: { slide: 1, lock: 0, spin: 0 }, velocity: { x: 30, y: 0, z: 0 }, airborne: false, wheelsDown, wheelHit } as unknown as DeformableCar;
}

/** The squeal's and the scrub's gains and the scrub's band (Hz), as the voices were last aimed after a tick with `car`. */
function heard(car: DeformableCar): { squeal: number; scrub: number; scrubHz: number } {
  const tyres = new TyreSound(fakeContext(), node() as unknown as AudioNode);
  tyres.frame(1, car);
  const aimed = (name: "squeal" | "scrub"): number => (tyres[name].gain as unknown as { target: number }).target;
  return { squeal: aimed("squeal"), scrub: aimed("scrub"), scrubHz: (tyres["scrubBand"].frequency as unknown as { target: number }).target };
}

describe("given the focus car in a full slide at speed", () => {
  it("when all four wheels are on asphalt, then it squeals at full level", () => {
    expect(heard(sliding(["asphalt", "asphalt", "asphalt", "asphalt"])).squeal).toBeCloseTo(TYRE.squealGain, 9);
  });

  it("when all four wheels are on grass, then nothing squeals and the scrub sounds in the grass's band", () => {
    const on = heard(sliding(["grass", "grass", "grass", "grass"]));
    expect(on.squeal, "squeal").toBe(0);
    expect(on.scrub, "scrub").toBeCloseTo(SCRUB.gain * SCRUB.level.grass!, 9);
    expect(on.scrubHz, "the scrub's band (Hz)").toBe(SCRUB.hz.grass);
  });

  it("when the left wheels are on asphalt and the right on gravel, then it squeals at half level over a scrub in the gravel's band", () => {
    const on = heard(sliding(["asphalt", "gravel", "asphalt", "gravel"]));
    expect(on.squeal, "squeal").toBeCloseTo(TYRE.squealGain / 2, 9);
    expect(on.scrub, "scrub").toBeGreaterThan(0);
    expect(on.scrubHz, "the scrub's band (Hz)").toBe(SCRUB.hz.gravel);
  });

  it("when only one wheel is down and it is on dirt, then the wheels in the air are not read as a road: nothing squeals", () => {
    expect(heard(sliding([null, null, "dirt", null])).squeal).toBe(0);
  });
});
