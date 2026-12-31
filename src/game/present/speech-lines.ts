import { MOOD, MOOD_WORDS } from "../ai/civilians/civilian-names.ts";
import type { MOODS } from "../ai/civilians/resident-spine.ts";

/** When people say something out loud: thrown off their feet or shot; struck and still standing; bumped into; startled by a near miss or a shot; having just seen somebody hurt. */
export type Moment = "thrown" | "struck" | "bumped" | "startled" | "sawHurt";
/** Who says a line: a grown-up of either temper, one quick to anger, anybody under age, a child with somebody to call for; a grown-up with a child by the hand, one out with friends, one young enough to laugh, one who is for the pirate radio's show. */
export type Says = "grownUp" | "hothead" | "minor" | "littleOne" | "withChild" | "withFriends" | "young" | "fan";
/** One line: when somebody would say it, as the voice reads it, at which moments it fits, who says it. `cry`: so short that it is of use only at once: made ahead for whoever is near, in two ways. */
export type SpokenLine = { readonly about: string; readonly say: string; readonly when: readonly Moment[]; readonly who: readonly Says[]; readonly cry?: true };

const ANY_AGE: readonly Says[] = ["grownUp", "hothead", "minor", "littleOne"];
const GROWN_UPS: readonly Says[] = ["grownUp", "hothead"];
const MINORS: readonly Says[] = ["minor", "littleOne"];

/** What people say out loud. The words are the owner's, spelled as he tried them on the voice: the spelling is how it is said. Nobody under age swears. */
const SPOKEN: Readonly<Record<string, SpokenLine>> = {
  ugg: { about: "the wind knocked out of her", say: "Ugg!", when: ["thrown", "struck"], who: GROWN_UPS, cry: true },
  oof: { about: "a knock that hardly hurts", say: "Oof!", when: ["thrown", "struck", "bumped"], who: GROWN_UPS, cry: true },
  ouch: { about: "it hurts", say: "Ouch!", when: ["thrown", "struck"], who: GROWN_UPS, cry: true },
  holyFuck: { about: "badly hurt, or scared to death", say: "Holy fuck!", when: ["thrown", "struck", "startled"], who: GROWN_UPS, cry: true },
  holyShit: { about: "hurt or scared out of nowhere", say: "Holy shit!", when: ["thrown", "struck", "startled"], who: GROWN_UPS, cry: true },
  stopIt: { about: "being hit, and wanting it to end", say: "Stop it!", when: ["struck"], who: ANY_AGE, cry: true },
  jeez: { about: "annoyed, or just missed", say: "Jeez!", when: ["bumped", "startled"], who: GROWN_UPS, cry: true },
  yourProblem: { about: "bumped into, and ready to argue", say: "What's your problem!?", when: ["bumped"], who: ["hothead"] },
  backOff: { about: "warning somebody who came too close", say: "Back off!", when: ["struck", "bumped"], who: ["hothead"] },
  getAway: { about: "furious with whoever touched him", say: "Get the hell away from me!", when: ["struck", "bumped"], who: ["hothead"] },
  toughGuy: { about: "mocking somebody who pushed him", say: "Looks like we got a tough guy here...", when: ["bumped"], who: ["hothead"] },
  ow: { about: "a child that is hurt", say: "Ow!", when: ["thrown", "struck", "bumped"], who: MINORS, cry: true },
  noFair: { about: "a child that was pushed", say: "Hey! No fair!", when: ["bumped"], who: MINORS },
  growUp: { about: "telling the child at her hand that this is not how one behaves", say: "Don't be like that when you grow up.", when: ["sawHurt"], who: ["withChild"] },
  watchOut: { about: "warning child or friends of somebody dangerous", say: "Watch out for people like that.", when: ["sawHurt"], who: ["withChild", "withFriends"] },
  outOfWay: { about: "taking child or friends past trouble", say: "Let's stay out of their way...", when: ["sawHurt"], who: ["withChild", "withFriends"] },
  lmao: { about: "laughing at somebody who went down", say: "L M A O!", when: ["sawHurt"], who: ["young"] },
  laMao: { about: "laughing at somebody who went down", say: "La Mao!", when: ["sawHurt"], who: ["young"] },
  postThis: { about: "saw something worth posting", say: "I've gotta post this.", when: ["sawHurt"], who: ["young"] },
  callIn: { about: "saw something for the pirate radio's show", say: "Wait until I call in about this on tonight's show.", when: ["sawHurt"], who: ["fan"] },
  mom: { about: "a small child, hurt or afraid", say: "Mom!", when: ["thrown", "struck", "startled"], who: ["littleOne"], cry: true },
};
export const SPOKEN_LINES: readonly SpokenLine[] = Object.values(SPOKEN);

/** What a resident says to the player by mood, two lines each. */
const MOOD_LINES = {
  fine: ["Hey. How's it going?", "Nice day for it."],
  happy: ["Hey there! Good to see you.", "Can't complain today."],
  proud: ["Things are finally going my way.", "Ask me how work is. Go on."],
  sad: ["Not today, okay?", "I've had better weeks."],
  busy: ["Can't stop, sorry.", "Make it quick."],
  exhausted: ["I'm dead on my feet.", "I need about ten hours' sleep."],
  hurt: ["Ow. Don't make me laugh.", "I'm on the mend. Slowly."],
  afraid: ["Did you see that? I'm getting out of here.", "Stay close to the houses."],
  hungry: ["I'd kill for a cheesesteak.", "Know anywhere still open?"],
  lonely: ["Oh! Hi. Nobody ever stops.", "You're good company."],
  restless: ["I've got to get out more.", "Anything going on tonight?"],
  angry: ["What do you want?", "Walk away, pal."],
  annoyed: ["Yeah, yeah.", "This block, I swear."],
  worried: ["Something's not right around here.", "You hear anything?"],
} as const satisfies Record<keyof typeof MOODS, readonly [string, string]>;
const LINES_BY_WORD = new Map<string, readonly string[]>(Object.entries(MOOD_LINES));
/** By `MOOD` code. */
const LINES_OF_MOOD: readonly (readonly string[])[] = MOOD_WORDS.map((word) => LINES_BY_WORD.get(word)!);

const GUN_LINE = "Whoa. Put that away.";
const GUN_PLEA = "Please, just take what you want.";
const TROUBLE_LINES = ["I saw what you did.", "Stay away from me."] as const;
/** To somebody she has heard bad things of. */
const SHUN_LINES = ["I don't want any trouble.", "Just leave me alone."] as const;
const CUP_LINE = "Is that from the Grind?";
/** One line in this many is about the cup in his hand. */
const CUP_EVERY = 4;
/** To whoever helped her up, to him if he knocked her down himself, and woken. */
const THANKS = ["Thank you. I'm all right.", "Oof. Thanks for the hand.", "You're kind. Most people walk by."] as const;
const NO_THANKS = ["Get your hands off me.", "You've done enough."] as const;
const WOKEN = ["Huh? What time is it?", "Mmh. Five more minutes.", "All right, all right. I'm going."] as const;
const GOODBYE = "I've really got to go.";

/** What resident `resident` says to the player who helped her up (`trouble`: he hurt somebody lately, her most likely) or woke her. */
export function helpedLine(resident: number, isWoken: boolean, trouble: boolean): string {
  const lines = isWoken ? WOKEN : trouble ? NO_THANKS : THANKS;
  return lines[resident % lines.length]!;
}

/** What decides what resident `resident` says: her mood (`MOOD`), a gun or a cup in his hand, somebody he hurt lately, the worry or news on her mind and what she has heard (null: none), and whether she heard bad things of him. */
export type SpeechFacts = { resident: number; mood: number; gun: boolean; cup: boolean; trouble: boolean; thought: string | null; rumor: string | null; shuns: boolean };

/** Her `turn`th line (0 the first) of one chat: the gun, then what he did, then what she has heard, of him if anything (with one she shuns that is all), then what is on her mind, then her mood's two, then goodbye. Picked by her number and the turn, so asking twice says the same. */
export function speechLine(facts: SpeechFacts, turn: number): string {
  const { resident, mood, thought, rumor } = facts;
  if (facts.gun) return mood === MOOD.afraid || mood === MOOD.worried ? GUN_PLEA : GUN_LINE;
  if (facts.trouble) return TROUBLE_LINES[(resident + turn) % TROUBLE_LINES.length]!;
  if (facts.cup && !facts.shuns && (resident + turn) % CUP_EVERY === 0) return CUP_LINE;
  const openers = [rumor, thought].filter((line) => line !== null);
  if (turn < openers.length && (turn === 0 || !facts.shuns)) return openers[turn]!;
  if (facts.shuns) return SHUN_LINES[(resident + turn) % SHUN_LINES.length]!;
  const lines = LINES_OF_MOOD[mood]!;
  const spoken = turn - openers.length;
  return spoken < lines.length ? lines[(resident + spoken) % lines.length]! : GOODBYE;
}
