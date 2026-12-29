import type { Fit } from "./dummy-rig.ts";

/** Skin raised on a nose: `forward` m at its middle, `x` out from the face's (on both sides) and at height `y`, falling off as a bell over `wide` and `tall` (m). */
type Dab = { x: number; y: number; wide: number; tall: number; forward: number };

/** The men's baked nose is a wedge cut off flat: its bridge is filled toward the brow, its underside rounded under the tip, and its wings swell. Its tip stays within the 14 mm the bodies' three noses stand off the lip: farther out it is a beak. */
export const HIS_NOSE: readonly Dab[] = [
  { x: 0, y: 1.619, wide: 0.008, tall: 0.014, forward: 0.0018 },
  { x: 0, y: 1.588, wide: 0.012, tall: 0.008, forward: 0.0045 },
  { x: 0.0165, y: 1.588, wide: 0.007, tall: 0.008, forward: 0.003 },
];

/** The woman's is a blade: its bridge and its wings are filled out. */
export const HER_NOSE: readonly Dab[] = [
  { x: 0.006, y: 1.606, wide: 0.005, tall: 0.016, forward: 0.0022 },
  { x: 0.0135, y: 1.578, wide: 0.006, tall: 0.007, forward: 0.003 },
];

/** The face's skin, and no other of the head's, lies this far (m) ahead. */
const FACE_Z = 0.085;

/** `dabs` put on `fit`'s nose. */
export function sculptNose({ rest, neckWeight }: Fit, dabs: readonly Dab[]): void {
  for (let i = 0; i < neckWeight.length; i++) {
    const [out, y, z] = [Math.abs(rest[i * 3]!), rest[i * 3 + 1]!, rest[i * 3 + 2]!];
    if (neckWeight[i]! < 1 || z < FACE_Z) continue;
    for (const dab of dabs) rest[i * 3 + 2]! += dab.forward * Math.exp(-(((out - dab.x) / dab.wide) ** 2) - ((y - dab.y) / dab.tall) ** 2);
  }
}
