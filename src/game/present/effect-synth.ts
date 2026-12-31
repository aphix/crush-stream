import { BANK_RATE, finish, hash32, noiseBand, onePole, Rng, ringAt, thump } from "./hit-synth.ts";

type Render = (out: Float32Array, rng: Rng, rate: number) => void;

type Shot = {
  /** How long it lasts (s), and its peak (0-1) at full strength: a car hit at 5 m/s peaks at 0.34. */
  readonly seconds: number;
  readonly peak: number;
  /** It has nothing above 4 kHz: rendered at half the rate, half the bytes. */
  readonly isDull?: true;
  readonly render: Render;
};

/** Air pushed aside: noise in a band that rises and falls between `low` and `high` Hz, loudest two thirds of the way through. */
function swish(out: Float32Array, rate: number, rng: Rng, low: number, high: number): void {
  let above = 0;
  let below = 0;
  for (let i = 0; i < out.length; i++) {
    const swell = Math.sin(Math.PI * (i / out.length) ** 1.7) ** 2;
    const hz = low + (high - low) * swell;
    above += onePole(hz, rate) * (rng.next() * 2 - 1 - above);
    below += onePole(hz / 3, rate) * (above - below);
    out[i] = (above - below) * swell;
  }
}

/** The one-shots of what people do in the city. A new one is a new row here. */
const CITY_SHOTS = {
  /** A golf club meets its ball: a dry strike, over in 10 ms, and the head's short bright ring. */
  clubStrike: {
    seconds: 0.25,
    peak: 0.34,
    render: (out, rng, rate) => {
      noiseBand(out, rate, 0, 0.01, 900, 6500, 1, 0.002, rng, 0);
      ringAt(out, rate, 0, rng.log(850, 950), 1, 0.0022);
      const head = Math.floor(0.002 * rate);
      ringAt(out, rate, head, rng.log(3300, 3500), 0.42, 0.06);
      ringAt(out, rate, head, rng.log(4700, 5000), 0.26, 0.045);
      ringAt(out, rate, head, rng.log(7000, 7400), 0.12, 0.025);
    },
  },
  /** A golf ball on something hard: a dry click. */
  tock: {
    seconds: 0.08,
    peak: 0.2,
    render: (out, rng, rate) => {
      noiseBand(out, rate, 0, 0.02, 1000, 5000, 0.5, 0.001, rng, 0);
      ringAt(out, rate, 0, rng.log(1550, 1750), 1, 0.006);
      ringAt(out, rate, 0, rng.log(2800, 3100), 0.6, 0.004);
    },
  },
  /** A glass or a bottle put on something hard: high, clear, a little out of tune with itself. */
  clink: {
    seconds: 0.2,
    peak: 0.16,
    render: (out, rng, rate) => {
      noiseBand(out, rate, 0, 0.01, 3000, 9000, 0.5, 0.0015, rng, 0);
      ringAt(out, rate, 0, rng.log(2700, 2900), 1, 0.035);
      ringAt(out, rate, 0, rng.log(5100, 5500), 0.7, 0.025);
      ringAt(out, rate, 0, rng.log(8000, 8600), 0.35, 0.012);
      thump(out, rate, 0, 420, 320, 0.02, 0.012, 0.35);
    },
  },
  /** A mouthful out of a cup: air drawn over it, and the swallow. */
  sip: {
    seconds: 0.4,
    peak: 0.06,
    isDull: true,
    render: (out, rng, rate) => {
      swish(out.subarray(0, Math.floor(0.22 * rate)), rate, rng, 1200, 3600);
      thump(out, rate, 0.3, 190, 120, 0.03, 0.02, 0.35);
    },
  },
  /** A bite: a few small crunches. */
  bite: {
    seconds: 0.3,
    peak: 0.07,
    isDull: true,
    render: (out, rng, rate) => {
      for (let crunch = 0; crunch < 7; crunch++) noiseBand(out, rate, 0.03 * crunch + 0.02 * rng.next(), 0.04, 500, 3500, 1 - 0.1 * crunch, 0.008, rng, 0);
    },
  },
  /** A golf ball drops into a cup and rattles to rest in it. */
  cup: {
    seconds: 0.4,
    peak: 0.14,
    isDull: true,
    render: (out, rng, rate) => {
      let at = 0;
      for (let knock = 0; knock < 5; knock++) {
        const amp = 0.62 ** knock;
        noiseBand(out, rate, at, 0.02, 800, 4000, 0.6 * amp, 0.002, rng, 0);
        ringAt(out, rate, Math.floor(at * rate), rng.log(620, 700), amp, 0.022);
        ringAt(out, rate, Math.floor(at * rate), rng.log(1500, 1700), 0.5 * amp, 0.012);
        at += 0.1 * 0.72 ** knock;
      }
    },
  },
  /** A door's handle turned: the latch out of its plate, and back. */
  latch: {
    seconds: 0.16,
    peak: 0.12,
    render: (out, rng, rate) => {
      for (const [at, amp] of [[0, 0.7], [0.075, 1]] as const) {
        noiseBand(out, rate, at, 0.03, 900, 4500, amp, 0.0025, rng, 0);
        ringAt(out, rate, Math.floor(at * rate), rng.log(1700, 2000), 0.5 * amp, 0.007);
        ringAt(out, rate, Math.floor(at * rate), rng.log(480, 560), 0.4 * amp, 0.012);
      }
    },
  },
  /** A house door falls shut: the leaf's low wooden knock, then its latch. */
  doorShut: {
    seconds: 0.3,
    peak: 0.24,
    isDull: true,
    render: (out, rng, rate) => {
      thump(out, rate, 0, 150, 95, 0.03, 0.05, 1);
      ringAt(out, rate, 0, rng.log(230, 270), 0.5, 0.04);
      noiseBand(out, rate, 0, 0.06, 200, 1200, 0.5, 0.012, rng, 0);
      noiseBand(out, rate, 0.03, 0.03, 900, 3500, 0.4, 0.0025, rng, 0);
    },
  },
  /** One handcuff closed: the ratchet's teeth, faster and faster, and the last. */
  cuff: {
    seconds: 0.22,
    peak: 0.15,
    render: (out, rng, rate) => {
      let at = 0;
      for (let tooth = 0; tooth < 8; tooth++) {
        const amp = tooth === 7 ? 1 : 0.45 + 0.03 * tooth;
        noiseBand(out, rate, at, 0.008, 2500, 8000, amp, 0.0012, rng, 0);
        ringAt(out, rate, Math.floor(at * rate), rng.log(3600, 4200), 0.6 * amp, tooth === 7 ? 0.02 : 0.004);
        at += 0.026 - 0.0018 * tooth;
      }
    },
  },
  /** A police radio: the squelch opens, somebody says something nobody can make out, it shuts. */
  radio: {
    seconds: 1.5,
    peak: 0.11,
    isDull: true,
    render: (out, rng, rate) => {
      noiseBand(out, rate, 0, 1.45, 900, 2800, 0.05, 10, rng, 0);
      noiseBand(out, rate, 0, 0.05, 900, 3500, 0.5, 0.02, rng, 0);
      for (let at = 0.12; at < 1.2; ) {
        const length = 0.08 + 0.1 * rng.next();
        stickSlip(out, rate, rng, at, length, 125 + 30 * rng.next(), [rng.log(500, 850), rng.log(1200, 2200)], 0.8);
        at += length + 0.02 + (rng.next() < 0.25 ? 0.12 : 0);
      }
      noiseBand(out, rate, 1.38, 0.08, 900, 3500, 0.6, 0.025, rng, 0);
    },
  },
  /** A club or a bat through the air: at its loudest 0.2 s in. */
  whoosh: { seconds: 0.3, peak: 0.13, isDull: true, render: (out, rng, rate) => swish(out, rate, rng, 250, 1500) },
  /** Something small and hard, or a flat hand, on somebody: a slap with little under it. */
  smack: {
    seconds: 0.12,
    peak: 0.32,
    render: (out, rng, rate) => {
      noiseBand(out, rate, 0, 0.05, 700, 3500, 1, 0.005, rng, 0);
      noiseBand(out, rate, 0, 0.1, 200, 900, 0.5, 0.015, rng, 0);
      thump(out, rate, 0, 220, 140, 0.02, 0.02, 0.7);
    },
  },
} as const satisfies Record<string, Shot>;
const CITY_SHOT_ROWS: readonly Shot[] = Object.values(CITY_SHOTS);

/** The one-shots of the cars' effects: sparks, scratch strokes, dents and crush, part snaps, bodies on a surface, suspension and hinges. */
const CAR_EFFECT = { spark: 0, scratch: 1, bend: 2, snap: 3, thudHard: 4, thudLoose: 5, thudSoft: 6, squeak: 7, rattle: 8, knock: 9, creak: 10, dink: 11 } as const;
const CAR_EFFECTS = Object.keys(CAR_EFFECT).length;
/** Every one-shot the game asks for by name: the cars' and, after them, the city's (`CITY_SHOTS`). */
// The cast holds: Object.keys lists exactly the table's keys.
export const EFFECT = { ...CAR_EFFECT, ...(Object.fromEntries(Object.keys(CITY_SHOTS).map((name, at) => [name, CAR_EFFECTS + at])) as { readonly [K in keyof typeof CITY_SHOTS]: number }) };
export const EFFECT_KINDS = CAR_EFFECTS + CITY_SHOT_ROWS.length;

/** Seconds each kind lasts. */
const SECONDS: readonly number[] = [0.08, 0.15, 0.35, 0.2, 0.25, 0.25, 0.25, 0.22, 0.25, 0.2, 0.35, 0.25, ...CITY_SHOT_ROWS.map(({ seconds }) => seconds)];

/** The kinds with nothing above 5 kHz are rendered at half the bank's rate: the bank holds a fixed memory, and half the rate is half the bytes. */
const DULL: readonly boolean[] = [false, false, true, false, true, true, true, false, true, true, true, false, ...CITY_SHOT_ROWS.map(({ isDull }) => isDull === true)];

/** Peak (0-1) of each kind at full strength: a hit at 25 m/s peaks at 0.9, so suspension and hinge sounds, and the bump stop's knock, sit under the lightest hit's. */
export const EFFECT_PEAK: readonly number[] = [0.35, 0.3, 0.45, 0.6, 0.5, 0.5, 0.45, 0.12, 0.14, 0.22, 0.1, 0.16, ...CITY_SHOT_ROWS.map(({ peak }) => peak)];

/** Sample rate of a kind's buffer. */
export function effectRate(kind: number): number {
  return DULL[kind] === true ? BANK_RATE / 2 : BANK_RATE;
}

/** Samples of a kind's buffer at `effectRate`. */
export function effectSamples(kind: number): number {
  return Math.round(SECONDS[kind]! * effectRate(kind));
}

/** The delay (s) of a spark's second, higher ping: a shower is two or three ticks, not one. */
const SPARK_ECHO_S = 0.015;

const spark: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.08, 3000, 9000, 1, 0.012, rng, 0);
  ringAt(out, rate, 0, rng.log(4000, 5000), 0.5, 0.01);
  ringAt(out, rate, Math.floor(SPARK_ECHO_S * rate), rng.log(5500, 7000), 0.35, 0.008);
};

/** Slip period wander (share of the period each way): a real stick-slip is irregular, a regular one reads as a buzz. */
const SLIP_WANDER = 0.18;
/** Decay (s) of the resonance each slip excites: a few ms, so the slips stay separate pulses. */
const SLIP_RING_TAU = 0.0025;
/** Share of each slip's strength given to the sawtooth the stick phase builds (the body under the resonances). */
const SLIP_SAW = 0.3;

/**
 * Friction that sticks and slips from `t0` for `dur` s: a pulse train at about `hz` (wandering and gliding up and down), each slip ringing the structure's `resonances` (Hz, strongest first) and ending a sawtooth ramp.
 * Its energy sits on many harmonics of the slip rate, as a creaking spring or bushing does, not on one swept tone.
 */
function stickSlip(out: Float32Array, rate: number, rng: Rng, t0: number, dur: number, hz: number, resonances: readonly number[], amp: number): void {
  const end = Math.min(out.length, Math.floor((t0 + dur) * rate));
  let at = Math.floor(t0 * rate);
  while (at < end) {
    const u = (at / rate - t0) / dur;
    const swell = Math.sin(Math.PI * u);
    const period = Math.max(2, Math.round(rate / (hz * (1 + 0.2 * swell) * (1 + SLIP_WANDER * (2 * rng.next() - 1)))));
    const strength = amp * swell * (0.6 + 0.4 * rng.next());
    for (let r = 0; r < resonances.length; r++) ringAt(out, rate, at, resonances[r]! * (1 + 0.03 * (rng.next() - 0.5)), strength / (1 + r), SLIP_RING_TAU);
    for (let i = 0; i < period && at + i < end; i++) out[at + i] += strength * SLIP_SAW * (i / period - 0.5);
    at += period;
  }
}

const scratch: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.15, 1200, 3800, 1, 0.07, rng, 0.6);
  stickSlip(out, rate, rng, 0, 0.12, rng.log(350, 600), [rng.log(2400, 3000), rng.log(1500, 1900)], 0.35);
};

const bend: Render = (out, rng, rate) => {
  for (let k = 0; k < 6; k++) {
    const at = Math.floor((k * 0.05 + 0.01 * rng.next()) * rate);
    ringAt(out, rate, at, 300 + 80 * k + 80 * rng.next(), 0.5 + 0.5 * rng.next(), 0.02);
    noiseBand(out, rate, at / rate, 0.04, 400, 1500, 0.25, 0.015, rng, 0);
  }
  thump(out, rate, 0, 150, 90, 0.08, 0.08, 0.3);
};

const snap: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.1, 800, 5000, 1, 0.006, rng, 0);
  ringAt(out, rate, 0, rng.log(1000, 1300), 0.6, 0.03);
  ringAt(out, rate, 0, rng.log(2200, 2600), 0.4, 0.02);
  thump(out, rate, 0, 180, 110, 0.03, 0.05, 0.4);
};

/** A body on a surface: a low thump and a band of body noise held between 60 and 500 Hz (the rest a faint upper click, as a recorded body's), brighter on paving and duller on grass. */
function thud(body: readonly [number, number], noise: number, ring: number, click: number): Render {
  return (out, rng, rate) => {
    thump(out, rate, 0, 130, 75, 0.03, 0.05, 1);
    noiseBand(out, rate, 0, 0.22, body[0], body[1], noise, 0.04, rng, 0);
    noiseBand(out, rate, 0, 0.05, 500, 1600, click, 0.01, rng, 0);
    if (ring > 0) ringAt(out, rate, 0, rng.log(200, 280), ring, 0.05);
  };
}

const squeak: Render = (out, rng, rate) => {
  stickSlip(out, rate, rng, 0, 0.2, rng.log(180, 280), [rng.log(2100, 2500), rng.log(3300, 3800), rng.log(1100, 1400)], 1);
  noiseBand(out, rate, 0, 0.22, 2000, 5000, 0.08, 0.12, rng, 0.5);
};

const rattle: Render = (out, rng, rate) => {
  for (let k = 0; k < 4; k++) {
    const at = Math.floor((0.02 + k * 0.055 + 0.02 * rng.next()) * rate);
    noiseBand(out, rate, at / rate, 0.03, 300, 1800, 0.6 + 0.4 * rng.next(), 0.008, rng, 0);
    ringAt(out, rate, at, rng.log(220, 700), 0.5, 0.012);
  }
};

const knock: Render = (out, rng, rate) => {
  thump(out, rate, 0, 120, 70, 0.04, 0.05, 1);
  noiseBand(out, rate, 0, 0.05, 200, 900, 0.5, 0.01, rng, 0);
  ringAt(out, rate, 0, rng.log(300, 380), 0.4, 0.04);
};

const creak: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.35, 800, 2500, 0.15, 0.2, rng, 0.8);
  for (let k = 0; k < 7; k++) {
    const at = Math.floor((0.02 + k * 0.045 + 0.02 * rng.next()) * rate);
    ringAt(out, rate, at, 600 + 100 * k + 100 * rng.next(), 0.4 + 0.6 * rng.next(), 0.012);
  }
};

const dink: Render = (out, rng, rate) => {
  noiseBand(out, rate, 0, 0.02, 2000, 6000, 0.6, 0.003, rng, 0);
  ringAt(out, rate, 0, rng.log(2300, 2600), 1, 0.06);
  ringAt(out, rate, 0, rng.log(3500, 3900), 0.6, 0.04);
  ringAt(out, rate, 0, rng.log(1400, 1600), 0.5, 0.08);
};

const RENDER: readonly Render[] = [spark, scratch, bend, snap, thud([120, 480], 0.5, 0.3, 0.5), thud([90, 360], 0.5, 0, 0.3), thud([80, 260], 0.4, 0, 0.18), squeak, rattle, knock, creak, dink, ...CITY_SHOT_ROWS.map(({ render }) => render)];

/** Renders effect `kind` into `out` (`effectSamples(kind)` long, zeroed, at `effectRate(kind)`), peak 1. */
export function renderEffect(kind: number, out: Float32Array): void {
  RENDER[kind]!(out, new Rng(hash32(0xe5fec7, kind + 1)), effectRate(kind));
  finish(out, effectRate(kind), 1, 0);
}
