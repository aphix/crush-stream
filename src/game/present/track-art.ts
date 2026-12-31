import * as THREE from "three";
import { detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { PROXY_MIN_INSTANCES, ShadowProxy } from "./shadow-proxy.ts";
import { applyMarkMap, applyRoadSnow } from "./engine-marks.ts";
import { layRoadSnow } from "./snow-road.ts";
import { lampPool, type WorldStage } from "./engine-world.ts";
import { GROUND_PAINT_PREFABS, PARKED_PREFABS, PREFABS, SURFACE_IDS, SURFACES, type PrefabId, type SurfaceId } from "../world/catalog.ts";
import { openToBeyond, type Placed, placeBeyond } from "../world/placements.ts";
import { PAVING, PREFAB, SURFACE, type BiomeId } from "../world/constants.ts";
import { box, painted, type Piece, type PrefabMaterials, type Skin } from "./prefab-pieces.ts";
import { tagLike, tagMaterial } from "../vehicle/material-class.ts";
import { type DarkAt, type LampHead, StreetLamps } from "../vehicle/street-lamps.ts";
import { MAT } from "../kernel/material-ids.ts";
import { LAMP_LIGHT_AT, makePrefabMaterials, prefabParts, raceTextures, TILE } from "./prefabs.ts";
import { dressGround, layBrick } from "./ground-relief.ts";
import { biomeLookup, wallGapLookup } from "../world/scenery.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { isOpenStyle, shopGroundOf } from "../world/openworld/facade-windows.ts";
import { storeysOfHeight } from "../world/openworld/interior-kinds.ts";
import { partyBuildingsOf } from "./building-sides.ts";
import { facadeDepth, facadeSkin, facadeTint, PASTELS, placedFacadeStyle, splitSideDoor } from "./facades.ts";
import { leafDepth } from "./nature-look.ts";
import { blankPoint, type Track } from "../world/track.ts";
import { sections } from "../world/track-sections.ts";
import { longestStraightBearing } from "../world/track-straight.ts";
import {
  applyMacro, applyMottle, BLACK, DEPTH_INSTANCED, DEPTH_INSTANCED_COLOR, type DrawKind, drawCell, GANTRY_BEAM, hash01, LIGHT_OFF, LIGHT_ON,
  LIGHT_RGB, Mesher, RED, RoadIndex, texClass,
} from "./track-mesh.ts";
import { buildGroundLayers, TerrainBatch } from "./track-ground.ts";
import { depthProxy, groundMaterial, groundMesh, levelOrder } from "../scenes/ground-stack.ts";
import { GROUND_LEVEL } from "../scenes/constants.ts";
import { addDecks, addTunnels, addWalls, pillarPieces } from "./track-structures.ts";
import { PropTumble } from "./prop-tumble.ts";
import { FoliagePoof } from "./foliage-poof.ts";
import { type CourseHydrants, hydrantWaterOf } from "./hydrant-water.ts";
import { foliageTint } from "./prefabs-foliage.ts";
import { PARKED_PAINTS } from "./prefabs-car.ts";
import { assetTint, disposeAssetMaterials, isAssetFamily } from "./scenery-assets-art.ts";
import { SCENERY_ASSETS } from "../world/scenery-assets/index.ts";
import { BACK_ROWS, courseTreeOf, isCourseTreeSkin, type CourseTree } from "../world/course-trees.ts";
import { isStreetTreeSkin, type StreetTree } from "../world/openworld/openworld-tree-style.ts";
import { PARK_LAMP } from "../world/openworld/openworld-park.ts";
import { treeOf } from "./street-trees.ts";
import { standCrowds } from "./stand-crowd.ts";
import { backdropMesh, disposeBackdrop, type Backdrop } from "./sky-backdrop.ts";
import { nukeFlash } from "./people.ts";
import { GroundsArt } from "./grounds-art.ts";
import { TrackDebug } from "./track-debug.ts";
import { StreetNameBlades } from "./street-name-blades.ts";

/**
 * The visible course: terrain (with a far skirt), road / runoff ribbons for the loop, shortcuts and
 * traffic routes, markings and kerbs, walls, bridge decks with pillars, tunnels, the start gantry and
 * every placed prop; the structures and props one mesh per draw cell (`drawCell`), so only the cells in view and in
 * the sun's shadow box draw. Heights come from `track.ground()` with the path's
 * own level as the layer hint, so a road under a bridge and the deck above it both sit right.
 */

type RaceMeshKind = "road" | "runoff" | "terrain" | "wall" | "marking" | "kerb" | "deck" | "pillar" | "tunnel" | "prop" | "water";
/** Street furniture whose sun shadow a phone does not draw: on its 512 map a hydrant, bench or bin shadow moves no pixel by more than 4/255 (measured at eight views, hours 13 and 17), and each kind is one shadow draw. Not the cafe set and the dumpster: their shade is metres across. */
const PHONE_NO_SHADOW: ReadonlySet<PrefabId> = new Set<PrefabId>([PREFAB.hydrant, PREFAB.bollard, PREFAB.litterBin, PREFAB.bench, PREFAB.bikeRack, PREFAB.newsBox, PREFAB.parkingMeter, PREFAB.cellarDoor]);

/** Junked shells' faded paint and rust (rust, oxide red, faded blue, cream, olive): the wreck's per-instance tint over its light grey. */
const WRECK_PAINTS = [0x8a4a2a, 0x8f2f25, 0x46637f, 0xc9b994, 0x4f6141];

/** `BACK_ROWS` on the tiers without the fine finish, which draw only the front row whole. */
const BACK_ROWS_PLAIN = 12;

/** Whether `p`'s middle lies in the box of `stand`. */
function standsIn(p: Placed, stand: Placed): boolean {
  const [dx, dz] = [p.x - stand.x, p.z - stand.z];
  const [sin, cos] = [detSin(stand.yaw), detCos(stand.yaw)];
  const [deep, , long] = PREFABS[stand.prefab].size;
  return 2 * Math.abs(dx * cos - dz * sin) < deep * stand.sx && 2 * Math.abs(dx * sin + dz * cos) < long * stand.sz;
}

/** The lamps among the course's props by their number, and among its drawn-only scenery by a number under 0, which no prop has. */
function lampHeadsOf(placed: readonly Placed[], drawn: readonly Placed[]): Map<number, LampHead> {
  const heads = new Map<number, LampHead>();
  for (const [props, numberOf] of [[placed, (at: number) => at], [drawn, (at: number) => -1 - at]] as const) {
    for (const [at, { prefab, x, y, z, sy }] of props.entries()) {
      const up = LAMP_LIGHT_AT[prefab];
      if (up !== undefined) heads.set(numberOf(at), { x, y: y + up * sy, z, size: sy });
    }
  }
  return heads;
}

type RaceMeshTag = { kind: RaceMeshKind; surface?: SurfaceId; prefab?: PrefabId };

export class TrackArt {
  readonly group = new THREE.Group();
  private readonly lamps: THREE.InstancedMesh;
  private readonly lampColour: number[] = [];
  private lights = -1;
  /** Scene-owned materials (lamp heads, light pools) that dispose() leaves alone. */
  private readonly shared: THREE.Material[] = [];
  /** `forDraw`: per source material, the material each draw kind uses (copies are disposed with the art). */
  private readonly byKind = new Map<THREE.Material, Partial<Record<DrawKind, THREE.Material>>>();
  /** The placed props drawn; the knocked ones where the dummies' world has them (`RagdollSystem.setCourse`). */
  readonly props: PropTumble;
  /** The scenery service's drawn-only props (sidewalks, ground cover, trees behind walls): no colliders, never knocked; thinned to the effects tier. */
  readonly scenery: PropTumble;
  readonly sceneryPlaced: readonly Placed[];
  /** What stands past the course (`placeBeyond`), null where none is drawn. */
  readonly beyond: PropTumble | null;
  /** The scenery biome at a world point (`biomeLookup`): the building facade styles pick by it. */
  readonly biome: (x: number, z: number) => BiomeId;
  /** The buildings with a neighbour against both sides: their side walls are drawn bare. */
  private party: ReadonlySet<Placed> = new Set();
  /** The bushes and flower beds a car drives through, puffed away (`FoliagePoof`). */
  readonly foliage: FoliagePoof;
  /** The water of the course's broken hydrants, null where none stands. */
  readonly hydrants: CourseHydrants | null;
  private readonly m4 = new THREE.Matrix4();
  private readonly col = new THREE.Color();
  private readonly stage: Pick<WorldStage, "look">;
  /** The picture on the course's sky (`environment.backdrop`), once built: at once unless it is a secret, which waits for `reveal`. */
  private backdrop: THREE.Mesh | null = null;
  private readonly backdropSpec: Backdrop | null;
  /** The running secret flash's stop (`reveal`), null when none runs. */
  private cancelFlash: (() => void) | null = null;
  /** `release` has run: the art no longer holds the stage's look. */
  private released = false;
  /** A guarded course's guards and VIP (`TrackJson.guards`), none on a course without. */
  readonly grounds: GroundsArt | null;
  /** The light of the course's street lamps; none on a phone, whose lamps have painted pools, or on a course without. */
  private readonly streetLamps: StreetLamps | null;
  /** The street names printed on the course's street signs' blades, none on a course without. */
  private readonly streetNames: StreetNameBlades | null;
  private readonly track: Track;
  /** The Debug views' "Track" overlay (node indices, checkpoint gates), built the first time it is switched on. */
  private debug: TrackDebug | null = null;
  private readonly phone: boolean;
  private readonly backRows: number;
  private readonly stands: readonly Placed[];
  private readonly wallGap: (x: number, z: number) => number;
  private readonly trees = new Map<Placed, StreetTree | CourseTree | null>();
  /** The scenery assets' materials (made as read), disposed with the art even where no mesh wears one. */
  private readonly assetMaterials: PrefabMaterials["assets"];

  /**
   * `stage` takes the course's own daylight while the art stands (its sun, hemisphere and fill; none: the default) and its sky colour. `fullAssetMaps`: the scenery assets wear
   * their full-size atlases (the finish tiers on a desktop, `reliefForTier`), else the half-size ones. `phone`: the street furniture of `PHONE_NO_SHADOW` casts none.
   * `drawsBeyond`: the streets, ground and props past the course (`environment.beyond`) are drawn.
   */
  constructor(track: Track, placed: readonly Placed[], stage: Pick<WorldStage, "look">, drawn: readonly Placed[], fullAssetMaps = false, phone = false, drawsBeyond = false) {
    this.phone = phone;
    this.backRows = fullAssetMaps ? BACK_ROWS : BACK_ROWS_PLAIN;
    this.stands = placed.filter((p) => p.prefab === PREFAB.grandstand);
    this.group.name = "track-art";
    this.track = track;
    this.stage = stage;
    stage.look(track.json.environment.light ?? null, track.json.environment.sky, longestStraightBearing(track.path));
    layRoadSnow(track.json.id);
    this.backdropSpec = track.json.environment.backdrop ?? null;
    if (this.backdropSpec && !this.backdropSpec.secret) this.standBackdrop(this.backdropSpec);
    const ground = track.ground();
    this.grounds = track.json.guards ? new GroundsArt(track.json.guards, ground, this.group) : null;
    const tex = raceTextures();
    const mats = makePrefabMaterials(tex, fullAssetMaps);
    this.assetMaterials = mats.assets;
    const paving = track.json.scenery?.paving === PAVING.brick ? mats.paving : null;
    if (paving instanceof THREE.MeshStandardMaterial) layBrick(paving);
    const streetsBeyond = drawsBeyond ? track.beyond : [];
    const paths = [...track.paths(), ...streetsBeyond];
    const index = new RoadIndex(paths);
    const secs = paths.map((p) => sections(p, 0));
    // Ground materials (one per mesh) also darken under the tyre-mark map.
    const textured = (sid: number, ribbon: boolean, wetShare: number, roadSnow: boolean) => {
      const t = texClass(sid);
      // A mud ribbon's ruts and puddles are drawn in the road's own frame (`addRibbons`); mud terrain reads the plain ground's.
      const mud = ribbon && SURFACE_IDS[sid] === SURFACE.mud;
      const mat = tagMaterial(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          map: mud ? tex.mud : t === "asphalt" ? tex.asphalt : t === "concrete" ? tex.concrete : tex.detail,
          color: mud ? tex.mudGain : t === "asphalt" ? tex.asphaltGain : t === "concrete" ? tex.concreteGain : tex.detailGain,
          roughness: mud ? 1 : t === "asphalt" ? 0.9 : 0.95,
          roughnessMap: mud ? tex.mudGloss : null,
          metalness: 0.02,
        }),
        SURFACES[SURFACE_IDS[sid]!].ribbon,
        wetShare,
      );
      applyMarkMap(mat, roadSnow);
      dressGround(mat, SURFACE_IDS[sid]!, mud ? TILE.mud : TILE[t]);
      return mat;
    };

    // Every ground mesh is drawn in its level's place in the one stack (`ground-stack.ts`).
    const sharedMarkMat = new Map<string, THREE.MeshStandardMaterial>();
    const layers = buildGroundLayers(track, ground, index, paths, secs, streetsBeyond);
    for (const layer of layers) {
      const wetShare = layer.isIndoors ? 0 : 1;
      if (layer.surface == null) {
        // Markings and kerbs: vertex colour only, one material per level, and one for a tunnel's.
        const worn = `${layer.level}${wetShare}`;
        let mat = sharedMarkMat.get(worn);
        if (!mat) {
          mat = groundMaterial(tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 }), MAT.PLASTIC, wetShare), layer.level);
          applyRoadSnow(mat);
          sharedMarkMat.set(worn, mat);
        }
        if (!layer.m.empty) this.add(groundMesh(layer.m.geometry(layer.smooth), mat, layer.level), { kind: layer.kind }, false);
        continue;
      }
      // On a race course the cars pack the snow on a road of dirt or stone as on asphalt: untouched, nobody could tell it from the land beside it.
      const roadSnow = layer.kind === "road" && layer.surface !== SURFACE.asphalt && track.json.id !== OPENWORLD_ID;
      const mat = textured(SURFACE_IDS.indexOf(layer.surface), !layer.chunks, wetShare, roadSnow);
      if (layer.chunks) applyMottle(mat);
      else applyMacro(mat);
      const mesh = layer.chunks ? new TerrainBatch(layer.m, layer.chunks, groundMaterial(mat, layer.level)) : groundMesh(layer.m.geometry(layer.smooth), mat, layer.level);
      // The chunked terrain is a batch, not a plain mesh: its place in the stack is set here.
      mesh.renderOrder = levelOrder(layer.level);
      this.add(mesh, { kind: layer.kind, surface: layer.surface }, false);
    }
    // The painted ribbons write no depth: their depth copy hides what a crest of road or run-off stands in front of.
    this.group.add(depthProxy(layers));

    const walls = new Mesher(MAT.TRACK_WALL);
    const decks = new Mesher(MAT.DECK_CONCRETE);
    const tunnels = new Mesher(MAT.TUNNEL_SHELL);
    const tunnelLights = new Mesher();
    const pillars: Piece[] = [];
    for (const [i, p] of paths.entries()) {
      if (p.wallL.includes(1) || p.wallR.includes(1)) addWalls(walls, p, ground, track.json.road.wallHeight);
      if (p.deck.includes(1)) {
        addDecks(decks, p, secs[i]!);
        pillars.push(...pillarPieces(p, secs[i]!, ground, index));
      }
      if (p.tunnel.includes(1)) addTunnels(tunnels, tunnelLights, p, secs[i]!, ground);
    }
    for (const g of walls.cellGeometries()) this.add(new THREE.Mesh(g, mats.concrete), { kind: "wall" }, true);
    for (const g of decks.cellGeometries()) this.add(new THREE.Mesh(g, mats.concrete), { kind: "deck" }, true);
    for (const cell of pillarCells(pillars)) this.add(new THREE.Mesh(painted(cell), mats.concrete), { kind: "pillar" }, true);
    for (const g of tunnels.cellGeometries()) this.add(new THREE.Mesh(g, mats.concrete), { kind: "tunnel" }, true);
    if (!tunnelLights.empty) {
      const glow = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      for (const g of tunnelLights.cellGeometries()) this.add(new THREE.Mesh(g, glow), { kind: "tunnel" }, false);
    }

    // Start gantry, built in the line's frame: x = lateral (+ left), y up from the road, z forward.
    const pt = track.pointAt(0, blankPoint());
    const p = track.path;
    const roadY = ground.heightAt(pt.x, pt.z, pt.y);
    const frame = new THREE.Matrix4().makeRotationY(detAtan2(pt.tx, pt.tz)).setPosition(pt.x, roadY, pt.z);
    const latL = pt.half + p.runL[0]! + 1.2;
    const latR = -(pt.half + p.runR[0]! + 1.2);
    const pieces: Piece[] = [];
    const pylon = prefabParts("gantry", mats)[0]!.geometry;
    for (const lat of [latL, latR]) {
      const foot = ground.heightAt(pt.x + pt.tz * lat, pt.z - pt.tx * lat, pt.y) - roadY;
      pieces.push([pylon.clone().scale(1, (GANTRY_BEAM - 0.4 - foot) / 6, 1).translate(lat, foot, 0), 0xc8cbd0, MAT.GANTRY_LATTICE]);
    }
    pylon.dispose();
    pieces.push([box(latL - latR + 1, 0.8, 0.9, (latL + latR) / 2, GANTRY_BEAM, 0), 0x2a2c32, MAT.GANTRY_STEEL]);
    pieces.push([box(latL - latR + 1, 0.12, 0.92, (latL + latR) / 2, GANTRY_BEAM + 0.46, 0), RED, MAT.GANTRY_STEEL]);
    const panelX = [pt.half * 0.45, -pt.half * 0.45];
    for (const x of panelX) pieces.push([box(3.3, 1.3, 0.3, x, GANTRY_BEAM - 1.05, 0), BLACK, MAT.SIGNAL_HOUSING]);
    this.add(new THREE.Mesh(painted(pieces).applyMatrix4(frame), mats.plain), { kind: "prop", prefab: PREFAB.gantry }, true);

    const disc = new THREE.CircleGeometry(0.42, 20).rotateY(Math.PI);
    this.lamps = new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ toneMapped: false }), panelX.length * 3);
    let i = 0;
    for (const x of panelX) {
      for (let c = 0; c < 3; c++) {
        // Seen from the grid (looking +z), local +x is on the left: red left, green right.
        this.m4.makeTranslation(x + 1.05 - c * 1.05, GANTRY_BEAM - 1.05, -0.17).premultiply(frame);
        this.lamps.setMatrixAt(i, this.m4);
        this.lampColour.push(c);
        i++;
      }
    }
    this.add(this.lamps, { kind: "prop", prefab: PREFAB.gantry }, false);
    this.setLights(0);

    // Props: one InstancedMesh per prefab part (the course's lamp heads and pools are the scene's materials).
    this.biome = biomeLookup(track);
    this.wallGap = wallGapLookup(track);
    const standingBeyond = drawsBeyond ? placeBeyond(track) : [];
    this.party = partyBuildingsOf([...placed, ...standingBeyond]);
    this.props = this.tumble(placed, mats);
    if (!phone) for (const crowd of standCrowds(placed, mats.plain)) this.add(crowd, { kind: "prop", prefab: PREFAB.grandstand }, false);
    this.streetNames = StreetNameBlades.of(placed);
    if (this.streetNames !== null) this.add(this.streetNames.mesh, { kind: "prop", prefab: PREFAB.streetSign }, false);
    const names = this.streetNames;
    if (names !== null) this.props.followers.push((index, by) => names.move(index, by));
    this.hydrants = hydrantWaterOf(placed, mats.plain);
    const water = this.hydrants;
    if (water !== null) {
      for (const mesh of [water.stubs, water.puddles.mesh, water.spray.mesh]) this.add(mesh, { kind: "water" }, false);
      this.props.followers.push((index, _by, broken) => water.follow(index, broken));
    }
    const heads = lampHeadsOf(placed, drawn);
    this.streetLamps = phone || heads.size === 0 ? null : new StreetLamps(heads);
    const lit = this.streetLamps;
    if (lit !== null) this.props.followers.push((index, _by, broken) => lit.follow(index, broken));
    this.beyond = standingBeyond.length > 0 ? this.tumble(standingBeyond, mats) : null;
    this.sceneryPlaced = drawsBeyond ? openToBeyond(track, drawn) : drawn;
    this.scenery = this.tumble(this.sceneryPlaced, mats);
    this.foliage = new FoliagePoof(this.sceneryPlaced, this.scenery, mats.plain);
    this.add(this.foliage.leaves, { kind: "prop", prefab: PREFAB.bush }, false);
  }

  private tumble(placed: readonly Placed[], mats: PrefabMaterials): PropTumble {
    return new PropTumble(
      placed,
      mats,
      (mesh, id, shared, cast) => {
        if (shared) this.shared.push(shared);
        // Their light falls on everything about them (`StreetLamps`), the ground too.
        if (shared === lampPool && !this.phone && LAMP_LIGHT_AT[id] !== undefined) return;
        // Lamp heads and light pools neither cast shadows nor need to; nor do the parts that say so (ground cover, paving).
        this.add(mesh, { kind: "prop", prefab: id }, !shared && cast && !(this.phone && PHONE_NO_SHADOW.has(id)));
        // Paint and paving draw at the decal level of the ground stack, after the roads.
        if (GROUND_PAINT_PREFABS.has(id)) mesh.renderOrder = levelOrder(GROUND_LEVEL.decal);
      },
      (id, i, out, skin) => this.tint(id, i, out, skin),
      (p) => this.skinOf(p),
      (p) => this.treeAt(p),
    );
  }

  /** The tree `p` is drawn as: the street tree its `style` names, else the course's own (`scenery.trees`, or its ground's), the back rows' and every one on a phone in its few-triangle form; null for any other prop. */
  private treeAt(p: Placed): StreetTree | CourseTree | null {
    if (p.prefab !== PREFAB.tree) return null;
    let tree = this.trees.get(p);
    if (tree === undefined) {
      const far = this.phone || p.far === true || p.wood === true || this.wallGap(p.x, p.z) > this.backRows;
      tree = treeOf(p) ?? courseTreeOf(p, this.track.json.scenery?.trees, this.biome(p.x, p.z), far);
      // The seeded scatter stands a few in a grandstand; they keep their index and collider, so they are drawn at no size.
      if (tree !== null && this.stands.some((stand) => standsIn(p, stand))) tree = { ...tree, scale: 0 };
      this.trees.set(p, tree);
    }
    return tree;
  }

  /** A placement's skin: a scenery asset's family, a tree's kind (`treeAt`), a park's lamp, else a building's facade style. */
  private skinOf(p: Placed): Skin {
    if (p.asset !== undefined) return SCENERY_ASSETS[p.asset]!.family;
    if (p.prefab === PREFAB.tree) return this.treeAt(p)?.skin ?? null;
    if (p.prefab === PREFAB.acornLamp) return p.style === PARK_LAMP ? PARK_LAMP : null;
    const height = p.sy * PREFABS[p.prefab].size[1];
    const named = p.style === undefined ? null : splitSideDoor(p.style);
    const style = placedFacadeStyle(p.prefab, named?.style, p.x, p.z, this.biome(p.x, p.z), Math.max(p.sx, p.sz) * PREFABS[p.prefab].size[0], height);
    if (style !== null && isOpenStyle(style)) return facadeSkin(style, storeysOfHeight(height, shopGroundOf(style)), this.party.has(p), named?.sideDoor === true);
    return style !== null && named?.sideDoor === true ? facadeSkin(style, storeysOfHeight(height, false), false, true) : style;
  }

  /** The Konami code on a course with a secret sky picture: a slow flash over `over`, and at its height (the white-out) the picture is painted and stands. */
  reveal(over: Pick<HTMLElement, "appendChild">): void {
    const spec = this.backdropSpec;
    if (!spec) return;
    this.cancelFlash = nukeFlash(over, () => this.standBackdrop(spec));
  }

  /** The secret sky picture back out of sight (and any flash still running gone), as before the code: a secret picture's canvas and texture are freed, painted again by the next `reveal`. */
  resetSecret(): void {
    this.cancelFlash?.();
    this.cancelFlash = null;
    if (this.backdropSpec?.secret) this.dropBackdrop();
  }

  /** The picture's mesh built (its canvas painted) on first need and added to the art. */
  private standBackdrop(spec: Backdrop): void {
    if (this.backdrop) return;
    this.backdrop = backdropMesh(spec);
    this.group.add(this.backdrop);
  }

  private dropBackdrop(): void {
    if (!this.backdrop) return;
    disposeBackdrop(this.backdrop);
    this.backdrop.removeFromParent();
    this.backdrop = null;
  }

  /** Start gantry: 0 off, 1 red, 2 yellow, 3 green. Cheap to call every frame (no-op when unchanged). */
  setLights(l: 0 | 1 | 2 | 3): void {
    if (l === this.lights) return;
    this.lights = l;
    for (let i = 0; i < this.lampColour.length; i++) {
      const c = this.lampColour[i]!;
      const k = c === l - 1 ? LIGHT_ON : LIGHT_OFF;
      const rgb = LIGHT_RGB[c]!;
      this.lamps.setColorAt(i, this.col.setRGB(rgb[0] * k, rgb[1] * k, rgb[2] * k, THREE.LinearSRGBColorSpace));
    }
    this.lamps.instanceColor!.needsUpdate = true;
  }

  /** The lamps where `isDark` says so are out, until told again. */
  darken(isDark: DarkAt): void {
    this.props.darken(isDark);
    this.streetLamps?.darken(isDark);
  }

  setTrackDebug(on: boolean): void {
    if (on && !this.debug) {
      this.debug = new TrackDebug(this.track);
      this.group.add(this.debug.group);
    }
    if (this.debug) this.debug.group.visible = on;
  }

  /** The art lets go of the stage: its flash stops and the stage takes the default day's look back. A disposal that waits (WebGPU, out a compile) releases when the art leaves, so it cannot recolour a stage the next course has lit since. */
  release(): void {
    if (this.released) return;
    this.released = true;
    this.cancelFlash?.();
    this.streetLamps?.dispose();
    this.stage.look(null);
  }

  dispose(): void {
    this.release();
    this.grounds?.dispose();
    this.debug?.dispose();
    this.streetNames?.dispose();
    this.hydrants?.dispose();
    this.dropBackdrop();
    disposeAssetMaterials(this.assetMaterials);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      geos.add(o.geometry as THREE.BufferGeometry);
      mats.add(o.material as THREE.Material);
      if (o instanceof THREE.InstancedMesh || o instanceof THREE.BatchedMesh) o.dispose();
    });
    for (const g of geos) g.dispose();
    for (const m of mats) if (!this.shared.includes(m)) m.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }

  /** Add a tagged mesh: everything receives shadows; `cast` for solid things above the ground. */
  private add(mesh: THREE.Mesh, tag: RaceMeshTag, cast: boolean): void {
    mesh.name = tag.prefab ? `${tag.kind}:${tag.prefab}` : tag.surface ? `${tag.kind}:${tag.surface}` : tag.kind;
    mesh.userData.race = tag;
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    if (!Array.isArray(mesh.material)) mesh.material = this.forDraw(mesh.material, mesh);
    if (cast && mesh instanceof THREE.InstancedMesh) mesh.customDepthMaterial = facadeDepth(mesh.material as THREE.Material) ?? leafDepth(mesh.material as THREE.Material) ?? (mesh.instanceColor ? DEPTH_INSTANCED_COLOR : DEPTH_INSTANCED);
    // At the scene root with an identity transform (the art's cells, props, ground and gantry are built in world space; only instance matrices move): three need not compose or multiply its matrices every frame.
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    this.group.add(mesh);
    if (cast && mesh instanceof THREE.InstancedMesh && mesh.frustumCulled && mesh.count >= PROXY_MIN_INSTANCES) this.group.add(new ShadowProxy(mesh).mesh);
  }

  /**
   * One material per draw kind (plain, instanced, instanced with colours), and the same for the shadow depth
   * material (above): when one material draws more than one kind, three reselects its program (`getProgram`,
   * an allocation) at every switch, 4–5 times a frame on a course. A copy links no new program.
   */
  private forDraw(m: THREE.Material, mesh: THREE.Mesh): THREE.Material {
    const kind: DrawKind = mesh instanceof THREE.InstancedMesh ? (mesh.instanceColor ? "instancedColour" : "instanced") : "plain";
    let copies = this.byKind.get(m);
    if (!copies) {
      copies = { [kind]: m };
      this.byKind.set(m, copies);
    }
    return (copies[kind] ??= tagLike(m.clone(), m));
  }

  /** Per-instance tint for natural / building / sprite variety (deterministic by placement index); false = none. */
  private tint(id: PrefabId, i: number, out: THREE.Color, style: Skin): boolean {
    if (isAssetFamily(style)) {
      assetTint(i, out);
      return true;
    }
    const h = hash01(i, 11);
    const h2 = hash01(i, 12);
    if (id === PREFAB.tree || id === PREFAB.palm) {
      const k = 0.8 + 0.35 * h;
      out.setRGB(k * (1 + 0.24 * (h2 - 0.5)), k, k * (1 - 0.2 * (h2 - 0.5)), THREE.LinearSRGBColorSpace);
      return true;
    }
    if (id === PREFAB.rock) {
      const k = 0.8 + 0.3 * h;
      out.setRGB(k * (1 + 0.14 * (h2 - 0.5)), k, k * (1 - 0.12 * (h2 - 0.5)), THREE.LinearSRGBColorSpace);
      return true;
    }
    if (style && !isStreetTreeSkin(style) && !isCourseTreeSkin(style) && style !== PARK_LAMP) {
      facadeTint(style, h, out);
      return true;
    }
    if (id === PREFAB.wall) {
      out.setHex(PASTELS[Math.floor(h * PASTELS.length)]!);
      return true;
    }
    if (id === PREFAB.wreck) {
      out.setHex(WRECK_PAINTS[Math.floor(h * WRECK_PAINTS.length)]!);
      return true;
    }
    if (PARKED_PREFABS.has(id)) {
      out.setHex(PARKED_PAINTS[Math.floor(h * PARKED_PAINTS.length)]!);
      return true;
    }
    return foliageTint(id, i, out);
  }
}

function pillarCells(pieces: readonly Piece[]): Piece[][] {
  const byCell = new Map<number, Piece[]>();
  for (const piece of pieces) {
    piece[0].computeBoundingSphere();
    const { x, z } = piece[0].boundingSphere!.center;
    const key = drawCell(x, z);
    let cell = byCell.get(key);
    if (!cell) byCell.set(key, (cell = []));
    cell.push(piece);
  }
  return [...byCell.values()];
}
