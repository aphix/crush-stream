import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../../ai/civilians/civilian-constants.ts";
import { sizeOf } from "../../ai/civilians/crowd-poses.ts";
import { FACE_HEIGHT_M, HASH16, KIND_LIFE, PULSE_CAPACITY, hash16 } from "../civilian-gaze-constants.ts";
import { STIMULUS } from "../civilian-gaze.ts";
import { AskLog, type ThoughtNow } from "./ask-log.ts";
import { IdeaAsker } from "./idea-asker.ts";
import { NEEDLE_WEIGHTS, type FromNeedle, type ToNeedle } from "./minds-protocol.ts";
import { MindsWorld, hourKey, readGroup, readResident } from "./minds-read.ts";
import { Situation, fitsSituation, pickFallback, situationChoices, situationQuery, situationTools } from "./thought-situation.ts";
import { THOUGHT, Thought, VERDICT, VERDICT_WORDS, readCall, thoughtAloud, thoughtLine } from "./thought-tools.ts";

/** The Needle worker as the Minds talk to it (a `Worker`; a test hands in a stand-in that counts). Its maker returns null where none can start. */
export type NeedleWorker = {
  postMessage(message: ToNeedle): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromNeedle>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

/** A call that has not answered in this many seconds ends the worker: the measured desktop call is 2-6 s, a loaded phone's up to ~49 s (OPEN_WORLD.md "Minds"). */
const ASK_BUDGET_S = 15;
/** Needle is asked for at most one idea in this long (s): a core is not to be held for good. The first comes this long after it is turned on. */
const IDEA_EVERY_S = 20;
/** After a call ran out of time, no new one for this long (s): a box that slow would only queue more. */
const SLOW_BACKOFF_S = 60;
/** How long a thought's look holds her (s), and how it ranks against her own picks (0-1): above an idle glance, under a crash's pulse (tuned by feel). */
const THOUGHT_HOLD_S = 2.5;
const THOUGHT_URGENCY = 0.5;
/** A group is the shown people within this many metres of a pulse, at most `GROUP_MAX` of them, at least `GROUP_MIN` (tuned by feel: one side of a street). */
const GROUP_METRES = 15;
const GROUP_MAX = 12;
const GROUP_MIN = 2;
/** A group's heads turn one after another: this much later per person, plus up to `STAGGER_JITTER_S` of her own (tuned by feel). */
const STAGGER_STEP_S = 0.15;
const STAGGER_JITTER_S = 0.4;
/** The stimulus table is read for new pulses this often (Hz), the look-at panel's own rate. */
const SCAN_HZ = 4;
/** A pulse younger than this (s) is new: one scan's interval, plus one more so a pulse born just after a scan is still new at the next. */
const FRESH_S = 2 / SCAN_HZ;
/** A pulse of the same kind within this many metres of one already taken is the same pulse. */
const SAME_PULSE_METRES = 2;
/** Pulses a group thinks about together. */
const PULSE_KINDS: readonly number[] = [STIMULUS.crash, STIMULUS.knock, STIMULUS.gunshot];
const NOT_SCHEDULED = -1;
const NO_HOUR = -1;

/** One ask of the model for one resident (`sit.resident`): the hour it was asked in (`NO_HOUR`: no ask), her thought's stamp then, and the situation its answer must fit. */
class Ask {
  hour = NO_HOUR;
  stamp = 0;
  readonly sit = new Situation();

  copyFrom(other: Ask): void {
    this.hour = other.hour;
    this.stamp = other.stamp;
    this.sit.copyFrom(other.sit);
  }
}

/**
 * What the residents think, singly when the look-at panel rests on one and together when a pulse (a crash, a knock, a shot) turns a group, as one panel
 * line each and a look on the gaze (`attend`). A cheap deterministic pick answers at once and always; when the Minds setting is on, Needle 2 in a worker
 * is asked once for a single resident's moment and its answer, if it names a thought that fits, replaces the pick. A group's thought is the pick alone.
 * Thoughts are presentation only; on the machine that has the city the same worker is asked for an idea now and then (`IdeaAsker`), and one somebody takes is all that reaches the brain.
 */
export class CrowdMinds {
  /** Per resident: the game hour her thought was had in, and the thought (tool, argument, and the purpose a "plans" thought names). */
  readonly thoughtHour: Int32Array;
  readonly thoughtTool: Uint8Array;
  readonly thoughtArg: Uint8Array;
  readonly thoughtPurpose: Int16Array;
  /** What became of the model's answers, by `VERDICT`. */
  readonly verdicts = new Int32Array(Object.keys(VERDICT).length);
  /** Each ask once it is settled, for the debug view. */
  readonly log = new AskLog();
  /** What people make of Needle's ideas, and the question about one that is out. */
  readonly ideas: IdeaAsker;
  /** Per resident, 1 when her thought is the model's own. */
  private readonly thoughtOwn: Uint8Array;
  /** Per resident, bumped by every thought she is given: an answer asked over an older thought is not taken. */
  private readonly thoughtStamp: Uint32Array;
  private readonly createWorker: () => NeedleWorker | null;
  private on = false;
  private worker: NeedleWorker | null = null;
  private ready = false;
  /** Why the model is off for the session; null while it is not. */
  private failure: string | null = null;
  private seconds = 0;
  private backoffUntil = 0;
  private scanAcc = 0;
  private nextId = 1;
  /** When the ask that is out was sent (s), a thought's (`flight`) or an idea's (`ideas`): one at a time. */
  private sentAt = 0;
  private ideaDueAt = 0;
  private readonly flight = new Ask();
  private readonly queued = new Ask();
  private readonly sit = new Situation();
  private readonly pick = new Thought();
  private readonly rulesPick = new Thought();
  private readonly world: MindsWorld;
  /** Looks scheduled for a group: when each turns (s on the Minds' clock, `NOT_SCHEDULED` none) and at what. */
  private readonly attendAt: Float64Array;
  private readonly attendPoint: Float32Array;
  private scheduled = 0;
  /** Pulses already taken (as many as the gaze table can hold): kind, spot and when (s). */
  private readonly pulseKind = new Uint8Array(PULSE_CAPACITY);
  private readonly pulseX = new Float32Array(PULSE_CAPACITY);
  private readonly pulseZ = new Float32Array(PULSE_CAPACITY);
  private readonly pulseAt = new Float64Array(PULSE_CAPACITY).fill(-Infinity);
  private pulseNext = 0;
  /** The members of the group being gathered. */
  private readonly members = new Int32Array(GROUP_MAX);

  constructor(capacity: number, world: MindsWorld, createWorker: () => NeedleWorker | null) {
    this.world = world;
    this.createWorker = createWorker;
    this.ideas = new IdeaAsker(capacity);
    this.thoughtHour = new Int32Array(capacity).fill(NO_HOUR);
    this.thoughtTool = new Uint8Array(capacity);
    this.thoughtArg = new Uint8Array(capacity);
    this.thoughtPurpose = new Int16Array(capacity);
    this.thoughtOwn = new Uint8Array(capacity);
    this.attendAt = new Float64Array(capacity).fill(NOT_SCHEDULED);
    this.attendPoint = new Float32Array(capacity * 3);
    this.thoughtStamp = new Uint32Array(capacity);
  }

  /** The Minds setting: off ends the worker and drops what was asked; on lets the next thought ask (nothing loads before then). */
  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.ideaDueAt = this.seconds + IDEA_EVERY_S;
    if (on) return;
    this.endWorker();
    this.queued.hour = NO_HOUR;
  }

  /** The panel's thought line for resident `resident`, whom the eye rests on: her thought this hour, picked now (and the model asked) if she has none yet. */
  lookAt(resident: number): string | null {
    const { state, poses } = this.world;
    if (state === null || poses === null || resident < 0 || resident >= this.thoughtHour.length) return null;
    const hour = hourKey(this.world.tick);
    if (this.thoughtHour[resident] !== hour) {
      readResident(this.sit, this.world, state, poses, resident);
      pickFallback(this.sit, this.pick);
      this.keep(resident, hour, this.pick, this.sit.purpose, 0);
      this.attendFor(resident, this.pick, this.sit);
      if (this.on) this.ask(hour);
    }
    return thoughtLine(this.thoughtTool[resident]!, this.thoughtArg[resident]!, this.thoughtPurpose[resident]!);
  }

  /** Resident `resident`'s thought this hour (`lookAt`) as she says it to somebody, null when it is not one she would say. */
  aloud(resident: number): string | null {
    return this.lookAt(resident) === null ? null : thoughtAloud(this.thoughtTool[resident]!, this.thoughtArg[resident]!);
  }

  /** Thoughts the model was asked for so far. */
  get asked(): number {
    return this.nextId - 1 - this.ideas.asked;
  }

  private get isAsking(): boolean {
    return this.flight.hour !== NO_HOUR || this.ideas.resident >= 0;
  }

  /** Resident `resident`'s thought this hour and whose it is; null when she has had none, which this does not change (`lookAt` does). */
  thoughtNow(resident: number): ThoughtNow | null {
    if (this.thoughtHour[resident] !== hourKey(this.world.tick)) return null;
    const text = thoughtLine(this.thoughtTool[resident]!, this.thoughtArg[resident]!, this.thoughtPurpose[resident]!);
    const inFlight = this.flight.hour !== NO_HOUR && this.flight.sit.resident === resident;
    const waiting = this.worker !== null && this.queued.hour !== NO_HOUR && this.queued.sit.resident === resident;
    return { text, by: this.thoughtOwn[resident] === 1 ? "needle" : inFlight || waiting ? "thinking" : "rules" };
  }

  /** The idea Needle had for resident `resident`'s next step and what she made of it, from its asking until she has decided again; null for nearly everybody. */
  ideaNow(resident: number): ThoughtNow | null {
    const { state } = this.world;
    if (this.ideas.resident === resident) return { text: "Needle has an idea for her", by: "thinking" };
    const ask = this.log.latestOf(resident).find(({ kind }) => kind === "decision");
    if (state === null || ask === undefined || ask.pick === null || state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.decisionCount]! > ask.decision + 1) return null;
    // Her answer comes before the idea: a label over a head cuts a long line short.
    return { text: `Needle's idea (${ask.became}): ${ask.pick}`, by: "needle" };
  }

  /** Whether the model can answer, and if not why, in the debug view's words; null while the setting is off. */
  status(): string | null {
    if (!this.on) return null;
    if (this.failure !== null) return `failed: ${this.failure}`;
    if (this.seconds < this.backoffUntil) return `resting ${Math.ceil(this.backoffUntil - this.seconds)} s: an answer took over ${ASK_BUDGET_S} s`;
    if (this.worker === null) return "on, loads at its first question";
    if (!this.ready) return "loading the model";
    return this.isAsking ? "ready, thinking" : "ready";
  }

  /** One frame: the scheduled looks whose time has come turn, a call over its budget ends the worker, and at `SCAN_HZ` the gaze's table is read for new pulses and somebody is looked for to have an idea, when one is due. Allocates nothing unless a pulse is new or an idea due. */
  frame(dt: number): void {
    this.seconds += dt;
    if (this.isAsking && this.seconds - this.sentAt > ASK_BUDGET_S) this.timeOut();
    if (this.scheduled > 0) this.turnScheduled();
    this.scanAcc += dt;
    if (this.scanAcc < 1 / SCAN_HZ) return;
    this.scanAcc = 0;
    this.scanPulses();
    if (this.on && this.world.ideas !== null && this.seconds >= this.ideaDueAt) this.askForIdea();
  }

  /** Asks for an idea if Needle has nothing else to do; the look panel's own ask comes first. */
  private askForIdea(): void {
    if (this.failure !== null || this.isAsking || this.queued.hour !== NO_HOUR || this.seconds < this.backoffUntil) return;
    if (this.worker === null) this.startWorker();
    if (!this.ready) return;
    const question = this.ideas.next(this.world);
    if (question === null) return;
    this.ideaDueAt = this.seconds + IDEA_EVERY_S;
    this.post(question.query, question.tools);
  }

  /** `own`: 1 for a thought of the model's, 0 for the rules'. */
  private keep(resident: number, hour: number, thought: Thought, purpose: number, own: number): void {
    this.thoughtHour[resident] = hour;
    this.thoughtTool[resident] = thought.tool;
    this.thoughtArg[resident] = thought.arg;
    this.thoughtPurpose[resident] = purpose;
    this.thoughtOwn[resident] = own;
    this.thoughtStamp[resident]!++;
  }

  /** Her look for a thought: a look at something turns her to it; any other thought leaves her gaze its own. */
  private attendFor(resident: number, thought: Thought, sit: Situation): void {
    const row = thought.tool === THOUGHT.look_at ? sit.seenRow(thought.arg) : -1;
    if (row >= 0) this.world.gaze?.attend(resident, sit.seenX[row]!, sit.seenY[row]!, sit.seenZ[row]!, THOUGHT_HOLD_S, THOUGHT_URGENCY);
  }

  /** Puts an ask about `sit` next in line (the newest wins the one free slot) and sends it if the model is idle. */
  private ask(hour: number): void {
    this.queued.hour = hour;
    this.queued.stamp = this.thoughtStamp[this.sit.resident]!;
    this.queued.sit.copyFrom(this.sit);
    this.send();
  }

  private send(): void {
    if (this.failure !== null || this.queued.hour === NO_HOUR || this.isAsking || this.seconds < this.backoffUntil) return;
    if (this.worker === null) this.startWorker();
    if (!this.ready) return;
    this.flight.copyFrom(this.queued);
    this.queued.hour = NO_HOUR;
    this.post(situationQuery(this.flight.sit), situationTools(this.flight.sit));
  }

  private post(query: string, tools: string): void {
    this.sentAt = this.seconds;
    this.worker?.postMessage({ kind: "ask", id: this.nextId++, query, tools });
  }

  private startWorker(): void {
    const worker = this.createWorker();
    if (worker === null) {
      this.fail("this browser cannot start a module worker");
      return;
    }
    this.worker = worker;
    this.ready = false;
    worker.onmessage = (event) => this.hear(event.data);
    worker.onerror = (event) => this.fail(event.message);
    worker.postMessage({ kind: "load", url: NEEDLE_WEIGHTS.url, sha256: NEEDLE_WEIGHTS.sha256 });
  }

  private endWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.flight.hour = NO_HOUR;
    this.ideas.resident = -1;
  }

  /** The worker could not load or run the model: the fallback answers for the rest of the session, said once in the console. */
  private fail(message: string): void {
    console.error("Crush Stream Minds: Needle is off for this session", message);
    // A worker whose script did not load says so with no message at all.
    this.failure = message ? message.split("\n", 1)[0]! : "its worker did not start";
    this.endWorker();
  }

  private timeOut(): void {
    if (this.flight.hour === NO_HOUR) this.settleIdea(null);
    else this.settle(null, VERDICT.late);
    this.endWorker();
    this.backoffUntil = this.seconds + SLOW_BACKOFF_S;
  }

  private hear(message: FromNeedle): void {
    if (message.kind === "failed") {
      this.fail(message.message);
      return;
    }
    if (message.kind === "ready") {
      this.ready = true;
      this.send();
      return;
    }
    if (message.id !== this.nextId - 1 || !this.isAsking) {
      this.verdicts[VERDICT.late]!++;
      return;
    }
    if (this.flight.hour === NO_HOUR) this.settleIdea(message.text);
    else this.take(message.text);
    this.flight.hour = NO_HOUR;
    this.send();
  }

  private settleIdea(answer: string | null): void {
    const { state } = this.world;
    if (state !== null) this.log.add(this.ideas.settle(this.world, state, answer, this.seconds - this.sentAt));
  }

  /** The model's answer for the ask in flight: kept when it names a thought tool with a closed argument that fits the moment asked about, and her thought is still the one it was asked over (a group's may have replaced it since); else the fallback stands. */
  private take(text: string): void {
    const ask = this.flight;
    const resident = ask.sit.resident;
    let verdict = readCall(text, this.pick);
    if (verdict === VERDICT.taken && !fitsSituation(ask.sit, this.pick)) verdict = VERDICT.absent;
    if (verdict === VERDICT.taken && this.thoughtStamp[resident] !== ask.stamp) verdict = VERDICT.overtaken;
    this.settle(text, verdict);
    if (verdict !== VERDICT.taken) return;
    this.keep(resident, ask.hour, this.pick, ask.sit.purpose, 1);
    this.attendFor(resident, this.pick, ask.sit);
  }

  /** Counts and files the ask in flight: `answer` is the model's words (null: none in time), its pick in `pick` where the verdict says one was read. The rest is worked out again from the situation the ask kept. */
  private settle(answer: string | null, verdict: number): void {
    this.verdicts[verdict]!++;
    const { sit } = this.flight;
    const { pick, rulesPick } = this;
    pickFallback(sit, rulesPick);
    const isRead = verdict === VERDICT.taken || verdict === VERDICT.absent || verdict === VERDICT.overtaken;
    this.log.add({
      kind: "thought",
      resident: sit.resident,
      decision: -1,
      who: sit.who,
      query: situationQuery(sit),
      choices: situationChoices(sit),
      answer,
      pick: isRead ? thoughtLine(pick.tool, pick.arg, sit.purpose) : null,
      rules: thoughtLine(rulesPick.tool, rulesPick.arg, sit.purpose),
      became: VERDICT_WORDS[verdict]!,
      differs: verdict === VERDICT.taken && (pick.tool !== rulesPick.tool || pick.arg !== rulesPick.arg),
      seconds: this.seconds - this.sentAt,
    });
  }

  /** A group's thought: each member keeps it for the hour and turns in her own time, to the pulse for a look, to the next of them for a remark. */
  private fanOut(count: number, hour: number, thought: Thought, sit: Situation): void {
    const members = this.members;
    for (let rank = 0; rank < count; rank++) {
      const resident = members[rank]!;
      this.keep(resident, hour, thought, -1, 0);
      if (thought.tool === THOUGHT.ignore) continue;
      const toward = thought.tool === THOUGHT.look_at ? -1 : members[(rank + 1) % count]!;
      this.schedule(resident, rank, toward, sit);
    }
  }

  private schedule(resident: number, rank: number, toward: number, sit: Situation): void {
    const poses = this.world.poses;
    const point = this.attendPoint;
    if (toward >= 0 && poses !== null) {
      point[resident * 3] = poses.x[toward]!;
      point[resident * 3 + 1] = poses.feetY[toward]! + FACE_HEIGHT_M * sizeOf(poses, toward);
      point[resident * 3 + 2] = poses.z[toward]!;
    } else {
      point[resident * 3] = sit.seenX[0]!;
      point[resident * 3 + 1] = sit.seenY[0]!;
      point[resident * 3 + 2] = sit.seenZ[0]!;
    }
    if (this.attendAt[resident] === NOT_SCHEDULED) this.scheduled++;
    this.attendAt[resident] = this.seconds + rank * STAGGER_STEP_S + (STAGGER_JITTER_S * hash16(resident, this.nextId)) / HASH16;
  }

  private turnScheduled(): void {
    const gaze = this.world.gaze;
    const at = this.attendAt;
    const point = this.attendPoint;
    for (let resident = 0; resident < at.length && this.scheduled > 0; resident++) {
      const when = at[resident]!;
      if (when === NOT_SCHEDULED || when > this.seconds) continue;
      at[resident] = NOT_SCHEDULED;
      this.scheduled--;
      gaze?.attend(resident, point[resident * 3]!, point[resident * 3 + 1]!, point[resident * 3 + 2]!, THOUGHT_HOLD_S, THOUGHT_URGENCY);
    }
  }

  /** New crash, knock or shot pulses in the gaze's table each start a group thought. */
  private scanPulses(): void {
    const { gaze, poses } = this.world;
    if (gaze === null || poses === null) return;
    const table = gaze.stimuli;
    for (let row = 0; row < table.count; row++) {
      const kind = table.kind[row]!;
      if (!PULSE_KINDS.includes(kind) || table.life[row]! < KIND_LIFE[kind]! - FRESH_S || this.knownPulse(kind, table.x[row]!, table.z[row]!)) continue;
      this.notePulse(kind, table.x[row]!, table.z[row]!);
      this.groupAround(poses, kind, table.salience[row]!, table.x[row]!, table.y[row]!, table.z[row]!);
    }
  }

  private knownPulse(kind: number, x: number, z: number): boolean {
    for (let at = 0; at < this.pulseKind.length; at++) {
      if (this.pulseKind[at] !== kind || this.seconds - this.pulseAt[at]! > KIND_LIFE[kind]!) continue;
      const dx = this.pulseX[at]! - x;
      const dz = this.pulseZ[at]! - z;
      if (dx * dx + dz * dz < SAME_PULSE_METRES * SAME_PULSE_METRES) return true;
    }
    return false;
  }

  private notePulse(kind: number, x: number, z: number): void {
    const at = this.pulseNext;
    this.pulseNext = (at + 1) % this.pulseKind.length;
    this.pulseKind[at] = kind;
    this.pulseX[at] = x;
    this.pulseZ[at] = z;
    this.pulseAt[at] = this.seconds;
  }

  private groupAround(poses: NonNullable<MindsWorld["poses"]>, kind: number, salience: number, x: number, y: number, z: number): void {
    const members = this.members;
    let count = 0;
    let metres = 0;
    for (let resident = 0; resident < poses.count && count < GROUP_MAX; resident++) {
      if (poses.shown[resident] === 0) continue;
      const dx = poses.x[resident]! - x;
      const dz = poses.z[resident]! - z;
      const distance = Math.sqrt(dx * dx + dz * dz);
      if (distance > GROUP_METRES) continue;
      members[count++] = resident;
      metres += distance;
    }
    if (count < GROUP_MIN) return;
    readGroup(this.sit, this.world, count, kind, salience, metres / count, x, y, z);
    pickFallback(this.sit, this.pick);
    this.fanOut(count, hourKey(this.world.tick), this.pick, this.sit);
  }
}
