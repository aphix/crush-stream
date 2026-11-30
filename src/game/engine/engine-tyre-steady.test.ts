import type * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FINE_HZ } from "../kernel/constants.ts";
import { TYRE } from "../present/audio-mix.ts";
import { TyreSound } from "../present/tyre-sound.ts";
import { OnFootRig } from "./engine-onfoot.test-util.ts";

/** One call the fake context received on an AudioParam. */
type Call = { kind: string; to: number };

/** An AudioParam that keeps the last level it was aimed at, and logs what was aimed. */
function param(log: Call[], name: string, value = 0) {
  return {
    value,
    target: value,
    setTargetAtTime(to: number) {
      this.target = to;
      log.push({ kind: `${name}:target`, to });
    },
    setValueAtTime(to: number) {
      log.push({ kind: `${name}:set`, to });
    },
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
    linearRampToValueAtTime(to: number) {
      log.push({ kind: `${name}:ramp`, to });
    },
  };
}

const node = () => ({ connect: (next: unknown) => next, disconnect() {}, start() {}, stop() {} });

/** The level the fake param was last aimed at. */
function targetOf(aimed: AudioParam): number {
  const target: unknown = Reflect.get(aimed, "target");
  return typeof target === "number" ? target : NaN;
}

/** The tyre voices on a fake context, and the context's clock to move. */
function tyreVoices(carCount: number) {
  const log: Call[] = [];
  const context = {
    sampleRate: 48000,
    currentTime: 0,
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), buffer: null, loop: false, playbackRate: param(log, "rate", 1) }),
    createGain: () => ({ ...node(), gain: param(log, "gain", 1) }),
    createDelay: () => ({ ...node(), delayTime: param(log, "delay") }),
    createBiquadFilter: () => ({ ...node(), type: "", frequency: param(log, "freq"), Q: param(log, "q"), detune: param(log, "detune") }),
    createOscillator: () => ({ ...node(), frequency: param(log, "osc") }),
    createPanner: () => ({ ...node(), positionX: param(log, "px"), positionY: param(log, "py"), positionZ: param(log, "pz"), orientationX: param(log, "ox"), orientationY: param(log, "oy"), orientationZ: param(log, "oz") }),
  };
  const listener = { context, timeDelta: 0, getInput: () => node() };
  const tyres = new TyreSound(context as unknown as AudioContext, node() as unknown as AudioNode, listener as unknown as THREE.AudioListener, carCount);
  return { log, context, tyres };
}

/** Frame lengths (share of a 240 Hz frame): a display that does not hold its rate, so the 80 Hz slices land on uneven frames. */
const UNEVEN = [1, 0.8, 1.2, 0.9, 1.1, 1, 1.3, 0.7];
const FRAME = 1 / FINE_HZ;
/** The levels one voice tick aimed voice 0 at, with the car's state the tick read. */
type Tick = { at: number; squeal: number; road: number; scrub: number; speed: number; slip: number; ebrake: number };

let rig: OnFootRig;
beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=beef");
  rig.run(3);
  rig.engine["race"].adoptCar(0);
  rig.sit(0);
  rig.run(0.5);
}, 120000);
afterAll(() => rig.dispose());

/** Plays `seconds` of 240 Hz frames of uneven length with `held` keys down from each listed second on, feeding the tyre voices as the engine does; one entry per voice tick, and how many frames ran no sim slice. */
function drive(seconds: number, plan: readonly (readonly [number, readonly string[]])[]): { ticks: Tick[]; idle: number } {
  const engine = rig.engine;
  const { log, context, tyres } = tyreVoices(engine["live"]().length);
  const marks = engine["cine"].marks;
  const ticks: Tick[] = [];
  engine.audioOn = true;
  let t = 0;
  let idle = 0;
  let step = -1;
  for (let f = 0; t < seconds; f++) {
    const now = plan.filter((entry) => entry[0] <= t).length - 1;
    if (now !== step) {
      engine["keys"].clear();
      for (const key of plan[now]![1]) engine["keys"].add(key);
      step = now;
    }
    const dt = FRAME * UNEVEN[f % UNEVEN.length]!;
    engine.advance(dt, { frameDt: dt });
    t += dt;
    context.currentTime = t;
    if (engine.pace.stepped === 0) idle++;
    const cars = engine["live"]();
    const before = log.length;
    tyres.frame(dt, cars, engine["followedCar"](), false, engine["camera"], marks.wheels, marks.describes(cars), 1);
    let aimed = false;
    for (let i = before; i < log.length; i++) if (log[i]!.kind === "gain:target") aimed = true;
    if (!aimed) continue;
    const voice = tyres["voices"][0]!;
    const car = cars[Math.max(0, voice.car)]!;
    const slot = Math.max(0, voice.car) * 4;
    ticks.push({ at: t, squeal: targetOf(voice.squeal.gain), road: targetOf(voice.road.gain), scrub: targetOf(voice.scrub.gain), speed: car.speed, slip: Math.min(marks.wheels.slip[slot + 2]!, marks.wheels.slip[slot + 3]!), ebrake: car.drive.ebrakeK });
  }
  engine["keys"].clear();
  return { ticks, idle };
}

describe("given the player's car driven flat out in the open world on frames of 240 Hz that run no sim slice two times in three", () => {
  it("when the tyre voice is aimed at each tick, then its road roar never drops between ticks while the car is not slowing, and the frames did run without a slice", () => {
    const { ticks, idle } = drive(3, [[0, ["KeyW"]]]);
    expect(idle, "frames that ran no sim slice").toBeGreaterThan(100);
    expect(ticks.length, "voice ticks").toBeGreaterThan(80);
    let worst = 1;
    for (let i = 1; i < ticks.length; i++) {
      if (ticks[i]!.speed < ticks[i - 1]!.speed || ticks[i - 1]!.road < 1e-3) continue;
      worst = Math.min(worst, ticks[i]!.road / ticks[i - 1]!.road);
    }
    expect(worst, "the smallest road level against the tick before it").toBeGreaterThanOrEqual(0.98);
  });

  it("when the handbrake is pulled at speed with the wheel over, then the squeal is held at its full level on every tick the rear wheels slip, down to a walking pace", () => {
    const { ticks } = drive(6, [[0, ["KeyW"]], [3, ["KeyW", "KeyD", "Space"]]]);
    const slid = ticks.filter((tick) => tick.at > 3 && tick.ebrake >= 1 && tick.speed > 3 && tick.slip >= 0.99);
    expect(slid.length, "ticks of a held slide").toBeGreaterThan(10);
    let least = 1;
    for (const tick of slid) least = Math.min(least, tick.squeal / TYRE.squealGain);
    expect(least, "the squeal's lowest share of its full level while the rear wheels slip").toBeGreaterThanOrEqual(0.99);
  });
});
