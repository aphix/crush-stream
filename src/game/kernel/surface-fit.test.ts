import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { blankNearest, Faces, facesInView, trianglesOf } from "./surface-faces.test-util.ts";
import { calibrate, readFit, type Reading, UnreadFit } from "./surface-fit.test-util.ts";
import { shownThrough } from "./surface-view.test-util.ts";

/** A flat sheet facing up, `wide` by `deep` (m), its middle at (x, y, 0), two triangles unless `cells` cuts it finer. */
function sheet(wide: number, deep: number, x: number, y: number, cells = 1): number[] {
  return trianglesOf(new THREE.PlaneGeometry(wide, deep, cells, cells).rotateX(-Math.PI / 2).translate(x, y, 0));
}

/** A ridge along z, `high` (m) at the middle and level with the ground 5 cm either side. */
function ridge(high: number): number[] {
  const [l, m, r] = [-0.05, 0, 0.05];
  const quad = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, 0.5, x1, y1, 0.5, x1, y1, -0.5, x0, y0, 0.5, x1, y1, -0.5, x0, y0, -0.5];
  return [...quad(l, 0, m, high), ...quad(m, high, r, 0)];
}

const UP = new THREE.Vector3(0, 1, 0);
const FLOOR = sheet(1, 1, 0, 0);

describe("given a level sheet a metre square", () => {
  it("when a smaller sheet lies 5 cm over it, then all of it is read 5 cm out, none in, and it floats by that", () => {
    const read = readFit(sheet(0.4, 0.4, 0, 0.05), [new Faces("floor", FLOOR)]);
    expect(read.out.cm, "out (cm)").toBeCloseTo(5, 6);
    expect(read.out.surface, "the surface read against").toBe("floor");
    expect(read.in.cm, "in (cm)").toBe(0);
    expect(read.float, "floats (cm)").toBeCloseTo(5, 6);
    expect(read.read, "share read").toBeCloseTo(1, 6);
  });

  it("when bare points stand 2 cm over and 3 cm under it, then both are read with their sides", () => {
    const read = readFit({ points: [0.1, 0.02, 0, 0.2, -0.03, 0] }, [new Faces("floor", FLOOR)]);
    expect(read.out.cm, "out (cm)").toBeCloseTo(2, 6);
    expect(read.in.cm, "in (cm)").toBeCloseTo(-3, 6);
  });

  it("when a sheet 1 cm over it runs 30 cm past its edge, then what is past is told as a share, never as a distance", () => {
    const read = readFit(sheet(0.7, 0.4, 0.45, 0.01), [new Faces("floor", FLOOR)]);
    expect(read.out.cm, "out (cm), under 2 though its far edge is 30 cm from the sheet").toBeLessThan(2);
    expect(read.in.cm, "in (cm)").toBe(0);
    expect(read.past, "share past the edge").toBeGreaterThan(0.35);
    expect(read.past, "share past the edge").toBeLessThan(0.5);
  });

  it("when nearly all of a part is past its edge, then there is no reading", () => {
    expect(() => readFit(sheet(0.7, 0.4, 0.8, 0.01), [new Faces("floor", FLOOR)])).toThrow(UnreadFit);
  });

  it("when collapsed triangles lie in it and in the part over it, then they are counted and change nothing", () => {
    const collapsed = [0, 0.03, 0, 0, 0.03, 0, 0.1, 0.03, 0];
    const read = readFit([...sheet(0.4, 0.4, 0, 0.05), ...collapsed], [new Faces("floor", [...collapsed, ...FLOOR])]);
    expect(read.collapsed, "collapsed triangles left out").toBe(2);
    expect(read.out.cm, "out (cm)").toBeCloseTo(5, 6);
    expect(read.float, "floats (cm)").toBeCloseTo(5, 6);
  });

  it("when every triangle of the part, or of the sheet, is collapsed or holds a number that is none, then there is no reading", () => {
    const [flat, none] = [[0, 0.05, 0, 0, 0.05, 0, 0.1, 0.05, 0], [NaN, 0, 0, 1, 0, 0, 0, 0, 1]];
    for (const bad of [flat, none]) {
      expect(() => readFit(bad, [new Faces("floor", FLOOR)]), "of the part").toThrow(UnreadFit);
      expect(() => readFit(sheet(0.4, 0.4, 0, 0.05), [new Faces("floor", bad)]), "of the sheet").toThrow(UnreadFit);
    }
  });

  it("when a second sheet lies 2 cm over it and the part 1 cm over the first, then the part is read 1 cm under the second, which is named", () => {
    const part = sheet(0.2, 0.2, 0, 0.01);
    const [floor, lid] = [new Faces("floor", FLOOR), new Faces("lid", sheet(0.5, 0.5, 0, 0.02))];
    const read = readFit(part, [floor], { over: [lid] });
    expect(read.in.cm, "in (cm)").toBeCloseTo(-1, 6);
    expect(read.out.cm, "out (cm)").toBe(0);
    expect(read.in.surface, "the surface read against").toBe("lid");
    expect(read.hiddenBy, "what hides the first").toBe("lid");
    expect(read.hidden, "share hidden").toBeCloseTo(1, 6);
    expect(readFit(part, [floor]).out.cm, "the control: over the first alone (cm)").toBeCloseTo(1, 6);
  });
});

describe("given a sheet 40 cm square with a ridge of the surface coming through its middle", () => {
  it("when it is read, then the ridge is found though every corner of the sheet stands clear, and its area is seen from above", () => {
    const [part, surface] = [sheet(0.4, 0.4, 0, 0.01), [...FLOOR, ...ridge(0.03)]];
    const read = readFit(part, [new Faces("floor", surface)]);
    expect(read.in.cm, "in at the ridge's crest (cm)").toBeLessThan(-1.2);
    expect(Math.abs(read.in.at[0]!), "how far from the crest (m)").toBeLessThan(0.02);
    const corners = readFit({ points: part }, [new Faces("floor", surface)]);
    expect(corners.in.cm, "the control: its corners alone read none in (cm)").toBe(0);
    // The ridge stands over 1 cm along two thirds of its 10 cm: 6.7 by 40 cm, less the 15 mm the outline takes at each end.
    const { cm2 } = shownThrough(part, surface, UP);
    expect(cm2, "area shown (cm²)").toBeGreaterThan(230);
    expect(cm2, "area shown (cm²)").toBeLessThan(270);
    expect(shownThrough(part, FLOOR, UP).cm2, "the control: with no ridge (cm²)").toBe(0);
  });
});

describe("given a surface with an inner panel facing in, 8 cm behind it", () => {
  it("when the faces in view are picked, then the inner panel is none of them, and a part before a hole in the outer one is not read as behind it", () => {
    const inner = trianglesOf(new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0, -0.08, 0));
    const outer = [...sheet(0.4, 1, -0.3, 0, 4), ...sheet(0.4, 1, 0.3, 0, 4)];
    const surface = [...outer, ...inner, ...sheet(3, 3, 0, -0.5)];
    const seen = facesInView(surface, new Faces("body", surface), Infinity, true);
    const picked = Array.from(seen).slice(outer.length / 9, outer.length / 9 + 2);
    expect(Math.max(...picked), "the inner panel's faces in view").toBe(0);
    expect(Array.from(seen).slice(0, outer.length / 9).reduce((sum, one) => sum + one, 0), "the outer faces in view").toBe(outer.length / 9);
    const part = { points: [0, -0.01, 0, 0.3, 0.02, 0, -0.3, 0.02, 0] };
    expect(readFit(part, [new Faces("body", surface)]).in.cm, "the control: unpicked, the inner panel is read (cm)").toBeCloseTo(-7, 6);
    expect(readFit(part, [new Faces("body", surface, seen)]).in.cm, "in (cm)").toBe(0);
  });
});

describe("given a panel 2 cm over a skin, and a hit that brings the back of an inner wall between them", () => {
  const panel = sheet(0.4, 0.4, 0, 0);
  const wall = trianglesOf(new THREE.PlaneGeometry(0.6, 0.6).rotateX(Math.PI / 2).translate(0, -0.005, 0));
  const built = readFit(panel, [new Faces("body", sheet(0.6, 0.6, 0, -0.02))]);

  it("when the skin has sunk 4 cm, then the panel has moved 4 cm off the skin, and is not told to have sunk behind the wall", () => {
    const body = [new Faces("body", [...sheet(0.6, 0.6, 0, -0.06), ...wall])];
    const read = readFit(panel, body, { since: built, alike: true });
    expect(read.moved.cm, "moved (cm)").toBeCloseTo(4, 4);
    expect(read.in.cm, "in (cm)").toBe(0);
    expect(readFit(panel, body, { since: built }).moved.cm, "the control: over whatever is nearest (cm)").toBeCloseTo(-2.5, 4);
  });

  it("when the skin is gone from under it and the next that looks its way is a floor 50 cm down, then it is not read, rather than read against the floor", () => {
    const body = [new Faces("body", [...sheet(0.6, 0.6, 3, -0.02), ...wall, ...sheet(1, 1, 0, -0.5)])];
    expect(() => readFit(panel, body, { since: built, alike: true })).toThrow(UnreadFit);
    expect(() => readFit(panel, body, { since: built }), "the control: over whatever is nearest").not.toThrow();
  });
});

describe("given a floor whose edge runs down beside a corner that stands off it", () => {
  it("when the faces that look out are asked for, then the corner is told the floor, though the edge's own face is nearer and looks aside", () => {
    const edge = trianglesOf(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2).translate(0.5, -0.5, 0));
    const whole = new Faces("body", [...edge, ...FLOOR]);
    const corner = new THREE.Vector3(0.52, -0.01, 0.1);
    expect(whole.nearest(corner, blankNearest()).normal.x, "the control: the nearest face looks aside").toBeCloseTo(1, 6);
    const near = whole.lookingOut(UP, 0.3, 1e-5).nearest(corner, blankNearest());
    expect(near.normal.y, "the nearest that looks out").toBeCloseTo(1, 6);
    expect(whole.planeOver(near.face, corner), "how far over its plane (m), by the number it has in the whole").toBeCloseTo(-0.01, 6);
  });
});

describe("given a post 30 cm tall whose foot stands on a sheet", () => {
  it("when the sheet sinks 4 cm at the post, then its foot alone is read, and it has moved 4 cm out", () => {
    const post = trianglesOf(new THREE.BoxGeometry(0.1, 0.3, 0.1).translate(0, 0.15, 0));
    const built = readFit(post, [new Faces("floor", FLOOR)], { foot: true });
    expect(built.out.cm, "how far up the foot reaches (cm)").toBeLessThan(3.1);
    const after = readFit(post, [new Faces("floor", sheet(1, 1, 0, -0.04))], { since: built });
    // Drawn positions are 32-bit: 0.3 m up they are 3e-6 cm apart, so half a micrometre is asked, not a tenth of that.
    expect(after.moved.cm, "moved (cm)").toBeCloseTo(4, 4);
    expect(after.float, "floats (cm)").toBeCloseTo(4, 4);
  });
});

describe("given a sheet 2 cm over a floor that has a ledge", () => {
  const part = sheet(0.2, 0.2, 0, 0.02);
  /** The floor `aside` (m) to one side, its ledge at height `ledge`, wide enough to stand over the sheet. */
  const floor = (aside: number, ledge: number): Faces[] => [new Faces("floor", [...sheet(0.3, 0.3, aside, 0), ...sheet(0.6, 0.6, 0, ledge)])];
  const built = readFit(part, floor(0, -0.5));

  it("when a dent brings the ledge 8 cm over the floor, then the sheet is read 6 cm under it, and has not moved", () => {
    expect(built.out.cm, "the control: as built (cm)").toBeCloseTo(2, 4);
    const under = readFit(part, floor(0, 0.08), { since: built });
    expect(under.in.cm, "in (cm)").toBeCloseTo(-6, 4);
    expect(under.moved.cm, "moved (cm)").toBeCloseTo(0, 4);
  });

  it("when the floor under it is gone and the ledge lies 6 cm lower, then it has moved 6 cm off", () => {
    expect(readFit(part, floor(1, -0.06), { since: built }).moved.cm, "moved (cm)").toBeCloseTo(6, 4);
  });
});

describe("given a pane 40 cm square let 1 cm into an opening whose edges run 3 cm down round it", () => {
  // Wound to face into the car, as the rear glass is.
  const pane = trianglesOf(new THREE.PlaneGeometry(0.4, 0.4).rotateX(Math.PI / 2).translate(0, -0.01, 0));
  const setIn = new THREE.Vector3(0, -1, 0);
  /** The surface round the opening at height `y`, and the opening's own edges, which face across it. */
  const round = (y: number): Faces[] => {
    const side = [...sheet(0.2, 0.8, -0.3, y, 4), ...sheet(0.2, 0.8, 0.3, y, 4), ...sheet(0.4, 0.2, 0, y).map((v, k) => (k % 3 === 2 ? v - 0.3 : v)), ...sheet(0.4, 0.2, 0, y).map((v, k) => (k % 3 === 2 ? v + 0.3 : v))];
    const edges = [0, 1, 2, 3].flatMap((turn) => trianglesOf(new THREE.PlaneGeometry(0.4, 0.03).translate(0, y - 0.015, -0.2).rotateY((turn * Math.PI) / 2)));
    return [new Faces("body", [...side, ...edges])];
  };

  it("when it is read as let in, then it stands 1 cm in, though the nearest faces to it are the edges and it is wound to face inward, and it reads back a centimetre's move", () => {
    const read = readFit(pane, round(0), { foot: true, setIn });
    expect(read.in.cm, "in (cm)").toBeCloseTo(-1, 4);
    expect(read.out.cm, "out (cm)").toBe(0);
    expect(() => calibrate(pane, read, (moved, since) => readFit(moved, round(0), { since })), "calibrated").not.toThrow();
    expect(readFit(pane, round(0), { foot: true }).out.cm, "the control: over the nearest faces it reads across the opening (cm)").toBeGreaterThan(1);
  });

  it("when a second skin lies 22 mm under the one round it, nearer to the pane once that is moved 1 cm in, then the pane is read against the outer one wherever it is moved", () => {
    const body = [new Faces("body", [0, -0.022].flatMap((y) => Array.from(round(y)[0]!.triangles)))];
    const read = readFit(pane, body, { foot: true, setIn });
    expect(read.in.cm, "in (cm)").toBeCloseTo(-1, 4);
    expect(read.out.cm, "out (cm)").toBe(0);
    expect(() => calibrate(pane, read, (moved, since) => readFit(moved, body, { since })), "calibrated").not.toThrow();
  });

  it("when the face beside a narrow pane leans 20 degrees from it and one that leans 40 lies over that, then the pane reads back a move: read again it looks its own way, not the way of the face over it", () => {
    const narrow = trianglesOf(new THREE.PlaneGeometry(0.1, 0.4).rotateX(-Math.PI / 2).translate(0, -0.01, 0));
    const leaning = (degrees: number, y: number): number[] => trianglesOf(new THREE.PlaneGeometry(0.3, 0.5).rotateX(-Math.PI / 2).rotateZ(THREE.MathUtils.degToRad(-degrees)).translate(0, y, 0));
    const body = [new Faces("body", [...leaning(20, 0), ...leaning(40, 0.03)])];
    const read = readFit(narrow, body, { foot: true, setIn });
    expect(read.hidden, "the control: share of it under the face that leans 40").toBeGreaterThan(0.5);
    expect(() => calibrate(narrow, read, (moved, since) => readFit(moved, body, { since })), "calibrated").not.toThrow();
  });

  it("when a strip of the surface lies 5 mm over its middle, then it is seen there from outside, though the pane faces the other way", () => {
    expect(shownThrough(pane, sheet(0.1, 0.4, 0, -0.005), UP, { sheet: true }).cm2, "area shown (cm²)").toBeGreaterThan(300);
    expect(shownThrough(pane, sheet(0.1, 0.4, 0, -0.005), UP).cm2, "the control: drawn from its own side alone (cm²)").toBe(0);
  });

  it("when the surface round it sinks 2 cm, then it has moved 2 cm out", () => {
    const built = readFit(pane, round(0), { foot: true, setIn });
    expect(readFit(pane, round(-0.02), { since: built }).moved.cm, "moved (cm)").toBeCloseTo(2, 4);
  });
});

describe("given a measure about to be trusted", () => {
  it("when the part is moved 1 cm out and in, then this one reads it back, and one that reads the part where it was is refused", () => {
    const floor = [new Faces("floor", FLOOR)];
    const part = sheet(0.4, 0.4, 0, 0.02);
    const still = readFit(part, floor);
    let asked = 0;
    const counted = (moved: Parameters<typeof readFit>[0], since: Reading): Reading => {
      asked++;
      return readFit(moved, floor, { since });
    };
    expect(() => calibrate(part, still, counted), "this measure").not.toThrow();
    expect(asked, "the control: it was asked out and in").toBe(2);
    expect(() => calibrate(part, still, () => still), "one that never sees a move").toThrow("the measure is out");
  });
});
