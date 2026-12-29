import * as THREE from "three";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { ROOFLINE } from "../world/constants.ts";
import { FACADE_FACE, faceBands, isOpenStyle, shopGroundOf } from "../world/openworld/facade-windows.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { BACK_DOOR, BAY_WIDTH, BLOCK_HEIGHT, buildingHeight, CHURCH_LEAF, DEFAULT_STOREYS, frontBayWidth, ROLLER_DOOR, ROWHOME_FLOOR_Y, SHOP_FLOOR_Y, SIDE_DOORWAY, SIDE_FLOOR_Y, sideDoorAcross, streetDoorways, type Opening } from "../world/openworld/interior-kinds.ts";
import { drawnHalf, LOT_WIDTH } from "../world/openworld/openworld-facade-solids.ts";
import { BACK_DOORWAY, FACADE_LAYERS, type FacadeStyle, LAYER, ROOF_LAYER, ROOF_TILE_M } from "./facades.ts";
import { box, type Piece, type SurfaceRegion } from "./prefab-pieces.ts";

/**
 * A city block cut into regions, each reading its own layer of the style's layered textures (`facades.ts`) with its uv in real metres (a tile's own
 * height and one bay's width), so a layer repeats by its true size at any block size: per face the ground band, the storeys (one quad, the layer repeating
 * up it), the cornice, and the corner stones; the street face (+x, which a row of blocks turns to the road) has the shopfront band, the other three walls
 * run their storeys to the ground and keep a share of the relief. The roof slab's top is read from the roof strips by the shader.
 */

/** Half a block's side (m): a block is 11.8 m square. */
export const HALF = 5.9;
/** The corner stones' width (m), and the height (m) one tile of their layer spans (its six courses). */
const QUOIN_W = 0.6;
const QUOIN_TILE_H = 1.8;
/** How far a wall reaches below the block's ground (m), so a slope under it shows wall, not a gap. */
const UNDER = 1.5;
/** The share of the normal map a side or back wall keeps: plainer than the street face. */
const SIDE_RELIEF = 0.5;
/** The roof slab: its top (m) and its sides' colour (a concrete parapet). */
const SLAB_TOP = 14;
const PARAPET = 0xd8d4cc;
/** Two heights of a face this close (block metres) are one. */
const BAND_SLACK = 1e-6;
/** The street face's index among the four faces a block is built from (turned a quarter each): +x. */
const STREET_FACE = 1;

/** A vertical band of a face: its height range (m), the layer it reads and the layer's v range over it. */
type Band = { y0: number; y1: number; layer: number; v0: number; v1: number; relief: number };

/** The bands of a face from the ground up: a strip below the ground, the shopfront (the street face), the storeys, the cornice. An open world style with an interior draws every face on the window table's bands, and its side faces in as many bays as they hold; its city stands on flat ground, so nothing of it is below. */
function bands(style: FacadeStyle, street: boolean, table: ReturnType<typeof faceBands> | null): Band[] {
  const { cornice, floor, ground } = FACADE_LAYERS[style].metres;
  const relief = street ? 1 : SIDE_RELIEF;
  if (table !== null) return table.bands.map((band): Band => ({ ...band, relief }));
  const bottom = street ? ground : 0;
  const top = ROOFLINE - cornice;
  const storeys = Math.max(1, Math.round((top - bottom) / floor));
  const out: Band[] = [{ y0: -UNDER, y1: 0, layer: street ? LAYER.ground : LAYER.floor, v0: 0, v1: 0, relief }];
  if (street) out.push({ y0: 0, y1: ground, layer: LAYER.ground, v0: 0, v1: 1, relief });
  out.push({ y0: bottom, y1: top, layer: LAYER.floor, v0: 0, v1: storeys, relief }, { y0: top, y1: ROOFLINE, layer: LAYER.cornice, v0: 0, v1: 1, relief });
  return out;
}

/** The street face's storeys as drawn (block metres) for a building of `storeys` storeys: where the first starts, how tall each is and how many. */
export function streetStoreys(style: FacadeStyle, storeys = DEFAULT_STOREYS): { start: number; height: number; storeys: number } {
  const floor = bands(style, true, isOpenStyle(style) ? faceBands(style, STREET_FACE, storeys) : null).find((band) => band.layer === LAYER.floor && band.v1 > 0)!;
  return { start: floor.y0, height: (floor.y1 - floor.y0) / floor.v1, storeys: floor.v1 };
}

/** A quad on the +z face from x0 to x1 and y0 to y1, its uv running u0 to u1 and v0 to v1 left to right and bottom to top. */
function quad(x0: number, x1: number, y0: number, y1: number, u: readonly [number, number], v: readonly [number, number]): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0).translate((x0 + x1) / 2, (y0 + y1) / 2, HALF);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u[0] + uv.getX(i) * (u[1] - u[0]), v[0] + uv.getY(i) * (v[1] - v[0]));
  return g;
}

/** A rectangle of a face in block metres. */
type FaceRect = { x0: number; x1: number; y0: number; y1: number };

/** Where a rowhome's back door is in its back face; null on any other face and style. */
function backDoorway(style: FacadeStyle, index: number, storeys: number): FaceRect | null {
  if (index !== FACADE_FACE.back || !isOpenStyle(style) || shopGroundOf(style)) return null;
  const across = HALF / drawnHalf(LOT_WIDTH);
  const up = BLOCK_HEIGHT / buildingHeight(storeys, false);
  return { x0: (BACK_DOOR.centre - BACK_DOOR.width / 2) * across, x1: (BACK_DOOR.centre + BACK_DOOR.width / 2) * across, y0: ROWHOME_FLOOR_Y * up, y1: (ROWHOME_FLOOR_Y + BACK_DOOR.top) * up };
}

const CHURCH = "church";
/** A front with a side door is two bays wide (m), the church's three. */
const frontWithSideDoor = (style: FacadeStyle): number => (style === CHURCH ? frontBayWidth(CHURCH) : 2 * BAY_WIDTH);

/** Metres on the street face of a building of `style` with a side door, as block metres: across, up and out of it. */
function sideDoorScale(style: FacadeStyle, storeys: number): { across: number; up: number; out: number } {
  return { across: HALF / drawnHalf(frontWithSideDoor(style)), up: BLOCK_HEIGHT / buildingHeight(storeys, isOpenStyle(style) && shopGroundOf(style)), out: HALF / drawnHalf(LAYOUT.houseDepth) };
}

/** The doorways cut in the street face of a building with a side door, from the viewer's left; that face's own right is the plan's left. A church's own portal is cut here too: no picture has a hole for it. */
function doorwaysCut(style: FacadeStyle, storeys: number): FaceRect[] {
  const { across, up } = sideDoorScale(style, storeys);
  const width = frontWithSideDoor(style);
  const cut = ({ centre, width: wide, top }: Pick<Opening, "centre" | "width" | "top">, floorY: number): FaceRect => ({ x0: (-centre - wide / 2) * across, x1: (-centre + wide / 2) * across, y0: 0, y1: (floorY + top) * up });
  const side = cut({ ...SIDE_DOORWAY, centre: sideDoorAcross(width) }, SIDE_FLOOR_Y);
  if (style === "garage") return [side, cut(ROLLER_DOOR, SHOP_FLOOR_Y)];
  if (style !== CHURCH) return [side];
  const leaves = streetDoorways(CHURCH, width);
  return [cut({ centre: 0, width: leaves.reduce((sum, leaf) => sum + leaf.width, 0), top: leaves[0]!.top }, SHOP_FLOOR_Y), side].sort((a, b) => a.x0 - b.x0);
}

/** Half the church portal's opening, how wide its stone surround is and how far that stands out of the wall (m): under a body's half, since nothing solid is there. */
const PORTAL_HALF = CHURCH_LEAF.width;
const PORTAL_RING = 0.42;
const PORTAL_OUT = 0.24;
/** Its arch springs from the leaves' heads. */
const PORTAL_SPRING = SHOP_FLOOR_Y + CHURCH_LEAF.top;
const ARC_POINTS = 7;
/** The stone over the leaves stands this far out of the wall (m), in this shade of the wall's. */
const TYMPANUM_OUT = 0.04;
const TYMPANUM_SHADE = 0xc9bda8;
const DOOR_STONE = 0xf2ead9;
/** The patch of the church's ground band that is bare stone, as shares of it, and the metres of portal it is laid over. */
const STONE_PATCH = { u: 0.72, v: 0.42, uSpan: 0.2, vSpan: 0.5, wide: 3, tall: 4.8 } as const;
/** The shelter's plain stone frame: its width and how far it stands out (m). */
const DOOR_FRAME = 0.14;
const DOOR_FRAME_OUT = 0.07;

/** The right half of the portal's pointed arch, `reach` m outside the opening, from its foot to its point: an arc struck from the far jamb. */
function arcOf(reach: number): THREE.Vector2[] {
  const radius = 2 * PORTAL_HALF + reach;
  const top = Math.acos(PORTAL_HALF / radius);
  return Array.from({ length: ARC_POINTS }, (_, at) => new THREE.Vector2(-PORTAL_HALF + radius * Math.cos((top * at) / (ARC_POINTS - 1)), PORTAL_SPRING + radius * Math.sin((top * at) / (ARC_POINTS - 1))));
}

const mirrored = (half: readonly THREE.Vector2[]): THREE.Vector2[] => half.map(({ x, y }) => new THREE.Vector2(-x, y)).reverse();
const cutStone = (outline: readonly THREE.Vector2[], out: number): THREE.BufferGeometry => new THREE.ExtrudeGeometry(new THREE.Shape([...outline]), { depth: out, bevelEnabled: false });
const stoneBlock = (x0: number, x1: number, y0: number, y1: number, out: number): THREE.BufferGeometry => new THREE.BoxGeometry(x1 - x0, y1 - y0, out).translate((x0 + x1) / 2, (y0 + y1) / 2, out / 2);

/**
 * The stonework of the church's two doors in metres on its street face (x from its middle to the viewer's right, y up, z out of the wall): the portal's surround under its pointed arch, the stone over the
 * leaves and a sill, and a plain frame round the shelter's door, whose middle is at `shelter`; every piece reads the bare stone of the church's own picture.
 */
function churchDoorStone(wall: MaterialId, shelter: number): Piece[] {
  const [inner, outer] = [arcOf(0), arcOf(PORTAL_RING)];
  const foot = (x: number): THREE.Vector2 => new THREE.Vector2(x, 0);
  const edge = PORTAL_HALF + PORTAL_RING;
  const surround = [foot(PORTAL_HALF), foot(edge), ...outer, ...mirrored(outer).slice(1), foot(-edge), foot(-PORTAL_HALF), ...mirrored(inner).reverse().slice(0, -1), ...inner.slice().reverse()];
  const half = SIDE_DOORWAY.width / 2;
  const head = SIDE_FLOOR_Y + SIDE_DOORWAY.top;
  const stones: [THREE.BufferGeometry, number, number][] = [
    [cutStone(surround, PORTAL_OUT), DOOR_STONE, 0],
    [cutStone([...inner, ...mirrored(inner).slice(1)], TYMPANUM_OUT), TYMPANUM_SHADE, 0],
    [stoneBlock(-edge - 0.1, edge + 0.1, -0.1, SHOP_FLOOR_Y, PORTAL_OUT + 0.12), DOOR_STONE, 0],
    [stoneBlock(shelter - half - DOOR_FRAME, shelter - half, 0, head + DOOR_FRAME, DOOR_FRAME_OUT), DOOR_STONE, shelter],
    [stoneBlock(shelter + half, shelter + half + DOOR_FRAME, 0, head + DOOR_FRAME, DOOR_FRAME_OUT), DOOR_STONE, shelter],
    [stoneBlock(shelter - half, shelter + half, head, head + DOOR_FRAME, DOOR_FRAME_OUT), DOOR_STONE, shelter],
  ];
  return stones.map(([geometry, shade, middle]): Piece => {
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    for (let at = 0; at < uv.count; at++) uv.setXY(at, STONE_PATCH.u + ((position.getX(at) - middle) / STONE_PATCH.wide + 0.5) * STONE_PATCH.uSpan, STONE_PATCH.v + (position.getY(at) / STONE_PATCH.tall) * STONE_PATCH.vSpan);
    return [geometry, shade, wall, [LAYER.ground, 1, 0]];
  });
}

/** The quads of a band, `whole`, reading `u` and `v` over it: one, or, where the doorway `hole` stands on its bottom edge, the wall either side of the hole and over it and the piece in it, marked `BACK_DOORWAY`. */
function bandQuads(whole: FaceRect, u: readonly [number, number], v: readonly [number, number], hole: FaceRect | null, metres: number): { geometry: THREE.BufferGeometry; metres: number }[] {
  if (hole === null || whole.y0 > hole.y0 + BAND_SLACK || whole.y1 < hole.y1) return [{ geometry: quad(whole.x0, whole.x1, whole.y0, whole.y1, u, v), metres }];
  const uAt = (x: number): number => u[0] + ((x - whole.x0) / (whole.x1 - whole.x0)) * (u[1] - u[0]);
  const vAt = (y: number): number => v[0] + ((y - whole.y0) / (whole.y1 - whole.y0)) * (v[1] - v[0]);
  const part = ({ x0, x1, y0, y1 }: FaceRect): THREE.BufferGeometry => quad(x0, x1, y0, y1, [uAt(x0), uAt(x1)], [vAt(y0), vAt(y1)]);
  return [
    { geometry: part({ ...whole, x1: hole.x0 }), metres },
    { geometry: part({ ...whole, x0: hole.x1 }), metres },
    { geometry: part({ ...whole, x0: hole.x0, x1: hole.x1, y0: hole.y1 }), metres },
    { geometry: part({ ...whole, x0: hole.x0, x1: hole.x1, y1: hole.y1 }), metres: BACK_DOORWAY },
  ];
}

/** `bandQuads` for a band with several doorways, from left to right: the band is parted midway between them. */
function cutBand(whole: FaceRect, u: readonly [number, number], v: readonly [number, number], holes: readonly FaceRect[], metres: number): { geometry: THREE.BufferGeometry; metres: number }[] {
  const uAt = (x: number): number => u[0] + ((x - whole.x0) / (whole.x1 - whole.x0)) * (u[1] - u[0]);
  const edges = [whole.x0, ...holes.slice(1).map((hole, at) => (holes[at]!.x1 + hole.x0) / 2), whole.x1];
  return Array.from({ length: Math.max(1, holes.length) }, (_, at) => bandQuads({ ...whole, x0: edges[at]!, x1: edges[at + 1]! }, [uAt(edges[at]!), uAt(edges[at + 1]!)], v, holes[at] ?? null, metres)).flat();
}

/** The faces a building shares with its neighbours: the two sides, the plan's +across and -across. */
const SIDE_FACES: readonly number[] = [0, 2];

/** One face of the block, its quads turned to face `index` (a quarter turn each); `wall` is its material id. A `slab` has the street face's shopfront band on every face. A `party` wall (a side with a neighbour against it) is bare: every band but the cornice reads the style's plain patch of wall. */
function face(style: FacadeStyle, wall: MaterialId, index: number, slab: boolean, storeys: number, party: boolean, sideDoor: boolean): Piece[] {
  const spec = FACADE_LAYERS[style];
  const street = slab || index === STREET_FACE;
  const stones = spec.layers > LAYER.quoin;
  const inner = stones ? 2 * HALF - 2 * QUOIN_W : 2 * HALF;
  const table = !slab && isOpenStyle(style) ? faceBands(style, index, storeys) : null;
  const bays = table?.bays ?? Math.max(1, Math.round(inner / ((2 * HALF) / spec.bays)));
  const bay = inner / bays;
  const turn = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateY((index * Math.PI) / 2);
  const region = (layer: number, relief: number): SurfaceRegion => [layer, relief, slab ? 1 : 0];
  const cut = sideDoor && index === STREET_FACE;
  const back = table === null ? null : backDoorway(style, index, storeys);
  const doorways = cut ? doorwaysCut(style, storeys) : back === null ? [] : [back];
  const out: Piece[] = [];
  for (const band of bands(style, street, table)) {
    const cornice = band.layer === LAYER.cornice;
    // The cornice runs the whole width (the stones stop under it); the rest between the stones.
    const x0 = cornice || !stones ? -HALF : -inner / 2;
    const x1 = cornice || !stones ? HALF : inner / 2;
    const bare = party && SIDE_FACES.includes(index) && !cornice;
    const [plainU, plainV] = spec.plain as readonly [number, number];
    const across: [number, number] = bare ? [plainU, plainU] : [(x0 + inner / 2) / bay, (x1 + inner / 2) / bay];
    const up: [number, number] = bare ? [plainV, plainV] : [band.v0, band.v1];
    for (const { geometry, metres } of cutBand({ x0, x1, y0: band.y0, y1: band.y1 }, across, up, doorways, slab ? 1 : 0)) if (!cut || metres !== BACK_DOORWAY) out.push([turn(geometry), 0xffffff, wall, [bare ? LAYER.floor : band.layer, band.relief, metres]]);
  }
  if (stones) {
    const top = ROOFLINE - FACADE_LAYERS[style].metres.cornice;
    const courses: [number, number] = [0, (top + UNDER) / QUOIN_TILE_H];
    out.push([turn(quad(-HALF, -HALF + QUOIN_W, -UNDER, top, [0, 1], courses)), 0xffffff, wall, region(LAYER.quoin, 1)]);
    out.push([turn(quad(HALF - QUOIN_W, HALF, -UNDER, top, [1, 0], courses)), 0xffffff, wall, region(LAYER.quoin, 1)]);
  }
  return out;
}

/** The roof slab: its sides read a bare patch of the style's wall, its top is in roof tiles (`ROOF_TILE_M`), for the shader to cover from the roof strips. */
function roofSlab(style: FacadeStyle, wall: MaterialId, slab: boolean): Piece[] {
  const [u, v] = FACADE_LAYERS[style].plain as readonly [number, number];
  const sides = box(12, 0.5, 12, 0, 13.75, 0);
  const uv = sides.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  // A box's faces are +x, -x, +y, -y, +z, -z, six indices each: leave the +y face to the top piece.
  const indices = Array.from((sides.index as THREE.BufferAttribute).array);
  sides.setIndex([...indices.slice(0, 12), ...indices.slice(18)]);
  const top = new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2).translate(0, SLAB_TOP, 0);
  const position = top.getAttribute("position");
  const topUv = top.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < topUv.count; i++) topUv.setXY(i, position.getX(i) / ROOF_TILE_M, position.getZ(i) / ROOF_TILE_M);
  return [[sides, PARAPET, wall, [LAYER.floor, 1, 0]], [top, 0xffffff, MAT.BUILDING_ROOF, [ROOF_LAYER, 1, slab ? 1 : 0]]];
}

/** A city block in `style`: its four faces and its roof slab; `wall` is the faces' material id. A `slab` is a block drawn at a stretched instance scale: its uv is laid in the instance's own metres (`facades.ts`). The open world's styles are laid for the `storeys` of the building they stand on, and bare on both sides where `party`; `sideDoor`: with that doorway open in the front. */
export function buildingPieces(style: FacadeStyle, wall: MaterialId, slab = false, storeys = DEFAULT_STOREYS, party = false, sideDoor = false): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < 4; i++) out.push(...face(style, wall, i, slab, storeys, party, sideDoor));
  out.push(...roofSlab(style, wall, slab));
  if (sideDoor && style === CHURCH) {
    const { across, up, out: outward } = sideDoorScale(style, storeys);
    for (const [geometry, ...rest] of churchDoorStone(wall, -sideDoorAcross(frontWithSideDoor(style)))) out.push([geometry.scale(across, up, outward).translate(0, 0, HALF).rotateY((STREET_FACE * Math.PI) / 2), ...rest]);
  }
  return out;
}
