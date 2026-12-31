import { afterEach, describe, expect, it } from "vitest";
import { FLEET_HALF } from "../vehicle/car-rig.ts";
import { launch, makeCar } from "../contact/crash-scenarios.test-util.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { arenaWorld } from "./derby-arena.test-util.ts";
import { setGround } from "../world/ground.ts";
import { FF_NX, FF_NZ, FF_SIZE, FOOT_FX, FOOT_FZ, FOOT_HL, FOOT_HW, FOOT_MX, FOOT_MZ, FOOT_RX, FOOT_RZ, FOOT_SIZE, FOOT_X, FOOT_Z, footFace } from "../world/prism.ts";
import { P_STRIDE, PRISM, Q_KIND, Q_STRIDE } from "../world/surfaces.ts";
import { plateauHeight } from "../world/terrain.ts";
import { SUNK_CAR_DEPTH, MAX_CARS, layoutDerby } from "./fleet.ts";
import { DERBY_ARENA } from "./constants.ts";
import { DERBY_BOXES, DERBY_FREE_PROPS, DERBY_PLATEAUS, DERBY_PROP, DERBY_RAMPS, DERBY_TABLE_TOP, DerbyGround, SPAWN_CLEARANCE, type DerbyBox } from "./derby-ground.ts";
import { DERBY_RADIUS } from "./derby-arena.ts";
import { must } from "../kernel/must.test-util.ts";
import { Misses } from "../kernel/misses.test-util.ts";

/**
 * The arena's ground is laid out so that a full field spawns on open level floor, and so that what is a prism stands on level ground clear
 * of every rise (a flat prism beside a heightfield ramp answers a false wall: measured, every car dies at the junction).
 */
const ground = new DerbyGround();
const props = DERBY_BOXES.filter((box) => box.kind !== DERBY_PROP.wall);
const { radius, gridHalf, spawnInset } = DERBY_ARENA;
/** How far around a prop's box the floor must be level too (m): a car's tyre reaches that far over the box's face. */
const LEVEL_MARGIN = 1;
const SAMPLE_STEP = 0.5;
/** A hull's corners, and the slots of the fields of 1 car up to a full one. */
const HULL_CORNERS = 4;
const FIELD_SLOTS = (MAX_CARS * (MAX_CARS + 1)) / 2;
/** The start bearings a row walks (spin 0 to 1 in 0.05 steps): at least this many, as float steps may add one more. */
const MIN_BEARINGS = 20;
/** The foot of a rise is a parabola that dies out over its last metres: under this (m) the floor counts as level. */
const LEVEL = 0.01;

/** A sunk wreck is driven at a solid: the depth (m) its origin lies under the floor (`SUNK_CAR_DEPTH`), the speed (m/s) and the slice (s). */
const SUNK_DEPTH = SUNK_CAR_DEPTH;
const DRIVE_MPS = 8;
const SLICE_SECONDS = 1 / FINE_HZ;
/** How far (m) behind the solid's face the car's origin starts: its nose (`frame.half.z`) is then inside the face. */
const NOSE_BEHIND_FACE = 1.5;
/** A stretch of the ring wall with no prop or ramp at it: its bearing (degrees round from +z) and a point on it at the wall's face. */
const BARE_WALL_DEGREES = 128;
const BARE_WALL = { x: Math.sin((BARE_WALL_DEGREES * Math.PI) / 180) * radius, z: Math.cos((BARE_WALL_DEGREES * Math.PI) / 180) * radius };
/** The design (`local://pasted-image` and the plan's table): the four ramps' heights and long-run lengths, the table-top and the setbacks. */
const DESIGN_RAMPS = [
  { name: "north", height: 2.8, length: 14 },
  { name: "east", height: 2.5, length: 13 },
  { name: "south", height: 3, length: 15 },
  { name: "west", height: 2.5, length: 13 },
];
const DESIGN_TABLE = { height: 2.2, width: 12 };
const DESIGN_CREST_HALF_DEPTH = 1;
/** Design: every flat top stands at least this far (m) inside the wall. */
const DESIGN_SETBACK = 4;
/** Design: the bowl's middle, free of rises (m from the centre). */
const MIDDLE_RADIUS = 8;
/** Design: a rise is a feature over this height (m); features stand this far (m) apart. */
const FEATURE_HEIGHT = 0.3;
const FEATURE_GAP = 3;
/** Read a ramp's long run from heights this far (m) in from either end of it, where its plane is straight. */
const RUN_PROBE_INSET = 3;
/** How far (m) from a ramp's crest the wall-side and the middle-side heights are read. */
const RAMP_PROBE = 4;
/** A crest rounds over `round` m, so its peak may sit this far (m) under the design height. */
const PEAK_SLACK = 0.1;
/**
 * A ramp's cross-section at its crest (design: a 4 m wide deck, side planes of 3 m run): heights as shares of the design height at
 * `across` m from its axis, read on both sides. The deck's edge rounds over 1.5 m, so its share falls to about 0.9 there; the side plane's middle is half.
 */
const DECK_SECTION_CASES = [
  { label: "on the deck's edge, 1.9 m from its axis", across: 1.9, atLeast: 0.8, atMost: 1 },
  { label: "at the middle of a side plane, 3.5 m from its axis", across: 3.5, atLeast: 0.4, atMost: 0.6 },
  { label: "on the foot of a side plane, 5 m from its axis", across: 5, atLeast: 0.05, atMost: 0.25 },
  { label: "beyond a side plane's end, 7.5 m from its axis", across: 7.5, atLeast: 0, atMost: 0.002 },
];
/** Table-top edge: within this (m) of its design height at the edge line; further out than the rounding, it has fallen by at least this much. */
const EDGE_DROP_MAX = 0.15;
const OUTSIDE_DROP_MIN = 0.2;
const HEIGHT_TOLERANCE = 0.001;

function localOf(box: { x: number; z: number; yaw: number }, x: number, z: number): { across: number; along: number } {
  const dx = x - box.x;
  const dz = z - box.z;
  return { across: dx * Math.cos(box.yaw) - dz * Math.sin(box.yaw), along: dx * Math.sin(box.yaw) + dz * Math.cos(box.yaw) };
}

function isWithin(box: DerbyBox, x: number, z: number, margin: number): boolean {
  const local = localOf(box, x, z);
  return Math.abs(local.across) <= box.hx + margin && Math.abs(local.along) <= box.hz + margin;
}

function hullCorners(x: number, z: number, yaw: number): [number, number][] {
  const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const forward = { x: Math.sin(yaw), z: Math.cos(yaw) };
  return [-1, 1].flatMap((sideways) => [-1, 1].map((ahead): [number, number] => [x + right.x * sideways * FLEET_HALF.x + forward.x * ahead * FLEET_HALF.z, z + right.z * sideways * FLEET_HALF.x + forward.z * ahead * FLEET_HALF.z]));
}

function rampNamed(name: string) {
  const found = DERBY_RAMPS.find((entry) => entry.name === name);
  must(found, `no ramp named ${name}`);
  return found;
}

/** The point `along` m from a ramp's crest centre toward the wall (negative: toward the middle), past the crest's own depth. */
function onAxis(name: string, along: number): { x: number; z: number } {
  const { plateau, toward } = rampNamed(name);
  const reach = along + Math.sign(along) * DESIGN_CREST_HALF_DEPTH;
  return { x: plateau.x + toward.x * reach, z: plateau.z + toward.z * reach };
}

function cornerLabel(count: number, slotIndex: number, x: number, z: number): string {
  return `${count} cars, slot ${slotIndex} corner (${x.toFixed(1)}, ${z.toFixed(1)})`;
}

describe("given the arena's ground and the full field's spawn ring", () => {
  it("when fields of every size are laid out, then every hull corner is inside the wall, on level floor at height 0 and clear of every prop", () => {
    const misses = new Misses();
    let corners = 0;
    for (let count = 1; count <= MAX_CARS; count++) {
      for (const [slotIndex, slot] of layoutDerby(count, DERBY_RADIUS, () => 0.37, DERBY_FREE_PROPS).entries()) {
        for (const [x, z] of hullCorners(slot.x, slot.z, slot.yaw)) {
          corners++;
          if (!(Math.hypot(x, z) < radius)) misses.note(`${cornerLabel(count, slotIndex, x, z)} is ${Math.hypot(x, z)} m out, not in the wall at ${radius}`);
          if (!(ground.heightAt(x, z) < LEVEL)) misses.note(`${cornerLabel(count, slotIndex, x, z)} is not on level floor: ${ground.heightAt(x, z)} m`);
          for (const prop of props) {
            if (isWithin(prop, x, z, SPAWN_CLEARANCE)) misses.note(`${cornerLabel(count, slotIndex, x, z)} is within ${SPAWN_CLEARANCE} m of a ${prop.kind}`);
          }
        }
      }
    }
    expect(corners, "hull corners checked, every slot of every field size").toBe(HULL_CORNERS * FIELD_SLOTS);
    expect(misses.count, misses.report("every hull corner is inside the wall, on level floor and clear of every prop")).toBe(0);
  });

  it("when fields of every size are laid out at every start bearing, then no car's line to the centre comes within its half length of a free-standing prop, and 32 cars stand over 4 m apart", () => {
    const lines = new Misses();
    const spacing = new Misses();
    let slotsWalked = 0;
    for (let count = 1; count <= MAX_CARS; count++) {
      for (let spin = 0; spin < 1; spin += 0.05) {
        const slots = layoutDerby(count, DERBY_RADIUS, () => spin, DERBY_FREE_PROPS);
        for (const [slotIndex, slot] of slots.entries()) {
          slotsWalked++;
          for (let t = 0; t <= 1; t += 0.01) {
            const x = slot.x * t;
            const z = slot.z * t;
            for (let propIndex = 0; propIndex < DERBY_FREE_PROPS.length; propIndex++) {
              const prop = DERBY_FREE_PROPS[propIndex]!;
              const local = localOf(prop, x, z);
              const gap = Math.hypot(Math.max(0, Math.abs(local.across) - prop.hx), Math.max(0, Math.abs(local.along) - prop.hz));
              if (!(gap >= FLEET_HALF.z)) lines.note(`${count} cars at spin ${spin.toFixed(2)}: slot ${slotIndex} heads at free prop ${propIndex} (${gap.toFixed(2)} m)`);
            }
          }
        }
        if (count === MAX_CARS) {
          for (let i = 0; i < slots.length; i++) {
            for (let j = i + 1; j < slots.length; j++) {
              const apart = Math.hypot(slots[i]!.x - slots[j]!.x, slots[i]!.z - slots[j]!.z);
              if (!(apart > 4)) spacing.note(`two of 32 cars, slots ${i} and ${j} at spin ${spin.toFixed(2)}, stand ${apart.toFixed(2)} m apart`);
            }
          }
        }
      }
    }
    expect(slotsWalked, "slots walked to the centre, every field size at every start bearing").toBeGreaterThanOrEqual(FIELD_SLOTS * MIN_BEARINGS);
    expect(lines.count, lines.report("no car's line to the centre comes within its half length of a free-standing prop")).toBe(0);
    expect(spacing.count, spacing.report("32 cars stand over 4 m apart")).toBe(0);
  });

  it("when fields of every size are laid out at every start bearing, then no hull corner of any slot stands on a ramp", () => {
    const misses = new Misses();
    let corners = 0;
    for (let count = 1; count <= MAX_CARS; count++) {
      for (let spin = 0; spin < 1; spin += 0.05) {
        for (const [slotIndex, slot] of layoutDerby(count, DERBY_RADIUS, () => spin, DERBY_FREE_PROPS).entries()) {
          for (const [x, z] of hullCorners(slot.x, slot.z, slot.yaw)) {
            corners++;
            for (const entry of DERBY_RAMPS) {
              if (!(plateauHeight(entry.plateau, x, z) < LEVEL)) {
                misses.note(`${count} cars at spin ${spin.toFixed(2)}: slot ${slotIndex} stands on the ${entry.name} ramp at (${x.toFixed(1)}, ${z.toFixed(1)}), ${plateauHeight(entry.plateau, x, z)} m up`);
              }
            }
          }
        }
      }
    }
    expect(corners, "hull corners checked, every slot of every field size at every start bearing").toBeGreaterThanOrEqual(HULL_CORNERS * FIELD_SLOTS * MIN_BEARINGS);
    expect(misses.count, misses.report("no hull corner of any slot stands on a ramp")).toBe(0);
  });

  it("when the rises are read on the grid, then none but the ramps reaches the ring where cars spawn, a grid cell's reach included", () => {
    // The ground reads its nodes bilinearly: a rise node raises the floor up to a cell (√2 m) beyond it.
    const innerEdgeOfSpawns = radius - spawnInset - FLEET_HALF.z - Math.SQRT2;
    const nodes = 2 * gridHalf + 1;
    for (let j = 0; j < nodes; j++) {
      for (let i = 0; i < nodes; i++) {
        const x = i - gridHalf;
        const z = j - gridHalf;
        const onRamp = DERBY_RAMPS.some((entry) => plateauHeight(entry.plateau, x, z) > 0);
        if (!onRamp && ground.heights[j * nodes + i]! > LEVEL) expect(Math.hypot(x, z), `a rise at (${x}, ${z}) is in the spawn ring`).toBeLessThanOrEqual(innerEdgeOfSpawns);
      }
    }
  });
});

describe("given the design's rises", () => {
  const tableHalf = DESIGN_TABLE.width / 2;
  const tableReach = tableHalf + DERBY_TABLE_TOP.round;
  const tableCases = [
    { label: "its centre", dx: 0, dz: 0, atLeast: DESIGN_TABLE.height - HEIGHT_TOLERANCE, atMost: DESIGN_TABLE.height + HEIGHT_TOLERANCE },
    { label: "its east edge", dx: tableHalf, dz: 0, atLeast: DESIGN_TABLE.height - EDGE_DROP_MAX, atMost: DESIGN_TABLE.height + HEIGHT_TOLERANCE },
    { label: "its west edge", dx: -tableHalf, dz: 0, atLeast: DESIGN_TABLE.height - EDGE_DROP_MAX, atMost: DESIGN_TABLE.height + HEIGHT_TOLERANCE },
    { label: "its north edge", dx: 0, dz: tableHalf, atLeast: DESIGN_TABLE.height - EDGE_DROP_MAX, atMost: DESIGN_TABLE.height + HEIGHT_TOLERANCE },
    { label: "its south edge", dx: 0, dz: -tableHalf, atLeast: DESIGN_TABLE.height - EDGE_DROP_MAX, atMost: DESIGN_TABLE.height + HEIGHT_TOLERANCE },
    { label: "a crest's rounding east of its top", dx: tableReach, dz: 0, atLeast: 0, atMost: DESIGN_TABLE.height - OUTSIDE_DROP_MIN },
    { label: "a crest's rounding west of its top", dx: -tableReach, dz: 0, atLeast: 0, atMost: DESIGN_TABLE.height - OUTSIDE_DROP_MIN },
    { label: "a crest's rounding north of its top", dx: 0, dz: tableReach, atLeast: 0, atMost: DESIGN_TABLE.height - OUTSIDE_DROP_MIN },
    { label: "a crest's rounding south of its top", dx: 0, dz: -tableReach, atLeast: 0, atMost: DESIGN_TABLE.height - OUTSIDE_DROP_MIN },
  ];
  for (const { label, dx, dz, atLeast, atMost } of tableCases) {
    it(`when the table-top is read from the ground at ${label}, then it is a 12 m wide top at 2.2 m`, () => {
      const height = ground.heightAt(DERBY_TABLE_TOP.x + dx, DERBY_TABLE_TOP.z + dz, 0);
      expect(height, `${height} is under ${atLeast}`).toBeGreaterThanOrEqual(atLeast);
      expect(height, `${height} is over ${atMost}`).toBeLessThanOrEqual(atMost);
    });
  }

  for (const design of DESIGN_RAMPS) {
    describe(`given the design's ${design.name} ramp`, () => {
      it("when its crest is read from the ground, then its deck reaches the design height and no more", () => {
        const { plateau, toward } = rampNamed(design.name);
        let peak = 0;
        for (let along = -DESIGN_CREST_HALF_DEPTH; along <= DESIGN_CREST_HALF_DEPTH; along += SAMPLE_STEP / 2) {
          peak = Math.max(peak, ground.heightAt(plateau.x + toward.x * along, plateau.z + toward.z * along, 0));
        }
        expect(peak, `the deck peaks at ${peak}`).toBeGreaterThanOrEqual(design.height - PEAK_SLACK);
        expect(peak, `the deck peaks at ${peak}`).toBeLessThanOrEqual(design.height + HEIGHT_TOLERANCE);
      });

      it("when its long run is read from the ground by its slope, then it is the design length", () => {
        const nearPoint = onAxis(design.name, -RUN_PROBE_INSET);
        const farPoint = onAxis(design.name, -(design.length - RUN_PROBE_INSET));
        const near = ground.heightAt(nearPoint.x, nearPoint.z, 0);
        const far = ground.heightAt(farPoint.x, farPoint.z, 0);
        const run = (design.height * (design.length - 2 * RUN_PROBE_INSET)) / (near - far);
        expect(Math.abs(run - design.length), `the long run is ${run.toFixed(2)} m`).toBeLessThan(0.1);
      });

      for (const { label, across, atLeast, atMost } of DECK_SECTION_CASES) {
        it(`when the floor is read ${label}, then it is the 4 m wide deck with 3 m side planes`, () => {
          const { plateau, toward } = rampNamed(design.name);
          for (const side of [-1, 1]) {
            const height = ground.heightAt(plateau.x - toward.z * side * across, plateau.z + toward.x * side * across, 0);
            expect(height, `${height} is under ${atLeast} of the design height`).toBeGreaterThanOrEqual(atLeast * design.height);
            expect(height, `${height} is over ${atMost} of the design height`).toBeLessThanOrEqual(atMost * design.height);
          }
        });
      }

      it("when the floor is read either side of its crest, then it rises toward the wall: level beyond the lip, climbing on the middle side, the deck farther out than the foot", () => {
        const { plateau, toward } = rampNamed(design.name);
        const wallSide = onAxis(design.name, RAMP_PROBE);
        const middleSide = onAxis(design.name, -RAMP_PROBE);
        const foot = { x: plateau.x - toward.x * (design.length + DESIGN_CREST_HALF_DEPTH), z: plateau.z - toward.z * (design.length + DESIGN_CREST_HALF_DEPTH) };
        expect(ground.heightAt(wallSide.x, wallSide.z, 0), "the wall side of the crest is not level").toBeLessThan(LEVEL);
        expect(ground.heightAt(middleSide.x, middleSide.z, 0), "the middle side of the crest is not climbing").toBeGreaterThan(design.height / 2);
        expect(Math.hypot(plateau.x, plateau.z), "the foot is nearer the wall than the deck").toBeGreaterThan(Math.hypot(foot.x, foot.z));
      });
    });
  }

  it("when every flat top is read, then each corner of it stands at least 4 m inside the wall", () => {
    for (const [index, p] of DERBY_PLATEAUS.entries()) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const reach = Math.hypot(p.x + sx * p.halfX, p.z + sz * p.halfZ);
          expect(reach, `rise ${index}: a corner of its top is ${(radius - reach).toFixed(2)} m from the wall`).toBeLessThanOrEqual(radius - DESIGN_SETBACK);
        }
      }
    }
  });

  it("when the middle of the bowl is read, then no ramp, pit or scrap rise lifts it over a feature's height", () => {
    const rises = DERBY_PLATEAUS.filter((p) => p !== DERBY_TABLE_TOP);
    for (let z = -MIDDLE_RADIUS; z <= MIDDLE_RADIUS; z += SAMPLE_STEP) {
      for (let x = -MIDDLE_RADIUS; x <= MIDDLE_RADIUS; x += SAMPLE_STEP) {
        if (Math.hypot(x, z) >= MIDDLE_RADIUS) continue;
        for (const [index, p] of rises.entries()) expect(plateauHeight(p, x, z), `rise ${index} lifts the middle at (${x}, ${z})`).toBeLessThanOrEqual(FEATURE_HEIGHT);
      }
    }
  });

  it("when every pair of rises is read, then their parts over a feature's height stand 3 m apart", () => {
    const parts = DERBY_PLATEAUS.map((p) => {
      const cells: [number, number][] = [];
      for (let z = -gridHalf; z <= gridHalf; z += SAMPLE_STEP) for (let x = -gridHalf; x <= gridHalf; x += SAMPLE_STEP) if (plateauHeight(p, x, z) > FEATURE_HEIGHT) cells.push([x, z]);
      return cells;
    });
    for (const [i, a] of parts.entries()) {
      for (const [j, b] of parts.entries()) {
        if (j <= i) continue;
        let nearest = Infinity;
        for (const [ax, az] of a) for (const [bx, bz] of b) nearest = Math.min(nearest, Math.hypot(ax - bx, az - bz));
        expect(nearest, `rises ${i} and ${j} stand ${nearest.toFixed(2)} m apart`).toBeGreaterThanOrEqual(FEATURE_GAP);
      }
    }
  });
});

/** The floor's own height (m) at a point, between its grid's nodes, whatever solid stands there: behind a box that stands against the wall the ground answers the box's top, which is no rise. */
function floorAt(x: number, z: number): number {
  const nodes = 2 * gridHalf + 1;
  const i = Math.max(0, Math.min(nodes - 2, Math.floor(x + gridHalf)));
  const j = Math.max(0, Math.min(nodes - 2, Math.floor(z + gridHalf)));
  const [u, w] = [x + gridHalf - i, z + gridHalf - j];
  const at = (di: number, dj: number): number => ground.heights[(j + dj) * nodes + i + di]!;
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - w) + (at(0, 1) * (1 - u) + at(1, 1) * u) * w;
}

describe("given each prop of the arena", () => {
  it("when the floor under and around its box is read, then it is level, so the prop stands on flat ground and never beside a ramp", () => {
    for (const prop of props) {
      const reach = Math.hypot(prop.hx, prop.hz) + LEVEL_MARGIN;
      const heights: number[] = [];
      for (let x = prop.x - reach; x <= prop.x + reach; x += SAMPLE_STEP) {
        for (let z = prop.z - reach; z <= prop.z + reach; z += SAMPLE_STEP) {
          if (isWithin(prop, x, z, LEVEL_MARGIN)) heights.push(floorAt(x, z));
        }
      }
      expect(Math.max(...heights) - Math.min(...heights), `the ${prop.kind} at (${prop.x}, ${prop.z}) has a rise within ${LEVEL_MARGIN} m of it`).toBeLessThan(LEVEL);
    }
  });

  const heightCases = [
    { kind: DERBY_PROP.tyres, height: 1.5 },
    { kind: DERBY_PROP.tyres, height: 2 },
    { kind: DERBY_PROP.container, height: 2.4 },
    { kind: DERBY_PROP.container, height: 1.8 },
  ];
  for (const { kind, height } of heightCases) {
    it(`when the ${kind} boxes are read, then one stands ${height} m high`, () => {
      expect(DERBY_BOXES.some((box) => box.kind === kind && box.height === height)).toBeTruthy();
    });
  }

  it("when the walls are read, then the ring is closed: every wall piece overlaps the next one's face", () => {
    const wall = DERBY_BOXES.filter((box) => box.kind === DERBY_PROP.wall);
    expect(wall.length).toBe(DERBY_ARENA.wallPieces);
    for (const [index, piece] of wall.entries()) {
      const next = wall[(index + 1) % wall.length]!;
      const along = piece.hz + 0.01;
      const end = { x: piece.x + Math.sin(piece.yaw) * along, z: piece.z + Math.cos(piece.yaw) * along };
      expect(isWithin(next, end.x, end.z, 0), `wall piece ${index} ends in a gap`).toBeTruthy();
    }
  });
});

/** A lying truck's footprint (m): half width and half length; how far past a box's middle toward the wall it lies, and its headings off the box's own (rad). */
const LYING_HALF = { width: 0.75, length: 2.16 };
const PAST_MIDDLE = [0.1, 0.5, 1.2];
const LYING_TURNS = [0, 0.4, 0.8, 1.2, Math.PI / 2];

describe("given a wreck at rest on a tyre stack, a container, a pad or a K-rail that stands against the ring wall, its middle past the box's toward the wall", () => {
  it("when the box pushes it out by its side, then never toward the wall behind the box", () => {
    const foot = new Float64Array(FOOT_SIZE);
    const hit = new Float64Array(FF_SIZE);
    const { bodies } = ground;
    const prisms = Array.from({ length: bodies.count }, (_, patch) => patch).filter((patch) => bodies.q[patch * Q_STRIDE + Q_KIND] === PRISM);
    const misses = new Misses();
    let read = 0;
    for (const [id, box] of DERBY_BOXES.entries()) {
      if (box.kind === DERBY_PROP.wall) continue;
      const reach = Math.hypot(box.x, box.z);
      const [outX, outZ] = [box.x / reach, box.z / reach];
      for (const past of PAST_MIDDLE) {
        for (const turn of LYING_TURNS) {
          const heading = box.yaw + turn;
          foot[FOOT_X] = foot[FOOT_MX] = box.x + outX * past;
          foot[FOOT_Z] = foot[FOOT_MZ] = box.z + outZ * past;
          foot[FOOT_RX] = Math.cos(heading);
          foot[FOOT_RZ] = -Math.sin(heading);
          foot[FOOT_FX] = Math.sin(heading);
          foot[FOOT_FZ] = Math.cos(heading);
          foot[FOOT_HW] = LYING_HALF.width;
          foot[FOOT_HL] = LYING_HALF.length;
          must(footFace(bodies.p, prisms[id]! * P_STRIDE, foot, 0, 0, SLICE_SECONDS, hit), `the wreck lies on ${box.kind} ${id}`);
          const outward = hit[FF_NX]! * outX + hit[FF_NZ]! * outZ;
          read++;
          if (outward > 1e-9) misses.note(`${box.kind} ${id}, ${past} m past its middle, turned ${turn.toFixed(1)}: pushed ${outward.toFixed(2)} toward the wall`);
        }
      }
    }
    expect(read, "poses read").toBeGreaterThan(0);
    expect(misses.count, misses.report("boxes that push a wreck toward the wall")).toBe(0);
  });
});

describe("given a wreck that has sunk wholly below the floor beside a solid of the arena", () => {
  afterEach(() => setGround(null));
  const wallPiece = DERBY_BOXES.filter((box) => box.kind === DERBY_PROP.wall).reduce((nearest, piece) => (Math.hypot(piece.x - BARE_WALL.x, piece.z - BARE_WALL.z) < Math.hypot(nearest.x - BARE_WALL.x, nearest.z - BARE_WALL.z) ? piece : nearest));
  const solidCases = [
    { label: "the ring wall", box: wallPiece },
    { label: "a container", box: DERBY_BOXES.find((box) => box.kind === DERBY_PROP.container)! },
    { label: "a crash pad", box: DERBY_BOXES.find((box) => box.kind === DERBY_PROP.pad)! },
  ];
  for (const { label, box } of solidCases) {
    it(`when it is driven into ${label} for one slice, then the solid meets it and its speed into the solid is cut`, () => {
      const outward = { x: Math.sin(Math.atan2(box.x, box.z)), z: Math.cos(Math.atan2(box.x, box.z)) };
      const startRadius = Math.hypot(box.x, box.z) - box.hx - NOSE_BEHIND_FACE;
      const car = makeCar("shape");
      launch(car, outward.x * startRadius, outward.z * startRadius, Math.atan2(outward.x, outward.z), outward.x * DRIVE_MPS, outward.z * DRIVE_MPS);
      car.group.position.y = -SUNK_DEPTH;
      let meetings = 0;
      const hits = { knock() {}, fx() {}, wall: () => (meetings += 1) };
      arenaWorld([car], hits).ground.contact(car, 0, hits, SLICE_SECONDS);
      expect(meetings, `the sunk car met nothing of ${label}`).toBeGreaterThan(0);
      expect(car.velocity.x * outward.x + car.velocity.z * outward.z, "its speed into the solid was not cut").toBeLessThan(DRIVE_MPS);
    });
  }
});
