import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { propColliders, solidsOf, type Placed } from "../world/placements.ts";
import type { PostField } from "../world/posts.ts";
import { Reader, Writer } from "./codec.ts";
import { courseKeyBytes, readCourseKey, writeCourseKey, type CourseKey } from "./course-key.ts";

/** Twelve lamp posts in a row: two bytes of knocked bits. */
const LAMPS: readonly Placed[] = Array.from({ length: 12 }, (_, i) => ({ prefab: PREFAB.acornLamp, x: 10 * i, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }));

function course(): { knocks: Uint8Array; posts: PostField } {
  return { knocks: new Uint8Array(LAMPS.length), posts: solidsOf([], propColliders(LAMPS)).posts! };
}

function written(knocks: Uint8Array | null, posts: PostField | null): Uint8Array {
  const w = new Writer(courseKeyBytes(LAMPS.length));
  writeCourseKey(w, knocks, posts);
  return w.done().slice();
}

const read = (bytes: Uint8Array): CourseKey => readCourseKey(new Reader().reset(bytes));

describe("given a course of twelve lamp posts in a keyframe", () => {
  it("when none leans, then the section is its byte count and the knocked bits, as before posts could lean", () => {
    const { knocks, posts } = course();
    knocks[9] = 1;
    const bytes = written(knocks, posts);
    expect(Array.from(bytes), "the bytes").toEqual([2, 0, 0, 2]);
    expect(read(bytes).leans.length, "leans read").toBe(0);
  });

  it("when two lean and one of them has broken since, then the standing one's lean and bending are read back to the bit with the knocked bits", () => {
    const { knocks, posts } = course();
    posts.leanTo(3, 0.21, -0.1, 0.4);
    posts.leanTo(9, 0.4, 0, 0.4);
    knocks[9] = 1;
    const { knocked, leans } = read(written(knocks, posts));
    expect(Array.from(knocked), "knocked bits").toEqual([0, 2]);
    expect(firstMismatch(leans, [3, Math.fround(0.21), Math.fround(-0.1), Math.fround(0.4)]), "prop, lean and bending").toBeUndefined();
  });

  it("when a peer's section names more posts than a keyframe holds, a lean no post takes or no number, or ends early, then it is refused", () => {
    const { knocks, posts } = course();
    posts.leanTo(3, 0.21, 0, 0.21);
    const good = written(knocks, posts);
    // The byte count, then the two bytes of bits, then how many lean; a row is the prop, its two leans and its bending.
    const count = 4;
    const lean = count + 3;
    const spoilt = (at: number, bytes: readonly number[]): Uint8Array => {
      const out = good.slice();
      out.set(bytes, at);
      return out;
    };
    const f32 = (value: number): number[] => Array.from(new Uint8Array(Float32Array.of(value).buffer));
    expect(read(good).leans[0], "control: the good one is read").toBe(3);
    for (const [name, bytes] of [["65 posts", spoilt(count, [65])], ["a lean of 2 rad", spoilt(lean, f32(2))], ["a lean of NaN", spoilt(lean, f32(NaN))], ["a byte short", good.slice(0, -1)]] as const) expect(() => read(bytes), name).toThrow(RangeError);
  });
});
