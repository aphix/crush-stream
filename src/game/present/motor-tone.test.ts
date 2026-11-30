import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { REV_IDLE, VEHICLE_CLASS_IDS, type VehicleClassId } from "../vehicle/vehicle-classes.ts";
import { accelLoad, channelGains, cylinderCount, firingHz, KERNEL_CFG, MOTOR_OUTPUT_GAIN, MOTOR_SOUND_CREDIT, motorLoad, motorRev, motorRpm, toneMessage, toneMessages } from "./motor-tone.ts";

const EPS = 1e-9;
const SAMPLE_RATE = 48000;
const SEDAN: VehicleClassId = "sedan";

describe("given each vehicle class's engine", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    const idleRpm = motorRpm(cls, REV_IDLE, 1);
    const redlineRpm = motorRpm(cls, 1, 1);
    it(`when ${cls} idles, then its rpm is above zero and under its redline`, () => {
      expect(idleRpm > 0 && idleRpm < redlineRpm).toBeTruthy();
    });
    it(`when ${cls} is in slow-mo at the pitch floor, then its redline drops to a quarter`, () => {
      expect(Math.abs(motorRpm(cls, 1, 0.032) - 0.25 * redlineRpm)).toBeLessThan(EPS);
    });
    it(`when ${cls} is in slow-mo below the floor, then the pitch stops at the floor`, () => {
      expect(motorRpm(cls, 1, 0)).toBe(motorRpm(cls, 1, 0.25));
    });
  }
  const pitch = [
    { cls: "sedan", idle: 850, redline: 6800 },
    { cls: "police", idle: 800, redline: 7000 },
    { cls: "muscle", idle: 700, redline: 6200 },
    { cls: "truck", idle: 650, redline: 5000 },
    { cls: "monster", idle: 600, redline: 5500 },
  ] as const;
  for (const c of pitch) {
    it(`when ${c.cls} sits at the idle and the redline of the gauge, then the rpm is ${c.idle} and ${c.redline}`, () => {
      expect(Math.abs(motorRpm(c.cls, REV_IDLE, 1) - c.idle)).toBeLessThan(EPS);
      expect(Math.abs(motorRpm(c.cls, 1, 1) - c.redline)).toBeLessThan(EPS);
    });
  }
});

describe("given the revs the gas lifts", () => {
  const testCases = [
    { name: "a standing car under full gas", gauge: REV_IDLE, load: 1, expected: REV_IDLE + 0.35 },
    { name: "a fast car with no gas", gauge: 0.9, load: 0, expected: 0.9 },
    { name: "a standing car with no gas", gauge: REV_IDLE, load: 0, expected: REV_IDLE },
  ];
  for (const c of testCases) {
    it(`when ${c.name}, then the revs are ${c.expected}`, () => {
      expect(Math.abs(motorRev(c.gauge, c.load) - c.expected)).toBeLessThan(EPS);
    });
  }
});

describe("given the engine load", () => {
  const testCases = [
    { name: "no pedal and no acceleration", throttle: 0, boost: 0, accel: 0, expected: 0 },
    { name: "full reverse", throttle: -1, boost: 0, accel: 0, expected: 1 },
    { name: "full boost thrust with a lifted pedal", throttle: 0, boost: 1, accel: 0, expected: 1 },
    { name: "half the pedal", throttle: 0.5, boost: 0, accel: 0.2, expected: 0.5 },
    { name: "no pedal but 4 m/s gained in 1 s (a netplay client's car)", throttle: 0, boost: 0, accel: accelLoad(4, 0, 1), expected: 1 },
    { name: "no pedal but 2 m/s gained in 1 s", throttle: 0, boost: 0, accel: accelLoad(2, 0, 1), expected: 0.5 },
    { name: "no pedal and slowing down", throttle: 0, boost: 0, accel: accelLoad(0, 4, 1), expected: 0 },
  ];
  for (const c of testCases) {
    it(`when ${c.name}, then the load is ${c.expected}`, () => {
      expect(Math.abs(motorLoad(c.throttle, c.boost, c.accel) - c.expected)).toBeLessThan(EPS);
    });
  }
});

const cfgOf = (cls: VehicleClassId, sampleRate = 44100): number[] => toneMessage(cls, sampleRate).cfg;

describe("given the channel levels ahead of the output gain (the demo's 100% each, tilted per class)", () => {
  const out = new Float64Array(3);
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when ${cls} is tuned, then every channel is audible and no louder than 6 (the class's level anchors its redline on the shipped voice, and the output gain scales the sum)`, () => {
      channelGains(out, cls);
      for (const level of out) expect(level > 0 && level <= 6).toBeTruthy();
    });
  }
  it("when the output gain is set, then it is at most the demo's own 10% default (the summed channels swing to +-7: nothing clips them)", () => {
    expect(MOTOR_OUTPUT_GAIN > 0 && MOTOR_OUTPUT_GAIN <= 0.1).toBeTruthy();
  });
});

describe("given the engines of the classes", () => {
  const layouts = [
    { cls: "sedan", cylinders: 4, banks: 1 },
    { cls: "hatch", cylinders: 4, banks: 1 },
    { cls: "police", cylinders: 8, banks: 2 },
    { cls: "muscle", cylinders: 8, banks: 2 },
    { cls: "truck", cylinders: 8, banks: 2 },
    { cls: "monster", cylinders: 8, banks: 2 },
    { cls: "suv", cylinders: 6, banks: 2 },
  ] as const;
  for (const c of layouts) {
    it(`when ${c.cls} is tuned, then it is a ${c.cylinders}-cylinder engine on ${c.banks} collector${c.banks > 1 ? "s" : ""}`, () => {
      const cfg = cfgOf(c.cls);
      expect(cylinderCount(c.cls)).toBe(c.cylinders);
      expect(cfg[KERNEL_CFG.cylinders]).toBe(c.cylinders);
      expect(cfg[KERNEL_CFG.banks]).toBe(c.banks);
    });
    it(`when ${c.cls} runs at 3000 rpm, then it fires ${c.cylinders} x rpm / 120 times a second`, () => {
      expect(firingHz(c.cls, 3000)).toBe((c.cylinders * 3000) / 120);
    });
  }
  it("when a V8 and an inline four run at the same rpm, then the V8 fires twice as often", () => {
    expect(firingHz("muscle", 4000) / firingHz("sedan", 4000)).toBe(2);
  });
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when ${cls} is tuned, then its cylinders fire in a different slot of the cycle each, and every cylinder sits on a bank that exists`, () => {
      const cfg = cfgOf(cls);
      const n = cfg[KERNEL_CFG.cylinders]!;
      const times = Array.from({ length: n }, (_, k) => cfg[KERNEL_CFG.fire + k]!);
      expect(new Set(times).size, "distinct firing times").toBe(n);
      for (const t of times) expect(t >= 0 && t < 1, `firing time ${t}`).toBeTruthy();
      for (let k = 0; k < n; k++) expect(cfg[KERNEL_CFG.bank + k]!, `bank of cylinder ${k}`).toBeLessThan(cfg[KERNEL_CFG.banks]!);
    });
  }
  it("when the cross-plane V8 is tuned, then its banks fire L R R L R L L R: a bank fires twice running, so its pulses are uneven", () => {
    const cfg = cfgOf("muscle");
    const banks = Array.from({ length: 8 }, (_, k) => cfg[KERNEL_CFG.bank + k]!);
    expect(banks.join("")).toBe("01101001");
  });
  it("when the inline four is tuned, then its pulses are evenly spaced", () => {
    const cfg = cfgOf("sedan");
    const times = Array.from({ length: 4 }, (_, k) => cfg[KERNEL_CFG.fire + k]!);
    for (let i = 0; i < 4; i++) expect((times[(i + 1) % 4]! - times[i]! + 1) % 1, `gap after cylinder ${i}`).toBeCloseTo(0.25, 6);
  });
});

describe("given the class tweaks", () => {
  const sedan = cfgOf(SEDAN);
  for (const cls of VEHICLE_CLASS_IDS) {
    if (cls === SEDAN) continue;
    it(`when ${cls} is compared with the sedan, then at least two of cylinders, idle, redline and straight pipe differ`, () => {
      const cfg = cfgOf(cls);
      const differs = [
        cfg[KERNEL_CFG.cylinders] !== sedan[KERNEL_CFG.cylinders],
        motorRpm(cls, REV_IDLE, 1) !== motorRpm(SEDAN, REV_IDLE, 1),
        motorRpm(cls, 1, 1) !== motorRpm(SEDAN, 1, 1),
        cfg[KERNEL_CFG.pipe] !== sedan[KERNEL_CFG.pipe],
      ];
      expect(differs.filter(Boolean).length).toBeGreaterThanOrEqual(2);
    });
  }
});

describe("given the class table against the demo's defaults (waveguides 100, straight pipe 128, outlet 5, ignition 0.016, action 0.1)", () => {
  const testCases = [
    { cls: "sedan", intake: 90, exhaust: 90, straightPipe: 109, outlet: 4, ignition: 0.0144, action: 0.09 },
    { cls: "police", intake: 95, exhaust: 100, straightPipe: 134, outlet: 5, ignition: 0.0152, action: 0.1 },
    { cls: "muscle", intake: 105, exhaust: 110, straightPipe: 154, outlet: 6, ignition: 0.0176, action: 0.11 },
    { cls: "truck", intake: 120, exhaust: 125, straightPipe: 192, outlet: 8, ignition: 0.02, action: 0.085 },
    { cls: "monster", intake: 130, exhaust: 140, straightPipe: 230, outlet: 10, ignition: 0.0224, action: 0.12 },
  ] as const;
  for (const c of testCases) {
    it(`when ${c.cls} is built at 44.1 kHz, then each part is the demo's value times its class factor`, () => {
      const cfg = cfgOf(c.cls);
      expect(cfg[KERNEL_CFG.intake]).toBe(c.intake);
      expect(cfg[KERNEL_CFG.exhaust]).toBe(c.exhaust);
      expect(cfg[KERNEL_CFG.pipe]).toBe(c.straightPipe);
      expect(cfg[KERNEL_CFG.outlet]).toBe(c.outlet);
      expect(Math.abs(cfg[KERNEL_CFG.ignition]! - c.ignition)).toBeLessThan(EPS);
      expect(Math.abs(cfg[KERNEL_CFG.action]! - c.action)).toBeLessThan(EPS);
    });
  }
});

describe("given the classes ordered light to deep", () => {
  const order = ["sedan", "police", "muscle", "truck", "monster"] as const;
  for (let i = 1; i < order.length; i++) {
    it(`when ${order[i]} is compared with ${order[i - 1]}, then its exhaust, straight pipe and ignition are no shorter`, () => {
      const [lighter, deeper] = [cfgOf(order[i - 1]!), cfgOf(order[i]!)];
      for (const key of ["exhaust", "pipe", "ignition"] as const) expect(deeper[KERNEL_CFG[key]]!).toBeGreaterThanOrEqual(lighter[KERNEL_CFG[key]]!);
    });
  }
});

describe("given the kernel tuning of each class at 48 kHz and 96 kHz", () => {
  for (const [cls, rate] of VEHICLE_CLASS_IDS.flatMap((cls) => [SAMPLE_RATE, 96000].map((rate) => [cls, rate] as const))) {
    const cfg = cfgOf(cls, rate);
    it(`when ${cls} is built, then at ${rate} Hz the cylinders are 1-8 and the pipes fit the kernel's delay lines (nothing is clamped)`, () => {
      expect(cfg.length).toBe(KERNEL_CFG.length);
      expect(cfg[KERNEL_CFG.cylinders]! >= 1 && cfg[KERNEL_CFG.cylinders]! <= 8 && Number.isInteger(cfg[KERNEL_CFG.cylinders])).toBeTruthy();
      for (const key of ["intake", "exhaust", "extractor", "pipe", "pipeSecondBank"] as const) expect(Number.isInteger(cfg[KERNEL_CFG[key]]) && cfg[KERNEL_CFG[key]]! >= 1 && cfg[KERNEL_CFG[key]]! <= 1024, key).toBeTruthy();
      expect(cfg[KERNEL_CFG.outlet]! >= 1 && cfg[KERNEL_CFG.outlet]! <= 128).toBeTruthy();
      const elements = cfg[KERNEL_CFG.mufflerCount]!;
      expect(elements >= 1 && elements <= 6).toBeTruthy();
      for (let m = 0; m < elements; m++) expect(cfg[KERNEL_CFG.mufflerLengths + m]! >= 1 && cfg[KERNEL_CFG.mufflerLengths + m]! <= 128).toBeTruthy();
    });
    it(`when ${cls} is built, then at ${rate} Hz the ignition is 0.01-0.5, the action 0-0.2 and the reflection factors 0-1`, () => {
      expect(cfg[KERNEL_CFG.ignition]! >= 0.01 && cfg[KERNEL_CFG.ignition]! <= 0.5).toBeTruthy();
      expect(cfg[KERNEL_CFG.action]! >= 0 && cfg[KERNEL_CFG.action]! <= 0.2).toBeTruthy();
      for (const key of ["intakeOpen", "intakeClosed", "exhaustOpen", "exhaustClosed", "pipeReflection", "outletReflection"] as const) expect(cfg[KERNEL_CFG[key]]! >= 0 && cfg[KERNEL_CFG[key]]! <= 1).toBeTruthy();
    });
  }
  it("when the sedan is built at 48 kHz, then its 90-sample waveguide (0.9 x the demo's 100) scales by 48000/44100 and rounds", () => {
    expect(cfgOf(SEDAN, 48000)[KERNEL_CFG.intake]).toBe(Math.round((90 * 48000) / 44100));
  });
  it("when a length would round to zero, then it stays at least one sample", () => {
    expect(cfgOf(SEDAN, 1000)[KERNEL_CFG.outlet]).toBe(1);
  });
  it("when every tuning message is prebuilt, then there is one per class in class order", () => {
    const all = toneMessages(SAMPLE_RATE);
    expect(all.length).toBe(VEHICLE_CLASS_IDS.length);
    for (const [c, cls] of VEHICLE_CLASS_IDS.entries()) expect(all[c]!.cfg.join()).toBe(cfgOf(cls, SAMPLE_RATE).join());
  });
});

/** The block's strike of each cylinder at `load`, as the kernel makes it (`kernels/engine/src/lib.rs`: 1 - body_imbalance - load x body_low, never under 0): the cylinders' own pattern, a lope at the cycle rate, and the load's low pattern. */
function strikeFactors(cfg: number[], load: number): number[] {
  const cylinders = cfg[KERNEL_CFG.cylinders]!;
  const order = cylinders === 8 ? 1 : 2;
  const first = Math.min(1, Math.max(0, cfg[KERNEL_CFG.bodyLowMix]!));
  return Array.from({ length: cylinders }, (_, k) => {
    const angle = (2 * Math.PI * k) / cylinders;
    const lope = cfg[KERNEL_CFG.bodyLope]! * 0.5 * (1 + Math.cos(order * angle + 1.1));
    const low = cfg[KERNEL_CFG.bodyLow]! * 0.5 * (1 + first * Math.cos(angle + 0.7) + (1 - first) * Math.cos(2 * angle + 1.9));
    return Math.max(0, 1 - lope - load * low);
  });
}

describe("given the block's strikes of each class", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when ${cls} is tuned, then at idle (no load) no healthy cylinder strikes the block under 0.6 of the strongest (a lope at the cycle rate is a dead cylinder's signature)`, () => {
      const strikes = strikeFactors(cfgOf(cls), 0);
      expect(Math.min(...strikes) / Math.max(...strikes), `${cls} weakest strike over the strongest at idle`).toBeGreaterThanOrEqual(0.6);
    });
    it(`when ${cls} is tuned, then at full load every healthy cylinder still strikes the block: the weakest over the strongest is above 0 (a cylinder at 0 would not be missed when it dies)`, () => {
      const strikes = strikeFactors(cfgOf(cls), 1);
      expect(Math.min(...strikes) / Math.max(...strikes), `${cls} weakest strike over the strongest at load 1`).toBeGreaterThan(0);
    });
  }
});

describe("given the outlet of each class", () => {
  for (const cls of VEHICLE_CLASS_IDS) {
    it(`when ${cls} is tuned, then its tailpipe loses its top end at about 2 kHz: the top end is held down by that low-pass, not by a narrower one that would take the exhaust's mids`, () => {
      expect(cfgOf(cls)[KERNEL_CFG.outletLowpassHz]).toBeGreaterThanOrEqual(1800);
      expect(cfgOf(cls)[KERNEL_CFG.outletLowpassHz]).toBeLessThanOrEqual(2200);
    });
  }
});

describe("given the engine sound's credit", () => {
  it("when the credit is compared with the vendored licence, then the licence carries its copyright notice and the MIT name", () => {
    const licence = readFileSync(new URL("../../../kernels/motor/LICENSE", import.meta.url), "utf8");
    expect(licence.includes(MOTOR_SOUND_CREDIT.notice)).toBeTruthy();
    expect(licence.includes("MIT")).toBeTruthy();
  });
});
