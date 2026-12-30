import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, DOG_COAT } from "../ai/civilians/civilian-crowd-constants.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { once } from "../kernel/scalar.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { MAX_STOREYS, MIN_STOREYS } from "../world/openworld/interior-kinds.ts";
import { PARK_LAMP } from "../world/openworld/openworld-park.ts";
import { PARK_KINDS, SKIN_PREFIX, STREET_KINDS } from "../world/openworld/openworld-tree-style.ts";
import type { Placed } from "../world/placements.ts";
import { INSTANCE_FLOATS } from "./animal-figure.ts";
import { FACADE_OPEN_AT, FACADE_OPEN_SLOT_FLOATS } from "./facades.ts";
import type { PrefabMaterials } from "./prefab-pieces.ts";
import { makePrefabMaterials, prefabParts, raceTextures } from "./prefabs.ts";
import { SHOWCASE_GALLERY, ShowcaseArt } from "./showcase-art.ts";
import { showcaseBounds, showcaseFar } from "./showcase-far.ts";
import { galleryStyleOf } from "./showcase-gallery-rows.ts";
import { GUN_MODEL_IDS } from "./weapon-models.ts";

/** The far block's rows: what the open world and the landmark courses draw, past the gallery, each on ground of its own. */

const FRAME = 1 / FRAME_HZ;
/** Boxes that share a wall (a terrace's houses) meet within this (m): no overlap. */
const SHARED_WALL = 1e-6;
/** A drawn thing may reach this far (m) past the ground its row gave it: a rounding of its plan. */
const DRAWN_SLACK = 0.02;
/** The looks the crowd's rows stand in: a resident's four attires and the foot cop, a man's and a woman's. */
const CROWD_LOOKS = 10;
/** An animal's posture share past this is sat, or lain. */
const SETTLED = 0.9;
/** The index of the sit and the lie share among an animal instance's pose floats. */
const SIT_AT = 2;
const LIE_AT = 3;
/** Seconds for a door to swing, a budgeted room to be built and its windows to open. */
const STREAM_SECONDS = 3;
/** How far (m) before a door the eye stands to look in, and how near it is at the door. */
const LOOKING_IN = 6;
const AT_THE_DOOR = 0.5;

type Box = { id: string; x0: number; x1: number; z0: number; z1: number };

const far = showcaseFar();
const farBoxes: Box[] = far.placed.map((p, at) => ({ id: p.prefab, x0: p.x - far.boxes[at]!.width / 2, x1: p.x + far.boxes[at]!.width / 2, z0: p.z - far.boxes[at]!.depth / 2, z1: p.z + far.boxes[at]!.depth / 2 }));
const shells = far.placed.filter((p) => p.prefab === PREFAB.buildingShell);
/** The set, built once for the file. */
const art = once(() => {
  stubBrowser();
  return new ShowcaseArt();
});

const apart = (a: Box, b: Box): boolean => a.x1 <= b.x0 + SHARED_WALL || b.x1 <= a.x0 + SHARED_WALL || a.z1 <= b.z0 || b.z1 <= a.z0;

/** Names of the pairs of boxes that cross. */
function crossingPairs(boxes: readonly Box[]): string[] {
  const crossing: string[] = [];
  for (const [at, a] of boxes.entries()) for (const b of boxes.slice(at + 1)) if (!apart(a, b)) crossing.push(`${a.id} / ${b.id}`);
  return crossing;
}

/** How far (m) placement `p` as drawn reaches past `box` in plan (negative: inside it). */
function drawnPast(p: Placed, box: Box, mats: PrefabMaterials): number {
  const drawn = new THREE.Box3();
  for (const part of prefabParts(p.prefab, mats, galleryStyleOf(p))) {
    part.geometry.computeBoundingBox();
    drawn.union(part.geometry.boundingBox!);
  }
  drawn.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.yaw), new THREE.Vector3(p.sx, p.sy, p.sz)));
  return Math.max(drawn.max.x - box.x1, box.x0 - drawn.min.x, drawn.max.z - box.z1, box.z0 - drawn.min.z);
}

/** The eye stands at (x, z) for `seconds`. */
function standEye(x: number, z: number, seconds: number): void {
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) art().far.frame(x, z, FRAME);
}

const openedFacades = (): number => FACADE_OPEN_AT.value.filter((openness, at) => at % FACADE_OPEN_SLOT_FLOATS === 2 && openness > 0).length;

describe("given the showcase's far block", () => {
  it("when its street trees are listed, then each street kind and each park kind stands once, and the street's acorn lamp and the park's both stand", () => {
    const trees = far.placed.filter((p) => p.prefab === PREFAB.tree).map((p) => p.style);
    for (const kind of [...STREET_KINDS, ...PARK_KINDS]) expect(trees.filter((style) => style === `${SKIN_PREFIX}:${kind}`).length, `${kind} trees`).toBe(1);
    const lamps = far.placed.filter((p) => p.prefab === PREFAB.acornLamp).map((p) => p.style ?? "street");
    expect(lamps.join(), "acorn lamps").toBe(`street,${PARK_LAMP}`);
  });

  it("when its footprints are compared, then none crosses another and every one lies past the gallery's last row", () => {
    const galleryEnd = Math.max(...SHOWCASE_GALLERY.map((p) => p.z + Math.max(p.sx * PREFABS[p.prefab].size[0], p.sz * PREFABS[p.prefab].size[2]) / 2));
    expect(farBoxes.length, "footprints compared").toBeGreaterThan(50);
    expect(crossingPairs(farBoxes).slice(0, 3).join(", "), "crossing pairs").toBe("");
    expect(Math.min(...farBoxes.map((box) => box.z0)), "the far block's near edge (z, m)").toBeGreaterThan(galleryEnd);
  });

  it("when each placement is drawn, then nothing of it reaches past the ground its row gave it: a canopy, a lamp's pool of light and a stair stand clear of their neighbours", () => {
    stubBrowser();
    const mats = makePrefabMaterials(raceTextures(), true);
    for (const [at, p] of far.placed.entries()) expect(drawnPast(p, farBoxes[at]!, mats), `${p.prefab} ${p.style ?? ""} drawn past its ground (m)`).toBeLessThanOrEqual(DRAWN_SLACK);
  });

  it("when the set's footprint is read, then it runs from behind the car rows to the far block's last edge, so the free eye can fly to every row", () => {
    const bounds = showcaseBounds();
    expect(bounds.maxZ, "the far edge (z, m)").toBeGreaterThanOrEqual(Math.max(...farBoxes.map((box) => box.z1)));
    expect(bounds.minZ, "the near edge (z, m): behind the stripped cars at -23").toBeLessThan(-23);
    expect(bounds.minX, "the left edge (x, m)").toBeLessThanOrEqual(Math.min(...farBoxes.map((box) => box.x0)));
    expect(bounds.maxX, "the right edge (x, m)").toBeGreaterThanOrEqual(Math.max(...farBoxes.map((box) => box.x1)));
  });
});

describe("given the far block's enterable buildings", () => {
  it("when they are listed, then every kind of interior has one, a rowhome stands at every storey count, and each is a drawn shell standing on its own place", () => {
    for (const kind of ["rowhome", "coffee", "bar", "office", "store"]) expect(far.places.filter((place) => place.interior === kind).length, `${kind} interiors`).toBeGreaterThanOrEqual(1);
    for (let storeys = MIN_STOREYS; storeys <= MAX_STOREYS; storeys++) expect(far.places.filter((place) => place.interior === "rowhome" && place.storeys === storeys).length, `rowhomes of ${storeys} storeys`).toBeGreaterThanOrEqual(1);
    expect(shells.length, "drawn shells").toBe(far.places.length);
    for (const [at, place] of far.places.entries()) expect(`${shells[at]!.x} ${shells[at]!.z} ${shells[at]!.yaw}`, `${place.name}'s shell`).toBe(`${place.x} ${place.z} ${place.yaw}`);
  });

  it("when the terrace's middle house is read, then a house stands wall to wall against each of its sides, its side walls are drawn blank and none of its windows opens on them", () => {
    const blank = shells.filter((shell) => String(galleryStyleOf(shell)).endsWith("!"));
    expect(blank.length, "houses drawn with party walls").toBe(1);
    const middle = blank[0]!;
    const place = far.places[shells.indexOf(middle)]!;
    const besides = shells.filter((shell) => shell.z === middle.z && Math.abs(Math.abs(shell.x - middle.x) - place.width) < SHARED_WALL);
    expect(besides.length, "houses a lot's width to either side").toBe(2);
    expect(place.openSides, "its open sides").toBe(0);
  });
});

describe("given the showcase's set built", () => {
  it("when the rowhomes' kit is drawn, then every piece of it stands on some house: a bay of each height, stoops, railings, both door surrounds, cornices, roofs, condensers, decks, shutters, air-conditioners and window boxes", () => {
    const kit = art().far["kit"].group.children as THREE.InstancedMesh[];
    expect(kit.length, "kinds of kit piece").toBeGreaterThanOrEqual(MAX_STOREYS - MIN_STOREYS + 12);
    for (const mesh of kit) expect(mesh.count, mesh.name).toBeGreaterThan(0);
  });

  it("when the crowd's rows are drawn, then each look stands as a near body, as the coarser street body and as a far figure", () => {
    const [near, street, figures] = art().far["crowds"];
    expect(near!.dummies.map((mesh) => mesh.count).join(), "near bodies").toBe(`${CROWD_LOOKS}`);
    expect(street!.dummies.map((mesh) => mesh.count).join(), "street bodies").toBe(`${CROWD_LOOKS}`);
    expect(street!.dummies[0]!.geometry.index!.count, "the street body's triangle corners").toBeLessThan(near!.dummies[0]!.geometry.index!.count);
    expect(figures!.figures.count, "far figures").toBe(CROWD_LOOKS);
  });

  it("when the animals' row is drawn, then every coat of cat and of dog walks, and one of each sits and one lies", () => {
    const cases = [
      { species: SPECIES.cat, name: "cats", coats: Object.keys(CAT_COAT).length },
      { species: SPECIES.dog, name: "dogs", coats: Object.keys(DOG_COAT).length },
    ];
    for (const { species, name, coats } of cases) {
      const figures = art().far["animals"].figuresOf(species);
      const shares = (at: number): number[] => Array.from({ length: figures.mesh.count }, (_, instance) => figures.poses[instance * INSTANCE_FLOATS + at]!);
      expect(figures.mesh.count, `${name} drawn`).toBe(coats + 2);
      expect(shares(SIT_AT).filter((share) => share > SETTLED).length, `${name} sitting`).toBe(1);
      expect(shares(LIE_AT).filter((share) => share > SETTLED).length, `${name} lying`).toBe(1);
    }
  });

  it("when the arms are drawn, then two guards stand with their pistols out, each gun a player holds hangs beside them, the street sign's blades carry their names and a block's eight signal heads stand", () => {
    expect(art().far["armed"]["mesh"].count, "armed guards").toBe(2);
    expect(art().far["guns"].map((gun) => gun.name).join(), "guns").toBe(GUN_MODEL_IDS.map((id) => `gun-${id}`).join());
    expect(art().far["streetNames"] === null, "no street names").toBe(false);
    expect(art().far["signals"].heads, "signal heads").toBe(8);
  });
});

describe("given the far block's rooms, the free eye far from all of them", () => {
  it("when the eye comes before a lone rowhome, then that row's street doors stand open and its rooms are built and furnished; the terrace's door opens only once the eye is at it", () => {
    const interiors = art().far["interiors"];
    const home = far.heldOpen[0]!;
    const terraced = far.places[far.heldOpen.length + 1]!;
    expect(`${interiors.stats().shells} ${interiors.stats().details} ${interiors.openDoors()}`, "rooms built and doors open before the eye comes").toBe("0 0 0");
    standEye(home.doorX, home.doorZ - LOOKING_IN, STREAM_SECONDS);
    expect(interiors.openDoors(), "street doors standing open").toBe(far.heldOpen.length);
    expect(interiors.stats().details, "homes furnished").toBeGreaterThanOrEqual(1);
    standEye(terraced.doorX, terraced.doorZ - AT_THE_DOOR, STREAM_SECONDS);
    expect(interiors.openDoors(), "doors open with the eye at the terrace's").toBe(far.heldOpen.length + 1);
  });

  it("when the eye stands before a business, then its windows open onto its room, and when another scene is entered, then no facade is left opened for it", () => {
    const shop = far.places[far.places.length - 1]!;
    standEye(shop.doorX, shop.doorZ - LOOKING_IN, STREAM_SECONDS);
    expect(openedFacades(), "facades opened onto a built room").toBeGreaterThanOrEqual(1);
    art().far.leave();
    expect(openedFacades(), "facades opened after leaving").toBe(0);
  });
});
