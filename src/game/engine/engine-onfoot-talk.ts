import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { moodOf, residentFirstName } from "../ai/civilians/civilian-mood.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { FACE_HEIGHT_M, STIMULUS } from "../present/civilian-gaze-constants.ts";
import { speechLine } from "../present/speech-lines.ts";
import type { OpenWorldDirector } from "./engine-openworld.ts";

/** The open world's people as this machine draws them, and what its player did to them. */
export type PeopleHere = Pick<OpenWorldDirector, "city" | "personSpot" | "pet" | "feedAnimal" | "seatTaken" | "places" | "ways" | "isClosed" | "streetCounter" | "didHarm" | "wallBetween" | "gaze" | "minds" | "downed" | "rangeKeeper">;

/** A line stays up this long (s): the longest is read in about three. Tuned by feel. */
const SAID_S = 3.5;
/** She looks at him this long (s), over everything but nothing: more urgent than a crash's pulse at its loudest she would not be (0-1). Tuned by feel. */
const LOOK_S = 3;
const LOOK_URGENCY = 0.95;
/** Speaking to her again within this long (s) is the same chat: her next line. Tuned by feel. */
const CHAT_S = 20;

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

  /** Resident `resident` turns to him at (x, z), his face `down` m lower than when he stands, and says her next line; `gun`, `cup`: he has one in his hand. */
  speak(people: PeopleHere, resident: number, x: number, z: number, down: number, gun: boolean, cup: boolean): void {
    const crowd = people.city;
    if (crowd === null) return;
    this.turn = resident === this.resident && this.sinceSpoke < CHAT_S ? this.turn + 1 : 0;
    if (this.turn === 0) this.thought = people.minds?.minds.aloud(resident) ?? null;
    this.resident = resident;
    this.sinceSpoke = 0;
    const facts = {
      resident,
      mood: moodOf(crowd.state, resident, tickAt(crowd.crowdSeconds)),
      gun,
      cup,
      trouble: people.didHarm,
      thought: this.thought,
    };
    // After her thought, whose own look (a passing car) would else turn her away from him.
    this.tell(people, crowd, resident, speechLine(facts, this.turn), x, z, down);
  }

  /** Resident `resident` turns to him at (x, z) and says `line`. */
  tell(people: PeopleHere, crowd: CivilianCrowd, resident: number, line: string, x: number, z: number, down: number): void {
    this.said = { name: residentFirstName(crowd.state, resident), line };
    this.saidLeft = SAID_S;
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
