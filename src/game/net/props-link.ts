import { readCourseKey, type CourseKey } from "./course-key.ts";
import { MSG, type Reader, type Writer } from "./codec.ts";
import { type MovedProps, readMovedProps } from "./moved-props.ts";
import type { NetGame, NetRace } from "./net-ports.ts";

/** The seconds after a guest was seated, for the first time or again, through which every keyframe carries the props: its reliable channel can open later. */
const JOIN_S = 10;
/** Most messages a guest holds before their draw time comes; each tells the whole state, so the oldest goes first. */
const MAX_HELD = 16;
/** What a message says is news of this moment for this long (s) after the host sent it. */
const FRESH_S = 2;

/** Per prop off its spot, in the bits over the first how often it stood up again (mod 128), and in the first (`TAKEN_AWAY`) whether it is taken away; one with neither is left out. */
export type Repairs = ReadonlyMap<number, number>;
export const TAKEN_AWAY = 1;

/** Writes the `Repairs` of the props that are `knocked`: a count, then 3 bytes each. */
export function writeRepairs(w: Writer, knocked: Uint8Array, repairs: Uint8Array): void {
  const at = w.off;
  let count = 0;
  w.u16(0);
  for (let i = 0; i < knocked.length; i++) {
    if (knocked[i] === 0 || repairs[i] === 0) continue;
    w.u16(i);
    w.u8(repairs[i]!);
    count++;
  }
  const end = w.off;
  w.off = at;
  w.u16(count);
  w.off = end;
}

function readRepairs(r: Reader): Repairs {
  const repairs = new Map<number, number>();
  for (let count = r.u16(); count > 0; count--) repairs.set(r.u16(), r.u8());
  return repairs;
}

/** The host's props at host clock `time` (s) as `MSG.props`: the course's id, then which of its props are off their spots, which posts lean (`writeCourseKey`), where its bins are (`MovedProps`) and what was mended (`Repairs`). */
export function writeProps(w: Writer, race: Pick<NetRace, "courseId" | "writeProps">, time: number): void {
  w.off = 0;
  w.u8(MSG.props);
  w.f64(time);
  w.str(race.courseId);
  race.writeProps(w);
}

/** The host's end of `MSG.props`: says when a prop was knocked, leaned or stood up since the last message went out. */
export class PropsOutbox {
  private sent = -1;
  private repeatUntil = -Infinity;

  /** A guest was seated at `now` (s), for the first time or again. */
  joined(now: number): void {
    this.repeatUntil = now + JOIN_S;
  }

  /** Whether the props go out now: `serial` moved (`NetRace.propsSerial`), or a guest joined lately and this is a `keyframe`. */
  due(serial: number, now: number, keyframe: boolean): boolean {
    if (serial === this.sent && !(keyframe && now < this.repeatUntil)) return false;
    this.sent = serial;
    return true;
  }

  reset(): void {
    this.sent = -1;
    this.repeatUntil = -Infinity;
  }
}

type Heard = { time: number; course: string; key: CourseKey; moved: MovedProps; repairs: Repairs };

/**
 * The host's props as a guest has heard of them: each message waits for the guest's draw time, as a thrown driver does (`EjectQueue`), so a post falls as the car drawn here reaches it. The newest one due
 * is kept and applied once its course is the one shown and no reel plays, and again after either was not so.
 */
export class PropsQueue {
  private readonly held: Heard[] = [];
  private newest: Heard | null = null;
  private applied = false;
  /** The props here have followed the host's without a gap: what the next message changes has only now happened. */
  private following = false;

  clear(): void {
    this.following = false;
    this.held.length = 0;
    this.newest = null;
    this.applied = false;
  }

  /** Queues the message `r` holds; a malformed one is a RangeError (`NetPlay.receive` drops it). */
  take(r: Reader): void {
    r.off = 1;
    const time = r.f64();
    if (!Number.isFinite(time)) throw new RangeError("props clock");
    const course = r.str();
    const key = readCourseKey(r);
    const moved = readMovedProps(r);
    const repairs = readRepairs(r);
    if (r.off !== r.length) throw new RangeError("props length");
    if (this.held.length === MAX_HELD) {
      this.held.shift();
      this.following = false;
    }
    this.held.push({ time, course, key, moved, repairs });
  }

  /** The guest draws host clock `rt` (s): its props stand, lean and lie as the host's did then. */
  due(rt: number, game: Pick<NetGame, "race" | "reelPlaying">): void {
    while (this.held.length > 0 && this.held[0]!.time <= rt) {
      this.newest = this.held.shift()!;
      this.applied = false;
      if (rt - this.newest.time > FRESH_S) this.following = false;
    }
    if (this.newest === null) return;
    const race = game.race();
    if (race === null || race.courseId !== this.newest.course || game.reelPlaying()) {
      this.applied = false;
      this.following = false;
      return;
    }
    if (this.applied) return;
    this.applied = true;
    const fresh = this.following;
    this.following = true;
    race.hearProps(this.newest.key, this.newest.moved, fresh, this.newest.repairs);
  }
}
