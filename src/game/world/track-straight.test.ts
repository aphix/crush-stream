import { describe, expect, it } from "vitest";
import { TRACK_ID } from "./constants.ts";
import { Track } from "./track.ts";
import { parseTrack } from "./track-schema.ts";
import { longestStraightBearing } from "./track-straight.ts";
import { TRACKS } from "./tracks/index.ts";

/** How far (rad) a road may turn off the bearing and still count as driven toward it. */
const TOWARD = 0.2;

describe("given each course's road", () => {
  // mutation: sed -i 's/    middle = (i - Math.floor(run \/ 2)) % count;/    middle = 0;/' src/game/world/track-straight.ts
  it("when the bearing of its longest straight is read, then at least 60 m of the lap are driven within 0.2 rad of it", () => {
    for (const json of TRACKS) {
      const track = new Track(json);
      const bearing = longestStraightBearing(track.path);
      let metres = 0;
      for (let k = 0; k < track.path.count; k++) {
        const along = track.path.tx[k]! * Math.sin(bearing) - track.path.tz[k]! * Math.cos(bearing);
        if (along > Math.cos(TOWARD)) metres += track.length / track.path.count;
      }
      expect(metres, `${parseTrack(json).id}: metres driven toward it`).toBeGreaterThan(60);
    }
  });

  it("when Dam Spine's is read, then it is its crest's, due east", () => {
    const dam = TRACKS.find((json) => parseTrack(json).id === TRACK_ID.damSpine)!;
    expect(longestStraightBearing(new Track(dam).path)).toBeCloseTo(Math.PI / 2, 1);
  });
});
