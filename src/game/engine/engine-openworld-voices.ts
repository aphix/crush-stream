import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { ADULT_AGE, SCHOOL_AGE, TEEN_AGE, WALK_AGE } from "../ai/civilians/civilian-ages.ts";
import { dayOf, tickAt } from "../ai/civilians/civilian-clock.ts";
import { NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { residentDraws } from "../ai/civilians/civilian-draws.ts";
import { insidePlace } from "../ai/civilians/civilian-look.ts";
import { holderOf } from "../ai/civilians/civilian-roles.ts";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import { radioRole } from "../ai/civilians/feed-signs.ts";
import { groupOf } from "../ai/civilians/society-groups.ts";
import { sideOf } from "../ai/civilians/society-radio.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { voiceGain } from "../kernel/voice-range.ts";
import { type CityVoice, RANK } from "../present/city-voice.ts";
import { type Moment, type Says, SPOKEN_LINES, type SpokenLine } from "../present/speech-lines.ts";
import { MOUTHS_HEARD, type SpokenHeard } from "../present/spoken-sound.ts";
import { voiceOfPerson } from "./person-voice.ts";

/** What the start of an activity has her say. */
const MOMENT_OF = new Map<number, Moment>([
  [ACTIVITY.hit, "struck"],
  [ACTIVITY.bump, "bumped"],
  [ACTIVITY.recoil, "startled"],
]);
/** How often she says something then. */
const CHANCE: Readonly<Record<Moment, number>> = { thrown: 0.95, struck: 0.9, bumped: 0.6, startled: 0.4, sawHurt: 0.8 };
/** A clip that is older than this (s) when it is first seen did not begin now. */
const JUST_BEGUN_S = 0.3;
/** Who has said something is quiet for so long (s), and what somebody said is not said again by anybody for so long. */
const QUIET_S = 4;
const UNUSED_S = 12;
/** A cry made ahead comes at once, another may take so long (s) or is not said; anything longer may take more. */
const CRY_WAIT_S = 0.5;
const LINE_WAIT_S = 0.7;
/** What is said to him may take so long (s): the words stand on the screen already. */
const TO_HIM_WAIT_S = 2.5;
/** The cries of so many people nearest to him, within this (m), are made ahead, looked at so often (s). */
const AHEAD_PEOPLE = 4;
const AHEAD_M = 25;
const AHEAD_EVERY_S = 1;
const TAKES = 2;
/** Whoever is within so many metres of somebody hurt may remark on it, so long (s) after, and not again for so long. */
const WITNESS_M = 12;
const REMARK_AFTER_S = 1.3;
const REMARK_EVERY_S = 8;
/** What a witness does then has nothing to do with it. */
const FIGHTING: ReadonlySet<number> = new Set([ACTIVITY.hit, ACTIVITY.swing, ACTIVITY.block]);
/** Up to this age somebody laughs at a thing like that. */
const YOUNG_AGE = 30;
/** Over this much aggression somebody is a hothead: about one in five. */
const HOT = 0.63;
/** A mouth over the feet (m) of a grown-up. */
const MOUTH_M = 1.6;
/** Who is so much (m) higher or lower in the same house is on another floor. */
const FLOOR_M = 2.5;
const NOBODY = -1;

/** `text`: what is being said, for the captions; `isPinned`: heard from where it was said, wherever she goes; `wait`: the line may take so many seconds more to come. */
type Mouth = SpokenHeard & { text: string; resident: number; isPinned: boolean; x: number; y: number; z: number; wait: number };
const newMouth = (): Mouth => ({ line: null, at: 0, pace: 1, away: Infinity, radios: [], text: "", resident: NOBODY, isPinned: false, x: 0, y: 0, z: 0, wait: 0 });

/** The people of the city who say something out loud where he can hear it. Reads what is drawn, so every machine finds it by itself; who says it and which line are drawn from the city's seed, the person and the moment. */
export class StreetVoices {
  readonly mouths: readonly Mouth[] = Array.from({ length: MOUTHS_HEARD }, newMouth);
  private readonly voice: CityVoice;
  private city: CivilianCrowd | null = null;
  /** What each was doing in the frame before, and for how long (s). */
  private doing = new Uint8Array(0);
  private since = new Float32Array(0);
  /** When each last said something, and each line was last said, on this clock (s). */
  private spokeAt = new Float64Array(0);
  private readonly saidAt = new Float64Array(SPOKEN_LINES.length).fill(-Infinity);
  private clock = 0;
  private sinceAhead = AHEAD_EVERY_S;
  /** Who was hurt last and where, until somebody remarks on it at `remarkAt` on the clock. */
  private readonly hurt = { resident: NOBODY, isChild: false, x: 0, y: 0, z: 0 };
  private remarkAt = -Infinity;
  /** Where he hears from, in the last frame. */
  private readonly ear = { x: 0, y: 0, z: 0 };
  private isRadioOn = false;

  constructor(voice: CityVoice) {
    this.voice = voice;
  }

  /** Once a frame: what an ear at (x, y, z) hears, `dt` s after the last, with sounds played at `rate`. `isRadioOn`: the radio's host is heard too. */
  frame(crowd: CivilianCrowd | null, x: number, y: number, z: number, isRadioOn: boolean, dt: number, rate: number): readonly SpokenHeard[] {
    if (crowd === null || this.voice.phase !== "on") {
      this.silence();
      this.city = null;
      return this.mouths;
    }
    if (crowd !== this.city) this.moveTo(crowd);
    this.clock += dt;
    this.ear.x = x;
    this.ear.y = y;
    this.ear.z = z;
    this.isRadioOn = isRadioOn;
    this.sinceAhead += dt;
    if (this.sinceAhead >= AHEAD_EVERY_S) this.makeAhead(crowd);
    this.watch(crowd);
    if (this.hurt.resident !== NOBODY && this.clock >= this.remarkAt) this.remark(crowd);
    for (let at = 0; at < this.mouths.length; at++) this.follow(this.mouths[at]!, crowd, dt, rate);
    return this.mouths;
  }

  /** `resident` is thrown off her feet or shot at (x, y, z), the ground under her. */
  thrown(resident: number, x: number, y: number, z: number): void {
    const crowd = this.city;
    if (crowd === null || resident >= crowd.state.capacity) return;
    this.speak(crowd, resident, "thrown", x, y, z, true);
    this.noteHurt(crowd, resident, x, y, z);
  }

  /** `resident` says `text` to this machine's player, `after` so many seconds: before anything else, over whoever speaks. */
  sayToHim(resident: number, text: string, after = 0): void {
    const crowd = this.city;
    if (crowd === null || crowd.isAnimal(resident)) return;
    const { poses } = crowd;
    const mouth = this.mouths.find((one) => one.resident === resident) ?? this.mouths.find((one) => one.line === null) ?? this.mouths[0]!;
    this.spokeAt[resident] = this.clock;
    this.open(mouth, crowd, resident, text, RANK.toHim, 0, poses.x[resident]!, poses.feetY[resident]!, poses.z[resident]!);
    mouth.at = -after;
    mouth.wait = TO_HIM_WAIT_S + after;
  }

  private moveTo(crowd: CivilianCrowd): void {
    this.silence();
    this.city = crowd;
    this.hurt.resident = NOBODY;
    this.doing = new Uint8Array(crowd.state.capacity);
    this.since = new Float32Array(crowd.state.capacity);
    this.spokeAt = new Float64Array(crowd.state.capacity).fill(-Infinity);
  }

  private silence(): void {
    for (let at = 0; at < this.mouths.length; at++) hush(this.mouths[at]!);
  }

  /** Whoever has just begun something that has her cry out. */
  private watch(crowd: CivilianCrowd): void {
    const { shown, activity, activityClock, x, feetY, z } = crowd.poses;
    const { doing, since } = this;
    for (let resident = 0; resident < doing.length; resident++) {
      const code = shown[resident] === 1 ? activity[resident]! : ACTIVITY.none;
      const clock = activityClock[resident]!;
      const hasBegun = code !== doing[resident] || clock < since[resident]!;
      doing[resident] = code;
      since[resident] = clock;
      if (!hasBegun || clock > JUST_BEGUN_S) continue;
      const moment = MOMENT_OF.get(code);
      if (moment !== undefined) this.speak(crowd, resident, moment, x[resident]!, feetY[resident]!, z[resident]!, false);
      if (moment === "struck") this.noteHurt(crowd, resident, x[resident]!, feetY[resident]!, z[resident]!);
    }
  }

  private noteHurt(crowd: CivilianCrowd, resident: number, x: number, y: number, z: number): void {
    if (this.hurt.resident !== NOBODY || this.clock - this.remarkAt < REMARK_EVERY_S || crowd.isAnimal(resident) || !this.isHeard(crowd, resident, x, y, z)) return;
    this.hurt.resident = resident;
    this.hurt.isChild = crowd.poses.age[resident]! < ADULT_AGE;
    this.hurt.x = x;
    this.hurt.y = y;
    this.hurt.z = z;
    this.remarkAt = this.clock + REMARK_AFTER_S;
  }

  /** One of those who saw somebody hurt has something to say to it: drawn among those he can hear who have a line for it. Without one the next to be hurt is looked at right away. */
  private remark(crowd: CivilianCrowd): void {
    const { hurt } = this;
    const { state, poses } = crowd;
    const tick = tickAt(crowd.crowdSeconds);
    let witness = NOBODY;
    let first = Infinity;
    for (let resident = 0; resident < this.doing.length; resident++) {
      if (poses.shown[resident] !== 1 || resident === hurt.resident || FIGHTING.has(this.doing[resident]!)) continue;
      if (hypot3(poses.x[resident]! - hurt.x, poses.feetY[resident]! - hurt.y, poses.z[resident]! - hurt.z) > WITNESS_M || crowd.isAnimal(resident)) continue;
      const turn = residentDraws(state.seed, resident, STREAM.witness, tick)();
      if (turn >= first || !this.saysOf(crowd, resident, "sawHurt").some(hasRemark) || !this.mayTalk(crowd, resident, poses.x[resident]!, poses.feetY[resident]!, poses.z[resident]!)) continue;
      first = turn;
      witness = resident;
    }
    hurt.resident = NOBODY;
    if (witness === NOBODY) this.remarkAt = -Infinity;
    else this.speak(crowd, witness, "sawHurt", poses.x[witness]!, poses.feetY[witness]!, poses.z[witness]!, false);
  }

  /** Whether `resident` at (x, y, z) can be heard here at all. */
  private isHeard(crowd: CivilianCrowd, resident: number, x: number, y: number, z: number): boolean {
    return voiceGain(hypot3(x - this.ear.x, y + MOUTH_M - this.ear.y, z - this.ear.z)) > 0 && this.isInTheSameRoom(crowd, resident, x, y, z);
  }

  /** Whether `resident` can be heard and has not only just said something. */
  private mayTalk(crowd: CivilianCrowd, resident: number, x: number, y: number, z: number): boolean {
    return this.clock - this.spokeAt[resident]! >= QUIET_S && this.isHeard(crowd, resident, x, y, z);
  }

  private speak(crowd: CivilianCrowd, resident: number, moment: Moment, x: number, y: number, z: number, isPinned: boolean): void {
    const mouth = this.freeMouth();
    if (mouth === null || crowd.isAnimal(resident) || !this.mayTalk(crowd, resident, x, y, z)) return;
    const { state } = crowd;
    const tick = tickAt(crowd.crowdSeconds);
    const draw = residentDraws(state.seed, resident, STREAM.said, tick);
    if (draw() > CHANCE[moment]) return;
    const line = this.lineFor(moment, this.saysOf(crowd, resident, moment), draw());
    if (line === null) return;
    const take = line.cry === true ? Math.floor(draw() * TAKES) : 0;
    this.spokeAt[resident] = this.clock;
    this.saidAt[SPOKEN_LINES.indexOf(line)] = this.clock;
    this.open(mouth, crowd, resident, line.say, RANK.cry, take, x, y, z);
    mouth.isPinned = isPinned;
    mouth.wait = line.cry === true ? CRY_WAIT_S : LINE_WAIT_S;
  }

  /** `mouth` is `resident`'s from now on, who stands at (x, y, z) and says `text`. */
  private open(mouth: Mouth, crowd: CivilianCrowd, resident: number, text: string, rank: number, take: number, x: number, y: number, z: number): void {
    const { voice, pace } = voiceOfPerson(crowd.state, resident, tickAt(crowd.crowdSeconds));
    mouth.line = this.voice.ask(text, voice, rank, take);
    mouth.at = 0;
    mouth.pace = pace;
    mouth.text = text;
    mouth.resident = resident;
    mouth.isPinned = false;
    mouth.x = x;
    mouth.y = y + MOUTH_M * Math.min(1, crowd.poses.age[resident]! / ADULT_AGE);
    mouth.z = z;
  }

  private freeMouth(): Mouth | null {
    let free: Mouth | null = null;
    let busy = this.isRadioOn ? 1 : 0;
    for (let at = 0; at < this.mouths.length; at++) {
      if (this.mouths[at]!.line === null) free = this.mouths[at]!;
      else busy++;
    }
    return busy < MOUTHS_HEARD ? free : null;
  }

  /** One of the lines `sayer` has for `moment` that nobody has said lately; null when there is none. */
  private lineFor(moment: Moment, says: readonly Says[], draw: number): SpokenLine | null {
    const fits = SPOKEN_LINES.filter((line, at) => line.when.includes(moment) && line.who.some((who) => says.includes(who)) && this.clock - this.saidAt[at]! > UNUSED_S);
    return fits[Math.floor(draw * fits.length)] ?? null;
  }

  /** As whom `resident` speaks at `moment`: for a witness, whom she is with and what she likes counts. */
  private saysOf(crowd: CivilianCrowd, resident: number, moment: Moment): Says[] {
    const sayer = sayerOf(crowd, resident);
    if (sayer === null) return [];
    if (moment !== "sawHurt") return [sayer];
    const { state, poses } = crowd;
    const says: Says[] = [sayer];
    const age = poses.age[resident]!;
    if (this.doing[resident] === ACTIVITY.leadChild) says.push("withChild");
    else if (age >= TEEN_AGE && groupOf(state, resident) !== null) says.push("withFriends");
    // Nobody laughs at a child that is hurt.
    if (age >= TEEN_AGE && age < YOUNG_AGE && !this.hurt.isChild) says.push("young");
    const host = holderOf(state, radioRole(state));
    if (age >= ADULT_AGE && host >= 0 && host !== resident && sideOf(state, resident, host, dayOf(tickAt(crowd.crowdSeconds), state.startHour)) > 0) says.push("fan");
    return says;
  }

  /** Whether nothing but air is between him and her: both in the street, or on one floor of one house. */
  private isInTheSameRoom(crowd: CivilianCrowd, resident: number, x: number, y: number, z: number): boolean {
    const { map, ints } = crowd.state;
    const { ear } = this;
    const place = ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    if (place !== NO_PLACE && insidePlace(map, place, x, z)) return insidePlace(map, place, ear.x, ear.z) && Math.abs(y + MOUTH_M - ear.y) < FLOOR_M;
    return !map.places.some((_, at) => insidePlace(map, at, ear.x, ear.z));
  }

  /** The mouth goes with her; its line comes, or is given up, and ends. */
  private follow(mouth: Mouth, crowd: CivilianCrowd, dt: number, rate: number): void {
    const { line } = mouth;
    if (line === null) return;
    if (line.samples === null) {
      mouth.wait -= dt;
      if (mouth.wait < 0) hush(mouth);
      return;
    }
    mouth.at += dt * rate;
    if (mouth.at * mouth.pace >= line.samples.length / line.rate) {
      hush(mouth);
      return;
    }
    const { poses } = crowd;
    if (!mouth.isPinned && poses.shown[mouth.resident] === 1) {
      mouth.x = poses.x[mouth.resident]!;
      mouth.z = poses.z[mouth.resident]!;
    }
    mouth.away = hypot3(mouth.x - this.ear.x, mouth.y - this.ear.y, mouth.z - this.ear.z);
  }

  /** The cries of whoever is nearest, before they are needed: pain does not wait. */
  private makeAhead(crowd: CivilianCrowd): void {
    this.sinceAhead = 0;
    const { shown, x, feetY, z } = crowd.poses;
    const near: { resident: number; away: number }[] = [];
    for (let resident = 0; resident < this.doing.length; resident++) {
      if (shown[resident] !== 1) continue;
      const away = hypot3(x[resident]! - this.ear.x, feetY[resident]! - this.ear.y, z[resident]! - this.ear.z);
      if (away < AHEAD_M && !crowd.isAnimal(resident)) near.push({ resident, away });
    }
    near.sort((one, other) => one.away - other.away);
    const tick = tickAt(crowd.crowdSeconds);
    // Everybody's cries once before anybody's a second time.
    for (let take = 0; take < TAKES; take++) for (const { resident } of near.slice(0, AHEAD_PEOPLE)) this.askAhead(crowd, resident, take, tick);
  }

  private askAhead(crowd: CivilianCrowd, resident: number, take: number, tick: number): void {
    const sayer = sayerOf(crowd, resident);
    if (sayer === null) return;
    const { voice } = voiceOfPerson(crowd.state, resident, tick);
    for (const line of SPOKEN_LINES) if (line.cry === true && line.who.includes(sayer)) this.voice.ask(line.say, voice, RANK.ahead, take);
  }
}

const hasRemark = (who: Says): boolean => SPOKEN_LINES.some((line) => line.when.includes("sawHurt") && line.who.includes(who));

/** As whom `resident` speaks; null for one too small to. A child calls for its mother before it goes to school, or with its grown-up beside it. */
function sayerOf(crowd: CivilianCrowd, resident: number): Says | null {
  const age = crowd.poses.age[resident]!;
  if (age < WALK_AGE) return null;
  if (age < SCHOOL_AGE) return "littleOne";
  if (age < ADULT_AGE) return crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.guardian] === NO_PLACE ? "minor" : "littleOne";
  return traitOf(crowd.state, resident, TRAIT.aggression) > HOT ? "hothead" : "grownUp";
}

function hush(mouth: Mouth): void {
  mouth.line = null;
  mouth.resident = NOBODY;
  mouth.away = Infinity;
}
