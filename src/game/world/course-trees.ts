import { BIOME, FAN_PALM_LOOK, PINE_LOOK, PREFAB, type BiomeId, type TreeLook } from "./constants.ts";
import type { Placed } from "./placements.ts";
import { mix, unit } from "./scenery-field.ts";

/** What a race course's `tree` props are drawn as. Drawing's only: a placement and its collider never read it, so every look has leaves where that collider's crown stands. */

/** The looks a course without its own `scenery.trees` takes, by the biome a tree stands in: one listed twice comes twice as often. Few, since each is a draw of its own. */
const BIOME_TREES: Readonly<Record<BiomeId, readonly TreeLook[]>> = {
  [BIOME.city]: ["linden", "linden", "plane"],
  [BIOME.park]: ["linden", "plane"],
  [BIOME.circuit]: ["linden", "plane"],
  [BIOME.dirt]: [PINE_LOOK],
  [BIOME.desert]: [FAN_PALM_LOOK],
  [BIOME.none]: ["linden", "linden", "plane"],
};
/** A tree's drawn size against its look's own: from `SIZE_FROM` over `SIZE_SPAN`. */
const SIZE_FROM = 0.92;
const SIZE_SPAN = 0.26;
/** A tree this far (m) behind the wall line stands behind others: its few-triangle form is told from the full one no more. */
export const BACK_ROWS = 30;
/** Side (m) of the cells a prop, whole trees too, and a few-triangle tree is drawn in: each look would be a draw in every small cell, which costs more than the few triangles it leaves out. */
const PROP_CELL = 512;
const FAR_TREE_CELL = 1024;
/** A spot's hash reads its place to this share of a metre. */
const HASH_STEPS = 16;

/** The draw group of a look; the `far` one is its few-triangle form for a wood no car reaches. */
export type CourseTreeSkin = `course-tree:${TreeLook}` | `course-tree:${TreeLook}:far`;
/** A course's tree as drawn: its skin and what is added to the placement's own turn and size. */
export type CourseTree = { skin: CourseTreeSkin; yaw: number; scale: number };

export function isCourseTreeSkin(skin: string | null): skin is CourseTreeSkin {
  return skin !== null && skin.startsWith("course-tree:");
}

/** The side (m) of the draw cells a prop of `skin` is gathered in. */
export function propCell(skin: string | null): number {
  return isFarTreeSkin(skin) ? FAR_TREE_CELL : PROP_CELL;
}

/** Whether `skin` is a tree's few-triangle form, which casts no shadow. */
export function isFarTreeSkin(skin: string | null): boolean {
  return isCourseTreeSkin(skin) && skin.endsWith(":far");
}

/** The tree `p` is drawn as, by a hash of its spot: a look of the course's own `trees`, else of its `biome`'s, `far` in its few-triangle form; null for any other prop and for a tree whose style names a street tree. */
export function courseTreeOf(p: Placed, trees: readonly TreeLook[] | undefined, biome: BiomeId, far: boolean): CourseTree | null {
  if (p.prefab !== PREFAB.tree || p.style !== undefined) return null;
  const looks = trees ?? BIOME_TREES[biome];
  const spot = mix(Math.round(p.x * HASH_STEPS), Math.round(p.z * HASH_STEPS));
  const look = looks[Math.floor(unit(mix(spot, 1)) * looks.length)]!;
  return { skin: far ? `course-tree:${look}:far` : `course-tree:${look}`, yaw: unit(mix(spot, 2)) * 2 * Math.PI, scale: SIZE_FROM + SIZE_SPAN * unit(mix(spot, 3)) };
}
