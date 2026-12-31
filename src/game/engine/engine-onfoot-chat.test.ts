import { describe, expect, it } from "vitest";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { OnFootTalk, type PeopleHere } from "./engine-onfoot-talk.ts";

const GOODBYE = "I've really got to go.";
const FRAME_S = 1 / FRAME_HZ;
/** Longer (s) than a chat is remembered while he stands about on foot. */
const CHAT_OVER_S = 21;

/** Somebody in the street with `mind.thought` on her mind (null: nothing), and what she answers each time he speaks to her. */
function street() {
  const crowd = newCrowd(buildFixtureMap());
  crowd.step(1, [], true);
  const she = crowd.poses.look.findIndex((look) => look >>> LOOK.speciesShift === SPECIES.person);
  const mind: { thought: string | null } = { thought: null };
  const minds = { minds: { aloud: () => mind.thought } } as unknown as PeopleHere["minds"];
  const spoken: string[] = [];
  const saysToHim = (resident: number, line: string): void => void spoken.push(resident === she ? line : `somebody else: ${line}`);
  const people = { city: crowd, gaze: null, didHarm: false, minds, saysToHim } as unknown as PeopleHere;
  const talk = new OnFootTalk();
  const answer = (): string => {
    talk.speak(people, she, 0, 0, 0, false, false);
    return talk.said!.line;
  };
  const wait = (seconds: number): void => {
    for (let left = seconds; left > 0; left -= FRAME_S) talk.frame(FRAME_S);
  };
  return { talk, mind, answer, wait, spoken };
}

describe("given somebody in the street who can be heard", () => {
  it("when he speaks to her three times, then she says out loud what he reads, word for word", () => {
    const { answer, spoken } = street();
    const read = [answer(), answer(), answer()];
    expect(spoken.join("|")).toBe(read.join("|"));
  });
});

describe("given somebody in the street he speaks to again and again until she says goodbye", () => {
  // mutation: sed -i '/^    this.resident = -1;/d' src/game/engine/engine-onfoot-talk.ts
  it("when he gets into a car and out again, or stands about for a while, then she begins anew as at first", () => {
    const { talk, answer, wait } = street();
    const first = answer();
    expect([answer(), answer()].at(-1), "control: her third").toBe(GOODBYE);
    talk.hush();
    expect(answer(), "after his ride, however long: the chat's clock stands still at the wheel").toBe(first);
    expect([answer(), answer()].at(-1), "control: goodbye again").toBe(GOODBYE);
    wait(CHAT_OVER_S);
    expect(answer(), "after a while on foot").toBe(first);
  });

  // mutation: sed -i 's/^      thought: this.thought,/      thought: people.minds?.minds.aloud(resident) ?? null,/' src/game/engine/engine-onfoot-talk.ts
  it("when something comes to her mind between two answers, then she does not say her first one twice", () => {
    const { mind, answer } = street();
    const first = answer();
    mind.thought = "I'm starving.";
    expect(answer(), "her second").not.toBe(first);
  });
});
