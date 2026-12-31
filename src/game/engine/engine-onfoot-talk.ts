import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { dayOf, tickAt } from "../ai/civilians/civilian-clock.ts";
import { DAYS_PER_WEEK, HOURS_PER_GAME_DAY, PURPOSE, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { purposeNow } from "../ai/civilians/civilian-leg.ts";
import { moodOf, residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { opinionOf } from "../ai/civilians/rumor-memory.ts";
import { tellPlayer } from "../ai/civilians/rumor-words.ts";
import { HABITS } from "../ai/civilians/society-idle.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { FootHud } from "../hud/hud-store.ts";
import { FACE_HEIGHT_M, STIMULUS } from "../present/civilian-gaze-constants.ts";
import { speechLine } from "../present/speech-lines.ts";
import type { OpenWorldDirector } from "./engine-openworld.ts";

/** The open world's people as this machine draws them, and what its player did to them. */
export type PeopleHere = Pick<OpenWorldDirector, "city" | "saysToHim" | "personSpot" | "pet" | "feedAnimal" | "seatTaken" | "places" | "ways" | "isClosed" | "streetCounter" | "hasPartyFood" | "didHarm" | "takeCopWord" | "ownPlayer" | "wallBetween" | "gaze" | "minds" | "downed" | "rangeKeeper" | "canCallParty" | "callParty">;

/** A line stays up this long (s): the longest is read in about three. Tuned by feel. */
const SAID_S = 3.5;
/** She looks at him this long (s), over everything but nothing: more urgent than a crash's pulse at its loudest she would not be (0-1). Tuned by feel. */
const LOOK_S = 3;
const LOOK_URGENCY = 0.95;
/** Who has heard of him looks at him from this near (m), and says so from this near, at most this often (s). Tuned by feel. */
const STARE_M = 9;
const REMARK_M = 3.5;
/** On his floor: her feet at most this far (m) over or under his. */
const SAME_FLOOR_M = 1.5;
const REMARK_EVERY_S = 30;
const STARES_EVERY_S = 1;
/** Speaking to her again within this long (s) is the same chat: her next line. Tuned by feel. */
const CHAT_S = 20;
/** The days as a city counts them (`startWeekday`). */
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** Standing about or walking she can be spoken to, or seated; in a fight, a car's door, cuffs or a call she cannot. */
const TALKS_WHILE = new Set<number>([ACTIVITY.none, ACTIVITY.idle, ACTIVITY.talk, ACTIVITY.sit, ACTIVITY.sitSteps, ACTIVITY.leadDog, ACTIVITY.grill, ...HABITS]);

/** Whether `resident` has an ear for him, and a word: awake, and neither running nor fighting nor in the middle of something. */
export function wouldTalk({ poses, state }: CivilianCrowd, resident: number): boolean {
  if (!TALKS_WHILE.has(poses.activity[resident]!)) return false;
  const purpose = purposeNow(state, resident);
  return purpose !== PURPOSE.flee && purpose !== PURPOSE.fight;
}

/** What residents say to the player: which line comes next, the head that turns to him, and the words on the screen. Drawing only: the city's rows are read, never written. */
export class OnFootTalk {
  /** What was last said to him, while it shows. */
  said: FootHud["said"] = null;
  private saidLeft = 0;
  private resident = -1;
  private turn = 0;
  private sinceSpoke = Infinity;
  /** What was on her mind as the chat began: said first or not in it, or a thought that comes later has her say a line twice. */
  private thought: string | null = null;
  private rumor: string | null = null;
  private shuns = false;
  private sinceStare = 0;
  private sinceRemark = Infinity;

  frame(dt: number): void {
    this.sinceSpoke += dt;
    this.saidLeft -= dt;
    if (this.saidLeft <= 0) this.said = null;
  }

  /** He is off the street: the words on the screen go, and whoever he spoke to begins anew the next time, since `sinceSpoke` counts only while he is on foot. */
  hush(): void {
    this.said = null;
    this.resident = -1;
  }

  /** Whoever near him at (x, `feet`, z), his face `down` m lower than when he stands, has heard of him and would talk to him looks at him; once in a while the nearest with no wall between says it to his face. Looked for `STARES_EVERY_S` apart. */
  notice(people: PeopleHere, x: number, feet: number, z: number, down: number, dt: number): void {
    this.sinceStare += dt;
    this.sinceRemark += dt;
    const crowd = people.city;
    if (this.sinceStare < STARES_EVERY_S || crowd === null) return;
    this.sinceStare = 0;
    const { state, poses } = crowd;
    const tick = tickAt(crowd.crowdSeconds);
    let nearest = -1;
    let least = REMARK_M;
    for (let resident = 0; resident < poses.count; resident++) {
      if (poses.shown[resident] === 0 || !wouldTalk(crowd, resident)) continue;
      const metres = hypot2(poses.x[resident]! - x, poses.z[resident]! - z);
      if (metres > STARE_M || Math.abs(poses.feetY[resident]! - feet) > SAME_FLOOR_M || opinionOf(state, resident, people.ownPlayer, tick) === null) continue;
      this.face(people, crowd, resident, x, z, down);
      if (metres >= least || people.wallBetween(x, feet + FACE_HEIGHT_M - down, z, poses.x[resident]!, poses.feetY[resident]! + FACE_HEIGHT_M, poses.z[resident]!)) continue;
      least = metres;
      nearest = resident;
    }
    if (nearest < 0 || this.said !== null || this.sinceRemark < REMARK_EVERY_S) return;
    this.sinceRemark = 0;
    this.tell(people, crowd, nearest, tellPlayer(state, nearest, people.ownPlayer, tick)!, x, z, down);
  }

  /** Resident `resident` turns to him at (x, z), his face `down` m lower than when he stands, and says her next line; `gun`, `cup`: he has one in his hand. */
  speak(people: PeopleHere, resident: number, x: number, z: number, down: number, gun: boolean, cup: boolean): void {
    const crowd = people.city;
    if (crowd === null) return;
    this.turn = resident === this.resident && this.sinceSpoke < CHAT_S ? this.turn + 1 : 0;
    const tick = tickAt(crowd.crowdSeconds);
    if (this.turn === 0) {
      this.thought = people.minds?.minds.aloud(resident) ?? null;
      this.rumor = tellPlayer(crowd.state, resident, people.ownPlayer, tick);
      this.shuns = opinionOf(crowd.state, resident, people.ownPlayer, tick) === "bad";
    }
    this.resident = resident;
    this.sinceSpoke = 0;
    const facts = {
      resident,
      mood: moodOf(crowd.state, resident, tick),
      gun,
      cup,
      trouble: people.didHarm,
      thought: this.thought,
      rumor: this.rumor,
      shuns: this.shuns,
    };
    // After her thought, whose own look (a passing car) would else turn her away from him.
    this.tell(people, crowd, resident, speechLine(facts, this.turn), x, z, down);
  }

  /** He asks `cook`, who grills at the block party, for another one: there will be, and she says when. */
  askParty(people: PeopleHere, cook: number, x: number, z: number, down: number): void {
    const { city } = people;
    if (city === null) return;
    const party = people.callParty(cook);
    if (party === null) return;
    const { startHour, startWeekday } = city.state;
    const day = dayOf(party.from, startHour);
    const hour = (party.from / TICKS_PER_GAME_HOUR + startHour) % HOURS_PER_GAME_DAY;
    this.tell(people, city, cook, `Another one? Sure! ${WEEKDAYS[(day + startWeekday) % DAYS_PER_WEEK]}, ${hour - 12} PM. Tell everybody!`, x, z, down);
  }

  /** Resident `resident` turns to him at (x, z) and says `line`. */
  tell(people: PeopleHere, crowd: CivilianCrowd, resident: number, line: string, x: number, z: number, down: number): void {
    this.said = { name: residentFirstName(crowd.state, resident), line };
    this.saidLeft = SAID_S;
    people.saysToHim(resident, line);
    this.face(people, crowd, resident, x, z, down);
  }

  /** `name`, who is no resident, says `line`. */
  hear(name: string, line: string): void {
    this.said = { name, line };
    this.saidLeft = SAID_S;
  }

  /** Resident `resident` turns to him at (x, z), and her look goes with him as he moves; while he sits (`down` over 0) it stays there: his body waits undrawn where he left it. */
  face(people: PeopleHere, crowd: CivilianCrowd, resident: number, x: number, z: number, down: number): void {
    people.gaze?.gaze.attend(resident, x, crowd.poses.feetY[resident]! + FACE_HEIGHT_M - down, z, LOOK_S, LOOK_URGENCY, down > 0 ? STIMULUS.attend : STIMULUS.player);
  }
}
