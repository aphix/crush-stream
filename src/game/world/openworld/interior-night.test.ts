import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import type { Ground } from "../ground.ts";
import { Track } from "../track.ts";
import { footprintOf, stairBoxes, wallBoxes } from "./interior-draft.ts";
import { ceilingOver, FURNISHING, isOwnRoom, type InteriorPlan, type Rect } from "./interior-kinds.ts";
import { interiorEnvelope, interiorSolids, planInterior, type InteriorSolid } from "./interior-plan.ts";
import { openWorldCourse } from "./openworld-course.ts";
import { layOutLots } from "./openworld-lots.ts";
import { ARTIST_HOMES } from "./openworld-programme.ts";
import { AISLE_STRIDE, BED_STRIDE, COUNTER_STRIDE, SEAT_STRIDE, STAIR_ENDS, STAND_COLUMNS, STAND_SPOTS, type Place } from "./walk-graph.ts";

const lots = layOutLots();
const rooms = lots.places.filter((place) => place.interior !== undefined && isOwnRoom(place.interior)).map((place) => ({ place, plan: planInterior(place) }));
const club = rooms.find(({ place }) => place.interior === "club")!;
/** The ones reached by a stair, whose people are walked in: the shelter is level with the street, and a home. */
const byStair = rooms.filter(({ place }) => place.stair !== undefined);

/** A walker's half-width as she goes by a thing, how high the tread behind her heel on a stair may stand over her feet, and how tall she is (m). */
const BODY = 0.25;
const STEP = 0.4;
const TALL = 1.8;
/** How far apart (m) an edge of the walk is looked at. */
const SAMPLE = 0.1;

/** The floor under (x, z) of a place with a stair of its own: the street's, the stair's or the room's. */
function feetAt(place: Place, x: number, z: number): number {
  const stair = place.stair!;
  const alongX = stair[STAIR_ENDS.roomX]! - stair[STAIR_ENDS.streetX]!;
  const alongZ = stair[STAIR_ENDS.roomZ]! - stair[STAIR_ENDS.streetZ]!;
  const [fromX, fromZ] = [x - stair[STAIR_ENDS.streetX]!, z - stair[STAIR_ENDS.streetZ]!];
  const square = alongX ** 2 + alongZ ** 2;
  if (Math.abs(fromX * alongZ - fromZ * alongX) / Math.sqrt(square) > 0.6) return stair[STAIR_ENDS.roomY]!;
  return stair[STAIR_ENDS.streetY]! + (stair[STAIR_ENDS.roomY]! - stair[STAIR_ENDS.streetY]!) * Math.min(1, Math.max(0, (fromX * alongX + fromZ * alongZ) / square));
}

const overlap = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.deep1, b.deep1) - Math.max(a.deep0, b.deep0)) * Math.max(0, Math.min(a.across1, b.across1) - Math.max(a.across0, b.across0));

/** Half as wide as the player's walker is between two walls, the highest step he takes, and how far apart the points are that his way is looked for on (m). */
const WALKER_HALF = 0.29;
const WALKER_STEP = 0.35;
const GRID = 0.1;

/** Everywhere the player's walker gets to from (x, z) in the street before `building`, over `ground` and among `solids`: his points with the height he stands at, no more than a step outside the walls. */
function wayFrom(building: Place, ground: Ground, solids: readonly InteriorSolid[], x: number, z: number): { x: number; y: number; z: number }[] {
  const alongX = Math.abs(detCos(building.yaw)) > 0.5;
  const halfX = (alongX ? building.depth : building.width) / 2;
  const halfZ = (alongX ? building.width : building.depth) / 2;
  const reached = [{ x, y: ground.heightAt(x, z, 0.5), z }];
  const seen = new Set<string>();
  for (const at of reached) {
    for (const [stepX, stepZ] of [[GRID, 0], [-GRID, 0], [0, GRID], [0, -GRID]] as const) {
      const [px, pz] = [at.x + stepX, at.z + stepZ];
      if (Math.abs(px - building.x) > halfX + 1 || Math.abs(pz - building.z) > halfZ + 1) continue;
      const tops = solids.filter((solid) => px > solid.x0 && px < solid.x1 && pz > solid.z0 && pz < solid.z1 && solid.y1 <= at.y + WALKER_STEP).map((solid) => solid.y1);
      const y = Math.max(ground.heightAt(px, pz, at.y), ...tops);
      const key = `${Math.round((px - x) / GRID)} ${Math.round((pz - z) / GRID)} ${Math.round(y)}`;
      if (y < at.y - WALKER_STEP || seen.has(key)) continue;
      seen.add(key);
      const isShut = solids.some((solid) => solid.y1 > y + STEP && solid.y0 < y + TALL && hypot2(Math.max(solid.x0 - px, 0, px - solid.x1), Math.max(solid.z0 - pz, 0, pz - solid.z1)) < WALKER_HALF);
      if (!isShut) reached.push({ x: px, y, z: pz });
    }
  }
  return reached;
}

/** How near (m) the walker comes to a spot people use: onto a point of the aisle, or, in a home, to the side of a bed or a chair. */
const ON_SPOT = 0.2;
const BESIDE = 0.95;

/** The spots people use in `entry` as x, z pairs, and how near he is to come: its aisle's points (the first two of a room of its own are at its street door and on its stair), or a home's seats and beds. */
function spotsOf(entry: Place, isRoom: boolean): { spots: [number, number][]; near: number } {
  const pairs = (list: Float32Array, stride: number, from = 0): [number, number][] => Array.from({ length: list.length / stride - from }, (_, at) => [list[(at + from) * stride]!, list[(at + from) * stride + 1]!]);
  if (entry.aisle !== undefined) return { spots: pairs(entry.aisle, AISLE_STRIDE, isRoom ? 2 : 0), near: ON_SPOT };
  return { spots: [...pairs(entry.seats!, SEAT_STRIDE), ...pairs(entry.beds!, BED_STRIDE)], near: BESIDE };
}

/** The solid pieces of the room's own floor that stand on it, with their footprints. */
const standing = (plan: InteriorPlan) => plan.furnishings.filter((piece) => piece.level === plan.room && piece.lift === 0 && FURNISHING[piece.kind].solid).map((piece) => ({ kind: piece.kind, rect: footprintOf(piece) }));

describe("given the rooms of their own in the shops' buildings", () => {
  // mutation: sed -i 's/across: \[flight.across, plan.inner.across,/across: [flight.across, 0,/' src/game/world/openworld/interior-aisle.ts
  it("when the way in is walked from the street door, then it goes by the stair to the room, and nothing stands in it at body height anywhere", () => {
    expect(byStair.length, "control: rooms up or down a stair").toBeGreaterThan(1);
    for (const { place } of byStair) {
      const solids = interiorSolids(place);
      const aisle = place.aisle!;
      expect(hypot2(aisle[0]! - place.doorX, aisle[1]! - place.doorZ), `${place.name}: from the door to the first point`).toBeLessThan(1.5);
      expect(feetAt(place, aisle[0]!, aisle[1]!), `${place.name}: the first point is on the street's level`).toBeCloseTo(place.stair![STAIR_ENDS.streetY]!, 3);
      const wrong: string[] = [];
      for (let node = 1; node * AISLE_STRIDE < aisle.length; node++) {
        const [x1, z1, up] = [aisle[node * AISLE_STRIDE]!, aisle[node * AISLE_STRIDE + 1]!, aisle[node * AISLE_STRIDE + 2]!];
        const [x0, z0] = [aisle[up * AISLE_STRIDE]!, aisle[up * AISLE_STRIDE + 1]!];
        const samples = Math.ceil(hypot2(x1 - x0, z1 - z0) / SAMPLE);
        for (let at = 0; at <= samples; at++) {
          const x = x0 + ((x1 - x0) * at) / samples;
          const z = z0 + ((z1 - z0) * at) / samples;
          const feet = feetAt(place, x, z);
          const met = solids.find((solid) => x > solid.x0 - BODY && x < solid.x1 + BODY && z > solid.z0 - BODY && z < solid.z1 + BODY && solid.y1 > feet + STEP && solid.y0 < feet + TALL);
          if (met !== undefined) wrong.push(`${place.name}: node ${node} at ${x.toFixed(2)}, ${feet.toFixed(2)}, ${z.toFixed(2)}`);
        }
      }
      expect(wrong.slice(0, 3).join("; "), "met on the way").toBe("");
    }
  });

  // mutation: sed -i 's/ || !wall.shell || isStripWall(wall)) continue;/ || !wall.shell) continue;/' src/game/world/openworld/interior-plan.ts
  // mutation: sed -i 's/STRIP_WALL_ACROSS, STRIP_FRONT, flight.deep0, \[\], false, STRIP_WALL/STRIP_WALL_ACROSS, STRIP_FRONT, 7.5, [], false, STRIP_WALL/' src/game/world/openworld/interior-night-layouts.ts
  it("when the player walks in from the street among all that is solid there, then he gets by the side door to every spot of the room, and by the shop's own door to every spot of the shop, its back room among them", () => {
    const ground = new Track(openWorldCourse(lots)).ground();
    for (const { place, plan } of rooms) {
      const building = lots.places[place.host!]!;
      // The envelope's columns stand on the ground, which is sunk under the garage.
      const envelope = interiorEnvelope(building).map((column) => ({ ...column, y0: -Infinity, y1: Infinity }));
      const solids = [...envelope, ...interiorSolids(building), ...interiorSolids(place)];
      const [outX, outZ] = [detCos(building.yaw), -detSin(building.yaw)];
      for (const [entry, floor] of [[place, plan.floors[plan.room]!], [building, planInterior(building).floors[0]!]] as const) {
        const reached = wayFrom(building, ground, solids, entry.doorX + 0.6 * outX, entry.doorZ + 0.6 * outZ).filter((at) => Math.abs(at.y - floor) < 0.1);
        const { spots, near } = spotsOf(entry, entry === place);
        const missed: string[] = [];
        let deepest = 0;
        for (const [at, [x, z]] of spots.entries()) {
          deepest = Math.max(deepest, building.depth / 2 - ((x - building.x) * outX + (z - building.z) * outZ));
          if (!reached.some((point) => hypot2(point.x - x, point.z - z) < near)) missed.push(`${at} (${x.toFixed(1)}, ${z.toFixed(1)})`);
        }
        expect(deepest, `${entry.name}: control: how far in its spots go (m)`).toBeGreaterThan(9);
        expect(missed.slice(0, 3).join("; "), `${entry.name}: spots he cannot get to`).toBe("");
      }
    }
  });

  // mutation: sed -i 's/^const CLUB_BOOTH_ACROSS = 4.5;/const CLUB_BOOTH_ACROSS = 1.2;/' src/game/world/openworld/interior-night-layouts.ts
  it("when each solid piece is laid on its plan, then it clears every wall, every tread and every other solid piece", () => {
    for (const { place, plan } of rooms) {
      const floor = plan.floors[plan.room]!;
      const blocks = [...plan.walls.filter((wall) => wall.level === plan.room).flatMap((wall) => wallBoxes(wall, floor, ceilingOver(plan.floors, plan.topCeiling, plan.room))), ...plan.stairs.filter((flight) => flight.level === plan.room).flatMap((flight) => stairBoxes(flight, floor))];
      const pieces = standing(plan);
      expect(pieces.length, `${place.name}: solid pieces`).toBeGreaterThan(8);
      const wrong: string[] = [];
      for (const [at, { kind, rect }] of pieces.entries()) {
        const slim = { deep0: rect.deep0 + 0.01, deep1: rect.deep1 - 0.01, across0: rect.across0 + 0.01, across1: rect.across1 - 0.01 };
        if (blocks.some((box) => overlap(slim, box) > 0)) wrong.push(`${place.name}: ${kind} in a wall or on the stair`);
        for (const other of pieces.slice(at + 1)) if (overlap(slim, other.rect) > 0) wrong.push(`${place.name}: ${kind} in ${other.kind}`);
      }
      expect(wrong.slice(0, 3).join("; "), "pieces").toBe("");
    }
  });

  // mutation: sed -i 's/^const CLUB_BOOTHS = \[8.95, 10.95\] as const;/const CLUB_BOOTHS = [8.95, 12.9] as const;/' src/game/world/openworld/interior-night-layouts.ts
  it("when its seats are read, then each is within a step or a bench's length of somewhere she can walk to, on the room's floor", () => {
    for (const { place, plan } of byStair) {
      const seats = place.seats!;
      const aisle = place.aisle!;
      expect(seats.length / SEAT_STRIDE, `${place.name}: seats`).toBeGreaterThan(8);
      for (let seat = 0; seat < seats.length; seat += SEAT_STRIDE) {
        let nearest = Infinity;
        for (let node = 0; node < aisle.length; node += AISLE_STRIDE) nearest = Math.min(nearest, hypot2(aisle[node]! - seats[seat]!, aisle[node + 1]! - seats[seat + 1]!));
        expect(nearest, `${place.name}: seat ${seat / SEAT_STRIDE}`).toBeLessThan(1.7);
        const high = seats[seat + 3]! - plan.floors[plan.room]!;
        expect(high > 0.35 && high < 0.9, `${place.name}: seat ${seat / SEAT_STRIDE} ${high.toFixed(2)} m over its floor`).toBe(true);
      }
    }
  });
});

describe("given the parlor over the barber's", () => {
  const { place, plan } = rooms.find((room) => room.place.interior === "parlor")!;
  const host = lots.places[place.host!]!;
  const shop = planInterior(host);

  // mutation: sed -i 's/^  if (plan.inner !== null \&\& plan.room > plan.street) all.push/  if (plan.inner === null) all.push/' src/game/world/openworld/interior-aisle.ts
  it("when the room is walked, then nobody is ever sent over the open well of its stair", () => {
    const [stair, aisle] = [place.stair!, place.aisle!];
    for (let node = 2; node * AISLE_STRIDE < aisle.length; node++) expect(feetAt(place, aisle[node * AISLE_STRIDE]!, aisle[node * AISLE_STRIDE + 1]!), `node ${node}`).toBeCloseTo(stair[STAIR_ENDS.roomY]!, 3);
  });

  // mutation: sed -i 's/^const PARLOR_CLEAR = 0.02;/const PARLOR_CLEAR = -0.05;/' src/game/world/openworld/interior-kinds.ts
  it("when its floor and ceiling are laid between the barber's floors, then they stand clear of both, and the barber's own floor there is bare but for the drapes at its windows", () => {
    expect(plan.floors[plan.room]!, "its floor").toBeGreaterThan(shop.floors[1]!);
    expect(plan.topCeiling, "its ceiling").toBeLessThan(ceilingOver(shop.floors, shop.topCeiling, 1));
    expect([...new Set(shop.furnishings.filter((piece) => piece.level === 1).map((piece) => piece.kind))].join(" "), "on that floor of the barber's").toBe("drape");
  });

  // mutation: sed -i 's/doors: \[11.2, 12.45, 13.7\]/doors: [11.2, 12.45]/' src/game/world/openworld/interior-night-layouts.ts
  it("when the corridor's doors are read, then they are shut and numbered 1 to 6, and no guest or worker has a spot behind the salon", () => {
    const labels = plan.furnishings.filter((piece) => piece.kind === "roomDoor").map((piece) => piece.label);
    expect(labels.sort().join(" ")).toBe("1 2 3 4 5 6");
    const wall = plan.walls.find((run) => run.level === plan.room && run.axis === "across" && run.openings.length > 0)!.fixed;
    const spots = [...place.standRoom!].map((node) => [place.aisle![node * AISLE_STRIDE]!, place.aisle![node * AISLE_STRIDE + 1]!] as const);
    for (let at = 0; at < place.standSpots!.length; at += 2) spots.push([place.standSpots![at]!, place.standSpots![at + 1]!]);
    for (const [x, z] of spots) expect(place.depth / 2 - ((x - place.x) * detCos(place.yaw) - (z - place.z) * detSin(place.yaw)), `(${x.toFixed(2)}, ${z.toFixed(2)}): metres in from the street`).toBeLessThan(wall);
  });
});

describe("given the artists' houses", () => {
  const houses = lots.places.filter((place) => place.studio === true);

  // mutation: sed -i 's/^  if (d.studio \&\& level === d.floors.length - 1) layoutStudioRoom/  if (d.studio \&\& level < 0) layoutStudioRoom/' src/game/world/openworld/interior-layouts.ts
  it("when their top floors are read, then each has an easel, a splashed cloth, jars of paint, canvases and clay in the front room, and the houses beside them have none", () => {
    expect(houses.map((place) => place.name).sort().join(", ")).toBe([...ARTIST_HOMES].sort().join(", "));
    for (const place of houses) {
      const plan = planInterior(place);
      const top = plan.furnishings.filter((piece) => piece.level === plan.floors.length - 1 && piece.deep < 4.7).map((piece) => piece.kind);
      for (const kind of ["easel", "floorCloth", "jarShelf", "canvases", "clayStand"] as const) expect(top, `${place.name}: its front room`).toContain(kind);
      expect(planInterior({ ...place, studio: undefined }).furnishings.some((piece) => piece.kind === "easel"), `a house like ${place.name} nobody paints in`).toBe(false);
    }
  });

  // mutation: sed -i 's/d.put("easel", level, 1.3, 0.4, toStreet);/d.put("easel", level, 1.3, 0.4, toBack);/' src/game/world/openworld/interior-layouts.ts
  it("when the spot at the easel is read, then a body has room there, and she stands on the door's side of the canvas, facing it and the street", () => {
    for (const place of houses) {
      const plan = planInterior(place);
      const [x, z, yaw] = place.posts!;
      const feet = plan.floors[plan.floors.length - 1]!;
      const gaps = interiorSolids(place).filter((solid) => solid.y1 > feet + 0.1 && solid.y0 < feet + TALL).map((solid) => hypot2(Math.max(solid.x0 - x!, 0, x! - solid.x1), Math.max(solid.z0 - z!, 0, z! - solid.z1)));
      expect(Math.min(...gaps), `${place.name}: from the nearest solid`).toBeGreaterThan(0.3);
      const easel = plan.furnishings.find((piece) => piece.kind === "easel")!;
      const deep = place.depth / 2 - ((x! - place.x) * detCos(place.yaw) - (z! - place.z) * detSin(place.yaw));
      expect(deep, `${place.name}: behind the easel`).toBeGreaterThan(easel.deep);
      expect(Math.sin(yaw!) * detCos(place.yaw) - Math.cos(yaw!) * detSin(place.yaw), `${place.name}: toward the street`).toBeCloseTo(1, 3);
    }
  });
});

describe("given The Pit, under the garage", () => {
  const { place, plan } = club;
  const dance = footprintOf(plan.furnishings.find((piece) => piece.kind === "danceFloor")!);
  const booth = plan.furnishings.find((piece) => piece.kind === "djBooth")!;
  /** World metres as plan metres. */
  const deepOf = (z: number): number => z - (place.z - plan.depth / 2);
  const acrossOf = (x: number): number => x - place.x;

  // mutation: sed -i 's/onFloor(a) - onFloor(b) || a - b/a - b/' src/game/world/openworld/interior-aisle.ts
  it("when its standing room is read from the end, as those who dance take it, then the first dozen spots are on the dance floor", () => {
    const room = place.standRoom!;
    for (let from = 1; from <= 12; from++) {
      const node = room[room.length - from]! * AISLE_STRIDE;
      const [deep, across] = [deepOf(place.aisle![node + 1]!), acrossOf(place.aisle![node]!)];
      expect(deep > dance.deep0 && deep < dance.deep1 && across > dance.across0 && across < dance.across1, `spot ${from} at ${deep.toFixed(2)}, ${across.toFixed(2)}`).toBe(true);
    }
  });

  // mutation: sed -i 's/, post: 0.42 }/ }/' src/game/world/openworld/interior-kinds.ts
  it("when its first clerk's spot is read, then it is behind the decks, facing over them to the dance floor, and the others are behind the bar", () => {
    const spots = place.standSpots!;
    const at = 2 * (STAND_COLUMNS + STAND_SPOTS);
    expect(place.posts!.length, "one post").toBe(COUNTER_STRIDE);
    expect(deepOf(spots[at + 1]!), "behind the decks").toBeGreaterThan(booth.deep + booth.depth / 2);
    expect(acrossOf(spots[at]!), "in their middle").toBeCloseTo(booth.across, 3);
    expect(Math.cos(place.posts![2]!), "facing the floor (toward the street)").toBeCloseTo(-1, 3);
    for (let clerk = 1; clerk < 3; clerk++) expect(acrossOf(spots[at + 2 * clerk]!), `bartender ${clerk}`).toBeLessThan(-3.75);
  });

  // mutation: sed -i '/^    sinkCellars(env.cellars, this.heights/d' src/game/world/track.ts
  it("when the ground is asked for from its floor, from the garage over it and at its stair, then it lies under the club's floor, at the street's height, and open", () => {
    const ground = new Track(openWorldCourse(lots)).ground();
    const middle = { x: place.x, z: place.z };
    expect(ground.heightAt(middle.x, middle.z, plan.floors[0]! + 1), "from the club").toBeLessThan(plan.floors[0]!);
    expect(ground.heightAt(middle.x, middle.z, 0.5), "from the garage").toBeCloseTo(0, 3);
    const stair = place.stair!;
    const half = (from: number, to: number): number => (from + to) / 2;
    expect(ground.heightAt(half(stair[STAIR_ENDS.streetX]!, stair[STAIR_ENDS.roomX]!), stair[STAIR_ENDS.streetZ]! + 1, 0.5), "in the stair's well").toBeLessThan(-1);
    for (const beside of [-9, 9]) expect(ground.heightAt(middle.x + beside, middle.z, 0.5), `the house ${beside} m along`).toBeCloseTo(0, 3);
    expect(ground.heightAt(middle.x, place.doorZ - 1, 0.5), "the sidewalk").toBeLessThan(0.3);
    expect(ground.heightAt(middle.x, place.doorZ - 1, 0.5), "the sidewalk").toBeGreaterThan(-0.05);
  });
});
