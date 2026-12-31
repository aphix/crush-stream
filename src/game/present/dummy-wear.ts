import { headAt, measureFace, measureHead, RIM_AT, type Head } from "./dummy-head.ts";
import { hairFor } from "./dummy-hair.ts";
import { box, DOME, surfaceZ, TUBE_SIDES } from "./dummy-loft.ts";
import { casualWear, fitted } from "./dummy-garments.ts";
import { BUILD, CAPPED, HEAD, KNITTED, PEAKED, ROLE, SHADES, WHISKERS, type Fit, type Ring, type Shell } from "./dummy-rig.ts";
import { PRINT_CELL } from "./dummy-texture.ts";
import { uniformWear } from "./dummy-uniform.ts";
import { womanWear } from "./dummy-woman.ts";

/** Each build's wear, lofted on its own fitted body: the head's here, the garments' from their own modules. */

const { HAIR, BRIM, EYES, MUSTACHE } = ROLE;

/**
 * The cap's peak stands this far (m) out of its crown, its reach falling off with the 6th power away from the centre: the
 * reference's baseball cap, a long brim out over the face that keeps to the front. The peak's rings step down from the rim by
 * `PEAK_TOP_DROP` then `PEAK_DROP`.
 */
const PEAK_REACH = 0.07;
const PEAK_POWER = 6;
const PEAK_TOP_DROP = 0.004;
const PEAK_DROP = 0.01;
/** The crown's rings round the head's top at these drops (m) under it; a pole straight over a wide ring would be a cone. */
const CROWN_DROPS = [0.004, 0.016, 0.035];
/** The street body's cap has all its sides, its edge and this ring of the crown's: six sides cut 13 mm into a round head, and from the crown's first ring, a palm wide, it was a cone inside it. */
const CAP_SHOULDER = 3;
/** Metres a cap's crown stands off the skull's own section (a cap over short hair or none), at every ring: it follows the skull, not an ellipse about it. */
const CROWN_OUT = 0.008;
/** The cap's star (m): its middle this far above the rim on the crown's front, and its print cell's size (the star fills 0.7 of it). */
const EMBLEM_RISE = 0.034;
const EMBLEM_SIZE = [0.0605, 0.0605] as const;
/** A knitted cap's edge is folded up this high (m) over the rim: here in the v of the star's print, which every crown vertex carries. */
const FOLD_HEIGHT = 0.032;
export const KNIT_FOLD_V = (FOLD_HEIGHT - EMBLEM_RISE) / EMBLEM_SIZE[1] + 0.5;
/**
 * A knitted cap is a peaked one's crown pulled on in the vertex shader: from `high` m over the rim (`rim`, the same on every build to a few mm) down to it, its rings go up to
 * `drop` m lower, `slant` of their z less in front and more behind, and up to `stretch` of their width wider, to clear the skull there; the full width from `fold` of the way down, so the folded edge stands upright.
 */
export const KNIT_PULL = { rim: 1.679, high: 0.06, drop: 0.034, slant: 0.08, stretch: 0.08, fold: 0.5 } as const;
/**
 * What a cap covers is drawn `inward` of its way toward the point (0, `y`, `z`) in the head, more and more between these heights (m) over the cap's edge, `skin` none at the edge itself, where it is seen, `locks` from under it; between the heights `held` they swing less and less, not at all under the cap: the street body's cap has so few
 * corners that it cuts 2 cm into the head it is fitted to.
 */
export const UNDER_CAP = { inward: 0.45, y: 1.655, z: 0.015, skin: [0, 0.016], locks: [-0.014, 0.004], held: [-0.075, -0.014] } as const;
/** A cap is closed under its edge by a level ring that runs in to this share of the edge's radii, inside the skull: its inside is not drawn, and the head under it is drawn in (`UNDER_CAP`). */
const UNDERSIDE_IN = 0.6;
/** A print on the crown's front shows only on its front, past this z (m) of the head's middle at the rim. */
const EMBLEM_FROM = 0.03;
/**
 * Dark glasses: two flat oval lenses (rings: m above the eye line, half width) `LENS_HALF_DEPTH` thick at `LENS_X` either side,
 * `LENS_OUT` in front of the brow, a bridge over the nose and arms back to the ears, each joined to its lens by a hinge.
 */
const LENS_X = 0.037;
const LENS_RINGS = [[0.013, 0.012], [0.009, 0.021], [0, 0.025], [-0.008, 0.021], [-0.013, 0.01]] as const;
const LENS_HALF_DEPTH = 0.003;
const LENS_OUT = 0.006;
const BROW_RISE = 0.015;
const BRIDGE_HEIGHT = 0.005;
const BRIDGE_THICK = 0.004;
const ARM_SIZE = [0.004, 0.005, 0.105] as const;
const FRAME_RISE = 0.006;
/** The bridge and each hinge reach this far (m) into the lens they join. */
const JOINT_INTO_LENS = 0.004;
/** The moustache: a bar on the upper lip, `MOUSTACHE_RISE` m over the mouth's line, sunk `MOUSTACHE_SINK` into the face. */
const MOUSTACHE_SIZE = [0.04, 0.008, 0.012] as const;
const MOUSTACHE_RISE = 0.01;
const MOUSTACHE_SINK = 0.002;
/**
 * The ears (the baked head has none to speak of): a thin blade each side, its front edge rooted in the skull at the temple and its rear edge swept
 * out `EAR_SWEEP` rad from the skull's surface (a lobe that narrows to the jaw line), `EAR_BACK` m behind the head's middle at `EAR_AT` of the head's height over the chin.
 * Its rings: m over the ear's middle, half length front to back, half thickness, and how far (m) the outer face is dished toward the head there (a rim round a bowl).
 */
const EAR_RINGS = [[0.033, 0.006, 0.003, 0], [0.026, 0.0175, 0.0045, 0.0015], [0.005, 0.022, 0.005, 0.003], [-0.01, 0.017, 0.005, 0.003], [-0.023, 0.011, 0.004, 0.0015], [-0.032, 0.005, 0.003, 0]] as const;
/** 22.5 degrees: the blade's long axis lies along a vertex of the ear's octagon, so its two ends are corners. */
const EAR_SWEEP = Math.PI / 8;
/** The front edge sits this far (m) inside the head's widest. */
const EAR_FRONT_IN = 0.004;
/** Under it a thick root (rings: m over the ear's middle, half thickness, half length) sunk into the skull, 6-sided: the ear grows out of the head with no gap at its root, seen from behind. */
const EAR_ROOT_RINGS = [[0.02, 0.007, 0.008], [0, 0.007, 0.012], [-0.02, 0.007, 0.008]] as const;
const EAR_ROOT_SIDES = 6;
/** The root's middle is this far (m) in from the head's widest. */
const EAR_ROOT_IN = 0.009;
const EAR_AT = 0.47;
const EAR_BACK = 0.012;
const EAR_SIDES = 8;

/** The octagon's radii (m) of a blade `length` and `thick` (halves) on `side`, its rear end swept out `EAR_SWEEP`, its outer face dished `dish`. */
function earRadii(side: number, length: number, thick: number, dish: number): number[] {
  const axis = Math.atan2(-Math.cos(EAR_SWEEP), side * Math.sin(EAR_SWEEP));
  return Array.from({ length: EAR_SIDES }, (_, k) => {
    const away = Math.PI / EAR_SIDES + (2 * Math.PI * k) / EAR_SIDES - axis;
    const radius = 1 / Math.sqrt((Math.cos(away) / length) ** 2 + (Math.sin(away) / thick) ** 2);
    const outer = Math.abs(Math.cos(away)) < 1e-6 && Math.sin(away) * Math.cos(axis + Math.PI / 2) * side > 0;
    return outer ? radius - dish : radius;
  });
}

/** The ears on `head`, drawn on `kinds`: skin, riding the head bone. */
function ears(head: Head, kinds: number): Shell[] {
  const middle = head.chin + EAR_AT * (head.top - head.chin);
  const [halfWidth, , middleZ] = headAt(head, middle);
  return [-1, 1].flatMap((side) => [
    {
      x: side * halfWidth,
      sides: EAR_SIDES,
      kinds,
      bone: HEAD,
      rings: EAR_RINGS.map(([rise, length, thick, dish]): Ring => [middle + rise, 1, 1, middleZ - EAR_BACK, ROLE.SKIN, 1, earRadii(side, length, thick, dish), side * (length * Math.sin(EAR_SWEEP) - EAR_FRONT_IN)]),
      top: 0,
      bottom: 0,
    },
    {
      x: side * (halfWidth - EAR_ROOT_IN),
      sides: EAR_ROOT_SIDES,
      kinds,
      bone: HEAD,
      rings: EAR_ROOT_RINGS.map(([rise, halfThick, halfLong]): Ring => [middle + rise, halfThick, halfLong, middleZ - EAR_BACK, ROLE.SKIN]),
      top: 0,
      bottom: 0,
    },
  ]);
}

/** The bridge over the nose at height `frame`: from the lenses' back plane (`lensZ`) out to `LENS_OUT` past the face, across both lenses' inner edges. */
function bridge(fit: Fit, frame: number, lensZ: number, kinds: number): Shell {
  const front = surfaceZ(fit, 0, frame) + LENS_OUT + BRIDGE_THICK / 2;
  const back = lensZ - LENS_HALF_DEPTH;
  return box(0, frame, (front + back) / 2, [2 * (LENS_X - LENS_RINGS[2][1] + JOINT_INTO_LENS), BRIDGE_HEIGHT, front - back], EYES, kinds, HEAD);
}

/** Dark glasses on `fit`'s face at the eye line `eyes` (m): two lenses, the bridge and the arms. */
function shades(fit: Fit, head: Head, eyes: number, kinds: number): Shell[] {
  const frame = eyes + FRAME_RISE;
  const temple = headAt(head, frame)[0] + ARM_SIZE[0];
  return [-1, 1].flatMap((side) => {
    const lensZ = surfaceZ(fit, side * LENS_X, eyes + BROW_RISE) + LENS_OUT;
    const lens: Shell = { x: side * LENS_X, sides: TUBE_SIDES, kinds, bone: HEAD, rings: LENS_RINGS.map(([rise, halfWidth]): Ring => [eyes + rise, halfWidth, LENS_HALF_DEPTH, lensZ, EYES]), top: 0, bottom: 0 };
    const arm = box(side * temple, frame, lensZ - ARM_SIZE[2] / 2, ARM_SIZE, EYES, kinds, HEAD);
    const hingeFrom = LENS_X + LENS_RINGS[2][1] - JOINT_INTO_LENS;
    const hinge = box((side * (hingeFrom + temple)) / 2, frame, lensZ, [temple - hingeFrom, ARM_SIZE[1], 2 * LENS_HALF_DEPTH], EYES, kinds, HEAD);
    return side < 0 ? [lens, arm, hinge] : [lens, arm, hinge, bridge(fit, frame, lensZ, kinds)];
  });
}

/** The wear of one build, on its own fitted body: cap, hair, dark glasses and moustache, then the garments. */
export function wearFor(build: number, fit: Fit): Shell[] {
  const [head, face] = [measureHead(fit), measureFace(fit)];
  const { top, chin } = head;
  const height = top - chin;
  const rim = chin + RIM_AT * height;
  const crownYs = [...CROWN_DROPS.map((drop) => top - drop), rim];
  const crown = fitted(fit, (vertex) => fit.neckWeight[vertex] === 1, crownYs.map((y) => ({ y, out: CROWN_OUT, role: HAIR })), { bone: HEAD, kinds: build | CAPPED, sides: TUBE_SIDES, axis: [0, headAt(head, rim)[2]] }).rings;
  const edge = crown[crown.length - 1]!;
  const crownRise = top + CROWN_OUT - crownYs[0]!;
  const roundTop = DOME.map(([up, scale]): Ring => [crownYs[0]! + up * crownRise, 1, 1, crown[0]![3], HAIR, 1, crown[0]![6]!.map((radius) => radius * scale), crown[0]![7]]);
  const reach = 1 + PEAK_REACH / Math.max(edge[6]![2]!, edge[6]![3]!);
  const peakRing = (drop: number, frontShare?: number): Ring => [edge[0] - drop, 1, 1, edge[3], BRIM, frontShare, edge[6], edge[7]];
  const onHead = (kinds: number, rings: readonly Ring[], poleTop?: number, poleBottom?: number): Shell => ({ x: 0, sides: TUBE_SIDES, kinds, bone: HEAD, rings, top: poleTop, bottom: poleBottom });
  const peak = { ...onHead(build | CAPPED | PEAKED, [peakRing(0), peakRing(PEAK_TOP_DROP, reach), peakRing(PEAK_DROP, reach), peakRing(PEAK_DROP)]), frontPower: PEAK_POWER };
  // All of it at the edge's own height, so a knitted cap's goes with its edge as that is pulled down.
  const underside = (kinds: number, [y, halfWidth, halfDepth, middleZ, role, frontShare, radii, across]: Ring): Shell => {
    const ringTo = (share: number): Ring => [y, halfWidth, halfDepth, middleZ, role, frontShare, radii!.map((radius) => radius * share), across];
    return { ...onHead(kinds, [ringTo(1), ringTo(UNDERSIDE_IN)]), nearOnly: true };
  };
  const emblem = { cell: PRINT_CELL.EMBLEM, centre: [0, rim + EMBLEM_RISE], size: EMBLEM_SIZE, along: "z", from: edge[3] + EMBLEM_FROM } as const;
  const shells: Shell[] = [{ ...onHead(build | CAPPED, [...roundTop, ...crown], (1 - DOME[0][0]) * crownRise), print: emblem, coarseRings: [CAP_SHOULDER, roundTop.length + crown.length - 1], coarseSides: Array.from({ length: TUBE_SIDES }, (_, k) => k) }, peak];
  // Each cap has one: where a peak is, crown and peak meet at the edge already.
  shells.push(underside(build | CAPPED | KNITTED, edge), underside(build | CAPPED | PEAKED, peakRing(PEAK_DROP)));
  shells.push(...hairFor(build, fit, head));
  if (build === BUILD.WOMAN) shells.push(...womanWear(fit));
  else shells.push(...ears(head, build & ~BUILD.GIRL)); // Her hair lies over hers.
  shells.push(...shades(fit, head, face.eyes.own, build | SHADES));
  const lip = face.mouth.own + MOUSTACHE_RISE;
  shells.push(box(0, lip, surfaceZ(fit, 0, lip) - MOUSTACHE_SINK, MOUSTACHE_SIZE, MUSTACHE, build | WHISKERS, HEAD));
  shells.push(...casualWear(build, fit), ...uniformWear(build, fit));
  return shells;
}
