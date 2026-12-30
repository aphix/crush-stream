import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { PLACE_NAMES } from "../ai/civilians/civilian-cast.ts";
import { SIGN_SPOTS, SIGNS } from "../ai/civilians/resident-spine.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { PREFAB } from "../world/constants.ts";
import { FURNISHING, lookKind, type Furnishing, type InteriorPlan } from "../world/openworld/interior-kinds.ts";
import { interiorSolids, interiorSpots, planInterior, planKey, type InteriorSolid } from "../world/openworld/interior-plan.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { rangeSiteOf } from "../world/openworld/roof-range.ts";
import { citySeats, SEAT } from "../world/openworld/street-seats.ts";
import { AISLE_STRIDE, ROOF_SPOT_STRIDE, SEAT_STRIDE, type Place } from "../world/openworld/walk-graph.ts";
import { placeProps } from "../world/placements.ts";
import { Track } from "../world/track.ts";
import { buildSignShape } from "./feed-signs/feed-sign-shapes.ts";
import { signStands } from "./feed-signs/feed-sign-stands.ts";
import { buildShell, detailSteps } from "./interiors/interior-build.ts";
import { furnishingParts } from "./interiors/interior-kit.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { restFits } from "./dummy-fit.ts";
import { figureAs, posedOf, STOOP_SEAT_ROOT, stoopUnderSitter } from "./dummy-posed.test-util.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import type { Skin } from "./prefab-pieces.ts";
import { prefabParts } from "./prefabs.ts";
import { RoofWorks } from "./roof-works.ts";
import { metAt, soupOf } from "./seat-fit.test-util.ts";

const lots = layOutLots();
const map = buildOpenWorldMap(lots);
const placed = placeProps(new Track(openWorldCourse(lots)));
const stands = signStands(map.places, placed);
const SPOT_IDS = Object.keys(SIGN_SPOTS) as (keyof typeof SIGN_SPOTS)[];
const signs = (Object.keys(SIGNS) as (keyof typeof SIGNS)[]).flatMap((id) => (id === "none" ? [] : [{ id, spot: SPOT_IDS[SIGNS[id].spot]!, pieces: buildSignShape(id).pieces.map(([geometry]) => geometry) }]));

const rows = citySeats(placed, map.places);
const all = Array.from({ length: rows.length / SEAT.FLOATS }, (_, row) => rows.subarray(row * SEAT.FLOATS, (row + 1) * SEAT.FLOATS));
const seatOf = (row: Float64Array) => ({ x: row[SEAT.hipX]!, z: row[SEAT.hipZ]!, yaw: row[SEAT.yaw]!, top: row[SEAT.top]!, floor: row[SEAT.floor]! });
/** Whether a row of the player's is for the seat at (x, z) with its top at `top`. */
const isRowed = (x: number, z: number, top: number): boolean => all.some((row) => Math.abs(row[SEAT.hipX]! - x) < 0.01 && Math.abs(row[SEAT.hipZ]! - z) < 0.01 && Math.abs(row[SEAT.top]! - top) < 0.01);

/** What of him may touch the chair he sits on: his shins and his feet hang before it. */
const RESTS: Record<string, true> = { torso: true, arm: true, forearm: true, thigh: true };
const said = (what: string, met: ReturnType<typeof metAt>): string[] => met.map(({ by, part, deep }) => `${what}: ${part} ${(100 * deep).toFixed(1)} cm into ${by}`);
/** The signs that come up at `place` on the spots `isSpot` names, as things in the world. */
const signsAt = (place: number, isSpot: (spot: string) => boolean) => {
  const stand = stands[place];
  if (stand == null) return [];
  const turned = new THREE.Matrix4().makeRotationY(stand.yaw).setPosition(stand.x, 0, stand.z);
  return signs.flatMap(({ id, spot, pieces }) => {
    const at = stand.spots[spot];
    return at === undefined || !isSpot(spot) ? [] : [soupOf(id, pieces, turned.clone().multiply(new THREE.Matrix4().makeTranslation(...at)))];
  });
};

/** One place of every plan the city has. */
const planned = [...new Map(map.places.flatMap((place, index) => (index >= lots.backdropStart || place.interior === undefined ? [] : [[planKey(place), { place, plan: planInterior(place) }] as const]))).values()];

/** The turn about the vertical of a furnishing that faces each way, as the rooms are drawn. */
const FACING_ANGLE = [0, -Math.PI / 2, Math.PI, Math.PI / 2] as const;

/** A room as it is drawn, in the world: its walls, floors and stairs, and each furnishing apart with the floor it is on. */
function drawnRoom(place: Place, plan: InteriorPlan) {
  const toWorld = new THREE.Matrix4().makeRotationY(place.yaw).setPosition(place.x, 0, place.z);
  const steps = detailSteps({ ...plan, furnishings: [] });
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  const shell = soupOf("the room", [...buildShell(plan).solid, ...step.value.solid].map(([geometry]) => geometry), toWorld);
  const pieceOf = (piece: Furnishing, index: number) => {
    const parts = furnishingParts(piece, lookKind(plan.kind, piece.level));
    const at = new THREE.Matrix4().makeRotationY(FACING_ANGLE[piece.facing]).setPosition(plan.depth / 2 - piece.deep, plan.floors[piece.level]! + piece.lift, piece.across);
    return { ...soupOf(`${piece.kind} ${index}`, [...parts.solid, ...parts.glow].map(([geometry]) => geometry), toWorld.clone().multiply(at)), level: piece.level };
  };
  return { shell, pieces: plan.furnishings.map(pieceOf) };
}

describe("given every room of the city as it is drawn, a grown-up of the widest build on each seat", () => {
  // mutation: sed -i 's/seatHeight: 0.44, seatAhead: 0.28 }/seatHeight: 0.44, seatAhead: 0 }/' src/game/world/openworld/interior-kinds.ts
  it("when he sits there with somebody on every other seat, then nothing drawn goes into him: no wall, table, counter, shelf or neighbour, and his shins hang before his own chair", () => {
    const wrong: string[] = [];
    let sat = 0;
    for (const { place, plan } of planned) {
      const { shell, pieces } = drawnRoom(place, plan);
      const { seats, stoopSeats } = interiorSpots(place, plan);
      const owners = plan.furnishings.flatMap((piece, index) => Array.from({ length: FURNISHING[piece.kind].seats }, () => ({ level: piece.level, own: `${piece.kind} ${index}` })));
      const sitters = owners.map((owner, index) => {
        const at = (index + stoopSeats) * SEAT_STRIDE;
        return { ...owner, x: seats[at]!, z: seats[at + 1]!, yaw: seats[at + 2]!, top: seats[at + 3]!, floor: plan.floors[owner.level]! };
      });
      for (const sitter of sitters) {
        sat++;
        const beside = sitters.filter((other) => other !== sitter && other.level === sitter.level && hypot2(other.x - sitter.x, other.z - sitter.z) < 2);
        const met = metAt(sitter, [shell, ...pieces.filter(({ level }) => level === sitter.level)], beside, (by, part) => by === sitter.own && RESTS[part] === true);
        wrong.push(...said(`${place.name}, ${sitter.own}`, met));
      }
    }
    expect(sat, "seats sat on, a plan once").toBeGreaterThan(500);
    expect(wrong.slice(0, 5).join("; "), `${wrong.length} meetings`).toBe("");
  });
});

describe("given every roof with its hatch open, its two chairs and whatever comes up on a roof", () => {
  const works = new RoofWorks(map, 1);
  const hatches = map.ways!.filter((way) => way.foot > 0);
  const golf = rangeSiteOf(map.places, map.roofs!.map(({ roof }) => roof))!;

  /** What is built on roof `roof`, each box a thing with its middle. */
  const builtOn = (roof: number) =>
    Array.from({ length: works["first"][roof + 1]! - works["first"][roof]! }, (_, at) => {
      const [x, y, z, sx, sy, sz] = works["boxes"].subarray((works["first"][roof]! + at) * 6);
      return { ...soupOf("the roof's work", [new THREE.BoxGeometry(sx!, sy!, sz!).translate(x!, y!, z!)], new THREE.Matrix4()), middle: [x!, z!] as const };
    });

  // mutation: sed -i 's/^const COOP_X = 1.4;/const COOP_X = 0;/' src/game/present/feed-signs/feed-sign-shapes.ts
  it("when both are taken, then no coop, mast, dish, lamp or anything else built there goes into either sitter", () => {
    const wrong: string[] = [];
    let sat = 0;
    for (const way of hatches) {
      const spots = map.places.find((place) => place.roofSpots !== undefined && place.x === map.places[way.place]!.x && place.z === map.places[way.place]!.z)!.roofSpots!;
      const sitters = [0, ROOF_SPOT_STRIDE].map((at) => ({ x: spots[at]!, z: spots[at + 1]!, yaw: spots[at + 2]!, top: spots[at + 3]!, floor: spots[at + 4]! }));
      const roofSigns = signsAt(way.place, (spot) => spot.startsWith("roof"));
      expect(roofSigns.length, "control: the coop, the mast and the rest are tried").toBeGreaterThan(3);
      for (const [index, sitter] of sitters.entries()) {
        sat++;
        // His own chair is the boxes within half its diagonal of his hips.
        const built = builtOn(way.roof).filter(({ middle }) => hypot2(middle[0] - sitter.x, middle[1] - sitter.z) > 0.34);
        wrong.push(...said(`${map.places[way.place]!.name}, chair ${index}`, metAt(sitter, [...built, ...roofSigns], [sitters[1 - index]!])));
      }
    }
    expect(sat, "chairs on roofs").toBe(2 * hatches.length);
    expect(wrong.slice(0, 5).join("; "), `${wrong.length} meetings`).toBe("");
  });

  // mutation: sed -i 's/^const GUESTS_ACROSS = .*/const GUESTS_ACROSS = [1, 0.3, -0.4, -1.1, -1.8] as const;/' src/game/world/openworld/openworld-ways-up.ts
  // mutation: sed -i 's/^  const lanes = .*/  const lanes = [-1.25, 1.25] as const;/' src/game/world/openworld/openworld-ways-up.ts
  it("when guests come up, then each has a spot at the parapet and a way to it that nothing built there is in, nor another guest or a chair", () => {
    const wrong = new Set<string>();
    let stood = 0;
    for (const way of hatches) {
      const place = map.places.find((other) => other.onRowhomeRoof === true && other.x === map.places[way.place]!.x && other.z === map.places[way.place]!.z);
      if (place === undefined) continue;
      const { name, roofSpots: spots, roofWays: ways } = place;
      // The mast and its lamps stand on Dee's house alone and the coop on Sal's (`radioHome`, `PLACE_NAMES.salCoop`): neither comes up among the golfers, whose mats are where they would be.
      const comesUp = (spot: string): boolean => (name === PLACE_NAMES.range ? spot === "roofEdge" : spot.startsWith("roof"));
      const roofs = name === PLACE_NAMES.range ? [golf.hatch, golf.home] : [way.roof];
      const things = [...roofs.flatMap(builtOn), ...signsAt(map.places.indexOf(place), comesUp), ...signsAt(way.place, comesUp)];
      const floor = spots![4]!;
      const meets = (what: string, x: number, z: number, yaw: number): void => {
        for (const line of said(`${name}, ${what}`, metAt({ x, z, yaw, top: floor, floor }, things, [], (_, part) => part === "foot", ACTIVITY.idle))) wrong.add(line);
      };
      const at = Array.from({ length: spots!.length / ROOF_SPOT_STRIDE }, (_, spot) => spots!.subarray(spot * ROOF_SPOT_STRIDE, (spot + 1) * ROOF_SPOT_STRIDE));
      for (const [index, [x, z, yaw, top]] of at.entries()) {
        if (top !== 0) continue;
        stood++;
        meets(`spot ${index}`, x!, z!, yaw!);
        for (const [other, [ox, oz]] of at.entries()) if (other !== index && hypot2(ox! - x!, oz! - z!) < 0.5) wrong.add(`${name}: spots ${index} and ${other} are one`);
      }
      for (let node = AISLE_STRIDE; node < ways!.length; node += AISLE_STRIDE) {
        const [x, z, parent, yaw] = ways!.subarray(node, node + AISLE_STRIDE);
        const [fromX, fromZ] = ways!.subarray(parent! * AISLE_STRIDE, parent! * AISLE_STRIDE + 2);
        for (let share = 0; share <= 1; share += 0.05) meets(`on the way to node ${node / AISLE_STRIDE}`, fromX! + (x! - fromX!) * share, fromZ! + (z! - fromZ!) * share, yaw!);
      }
    }
    expect(stood, "control: spots to stand at on roofs people are asked to").toBeGreaterThan(6);
    expect([...wrong].slice(0, 6).join("; "), `${wrong.size} meetings`).toBe("");
  });
});

describe("given every stoop with somebody on both its seats", () => {
  it("when anything that comes up at a home is up, then none of it goes into either of them, nor they into each other", () => {
    const wrong: string[] = [];
    let sat = 0;
    for (const [index, place] of map.places.entries()) {
      if (index >= lots.backdropStart || place.stoopSeats === undefined || stands[index] == null) continue;
      const sitters = [0, SEAT_STRIDE].map((at) => ({ x: place.seats![at]!, z: place.seats![at + 1]!, yaw: place.seats![at + 2]!, top: place.seats![at + 3]!, floor: 0 }));
      const homeSigns = signsAt(index, (spot) => !spot.startsWith("roof"));
      for (const [seat, sitter] of sitters.entries()) {
        sat++;
        wrong.push(...said(`${place.name}, step ${seat}`, metAt(sitter, homeSigns, [sitters[1 - seat]!], undefined, ACTIVITY.sitSteps)));
      }
    }
    expect(sat, "seats on stoops").toBeGreaterThan(400);
    expect(wrong.slice(0, 5).join("; "), `${wrong.length} meetings`).toBe("");
  });
});

describe("given the seats of the street and the park", () => {
  const SEATING: Record<string, true> = { [PREFAB.bench]: true, [PREFAB.cafeSet]: true, [PREFAB.busShelter]: true, [PREFAB.plaza]: true };
  const UNSEEN: Record<string, true> = { [PREFAB.invisibleWall]: true, [PREFAB.roofSlab]: true };
  const street = all.slice(0, citySeats(placed, []).length / SEAT.FLOATS);
  /** A prop or a front farther than this (m) from a seat has nothing over it. */
  const NEAR = 8;

  it("when somebody sits on each, then no tree, lamp, bin, fence, parasol or sign goes into him, and his shins hang before his own bench", () => {
    stubBrowser();
    const materials = plainMaterials(new THREE.MeshBasicMaterial());
    expect(street.length, "seats of the street").toBeGreaterThan(100);
    const wrong: string[] = [];
    for (const row of street) {
      const seat = seatOf(row);
      const near = placed.flatMap((prop) => {
        if (UNSEEN[prop.prefab] === true || hypot2(prop.x - seat.x, prop.z - seat.z) > NEAR) return [];
        const at = new THREE.Matrix4().compose(new THREE.Vector3(prop.x, prop.y, prop.z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, prop.yaw), new THREE.Vector3(prop.sx, prop.sy, prop.sz));
        return [soupOf(prop.prefab, prefabParts(prop.prefab, materials, (prop.style ?? null) as Skin).map(({ geometry }) => geometry), at)];
      });
      const up = stands.flatMap((stand, place) => (stand != null && hypot2(stand.x - seat.x, stand.z - seat.z) < NEAR ? signsAt(place, () => true) : []));
      wrong.push(...said(`the seat at ${seat.x.toFixed(1)}, ${seat.z.toFixed(1)}`, metAt(seat, [...near, ...up], [], (by, part) => SEATING[by] === true && RESTS[part] === true)));
    }
    expect(wrong.slice(0, 5).join("; "), `${wrong.length} meetings`).toBe("");
  });
});

/** A seat of a chair's height (m over the floor), and how deep (m) fingers may press into their own thigh. */
const CHAIR_SEAT = 0.44;
const PRESSED = 0.002;

const PLAIN = { woman: false, shirt: 0x808080, pants: 0x808080, hair: 0x808080, hat: null, mustache: false } as const;
const SITTERS = { man: PLAIN, woman: { ...PLAIN, woman: true }, portly: { ...PLAIN, portly: true } } as const;

/** How deep (m) a drawn finger of `who`, posed as `pose`, goes into the skin `isSkin` says yes to; the fingers' points counted. */
function deepestFinger(who: keyof typeof SITTERS, pose: Parameters<typeof figureAs>[0], isSkin: (fit: ReturnType<typeof restFits>["man"], vertex: number) => boolean): { deepest: number; fingers: number } {
  const fit = restFits()[who];
  const { position, drawn, index } = posedOf(figureAs(pose, false, SITTERS[who]));
  const at = (v: number) => new THREE.Vector3().fromArray(position, v * 3);
  const isOn = (v: number) => drawn[v] === 1 && v < BODY_VERTICES && isSkin(fit, v);
  const skins: THREE.Triangle[] = [];
  for (let t = 0; t < index.length; t += 3) if ([0, 1, 2].every((k) => isOn(index[t + k]!))) skins.push(new THREE.Triangle(at(index[t]!), at(index[t + 1]!), at(index[t + 2]!)));
  const [near, normal] = [new THREE.Vector3(), new THREE.Vector3()];
  let [deepest, fingers] = [0, 0];
  for (let v = 0; v < BODY_VERTICES; v++) {
    if (drawn[v] !== 1 || fit.elbowWeight[v]! < 1 || fit.rest[v * 3 + 1]! > fit.knuckle[1]) continue;
    fingers++;
    const skin = at(v);
    let [gap, isIn] = [Infinity, false];
    for (const triangle of skins) {
      const away = triangle.closestPointToPoint(skin, near).distanceTo(skin);
      if (away < gap) [gap, isIn] = [away, skin.clone().sub(near).dot(triangle.getNormal(normal)) < 0];
    }
    if (isIn) deepest = Math.max(deepest, gap);
  }
  return { deepest, fingers };
}

describe("given a man, a woman and a portly man who sit with their hands in their laps", () => {
  // mutation: sed -i 's/^const LAP_OVER = 0.143;/const LAP_OVER = 0.1;/' src/game/present/civilian-anim.ts
  it("when their drawn fingers are held against their own thighs, then they lie on them: they went up to 33 mm in", () => {
    for (const who of ["man", "woman", "portly"] as const) {
      const { deepest, fingers } = deepestFinger(who, { activity: ACTIVITY.sit, clock: 5, surface: CHAIR_SEAT }, (fit, v) => fit.hipWeight[v]! > 0.5 && fit.rest[v * 3 + 1]! > 0.5);
      expect(fingers, `${who}, control: points of the fingers`).toBeGreaterThan(100);
      expect(deepest, `${who}: the deepest a finger goes into the thigh (m)`).toBeLessThan(PRESSED);
    }
  });

  // mutation: sed -i 's/^const LAP_UP_ALONG = 0.25;/const LAP_UP_ALONG = 0;/' src/game/present/civilian-anim.ts
  it("when they sit on front steps, their thighs rising past level, then no finger is in the belly at any moment: the portly man's went 55 mm in", () => {
    for (const who of ["man", "woman", "portly"] as const) {
      for (let clock = 2; clock < 14; clock++) {
        const { deepest, fingers } = deepestFinger(who, { activity: ACTIVITY.sitSteps, clock, ...STOOP_SEAT_ROOT, stoops: stoopUnderSitter() }, (fit, v) => fit.shoulderWeight[v]! < 0.5 && fit.elbowWeight[v] === 0 && fit.hipWeight[v]! <= 0.5);
        expect(fingers, `${who}, control: points of the fingers`).toBeGreaterThan(100);
        expect(deepest, `${who} at ${clock} s: the deepest a finger goes into the trunk (m)`).toBeLessThan(PRESSED);
      }
    }
  });
});

describe("given everything in the city that is drawn as a seat", () => {
  /** Drawn like a seat, and nobody is seated on it: why. */
  const NOBODYS: Partial<Record<Furnishing["kind"], string>> = {
    toilet: "behind a restroom's door, and no act of anybody's uses it",
    washChair: "reclined with its neck in the basin: nobody sits up in it",
    cot: "a cell's bunk is its prisoner's (`Cell.bunks`)",
  };

  // mutation: sed -i 's/^    if (ahead >= HIPS_BACK \&\& isRoom(straight)) return \[{ stand, walk: straight }\];/    if (isRoom(straight)) return [];/' src/game/world/openworld/interior-seat-ways.ts
  it("when the player's rows are read, then he has a way onto every one, but those kept for somebody else", () => {
    const missed: string[] = [];
    for (const [index, place] of map.places.entries()) {
      if (index >= lots.backdropStart) continue;
      if (place.interior !== undefined) {
        const kinds = planInterior(place).furnishings.flatMap(({ kind }) => Array.from({ length: FURNISHING[kind].seats }, () => kind));
        const indoors = (place.stoopSeats ?? 0) * SEAT_STRIDE;
        for (const [at, kind] of kinds.entries()) {
          const [x, z, , top] = place.seats!.subarray(indoors + at * SEAT_STRIDE);
          if (!("keptFor" in FURNISHING[kind]) && !isRowed(x!, z!, top!)) missed.push(`${place.name}, ${kind} ${at}`);
        }
      }
      for (let at = 0; at < (place.stoopSeats ?? 0) * SEAT_STRIDE; at += SEAT_STRIDE) if (!isRowed(place.seats![at]!, place.seats![at + 1]!, place.seats![at + 3]!)) missed.push(`${place.name}, its stoop`);
      const { roofSpots = [] } = place;
      for (let at = 0; at < roofSpots.length; at += ROOF_SPOT_STRIDE) if (roofSpots[at + 3] !== 0 && !isRowed(roofSpots[at]!, roofSpots[at + 1]!, roofSpots[at + 3]!)) missed.push(`${place.name}, its roof`);
    }
    expect(missed.slice(0, 5).join("; "), `${missed.length} seats with no way in`).toBe("");
    const unseated = new Set(planned.flatMap(({ plan }) => plan.furnishings).filter(({ kind }) => /chair|stool|sofa|bench|toilet|cot$/i.test(kind) && FURNISHING[kind].seats === 0).map(({ kind }) => kind));
    expect([...unseated].filter((kind) => NOBODYS[kind] === undefined).join(" "), "drawn as a seat, seats nobody, and no reason given").toBe("");
  });
});

/** Half as wide as the player's walker is between two walls, and over his shoulders, which are this high; the highest step he takes, how tall he is, and how far apart the points are his way is looked for on (m). */
const WALKER_HALF = 0.28;
const HEAD_HALF = 0.15;
const SHOULDERS = 1.5;
const WALKER_STEP = 0.35;
const TALL = 1.8;
const GRID = 0.1;

/** Every point he can walk to from (x, y, z) among `solids`, up and down stairs, within `reach` m, as `column row` by the floors (m) he has there. */
function walkedFrom(solids: readonly InteriorSolid[], x: number, y: number, z: number, reach: number): Map<string, number[]> {
  const reached = new Map<string, number[]>([["0 0", [y]]]);
  const open = [{ column: 0, row: 0, y }];
  for (const at of open) {
    for (const [stepX, stepZ] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const [column, row] = [at.column + stepX, at.row + stepZ];
      const [px, pz] = [x + column * GRID, z + row * GRID];
      if (Math.abs(px - x) > reach || Math.abs(pz - z) > reach) continue;
      let floor = -Infinity;
      let isShut = false;
      for (const solid of solids) if (px >= solid.x0 && px <= solid.x1 && pz >= solid.z0 && pz <= solid.z1 && solid.y1 <= at.y + WALKER_STEP) floor = Math.max(floor, solid.y1);
      if (floor < at.y - WALKER_STEP) continue;
      for (const solid of solids) isShut ||= solid.y1 > floor + WALKER_STEP + 0.05 && solid.y0 < floor + TALL && hypot2(Math.max(solid.x0 - px, 0, px - solid.x1), Math.max(solid.z0 - pz, 0, pz - solid.z1)) < (solid.y0 > floor + SHOULDERS ? HEAD_HALF : WALKER_HALF);
      const key = `${column} ${row}`;
      const floors = reached.get(key) ?? [];
      if (isShut || floors.some((known) => Math.abs(known - floor) < 0.1)) continue;
      floors.push(floor);
      reached.set(key, floors);
      open.push({ column, row, y: floor });
    }
  }
  return reached;
}

describe("given the player at the street doors of every kind of room in the city, a shop's own and the one to the flats over it", () => {
  it("when he walks in, then he gets to the spot before every seat he may take, on its own floor, and so away from it again", () => {
    const wrong: string[] = [];
    let reached = 0;
    let shutOff = 0;
    for (const { place, plan } of planned) {
      // The flat over the parlor has its stair in the street door that is only drawn: nobody walks in.
      const isShutOff = (floor: number): boolean => plan.floors.some((top, level) => Math.abs(top - floor) < 0.1 && level !== plan.street && level !== plan.room && !plan.stairs.some((flight) => flight.level === level - 1));
      const solids = interiorSolids(place);
      const index = map.places.indexOf(place);
      const flat = map.places.find((other) => other.host === index && other.interior === undefined);
      const walks = [place, ...(flat === undefined ? [] : [flat])].map(({ doorX, doorZ }) => {
        const door = { x: doorX - Math.cos(place.yaw) * 0.8, z: doorZ + Math.sin(place.yaw) * 0.8 };
        const floor = Math.max(0, ...solids.filter((solid) => door.x > solid.x0 && door.x < solid.x1 && door.z > solid.z0 && door.z < solid.z1 && solid.y1 < 1).map((solid) => solid.y1));
        return { door, ways: walkedFrom(solids, door.x, floor, door.z, 17) };
      });
      const { sits } = interiorSpots(place);
      for (let at = 0; at < sits.length; at += SEAT.FLOATS) {
        const isThere = walks.some(({ door, ways }) => {
          const column = Math.round((sits[at + SEAT.walkX]! - door.x) / GRID);
          const row = Math.round((sits[at + SEAT.walkZ]! - door.z) / GRID);
          return [-1, 0, 1].some((across) => [-1, 0, 1].some((along) => ways.get(`${column + across} ${row + along}`)?.some((y) => Math.abs(y - sits[at + SEAT.floor]!) < 0.1)));
        });
        if (isThere) reached++;
        else if (isShutOff(sits[at + SEAT.floor]!)) shutOff++;
        else wrong.push(`${place.name} (${place.interior}) seat top ${sits[at + SEAT.top]!.toFixed(2)} at ${sits[at + SEAT.walkX]!.toFixed(1)}, ${sits[at + SEAT.walkZ]!.toFixed(1)}`);
      }
    }
    expect(reached, "seats got to, a plan once").toBeGreaterThan(400);
    expect(shutOff, "seats on floors no stair leads to: the sofa over the parlor").toBe(2);
    expect(wrong.slice(0, 5).join("; "), `${wrong.length} seats he cannot get to`).toBe("");
  });
});
