import { describe, expect, it } from "vitest";
import { dayOf } from "../ai/civilians/civilian-clock.ts";
import { PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { sideOf } from "../ai/civilians/society-radio.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { voiceGain } from "../kernel/voice-range.ts";
import { RadioVoice } from "../present/radio-voice.ts";
import { AirWaves } from "./engine-openworld-air.ts";
import { onTheAir } from "./engine-openworld-air.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const RATE = 24000;
const LINE_S = 5;
/** Her roof, and an ear's height over what he stands on. */
const ROOF_Y = 9;
const EAR = 1.7;

/** The show on the air with `fans` listeners whom the rows put where they want them, everybody else out of it; `ready`: her voice is loaded. */
async function show({ fans = 1 } = {}) {
  const stage = onTheAir(150);
  const { crowd, host, tick, map, home } = stage;
  const { state, poses } = crowd;
  const day = dayOf(tick, state.startHour);
  const liking = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => resident !== host && sideOf(state, resident, host, day) > 0);
  expect(liking.length, "control: people who are for the show").toBeGreaterThanOrEqual(fans);
  const chosen = liking.slice(-fans);
  poses.shown.fill(0);
  for (let resident = 0; resident < state.capacity; resident++) {
    if (resident === host) continue;
    const row = resident * RESIDENT_INT_STRIDE;
    // The chosen are up; until a row puts one somewhere they are on their way.
    if (chosen.includes(resident)) Object.assign(state.ints, { [row + RESIDENT_INT.legPurpose]: PURPOSE.stoopSit, [row + RESIDENT_INT.arriveTick]: tick + 400 });
    else state.ints[row + RESIDENT_INT.alive] = 0;
  }
  const mast = map.places[home]!;
  poses.x[host] = mast.x;
  poses.z[host] = mast.z;
  poses.feetY[host] = ROOF_Y;
  poses.shown[host] = 1;
  const spoken: string[] = [];
  const voice = new RadioVoice(
    () => {},
    async () => ({
      sampleRate: RATE,
      synth: async (text) => {
        spoken.push(text);
        return new Float32Array(RATE * LINE_S);
      },
      dispose: () => {},
    }),
  );
  voice.set(true);
  const car = { at: { x: 0, y: 0, z: 0 }, driver: -1, owner: -1, on: true };
  const air = new AirWaves({ cars: () => [{ group: { position: car.at } }], driverOf: () => car.driver, ownerOf: () => car.owner, isOn: () => car.on }, voice);
  const settle = async (): Promise<void> => {
    for (let n = 0; n < 8; n++) await Promise.resolve();
  };
  await settle();
  /** Fan `n` stands at (x, z), in the street or on what is `y` high. */
  const stand = (n: number, x: number, z: number, y = 0): void => {
    const resident = chosen[n]!;
    poses.shown[resident] = 1;
    poses.x[resident] = x;
    poses.z[resident] = z;
    poses.feetY[resident] = y;
  };
  /** An ear at (x, y, z) for `seconds` (who listens is looked up once a second), the city's clock at `from` seconds after the story came on and running. */
  const listen = (x: number, y: number, z: number, { seconds = 2, from = 4, myCar = -1 } = {}) => {
    for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
      Object.assign(crowd, { crowdSeconds: stage.toldAt + from + frame * FRAME });
      air.frame(crowd, x, y, z, myCar, FRAME);
    }
    return air.heard;
  };
  // The first frame asks for the line, which is there a moment later.
  listen(1e4, 0, 1e4, { seconds: FRAME, from: 0.5 });
  await settle();
  return { ...stage, mast, chosen, spoken, car, stand, listen, air, voice, street: { x: mast.doorX + 60, z: mast.doorZ } };
}

/** The loudest radio's gain. */
const radio = (heard: AirWaves["heard"]): number => Math.max(...heard.radios.map((tap) => tap.gain));

describe("given the pirate radio's host telling a story on her roof, and one who likes her show out in the street", () => {
  it("when somebody sits down beside her, then he hears her own voice from where she sits, and no radio, though one plays right there too", async () => {
    const { listen, stand, mast, spoken } = await show();
    stand(0, mast.x + 3, mast.z, ROOF_Y);
    const heard = listen(mast.x + 1.5, ROOF_Y + EAR, mast.z);
    expect(spoken, "said").toHaveLength(1);
    expect(heard.line, "her line").not.toBe(null);
    expect(heard.away, "metres to her mouth").toBeCloseTo(Math.hypot(1.5, 0.5), 3);
    expect(radio(heard), "radios").toBe(0);
  });

  it("when he stands in the room under her roof with a radio on, then he hears that at full and nothing of her own voice", async () => {
    const { listen, stand, mast } = await show();
    stand(0, mast.x + 1, mast.z);
    const heard = listen(mast.x, EAR, mast.z);
    expect(voiceGain(heard.away), "her own").toBe(0);
    expect(radio(heard)).toBeGreaterThan(0.35);
  });

  it("when he stands beside that listener in the street, then he hears the radio there and nothing of her own voice", async () => {
    const { listen, stand, street } = await show();
    stand(0, street.x, street.z);
    const heard = listen(street.x + 1, EAR, street.z);
    expect(radio(heard)).toBeGreaterThan(0.35);
    expect(voiceGain(heard.away), "her own").toBe(0);
  });

  it("when he is far from both, then he hears neither", async () => {
    const { listen, stand, street } = await show();
    stand(0, street.x, street.z);
    const heard = listen(street.x + 40, EAR, street.z);
    expect([radio(heard), voiceGain(heard.away)]).toEqual([0, 0]);
  });

  it("when he walks from her to a radio on the same roof, then the one gives way to the other without a leap, at the same second of the same line", async () => {
    const { listen, stand, mast } = await show();
    stand(0, mast.x + 32, mast.z, ROOF_Y);
    const steps = Array.from({ length: 80 }, (_, step) => {
      const { away, radios, line, at } = listen(mast.x + 1 + step * 0.4, ROOF_Y + EAR - 1, mast.z, { seconds: 0.05, from: 3 + step * 0.05 });
      return { clean: voiceGain(away), radio: Math.max(...radios.map((tap) => tap.gain)), key: line?.key, at };
    });
    expect(new Set(steps.map(({ key }) => key)).size, "lines").toBe(1);
    expect(steps[0]!.clean, "at her side").toBeGreaterThan(steps.at(-1)!.clean * 5);
    expect(steps.at(-1)!.radio, "at the radio").toBeGreaterThan(steps[0]!.radio + 0.1);
    for (const way of ["clean", "radio"] as const) expect(Math.max(...steps.slice(1).map((step, at) => Math.abs(step[way] - steps[at]![way]))), way).toBeLessThan(0.08);
  });

  it("when he drives off in the car of somebody who likes the show, then its radio has her whole; switched off, it has not", async () => {
    const { listen, car, chosen, street } = await show();
    Object.assign(car, { at: { x: street.x, y: 0, z: street.z }, owner: chosen[0] });
    expect(radio(listen(street.x, EAR, street.z, { myCar: 0 })), "on").toBeGreaterThan(0.95);
    car.on = false;
    expect(radio(listen(street.x, EAR, street.z, { myCar: 0, seconds: 2 })), "off").toBe(0);
  });
});

describe("given five who like the show out in the street, a few steps apart", () => {
  it("when somebody stands among them, then he hears the nearest two and no more", async () => {
    const { listen, stand, street } = await show({ fans: 5 });
    for (let n = 0; n < 5; n++) stand(n, street.x + 5 * n, street.z);
    const heard = listen(street.x + 1, EAR, street.z);
    expect(heard.radios.filter((tap) => tap.gain > 0).map((tap) => Math.round(tap.x - street.x)).sort((a, b) => a - b)).toEqual([0, 5]);
  });
});

describe("given somebody who likes the show in at home and awake", () => {
  it("when he stands at the door outside, then the radio comes dull through the wall; in the same house it comes clear and louder", async () => {
    const { listen, crowd, chosen, map, tick } = await show();
    const { state } = crowd;
    const row = chosen[0]! * RESIDENT_INT_STRIDE;
    const home = state.ints[row + RESIDENT_INT.home]!;
    Object.assign(state.ints, { [row + RESIDENT_INT.place]: home, [row + RESIDENT_INT.arriveTick]: tick - 40 });
    const house = map.places[home]!;
    const outside = { ...listen(house.doorX + 2 * Math.sign(house.doorX - house.x), EAR, house.doorZ + 2 * Math.sign(house.doorZ - house.z)).radios[0]! };
    const within = { ...listen(house.x, EAR, house.z).radios[0]! };
    expect(outside.gain, "at the door").toBeGreaterThan(0.1);
    expect(outside.cutoff, "through the wall (Hz)").toBeLessThan(900);
    expect(within.gain).toBeGreaterThan(outside.gain);
    expect(within.cutoff, "inside (Hz)").toBeGreaterThan(4000);
  });
});

describe("given a story on the air in a city, and the game going on in a smaller one", () => {
  it("when he comes there, then the next frame knows nobody of the old city any more", async () => {
    const { listen, stand, street, air, chosen } = await show();
    stand(0, street.x, street.z);
    expect(radio(listen(street.x + 1, EAR, street.z)), "control: heard in the old one").toBeGreaterThan(0);
    const smaller = onTheAir(20).crowd;
    expect(chosen[0], "control: there is no such person in the smaller one").toBeGreaterThanOrEqual(smaller.state.capacity);
    for (let frame = 0; frame < FRAME_HZ; frame++) air.frame(smaller, street.x + 1, EAR, street.z, -1, FRAME);
    expect(air.heard.radios.every((tap) => tap.key < smaller.state.capacity), "radios of people who are there").toBe(true);
  });
});

describe("given a line that is made only after it was due", () => {
  it("when it comes two seconds late, then it is said whole from its beginning; seven seconds late, it is left to the caption", async () => {
    for (const { late, isSaid } of [{ late: 2, isSaid: true }, { late: 7, isSaid: false }]) {
      const { listen, mast } = await show();
      // Two and a half seconds after the story came on it is due.
      const heard = listen(mast.x + 1, ROOF_Y + EAR, mast.z, { seconds: FRAME, from: 2.5 + late });
      expect(heard.line !== null, `${late} s late: said`).toBe(isSaid);
      if (isSaid) expect(heard.at, "seconds into it").toBeCloseTo(0, 1);
    }
  });
});
