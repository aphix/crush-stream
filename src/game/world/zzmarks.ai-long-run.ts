import { describe, it } from "vitest";
import { race } from "../ai/race-ai.test-util.ts";
import type { DriveInput } from "../vehicle/car-drive.ts";
import { Track } from "./track.ts";
import { parseTrack } from "./track-schema.ts";
import { TRACKS } from "./tracks/index.ts";

const f64 = new Float64Array(5);
const bits = new Uint32Array(f64.buffer);
function fold(h: number, o: DriveInput): number {
  f64.set([o.throttle, o.steer, o.brake, o.boost ? 1 : 0, o.ebrake ? 1 : 0]);
  for (let k = 0; k < bits.length; k++) h = Math.imul(h ^ bits[k]!, 16777619) >>> 0;
  return h;
}
function hardMarks(track: Track): string[] {
  const hash = new Uint32Array(8).fill(2166136261);
  const count = new Int32Array(8);
  const marks: string[] = [];
  race(track, 8, 0, 3, 20, "hard", (id, out) => {
    if (count[id]! >= 600) return;
    hash[id] = fold(hash[id]!, out);
    if (++count[id]! % 300 === 0) marks[2 * id + count[id]! / 300 - 1] = hash[id]!.toString(16);
  });
  return marks;
}

describe("marks", () => {
  for (const id of ["oval", "rally", "stunt"]) {
    it(`marks ${id}`, () => {
      console.log(`MARKS ${id}`, JSON.stringify(hardMarks(new Track(TRACKS.find((j) => parseTrack(j).id === id)!))));
    });
  }
});
