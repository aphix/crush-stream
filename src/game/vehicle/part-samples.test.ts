import { describe, expect, it } from "vitest";
import { mulberry32 } from "../world/placements.ts";
import { PartSamples } from "./part-samples.ts";

const TRIANGLES = 1600;
const SAMPLES = 300;
/** The skin's and the samples' plan (m), and the most a triangle reaches from its first corner: a bonnet over an engine bay. */
const PLAN_M = 1.6;
const REACH_M = 0.25;

/** The height of the highest up-facing triangle of `pos` (three vertices each, no lift) over (x, z), read triangle by triangle; -Infinity for none. */
function highestOver(pos: Float32Array, x: number, z: number): number {
  let highest = -Infinity;
  for (let a = 0; a < pos.length; a += 9) {
    const at = (k: number): number => pos[a + k]!;
    const [ax, ay, az] = [at(0), at(1), at(2)];
    const [bx, by, bz] = [at(3), at(4), at(5)];
    const [cx, cy, cz] = [at(6), at(7), at(8)];
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) <= 0) continue;
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
    highest = Math.max(highest, l1 * ay + l2 * by + (1 - l1 - l2) * cy);
  }
  return highest;
}

describe("given part samples and skin triangles strewn over one plan", () => {
  it("when the skin over the samples is read by rows, then each sample has the highest up-facing triangle over it, as read against every triangle", () => {
    const random = mulberry32(5);
    const pos = new Float32Array(TRIANGLES * 9);
    for (let t = 0; t < TRIANGLES; t++) {
      const [x, z] = [random() * PLAN_M, random() * PLAN_M];
      for (let k = 0; k < 3; k++) pos.set([x + random() * REACH_M, random(), z + random() * REACH_M], t * 9 + k * 3);
    }
    const corners = Int32Array.from({ length: TRIANGLES * 3 }, (_, v) => v);
    const samples = new PartSamples();
    samples.reserve(SAMPLES);
    for (let n = 0; n < SAMPLES; n++) samples.at.set([random() * PLAN_M, random(), random() * PLAN_M], n * 3);
    samples.sort(SAMPLES);
    samples.read(corners, pos, corners, new Float32Array(corners.length));
    let covered = 0;
    for (let n = 0; n < SAMPLES; n++) {
      const want = highestOver(pos, samples.at[n * 3]!, samples.at[n * 3 + 2]!);
      if (want > -Infinity) covered++;
      expect(samples.skin[n], `sample ${n}`).toBe(want);
      expect(samples.corner[n]! >= 0, `sample ${n} names a triangle`).toBe(want > -Infinity);
    }
    expect(covered, "control: samples under the skin").toBeGreaterThan(SAMPLES / 2);
    expect(covered, "control: samples with none over them").toBeLessThan(SAMPLES);
  });
});
