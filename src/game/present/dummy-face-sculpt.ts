import { smooth, type Fit } from "./dummy-rig.ts";

/** Skin raised on a face: `forward` m (under 0: sunk) and `up` m at its middle, `x` out from the face's (on both sides) and at height `y`, falling off as a bell over `wide` and `tall` (m). */
type Dab = { x: number; y: number; wide: number; tall: number; forward: number; up?: number };
/** A jaw, and the neck under it, drawn in: `share` of the half width at height `y`, as a bell over `tall` (m). */
type Jaw = { y: number; tall: number; share: number };
type FaceSculpt = { dabs: readonly Dab[]; jaw?: Jaw };

/**
 * The men's baked nose is a wedge cut off flat: its bridge is filled toward the brow, its underside rounded under the tip, and its wings swell. Its tip stays within the 14 mm the bodies' three noses stand off the
 * skin under it: farther out it is a beak. Under it the baked face is one plane down to the neck: the lips stand out of it as one mound (their own relief is painted), a groove runs under them, and the chin comes
 * forward, and up as far: every build's crew neck is cut from his rest pose by a cone that opens at 45 degrees and passes a millimetre under his chin.
 */
const HIS_DABS: readonly Dab[] = [
  { x: 0, y: 1.619, wide: 0.008, tall: 0.014, forward: 0.0018 },
  { x: 0, y: 1.588, wide: 0.012, tall: 0.008, forward: 0.0045 },
  { x: 0.0165, y: 1.588, wide: 0.007, tall: 0.008, forward: 0.003 },
  { x: 0, y: 1.553, wide: 0.022, tall: 0.01, forward: 0.003 },
  { x: 0, y: 1.536, wide: 0.018, tall: 0.005, forward: -0.0021 },
  { x: 0, y: 1.519, wide: 0.021, tall: 0.009, forward: 0.003, up: 0.003 },
];

/** The slender man's neck runs up into his cheeks as wide as they are, and his head is a block: it is drawn in under the ears and the jaw, and is its own width again at the collar. The stout man keeps his. */
export const HIS_FACE: FaceSculpt = { dabs: HIS_DABS, jaw: { y: 1.533, tall: 0.026, share: 0.14 } };
export const STOUT_FACE: FaceSculpt = { dabs: HIS_DABS };

/** The woman's nose is a blade: its bridge and its wings are filled out. Her lips, groove and chin are as his. */
export const HER_FACE: FaceSculpt = {
  dabs: [
    { x: 0.006, y: 1.606, wide: 0.005, tall: 0.016, forward: 0.0022 },
    { x: 0.0135, y: 1.578, wide: 0.006, tall: 0.007, forward: 0.003 },
    { x: 0, y: 1.5494, wide: 0.021, tall: 0.0095, forward: 0.0028 },
    { x: 0, y: 1.533, wide: 0.016, tall: 0.005, forward: -0.0014 },
    { x: 0, y: 1.514, wide: 0.017, tall: 0.008, forward: 0.0026 },
  ],
};

/** The face's skin, and no other of the head's, lies this far (m) ahead; a jaw is drawn in from the nape (`JAW_Z`'s first) on, whole from its second. */
const FACE_Z = 0.05;
const JAW_Z = [-0.05, -0.01] as const;

/** `sculpt` put on `fit`'s face: its vertices moved, none added. */
export function sculptFace({ rest, neckWeight }: Fit, { dabs, jaw }: FaceSculpt): void {
  for (let i = 0; i < neckWeight.length; i++) {
    const [out, y, z] = [Math.abs(rest[i * 3]!), rest[i * 3 + 1]!, rest[i * 3 + 2]!];
    if (neckWeight[i]! < 1) continue;
    if (jaw !== undefined) rest[i * 3]! *= 1 - jaw.share * Math.exp(-(((y - jaw.y) / jaw.tall) ** 2)) * smooth(JAW_Z[0], JAW_Z[1], z);
    if (z < FACE_Z) continue;
    for (const dab of dabs) {
      const share = Math.exp(-(((out - dab.x) / dab.wide) ** 2) - ((y - dab.y) / dab.tall) ** 2);
      rest[i * 3 + 1]! += (dab.up ?? 0) * share;
      rest[i * 3 + 2]! += dab.forward * share;
    }
  }
}
