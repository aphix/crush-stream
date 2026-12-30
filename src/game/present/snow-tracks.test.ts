import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FOOTPRINT, FP, KIND, SHOE, SNOW_MAP_UNIFORMS, SNOW_ON_ATTRIBUTE, SNOW_WINDOWS, SnowTracks, TREAD } from "./snow-tracks.ts";

const made: SnowTracks[] = [];
function newTracks(): SnowTracks {
  const tracks = new SnowTracks(4, 16, { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  made.push(tracks);
  return tracks;
}
afterEach(() => {
  for (const tracks of made.splice(0)) tracks.dispose();
});

type Corner = { x: number; z: number; across: number; along: number };
/** The four corners of quad `quad`. */
function quadOf(tracks: SnowTracks, quad: number): Corner[] {
  const { geometry } = tracks.stamp;
  const at = geometry.getAttribute("position");
  const on = geometry.getAttribute(SNOW_ON_ATTRIBUTE);
  return [0, 1, 2, 3].map((corner) => ({ x: at.getX(quad * 4 + corner), z: at.getZ(quad * 4 + corner), across: on.getX(quad * 4 + corner), along: on.getY(quad * 4 + corner) }));
}

describe("given the prints of a walker who faces +z, his right hand toward -x", () => {
  // mutation: sed -i 's/const outX = -dirZ \* f\[FP.side\]!;/const outX = -dirZ;/' src/game/present/snow-tracks.ts
  it("when his right and his left foot come down, then each print's outer side is away from the other foot and its toe is ahead", () => {
    const tracks = newTracks();
    for (const side of [1, -1]) {
      FOOTPRINT.fill(0);
      FOOTPRINT[FP.z] = SHOE.middle;
      FOOTPRINT[FP.dirZ] = FOOTPRINT[FP.deep] = 1;
      FOOTPRINT[FP.long] = SHOE.long;
      FOOTPRINT[FP.side] = side;
      tracks.print(KIND.shoe);
    }
    for (const [quad, name, out] of [[0, "right", -1], [1, "left", 1]] as const) {
      for (const corner of quadOf(tracks, quad)) {
        expect(Math.sign(corner.x), `${name}: the corner ${corner.across} m across`).toBe(out * Math.sign(corner.across));
        expect(corner.z, `${name}: the corner ${corner.along} m from the heel`).toBeCloseTo(corner.along, 6);
      }
    }
    expect(SHOE.ball[1], "the ball is ahead of the heel").toBeGreaterThan(SHOE.heel[1]);
  });
});

describe("given a wheel that rolls through snow round a bend", () => {
  // mutation: sed -i 's/^    this.joins\[slot\] = 1;/    this.joins[slot] = 0;/' src/game/present/snow-tracks.ts
  it("when it goes on from where it was, then the next strip starts at the last one's end, edge on edge, and its tread runs on; lifted, it starts anew", () => {
    const tracks = newTracks();
    tracks.roll(0, 0, 0, 0, 1, true, 1);
    tracks.roll(0, 0, 1, 0.5, 2, true, 1);
    const [first, second] = [quadOf(tracks, 0), quadOf(tracks, 1)];
    for (const [end, start] of [[first[3]!, second[0]!], [first[2]!, second[1]!]] as const) {
      expect(start.x, "the edge's x").toBeCloseTo(end.x, 6);
      expect(start.z, "the edge's z").toBeCloseTo(end.z, 6);
      expect(start.along, "how far along its tread").toBeCloseTo(end.along, 5);
    }
    tracks.lift(0);
    tracks.roll(0, 5, 5, 6, 5, true, 1);
    expect((quadOf(tracks, 2)[0]!.x + quadOf(tracks, 2)[1]!.x) / 2, "a new strip's start").toBeCloseTo(5, 6);
    expect(Math.abs(quadOf(tracks, 2)[0]!.z - 5), "half its width").toBeCloseTo(TREAD.reach, 6);
  });
});

/** The fine window of `tracks` round (x, z). */
function placeAt(tracks: SnowTracks, relief: number, x: number, z: number): boolean {
  tracks.round[0] = x;
  tracks.round[1] = z;
  return tracks.place(relief);
}

describe("given the fine window by the snow's relief", () => {
  // mutation: sed -i 's/^    if (relief === 0) {/    if (relief < 0) {/' src/game/present/snow-tracks.ts
  it("when there is no relief (Low, a phone), then no map is made and the ground reads none", () => {
    const tracks = newTracks();
    expect(placeAt(tracks, 0, 3, 4), "nothing moved").toBe(false);
    expect(tracks.rt, "no map").toBe(null);
    expect(SNOW_MAP_UNIFORMS.uSnowRect.value.z, "a window of no size").toBe(0);
  });

  // mutation: sed -i 's/^    if (rect.x === fromX \&\& rect.y === fromZ \&\& rect.z === 1 \/ reach) return this.needsClear;/    if (false) return this.needsClear;/' src/game/present/snow-tracks.ts
  it("when he moves inside a step, then it stays; past the step it moves, and he is a third of it or more from every edge", () => {
    for (const relief of [1, 2] as const) {
      const tracks = newTracks();
      const { size, texel } = SNOW_WINDOWS[relief];
      const reach = size * texel;
      placeAt(tracks, relief, 0.1, 0.1);
      tracks.needsClear = false;
      expect(placeAt(tracks, relief, 0.2, 0.3), `relief ${relief}: inside its step`).toBe(false);
      expect(placeAt(tracks, relief, 0.2 + reach / 4, 0.3), `relief ${relief}: two steps on`).toBe(true);
      const { x } = SNOW_MAP_UNIFORMS.uSnowRect.value;
      const [behind, ahead] = [0.2 + reach / 4 - x, x + reach - (0.2 + reach / 4)];
      expect(Math.min(behind, ahead), `relief ${relief}: snow round him (m)`).toBeGreaterThan(reach / 3);
      expect(tracks.rt!.width, `relief ${relief}: texels`).toBe(size);
    }
  });
});
