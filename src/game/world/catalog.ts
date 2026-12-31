/**
 * Data tables the track JSON refers to by id. Pure: no THREE, no DOM.
 * `prefabs.ts` builds the meshes and must cover every `PrefabId`.
 */
import { hypot2, detSin, detCos } from "../kernel/physics-core.js";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { PREFAB, SURFACE } from "./constants.ts";
import { PLAZA_REACH, PLAZA_TOP, plazaBricks } from "./openworld/openworld-plaza.ts";
import { ACORN_LAMP, HOOP_FENCE, KNOCKABLE, PAVILION, POSTS, STREET_KIT, acornPlan, barrierPlan, benchPlan, grillPlan, partyTablePlan, speakerPlan, bikeRackPlan, binPlan, bollardPlan, busStopPlan, cafePlan, hydrantPlan, lawnChairPlan, meterPlan, newsBoxPlan, pavilionPlan, shelterPlan, utilityPolePlan, streetSignPlan } from "./street-kit.ts";
import { brickCollider, bricksTop, CAPITOL, CAPITOL_POOL, CAPITOL_TOP, capitolPlan, capitolPool, FLAGPOLE, flagpolePlan, GARFIELD_MONUMENT, GRANT_MEMORIAL, PEACE_MONUMENT, type Brick, type Collider } from "./landmarks.ts";

export const SURFACE_IDS = [SURFACE.asphalt, SURFACE.concrete, SURFACE.cobble, SURFACE.dirt, SURFACE.gravel, SURFACE.grass, SURFACE.sand, SURFACE.mud] as const;
export type SurfaceId = (typeof SURFACE_IDS)[number];

export type Surface = {
  /** Steering authority, traction and crashed-slide μ multiplier (1 = dry asphalt). */
  grip: number;
  /**
   * Rolling-resistance coefficient Crr (the deceleration is Crr · g). A driven car feels only the excess over asphalt's: the sourced figures
   * behind `ClassStats.launch` / `power` were taken on asphalt, so its share is inside them; a freewheeling car (`neutral`) feels the whole.
   * Engineering ToolBox "Rolling Resistance" (asphalt, cobbles, gravel, sand); Bosch Automotive Handbook 9th ed. via x-engineer.org
   * (unpaved road, field). The field and loose-sand rows take the top of their cited ranges: a run-off is unmown and soft, and a car's flat-out
   * speed on a surface is `power / ((Crr − asphalt's) · g)` (`terminalSpeed`).
   */
  roll: number;
  /** A sealed or laid surface (asphalt, concrete, cobbles), else loose ground: which of its two rows a class's tyre reads (`ClassStats.tyre`). */
  paved: boolean;
  /** The ribbon's material id when this surface is a road, run-off, shortcut or deck top. */
  ribbon: MaterialId;
  /** The terrain cell's id when this is the course's own terrain. */
  terrain: MaterialId;
  /** The terrain cell's id when this surface is painted over another terrain. */
  patch: MaterialId;
  /** Ground colour (sRGB hex) for the road / terrain mesh. */
  color: number;
  /** What a fast or slipping wheel throws onto the car's lower body (`PaintScratches.spatter`); absent: nothing. `color` sRGB hex; `opacity` the most a texel takes (0..1); `density` dots per wheel stamp at full fling; `rate` cover each dot adds (0..1). */
  spatter?: { readonly color: number; readonly opacity: number; readonly density: number; readonly rate: number };
};

export const SURFACES: Record<SurfaceId, Surface> = {
  asphalt: { grip: 1, roll: 0.015, paved: true, color: 0x2b2d33, ribbon: MAT.ROAD_ASPHALT, terrain: MAT.TERRAIN_ASPHALT, patch: MAT.PATCH_ASPHALT }, // ToolBox: ordinary car tyres on concrete / new asphalt 0.01–0.015
  concrete: { grip: 1, roll: 0.015, paved: true, color: 0x8d8a84, ribbon: MAT.ROAD_CONCRETE, terrain: MAT.TERRAIN_CONCRETE, patch: MAT.PATCH_CONCRETE }, // the same row
  cobble: { grip: 0.85, roll: 0.03, paved: true, color: 0x5d5a56, ribbon: MAT.ROAD_COBBLE, terrain: MAT.TERRAIN_COBBLE, patch: MAT.PATCH_COBBLE }, // ToolBox: cobbles, large worn 0.03
  dirt: { grip: 0.72, roll: 0.05, paved: false, color: 0x6e5640, ribbon: MAT.ROAD_DIRT, terrain: MAT.TERRAIN_DIRT, patch: MAT.PATCH_DIRT, spatter: { color: 0x9c8160, opacity: 0.7, density: 8, rate: 0.3 } }, // Bosch: unpaved road 0.05; dusty tan
  gravel: { grip: 0.62, roll: 0.06, paved: false, color: 0x8a7d68, ribbon: MAT.ROAD_GRAVEL, terrain: MAT.TERRAIN_GRAVEL, patch: MAT.PATCH_GRAVEL, spatter: { color: 0x8f8574, opacity: 0.4, density: 4, rate: 0.2 } }, // ToolBox: gravel loose worn 0.04–0.08 (mid); grey dust
  grass: { grip: 0.5, roll: 0.35, paved: false, color: 0x3f5a34, ribbon: MAT.ROAD_GRASS, terrain: MAT.TERRAIN_GRASS, patch: MAT.PATCH_GRASS, spatter: { color: 0x4d5a2c, opacity: 0.35, density: 2, rate: 0.25 } }, // Bosch: field 0.1–0.35 (the top of the range); sparse green-brown speckle
  sand: { grip: 0.45, roll: 0.4, paved: false, color: 0xc2ad84, ribbon: MAT.ROAD_SAND, terrain: MAT.TERRAIN_SAND, patch: MAT.PATCH_SAND, spatter: { color: 0xc9b48c, opacity: 0.5, density: 5, rate: 0.25 } }, // ToolBox: car tyre on loose sand 0.2–0.4 (the top of the range)
  mud: { grip: 0.45, roll: 0.1, paved: false, color: 0x5a4330, ribbon: MAT.ROAD_MUD, terrain: MAT.TERRAIN_MUD, patch: MAT.PATCH_MUD, spatter: { color: 0x2e2015, opacity: 0.95, density: 14, rate: 0.5 } }, // Bosch: field 0.1–0.35 (the bottom: churned wet clay, not long grass); grip tuned on the figure-8; dark wet brown, heavy
};

export const PREFAB_IDS = [
  PREFAB.cone,
  PREFAB.tyreStack,
  PREFAB.hayBale,
  PREFAB.crate,
  PREFAB.muscleBumper,
  PREFAB.monsterWheel,
  PREFAB.carWheel,
  PREFAB.barrierBlock,
  PREFAB.rock,
  PREFAB.tree,
  PREFAB.building,
  PREFAB.grandstand,
  PREFAB.billboard,
  PREFAB.lamp,
  PREFAB.acornLamp,
  PREFAB.gantry,
  PREFAB.chevron,
  PREFAB.monument,
  PREFAB.stucco,
  PREFAB.palm,
  PREFAB.wall,
  PREFAB.dumpster,
  PREFAB.obelisk,
  PREFAB.capitol,
  PREFAB.marble,
  PREFAB.whiteHouse,
  PREFAB.fountain,
  PREFAB.fence,
  PREFAB.pool,
  PREFAB.basin,
  PREFAB.lincoln,
  PREFAB.capitolPool,
  PREFAB.grantMemorial,
  PREFAB.peaceMonument,
  PREFAB.garfieldMonument,
  PREFAB.flagpole,
  PREFAB.wreck,
  PREFAB.parkedSedan,
  PREFAB.parkedHatchback,
  PREFAB.parkedWagon,
  PREFAB.parkedCoupe,
  PREFAB.parkedPickup,
  PREFAB.carhenge,
  PREFAB.junkCrane,
  PREFAB.coolingTower,
  PREFAB.smokestack,
  PREFAB.sidewalk,
  PREFAB.bush,
  PREFAB.flowers,
  PREFAB.assetCard,
  PREFAB.assetStandee,
  PREFAB.assetCross,
  PREFAB.assetDecal,
  PREFAB.assetTile,
  PREFAB.assetBox,
  PREFAB.assetBoxSolid,
  PREFAB.assetCrossSolid,
  PREFAB.invisibleWall,
  PREFAB.buildingShell,
  PREFAB.roofSlab,
  PREFAB.bench,
  PREFAB.bikeRack,
  PREFAB.litterBin,
  PREFAB.parkingMeter,
  PREFAB.hydrant,
  PREFAB.cafeSet,
  PREFAB.busShelter,
  PREFAB.busStopSign,
  PREFAB.newsBox,
  PREFAB.lawnChair,
  PREFAB.streetSign,
  PREFAB.bollard,
  PREFAB.cellarDoor,
  PREFAB.hoopFence,
  PREFAB.streetBarrier,
  PREFAB.partyGrill,
  PREFAB.partyTable,
  PREFAB.partySpeaker,
  PREFAB.pavilion,
  PREFAB.plaza,
  PREFAB.boards,
  PREFAB.stoneStep,
  PREFAB.utilityPole,
] as const;
export type PrefabId = (typeof PREFAB_IDS)[number];

/** A star plan's valley radius over its tip radius: the one number `present/prefabs.ts`'s `star` draws and `starPlan` bounds. */
export const STAR_INNER = 0.45;
/** Slices per metre of tip radius `starPlan` cuts each arm's tip triangle into: each stands off the drawn taper by half its width step (0.077 m worst measured). */
const STAR_SLICES = 1.5;

/**
 * A five-pointed star prism (tip radius `r`, one tip toward +z, as `present/prefabs.ts` draws it) from `y0` to `y1` as boxes, per
 * arm: one over the arm's share of the core (out to the line between the two valleys beside it), then the tip triangle in
 * `STAR_SLICES` per metre of `r` pieces along the arm, each as wide as the triangle is at its middle (as far under it at its near end as over it at its far end).
 */
function starPlan(r: number, y0: number, y1: number): Collider[] {
  const slices = Math.ceil(r * STAR_SLICES);
  const valley = r * STAR_INNER;
  const reach = valley * detCos(Math.PI / 5);
  const half = valley * detSin(Math.PI / 5);
  const out: Collider[] = [];
  for (let a = 0; a < 5; a++) {
    const yaw = (a * 2 * Math.PI) / 5;
    for (let i = -1; i < slices; i++) {
      const from = i < 0 ? 0 : reach + ((r - reach) * i) / slices;
      const to = i < 0 ? reach : reach + ((r - reach) * (i + 1)) / slices;
      const mid = (from + to) / 2;
      out.push({ kind: "box", hx: i < 0 ? half : (half * (r - mid)) / (r - reach), hz: (to - from) / 2, x: detSin(yaw) * mid, z: detCos(yaw) * mid, yaw, y0, y1 });
    }
  }
  return out;
}

/**
 * The Washington Monument (m): a square shaft of half side `foot` on the ground and `shoulder` at `shaft`, the pyramidion to `tip`.
 * The marble changes shade at `seam`, where building stopped for 23 years. `present/prefabs.ts` draws these, `obeliskPlan` bounds them.
 */
export const OBELISK = { foot: 8.4, shoulder: 5.25, seam: 46, shaft: 152, tip: 169 } as const;
/** Boxes the shaft above the seam is cut into, each as wide as the shaft at its foot. */
const OBELISK_SLICES = 5;

/** Half side (m) of the obelisk's shaft at height y. */
export function obeliskHalf(y: number): number {
  const { foot, shoulder, shaft } = OBELISK;
  return foot + ((shoulder - foot) * y) / shaft;
}

function obeliskPlan(): Collider[] {
  const { seam, shaft, tip, shoulder } = OBELISK;
  const cuts = [0, seam, ...Array.from({ length: OBELISK_SLICES }, (_, i) => seam + ((shaft - seam) * (i + 1)) / OBELISK_SLICES)];
  const out: Collider[] = cuts.slice(0, -1).map((y0, i) => ({ kind: "box", hx: obeliskHalf(y0), hz: obeliskHalf(y0), y0, y1: cuts[i + 1]! }));
  const mid = (shaft + tip) / 2;
  out.push({ kind: "box", hx: shoulder, hz: shoulder, y0: shaft, y1: mid }, { kind: "box", hx: shoulder / 2, hz: shoulder / 2, y0: mid, y1: tip });
  return out;
}

/** A box block of a building (m): half sizes, centre, foot and top. */
type Block = { hx: number; hz: number; x: number; z: number; y0: number; y1: number };

/** A plain marble block (m at scale 1): a footing course, the body, a projecting cornice, a parapet. Placements size it to a whole building. */
export const MARBLE = { footing: { half: 6.2, y1: 1 }, body: { half: 6, y1: 13 }, cornice: { half: 6.3, y1: 13.6 }, parapet: { half: 6, y1: 14 } } as const;

/** A round part (m): radius, centre, foot and top. */
type Drum = { r: number; x: number; z: number; y0: number; y1: number };

/** The South Portico's centre (m): the middle of the south front, where the oval rooms' bow stands out of the walls. */
const SOUTH_FRONT = 13;

/**
 * The White House at full size (m, −Z the north front, +Z the south): the walls on a ground course under a cornice and a roof
 * balustrade, a low hipped roof with four chimneys, the North Portico (a floor, 4 + 4 Ionic `northColumns`, an entablature and a
 * pediment), the South Portico (a bow, a terrace, a half ring of 6 columns, the Truman Balcony, an entablature and a balustrade),
 * the colonnades out to the West and East Wings, and the flag on the roof. `present/prefabs.ts` draws these, `whiteHousePlan` bounds them.
 */
export const WHITE_HOUSE = {
  footing: { hx: 25.8, hz: 13.3, x: 0, z: 0, y0: 0, y1: 1.2 },
  walls: { hx: 25.5, hz: SOUTH_FRONT, x: 0, z: 0, y0: 1.2, y1: 17 },
  cornice: { hx: 26, hz: 13.5, x: 0, z: 0, y0: 17, y1: 17.8 },
  balustrade: { hx: 25.5, hz: SOUTH_FRONT, x: 0, z: 0, y0: 17.8, y1: 18.9 },
  /** The hip roof: its eaves' half sides, and its flat top's share of them. */
  roof: { hx: 23.5, hz: 10.5, y0: 17.8, y1: 21.6, top: 0.4 },
  chimneys: [-9, 9].flatMap((x) => [-7.5, 7.5].map((z) => ({ hx: 0.7, hz: 1.5, x, z, y0: 19, y1: 23.2 }))),
  northFloor: { hx: 13.6, hz: 6.25, x: 0, z: -19.25, y0: 0, y1: 1.2 },
  northColumns: [
    ...[-9.6, -3.2, 3.2, 9.6].map((x) => ({ r: 0.65, x, z: -24.6, y0: 1.2, y1: 15.4 })),
    ...[-12.6, 12.6].flatMap((x) => [-20.4, -16.2].map((z) => ({ r: 0.65, x, z, y0: 1.2, y1: 15.4 }))),
  ] satisfies Drum[],
  northEntablature: { hx: 13.6, hz: 6.25, x: 0, z: -19.25, y0: 15.4, y1: 17 },
  /** The pediment over it: a gable as wide as the entablature, from its foot to its ridge. */
  pediment: { hx: 13.6, hz: 6.25, x: 0, z: -19.25, y0: 17, y1: 21 },
  bow: { r: 7.5, x: 0, z: SOUTH_FRONT, y0: 0, y1: 17 },
  southTerrace: { r: 12.4, x: 0, z: SOUTH_FRONT, y0: 0, y1: 1.2 },
  southColumns: [-75, -45, -15, 15, 45, 75].map((deg) => ({ r: 0.65, x: 11.2 * detSin((deg * Math.PI) / 180), z: SOUTH_FRONT + 11.2 * detCos((deg * Math.PI) / 180), y0: 1.2, y1: 15.4 })) satisfies Drum[],
  balcony: { r: 11.8, x: 0, z: SOUTH_FRONT, y0: 7.4, y1: 8.6 },
  southEntablature: { r: 12.2, x: 0, z: SOUTH_FRONT, y0: 15.4, y1: 17 },
  southBalustrade: { r: 11.8, x: 0, z: SOUTH_FRONT, y0: 17, y1: 18.2 },
  colonnades: [-43, 43].map((x) => ({ hx: 17.5, hz: 3.5, x, z: 7, y0: 0, y1: 5 })) satisfies Block[],
  wings: [-80.5, 80.5].map((x) => ({ hx: 20, hz: 16, x, z: 3, y0: 0, y1: 9 })) satisfies Block[],
  wingCornices: [-80.5, 80.5].map((x) => ({ hx: 20.4, hz: 16.4, x, z: 3, y0: 9, y1: 9.7 })) satisfies Block[],
  flag: { pole: { r: 0.12, x: 0, z: 0, y0: 21.6, y1: 31 }, fly: 4.2, drop: 2.4 },
} as const;

function whiteHousePlan(): Collider[] {
  const w = WHITE_HOUSE;
  const box = (b: Block): Collider => ({ kind: "box", ...b });
  const circle = (d: Drum): Collider => ({ kind: "circle", ...d });
  const { pole, fly, drop } = w.flag;
  return [
    ...[w.footing, w.walls, w.cornice, w.balustrade, w.northFloor, w.northEntablature, w.pediment].map(box),
    { kind: "box", hx: w.roof.hx, hz: w.roof.hz, y0: w.roof.y0, y1: w.roof.y1 },
    ...w.chimneys.map(box),
    ...w.northColumns.map(circle),
    ...[w.bow, w.southTerrace, w.balcony, w.southEntablature, w.southBalustrade, ...w.southColumns].map(circle),
    ...[...w.colonnades, ...w.wings, ...w.wingCornices].map(box),
    circle(pole),
    { kind: "box", hx: fly / 2, hz: 0.05, x: pole.r + fly / 2, y0: pole.y1 - drop, y1: pole.y1 },
  ];
}

/**
 * A reflecting pool (m at scale 1, stretched to its place by `size`): a stone kerb `rim` wide round water standing a centimetre over
 * it, so the surface reads brim-full like the Mall's pools. `basin` is the round one (the WWII Memorial's Rainbow Pool), placed at one scale.
 */
export const POOL = { half: [50, 10] as const, rim: 1.5, y1: 0.5, brim: 0.01 } as const;
export const BASIN = { r: 27.5, rim: 2, y1: 0.5 } as const;

/** A box from `y0` to `y1`, half `hx` by `hz`, centred on (`x`, `z`) (0 where absent). */
export type Slab = { readonly hx: number; readonly hz: number; readonly y0: number; readonly y1: number; readonly x?: number; readonly z?: number };

/**
 * A flight of `count` steps (m) up the local +Z front: step k rises `rise` above the last and is `run` shallower, all from `back`
 * (the face the flight climbs to) toward `back + count * run`, `hx` to a side. Each step is one box from `y0` (the flight's foot)
 * up to its own top, so the boxes nest and the drawn flight and its colliders are the same boxes.
 */
function flight(hx: number, back: number, y0: number, count: number, rise: number, run: number): Slab[] {
  const out: Slab[] = [];
  for (let k = 0; k < count; k++) {
    const depth = (count - k) * run;
    out.push({ hx, hz: depth / 2, y0, y1: y0 + (k + 1) * rise, z: back + depth / 2 });
  }
  return out;
}

/**
 * The Lincoln Memorial (m, its front, the east colonnade, toward +Z), after the building: a granite `terrace` 5 m over the circle
 * road and the grand `stair` of 20 steps down its front to the Reflecting Pool, between `cheeks` (a high block with a brazier on
 * its `bowl`, a low one to the foot); on the terrace the three great steps of the `crepidoma`, the central `upper` flight through
 * them and the `stylobate`; a peristyle of 36 Doric `columns` (12 to a long side, 8 to an end, tapered, a `capital` of echinus and
 * abacus) round the `cella`, whose walls stand `wall` thick and leave the east front open `door` wide on the chamber and the
 * seated Lincoln on his pedestal (`statue`); the entablature as `architrave`, `frieze` (a panel over each column for the 36
 * states of 1865) and `cornice`; the attic (48 festoons for the states of 1922) under its own cornice, and the raised roof.
 * `present/prefabs.ts` draws these. The colliders take everything a car can reach (the terrace, the stair and its cheeks) as drawn
 * and box the rest, all of it above a car.
 */
/** A cheek block's plan (m): its width, half its length, its centre out to the side of the grand stair. */
const CHEEK = { width: 5, hz: 5, x: 19.5 } as const;
const GRAND_STAIR = { hx: 17, back: 30, count: 20, rise: 0.25, run: 1 } as const;
export const LINCOLN = {
  terrace: { hx: 40, hz: 30, y0: 0, y1: 5 },
  stair: flight(GRAND_STAIR.hx, GRAND_STAIR.back, 0, GRAND_STAIR.count, GRAND_STAIR.rise, GRAND_STAIR.run),
  cheeks: [
    { hx: CHEEK.width / 2, hz: CHEEK.hz, x: CHEEK.x, y0: 0, y1: 6, z: 35 },
    { hx: CHEEK.width / 2, hz: CHEEK.hz, x: CHEEK.x, y0: 0, y1: 2.6, z: 45 },
  ],
  bowl: { r: 0.9, foot: 0.45, y0: 6, y1: 7.3, z: 37 },
  crepidoma: [
    { hx: 34, hz: 24, y0: 5, y1: 6.2 },
    { hx: 32.5, hz: 22.5, y0: 6.2, y1: 7.4 },
    { hx: 31, hz: 21, y0: 7.4, y1: 8.6 },
  ],
  upper: flight(12, 18.5, 5, 16, 0.3, 0.4),
  stylobate: { hx: 29, hz: 18.5, y0: 8.6, y1: 9.8 },
  columns: { r0: 1.13, r1: 0.92, alongX: 12, alongZ: 8, hx: 27.6, hz: 17.1, y0: 9.8, y1: 23.2 },
  capital: { echinus: 0.5, abacus: 0.4, flare: 1.22, half: 1.3 },
  cella: { hx: 22, hz: 12, wall: 1.2, door: 6.5, y0: 9.8, y1: 23.2 },
  statue: { pedestal: { hx: 2.6, hz: 2.7, y0: 9.8, y1: 13, z: -5 } },
  architrave: { hx: 28.9, hz: 18.4, y0: 23.2, y1: 24.6 },
  frieze: { hx: 28.7, hz: 18.2, y0: 24.6, y1: 26.2 },
  cornice: { hx: 29.4, hz: 18.9, y0: 26.2, y1: 27 },
  attic: { hx: 26, hz: 15.5, y0: 27, y1: 32 },
  festoon: { w: 1.3, h: 1.2, proud: 0.2, y: 29.6, alongX: 16, alongZ: 8 },
  atticCornice: { hx: 26.4, hz: 15.9, y0: 32, y1: 32.6 },
  roof: { hx: 22, hz: 12, y0: 32.6, y1: 33.6 },
} as const;

/** How far (m) the memorial reaches to its front: the grand stair's foot. */
const LINCOLN_REACH = GRAND_STAIR.back + GRAND_STAIR.count * GRAND_STAIR.run;

/** The peristyle's column centres (x, z): evenly round the rectangle `hx` by `hz`, `alongX` to a long side, `alongZ` to an end, the corners shared. */
export function lincolnColumns(): [number, number][] {
  const { alongX, alongZ, hx, hz } = LINCOLN.columns;
  const out: [number, number][] = [];
  for (let i = 0; i < alongX; i++) for (const z of [-hz, hz]) out.push([-hx + (2 * hx * i) / (alongX - 1), z]);
  for (let i = 1; i < alongZ - 1; i++) for (const x of [-hx, hx]) out.push([x, -hz + (2 * hz * i) / (alongZ - 1)]);
  return out;
}

/** The Lincoln Memorial's colliders: the terrace, the stair and its cheeks as drawn; boxes round the building above them. */
function lincolnPlan(): Collider[] {
  const L = LINCOLN;
  const slab = (b: Slab): Collider => ({ kind: "box", hx: b.hx, hz: b.hz, y0: b.y0, y1: b.y1, x: b.x ?? 0, z: b.z ?? 0 });
  return [
    slab(L.terrace),
    ...L.stair.map(slab),
    ...L.cheeks.flatMap((c) => [slab(c), slab({ ...c, x: -c.x! })]),
    ...[1, -1].map((s) => slab({ hx: L.bowl.r, hz: L.bowl.r, y0: L.bowl.y0, y1: L.bowl.y1, x: s * L.cheeks[0].x, z: L.bowl.z })),
    ...L.crepidoma.map(slab),
    ...L.upper.map(slab),
    slab(L.stylobate),
    // The peristyle, the cella and the statue inside it, as one box between the stylobate and the entablature.
    slab({ hx: L.stylobate.hx, hz: L.stylobate.hz, y0: L.columns.y0, y1: L.columns.y1 }),
    slab({ hx: L.cornice.hx, hz: L.cornice.hz, y0: L.architrave.y0, y1: L.cornice.y1 }),
    slab({ hx: L.atticCornice.hx, hz: L.atticCornice.hz, y0: L.attic.y0, y1: L.atticCornice.y1 }),
    slab(L.roof),
  ];
}

/** A lawn fountain (m): a stone basin with its water, a pedestal, the jet and the spray falling round it. */
export const FOUNTAIN = { basin: { r: 6, y1: 0.72 }, water: { r: 5.5, y0: 0.6 }, pedestal: { r: 1.1, y1: 1.6 }, jet: { r: 0.3, y1: 6.6 }, spray: { r: 1.8, y0: 4.6 } } as const;

/** One 10 m length of iron fence (m, along x): a stone kerb, the railings as one dark panel, a post at each end. */
export const FENCE = { kerb: { hx: 5, hz: 0.3, y1: 0.6 }, rails: { hx: 5, hz: 0.05, y1: 2.2 }, post: { half: 0.15, x: 4.85, y1: 2.5 } } as const;

/**
 * The chevron alignment board (m): a black board `width` wide (local z) and `height` tall on a thin post, its top `top` over the
 * ground, `thick` through (local x, the strokes' thickness). Both faces carry the chevron, apex toward local −Z: the +X face reads
 * ">", the −X face "<", so a placement turns it by yaw to put the face a driver sees with the glyph for the turn: the world arrow
 * is (−sin yaw, −cos yaw). `present/prefabs.ts` draws it, `PREFABS.chevron.size` is its box.
 */
export const CHEVRON = { width: 1.2, height: 0.9, top: 1.6, thick: 0.08 } as const;

/** A junked car shell as the scenery draws it (m): `wide` across, `long` nose to tail, `tall` to its crushed roof. */
export const WRECK = { wide: 1.8, long: 4.4, tall: 1.3 } as const;
/** The civilian cars a car park parks, each drawn from its body style's own meshes (`present/prefabs-car.ts`): its prefab and its box (m), the style's width, overhangs plus wheelbase, and height. */
export const PARKED_CARS = [
  { prefab: PREFAB.parkedSedan, style: "sedan", wide: 1.64, long: 4.229, tall: 1.337 },
  { prefab: PREFAB.parkedHatchback, style: "hatchback", wide: 1.621, long: 3.6, tall: 1.309 },
  { prefab: PREFAB.parkedWagon, style: "wagon", wide: 1.687, long: 4.21, tall: 1.595 },
  { prefab: PREFAB.parkedCoupe, style: "coupe", wide: 1.571, long: 4.123, tall: 1.294 },
  { prefab: PREFAB.parkedPickup, style: "pickup", wide: 1.584, long: 4.188, tall: 1.691 },
] as const;
/** The prefab ids of `PARKED_CARS`. */
export const PARKED_PREFABS: ReadonlySet<PrefabId> = new Set<PrefabId>(PARKED_CARS.map((c) => c.prefab));
/** The generic asset prefabs drawn flat on the ground (paint, paving): their size's y is a scale of 1, not a height, so they stand up as nothing. */
export const GROUND_PAINT_PREFABS: ReadonlySet<PrefabId> = new Set<PrefabId>([PREFAB.assetDecal, PREFAB.assetTile]);
/** The Carhenge (m): `pairs` pairs of car shells stood on their noses round a circle of radius `ring`, the two of a pair `gap` apart (their middles), a shell laid across each pair's tops. */
export const CARHENGE = { ring: 8.5, pairs: 5, gap: 2.6 } as const;
/** Its plan's reach (m) from the middle: an upright's outer corner. */
const CARHENGE_REACH = hypot2(CARHENGE.ring + WRECK.wide / 2, WRECK.long / 2);
/** The junkyard crane (m): its top `height` over the ground, the boom's tip `reach` out along +X, the wreck heap `heap` round the tower. */
export const JUNK_CRANE = { height: 18.5, reach: 12.5, heap: 6 } as const;

/** The plant's cooling tower (m): a vertical intake `plinth` of radius `base`, then a hyperboloid shell narrowing to `waist` at `waistAt` of `height` and flaring to the open top. */
export const COOLING_TOWER = { base: 18.5, waist: 12, height: 50, waistAt: 0.7, plinth: 4, wall: 0.8 } as const;
/** Heights (m) where the tower's collider changes circle. */
const COOLING_TOWER_BANDS = [0, 4, 6, 9, 13, 18, 25, 33, 50] as const;

/** The tower's outer radius (m) at height y. */
export function coolingTowerRadius(y: number): number {
  const { base, waist, height, waistAt, plinth } = COOLING_TOWER;
  if (y <= plinth) return base;
  const yw = height * waistAt;
  const k2 = (base * base - waist * waist) / ((yw - plinth) * (yw - plinth));
  return Math.sqrt(waist * waist + k2 * (y - yw) * (y - yw));
}

/** One circle per band, as wide as the shell is at its widest end (the hyperbola's minimum is the waist, so the widest is always an end). */
function coolingTowerPlan(): Collider[] {
  return COOLING_TOWER_BANDS.slice(0, -1).map((y0, i): Collider => {
    const y1 = COOLING_TOWER_BANDS[i + 1]!;
    return { kind: "circle", r: Math.max(coolingTowerRadius(y0), coolingTowerRadius(y1)), y0, y1 };
  });
}

/** The plant's smokestack (m): a vertical footing of radius `base` to `footing`, a shaft tapering to `top` at `height` less `lipRise`, a lip `lip` wider to the crown, red and white bands over its top `banded`. */
export const SMOKESTACK = { base: 2.6, top: 1.8, height: 66, footing: 3, lip: 0.25, lipRise: 2.4, banded: 18, bands: 6 } as const;
/** Heights (m) where the stack's collider changes circle. */
const SMOKESTACK_BANDS = [0, 3, 10, 24, 44, 66] as const;

/** The stack's outer radius (m) at height y: the footing, the straight taper, then the lip. */
export function smokestackRadius(y: number): number {
  const { base, top, height, footing, lip, lipRise } = SMOKESTACK;
  const shaftTop = height - lipRise;
  if (y <= footing) return base;
  if (y >= shaftTop) return top + lip;
  return base + ((top - base) * (y - footing)) / (shaftTop - footing);
}

function smokestackPlan(): Collider[] {
  return SMOKESTACK_BANDS.slice(0, -1).map((y0, i): Collider => {
    const y1 = SMOKESTACK_BANDS[i + 1]!;
    return { kind: "circle", r: Math.max(smokestackRadius(y0), smokestackRadius(y1)), y0, y1 };
  });
}

/** The Carhenge's top (m): an upright's length, then the shell across it. */
const CARHENGE_TOP = WRECK.long + WRECK.tall;

type PrefabSpec = {
  /**
   * solid: immovable, cars are pushed out (walls, rocks, buildings).
   * knock: flies off when hit and costs the car `mass`-weighted speed (cones, bales).
   * none: scenery only.
   */
  body: "solid" | "knock" | "none";
  /**
   * What a car, a dummy and a knocked prop meet: the union of the drawn pieces, each piece's plan bound over its own heights
   * (`world/collider-drawn.test.ts` holds every one to the drawn geometry). The first is the main piece (a trunk, a body);
   * a placement's pieces share its index, so a knock prop is knocked as one. None for scenery.
   */
  collider: readonly Collider[];
  /** Clearance (m at scale 1) the placement keeps from other roads and from the road's edge: kept apart from `collider` so a tighter collider never moves the course's props. */
  foot: number;
  /** Default size [w, h, d] (m); a placement's `size` overrides it. */
  size: [number, number, number];
  /** kg, for knock bodies. */
  mass: number;
  /** A knock body's knock speed (m/s): a car closing at or under it meets the prop as a solid, one closing faster knocks it; omitted: any touch knocks it. */
  knockSpeed?: number;
  /** It is brought for a while and taken away again: nobody mends it, and in a clip one off its spot is not there. */
  passing?: true;
  /** What a hit lands on: the main body's registry id (read by nothing in the sim). */
  material: MaterialId;
  /** Share of a hit's crush energy the struck car takes (`ContactBox.hardness`): 1 when omitted, a rigid solid; `SOFT_WOOD` for a trunk that gives. */
  hardness?: number;
};

/** A street kit piece: drawn only, standing in its `STREET_KIT` box, no clearance of its own (it stands in a sidewalk's furniture strip). */
function kitSpec(size: readonly [number, number, number], material: MaterialId): PrefabSpec {
  return { body: "none", collider: [], foot: 0, size: [size[0], size[1], size[2]], mass: 0, material };
}

/** A street kit piece a car knocks over: its `colliders`, its weight and the speed at or under which a car meets it as a solid (`KNOCKABLE`). */
function knockSpec(size: readonly [number, number, number], material: MaterialId, colliders: readonly Collider[], reach: number, { massKg, knockSpeed }: { massKg: number; knockSpeed: number }): PrefabSpec {
  return { body: "knock", collider: colliders, foot: reach, size: [size[0], size[1], size[2]], mass: massKg, knockSpeed, material };
}

/** A street kit post: solid, as drawn (`colliders`), its clearance from a road the farthest it reaches in plan. */
function postSpec(size: readonly [number, number, number], material: MaterialId, colliders: readonly Collider[], reach: number): PrefabSpec {
  return { body: "solid", collider: colliders, foot: reach, size: [size[0], size[1], size[2]], mass: 0, material };
}


/**
 * Hardness of a living trunk (a tree, a palm): the share of the reduced-mass energy the car takes, the piston rig's calibrated
 * soft value (`scenes/piston-rig.test.ts`: the honeycomb at 0.5) taken because the palm-tree note (`.extraResearch/perplexity/
 * 2026-10-07-palm-tree-offcentre-impact.md`) gives no figure: it calls palms stiff fixed hazards that crack or snap at high energy,
 * the owner's rule is that wood damps more than metal and still crushes the car at speed.
 */
const SOFT_WOOD = 0.5;

/** Half the 0.44 m footing (m) the `wall` prefab's 0.4 m wall stands on. */
const WALL_FOOTING_HALF = 0.22;

/** A monument of bricks (`landmarks.ts`): solid, its colliders the bricks themselves, bounded by its farthest brick. */
function monumentSpec(bricks: readonly Brick[]): PrefabSpec {
  const hx = Math.max(...bricks.map((b) => Math.abs(b.x) + b.hx));
  const hz = Math.max(...bricks.map((b) => Math.abs(b.z) + b.hz));
  return { body: "solid", collider: bricks.map(brickCollider), foot: hypot2(hx, hz), size: [2 * hx, bricksTop(bricks), 2 * hz], mass: 0, material: MAT.MARBLE };
}

/** The muscle coupe's front bumper (m): half its width and its depth front to back, how deep its face is, and |x| from which its ends sweep back to the arches. */
const MUSCLE_BUMPER = { half: 0.732, depth: 0.24, face: 0.075, ends: 0.62 } as const;

/** A parked car's spec: drawn only, its footprint its box's plan. */
function parkedSpec({ wide, long, tall }: (typeof PARKED_CARS)[number]): PrefabSpec {
  return { body: "none", collider: [], foot: hypot2(wide / 2, long / 2), size: [wide, tall, long], mass: 0, material: MAT.DUMPSTER_STEEL };
}

export const PREFABS: Record<PrefabId, PrefabSpec> = {
  cone: {
    body: "knock",
    collider: [
      { kind: "circle", r: 0.165, y0: 0.04, y1: 0.37 },
      { kind: "circle", r: 0.101, y0: 0.37, y1: 0.7 },
      { kind: "box", hx: 0.2, hz: 0.2, y1: 0.04 },
    ],
    foot: 0.28,
    size: [0.4, 0.7, 0.4],
    mass: 4,
    material: MAT.CONE_BODY,
  },
  [PREFAB.tyreStack]: { body: "knock", collider: [{ kind: "circle", r: 0.375 }], foot: 0.4, size: [0.75, 1, 0.75], mass: 60, material: MAT.TYRE_STACK },
  [PREFAB.hayBale]: { body: "knock", collider: [{ kind: "box", hx: 0.6, hz: 0.45 }], foot: 0.75, size: [1.2, 0.9, 0.9], mass: 180, material: MAT.HAY },
  // 30 kg: shuts a sprung hatch dropped 1 m on it (18 kg is the least) and costs a car 2.1 % (`KNOCK_CAR_MASS`); its drawn build, 9 mm softwood ply (4.95 kg/m², a 2440×1220 sheet is 14.74 kg) over 5.53 m² plus 0.03 m³ of pine posts, is ~43 kg, a 3 % cost.
  crate: { body: "knock", collider: [{ kind: "box", hx: 0.5, hz: 0.5 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 30, material: MAT.CRATE_WOOD },
  // The muscle coupe's front bumper bar (`bumperFront`'s bounds), at `CLASSES.muscle.bumperKg[0]`.
  [PREFAB.muscleBumper]: {
    body: "knock",
    // A U seen from above: its face, then its two ends.
    collider: [
      { kind: "box", hx: MUSCLE_BUMPER.ends, hz: MUSCLE_BUMPER.face / 2, z: (MUSCLE_BUMPER.depth - MUSCLE_BUMPER.face) / 2 },
      ...[-1, 1].map((s): Collider => ({ kind: "box", hx: (MUSCLE_BUMPER.half - MUSCLE_BUMPER.ends) / 2, hz: MUSCLE_BUMPER.depth / 2, x: (s * (MUSCLE_BUMPER.half + MUSCLE_BUMPER.ends)) / 2 })),
    ],
    foot: 0.75,
    size: [2 * MUSCLE_BUMPER.half, 0.228, MUSCLE_BUMPER.depth],
    mass: 27,
    material: MAT.BUMPER_CHROME,
  },
  // Wheels lie on their face at a popped wheel's weight (`WHEEL_KG_PER_M3` of the disk): the sedan's tyre, and the monster's (radius and width x `wheelScale` 1.73).
  [PREFAB.monsterWheel]: { body: "knock", collider: [{ kind: "circle", r: 0.614 }], foot: 0.62, size: [1.228, 0.63, 1.228], mass: 184, material: MAT.TYRE },
  [PREFAB.carWheel]: { body: "knock", collider: [{ kind: "circle", r: 0.342 }], foot: 0.35, size: [0.684, 0.22, 0.684], mass: 20, material: MAT.TYRE },
  [PREFAB.barrierBlock]: {
    body: "solid",
    collider: [
      { kind: "box", hx: 0.32, hz: 1, y1: 0.33 },
      { kind: "box", hx: 0.226, hz: 1, y0: 0.33, y1: 0.55 },
      { kind: "box", hx: 0.158, hz: 1, y0: 0.55 },
    ],
    foot: hypot2(0.32, 1),
    size: [0.64, 0.81, 2],
    mass: 0,
    material: MAT.JERSEY_CONCRETE,
  },
  // An icosphere dome with its foot 0.25 m under the ground: four rings, each as wide as the dome at its foot.
  rock: {
    body: "solid",
    collider: [
      { kind: "circle", r: 1.22, y1: 0.5 },
      { kind: "circle", r: 1.26, y0: 0.5, y1: 1.1 },
      { kind: "circle", r: 1.1, y0: 1.1, y1: 1.3 },
      { kind: "circle", r: 0.9, y0: 1.3 },
    ],
    foot: 1.1,
    size: [2.4, 1.6, 2.2],
    mass: 0,
    material: MAT.ROCK,
  },
  tree: {
    body: "solid",
    // The trunk, then the crown's two hexagonal cones (6 sides, circumradius 1.6 and 1.05) in steps from the wide foot of the
    // first up: each step's circle is halfway between its cone's corners at the step's foot and its flats at the step's top, so it
    // stands as far inside the corners as off the flats (the top step, above the car's reach, round the second cone's corners).
    collider: [
      { kind: "circle", r: 0.24, y1: 1.4 },
      { kind: "circle", r: 1.383, y0: 1.4, y1: 2 },
      { kind: "circle", r: 1.128, y0: 2, y1: 2.7 },
      { kind: "circle", r: 1.05, y0: 2.7, y1: 7 },
    ],
    foot: 0.35,
    size: [3.2, 7, 3.2],
    mass: 0,
    material: MAT.TREE_BARK,
    hardness: SOFT_WOOD,
  },
  building: { body: "solid", collider: [{ kind: "box", hx: 5.95, hz: 5.95 }], foot: hypot2(6, 6), size: [12, 14, 12], mass: 0, material: MAT.BUILDING_WALL },
  grandstand: {
    body: "solid",
    collider: [
      // The five terraces, each a step and the row of seats on it, front (+x) to back; the back wall, the roof and the four front posts.
      ...[0, 1, 2, 3, 4].flatMap((i): Collider[] => {
        const top = 0.6 + 0.8 * i;
        const x = 3.5 - (i + 0.5) * 1.2;
        return [
          { kind: "box", hx: 0.6, hz: 14.8, x, y1: top },
          { kind: "box", hx: 0.225, hz: 14.5, x: x - 0.25, y0: top, y1: top + 0.4 },
        ];
      }),
      { kind: "box", hx: 0.5, hz: 15, x: -3, y1: 5.75 },
      { kind: "box", hx: 3.05, hz: 15, x: -0.45, y0: 5.75, y1: 6 },
      ...[-14, -4.7, 4.7, 14].map((z): Collider => ({ kind: "box", hx: 0.1, hz: 0.1, x: 2.4, z, y0: 0.6, y1: 5.75 })),
    ],
    foot: hypot2(3.5, 15),
    size: [7, 6, 30],
    mass: 0,
    material: MAT.GRANDSTAND_CONCRETE,
  },
  billboard: {
    body: "solid",
    // The two posts and the panel on them: a car goes between the posts and under the panel.
    collider: [
      { kind: "box", hx: 0.075, hz: 0.075, z: -2.2, y1: 2.1 },
      { kind: "box", hx: 0.075, hz: 0.075, z: 2.2, y1: 2.1 },
      { kind: "box", hx: 0.15, hz: 3, y0: 2, y1: 4.5 },
    ],
    foot: hypot2(0.2, 3),
    size: [0.4, 4.5, 6],
    mass: 0,
    material: MAT.BILLBOARD_POST,
  },
  lamp: {
    body: "solid",
    collider: [
      { kind: "circle", r: 0.085 },
      { kind: "box", hx: 0.093, hz: 0.212, x: 0.127, y0: 4.315 },
    ],
    foot: 0.14,
    size: [0.3, 4.4, 0.3],
    mass: 0,
    material: MAT.LAMP_POLE,
  },
  gantry: { body: "none", collider: [], foot: 0, size: [1, 6, 1], mass: 0, material: MAT.GANTRY_LATTICE },
  chevron: { body: "none", collider: [], foot: 0, size: [CHEVRON.thick, CHEVRON.top, CHEVRON.width], mass: 0, material: MAT.CHEVRON_BOARD },
  // The Havana course: a stepped star-plan tower, pastel flat-roofed blocks (the building's shape), palms, stucco walls (long axis +Z), a dumpster (long axis +X).
  monument: {
    body: "solid",
    // The star-plan steps (`starPlan`: boxes per arm stepped down its taper, more where the arm is longer), then the five-sided spire as three circles round its vertices.
    collider: [
      ...starPlan(6.2, 0, 1.4),
      ...starPlan(5.7, 1.4, 4.2),
      ...starPlan(5.1, 4.2, 9),
      ...starPlan(4.5, 9, 15),
      ...starPlan(3.9, 15, 22),
      ...starPlan(3.3, 22, 30),
      ...starPlan(2.8, 30, 38),
      ...starPlan(2.3, 38, 45),
      ...starPlan(1.8, 45, 50),
      { kind: "circle", r: 0.8, y0: 50, y1: 51.5 },
      { kind: "circle", r: 0.56, y0: 51.5, y1: 53.2 },
      { kind: "circle", r: 0.29, y0: 53.2 },
    ],
    foot: 5.8,
    size: [13, 55, 13],
    mass: 0,
    material: MAT.LIMESTONE,
  },
  stucco: { body: "solid", collider: [{ kind: "box", hx: 5.95, hz: 5.95 }], foot: hypot2(6, 6), size: [12, 14, 12], mass: 0, material: MAT.STUCCO_WALL },
  palm: {
    body: "solid",
    // The leaning trunk (lean 0.08 rad: its axis moves 0.08 m east per metre up, 0.27 m wide at the foot, 0.15 m at the top) as three drums
    // each bounding its slice, then the crown of fronds, a disc round the trunk's top reaching 3.09 m.
    collider: [
      { kind: "circle", r: 0.36, x: 0.089, y1: 2.72 },
      { kind: "circle", r: 0.32, x: 0.307, y0: 2.72, y1: 5.45 },
      { kind: "circle", r: 0.23, x: 0.47, y0: 5.45, y1: 6.5 },
      { kind: "circle", r: 3.1, x: 0.655, y0: 6.49, y1: 8.2 },
    ],
    foot: 0.3,
    size: [4.4, 8.5, 4.4],
    mass: 0,
    material: MAT.PALM_TRUNK,
    hardness: SOFT_WOOD,
  },
  wall: {
    body: "solid",
    // The 0.44 m footing and the 0.4 m wall on it, then the 0.6 m cap.
    collider: [
      { kind: "box", hx: WALL_FOOTING_HALF, hz: 5.01, y1: 3 },
      { kind: "box", hx: 0.3, hz: 5, y0: 3, y1: 3.2 },
    ],
    foot: hypot2(0.3, 5),
    size: [0.6, 3.2, 10],
    mass: 0,
    material: MAT.GARDEN_WALL,
  },
  dumpster: { body: "solid", collider: [{ kind: "box", hx: 1, hz: 0.62 }], foot: hypot2(1, 0.62), size: [2, 1.4, 1.25], mass: 0, material: MAT.DUMPSTER_STEEL },
  // The National Mall course's landmarks and its museum blocks.
  obelisk: { body: "solid", collider: obeliskPlan(), foot: OBELISK.foot * Math.SQRT2, size: [OBELISK.foot * 2, OBELISK.tip, OBELISK.foot * 2], mass: 0, material: MAT.MARBLE },
  // To the foot of the west front's stair, the farthest corner from the middle.
  capitol: { body: "solid", collider: capitolPlan(), foot: hypot2(CAPITOL.blocks[0].hx + CAPITOL.westStair.count * CAPITOL.westStair.run, CAPITOL.blocks[0].hz), size: [120, CAPITOL_TOP, 240], mass: 0, material: MAT.MARBLE },
  [PREFAB.capitolPool]: {
    body: "solid",
    collider: capitolPool().rim.map(brickCollider),
    foot: hypot2(CAPITOL_POOL.halfLength + CAPITOL_POOL.westBulge, CAPITOL_POOL.westHalf),
    size: [2 * (CAPITOL_POOL.halfLength + CAPITOL_POOL.westBulge), CAPITOL_POOL.y1, 2 * CAPITOL_POOL.westHalf],
    mass: 0,
    material: MAT.POOL_COPING,
  },
  [PREFAB.grantMemorial]: monumentSpec(GRANT_MEMORIAL),
  [PREFAB.peaceMonument]: monumentSpec(PEACE_MONUMENT),
  [PREFAB.garfieldMonument]: monumentSpec(GARFIELD_MONUMENT),
  [PREFAB.flagpole]: {
    body: "solid",
    collider: flagpolePlan(),
    foot: FLAGPOLE.r + FLAGPOLE.flag.length,
    size: [2 * (FLAGPOLE.r + FLAGPOLE.flag.length), FLAGPOLE.top, 2 * (FLAGPOLE.r + FLAGPOLE.flag.length)],
    mass: 0,
    material: MAT.FLAGPOLE,
  },
  marble: {
    body: "solid",
    collider: [
      { kind: "box", hx: MARBLE.footing.half, hz: MARBLE.footing.half, y1: MARBLE.footing.y1 },
      { kind: "box", hx: MARBLE.body.half, hz: MARBLE.body.half, y0: MARBLE.footing.y1, y1: MARBLE.body.y1 },
      { kind: "box", hx: MARBLE.cornice.half, hz: MARBLE.cornice.half, y0: MARBLE.body.y1, y1: MARBLE.cornice.y1 },
      { kind: "box", hx: MARBLE.parapet.half, hz: MARBLE.parapet.half, y0: MARBLE.cornice.y1, y1: MARBLE.parapet.y1 },
    ],
    foot: hypot2(MARBLE.cornice.half, MARBLE.cornice.half),
    size: [MARBLE.cornice.half * 2, MARBLE.parapet.y1, MARBLE.cornice.half * 2],
    mass: 0,
    material: MAT.MARBLE,
  },
  [PREFAB.whiteHouse]: {
    body: "solid",
    collider: whiteHousePlan(),
    foot: hypot2(100.5, 25.4),
    size: [201, WHITE_HOUSE.flag.pole.y1, 50.9],
    mass: 0,
    material: MAT.PAINTED_SANDSTONE,
  },
  fountain: {
    body: "solid",
    collider: [
      { kind: "circle", r: FOUNTAIN.basin.r, y1: FOUNTAIN.basin.y1 },
      { kind: "circle", r: FOUNTAIN.pedestal.r, y0: FOUNTAIN.basin.y1, y1: FOUNTAIN.pedestal.y1 },
      { kind: "circle", r: FOUNTAIN.jet.r, y0: FOUNTAIN.pedestal.y1, y1: FOUNTAIN.jet.y1 },
      { kind: "circle", r: FOUNTAIN.spray.r, y0: FOUNTAIN.spray.y0, y1: FOUNTAIN.jet.y1 },
    ],
    foot: FOUNTAIN.basin.r,
    size: [FOUNTAIN.basin.r * 2, FOUNTAIN.jet.y1, FOUNTAIN.basin.r * 2],
    mass: 0,
    material: MAT.FOUNTAIN_STONE,
  },
  [PREFAB.pool]: {
    body: "solid",
    collider: [{ kind: "box", hx: POOL.half[0], hz: POOL.half[1], y1: POOL.y1 }],
    foot: hypot2(POOL.half[0], POOL.half[1]),
    size: [POOL.half[0] * 2, POOL.y1, POOL.half[1] * 2],
    mass: 0,
    material: MAT.POOL_COPING,
  },
  basin: { body: "solid", collider: [{ kind: "circle", r: BASIN.r, y1: BASIN.y1 }], foot: BASIN.r, size: [BASIN.r * 2, BASIN.y1, BASIN.r * 2], mass: 0, material: MAT.POOL_COPING },
  lincoln: {
    body: "solid",
    collider: lincolnPlan(),
    // The terrace's corners and the stair's foot bound it: half its depth is the stair's reach to the front.
    foot: Math.max(hypot2(LINCOLN.terrace.hx, LINCOLN.terrace.hz), hypot2(GRAND_STAIR.hx, LINCOLN_REACH)),
    size: [LINCOLN.terrace.hx * 2, LINCOLN.roof.y1, LINCOLN_REACH * 2],
    mass: 0,
    material: MAT.MARBLE,
  },
  fence: {
    body: "solid",
    collider: [
      { kind: "box", hx: FENCE.kerb.hx, hz: FENCE.kerb.hz, y1: FENCE.kerb.y1 },
      { kind: "box", hx: FENCE.rails.hx, hz: FENCE.rails.hz, y0: FENCE.kerb.y1, y1: FENCE.rails.y1 },
      ...[-1, 1].map((s): Collider => ({ kind: "box", hx: FENCE.post.half, hz: FENCE.post.half, x: s * FENCE.post.x, y0: FENCE.kerb.y1, y1: FENCE.post.y1 })),
    ],
    foot: hypot2(FENCE.kerb.hx, FENCE.kerb.hz),
    size: [FENCE.kerb.hx * 2, FENCE.post.y1, FENCE.kerb.hz * 2],
    mass: 0,
    material: MAT.IRON_FENCE,
  },
  // Junkyard scenery behind a course's walls (the figure-8's islands and clearing): drawn only, nothing to hit. `foot` bounds the plan.
  wreck: { body: "none", collider: [], foot: hypot2(WRECK.wide / 2, WRECK.long / 2), size: [WRECK.wide, WRECK.tall, WRECK.long], mass: 0, material: MAT.DUMPSTER_STEEL },
  [PREFAB.parkedSedan]: parkedSpec(PARKED_CARS[0]),
  [PREFAB.parkedHatchback]: parkedSpec(PARKED_CARS[1]),
  [PREFAB.parkedWagon]: parkedSpec(PARKED_CARS[2]),
  [PREFAB.parkedCoupe]: parkedSpec(PARKED_CARS[3]),
  [PREFAB.parkedPickup]: parkedSpec(PARKED_CARS[4]),
  carhenge: { body: "none", collider: [], foot: CARHENGE_REACH, size: [CARHENGE_REACH * 2, CARHENGE_TOP, CARHENGE_REACH * 2], mass: 0, material: MAT.DUMPSTER_STEEL },
  [PREFAB.junkCrane]: { body: "none", collider: [], foot: JUNK_CRANE.reach, size: [JUNK_CRANE.reach * 2, JUNK_CRANE.height, JUNK_CRANE.heap * 2], mass: 0, material: MAT.GANTRY_LATTICE },
  [PREFAB.coolingTower]: { body: "solid", collider: coolingTowerPlan(), foot: COOLING_TOWER.base, size: [COOLING_TOWER.base * 2, COOLING_TOWER.height, COOLING_TOWER.base * 2], mass: 0, material: MAT.GRANDSTAND_CONCRETE },
  [PREFAB.smokestack]: { body: "solid", collider: smokestackPlan(), foot: SMOKESTACK.base, size: [SMOKESTACK.base * 2, SMOKESTACK.height, SMOKESTACK.base * 2], mass: 0, material: MAT.PILLAR_CONCRETE },
  // The scenery service's ground dressing (`scenery.ts`): drawn only. A sidewalk slab is flush paving (width across the road, length along it); a bush and a flower bed poof under a car.
  [PREFAB.sidewalk]: { body: "none", collider: [], foot: 0, size: [2.4, 0.06, 3.2], mass: 0, material: MAT.JERSEY_CONCRETE },
  [PREFAB.bush]: { body: "none", collider: [], foot: 0, size: [1.4, 1, 1.4], mass: 0, material: MAT.CONIFER_FOLIAGE },
  [PREFAB.flowers]: { body: "none", collider: [], foot: 0, size: [2.2, 0.5, 1.2], mass: 0, material: MAT.CONIFER_FOLIAGE },
  // The scenery assets (`scenery-assets/`): unit-size generic kinds, a placement's scale being the asset's own size, so a collider is the unit box. A standee is a sprite with a thin solid box (a bench, a bollard, a sign); a box wears a skin; the rest are drawn only.
  [PREFAB.assetCard]: { body: "none", collider: [], foot: 0, size: [1, 1, 1], mass: 0, material: MAT.CONIFER_FOLIAGE },
  [PREFAB.assetCross]: { body: "none", collider: [], foot: 0, size: [1, 1, 1], mass: 0, material: MAT.CONIFER_FOLIAGE },
  [PREFAB.assetDecal]: { body: "none", collider: [], foot: 0, size: [1, 1, 1], mass: 0, material: MAT.JERSEY_CONCRETE },
  [PREFAB.assetTile]: { body: "none", collider: [], foot: 0, size: [1, 1, 1], mass: 0, material: MAT.JERSEY_CONCRETE },
  [PREFAB.assetBox]: { body: "none", collider: [], foot: 0, size: [1, 1, 1], mass: 0, material: MAT.CRATE_WOOD },
  [PREFAB.assetStandee]: { body: "solid", collider: [{ kind: "box", hx: 0.5, hz: 0.5, y1: 1 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.DUMPSTER_STEEL },
  [PREFAB.assetCrossSolid]: { body: "solid", collider: [{ kind: "box", hx: 0.5, hz: 0.5, y1: 1 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.TREE_BARK },
  [PREFAB.assetBoxSolid]: { body: "solid", collider: [{ kind: "box", hx: 0.5, hz: 0.5, y1: 1 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.DUMPSTER_STEEL },
  // The unit box of a wall that is not drawn (the open world's edge); a placement's size makes it a piece of wall.
  // The drawn building of an enterable lot: no collider of its own, its walls are placed apart; it keeps a building's clearance from the roads.
  [PREFAB.buildingShell]: { body: "none", collider: [], foot: hypot2(6, 6), size: [12, 14, 12], mass: 0, material: MAT.BUILDING_WALL },
  [PREFAB.boards]: { body: "none", collider: [], foot: 0.5, size: [0.1, 4, 1], mass: 0, material: MAT.CRATE_WOOD },
  [PREFAB.stoneStep]: { body: "none", collider: [], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.MARBLE_TRIM },
  [PREFAB.invisibleWall]: { body: "solid", collider: [{ kind: "box", hx: 0.5, hz: 0.5, y1: 1 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.JERSEY_CONCRETE },
  // The top 8 % of a building's height: over the ceiling of its topmost room, so nobody inside meets it.
  [PREFAB.roofSlab]: { body: "solid", collider: [{ kind: "box", hx: 0.5, hz: 0.5, y0: 0.92, y1: 1 }], foot: Math.SQRT1_2, size: [1, 1, 1], mass: 0, material: MAT.BUILDING_ROOF },
  // The acorn lamp: plinth, post, collar, globe and cap, each a circle of its own.
  [PREFAB.acornLamp]: { body: "solid", collider: acornPlan(), foot: ACORN_LAMP.globeRadius, size: [2 * ACORN_LAMP.globeRadius, ACORN_LAMP.height, 2 * ACORN_LAMP.globeRadius], mass: 0, material: MAT.LAMP_POLE },
  [PREFAB.bench]: knockSpec(STREET_KIT.bench, MAT.BENCH_MAPLE, benchPlan(), 0.8, KNOCKABLE.bench),
  [PREFAB.bikeRack]: knockSpec(STREET_KIT.bikeRack, MAT.BRACKET_STEEL, bikeRackPlan(), 0.9, KNOCKABLE.bikeRack),
  [PREFAB.litterBin]: knockSpec(STREET_KIT.litterBin, MAT.DUMPSTER_STEEL, binPlan(), 0.25, KNOCKABLE.litterBin),
  [PREFAB.newsBox]: knockSpec(STREET_KIT.newsBox, MAT.DUMPSTER_STEEL, newsBoxPlan(), 0.3, KNOCKABLE.newsBox),
  [PREFAB.lawnChair]: knockSpec(STREET_KIT.lawnChair, MAT.BRACKET_STEEL, lawnChairPlan(), 0.35, KNOCKABLE.lawnChair),
  [PREFAB.parkingMeter]: postSpec(STREET_KIT.parkingMeter, MAT.LAMP_POLE, meterPlan(), POSTS.meter.headHalfAlong),
  [PREFAB.hydrant]: postSpec(STREET_KIT.hydrant, MAT.DUMPSTER_STEEL, hydrantPlan(), POSTS.hydrant.reach),
  [PREFAB.cafeSet]: knockSpec(STREET_KIT.cafeSet, MAT.CRATE_WOOD, cafePlan(), STREET_KIT.cafeSet[2] / 2, KNOCKABLE.cafeSet),
  [PREFAB.busShelter]: postSpec(STREET_KIT.busShelter, MAT.GANTRY_STEEL, shelterPlan(), STREET_KIT.busShelter[2] / 2),
  [PREFAB.busStopSign]: postSpec(STREET_KIT.busStopSign, MAT.SIGN_BOARD, busStopPlan(), POSTS.busStopSign.upperHalf),
  [PREFAB.streetSign]: postSpec(STREET_KIT.streetSign, MAT.SIGN_BOARD, streetSignPlan(), POSTS.streetSign.bladeHalf),
  [PREFAB.bollard]: postSpec(STREET_KIT.bollard, MAT.LAMP_POLE, bollardPlan(), POSTS.bollard.collarRadius),
  [PREFAB.utilityPole]: postSpec(STREET_KIT.utilityPole, MAT.CRATE_WOOD, utilityPolePlan(), POSTS.utilityPole.radius),
  [PREFAB.cellarDoor]: kitSpec(STREET_KIT.cellarDoor, MAT.DUMPSTER_STEEL),
  // A section of the park's hoop fence: one box of its length, knocked loose by a hit over `HOOP_FENCE.knockSpeed`.
  [PREFAB.hoopFence]: {
    body: "knock",
    collider: [{ kind: "box", hx: HOOP_FENCE.halfThickness, hz: HOOP_FENCE.halfLength, y1: HOOP_FENCE.height }],
    foot: HOOP_FENCE.halfLength,
    size: [2 * HOOP_FENCE.halfThickness, HOOP_FENCE.height, 2 * HOOP_FENCE.halfLength],
    mass: HOOP_FENCE.massKg,
    knockSpeed: HOOP_FENCE.knockSpeed,
    material: MAT.BRACKET_STEEL,
  },
  [PREFAB.streetBarrier]: { ...knockSpec(STREET_KIT.streetBarrier, MAT.CRATE_WOOD, barrierPlan(), 1.125, KNOCKABLE.streetBarrier), passing: true },
  [PREFAB.partyGrill]: { ...knockSpec(STREET_KIT.partyGrill, MAT.DUMPSTER_STEEL, grillPlan(), STREET_KIT.partyGrill[2] / 2, KNOCKABLE.partyGrill), passing: true },
  [PREFAB.partySpeaker]: { ...knockSpec(STREET_KIT.partySpeaker, MAT.DUMPSTER_STEEL, speakerPlan(), STREET_KIT.partySpeaker[2] / 2, KNOCKABLE.partySpeaker), passing: true },
  [PREFAB.partyTable]: { ...knockSpec(STREET_KIT.partyTable, MAT.CRATE_WOOD, partyTablePlan(), STREET_KIT.partyTable[2] / 2, KNOCKABLE.partyTable), passing: true },
  [PREFAB.pavilion]: postSpec(STREET_KIT.pavilion, MAT.GANTRY_STEEL, pavilionPlan(), PAVILION.fasciaRadius),
  // The park's plaza: its bricks are its colliders, so a car meets the bench rings and the statue as drawn.
  [PREFAB.plaza]: { body: "solid", collider: plazaBricks().map(brickCollider), foot: PLAZA_REACH, size: [2 * PLAZA_REACH, PLAZA_TOP, 2 * PLAZA_REACH], mass: 0, material: MAT.MARBLE },
};
