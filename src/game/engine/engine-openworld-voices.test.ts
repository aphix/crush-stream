import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { CityVoice } from "../present/city-voice.ts";
import { voiceOfPerson } from "./person-voice.ts";
import { onTheAir } from "./engine-openworld-air.test-util.ts";
import { StreetVoices } from "./engine-openworld-voices.ts";

const FRAME = 1 / FRAME_HZ;
const RATE = 24000;
const EAR = 1.7;
/** Open ground, far from every house. */
const X = 4000;

/** A city at night with nobody in the street but whom a row puts there, and the voices loaded; without `isMaking` no line ever comes. */
async function street({ isMaking = true } = {}) {
  const stage = onTheAir(60);
  const { crowd } = stage;
  const { state, poses } = crowd;
  poses.shown.fill(0);
  poses.activity.fill(ACTIVITY.none);
  const said: string[] = [];
  const voice = new CityVoice(
    () => {},
    async () => ({
      sampleRate: RATE,
      synth: async (text, { voice: whose }) => {
        said.push(`${whose}: ${text}`);
        if (!isMaking) await new Promise<never>(() => {});
        return new Float32Array(RATE).fill(0.3);
      },
      dispose: () => {},
    }),
  );
  voice.set(true);
  const settle = async (): Promise<void> => {
    for (let n = 0; n < 60; n++) await Promise.resolve();
  };
  await settle();
  const voices = new StreetVoices(voice);
  const people = Array.from({ length: state.capacity }, (_, resident) => resident).filter((resident) => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person && resident !== stage.host);
  /** `resident`, `age` years old, stands at (x, 0), with `guardian` as the grown-up who has her by the hand. */
  const stand = (resident: number, x: number, age = 30, guardian = NO_PLACE): void => {
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place] = NO_PLACE;
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] = guardian;
    Object.assign(poses.shown, { [resident]: 1 });
    Object.assign(poses.x, { [resident]: x });
    Object.assign(poses.z, { [resident]: 0 });
    Object.assign(poses.feetY, { [resident]: 0 });
    Object.assign(poses.age, { [resident]: age });
  };
  /** So many frames go by for an ear at (X, 0); what is asked for has come after each. */
  const run = async (seconds: number, { isRadioOn = false, rate = 1 } = {}): Promise<void> => {
    for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) {
      Object.assign(crowd, { crowdSeconds: crowd.crowdSeconds + FRAME });
      for (let resident = 0; resident < state.capacity; resident++) poses.activityClock[resident]! += FRAME;
      voices.frame(crowd, X, EAR, 0, isRadioOn, FRAME, rate);
      await settle();
    }
  };
  const begin = (resident: number, activity: number): void => {
    poses.activity[resident] = activity;
    poses.activityClock[resident] = 0;
  };
  const speaking = () => voices.mouths.filter(({ line }) => line !== null);
  return { ...stage, voices, said, people, stand, run, begin, speaking };
}
type Street = Awaited<ReturnType<typeof street>>;

/** What `resident` says when `activity` begins, time after time, a quarter of a minute between. */
async function heardFrom({ begin, run, speaking }: Street, resident: number, activity: number, times: number): Promise<(string | null)[]> {
  const lines: (string | null)[] = [];
  for (let time = 0; time < times; time++) {
    begin(resident, activity);
    await run(0.1);
    lines.push(speaking()[0]?.text ?? null);
    begin(resident, ACTIVITY.none);
    await run(13);
  }
  return lines;
}

describe("given people in the street near him", () => {
  it("when one of them is struck, then she says so in her own voice, from where she is, for as long as it takes", async () => {
    const city = await street();
    const [resident] = city.people;
    city.stand(resident!, X + 6);
    await city.run(1);
    city.begin(resident!, ACTIVITY.hit);
    await city.run(0.1);
    const mouth = city.speaking()[0]!;
    const own = voiceOfPerson(city.crowd.state, resident!, Math.floor(city.crowd.crowdSeconds * DECISION_HZ));
    expect(city.speaking()).toHaveLength(1);
    expect(mouth.pace).toBe(own.pace);
    expect(mouth.away).toBeCloseTo(6, 1);
    expect(city.said.filter((line) => !line.startsWith(`${own.voice}: `)), "said by somebody else").toEqual([]);
    await city.run(1.3);
    expect(city.speaking(), "her second is over").toHaveLength(0);
  });

  it("when somebody only brushes past her, or it happens out of hearing, then nobody says a word", async () => {
    const city = await street();
    const [near, far] = city.people;
    city.stand(near!, X + 4);
    city.stand(far!, X + 40);
    await city.run(0.1);
    city.begin(near!, ACTIVITY.brush);
    city.begin(far!, ACTIVITY.hit);
    await city.run(0.2);
    expect(city.speaking()).toHaveLength(0);
  });

  it("when three are struck at once, then two are heard; and one only while the radio's host is heard too", async () => {
    for (const [isRadioOn, heard] of [[false, 2], [true, 1]] as const) {
      const city = await street();
      const three = city.people.slice(0, 8);
      for (const [at, resident] of three.entries()) city.stand(resident, X + 2 + at);
      await city.run(0.1);
      for (const resident of three) city.begin(resident, ACTIVITY.hit);
      await city.run(0.1, { isRadioOn });
      expect(city.speaking().length, `radio ${isRadioOn}`).toBe(heard);
    }
  });

  it("when she is thrown off her feet, then the cry stays where she was thrown, though she is drawn there no longer", async () => {
    const city = await street();
    const [resident] = city.people;
    city.stand(resident!, X + 3);
    await city.run(1);
    Object.assign(city.crowd.poses.shown, { [resident!]: 0 });
    city.voices.thrown(resident!, X + 3, 0, 0);
    await city.run(0.1);
    expect(city.speaking().map(({ away }) => Math.round(away))).toEqual([3]);
  });

  it("when the same happens on another machine, then it hears the same words in the same voice", async () => {
    const [one, other] = await Promise.all([0, 1].map(async () => {
      const city = await street();
      const [resident] = city.people;
      city.stand(resident!, X + 5);
      await city.run(1);
      return heardFrom(city, resident!, ACTIVITY.bump, 12);
    }));
    expect(one!.filter((line) => line !== null).length, "control: things said").toBeGreaterThan(3);
    expect(one!.join("|")).toBe(other!.join("|"));
  });

  it("when a line takes longer to make than a cry can wait, then it is not said any more", async () => {
    const city = await street({ isMaking: false });
    const [resident] = city.people;
    city.stand(resident!, X + 5);
    await city.run(0.1);
    city.begin(resident!, ACTIVITY.hit);
    await city.run(0.1);
    expect(city.speaking(), "still waiting for it").toHaveLength(1);
    await city.run(1);
    expect(city.speaking()).toHaveLength(0);
  });
});

describe("given somebody who has something to say to him", () => {
  it("when two others speak just then, then hers is made first and heard at once instead of one of theirs", async () => {
    const city = await street();
    const [her, ...others] = city.people;
    city.stand(her!, X + 2);
    for (const [at, resident] of others.slice(0, 8).entries()) city.stand(resident, X + 4 + at);
    await city.run(0.1);
    for (const resident of others.slice(0, 8)) city.begin(resident, ACTIVITY.hit);
    await city.run(0.1);
    expect(city.speaking(), "control: two speak").toHaveLength(2);
    city.voices.sayToHim(her!, "Nice day, isn't it?");
    await city.run(0.1);
    expect(city.speaking().map(({ text }) => text)).toContain("Nice day, isn't it?");
    expect(city.speaking()).toHaveLength(2);
  });

  it("when she is to say it a second later, then it begins only then", async () => {
    const city = await street();
    city.stand(city.people[0]!, X + 2);
    await city.run(0.1);
    city.voices.sayToHim(city.people[0]!, "Watch where you aim that thing!", 1);
    await city.run(0.5);
    expect(city.speaking()[0]!.at, "not yet").toBeLessThan(0);
    await city.run(0.8);
    expect(city.speaking()[0]!.at).toBeGreaterThan(0.1);
  });
});

describe("given somebody thrown off her feet in the street, and people not far off", () => {
  /** What is said in the three seconds after it, forty times over, by whoever `watches` from `metres` off. */
  async function remarks(metres: number, watches: (city: Street, resident: number, other: number) => void, age = 30): Promise<string[]> {
    const city = await street();
    const [victim, witness, other] = city.people;
    const heard: string[] = [];
    for (let time = 0; time < 40; time++) {
      city.stand(victim!, X + 3, age);
      city.stand(witness!, X + 3 - metres);
      watches(city, witness!, other!);
      await city.run(0.1);
      city.voices.thrown(victim!, X + 3, 0, 0);
      Object.assign(city.crowd.poses.shown, { [victim!]: 0 });
      for (let part = 0; part < 6; part++) {
        await city.run(0.5);
        for (const mouth of city.speaking()) if (mouth.resident === witness) heard.push(mouth.text);
      }
      await city.run(12);
    }
    return heard;
  }
  const TO_CHILD = ["Don't be like that when you grow up.", "Watch out for people like that.", "Let's stay out of their way..."];

  it("when a mother with her child by the hand saw it, then she has a word for the child", async () => {
    const heard = await remarks(5, ({ stand, begin, crowd }, resident) => {
      stand(resident, crowd.poses.x[resident]!, 45);
      begin(resident, ACTIVITY.leadChild);
    });
    expect(TO_CHILD.filter((line) => !heard.includes(line)), "never said").toEqual([]);
  });

  it("when somebody of twenty saw it, then he laughs or wants to post it, and says nothing meant for a child", async () => {
    const heard = await remarks(5, ({ stand, crowd }, resident) => stand(resident, crowd.poses.x[resident]!, 20));
    expect(["L M A O!", "La Mao!", "I've gotta post this."].filter((line) => !heard.includes(line)), "never said").toEqual([]);
    expect(heard.filter((line) => TO_CHILD.includes(line))).toEqual([]);
  });

  it("when it is a child of ten who was hurt, then somebody of twenty neither laughs nor posts it", async () => {
    expect(await remarks(5, ({ stand, crowd }, resident) => stand(resident, crowd.poses.x[resident]!, 20), 10)).toEqual([]);
  });

  it("when somebody far away was hurt a moment before, where he hears nothing of it, then this one is remarked on all the same", async () => {
    const heard = await remarks(5, ({ stand, voices, crowd }, resident, other) => {
      stand(resident, crowd.poses.x[resident]!, 20);
      stand(other, X + 900);
      voices.thrown(other, X + 900, 0, 0);
    });
    expect(heard.length, "of forty").toBeGreaterThan(15);
  });

  it("when they were too far off to see it, then nobody remarks on it", async () => {
    expect(await remarks(20, ({ stand, crowd }, resident) => stand(resident, crowd.poses.x[resident]!, 20))).toEqual([]);
  });
});

describe("given a child in the street who is struck and bumped into again and again", () => {
  it.each([
    ["is nine and alone", 9, false, false],
    ["is nine and has a grown-up by the hand", 9, true, true],
    ["is four", 4, false, true],
  ])("when it %s, then nothing is said that a child does not say, and it calls for its mother only if she is not far or it is small", async (_, age, isLed, callsMom) => {
    const city = await street();
    const [resident, grownUp] = city.people;
    city.stand(resident!, X + 4, age, isLed ? grownUp! : NO_PLACE);
    const lines = [...(await heardFrom(city, resident!, ACTIVITY.hit, 20)), ...(await heardFrom(city, resident!, ACTIVITY.bump, 14))].filter((line) => line !== null);
    expect(new Set(lines).size, "control: more than one line").toBeGreaterThan(1);
    expect(lines.filter((line) => !["Ow!", "Stop it!", "Hey! No fair!", "Mom!"].includes(line))).toEqual([]);
    expect(lines.includes("Mom!")).toBe(callsMom);
  });
});
