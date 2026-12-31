import { detCos, detSin } from "../../kernel/physics-core.js";
import { PREFAB } from "../constants.ts";
import { BLOCK_HEIGHT } from "./interior-kinds.ts";
import { drawnHalf, type Frontage } from "./openworld-facade-solids.ts";
import type { Building, Lots } from "./openworld-layout.ts";

/** Metres of the 14 m block a roof may be raised by, picked per building, so a row's roofs do not all lie on one line. */
export const ROOF_LIFTS = [0, 0, 0.7, 1.4, 2.8] as const;
/** The per-building hash that picks a lift: its weights on the building's x and z, its stretch and its shift. The facade shader does the same arithmetic. */
export const LIFT_HASH_X = 0.0791;
export const LIFT_HASH_Z = 0.1137;
export const LIFT_PICK_SCALE = 5.7;
export const LIFT_PICK_SHIFT = 0.3;

/** The lift (block metres) of the roof of a building standing at (x, z), in the shader's 32-bit arithmetic, so the solid roof and the drawn one agree. */
export function roofLiftAt(x: number, z: number): number {
  const f32 = Math.fround;
  const hash = f32(f32(f32(x) * f32(LIFT_HASH_X)) + f32(f32(z) * f32(LIFT_HASH_Z)));
  const building = f32(hash - Math.floor(hash));
  const pick = f32(f32(building * f32(LIFT_PICK_SCALE)) + f32(LIFT_PICK_SHIFT));
  return ROOF_LIFTS[Math.floor(f32(f32(pick - Math.floor(pick)) * ROOF_LIFTS.length))]!;
}

/** How high (m) the roof of a building `height` m tall standing at (x, z) is drawn. */
export function roofTopAt(x: number, z: number, height: number): number {
  return ((BLOCK_HEIGHT + roofLiftAt(x, z)) * height) / BLOCK_HEIGHT;
}

/** A building's walls reach this share of its roof's height: into the slab (`PREFABS["roof-slab"]`) and never through it. */
export const WALL_TOP_SHARE = 0.96;

/** A building's flat roof: its middle, its yaw (its street side is local +x), its half sides out to the slab's edge along that x and across it, its top (m), and whether it is a rear wing's, whose street side is its house's back wall. */
export type Roof = { x: number; z: number; yaw: number; cos: number; sin: number; halfDepth: number; halfWidth: number; top: number; wing: boolean };

function roofOf(building: Building): Roof {
  return { x: building.x, z: building.z, yaw: building.yaw, cos: detCos(building.yaw), sin: detSin(building.yaw), halfDepth: building.depth / 2, halfWidth: building.width / 2, top: roofTopAt(building.x, building.z, building.height), wing: building.annex === true };
}

/** Every roof inside the walls (the houses', the shops' and the rear ells'), in the order of the lots' buildings. */
export function roofsOf(lots: Pick<Lots, "buildings">): Roof[] {
  return lots.buildings.map(roofOf);
}

/** The world point `out` m from the roof's middle toward its street and `across` m along its front. */
export function roofPoint(roof: Roof, out: number, across: number): { x: number; z: number } {
  return { x: roof.x + roof.cos * out + roof.sin * across, z: roof.z - roof.sin * out + roof.cos * across };
}

/** Whether (x, z) is over the roof, `margin` m in from its edge (negative: out past it). */
export function overRoof(roof: Roof, x: number, z: number, margin = 0): boolean {
  const dx = x - roof.x;
  const dz = z - roof.z;
  return Math.abs(dx * roof.cos - dz * roof.sin) <= roof.halfDepth - margin && Math.abs(dx * roof.sin + dz * roof.cos) <= roof.halfWidth - margin;
}

type RoofSlabProp = { prefab: typeof PREFAB.roofSlab; x: number; z: number; yaw: number; size: [number, number, number] };

/** Every roof as the solid whoever is up there stands on. */
export function roofSlabProps(roofs: readonly Roof[]): RoofSlabProp[] {
  return roofs.map((roof) => ({ prefab: PREFAB.roofSlab, x: roof.x, z: roof.z, yaw: roof.yaw, size: [2 * roof.halfDepth, roof.top, 2 * roof.halfWidth] }));
}

/** Too high (m) to step on, low enough to climb. */
const PARAPET_HEIGHT = 0.45;
/** The low wall (m) along a roof's street edge (a rear wing has none there) and its back edge. The side edges are party walls, open to the next roof. */
export const PARAPET = { height: PARAPET_HEIGHT, thick: 0.2 } as const;
/** A ladder comes up through a gap in the parapet this wide (m): his shoulders and a hand's breadth each side. */
const PARAPET_GAP = 0.8;

/** A piece of a roof's parapet in the roof's frame (`roofPoint`). */
type ParapetPiece = { out0: number; out1: number; across0: number; across1: number };

/** A roof's parapet, its back one open round `ladderAcross` (null: whole). */
export function parapetsOf(roof: Roof, ladderAcross: number | null): ParapetPiece[] {
  const { halfDepth, halfWidth } = roof;
  const back = { out0: -halfDepth, out1: PARAPET.thick - halfDepth };
  const front: ParapetPiece[] = roof.wing ? [] : [{ out0: halfDepth - PARAPET.thick, out1: halfDepth, across0: -halfWidth, across1: halfWidth }];
  if (ladderAcross === null) return [...front, { ...back, across0: -halfWidth, across1: halfWidth }];
  const pieces = front;
  const from = ladderAcross - PARAPET_GAP / 2;
  const to = ladderAcross + PARAPET_GAP / 2;
  if (from > -halfWidth) pieces.push({ ...back, across0: -halfWidth, across1: from });
  if (to < halfWidth) pieces.push({ ...back, across0: to, across1: halfWidth });
  return pieces;
}

/** The bars (m) of the iron on the roofs and the walls: a deck's rail and a landing's. */
export const IRON_BAR = 0.05;
/** Half the side (m) of a roof hatch's square opening: a grown man's shoulders pass it. */
const HATCH_HALF = 0.45;
/** How high (m) the back of a folding chair on a roof is. */
const CHAIR_BACK_TOP = 0.9;
/** What stands on a rowhome's roof (m), in the facade kit's frame: `x` across the front (the lot's `across` negated), `back` behind the drawn front face, heights from the roof. The chimney stands astride the party wall at the kit's +x edge. */
export const ROOF_KIT = {
  chimney: { back: 9.5, halfWidth: 0.35, halfDepth: 0.7, height: 1.3, capOver: 0.07, cap: 0.12 },
  /** `step`: whoever comes up steps out this far from its middle. */
  hatch: { x: -0.6, back: 5.5, half: HATCH_HALF, curb: 0.35, lidOver: 0.05, lid: 0.05, step: 0.9 },
  condenser: { x: 1, back: 11.5, halfWidth: 0.65, halfDepth: 0.5, height: 1 },
  deck: { halfWidth: 1.6, front: 2.5, back: 5.5, platform: 0.3, rail: 1, bar: IRON_BAR },
  /** Two folding chairs side by side that look over the street, on the roof of a house with its hatch open, and the spot at the parapet beside them. The +x half of the front is free of them: a coop or a mast stands there. */
  chairs: { x: [-1.7, -0.9], back: 1.9, half: 0.25, seat: 0.45, top: CHAIR_BACK_TOP },
  lookout: { x: -0.15, back: 0.75 },
} as const;

/** A ladder's width (m): two hands abreast on a rung. */
const LADDER_WIDTH = 0.45;
/** A ladder (m): its rungs' pitch, its width, how far its rungs stand off the wall, how far its rails go on over the roof, and how far off the wall the climber's middle is. */
export const LADDER = { rung: 0.3, width: LADDER_WIDTH, off: 0.18, over: 1.35, climber: 0.52 } as const;

/** The share (of 100) of houses with a condenser on the roof and with a roof deck, each from its own bits of the house's variant. */
const CONDENSER_SHARE = 45;
const DECK_SHARE = 20;
const CONDENSER_BITS = 8;
const DECK_BITS = 16;
const PERCENT = 100;

export const hasCondenser = (frontage: Pick<Frontage, "variant">): boolean => (frontage.variant >>> CONDENSER_BITS) % PERCENT < CONDENSER_SHARE;
/** A deck stands over the hatch's place: a house with a way up through its hatch has none. */
export const hasDeck = (frontage: Pick<Frontage, "variant" | "hatchOpen">): boolean => frontage.hatchOpen !== true && (frontage.variant >>> DECK_BITS) % PERCENT < DECK_SHARE;

/** A fixed world-axis box the walkers' physics holds while a walker is near it. */
export type RoofBox = { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number };

/** A box on `roof` in the frame of what stands on it: `x` across the front (the lot's `across` negated), `back` from the street edge, `y0` to `y1` m over the roof. */
export function fittingBox(roof: Roof, { x0, x1, back0, back1 }: { x0: number; x1: number; back0: number; back1: number }, y0: number, y1: number): RoofBox {
  const a = roofPoint(roof, roof.halfDepth - back0, -x0);
  const b = roofPoint(roof, roof.halfDepth - back1, -x1);
  return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y0: roof.top + y0, y1: roof.top + y1 };
}

/** The solids on `roof`, each as drawn: its parapet, and a rowhome's (`frontage`, null for any other building) chimney, hatch, condenser and deck. */
export function roofBoxesOf(roof: Roof, ladderAcross: number | null, frontage: Frontage | null): RoofBox[] {
  const boxes: RoofBox[] = [];
  const box = (out0: number, out1: number, across0: number, across1: number, y0: number, y1: number): void => {
    const a = roofPoint(roof, out0, across0);
    const b = roofPoint(roof, out1, across1);
    boxes.push({ x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), y0: roof.top + y0, y1: roof.top + y1 });
  };
  for (const piece of parapetsOf(roof, ladderAcross)) box(piece.out0, piece.out1, piece.across0, piece.across1, 0, PARAPET.height);
  if (frontage === null) return boxes;
  const face = drawnHalf(frontage.depth);
  const stand = (x: number, back: number, halfX: number, halfBack: number, y0: number, y1: number): void => box(face - back - halfBack, face - back + halfBack, -x - halfX, -x + halfX, y0, y1);
  const { chimney, hatch, condenser, deck } = ROOF_KIT;
  stand(roof.halfWidth, chimney.back, chimney.halfWidth, chimney.halfDepth, 0, chimney.height + chimney.cap);
  stand(hatch.x, hatch.back, hatch.half, hatch.half, 0, hatch.curb + hatch.lid);
  if (frontage.hatchOpen === true) for (const x of ROOF_KIT.chairs.x) stand(x, ROOF_KIT.chairs.back, ROOF_KIT.chairs.half, ROOF_KIT.chairs.half, 0, ROOF_KIT.chairs.seat);
  if (hasCondenser(frontage)) stand(condenser.x, condenser.back, condenser.halfWidth, condenser.halfDepth, 0, condenser.height);
  if (!hasDeck(frontage)) return boxes;
  const middle = (deck.front + deck.back) / 2;
  const halfRun = (deck.back - deck.front) / 2;
  stand(0, middle, deck.halfWidth, halfRun, 0, deck.platform);
  stand(0, deck.front, deck.halfWidth, deck.bar / 2, deck.platform, deck.platform + deck.rail);
  for (const side of [-1, 1]) stand(side * deck.halfWidth, middle, deck.bar / 2, halfRun, deck.platform, deck.platform + deck.rail);
  return boxes;
}
