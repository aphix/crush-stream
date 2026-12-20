import { describe, expect, it } from "vitest";
import { must } from "../kernel/must.test-util.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { fixtureLots } from "../world/openworld/openworld-lots.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { sections } from "../world/track-sections.ts";
import { Track } from "../world/track.ts";
import { TRACKS } from "../world/tracks/index.ts";
import { edgeCensus, soupOf } from "./mesh-census.test-util.ts";
import { buildGroundLayers } from "./track-ground.ts";
import { RoadIndex, type Mesher } from "./track-mesh.ts";

const course = openWorldCourse(fixtureLots(LAYOUT.wallReach));

/** The ground layers of the open world's course (tight 10 m corners on its loop) with its race paint on or off. */
function layersOf(raceMarks: boolean) {
  const track = new Track({ ...course, road: { ...course.road, raceMarks } });
  const paths = track.paths();
  return buildGroundLayers(track, track.ground(), new RoadIndex(paths), paths, paths.map((path) => sections(path, 0)));
}

/** How many different colours a mesh's vertices wear. */
function coloursOf(mesher: Mesher): number {
  const seen = new Set<string>();
  for (let vertex = 0; vertex < mesher.col.length; vertex += 3) seen.add(`${mesher.col[vertex]},${mesher.col[vertex + 1]},${mesher.col[vertex + 2]}`);
  return seen.size;
}

describe("given figure-8, whose loop crosses itself and kerbs its corners", () => {
  const figureEight = TRACKS.find((json) => parseTrack(json).id === "figure-8");
  must(figureEight, "the race menu lists figure-8");
  const track = new Track(figureEight);
  const paths = track.paths();
  const layers = buildGroundLayers(track, track.ground(), new RoadIndex(paths), paths, paths.map((path) => sections(path, 0)));

  for (const kind of ["kerb", "marking"] as const) {
    it(`when its ${kind}s are built, then no triangle of them has no area: two cuts at one place made a strip of no length`, () => {
      const census = edgeCensus(soupOf(layers.filter((layer) => layer.kind === kind).map((layer) => layer.m.geometry(false))));
      expect(census.tris, `${kind} triangles`).toBeGreaterThan(300);
      expect(census.degenerate, `${kind} triangles of no area`).toBe(0);
    });
  }
});

for (const id of ["stunt", "oval"]) {
  describe(`given the ${id} course`, () => {
    const json = TRACKS.find((candidate) => parseTrack(candidate).id === id);
    must(json, `the race menu lists ${id}`);
    const track = new Track(json);
    const paths = track.paths();
    const layers = buildGroundLayers(track, track.ground(), new RoadIndex(paths), paths, paths.map((path) => sections(path, 0)));
    for (const kind of ["kerb", "marking"] as const) {
      it(`when its ${kind}s are built, then none has no area and no edge is shared by three triangles: two cuts a hair apart made no strip`, () => {
        const census = edgeCensus(soupOf(layers.filter((layer) => layer.kind === kind).map((layer) => layer.m.geometry(false))));
        expect(census.tris, `${kind} triangles`).toBeGreaterThan(100);
        expect(census.degenerate, `${kind} triangles of no area`).toBe(0);
        expect(census.nonManifold, `${kind} edges of three or more triangles`).toBe(0);
      });
    }
  });
}

describe("given a street course with tight corners on its loop", () => {
  const withMarks = layersOf(true);
  const withoutMarks = layersOf(false);

  it("when its race marks are on, then the loop has kerb stripes on its corners, and when off, then it has none", () => {
    expect(withMarks.some((layer) => layer.kind === "kerb"), "kerb layer with race marks").toBe(true);
    expect(withoutMarks.some((layer) => layer.kind === "kerb"), "kerb layer without race marks").toBe(false);
  });

  it("when its race marks are on, then the markings carry a chequered band as well as the white lines, and when off, the white lines alone", () => {
    const markings = (layers: typeof withMarks): Mesher => layers.find((layer) => layer.kind === "marking")!.m;
    expect(coloursOf(markings(withMarks)), "colours with race marks (white lines and the black squares)").toBe(2);
    expect(coloursOf(markings(withoutMarks)), "colours without race marks (white lines)").toBe(1);
    expect(markings(withoutMarks).empty, "the lane lines stay").toBe(false);
  });
});
