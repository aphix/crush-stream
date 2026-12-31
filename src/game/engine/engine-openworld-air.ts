import { DECISION_HZ, GENDER, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { RADIO_FOUNDER } from "../ai/civilians/civilian-cast.ts";
import { dayOf, tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { insidePlace } from "../ai/civilians/civilian-look.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { type AirStory, radioLine } from "../ai/civilians/rumor-words.ts";
import { hearsStory, sideOf, storyOnAir } from "../ai/civilians/society-radio.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { clamp01 } from "../kernel/scalar.ts";
import { voiceGain } from "../kernel/voice-range.ts";
import { type AirHeard, type AirTap, RADIOS_HEARD } from "../present/air-sound.ts";
import type { RadioVoice } from "../present/radio-voice.ts";
import { DEE_VOICE, type VoiceName } from "../present/voice-model.ts";
import { OPEN_HZ } from "./engine-openworld-music.ts";

/** A story is spoken this long (s) after it came on: by then its line is made on most machines, and all of them say it at the same second. One made later than the second is not said. */
const LEAD_S = 2.5;
const LATE_S = 5;
/** Who listens is looked up this often (s). */
const LOOKED_UP_S = 1;
/** No two radios are heard that are so near (m) each other that both would be one. */
const APART_M = 4;
/** Somebody's mouth, and what he carries, are this high (m) over his feet; a sitting host's mouth. */
const HAND_Y = 1.2;
const DOOR_Y = 1.5;
/** Who is this much (m) under her mouth, in the same house, is in a room below the roof she sits on. */
const FLOOR_M = 2;
/** A radio out of doors is heard this far (m). */
const RADIO_REACH = 22;
/** How a radio is heard: `gain` beside it, half of that at `half` (m), none at `reach`, and the pitches (Hz) that come through beside it and at its reach. */
type Hearing = { gain: number; half: number; reach: number; near: number; far: number };
const IN_HAND: Hearing = { gain: 0.6, half: 3, reach: RADIO_REACH, near: 7000, far: 2000 };
const CAR_WINDOW: Hearing = { gain: 0.7, half: 3, reach: RADIO_REACH, near: 1100, far: 350 };
const SAME_ROOM: Hearing = { gain: 0.9, half: 6, reach: 30, near: 12000, far: 5000 };
const THROUGH_WALL: Hearing = { gain: 0.5, half: 4, reach: 18, near: 800, far: 300 };
/** How fast a radio's level goes to what it should be (time constant, s), and the level under which it may become another radio. */
const FADE_TAU_S = 0.15;
const FADED = 0.01;
/** The numbers of the cars' radios among those of the residents. */
const CAR_KEY = 1 << 16;
const NOBODY = -1;

type Slot = AirTap & { key: number };
const newSlot = (): Slot => ({ key: NOBODY, gain: 0, cutoff: OPEN_HZ, x: 0, y: 0, z: 0 });

/** The cars: who of the city drives each, whose radio it has, and whether that is on. */
type AirCars = {
  cars(): readonly { readonly group: { readonly position: { readonly x: number; readonly y: number; readonly z: number } } }[];
  driverOf(car: number): number;
  ownerOf(car: number): number;
  isOn(car: number): boolean;
};

/** What the ear hears of the pirate radio: the host herself on her roof, and the radios of whoever likes her show and is up. Reads the city's rows, writes none. */
export class AirWaves {
  readonly heard: Omit<AirHeard, "radios"> & { readonly radios: readonly Slot[] } = { line: null, at: -1, away: Infinity, radios: Array.from({ length: RADIOS_HEARD }, newSlot) };
  private readonly cars: AirCars;
  private readonly voice: RadioVoice;
  /** By resident: whether she is for the show, and whether she hears this story. */
  private likes = new Uint8Array(0);
  private listens = new Uint8Array(0);
  private story: AirStory | null = null;
  private sinceLookedUp = Infinity;
  /** The city all this is of: in another there may be fewer people. */
  private city: CivilianCrowd | null = null;
  /** The line that was made late, and by how much (s) all of it is shifted. */
  private lateLine = NOBODY;
  private late = 0;
  /** The nearest radios of this frame. */
  private readonly found = Array.from({ length: RADIOS_HEARD }, newSlot);
  private readonly probe = newSlot();

  constructor(cars: AirCars, voice: RadioVoice) {
    this.cars = cars;
    this.voice = voice;
  }

  /** Once a frame: what an ear at (x, y, z), in car `myCar` (-1: none), hears; `dt` s after the last. */
  frame(crowd: CivilianCrowd | null, x: number, y: number, z: number, myCar: number, dt: number): AirHeard {
    const { heard } = this;
    heard.line = null;
    if (crowd === null || this.voice.phase !== "on") {
      this.silence();
      return heard;
    }
    if (crowd !== this.city) {
      this.city = crowd;
      this.story = null;
      this.sinceLookedUp = LOOKED_UP_S;
    }
    this.sinceLookedUp += dt;
    if (this.sinceLookedUp >= LOOKED_UP_S) this.lookUp(crowd.state, tickAt(crowd.crowdSeconds));
    const { story } = this;
    if (story === null) {
      this.silence();
      return heard;
    }
    this.time(story, crowd.crowdSeconds);
    heard.away = heard.line === null ? Infinity : this.awayFrom(crowd, story.host, x, y, z);
    this.findRadios(crowd, x, y, z, myCar);
    this.follow(1 - voiceGain(heard.away), dt);
    return heard;
  }

  /** The story on the air now; a new one is asked for, and who hears it is who the city's own rule says. */
  private lookUp(state: CityState, tick: number): void {
    this.sinceLookedUp = 0;
    const last = this.story;
    const story = storyOnAir(state, tick);
    this.story = story;
    if (story === null || last?.tick === story.tick) return;
    if (this.likes.length !== state.capacity) {
      this.likes = new Uint8Array(state.capacity);
      this.listens = new Uint8Array(state.capacity);
    }
    this.voice.ask(story.tick, radioLine(state, story).line, voiceOf(state, story.host));
    const day = dayOf(tick, state.startHour);
    for (let resident = 0; resident < state.capacity; resident++) {
      this.likes[resident] = sideOf(state, resident, story.host, day) > 0 ? 1 : 0;
      this.listens[resident] = hearsStory(state, resident, story.host, story.slot, tick) ? 1 : 0;
    }
  }

  /** How far into its line the story is. One made too late is left to the caption; one a little late is said whole, that much later. */
  private time(story: AirStory, clock: number): void {
    const { heard, voice } = this;
    if (voice.line?.key !== story.tick) return;
    const at = clock - story.tick / DECISION_HZ - LEAD_S;
    if (this.lateLine !== story.tick) {
      this.lateLine = story.tick;
      this.late = Math.max(0, at);
    }
    if (this.late > LATE_S) return;
    heard.line = voice.line;
    heard.at = at - this.late;
  }

  /** How far (m) the ear is from the host's mouth; Infinity in a room of the house she sits on: walls let no voice through. */
  private awayFrom(crowd: CivilianCrowd, host: number, x: number, y: number, z: number): number {
    const { poses, state } = crowd;
    const mouth = poses.feetY[host]! + HAND_Y;
    const house = state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    if (y < mouth - FLOOR_M && house !== NO_PLACE && insidePlace(state.map, house, x, z)) return Infinity;
    return hypot3(poses.x[host]! - x, mouth - y, poses.z[host]! - z);
  }

  /** The radios nearest to the ear, the loudest first. */
  private findRadios(crowd: CivilianCrowd, x: number, y: number, z: number, myCar: number): void {
    for (let slot = 0; slot < RADIOS_HEARD; slot++) {
      this.found[slot]!.key = NOBODY;
      this.found[slot]!.gain = 0;
    }
    const cars = this.cars.cars();
    for (let car = 0; car < cars.length; car++) this.hearCar(car, cars[car]!.group.position, x, y, z, myCar);
    // The windows are up: in a car he hears its own radio, or none.
    if (myCar >= 0) return;
    const { listens } = this;
    for (let resident = 0; resident < listens.length; resident++) if (listens[resident] === 1) this.hearListener(crowd, resident, x, y, z);
  }

  private hearCar(car: number, at: { readonly x: number; readonly y: number; readonly z: number }, x: number, y: number, z: number, myCar: number): void {
    const isMine = car === myCar;
    if (myCar >= 0 && !isMine) return;
    const person = isMine ? this.cars.ownerOf(car) : this.cars.driverOf(car);
    if (person < 0 || this.likes[person] !== 1 || !this.cars.isOn(car)) return;
    const { probe } = this;
    probe.key = CAR_KEY + car;
    probe.x = at.x;
    probe.y = at.y + HAND_Y;
    probe.z = at.z;
    if (isMine) {
      probe.gain = 1;
      probe.cutoff = OPEN_HZ;
    } else hearFrom(probe, CAR_WINDOW, x, y, z);
    this.keepNearest();
  }

  private hearListener(crowd: CivilianCrowd, resident: number, x: number, y: number, z: number): void {
    const { poses, state } = crowd;
    if (poses.atWheel[resident] === 1) return;
    const { probe } = this;
    const { map } = state;
    const row = resident * RESIDENT_INT_STRIDE;
    const place = state.ints[row + RESIDENT_INT.place]!;
    const isSeen = poses.shown[resident] === 1;
    // On her way, or out in a car: she is nowhere with a radio of her own.
    if (!isSeen && (place === NO_PLACE || crowd.crowdSeconds * DECISION_HZ < Math.max(state.ints[row + RESIDENT_INT.arriveTick]!, state.outOfCars.untilTick[resident]!))) return;
    probe.key = resident;
    if (isSeen) {
      probe.x = poses.x[resident]!;
      probe.y = poses.feetY[resident]! + HAND_Y;
      probe.z = poses.z[resident]!;
      if (hypot2(probe.x - x, probe.z - z) > SAME_ROOM.reach) return;
    }
    const isInside = !isSeen || (place !== NO_PLACE && insidePlace(map, place, probe.x, probe.z));
    const isWithHer = isInside && place !== NO_PLACE && insidePlace(map, place, x, z);
    if (!isSeen || (isInside && !isWithHer)) {
      // Heard from outside it comes by the door; from inside, out of a room he does not see.
      const house = map.places[place]!;
      probe.x = isWithHer ? house.x : house.doorX;
      probe.y = DOOR_Y;
      probe.z = isWithHer ? house.z : house.doorZ;
    }
    hearFrom(probe, isWithHer ? SAME_ROOM : isInside ? THROUGH_WALL : IN_HAND, x, y, z);
    this.keepNearest();
  }

  /** Puts the probed radio among the found ones by its loudness, instead of any it stands beside. */
  private keepNearest(): void {
    const { probe, found } = this;
    if (probe.gain === 0) return;
    let slot = RADIOS_HEARD;
    for (let at = 0; at < RADIOS_HEARD; at++) {
      const other = found[at]!;
      const isBeside = other.key !== NOBODY && hypot2(other.x - probe.x, other.z - probe.z) < APART_M;
      if (isBeside && other.gain >= probe.gain) return;
      if (isBeside || (slot === RADIOS_HEARD && probe.gain > other.gain)) {
        slot = at;
        if (isBeside) break;
      }
    }
    if (slot < RADIOS_HEARD) copySlot(probe, found[slot]!);
  }

  /** Each tap goes on with its radio while that is among the found; one that has lost its own fades out before it takes another. `share`: what the host's own voice leaves to the radios. */
  private follow(share: number, dt: number): void {
    const { radios } = this.heard;
    const { found } = this;
    const step = 1 - Math.exp(-dt / FADE_TAU_S);
    for (let at = 0; at < radios.length; at++) {
      const tap = radios[at]!;
      let source = slotOf(found, tap.key);
      if (source === null && tap.gain < FADED) {
        source = this.unheard();
        tap.gain = 0;
        tap.key = source?.key ?? NOBODY;
      }
      const target = source === null ? 0 : source.gain * share;
      if (source !== null) {
        tap.x = source.x;
        tap.y = source.y;
        tap.z = source.z;
        tap.cutoff = source.cutoff;
      }
      tap.gain += (target - tap.gain) * step;
      if (target === 0 && tap.gain < FADED) tap.gain = 0;
    }
  }

  /** The loudest found radio no tap has. */
  private unheard(): Slot | null {
    let best: Slot | null = null;
    for (let at = 0; at < RADIOS_HEARD; at++) {
      const one = this.found[at]!;
      if (one.key !== NOBODY && slotOf(this.heard.radios, one.key) === null && (best === null || one.gain > best.gain)) best = one;
    }
    return best;
  }

  private silence(): void {
    const { heard } = this;
    heard.at = -1;
    heard.away = Infinity;
    for (let at = 0; at < heard.radios.length; at++) heard.radios[at]!.gain = 0;
  }
}

/** Dee has her own voice; whoever has the show after her one that suits him or her, the same on every machine. */
function voiceOf(state: CityState, host: number): VoiceName {
  if (state.cast[host]?.member.key === RADIO_FOUNDER) return DEE_VOICE;
  if (state.ints[host * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] !== GENDER.female) return "sterling";
  return host % 2 === 0 ? "delia" : "bryony";
}

function slotOf(slots: readonly Slot[], key: number): Slot | null {
  if (key === NOBODY) return null;
  for (let at = 0; at < slots.length; at++) if (slots[at]!.key === key) return slots[at]!;
  return null;
}

function copySlot(from: Slot, to: Slot): void {
  to.key = from.key;
  to.gain = from.gain;
  to.cutoff = from.cutoff;
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
}

/** How loud (0 to 1) something is `away` m off that is half as loud at `half` and gone at `reach`. */
function fall(away: number, half: number, reach: number): number {
  return away >= reach ? 0 : (1 - away / reach) / (1 + (away / half) ** 2);
}

function hearFrom(tap: AirTap, how: Hearing, x: number, y: number, z: number): void {
  const away = hypot3(tap.x - x, tap.y - y, tap.z - z);
  tap.gain = how.gain * fall(away, how.half, how.reach);
  tap.cutoff = how.near * (how.far / how.near) ** clamp01(away / how.reach);
}
