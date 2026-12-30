import { z } from "zod";
import { PREFAB_IDS, SURFACE_IDS } from "./catalog.ts";
import { BIOME_IDS, PAVING_IDS, SCENERY_DENSITY_RULES, SCENERY_RULES, SURFACE, TREE_LOOKS } from "./constants.ts";
import { SCENERY_ASSETS } from "./scenery-assets/index.ts";
import { assetPrefab } from "./scenery-assets/pick.ts";
import { ROAD_DECAL_NAMES } from "./scenery-assets/types.ts";

/**
 * The track JSON format: the single source of truth for a course.
 * `parseTrack` validates and fills defaults; `docs/RACE_DESIGN.md` documents every field.
 */

const surface = z.enum(SURFACE_IDS);
const pair = z.tuple([z.number().min(0), z.number().min(0)]);
/** A refinement issue's `path` names the field it rejects: the schema's own keys. */
const CHECKPOINTS = "checkpoints";
const SHORTCUTS = "shortcuts";
/** An `along` row's side: both of the road's. */
export const ALONG_BOTH = "both";

/** Omitted node fields inherit the previous node's value (node 0 takes `road`). */
const node = z.object({
  x: z.number(),
  z: z.number(),
  y: z.number().optional(),
  width: z.number().min(4).max(40).optional(),
  /** Degrees; > 0 raises the RIGHT edge (bank a left-hand turn's outside). Not inherited. */
  bank: z.number().min(-20).max(20).default(0),
  /** Metres the road's edges stand over its centre, a parabola across it (a concave track); inherited. Not on a bridge deck. */
  dish: z.number().min(0).max(3).optional(),
  surface: surface.optional(),
  /** Runoff [left, right] (m) between road edge and wall. */
  runoff: pair.optional(),
  runoffSurface: surface.optional(),
  /** Wall present [left, right]; false opens the edge (shortcut mouths, side streets, open rally stages). */
  wall: z.tuple([z.boolean(), z.boolean()]).optional(),
  /** Bridge span from this node to the next: a deck at the road's own height, not stamped into the terrain, so another road can pass under it. */
  deck: z.boolean().optional(),
  /** Covered from this node to the next (drawn as a tunnel; no effect on driving). */
  tunnel: z.boolean().optional(),
});

const gateRef = z.object({ node: z.number().int().min(0), t: z.number().min(0).lt(1).default(0) });

const pathPoint = z.object({ x: z.number(), z: z.number(), y: z.number().optional() });

/** A shortcut's path point: `surface` paves the run from this point to the next; omitted, the shortcut's own surface. */
const shortcutPoint = pathPoint.extend({ surface: surface.optional() });

const shortcut = z.object({
  id: z.string().min(1),
  /** Main checkpoint the shortcut leaves after. */
  from: z.number().int().min(0),
  /** Main checkpoint it rejoins before (gates strictly between `from` and `to` are skipped). */
  to: z.number().int().min(0),
  width: z.number().min(3).max(20).default(7),
  surface: surface.default(SURFACE.dirt),
  /** Open spline, entry first; a gate sits on every point. */
  path: z.array(shortcutPoint).min(2),
  /** Its gates count in order, as the main chain's do, and it is entered only through its first gates: a car cutting across the ground beside it earns nothing. */
  ordered: z.boolean().default(false),
});

const lane = z.object({
  /** Lateral offset from the centreline (m, + = left of the path's direction). */
  offset: z.number(),
  /** +1 drives the path's direction, −1 against it. */
  dir: z.union([z.literal(1), z.literal(-1)]),
});

/** A side street for NPC traffic: it crosses or joins the race loop, so racers meet cross traffic. */
const route = z.object({
  id: z.string().min(1),
  /** Path points in order; an open street's ends should sit out of sight (cars despawn and respawn there). */
  path: z.array(pathPoint).min(2),
  loop: z.boolean().default(false),
  width: z.number().min(4).max(30).default(9),
  surface: surface.default(SURFACE.asphalt),
  /** Cars on this street. */
  count: z.number().int().min(0).max(16),
  lanes: z.array(lane).min(1),
});

const SCENERY_ASSET_IDS = SCENERY_ASSETS.map((row) => row.id);

const placement = z
  .object({
    prefab: z.enum(PREFAB_IDS),
    x: z.number(),
    z: z.number(),
    /** Radians, prefab +Z forward. */
    yaw: z.number().default(0),
    scale: z.number().positive().default(1),
    size: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]).optional(),
    /** A building's facade style by name (`present/facades.ts` `FACADE`), forcing it over the style the place's hash would pick; a `street-sign`'s two street names (`streetSignStyle`). */
    style: z.string().optional(),
    /** A scenery asset by id (`world/scenery-assets`): `prefab` is then the asset's generic prefab (`assetPrefab`), `scale` multiplies the asset's own size (m), or `size`'s when given (the generic prefab's extents x, y, z as `assetScale` gives them: a decal's width, 1 and length). */
    asset: z.enum(SCENERY_ASSET_IDS).optional(),
    /** A solid box prop that is a flight of stairs (`world/stairs.ts`): its top falls from its height at its local -x end to the ground at its +x end, in treads. */
    stairs: z.literal(true).optional(),
  })
  .refine(
    (p) => {
      const row = SCENERY_ASSETS.find((candidate) => candidate.id === p.asset);
      return row === undefined || assetPrefab(row) === p.prefab;
    },
    { message: "an asset's prefab is its generic one (assetPrefab)", path: ["prefab"] },
  );

const along = z.object({
  prefab: z.enum(PREFAB_IDS),
  /** Metres between copies along the centreline. */
  every: z.number().min(2),
  side: z.enum(["left", "right", ALONG_BOTH]).default(ALONG_BOTH),
  /** Metres outside the wall line (road edge + runoff); negative = inside the runoff. */
  offset: z.number().default(1.5),
  fromNode: z.number().int().min(0).optional(),
  toNode: z.number().int().min(0).optional(),
  /** Repeat along this traffic route's centreline instead of the race loop (node range ignored). */
  route: z.string().optional(),
  scale: z.number().positive().default(1),
});

const scatter = z.object({
  prefab: z.enum(PREFAB_IDS),
  count: z.number().int().min(1).max(2000),
  /** Distance band from the wall line (m). */
  near: z.number().min(0).default(6),
  far: z.number().min(1).default(60),
  seed: z.number().int().default(1),
  scaleMin: z.number().positive().default(0.8),
  scaleMax: z.number().positive().default(1.25),
  /** Drawn only, with no collider: a wood no car reaches. Laid after everything that has one, so no other placement moves, and thinned on a phone and the lower effects tiers. */
  drawn: z.literal(true).optional(),
  /** Metres a `drawn` prop keeps from every other prop of its kind. */
  apart: z.number().min(0).default(0),
});

const biome = z.enum(BIOME_IDS);
/** A ground box (world metres) of the scenery service: a `zones` entry also names its `biome`. */
const sceneryBox = z.object({ x0: z.number(), z0: z.number(), x1: z.number(), z1: z.number() });
const sceneryCircle = z.object({ x: z.number(), z: z.number(), r: z.number().positive() });
/** The stretch of the race loop between two nodes and everything within `within` m of it (the loop's samples, every 10 m). */
const sceneryStretch = z.object({ fromNode: z.number().int().min(0), toNode: z.number().int().min(0), within: z.number().positive().max(60).default(40) });

/** A course's overrides of the scenery service (`world/scenery.ts`): all optional, a course without the field is dressed by its terrain, surfaces and routes alone. */
const scenery = z.object({
  /** Every stretch of the course takes this biome; `none` dresses nothing outside `zones`. Omitted: classified per stretch from the terrain and surfaces. */
  biome: biome.optional(),
  /** Biome boxes: inside one, this biome applies whatever the course's (`none` course, `city` corner). */
  zones: z.array(sceneryBox.extend({ biome })).default([]),
  /** What the course's trees are drawn as, picked by a hash of each one's spot (listed twice: twice as often); omitted: by the biome each stands in (`courseTreeOf`). Drawing's only. */
  trees: z.array(z.enum(TREE_LOOKS)).min(1).optional(),
  /** Rules switched off. */
  off: z.array(z.enum(SCENERY_RULES)).default([]),
  /** Per-rule density multiplier (1: the biome's own) for the rules that scale by one (`SCENERY_DENSITY_RULES`); a key for another is rejected. */
  density: z.partialRecord(z.enum(SCENERY_DENSITY_RULES), z.number().min(0).max(4)).default({}),
  /** The road paint laid on this course's roads (manhole covers, crosswalks, lane arrows, kerb stripes): no other generated decal or tile lies on a road. Omitted: a manhole cover on a city's roads only. */
  roadDecals: z.array(z.enum(ROAD_DECAL_NAMES)).optional(),
  /** The sidewalk slabs' look: concrete flags, or brick in running bond; omitted: concrete. */
  paving: z.enum(PAVING_IDS).optional(),
  /** Metres from any road's centreline within which nothing is generated, in every direction; omitted: only each footprint's own clearance from the wall line (0.4 m) applies. */
  clear: z.number().min(0).max(60).optional(),
  /** Where nothing is generated: boxes, circles, and stretches of the race loop. Hand `props` are untouched. */
  noGen: z.array(z.union([sceneryBox, sceneryCircle, sceneryStretch])).default([]),
});

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const hill = z.object({ x: z.number(), z: z.number(), radius: z.number().positive(), height: z.number() });
/** A shallow pit (`pitSink`): the ground, roads included, sunk `depth` m at (x, z), easing to level at `radius` on a cosine (no step, no ledge). Inside the baked ground. */
const pit = z.object({ x: z.number(), z: z.number(), radius: z.number().positive(), depth: z.number().positive() });

const planRect = z.object({ x0: z.number(), z0: z.number(), x1: z.number(), z1: z.number() });
/** A cellar (`cellars.ts`): the ground sunk `depth` m inside the rim, which stands on even metres, under a floor at the ground's own height that is open at the `well` of its stair. */
const cellar = planRect.extend({ depth: z.number().positive(), well: planRect });

/** A raised platform (`plateau.ts`): flat top at `height`, each side a plane to the ground over `run` (-x, +x, -z, +z), crest and foot rounded over `round` m. */
const plateau = z.object({
  x: z.number(),
  z: z.number(),
  halfX: z.number().positive(),
  halfZ: z.number().positive(),
  height: z.number().positive(),
  run: z.tuple([z.number().positive(), z.number().positive(), z.number().positive(), z.number().positive()]),
  round: z.number().min(0).default(1.5),
  top: surface.default(SURFACE.concrete),
});

/** A surface painted over the bare terrain inside a polygon (`terrain.ts`): the lawn of an island, a park. */
const paint = z.object({ surface, poly: z.array(z.tuple([z.number(), z.number()])).min(3) });

/** A ground anchor: position and heading (yaw 0 faces +Z, forward = (sin yaw, cos yaw)). */
const anchor = z.object({ x: z.number(), z: z.number(), yaw: z.number() });

/**
 * A guarded house's grounds (`scenes/lawn-guard.ts`): a car on the `lawn` polygon raises the alarm, and the `count` guards come
 * out of the `doors` (each a ground anchor facing out of the house) to fire on it.
 */
const guards = z.object({
  lawn: z.array(z.tuple([z.number(), z.number()])).min(3),
  doors: z.array(anchor).min(1).max(4),
  count: z.number().int().min(1).max(12),
});

/** Survival mode: where the player starts, the cop formation slots behind that start (tight and staggered), and optionally one anchor per seat a room holds (the abreast rule seats whoever it names no anchor for). */
const survival = z.object({ start: anchor, formation: z.array(anchor).min(4).max(6), seats: z.array(anchor).min(1).max(12).optional() });

export const TrackSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    blurb: z.string().default(""),
    /** Default lap count. */
    laps: z.number().int().min(1).max(9).default(3),
    road: z
      .object({
        width: z.number().min(4).max(40).default(14),
        surface: surface.default(SURFACE.asphalt),
        runoff: pair.default([4, 4]),
        runoffSurface: surface.default(SURFACE.grass),
        wall: z.tuple([z.boolean(), z.boolean()]).default([true, true]),
        wallHeight: z.number().positive().default(1.1),
        /** The race's own paint on the loop: the chequered start / finish band at node 0 and the red / white kerbs on its tight turns. False on a course that is a street (the lane lines stay). */
        raceMarks: z.boolean().default(true),
        /** Node 0's `dish` (m); omitted, 0: a flat road. */
        dish: z.number().min(0).max(3).optional(),
      })
      .prefault({}),
    /** Closed loop in driving order. Node 0 is on the start/finish line. */
    nodes: z.array(node).min(4),
    /** Main gate chain in driving order; checkpoint 0 is the start/finish line at node 0. */
    checkpoints: z.array(gateRef).min(3),
    shortcuts: z.array(shortcut).default([]),
    grid: z
      .object({
        perRow: z.number().int().min(1).max(4).default(2),
        /** Row spacing (m). */
        spacing: z.number().min(5).default(8),
        /** Gap from the line to the front row (m). */
        back: z.number().min(2).default(6),
      })
      .prefault({}),
    props: z.array(placement).default([]),
    along: z.array(along).default([]),
    scatter: z.array(scatter).default([]),
    /** Overrides of the scenery service; absent: dressed by default. */
    scenery: scenery.optional(),
    traffic: z
      .object({
        /** Cars on the race loop's own lanes. */
        count: z.number().int().min(0).max(16).default(0),
        /** Cruise speed (m/s). */
        speed: z.number().min(2).max(20).default(9),
        /** Race-loop lanes: offset from the centreline (m, + = left) and direction (+1 = race direction). */
        lanes: z.array(lane).default([]),
        /** Side streets with their own cars. */
        routes: z.array(route).default([]),
      })
      .optional(),
    /** Survival mode's anchors; absent on a course the mode is not played on. */
    survival: survival.optional(),
    /** A guarded house's grounds; absent on a course with none. */
    guards: guards.optional(),
    environment: z
      .object({
        sky: hexColour.default("#12141a"),
        fog: z.number().min(0).max(0.05).default(0.0035),
        terrain: surface.default(SURFACE.grass),
        hills: z.array(hill).default([]),
        pits: z.array(pit).default([]),
        cellars: z.array(cellar).default([]),
        /** Boxes only a camera keeps clear of (`raceSight`): the walls, floors and ceilings of rooms inside a building that nothing else on the course stands for. */
        eyeWalls: z.array(planRect.extend({ y0: z.number(), y1: z.number() })).default([]),
        /** How far (m) a 2 m terrain cell's triangles may pass one of its own 1 m nodes before the cell is drawn, and driven on, as four 1 m cells: a crest curving a centimetre over a cell, as Havana's does, needs less than the default. */
        fineMiss: z.number().positive().default(0.1),
        plateaus: z.array(plateau).default([]),
        paint: z.array(paint).default([]),
        /** The colour of this course's asphalt where it is not the catalog's near black: an old city's worn gray. */
        asphalt: z.number().int().min(0).max(0xffffff).optional(),
        /** What is drawn past where anyone gets to and is nothing else (no ground, no collider, no bounds): asphalt streets, painted ground, props. A desktop at the full scenery share draws it. */
        beyond: z.object({ streets: z.array(z.object({ path: z.array(pathPoint).min(2), width: z.number().min(4).max(30) })), paint: z.array(paint), props: z.array(placement) }).optional(),
        /** The race camera's far plane (m): a course whose landmarks stand further off than the default sees them. */
        far: z.number().min(300).max(3000).default(900),
        /** A picture painted on the sky past everything, centred on `bearing` (degrees from −z, the map's north, toward +x): none when absent. */
        backdrop: z
          .object({
            kind: z.enum(["mushroom-cloud"]),
            bearing: z.number().min(0).max(360),
            /** Not there until the player types the Konami code in a race on the course (a slow flash, then it stands: `TrackArt.reveal`). */
            secret: z.boolean().default(false),
          })
          .optional(),
        /** The course's own daylight (sun, hemisphere and fill colours, the sun's intensity); absent: the default day. */
        light: z
          .object({ sun: hexColour, sunIntensity: z.number().positive(), hemi: hexColour, fill: hexColour })
          .optional(),
      })
      .prefault({}),
  })
  .superRefine((t, ctx) => {
    const n = t.nodes.length;
    const at = (g: { node: number; t: number }) => g.node + g.t;
    const c0 = t.checkpoints[0]!;
    if (c0.node !== 0 || c0.t !== 0) ctx.addIssue({ code: "custom", path: [CHECKPOINTS, 0], message: "checkpoint 0 must be node 0, t 0" });
    for (const [i, g] of t.checkpoints.entries()) {
      if (g.node >= n) ctx.addIssue({ code: "custom", path: [CHECKPOINTS, i, "node"], message: `node ${g.node} ≥ ${n} nodes` });
      if (i > 0 && at(g) <= at(t.checkpoints[i - 1]!)) {
        ctx.addIssue({ code: "custom", path: [CHECKPOINTS, i], message: "checkpoints must run in driving order" });
      }
    }
    const m = t.checkpoints.length;
    const ids = new Set<string>();
    for (const [i, s] of t.shortcuts.entries()) {
      if (ids.has(s.id)) ctx.addIssue({ code: "custom", path: [SHORTCUTS, i, "id"], message: `duplicate id ${s.id}` });
      ids.add(s.id);
      if (s.from >= m || s.to >= m) ctx.addIssue({ code: "custom", path: [SHORTCUTS, i], message: "from/to must be checkpoint indices" });
      if ((s.to - s.from + m) % m < 2) {
        ctx.addIssue({ code: "custom", path: [SHORTCUTS, i], message: "a shortcut must skip at least one checkpoint" });
      }
      if (s.to !== 0 && s.to < s.from) {
        ctx.addIssue({ code: "custom", path: [SHORTCUTS, i], message: "a shortcut may not skip the start/finish line" });
      }
    }
    const tr = t.traffic;
    if (tr && tr.count > 0 && tr.lanes.length === 0) ctx.addIssue({ code: "custom", path: ["traffic", "lanes"], message: "loop traffic needs at least one lane" });
    const routeIds = new Set((tr?.routes ?? []).map((r) => r.id));
    for (const [i, a] of t.along.entries()) {
      if (a.route != null && !routeIds.has(a.route)) ctx.addIssue({ code: "custom", path: ["along", i, "route"], message: `no traffic route ${a.route}` });
    }
  });

/** A course's guarded grounds (`TrackJson.guards`). */
export type GuardSpec = z.output<typeof guards>;
/** Survival mode's anchors (`Track.survival`). */
export type SurvivalSpec = z.output<typeof survival>;
/** Parsed track with defaults applied. */
export type TrackJson = z.output<typeof TrackSchema>;

/** Throws an Error listing every problem as `path: message`. */
export function parseTrack(json: unknown): TrackJson {
  const r = TrackSchema.safeParse(json);
  if (r.success) return r.data;
  const lines = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  throw new Error(`invalid track: ${lines.join("; ")}`);
}
