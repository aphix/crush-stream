/** Names several world files and their consumers share. */

/** The ground surfaces a course names (`SURFACE_IDS` in catalog.ts lists them in table order). */
export const SURFACE = {
  asphalt: "asphalt",
  concrete: "concrete",
  cobble: "cobble",
  dirt: "dirt",
  gravel: "gravel",
  grass: "grass",
  sand: "sand",
  mud: "mud",
} as const;

/** The prop and scenery ids a course places (`PrefabId`): `PREFAB_IDS` in catalog.ts lists them in table order, `present/prefabs.ts` draws each. */
export const PREFAB = {
  cone: "cone",
  tyreStack: "tyre-stack",
  hayBale: "hay-bale",
  crate: "crate",
  muscleBumper: "muscle-bumper",
  monsterWheel: "monster-wheel",
  carWheel: "car-wheel",
  barrierBlock: "barrier-block",
  rock: "rock",
  tree: "tree",
  building: "building",
  grandstand: "grandstand",
  billboard: "billboard",
  lamp: "lamp",
  // The open world's lamp: Philadelphia's acorn globe on a slim black post (`ACORN_LAMP` in street-kit.ts), the lamp's own night light.
  acornLamp: "acorn-lamp",
  gantry: "gantry",
  chevron: "chevron",
  monument: "monument",
  stucco: "stucco",
  palm: "palm",
  wall: "wall",
  dumpster: "dumpster",
  obelisk: "obelisk",
  capitol: "capitol",
  marble: "marble",
  whiteHouse: "white-house",
  fountain: "fountain",
  fence: "fence",
  pool: "reflecting-pool",
  basin: "basin",
  lincoln: "lincoln",
  capitolPool: "capitol-pool",
  grantMemorial: "grant-memorial",
  peaceMonument: "peace-monument",
  garfieldMonument: "garfield-monument",
  flagpole: "flagpole",
  wreck: "wreck",
  parkedSedan: "parked-sedan",
  parkedHatchback: "parked-hatchback",
  parkedWagon: "parked-wagon",
  parkedCoupe: "parked-coupe",
  parkedPickup: "parked-pickup",
  carhenge: "carhenge",
  junkCrane: "junk-crane",
  coolingTower: "cooling-tower",
  smokestack: "smokestack",
  sidewalk: "sidewalk",
  bush: "bush",
  flowers: "flowers",
  // The scenery assets' generic kinds (`world/scenery-assets`): one prefab per way of drawing, the placement's `asset` picks the variant; a placement's scale is the asset's own size (sx along the front (x), sy up, sz across).
  assetCard: "asset-card",
  assetStandee: "asset-standee",
  assetCross: "asset-cross",
  assetDecal: "asset-decal",
  assetTile: "asset-tile",
  assetBox: "asset-box",
  assetCrossSolid: "asset-cross-solid",
  assetBoxSolid: "asset-box-solid",
  // A wall nothing is drawn for: the open world's edge.
  invisibleWall: "invisible-wall",
  // A building drawn exactly like `building` with nothing solid: the open world's enterable lots, whose walls are invisible-wall pieces with the doorways left open.
  buildingShell: "building-shell",
  // Painted boards, drawn only: the street doors of a whole row of houses behind the doorways cut in their fronts, and the fence across a block's yards at the open world's edge.
  boards: "boards",
  // The stone steps under a drawn-only house's street door, in three treads.
  stoneStep: "stone-step",
  // The roof of a building inside the open world's walls, as the solid under the drawn one: only what stands on a roof meets it.
  roofSlab: "roof-slab",
  // The open world's street kit (`STREET_KIT` in street-kit.ts): drawn only, each in a few boxes and cylinders.
  bench: "park-bench",
  bikeRack: "bike-rack",
  litterBin: "litter-bin",
  parkingMeter: "parking-meter",
  hydrant: "hydrant",
  cafeSet: "cafe-set",
  busShelter: "bus-shelter",
  busStopSign: "bus-stop-sign",
  newsBox: "news-box",
  lawnChair: "lawn-chair",
  streetSign: "street-sign",
  bollard: "bollard",
  utilityPole: "utility-pole",
  cellarDoor: "cellar-door",
  hoopFence: "hoop-fence",
  // Set across a street the neighbors close for a party.
  streetBarrier: "street-barrier",
  partyGrill: "party-grill",
  partyTable: "party-table",
  partySpeaker: "party-speaker",
  pavilion: "pavilion",
  // The open world park's round plaza: its stone bench rings and statue, solid.
  plaza: "plaza",
} as const;

/** The building prefab's roofline (m at its own 14 m height): the cornice's top, the roof slab's underside. */
export const ROOFLINE = 13.5;

/** The sidewalk slabs' look (`scenery.paving`): the concrete flags every course has, or brick in running bond (an old city's). */
export const PAVING = { concrete: "concrete", brick: "brick" } as const;
export const PAVING_IDS = [PAVING.concrete, PAVING.brick] as const;

/** The word for a town: the campaign course's id and the scenery service's biome of streets and sidewalks. */
const CITY = "city";

/** The scenery service's biomes (`world/scenery.ts`): how a stretch of road is dressed. `none` dresses nothing (a hand-authored course). */
export const BIOME = { city: CITY, park: "park", desert: "desert", dirt: "dirt", circuit: "circuit", none: "none" } as const;
export const BIOME_IDS = [BIOME.city, BIOME.park, BIOME.desert, BIOME.dirt, BIOME.circuit, BIOME.none] as const;
export type BiomeId = (typeof BIOME_IDS)[number];
export const PINE_LOOK = "pine";
export const FAN_PALM_LOOK = "fan-palm";
/** What a race course's `tree` props are drawn as (`scenery.trees`, `world/course-trees.ts`). */
export const TREE_LOOKS = ["linden", "plane", "birch", "cherry", PINE_LOOK, FAN_PALM_LOOK] as const;
export type TreeLook = (typeof TREE_LOOKS)[number];
/** The rules `scenery.density` scales (a lattice's chance, a row's spacing); the other rules follow the road's own geometry and are only switched off. */
export const SCENERY_DENSITY_RULES = ["frontage", "verge", "islands"] as const;
/** The scenery rules a course's `scenery.off` names: paving (sidewalks, aprons, car parks' ground), frontage (lamps, street trees), verge, islands (beds, hedges), trackside (tyre runs, cones, parked cars). The rule indices (`scenery.ts`'s `RULE_*`) follow this order. */
export const SCENERY_RULES = ["paving", ...SCENERY_DENSITY_RULES, "trackside"] as const;
/** The bench's scenery arms (`?scenery=`, `placeCourse`): `on` the whole service, `draw0` its solid props kept (same sim) and no drawn-only scenery, `off` the authored props alone. */
export const SCENERY_ARM = { on: "on", draw0: "draw0", off: "off" } as const;
export type SceneryArm = (typeof SCENERY_ARM)[keyof typeof SCENERY_ARM];

/**
 * Chevron signs at a shortcut junction that turns more than `CHEVRON_TURN` (rad): `placeProps` stands a run of `CHEVRON_RUN` boards, one
 * per `CHEVRON_GAP` m slot, at its mouth and at its rejoin. Guessed, tuned by eye: the owner's "> > > > >" at a near-90 degree split reads at the pace
 * the AI drives (18 m/s), where four boards are 18 m of line, a second of it.
 */
export const CHEVRON_RUN = 4;
export const CHEVRON_GAP = 6;
/** Slots a run tries to find its `CHEVRON_RUN` boards in: a cross street or a bridge takes a slot, rarely two. */
export const CHEVRON_SLOTS = 2 * CHEVRON_RUN;
/** A fork turning less than this (30 degrees) reads as the road bending on, so it gets no sign. Guessed. */
export const CHEVRON_TURN = Math.PI / 6;
/** Clear ground (m) between a run-off's outer edge and the nearest edge of a board: ten times the 0.1 m the intrusion bar allows, so a board never reads as on the run-off. Guessed. */
export const CHEVRON_STANDOFF = 1;

/** The campaign's course ids, the `id` of each `tracks/*.json` (`CAMPAIGN` in tracks/index.ts races them in order). */
export const TRACK_ID = {
  oval: "oval",
  rally: "rally",
  city: CITY,
  stunt: "stunt",
  figure8: "figure-8",
  fourCount: "four-count",
  damSpine: "dam-spine",
  razorShelf: "razor-shelf",
  breakerYard: "breaker-yard",
  nationalMall: "national-mall",
} as const;

/** A tunnel's inner face stands this far (m) outside the wall line. */
export const TUNNEL_GAP = 0.8;

/** The id of the bench strip's generated course (`stripCourse`), also the `trackId` of its race program. */
export const BENCH_STRIP_ID = "bench";

/**
 * The speed (m/s) under which a body touching a solid is at rest on it: the face it leaves through is then the nearest (a
 * body moving faster leaves through the face it came in by, `exitFace`), and a wreck on a solid has stopped driving into it.
 */
export const SOLID_AT_REST = 0.2;

/**
 * The longest (s) a body can have been inside a solid by the face it entered through: a physics step is at most this long (the
 * frame accumulator's cap), so a point that is deeper than that much travel along a face's normal did not cross that face in
 * its last step, whatever its drift now says (a wreck settling into a flank drifts at a few cm/s, and walking that back along
 * its drift crosses a face metres away). It leaves through the nearest face instead, as a body at rest does.
 */
export const ENTRY_WINDOW = 0.05;
