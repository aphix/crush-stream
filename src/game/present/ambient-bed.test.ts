import { describe, expect, it, vi } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { AmbientBed } from "./ambient-bed.ts";
import { renderOffThread } from "./audio-render-remote.ts";
import { fakeAudio } from "./ambient-fake-context.test-util.ts";
import { bedLevels, LEVEL, LEVEL_COUNT, placeLayers, rainLevels, type AmbientPlace } from "./ambient-levels.ts";
import { Biquad, filtered, rngOf, seamlessLoop, whiteNoise } from "./ambient-dsp.ts";
import { LAYER, LAYERS, LOOP_RMS } from "./ambient-loops.ts";
import { EMITTERS, SHOT_RATE } from "./ambient-shots.ts";
import { layerLoop, measure, peakOf, RENDER_RATE, renderBed, rms, shotOf, writeRender } from "./ambient-render.test-util.ts";

const PLACES: readonly AmbientPlace[] = ["city", "track", "dirt", "arena", "openworld"];
const HOURS = [0, 6, 12, 18, 21] as const;
const LANE = "AudioAmbient";

function levelsAt(place: AmbientPlace, hour: number, speed = 0, indoors = false, cheer = 0, cabin = false): Float32Array {
  const out = new Float32Array(LEVEL_COUNT);
  bedLevels(place, hour, speed, indoors, cheer, out, cabin);
  return out;
}

describe("given every place and hour of the ambient bed", () => {
  for (const place of PLACES) {
    it(`when the ${place} bed is rendered at each hour, then it is audible and clips nowhere`, () => {
      for (const hour of HOURS) {
        const bed = renderBed(place, hour, 0, false, 8);
        expect(rms(bed.l), `${place} ${hour}h left rms`).toBeGreaterThan(0.004);
        expect(rms(bed.r), `${place} ${hour}h right rms`).toBeGreaterThan(0.004);
        expect(Math.max(peakOf(bed.l), peakOf(bed.r)), `${place} ${hour}h peak`).toBeLessThan(0.9);
      }
    });
  }

  it("when each place is rendered at noon and midnight for 20 s, then the renders are written for listening", () => {
    for (const place of PLACES) {
      for (const [name, hour] of [["noon", 12], ["midnight", 0]] as const) {
        const bed = renderBed(place, hour, 0, false, 20);
        writeRender(LANE, `${place}-${name}`, RENDER_RATE, bed.l, bed.r);
      }
    }
    const fast = renderBed("city", 12, 45, false, 20);
    writeRender(LANE, "city-noon-45ms", RENDER_RATE, fast.l, fast.r);
    const inside = renderBed("city", 12, 0, true, 20);
    writeRender(LANE, "city-noon-indoors", RENDER_RATE, inside.l, inside.r);
    const roar = renderBed("arena", 12, 0, false, 20, 1);
    writeRender(LANE, "arena-noon-cheer", RENDER_RATE, roar.l, roar.r);
    for (const kind of EMITTERS) writeRender(LANE, `shot-${kind}`, SHOT_RATE, shotOf(kind, 0));
    expect(rms(inside.l)).toBeGreaterThan(0);
  });
});

/** The wrap step of `loop` (last sample to first) against the loop's rms step. */
function seamSteps(loop: Float32Array): number {
  let steps = 0;
  for (let i = 1; i < loop.length; i++) steps += (loop[i]! - loop[i - 1]!) ** 2;
  return Math.abs(loop[0]! - loop[loop.length - 1]!) / Math.sqrt(steps / loop.length);
}

describe("given the loops of each layer", () => {
  for (const layer of ["rumble", "hum"] as const) {
    it(`when the ${layer} loop (smooth enough that a jump shows) wraps from its last sample to its first, then the step is within the loop's own steps`, () => {
      for (const ear of [0, 1] as const) expect(seamSteps(layerLoop(layer, ear)), `${layer} ear ${ear}: seam step in rms steps`).toBeLessThan(4);
    });
  }

  it("when a low-passed noise is looped with and without the crossfade, then the plain cut jumps by many steps and the crossfaded wrap by few", () => {
    const rng = rngOf(7);
    const render = (n: number): Float32Array => filtered(whiteNoise(n, rng), Biquad.low(110, 8000), Biquad.low(110, 8000));
    const raw = render(8000 * 26 + 8000 * 2);
    const plain = raw.slice(0, 8000 * 26);
    expect(seamSteps(plain), "cut without a crossfade").toBeGreaterThan(8);
    expect(seamSteps(seamlessLoop(() => raw, 8000, 26)), "crossfaded").toBeLessThan(4);
  });

  it("when the two ears of a layer are compared, then their lengths differ by seconds and their samples are not the same noise", () => {
    for (const layer of LAYERS) {
      const left = layerLoop(layer, 0);
      const right = layerLoop(layer, 1);
      expect(right.length, `${layer}: right longer than left`).toBeGreaterThan(left.length);
      let same = 0;
      for (let i = 50000; i < 90000; i++) if (left[i] === right[i] && left[i] !== 0) same++;
      expect(same, `${layer}: equal nonzero samples in a 40000-sample span`).toBeLessThan(40);
    }
  });
});

describe("given the city bed", () => {
  it("when it is rendered at midnight and at noon, then the night is under three quarters of the day", () => {
    expect(rms(renderBed("city", 0, 0, false, 12).l)).toBeLessThan(0.75 * rms(renderBed("city", 12, 0, false, 12).l));
    expect(rms(renderBed("openworld", 0, 0, false, 12).l)).toBeLessThan(0.75 * rms(renderBed("openworld", 12, 0, false, 12).l));
  });

  it("when the hour sweeps through a day, then the traffic peaks at the rush hours and the night crickets ease in over dusk", () => {
    const rumble = (hour: number): number => levelsAt("city", hour)[LAYER.rumble]!;
    expect(rumble(8), "morning rush over midday").toBeGreaterThan(rumble(12) * 1.1);
    expect(rumble(3), "night under midday").toBeLessThan(rumble(12) * 0.5);
    const crickets = (hour: number): number => levelsAt("openworld", hour)[LAYER.insects]!;
    expect(crickets(19.25), "mid dusk is between day and night").toBeGreaterThan(crickets(12));
    expect(crickets(19.25), "mid dusk is between day and night").toBeLessThan(crickets(0));
  });

  it("when night falls in the open world, then the crickets rise as the traffic falls", () => {
    const insects = LAYER.insects;
    const rumble = LAYER.rumble;
    expect(levelsAt("openworld", 0)[insects]!, "night crickets").toBeGreaterThan(5 * levelsAt("openworld", 12)[insects]!);
    expect(levelsAt("openworld", 0)[rumble]!, "night traffic").toBeLessThan(0.5 * levelsAt("openworld", 12)[rumble]!);
    expect(levelsAt("openworld", 0)[insects]!, "crickets under the night's traffic").toBeLessThan(0.7 * levelsAt("openworld", 0)[rumble]!);
  });
});

describe("given speed, indoors and a cheer", () => {
  it("when the car goes 45 m/s, then the wind layer's level, its low-pass and the bed's rendered level all rise", () => {
    const wind = LAYER.wind;
    const still = levelsAt("city", 12, 0);
    const fast = levelsAt("city", 12, 45);
    expect(fast[wind]!, "wind level").toBeGreaterThan(4 * still[wind]!);
    expect(fast[LEVEL.windHz]!, "wind low-pass").toBeGreaterThan(2 * still[LEVEL.windHz]!);
    expect(rms(renderBed("city", 12, 45, false, 8).l), "rendered bed").toBeGreaterThan(1.4 * rms(renderBed("city", 12, 0, false, 8).l));
  });

  it("when the listener is indoors, then the bed is quieter and what is left is under 800 Hz", () => {
    const outside = measure(renderBed("city", 12, 0, false, 8).l, RENDER_RATE);
    const inside = measure(renderBed("city", 12, 0, true, 8).l, RENDER_RATE);
    expect(inside.peak, "peak").toBeLessThan(outside.peak);
    expect(inside.centroidHz, "centroid").toBeLessThan(outside.centroidHz);
    expect(inside.bands[3]! + inside.bands[4]!, "share over 2.5 kHz").toBeLessThan(0.1 * (outside.bands[3]! + outside.bands[4]!) + 0.001);
  });

  it("when the arena crowd cheers, then the cheer layer opens and the arena renders louder", () => {
    expect(levelsAt("arena", 12, 0, false, 0)[LAYER.cheer], "silent without a cheer").toBe(0);
    expect(levelsAt("arena", 12, 0, false, 1)[LAYER.cheer]!, "open with one").toBeGreaterThan(0.1);
    expect(rms(renderBed("arena", 12, 0, false, 8, 1).l)).toBeGreaterThan(1.4 * rms(renderBed("arena", 12, 0, false, 8).l));
  });
});

describe("given a party in a house on the street at nine in the evening", () => {
  it("when the listener stands at its door, then the background grows by its music, by 3 to 6 dB, most of it under 250 Hz; with no party the layer is silent", () => {
    const street = renderBed("openworld", 21, 0, false, 8);
    const door = renderBed("openworld", 21, 0, false, 8, 0, 1);
    const louder = 20 * Math.log10(rms(door.l) / rms(street.l));
    expect(louder, "louder at the door (dB)").toBeGreaterThan(3);
    expect(louder, "louder at the door (dB)").toBeLessThan(6);
    const music = layerLoop("party", 0);
    expect(measure(music, 8000).bands[0]! + measure(music, 8000).bands[1]!, "share of the music in the two low bands").toBeGreaterThan(0.8);
    expect(levelsAt("openworld", 21)[LAYER.party], "no party").toBe(0);
    expect(placeLayers("openworld", false), "loaded where parties are").toContain(LAYER.party);
    expect(placeLayers("track", true), "and nowhere else").not.toContain(LAYER.party);
  });
});

describe("given rain over the open world", () => {
  const rained = (rain: number, shut: boolean): Float32Array => {
    const out = levelsAt("openworld", 13);
    rainLevels(rain, shut, out);
    return out;
  };

  // mutation: sed -i 's/^  out\[LEVEL.rainHz\] = shut ? RAIN_SHUT_HZ : RAIN_OPEN_HZ;/  out[LEVEL.rainHz] = RAIN_OPEN_HZ;/' src/game/present/ambient-levels.ts
  it("when the listener goes in from the street, or sits in a car, then the rain is quieter and its top is gone, and the rest of the bed stays as it was", () => {
    const street = rained(1, false);
    const inside = rained(1, true);
    expect(inside[LAYER.rain]!, "the rain's level inside").toBeLessThan(street[LAYER.rain]!);
    expect(inside[LAYER.rain]!, "still heard").toBeGreaterThan(0);
    expect(inside[LEVEL.rainHz]!, "the rain's low-pass inside (Hz)").toBeLessThan(0.2 * street[LEVEL.rainHz]!);
    expect(inside[LAYER.rumble], "the traffic").toBe(street[LAYER.rumble]);
  });

  // mutation: sed -i 's/^  out\[LAYER.rain\] = (RAIN_RMS \* rain \*/  out[LAYER.rain] = (RAIN_RMS */' src/game/present/ambient-levels.ts
  it("when it is dry, then its layer is silent; the harder it rains the louder it is, and only the open world loads it before it rains", () => {
    expect(rained(0, false)[LAYER.rain], "dry").toBe(0);
    expect(rained(1, false)[LAYER.rain]!, "a storm's").toBeGreaterThan(1.5 * rained(0.5, false)[LAYER.rain]!);
    expect(PLACES.filter((place) => placeLayers(place, false).includes(LAYER.rain)), "places that load it").toEqual(["openworld"]);
  });
});

describe("given the places without a crowd or water", () => {
  const CROWD_LAYERS = [LAYER.murmur, LAYER.roar, LAYER.cheer];

  it("when the race track, the oval's place, is entered, then no crowd or water-like layer is loaded, and none is open at any hour", () => {
    for (const layer of CROWD_LAYERS) expect(placeLayers("track", true), `layer ${LAYERS[layer]} loaded on a track`).not.toContain(layer);
    for (const hour of HOURS) for (const layer of CROWD_LAYERS) expect(levelsAt("track", hour)[layer], `${LAYERS[layer]} at ${hour}h`).toBe(0);
  });

  it("when the arena is entered, then its crowd is still there", () => {
    expect(placeLayers("arena", false)).toContain(LAYER.murmur);
  });

  it("when the wind is read at 0, 15, 30 and 60 m/s of the listener's own speed, then its level and its low-pass rise at every step, and a standing listener has only the place's own", () => {
    const stops = [0, 15, 30, 60].map((speed) => levelsAt("track", 12, speed));
    for (let at = 1; at < stops.length; at++) {
      expect(stops[at]![LAYER.wind]!, `wind level at step ${at}`).toBeGreaterThan(stops[at - 1]![LAYER.wind]!);
      expect(stops[at]![LEVEL.windHz]!, `wind low-pass at step ${at}`).toBeGreaterThan(stops[at - 1]![LEVEL.windHz]!);
    }
    expect(stops[0]![LAYER.wind], "standing: the weather's wind alone").toBeCloseTo(0.012 / LOOP_RMS, 6);
  });

  it("when a dirt course's still-air wind is read at noon and at midnight, then it is no louder than the open world's: with no traffic under it, a louder one is the whole bed", () => {
    for (const hour of [12, 0]) expect(levelsAt("dirt", hour)[LAYER.wind]!, `dirt wind at ${hour}h`).toBeLessThanOrEqual(levelsAt("openworld", hour)[LAYER.wind]!);
  });

  it("when the wind level is read 20 km/h apart, then it rises about 4 dB a step: a car's wind noise", () => {
    const db = (speed: number): number => 20 * Math.log10(levelsAt("openworld", 12, speed)[LAYER.wind]! - levelsAt("openworld", 12, 0)[LAYER.wind]!);
    expect(db(40) - db(40 - 20 / 3.6), "dB per 20 km/h").toBeCloseTo(4, 0);
  });

  it("when the listener is in the car's cabin, then the wind at speed is quieter and duller than outside, and a standing one is the same", () => {
    const outside = levelsAt("track", 12, 40);
    const inside = levelsAt("track", 12, 40, false, 0, true);
    expect(inside[LAYER.wind]!, "wind level").toBeLessThan(outside[LAYER.wind]!);
    expect(inside[LEVEL.windHz]!, "wind low-pass").toBeLessThan(outside[LEVEL.windHz]!);
    expect(levelsAt("track", 12, 0, false, 0, true)[LAYER.wind], "standing").toBe(levelsAt("track", 12, 0)[LAYER.wind]);
  });
});

/** Runs frames of `bed` until `done()` holds, letting its renders arrive between them (a frame never waits for one). */
async function framesUntil(bed: AmbientBed, done: () => boolean): Promise<void> {
  for (let f = 0; f < 4000 && !done(); f++) {
    bed.frame(1 / FRAME_HZ);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  expect(done(), "the renders arrived").toBe(true);
}

/** The bed in `place` at `hour`, framed until everything the place needs has arrived and its layers play. */
async function loadedBed(place: AmbientPlace, hour: number, speed = 0, indoors = false) {
  const audio = fakeAudio();
  const bed = new AmbientBed(audio.ctx, audio.out);
  bed.set(place, hour, speed, indoors);
  await framesUntil(bed, () => bed.pending === 0 && audio.fake.loopsStarted() >= 2 * LAYERS.filter((_, l) => levelsAt(place, hour)[l]! > 0.002).length);
  return { ...audio, bed };
}

describe("given an AmbientBed on a recording context", () => {
  it("when a city noon is set, then no frame renders anything, the loops start once they arrive, and the one-shots follow the schedule", async () => {
    const audio = fakeAudio();
    const bed = new AmbientBed(audio.ctx, audio.out);
    bed.set("city", 12, 0, false);
    bed.frame(1 / FRAME_HZ);
    expect(audio.fake.buffers.length, "nothing rendered on the first frame").toBe(0);
    expect(audio.fake.loopsStarted(), "nothing playing yet").toBe(0);
    expect(bed.pending, "renders asked of the worker").toBeGreaterThan(10);
    await framesUntil(bed, () => bed.pending === 0);
    for (let f = 0; f < 5; f++) bed.frame(1 / FRAME_HZ);
    const wanted = LAYERS.filter((_, l) => levelsAt("city", 12)[l]! > 0.002);
    expect(audio.fake.loopsStarted(), "two ears of each wanted layer").toBe(2 * wanted.length);
    for (let f = 0; f < FRAME_HZ * 120; f++) bed.frame(1 / FRAME_HZ);
    const fired = renderBed("city", 12, 0, false, 120).fired;
    expect(audio.fake.shotsStarted(), "one-shots over 120 s against the offline schedule").toBeGreaterThanOrEqual(Math.floor(fired / 2));
    expect(audio.fake.shotsStarted(), "one-shots over 120 s against the offline schedule").toBeLessThanOrEqual(2 * fired + 2);
    expect(audio.fake.shotsStarted(), "a city has some in two minutes").toBeGreaterThan(2);
  });

  it("when speed rises and then the listener goes indoors, then the wind layer's gain and low-pass follow, and the bed low-pass closes", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    const windGain = fake.nodes[4 + LAYER.wind]!;
    const windFilter = fake.nodes[2]!;
    const bedFilter = fake.nodes[1]!;
    const calm = windGain.gain.value;
    const calmHz = windFilter.frequency.value;
    bed.set("track", 12, 50, false);
    for (let f = 0; f < 600; f++) bed.frame(1 / FRAME_HZ);
    expect(windGain.gain.value, "wind gain at speed").toBeGreaterThan(3 * calm);
    expect(windFilter.frequency.value, "wind low-pass at speed").toBeGreaterThan(2 * calmHz);
    expect(bedFilter.frequency.value, "outdoors the bed is open").toBeGreaterThan(10000);
    bed.set("track", 12, 50, true);
    for (let f = 0; f < 600; f++) bed.frame(1 / FRAME_HZ);
    expect(bedFilter.frequency.value, "indoors the bed is closed").toBeLessThan(1000);
  });

  it("when ten minutes of a night pass, then the crickets sing now and then, and are silent most of the time", async () => {
    const { fake, bed } = await loadedBed("openworld", 0);
    const crickets = fake.nodes[4 + LAYER.insects]!.gain;
    const full = crickets.value;
    let silentS = 0;
    let spells = 0;
    let singing = true;
    for (let second = 0; second < 600; second++) {
      for (let f = 0; f < FRAME_HZ; f++) bed.frame(1 / FRAME_HZ);
      const sings = crickets.value > 0.5 * full;
      if (sings && !singing) spells++;
      singing = sings;
      if (crickets.value < 0.05 * full) silentS++;
    }
    expect(spells, "spells begun in ten minutes").toBeGreaterThan(4);
    expect(silentS, "silent seconds of 600").toBeGreaterThan(350);
  });

  it("when a cheer is added in the arena and left, then the cheer layer, loaded beforehand, opens at once and fades away", async () => {
    const { fake, bed } = await loadedBed("arena", 12);
    const cheer = fake.nodes[4 + LAYER.cheer]!;
    expect(cheer.gain.value, "quiet before").toBe(0);
    expect(bed.pending, "its ears were in before any cheer").toBe(0);
    bed.cheer(1);
    for (let f = 0; f < 120; f++) bed.frame(1 / FRAME_HZ);
    const open = cheer.gain.value;
    expect(open, "open after").toBeGreaterThan(0.1);
    expect(fake.nodes.filter((node) => node.loop && node.started > 0).length, "cheer ears running").toBeGreaterThan(0);
    for (let f = 0; f < FRAME_HZ * 20; f++) bed.frame(1 / FRAME_HZ);
    expect(cheer.gain.value, "faded").toBeLessThan(0.1 * open);
  });

  // mutation: sed -i 's/^    const at = this.ctx.currentTime + distance \/ SOUND_MS;/    const at = this.ctx.currentTime;/' src/game/present/ambient-bed.ts
  it("when lightning strikes 343 m and 3,087 m off, then its thunder starts one second and nine seconds later, louder and with a crack from the near one, and holds no new buffer", async () => {
    const { fake, bed } = await loadedBed("openworld", 12);
    const built = fake.buffers.length;
    const heard = (distance: number): { starts: number[]; peak: number } => {
      const before = fake.nodes.length;
      bed.thunder(distance);
      const made = fake.nodes.slice(before);
      return { starts: made.filter((node) => node.started > 0).map((node) => node.startsAt), peak: Math.max(...made.map((node) => node.gain.peak)) };
    };
    const near = heard(343);
    const far = heard(9 * 343);
    expect(Math.min(...near.starts), "the near one's first clap (s)").toBeCloseTo(1, 6);
    expect(Math.min(...far.starts), "the far one's (s)").toBeCloseTo(9, 6);
    expect(near.starts.length, "claps of the near one: a growl, its roll and a crack").toBe(3);
    expect(far.starts.length, "of the far one").toBe(2);
    expect(near.peak, "the near one is louder").toBeGreaterThan(2 * far.peak);
    expect(fake.buffers.length, "no buffer made for it").toBe(built);
  });

  // mutation: sed -i '/^    this.claps.gain.value = layers.includes(LAYER.rain)/d' src/game/present/ambient-bed.ts
  it("when he leaves the city with a clap still to come, then what thunder is heard through is shut, and open again in the city", async () => {
    const { bed } = await loadedBed("openworld", 12);
    const claps = bed["claps"];
    expect(claps.gain.value, "in the city").toBe(1);
    bed.set("track", 12, 0, false);
    bed.frame(1 / FRAME_HZ);
    expect(claps.gain.value, "at a race").toBe(0);
    bed.set("openworld", 12, 0, false);
    bed.frame(1 / FRAME_HZ);
    expect(claps.gain.value, "in the city again").toBe(1);
  });

  // mutation: sed -i 's/ || (this.rain > 0 \&\& !this.hasRained)) this.loadPlace();/) this.loadPlace();/' src/game/present/ambient-bed.ts
  it("when it starts to rain over a dirt course, then the rain's loops are asked for once, it is heard, and lightning has its thunder; dry, the course held none of them", async () => {
    const { bed } = await loadedBed("dirt", 12);
    expect([bed["ears"][LAYER.rain * 2], bed["ears"][LAYER.rumble * 2]], "held while it is dry").toEqual([null, null]);
    bed.setRain(1, false);
    bed.frame(1 / FRAME_HZ);
    expect(bed.pending, "two ears of the rain and of the thunder's rumble").toBe(4);
    await framesUntil(bed, () => bed.pending === 0);
    for (let f = 0; f < 600; f++) bed.frame(1 / FRAME_HZ);
    expect(bed.pending, "asked for again").toBe(0);
    expect(bed["layers"][LAYER.rain]!.gain.value, "the rain's gain").toBeGreaterThan(0.1);
    expect(bed["claps"].gain.value, "what thunder is heard through").toBe(1);
  });

  it("when a layer's target falls to nothing, then its sources stop, and when it comes back they start again from the kept buffers without a render", async () => {
    const { fake, bed } = await loadedBed("city", 0);
    const running = fake.loopsStarted();
    const built = fake.buffers.length;
    bed.set("city", 12, 0, false);
    for (let f = 0; f < FRAME_HZ * 20; f++) bed.frame(1 / FRAME_HZ);
    expect(fake.nodes.filter((node) => node.loop && node.stopped > 0).length, "the two cricket ears stopped by day").toBe(2);
    bed.set("city", 0, 0, false);
    for (let f = 0; f < FRAME_HZ * 5; f++) bed.frame(1 / FRAME_HZ);
    expect(fake.buffers.length, "no buffer made again").toBe(built);
    expect(fake.loopsStarted(), "two sources started again").toBe(running + 2);
  });

  it("when the bed has the audio levels sent, then a settled bed sets no parameter on a frame", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    for (let f = 0; f < FRAME_HZ * 30; f++) bed.frame(1 / FRAME_HZ);
    const writes = vi.fn();
    for (const node of fake.nodes) {
      for (const param of [node.gain, node.frequency]) {
        let held = param.value;
        Object.defineProperty(param, "value", { get: () => held, set: (v: number) => (writes(), (held = v)) });
      }
    }
    for (let f = 0; f < 30; f++) bed.frame(1 / FRAME_HZ);
    expect(writes).not.toHaveBeenCalled();
  });

  it("when the camera speeds up in a loaded bed, then the wind's low-pass shakes about its cutoff by under 8 % each frame; at a stand it does not move", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    const windFilter = fake.nodes[2]!;
    const read = (speed: number): { low: number; high: number } => {
      bed.set("track", 12, speed, false);
      for (let f = 0; f < 600; f++) bed.frame(1 / FRAME_HZ);
      let low = Infinity;
      let high = 0;
      for (let f = 0; f < 120; f++) {
        bed.frame(1 / FRAME_HZ);
        low = Math.min(low, windFilter.frequency.value);
        high = Math.max(high, windFilter.frequency.value);
      }
      return { low, high };
    };
    const calm = read(0);
    expect(calm.high, "a standing listener's wind low-pass").toBe(calm.low);
    const rush = read(50);
    expect(rush.high, "the wind low-pass shakes at a rush").toBeGreaterThan(rush.low);
    expect(rush.high / rush.low, "by under 8 % either way").toBeLessThan(1.18);
  });

  it("when the time rate is 0.5, then every loop and the next one-shots play at half speed; at 1 they play at their own, and at a stop no lower than a quarter", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    const loops = (): number[] => fake.nodes.filter((node) => node.loop && node.started > 0 && node.stopped === 0).map((node) => node.playbackRate.value);
    expect(loops().every((rate) => rate === 1), "normal speed").toBe(true);
    for (let f = 0; f < 10; f++) bed.frame(1 / FRAME_HZ, 0.5);
    expect(firstMismatch(loops(), loops().map(() => 0.5)), "loops at half speed").toBeUndefined();
    for (let f = 0; f < 10; f++) bed.frame(1 / FRAME_HZ, 0);
    expect(firstMismatch(loops(), loops().map(() => 0.25)), "loops at the floor").toBeUndefined();
    const shotsBefore = fake.shotsStarted();
    for (let f = 0; f < FRAME_HZ * 600 && fake.shotsStarted() === shotsBefore; f++) bed.frame(1 / FRAME_HZ, 0.5);
    const shot = fake.nodes.filter((node) => node.buffer !== null && !node.loop && node.started > 0).pop()!;
    expect(fake.shotsStarted(), "a one-shot fired").toBeGreaterThan(shotsBefore);
    expect(shot.playbackRate.value, "the one-shot's rate").toBe(0.5);
  });

  it("when a one-shot that started at normal speed is sounding and the time rate falls to 0.5, then it is aimed at 0.5, and back at 1 once slow time ends", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    const shotsBefore = fake.shotsStarted();
    for (let f = 0; f < FRAME_HZ * 600 && fake.shotsStarted() === shotsBefore; f++) bed.frame(1 / FRAME_HZ);
    expect(fake.shotsStarted(), "a one-shot fired").toBeGreaterThan(shotsBefore);
    const shot = fake.nodes.filter((node) => node.buffer !== null && !node.loop && node.started > 0).pop()!;
    expect(shot.playbackRate.value, "started at normal speed").toBe(1);
    bed.frame(1 / FRAME_HZ, 0.5);
    expect(shot.playbackRate.value, "in slow time").toBe(0.5);
    bed.frame(1 / FRAME_HZ, 1);
    expect(shot.playbackRate.value, "after slow time").toBe(1);
  });

  it("when the time rate comes back to 1 from 0.995 (under the send step), then the loops are aimed at exactly 1", async () => {
    const { fake, bed } = await loadedBed("track", 12);
    const loops = (): number[] => fake.nodes.filter((node) => node.loop && node.started > 0 && node.stopped === 0).map((node) => node.playbackRate.value);
    bed.frame(1 / FRAME_HZ, 0.5);
    bed.frame(1 / FRAME_HZ, 0.995);
    expect(firstMismatch(loops(), loops().map(() => 0.995)), "loops at 0.995").toBeUndefined();
    bed.frame(1 / FRAME_HZ, 1);
    expect(firstMismatch(loops(), loops().map(() => 1)), "loops at exactly 1").toBeUndefined();
  });
});

describe("given what each place holds in memory", () => {
  it("when each place is loaded, then its audio buffers stay under 20 MB; a place change drops the old one's, so one place at a time is resident", async () => {
    const MB = 1024 * 1024;
    let sum = 0;
    const report: string[] = [];
    for (const place of PLACES) {
      const { fake, bed } = await loadedBed(place, 12);
      const bytes = fake.residentBytes();
      sum += bytes;
      report.push(`${place} ${(bytes / MB).toFixed(1)} MB`);
      expect(bytes / MB, `${place} resident MB`).toBeLessThan(20);
      bed.dispose();
    }
    console.log(`resident audio buffers: ${report.join(", ")}, all places ${(sum / MB).toFixed(1)} MB`);
  });

  it("when the place changes from the arena to dirt, then only dirt's sounds are asked for, and the arena's crowd fades out gradually before it stops", async () => {
    const { fake, bed } = await loadedBed("arena", 12);
    const roar = fake.nodes[4 + LAYER.roar]!;
    const roarEars = fake.nodes.filter((node) => node.loop && node.started > 0 && node.buffer!.sampleRate === 11025);
    const before = roar.gain.value;
    expect(before, "the roar was playing").toBeGreaterThan(0.05);
    bed.set("dirt", 12, 0, false);
    bed.frame(1 / FRAME_HZ);
    expect(bed.pending, "dirt's insects (2 ears), dog and bird (3 variants each)").toBe(8);
    expect(roarEars.every((node) => node.stopped === 0), "nothing cut on the first frame").toBe(true);
    expect(roar.gain.value, "one frame in, the roar is still most of itself").toBeGreaterThan(0.9 * before);
    let frames = 1;
    while (roarEars.some((node) => node.stopped === 0) && frames < FRAME_HZ * 30) {
      bed.frame(1 / FRAME_HZ);
      frames++;
    }
    expect(frames / FRAME_HZ, "seconds the fade took").toBeGreaterThan(2);
    expect(roar.gain.value, "faded below the stop level").toBeLessThan(0.002);
    await framesUntil(bed, () => bed.pending === 0);
  });
});

describe("given the render remote", () => {
  const spawned: { made: number; ended: number } = { made: 0, ended: 0 };

  /** A Worker whose every job fails. */
  class FailingWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      spawned.made++;
    }
    postMessage(jobs: { id: number }[]): void {
      setTimeout(() => {
        for (const { id } of jobs) this.onmessage?.({ data: { id, failed: "boom" } });
      }, 0);
    }
    terminate(): void {
      spawned.ended++;
    }
  }

  it("when no jobs are asked for, then no worker is started", () => {
    vi.stubGlobal("Worker", FailingWorker);
    spawned.made = 0;
    renderOffThread([], () => {}).cancel();
    vi.unstubAllGlobals();
    expect(spawned.made).toBe(0);
  });

  it("when every job fails, then each is still counted out, the bed's pending falls to 0 and the worker is ended", async () => {
    vi.stubGlobal("Worker", FailingWorker);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    spawned.made = 0;
    spawned.ended = 0;
    const audio = fakeAudio();
    const bed = new AmbientBed(audio.ctx, audio.out);
    bed.set("dirt", 12, 0, false);
    bed.frame(1 / FRAME_HZ);
    expect(bed.pending, "asked").toBeGreaterThan(0);
    await framesUntil(bed, () => bed.pending === 0);
    vi.unstubAllGlobals();
    logged.mockRestore();
    expect(spawned.made, "one worker").toBe(1);
    expect(spawned.ended, "ended").toBe(1);
    expect(audio.fake.buffers.length, "nothing was made of the failures").toBe(0);
  });
});
