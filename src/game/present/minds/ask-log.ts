/** What Needle is asked for: a thought of the moment, or a say in what she does next. */
type AskKind = "thought" | "decision";

/** One question put to Needle and what became of it, in the debug view's words; written once, when it is settled. */
export type NeedleAsk = {
  kind: AskKind;
  resident: number;
  /** Which of her decisions an idea is for, by her count of them; -1 for a thought. */
  decision: number;
  who: string;
  /** The sentence it was asked, and what it could answer. */
  query: string;
  choices: string;
  /** Its own words; null when it ran out of time. */
  answer: string | null;
  /** What it picked, null when no pick could be read, and what the rules alone pick. */
  pick: string | null;
  rules: string;
  became: string;
  /** Its pick was taken and is not the rules'. */
  differs: boolean;
  seconds: number;
};

/** A thought as the debug view shows it: the rules', the rules' while Needle still thinks about it, or Needle's own. */
export type ThoughtNow = { text: string; by: "rules" | "thinking" | "needle" };

const ASKS_KEPT = 32;

/** The last `ASKS_KEPT` settled asks, newest first, and how many thoughts ever differed from the rules. */
export class AskLog {
  readonly asks: NeedleAsk[] = [];
  differed = 0;

  add(ask: NeedleAsk): void {
    this.asks.unshift(ask);
    if (this.asks.length > ASKS_KEPT) this.asks.pop();
    if (ask.differs && ask.kind === "thought") this.differed++;
  }

  /** The newest ask of each kind about `resident`. */
  latestOf(resident: number): NeedleAsk[] {
    const hers = this.asks.filter((ask) => ask.resident === resident);
    return hers.filter((ask, at) => hers.findIndex((other) => other.kind === ask.kind) === at);
  }
}
