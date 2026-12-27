import type { Material, RenderItem } from "three";
import { drawClassOf } from "../vehicle/car-materials.ts";

/** three numbers every material at creation (`Material.id`) and its own sorts use it, but its types do not declare it. */
const idOf = (m: Material): number => (m as Material & { readonly id: number }).id;

/** What three keeps for a material (`renderer.properties`): the program it last drew with, and the `Material.version` it built that for. */
type Drawn = { readonly __version?: number; readonly currentProgram?: { readonly id: number } };
type DrawnOf = (material: Material) => Drawn;
/** A material's program as last asked, with the `Material.version` it was asked at: a look-up for each comparison of a sort costs more than the switches it saves. On the material, not its `userData`, which its clones take over. */
type Asked = Material & { sortProgram?: number; sortVersion?: number };

function programIn(material: Asked, drawnOf: DrawnOf): number {
  if (material.sortVersion === material.version) return material.sortProgram!;
  const { __version, currentProgram } = drawnOf(material);
  // three sorts before it builds the program of a new version: until that draw it still names the old one.
  if (!currentProgram || __version !== material.version) return 0;
  material.sortVersion = material.version;
  return (material.sortProgram = currentProgram.id);
}

/**
 * three's opaque draw order (group, renderOrder, material id, instancing, depth front to back, object id) with the material's draw
 * class between renderOrder and material id. Materials come out of the factories car by car, so by id alone the order runs
 * paint, trim, paint, trim ... and every switch is a `useProgram` plus the new program's texture rebinds (46 program switches for
 * 19 programs in a 32-car frame); by class it runs every paint draw, then every parts draw, then every trim draw. Inside a class
 * (every unclassed material is in one) the draws of one program run together too, once `drawnOf` knows it.
 */
export function sortByProgram(drawnOf: DrawnOf): (a: RenderItem, b: RenderItem) => number {
  return (a, b) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (a.material !== b.material) {
      const classA = drawClassOf(a.material);
      const classB = drawClassOf(b.material);
      if (classA !== classB) return classA - classB;
      const programA = programIn(a.material, drawnOf);
      const programB = programIn(b.material, drawnOf);
      if (programA !== programB) return programA - programB;
      return idOf(a.material) - idOf(b.material);
    }
    if (a.materialVariant !== b.materialVariant) return a.materialVariant - b.materialVariant;
    if (a.z !== b.z) return a.z - b.z;
    return a.id - b.id;
  };
}
