import { describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import { BIOME, PREFAB, SCENERY_ARM, TRACK_ID, type TreeLook } from "./constants.ts";
import { courseTreeOf } from "./course-trees.ts";
import { placeCourse, propColliders, type Placed } from "./placements.ts";
import { thinScenery } from "./scenery.ts";
import { blankProjection, projectPath, Track } from "./track.ts";
import { parseTrack } from "./track-schema.ts";
import { TRACKS } from "./tracks/index.ts";

const jsonOf = (id: string): ReturnType<typeof parseTrack> => parseTrack(TRACKS.find((json) => parseTrack(json).id === id)!);
const tree = (x: number, z: number, more: Partial<Placed> = {}): Placed => ({ prefab: PREFAB.tree, x, y: 0, z, yaw: 0, sx: 1, sy: 1, sz: 1, ...more });

describe("given the figure eight, a clearing in a wood no car reaches", () => {
  const json = jsonOf("figure-8");
  const track = new Track(json);
  const course = placeCourse(track);
  const wood = course.drawn.filter((p) => p.wood);
  const [band] = json.scatter.filter((scatter) => scatter.drawn);

  // mutation: sed -i 's/      if (spots.some((spot) => hypot2(spot.x - x, spot.z - z) < spot.clear)) continue;//' src/game/world/placements.ts
  it("when its wood is laid, then 700 trees stand in their band beyond the walls, 3.4 m or more from every other tree, and none is a prop a car can meet", () => {
    expect(wood).toHaveLength(700);
    const trees = [...course.placed, ...wood].filter((p) => p.prefab === PREFAB.tree);
    const proj = blankProjection();
    for (const p of wood) {
      const nearest = Math.min(...trees.filter((other) => other !== p).map((other) => hypot2(other.x - p.x, other.z - p.z)));
      expect(nearest, `to the next tree from (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`).toBeGreaterThanOrEqual(band!.apart);
      projectPath(track.path, p.x, p.z, -1, proj);
      const gap = Math.sqrt(proj.dist2) - track.path.half[proj.k]! - (proj.lateral > 0 ? track.path.runL[proj.k]! : track.path.runR[proj.k]!);
      expect(gap >= band!.near && gap <= band!.far, `${gap.toFixed(1)} m beyond the wall line`).toBe(true);
    }
    expect(course.placed.some((p) => p.wood), "a wood's tree among the props with colliders").toBe(false);
  });

  // mutation: sed -i 's/^      if (blocked(x, z)) continue;//' src/game/world/placements.ts
  it("when a no-gen circle is laid over the middle of its wood, then no tree of the wood stands in it, and the wood keeps its count beside it", () => {
    const at = wood[0]!;
    const REACH = 25;
    const within = (p: Placed): boolean => hypot2(p.x - at.x, p.z - at.z) <= REACH;
    expect(wood.filter(within).length, "trees there without the circle").toBeGreaterThan(3);
    const kept = placeCourse(new Track({ ...json, scenery: { ...json.scenery, noGen: [{ x: at.x, z: at.z, r: REACH }] } })).drawn.filter((p) => p.wood);
    expect(kept.filter(within).length, "trees in the circle").toBe(0);
    expect(kept.length, "trees of the wood").toBe(700);
  });

  // mutation: sed -i 's/^    if (sc.drawn) continue;//' src/game/world/placements.ts
  it("when the course is laid without its wood, then every prop with a collider stands where it does with it", () => {
    const bare = placeCourse(new Track({ ...json, scatter: json.scatter.filter((scatter) => !scatter.drawn) })).placed;
    const [had, has] = [propColliders(bare), propColliders(course.placed)];
    expect(has.length, "colliders").toBe(had.length);
    expect(has.findIndex((c, at) => c.x !== had[at]!.x || c.z !== had[at]!.z || c.r !== had[at]!.r), "the first that moved").toBe(-1);
  });

  // mutation: sed -i 's/^const WOOD_SHARE = 0.6;/const WOOD_SHARE = 1;/' src/game/world/scenery.ts
  it("when a phone draws it, then its wood is a third to two fifths of a desktop's, and the bench's bare arms have none", () => {
    const woodAt = (keep: number, far: boolean): number => thinScenery(course.drawn, keep, far).filter((p) => p.wood).length;
    expect(woodAt(1, true), "desktop").toBe(700);
    const phone = woodAt(0.6, false);
    expect(phone > 700 * 0.3 && phone < 700 * 0.42, `a phone's wood: ${phone}`).toBe(true);
    expect(placeCourse(track, SCENERY_ARM.draw0).drawn, "no drawn scenery").toHaveLength(0);
  });
});

describe("given a race course's tree", () => {
  const looksOver = (trees: readonly TreeLook[] | undefined, biome: Parameters<typeof courseTreeOf>[2]): Set<string> => new Set(Array.from({ length: 200 }, (_, at) => courseTreeOf(tree(at * 3.1, at * -1.7), trees, biome, false)!.skin));

  // mutation: sed -i 's/  const looks = trees ?? BIOME_TREES\[biome\];/  const looks = BIOME_TREES[biome];/' src/game/world/course-trees.ts
  it("when its look is picked, then it is one of the course's own, else of its ground's: palms on sand, pines on dirt, and on the city's roads no conifer", () => {
    expect([...looksOver(["birch", "pine"], BIOME.desert)].sort()).toEqual(["course-tree:birch", "course-tree:pine"]);
    expect([...looksOver(undefined, BIOME.desert)]).toEqual(["course-tree:fan-palm"]);
    expect([...looksOver(undefined, BIOME.dirt)]).toEqual(["course-tree:pine"]);
    for (const biome of [BIOME.city, BIOME.none]) expect([...looksOver(undefined, biome)].some((skin) => skin.includes("pine") || skin.includes("palm")), biome).toBe(false);
  });

  it("when the same spot is asked again, then the tree is the same, a far one its few-triangle form, a street tree or a rock none of the course's", () => {
    const [once, again] = [courseTreeOf(tree(12.5, -80), undefined, BIOME.park, false)!, courseTreeOf(tree(12.5, -80), undefined, BIOME.park, false)!];
    expect(again.skin).toBe(once.skin);
    expect(again.yaw).toBe(once.yaw);
    expect(again.scale).toBe(once.scale);
    expect(courseTreeOf(tree(12.5, -80), undefined, BIOME.park, true)!.skin).toBe(`${once.skin}:far`);
    expect(courseTreeOf(tree(0, 0, { style: "street-tree:plane:north:0" }), undefined, BIOME.park, false)).toBeNull();
    expect(courseTreeOf(tree(0, 0, { prefab: PREFAB.rock }), undefined, BIOME.park, false)).toBeNull();
  });

  it("when each course's wood is asked for, then the figure eight, the rally and the oval have one and the city, the Mall and the desert none", () => {
    for (const id of ["figure-8", TRACK_ID.rally, TRACK_ID.oval]) expect(jsonOf(id).scatter.some((scatter) => scatter.drawn), id).toBe(true);
    for (const id of [TRACK_ID.city, TRACK_ID.stunt, TRACK_ID.nationalMall]) expect(jsonOf(id).scatter.some((scatter) => scatter.drawn), id).toBe(false);
  });
});
