import { actorOfSubject } from "../civilians/civilian-constants.ts";
import { COPS_PER_CASE, MAX_CASES, MAX_HELD, MAX_SUBJECTS, RESIDENT_CASES, SUBJECTS_PER_CASE } from "./crime-constants.ts";
import type { Nerve } from "./offence-source.ts";

/** An average person, sober. */
export const blankNerve = (): Nerve => ({ thrill: 0.5, neuroticism: 0.5, aggression: 0.5, discipline: 0.5, sociability: 0.5, strength: 0.5, fitness: 0.5, weight: 0.5, drunk: 0 });

/** A crime or a fight the society holds against someone, a walk across a crossing against the signal a cop saw (the law's own, no society event), or the player on foot chased for one (no suspect slot: `PlayerLaw` keeps it). */
export const CASE_KIND = { crime: 1, fight: 2, jaywalk: 3, player: 4, asked: 5, playerWord: 6 } as const;
/** Whether a case of `kind` is a word in the street and no more: one cop stops her, says his piece or asks his questions, and she goes on. */
export function isWord(kind: number): boolean {
  return kind === CASE_KIND.jaywalk || kind === CASE_KIND.asked || kind === CASE_KIND.playerWord;
}
/** A fight case warns the fighters, then seizes the ones to arrest. */
export const CASE_PHASE = { free: 0, open: 1, warning: 2, seizing: 3 } as const;
/** Where a suspect stands in a case: free slot, still about their day (not yet running), running, hiding, a fighter a cop is closing on, in a cop's hands, let go, cuffed and led away, cuffed and driven to the station in the case's patrol car, standing with her hands out for the cop, talking back to him, fighting him, or fallen over drunk as she ran. */
export const SUBJECT_MODE = { free: 0, atLarge: 1, fleeing: 2, hidden: 3, seizing: 4, gripped: 5, spared: 6, escorted: 7, conveyed: 8, boarding: 9, alighting: 10, surrendered: 11, arguing: 12, fighting: 13, fallen: 14 } as const;
/** Whether a hider is in a house: no (an alley), one she got into with nobody looking (the cops have no door to search), or her own, in at the front before their eyes to come out at the back. */
export const INDOORS = { no: 0, unseen: 1, through: 2 } as const;
/** Where a cuffed suspect is led: along the street a few metres (a map with no police station), to the case's patrol car, or on foot to the station's door. */
export const ESCORT_TO = { street: 0, car: 1, station: 2 } as const;

/** Whether a suspect in `mode` is in a cop's hands, led away, getting into or out of the car, or driven off. */
export function isHeldMode(mode: number): boolean {
  return mode === SUBJECT_MODE.gripped || mode === SUBJECT_MODE.escorted || mode === SUBJECT_MODE.conveyed || mode === SUBJECT_MODE.boarding || mode === SUBJECT_MODE.alighting;
}

/** Every case and suspect the law holds, and the residents it keeps out of the drawn crowd: typed arrays sized once. A case owns subject slots `caseIndex * SUBJECTS_PER_CASE` and the next. */
export class CaseTable {
  readonly phase = new Uint8Array(MAX_CASES);
  readonly kind = new Uint8Array(MAX_CASES);
  /** The wanted spell the case answers (the first suspect's): its draws key on it. */
  readonly offenceTick = new Int32Array(MAX_CASES);
  readonly warnUntil = new Float64Array(MAX_CASES);
  /** The crowd second a suspect of the case last took to her heels: the society knows her as wanted for it a few seconds later. */
  readonly ranAt = new Float64Array(MAX_CASES);
  /** 1 once a cop at the hiding door has searched (one draw per case). */
  readonly searched = new Uint8Array(MAX_CASES);
  /** 1 once a patrol car has been sent for: with the case, or when the chase came to that step. */
  readonly carCalled = new Uint8Array(MAX_CASES);
  /** Whether the case's patrol car has come, and where its cop stepped out (a cuffed suspect is led to it). */
  readonly carHere = new Uint8Array(MAX_CASES);
  readonly carX = new Float64Array(MAX_CASES);
  readonly carZ = new Float64Array(MAX_CASES);
  /** Foot cop numbers per case, -1 for none; the last slot is the patrol car's cop. */
  readonly cops = new Int8Array(MAX_CASES * COPS_PER_CASE).fill(-1);
  /** The actor (car index) of the player on foot a player case chases (`setActor`). */
  private readonly actor = new Int8Array(MAX_CASES).fill(-1);

  readonly resident = new Int32Array(MAX_SUBJECTS).fill(-1);
  readonly mode = new Uint8Array(MAX_SUBJECTS);
  readonly since = new Float64Array(MAX_SUBJECTS);
  /** The crowd second each slot was taken for its suspect (`take`) and never changed after: a release older than it is of an earlier case (`FootLaw.spare`), where `since` moves with every change of mode. */
  readonly openedAt = new Float64Array(MAX_SUBJECTS);
  /** What each suspect does about the police (`WILL`), asked once, and the nerve it came from, which her run and her fists go by too. */
  readonly will = new Uint8Array(MAX_SUBJECTS);
  readonly nerve: readonly Nerve[] = Array.from({ length: MAX_SUBJECTS }, blankNerve);
  readonly fleeSpeed = new Float64Array(MAX_SUBJECTS);
  /** The crowd second a cop last had each runner in sight, and the door she was seen making for, which is no use to her now (-1: none). */
  readonly seenAt = new Float64Array(MAX_SUBJECTS);
  readonly spoiltNode = new Int32Array(MAX_SUBJECTS).fill(-1);
  /** 1 for one who climbed out of a wrecked police car: she runs for home, wherever else she could hide. */
  readonly brokeOut = new Uint8Array(MAX_SUBJECTS);
  /** How each runner means to get away (`GETAWAY`, asked once), the car of the engine's list she goes for (-1: none) and the crowd second she began to get in (Infinity: she has not). */
  readonly getaway = new Uint8Array(MAX_SUBJECTS);
  readonly getawayCar = new Int16Array(MAX_SUBJECTS).fill(-1);
  readonly boardedAt = new Float64Array(MAX_SUBJECTS).fill(Infinity);
  /** Whether each hider is in a house (`INDOORS`). */
  readonly indoors = new Uint8Array(MAX_SUBJECTS);
  readonly hideNode = new Int32Array(MAX_SUBJECTS).fill(-1);
  /** The corner a suspect with no hiding place runs for, kept until reached or a cop is near it (-1: none yet). */
  readonly fleeNode = new Int32Array(MAX_SUBJECTS).fill(-1);
  /** Where each led-away suspect's cop is leading her (`ESCORT_TO`), and the patrol car slot she rides in (-1 none). */
  readonly escortTo = new Uint8Array(MAX_SUBJECTS);
  readonly carOf = new Int8Array(MAX_SUBJECTS).fill(-1);
  /** The cop a suspect is in the hands of. */
  readonly holder = new Int8Array(MAX_SUBJECTS).fill(-1);
  /** 1 for one thrown to the ground (a fighter the cop took down, a runner who fell): a figure lies there in her place. */
  readonly tookDown = new Uint8Array(MAX_SUBJECTS);
  /** Where the suspect was last seen. */
  readonly spotX = new Float64Array(MAX_SUBJECTS);
  readonly spotZ = new Float64Array(MAX_SUBJECTS);

  /** Per resident: the subject slot they hold, -1 none; the wanted spell last taken up. */
  readonly subjectOf: Int32Array;
  readonly handledSpell: Int32Array;
  /** Per resident: the crowd second a cop last saw them jaywalk or stopped them for it (`JAYWALK_AGAIN_SECONDS`). */
  readonly jaywalkAt: Float64Array;
  /** Per resident: the wanted spell a witness's call was seen for, and the tick that call ends: the case opens then. */
  readonly reportSpell: Int32Array;
  readonly reportDue: Int32Array;

  /** Residents kept hidden since a crowd second, until their next walk begins. */
  readonly heldResident = new Int32Array(MAX_HELD).fill(-1);
  readonly heldSince = new Float64Array(MAX_HELD);
  private heldNext = 0;

  constructor(residentCount: number) {
    this.subjectOf = new Int32Array(residentCount).fill(-1);
    this.handledSpell = new Int32Array(residentCount).fill(-1);
    this.jaywalkAt = new Float64Array(residentCount).fill(-Infinity);
    this.reportSpell = new Int32Array(residentCount).fill(-1);
    this.reportDue = new Int32Array(residentCount);
  }

  /** A free case, -1 with none. Residents have `RESIDENT_CASES` of them at once and no more, so one is left for a player. */
  freeCase(isPlayers = false): number {
    let free = -1;
    let residents = 0;
    for (let caseIndex = MAX_CASES - 1; caseIndex >= 0; caseIndex--) {
      if (this.phase[caseIndex] === CASE_PHASE.free) free = caseIndex;
      else if (this.kind[caseIndex] !== CASE_KIND.player) residents++;
    }
    return isPlayers || residents < RESIDENT_CASES ? free : -1;
  }

  /** Takes subject slot `slot` for `resident`, an at-large suspect last seen at (x, z). */
  take(slot: number, resident: number, seconds: number, x: number, z: number): void {
    this.resident[slot] = resident;
    this.mode[slot] = SUBJECT_MODE.atLarge;
    this.since[slot] = seconds;
    this.openedAt[slot] = seconds;
    this.will[slot] = 0;
    this.seenAt[slot] = seconds;
    this.spoiltNode[slot] = -1;
    this.indoors[slot] = 0;
    this.brokeOut[slot] = 0;
    this.getaway[slot] = 0;
    this.getawayCar[slot] = -1;
    this.boardedAt[slot] = Infinity;
    this.hideNode[slot] = -1;
    this.fleeNode[slot] = -1;
    this.carOf[slot] = -1;
    this.holder[slot] = -1;
    this.tookDown[slot] = 0;
    this.spotX[slot] = x;
    this.spotZ[slot] = z;
    this.subjectOf[resident] = slot;
  }

  free(slot: number): void {
    const resident = this.resident[slot]!;
    if (resident >= 0) this.subjectOf[resident] = -1;
    this.resident[slot] = -1;
    this.mode[slot] = SUBJECT_MODE.free;
  }

  /** Subject slot `index` (0 .. SUBJECTS_PER_CASE - 1) of case `caseIndex`. */
  slotOf(caseIndex: number, index: number): number {
    return caseIndex * SUBJECTS_PER_CASE + index;
  }

  /** Whether subject slot `slot` is the player on foot's, held in custody: his case has no resident row. */
  isPlayerSlot(slot: number): boolean {
    return this.kind[Math.floor(slot / SUBJECTS_PER_CASE)] === CASE_KIND.player;
  }

  /** The actor (car index) of the player on foot whose case `caseIndex` is, -1 for any other case. */
  actorOfCase(caseIndex: number): number {
    return this.kind[caseIndex] === CASE_KIND.player ? this.actor[caseIndex]! : -1;
  }

  /** The actor whose case holds subject slot `slot`, -1 when it is not a player's. */
  actorOfSlot(slot: number): number {
    return this.actorOfCase(Math.floor(slot / SUBJECTS_PER_CASE));
  }

  /** The subject slot a log subject names: a resident's, or a player on foot's (`playerSubject`) first slot while his case is open; -1 for none. */
  slotOfSubject(subject: number): number {
    const actor = actorOfSubject(subject);
    if (actor < 0) return this.subjectOf[subject] ?? -1;
    for (let caseIndex = 0; caseIndex < MAX_CASES; caseIndex++) {
      if (this.phase[caseIndex] !== CASE_PHASE.free && this.actorOfCase(caseIndex) === actor) return this.slotOf(caseIndex, 0);
    }
    return -1;
  }

  /** Opens case `caseIndex` as player `actor`'s chase. */
  setActor(caseIndex: number, actor: number): void {
    this.actor[caseIndex] = actor;
  }

  /** Cop slot `index` of case `caseIndex`: the foot cop's number or -1. */
  copAt(caseIndex: number, index: number): number {
    return this.cops[caseIndex * COPS_PER_CASE + index]!;
  }

  setCop(caseIndex: number, index: number, cop: number): void {
    this.cops[caseIndex * COPS_PER_CASE + index] = cop;
  }

  /** Whether a subject slot still has a suspect to deal with (running, hiding, being seized or held). */
  active(slot: number): boolean {
    const mode = this.mode[slot]!;
    return mode !== SUBJECT_MODE.free && mode !== SUBJECT_MODE.spared;
  }

  /** Whether a suspect of case `caseIndex` is in a cop's hands, being led away or driven off: the arrest runs to its end whatever the society hears meanwhile. */
  arresting(caseIndex: number): boolean {
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const mode = this.mode[this.slotOf(caseIndex, index)]!;
      if (isHeldMode(mode)) return true;
    }
    return false;
  }

  /** Whether case `caseIndex` has suspects and every one is in a cop's hands or being led or driven away, none left to catch (so its cops are not called for it and the ones not holding anyone go back); a case with no suspect slot taken (the player's) has none to catch and is not. */
  allCaught(caseIndex: number): boolean {
    let held = false;
    for (let index = 0; index < SUBJECTS_PER_CASE; index++) {
      const mode = this.mode[this.slotOf(caseIndex, index)]!;
      if (isHeldMode(mode)) held = true;
      else if (mode !== SUBJECT_MODE.free && mode !== SUBJECT_MODE.spared) return false;
    }
    return held;
  }

  /** Whether `resident` is kept out of the drawn crowd (`hold`). */
  isHeld(resident: number): boolean {
    return this.heldResident.includes(resident);
  }

  /** Keeps `resident` out of the drawn crowd from crowd second `seconds` until their next walk begins; the oldest hold is dropped when full. No one (-1: the player in custody has no row) is kept. */
  hold(resident: number, seconds: number): void {
    if (resident < 0) return;
    this.heldResident[this.heldNext] = resident;
    this.heldSince[this.heldNext] = seconds;
    this.heldNext = (this.heldNext + 1) % MAX_HELD;
  }
}
