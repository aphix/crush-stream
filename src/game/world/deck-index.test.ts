import { afterEach, describe, expect, it } from "vitest";
import { Track, segmentAt, blankSegment } from "./track.ts";
import { OFF_MENU, TRACKS } from "./tracks/index.ts";
import { parseTrack } from "./track-schema.ts";
import { mulberry32 } from "./placements.ts";
import { Ground, setGround, STEP_UP } from "./ground.ts";
import { C_H, HIT_SIZE, wheelContact } from "./surfaces.ts";

/**
 * A course's ground lists each bridge-deck segment only in the 8 m cells its accepted region touches. What a car asks there
 * (height and surface) must be what a scan of every deck segment over the ground under it gives, anywhere a car can be.
 */

function scanAll(track: Track, x: number, z: number, yMax: number): { best: number; surface: number } {
  const p = track.path;
  const seg = blankSegment();
  let best = -Infinity;
  let surface = 0;
  for (let k = 0; k < p.count; k++) {
    if (!p.deck[k]) continue;
    const { b, ex, ez, len2, f } = segmentAt(p, k, x, z, seg);
    if (f < -0.02 || f > 1.02) continue;
    const lat = ((x - p.x[k]!) * ez - (z - p.z[k]!) * ex) / Math.sqrt(len2);
    const half = p.half[k]!;
    const run = lat > 0 ? p.runL[k]! : p.runR[k]!;
    if (Math.abs(lat) > half + run) continue;
    const yc = p.y[k]! + (p.y[b]! - p.y[k]!) * f - Math.max(-half, Math.min(half, lat)) * Math.tan(p.bank[k]!);
    if (yc > yMax || yc <= best) continue;
    best = yc;
    surface = Math.abs(lat) <= half ? p.surface[k]! : p.runSurface[k]!;
  }
  return { best, surface };
}

const DECK_Y = 5;
const ROAD_HALF = 4;

/** The height (m) a tyre rolling straight out over a level deck's side rests at, its hub `past` m beyond that edge: the deck's run-off is `runL` wide on its left (+x), `runR` on its right. */
function tyrePastEdge(runL: number, runR: number, side: 1 | -1, past: number): number {
  const ground = new Ground();
  ground.addDeck(0, DECK_Y, -20, 0, DECK_Y, 20, ROAD_HALF, runL, runR, 0, 0, 0, STEP_UP);
  setGround(ground);
  const hub = Float64Array.of(side * (ROAD_HALF + (side > 0 ? runL : runR) + past), DECK_Y + 0.32, 0);
  const out = new Float64Array(HIT_SIZE);
  wheelContact(hub, Float64Array.of(0, 0, -side, 0, 1, 0, side, 0, 0), 1, 1, -1, out);
  return out[C_H]!;
}

describe("given a bridge deck whose run-off is 3 m wide on its left and 6 m on its right", () => {
  afterEach(() => setGround(null));

  // mutation: sed -i 's/(lat > 0 ? P\[o + D_RUNL\]! : P\[o + D_RUNR\]!);/(lat > 0 ? P[o + D_RUNR]! : P[o + D_RUNL]!);/' src/game/world/surfaces.ts
  it("when a tyre rolls out over either side, then it rolls down its tread at the edge as it does off a deck with that run-off on both sides", () => {
    for (const [side, run] of [[1, 3], [-1, 6]] as const) {
      expect(tyrePastEdge(run, run, side, 0.1), "control: a tyre 0.1 m past the edge still rests on it by its tread").toBeGreaterThan(DECK_Y - 0.1);
      for (let cm = -10; cm <= 30; cm += 2) {
        expect(tyrePastEdge(3, 6, side, cm / 100), `${side > 0 ? "left" : "right"} edge, hub ${cm} cm past it`).toBe(tyrePastEdge(run, run, side, cm / 100));
      }
    }
  });
});

for (const json of [...TRACKS, ...OFF_MENU]) {
  const track = new Track(json);
  const p = track.path;
  if (!p.deck.includes(1)) continue;
  describe(`given the ${parseTrack(json).id} course, whose deck segments are listed per 8 m cell`, () => {
    it("when points over and around the deck are asked from below, beside and above it, then each answers exactly as a scan of every deck segment over the ground under it does (height and surface)", () => {
      const ground = track.ground();
      const rand = mulberry32(7);
      const decks: number[] = [];
      for (let k = 0; k < p.count; k++) if (p.deck[k]) decks.push(k);
      let hits = 0;
      for (let n = 0; n < 40000; n++) {
        const k = decks[Math.floor(rand() * decks.length)]!;
        const reach = p.half[k]! + Math.max(p.runL[k]!, p.runR[k]!) + 3;
        // Over the deck, beyond its edge and at its ends: along ±3 samples, across ±(road + runoff + 3 m).
        const along = (rand() * 7 - 3.5) * 1;
        const across = (rand() * 2 - 1) * reach;
        const x = p.x[k]! + p.tx[k]! * along + p.tz[k]! * across;
        const z = p.z[k]! + p.tz[k]! * along - p.tx[k]! * across;
        const y = p.y[k]! + (rand() * 8 - 6) - STEP_UP;
        // The ground alone: asked from -Infinity no deck reaches the asker.
        const field = ground.heightAt(x, z, -Infinity);
        const fieldSurface = ground.surfaceIndex(x, z, -Infinity);
        const deck = scanAll(track, x, z, y + STEP_UP);
        const onDeck = deck.best >= field;
        const height = ground.heightAt(x, z, y);
        const surface = ground.surfaceIndex(x, z, y);
        const at = `(${x.toFixed(3)}, ${z.toFixed(3)}) from ${y.toFixed(3)}`;
        expect(height, `height at ${at}`).toBe(onDeck ? deck.best : field);
        expect(surface, `surface at ${at}`).toBe(onDeck ? deck.surface : fieldSurface);
        if (onDeck) hits++;
      }
      expect(hits, `the points land on the deck often enough to mean something (${hits})`).toBeGreaterThan(4000);
    });
  });
}
