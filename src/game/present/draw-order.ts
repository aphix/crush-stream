import type { Material, RenderItem } from "three";
import { drawClassOf } from "../vehicle/car-materials.ts";

/** three numbers every material at creation (`Material.id`) and its own sorts use it, but its types do not declare it. */
const idOf = (m: Material): number => (m as Material & { readonly id: number }).id;

/** The number of the shader program a material last drew with, 0 before its first draw. */
type ProgramOf = (material: Material) => number;
/** A material's program as last asked, with the `Material.version` it was asked at: a look-up for each comparison of a sort costs more than the switches it saves. On the material, not its `userData`, which its clones take over. */
type Asked = Material & { sortProgram?: number; sortVersion?: number };

function programIn(material: Asked, programOf: ProgramOf): number {
  if (material.sortVersion === material.version) return material.sortProgram!;
  const program = programOf(material);
  if (program === 0) return 0;
  material.sortVersion = material.version;
  return (material.sortProgram = program);
}

/**
 * three's opaque draw order (group, renderOrder, material id, instancing, depth front to back, object id) with the material's draw
 * class between renderOrder and material id. Materials come out of the factories car by car, so by id alone the order runs
 * paint, trim, paint, trim ... and every switch is a `useProgram` plus the new program's texture rebinds (46 program switches for
 * 19 programs in a 32-car frame); by class it runs every paint draw, then every parts draw, then every trim draw. Inside a class
 * (every unclassed material is in one) the draws of one program run together too, once `programOf` knows it.
 */
export function sortByProgram(programOf: ProgramOf): (a: RenderItem, b: RenderItem) => number {
  return (a, b) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (a.material !== b.material) {
      const classA = drawClassOf(a.material);
      const classB = drawClassOf(b.material);
      if (classA !== classB) return classA - classB;
      const programA = programIn(a.material, programOf);
      const programB = programIn(b.material, programOf);
      if (programA !== programB) return programA - programB;
      return idOf(a.material) - idOf(b.material);
    }
    if (a.materialVariant !== b.materialVariant) return a.materialVariant - b.materialVariant;
    if (a.z !== b.z) return a.z - b.z;
    return a.id - b.id;
  };
}
