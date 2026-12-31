import { MOOD, MOOD_WORDS } from "../ai/civilians/civilian-names.ts";
import type { MOODS } from "../ai/civilians/resident-spine.ts";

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
const GOODBYE = "I've really got to go.";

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
