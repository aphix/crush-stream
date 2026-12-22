import type { PostField } from "../world/posts.ts";
import type { Reader, Writer } from "./codec.ts";

/** A keyframe's course section holds at most this many leaning posts; the ones past it stand upright in a replay. */
export const MAX_LEANS = 64;
/** The knocked props' byte count says with this bit that the leaning posts follow: a course with none writes nothing for them. */
const LEANS_FOLLOW = 0x8000;
/** Numbers a leaning post in `CourseKey.leans`: its prop's index, its lean (rad) as a plan vector and how far it was bent in all (rad, `PostField.bent`). */
export const LEAN_ROW = 4;
/** Its bytes: the index as a u16, the others as f32s. */
const LEAN_BYTES = 14;
/** No lean and no bending is past this (rad): a post breaks long before it. */
const LEAN_MOST = 1.6;

/** What a keyframe holds of its course's props: a bit per prop off its spot (bit q of byte b: prop 8b + q) and `LEAN_ROW` numbers per post that leans. */
export type CourseKey = { knocked: Uint8Array; leans: Float32Array };

/** The most bytes `writeCourseKey` writes for `props` props. */
export function courseKeyBytes(props: number): number {
  return 2 + ((props + 7) >> 3) + 1 + MAX_LEANS * LEAN_BYTES;
}

/** The course section of a keyframe: `knocks` (a flag per prop, null off a course) and the posts of `posts` that lean. Allocates nothing. */
export function writeCourseKey(w: Writer, knocks: Uint8Array | null, posts: PostField | null): void {
  const nb = knocks ? (knocks.length + 7) >> 3 : 0;
  let leaning = 0;
  if (knocks && posts) for (let slot = 0; slot < posts.count && leaning < MAX_LEANS; slot++) if (posts.leans(slot) && knocks[posts.prop[slot]!] === 0) leaning++;
  w.u16(leaning > 0 ? nb | LEANS_FOLLOW : nb);
  for (let b = 0; b < nb; b++) {
    let v = 0;
    for (let q = 0; q < 8 && b * 8 + q < knocks!.length; q++) v |= knocks![b * 8 + q]! << q;
    w.u8(v);
  }
  if (leaning === 0) return;
  w.u8(leaning);
  for (let slot = 0; leaning > 0; slot++) {
    const prop = posts!.prop[slot]!;
    if (!posts!.leans(slot) || knocks![prop] !== 0) continue;
    leaning--;
    w.u16(prop);
    w.f32s(posts!.leanX, 1, slot);
    w.f32s(posts!.leanZ, 1, slot);
    w.f32s(posts!.bent, 1, slot);
  }
}

/** Reads a keyframe's course section; throws a RangeError on one no build writes (a clip may come from a peer). */
export function readCourseKey(r: Reader): CourseKey {
  const head = r.u16();
  const knocked = new Uint8Array(head & ~LEANS_FOLLOW);
  for (let b = 0; b < knocked.length; b++) knocked[b] = r.u8();
  const count = (head & LEANS_FOLLOW) === 0 ? 0 : r.u8();
  if (count > MAX_LEANS) throw new RangeError("too many leaning posts");
  const leans = new Float32Array(count * LEAN_ROW);
  for (let at = 0; at < leans.length; at += LEAN_ROW) {
    leans[at] = r.u16();
    for (let axis = 1; axis < LEAN_ROW; axis++) {
      const lean = r.fin32();
      if (Math.abs(lean) > LEAN_MOST) throw new RangeError("a post's lean");
      leans[at + axis] = lean;
    }
  }
  return { knocked, leans };
}
