import { hypot2 } from "../../kernel/physics-core.js";
import { wallBoxes } from "../../world/openworld/interior-draft.ts";
import { ceilingOver, lookKind, PARTY_WALL, SHELL_WALL, type FurnishingKind, type InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { ROOM_LIGHT } from "./interior-constants.ts";

/** A room's light sources and bounds in the plan's local frame (x toward the street, y up, z across). */
export type RoomLight = {
  ambient: number;
  /** x, y, z, r, g, b (colour times power), level, per lamp or screen. */
  fixtures: Float32Array;
  fixtureCount: number;
  /** Centre x, y, z, inward normal x, z, area (m²), level, per window pane. */
  panes: Float32Array;
  paneCount: number;
  /** minX, minY, minZ, maxX, maxY, maxZ, per wall that is not the ground floor's envelope, level by level: level l's from `boxFrom[l]` up to `boxFrom[l + 1]`. */
  boxes: Float32Array;
  boxFrom: Int32Array;
  /** Per lamp or screen, the wall that last stood in its way, tried first for the next corner; -1 for none yet. */
  lastWall: Int32Array;
  /** Floor y and ceiling y, per level. */
  levels: Float32Array;
  levelCount: number;
  /** The inner faces of the street and back walls, and of the party walls, are this far (m) from the plan's middle. */
  halfDepth: number;
  halfWidth: number;
};

const FIXTURE = 7;
const PANE = 7;
const BOX = 6;
/** The order a wall is tried in, by axis: a wall stands the storey's whole height, so its height rules out least. */
const TRIED = Uint8Array.of(0, 2, 1);
const SCREEN_COLOUR = [0.55, 0.8, 1.0] as const;
const MONITOR_POWER = 1.5;
const DESK_SCREEN_POWER = 0.8;
const DESK_SCREEN_HEIGHT = 0.9;
/** A corner this far (m) or less under a floor's top belongs to that floor's level. */
const LEVEL_SLACK = 0.1;

/** The corner being baked (position, normal) and the vector from it to the fixture tested: scratch the calls below read, so a double is not boxed to cross each call. */
const C = new Float64Array(9);

/** 0.4 hard against a wall, floor or ceiling, 1 from 0.9 m away: the darkening of corners and edges. */
function edge(distance: number): number {
  const t = Math.max(0, Math.min(1, distance / 0.9));
  return 0.4 + 0.6 * t * t * (3 - 2 * t);
}

/** Whether the wall `box` stands between the corner at p (`C`[0..2]) and the point p + l (`C`[6..8]). */
function crosses(boxes: Float32Array, box: number): boolean {
  let near = 0.02;
  let far = 0.98;
  for (let tried = 0; tried < 3; tried++) {
    const axis = TRIED[tried]!;
    const from = C[axis]!;
    const along = C[6 + axis]!;
    const toLow = boxes[box * BOX + axis]! - from;
    const toHigh = boxes[box * BOX + 3 + axis]! - from;
    // Both ends on one side of the wall: no division needed.
    if ((toLow > 0 && toLow > along) || (toHigh < 0 && toHigh < along)) return false;
    if (Math.abs(along) < 1e-6) {
      if (toLow > 0 || toHigh < 0) return false;
      continue;
    }
    const a = toLow / along;
    const b = toHigh / along;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return false;
  }
  return true;
}

/** Whether a wall of `level` stands between the corner at p (`C`[0..2]) and fixture `fixture` at p + l (`C`[6..8]). */
function blocked(light: RoomLight, level: number, fixture: number): boolean {
  const last = light.lastWall[fixture]!;
  if (last >= 0 && crosses(light.boxes, last)) return true;
  const end = light.boxFrom[level + 1]!;
  for (let box = light.boxFrom[level]!; box < end; box++) {
    if (!crosses(light.boxes, box)) continue;
    light.lastWall[fixture] = box;
    return true;
  }
  return false;
}

/** The light at one corner: lamp r, g, b (0 to 1) and daylight (0 to 1) into `out[at..at+3]`. `furniture`: a corner of a furnishing, shaded toward the floor. */
export function bakeCorner(light: RoomLight, px: number, py: number, pz: number, nx: number, ny: number, nz: number, furniture: boolean, out: Float32Array, at: number): void {
  C[0] = px;
  C[1] = py;
  C[2] = pz;
  C[3] = nx;
  C[4] = ny;
  C[5] = nz;
  bake(light, furniture, out, at);
}

function bake(light: RoomLight, furniture: boolean, out: Float32Array, at: number): void {
  const px = C[0]!;
  const py = C[1]!;
  const pz = C[2]!;
  const nx = C[3]!;
  const ny = C[4]!;
  const nz = C[5]!;
  let level = 0;
  for (let l = 1; l < light.levelCount; l++) if (py >= light.levels[l * 2]! - LEVEL_SLACK) level = l;
  const floorY = light.levels[level * 2]!;
  const ceilingY = light.levels[level * 2 + 1]!;
  let r = light.ambient;
  let g = light.ambient;
  let b = light.ambient;
  for (let f = 0; f < light.fixtureCount; f++) {
    const o = f * FIXTURE;
    if (light.fixtures[o + 6] !== level) continue;
    const lx = light.fixtures[o]! - px;
    const ly = light.fixtures[o + 1]! - py;
    const lz = light.fixtures[o + 2]! - pz;
    const d2 = lx * lx + ly * ly + lz * lz;
    const d = Math.sqrt(d2);
    if (d < 1e-4) continue;
    const facing = Math.max(0, (nx * lx + ny * ly + nz * lz) / d);
    C[6] = lx;
    C[7] = ly;
    C[8] = lz;
    if (facing === 0 || blocked(light, level, f)) continue;
    const gain = (facing * (0.35 + 0.65 * Math.max(0, ly / d))) / (d2 + 0.36);
    r += light.fixtures[o + 3]! * gain;
    g += light.fixtures[o + 4]! * gain;
    b += light.fixtures[o + 5]! * gain;
  }
  // A surface is not darkened by its own plane: each pair of bounds counts by how far the corner's normal is from that axis.
  const upDown = 1 - (1 - edge(py - floorY) * edge(ceilingY - py)) * (1 - Math.abs(ny));
  const frontBack = 1 - (1 - edge(light.halfDepth - px) * edge(px + light.halfDepth)) * (1 - Math.abs(nx));
  const sides = 1 - (1 - edge(light.halfWidth - pz) * edge(pz + light.halfWidth)) * (1 - Math.abs(nz));
  let open = upDown * frontBack * sides;
  if (furniture) open *= 0.6 + 0.4 * Math.min(1, Math.max(0, (py - floorY) / 0.3));
  let day = 0.06;
  for (let p = 0; p < light.paneCount; p++) {
    const o = p * PANE;
    if (light.panes[o + 6] !== level) continue;
    const wx = light.panes[o]! - px;
    const wy = light.panes[o + 1]! - py;
    const wz = light.panes[o + 2]! - pz;
    const r2 = wx * wx + wy * wy + wz * wz;
    const w = Math.sqrt(r2);
    if (w < 1e-4) continue;
    const toPane = Math.max(0, (nx * wx + ny * wy + nz * wz) / w);
    const through = Math.max(0, -(wx * light.panes[o + 3]! + wz * light.panes[o + 4]!) / w);
    day += (light.panes[o + 5]! * toPane * through) / (Math.PI * r2 + 1);
  }
  out[at] = (1 - Math.exp(-r)) * open;
  out[at + 1] = (1 - Math.exp(-g)) * open;
  out[at + 2] = (1 - Math.exp(-b)) * open;
  out[at + 3] = Math.min(1, day) * open;
}

/** The furnishings lit in a colour of their own (`Furnishing.tint`): how strongly, and how far up the piece (a share of its height) the light comes from. */
const TINTED_LIGHT: Partial<Record<FurnishingKind, { power: number; up: number }>> = {
  spotlight: { power: 9, up: 0 },
  neonName: { power: 3, up: 0.5 },
  neonTube: { power: 3, up: 0.5 },
  chandelier: { power: 13, up: 0.4 },
  fringeLamp: { power: 5, up: 0.85 },
  sconce: { power: 2.5, up: 0.6 },
  candleRack: { power: 2.5, up: 1 },
  stainedGlass: { power: 9, up: 0.5 },
  lantern: { power: 11, up: 0.05 },
};

/** An sRGB colour's channel at `shift` as the light it gives. */
const channel = (hex: number, shift: number): number => (((hex >> shift) & 255) / 255) ** 2.2;
const lightOf = (hex: number): readonly [number, number, number] => [channel(hex, 16), channel(hex, 8), channel(hex, 0)];

/** The light sources and bounds of `plan`: every `lamp` (a TV lights its room only while it is on: `screens/tv-light.ts`), a reception's `monitor`, a screen for each `desk`, every window pane, every wall above the ground floor's envelope. Built once per plan. */
export function lightingOf(plan: InteriorPlan): RoomLight {
  const fixtures: number[] = [];
  const panes: number[] = [];
  const boxes: number[] = [];
  const boxFrom = [0];
  const source = (x: number, y: number, z: number, colour: readonly [number, number, number], power: number, level: number): void => {
    fixtures.push(x, y, z, colour[0] * power, colour[1] * power, colour[2] * power, level);
  };
  for (const f of plan.furnishings) {
    const room = ROOM_LIGHT[lookKind(plan.kind, f.level)];
    const x = plan.depth / 2 - f.deep;
    const floor = plan.floors[f.level]!;
    const tinted = TINTED_LIGHT[f.kind];
    if (tinted !== undefined) source(x, floor + f.lift + f.height * tinted.up, f.across, lightOf(f.tint), tinted.power, f.level);
    else if (f.kind === "lamp") source(x, floor + f.lift, f.across, f.tint === 0 ? room.color : lightOf(f.tint), room.power, f.level);
    else if (f.kind === "monitor") source(x, floor + f.lift + f.height / 2, f.across, SCREEN_COLOUR, MONITOR_POWER, f.level);
    else if (f.kind === "desk") source(x, floor + DESK_SCREEN_HEIGHT, f.across, SCREEN_COLOUR, DESK_SCREEN_POWER, f.level);
  }
  for (const p of plan.panes) {
    const x0 = plan.depth / 2 - p.deep0;
    const x1 = plan.depth / 2 - p.deep1;
    const dx = x1 - x0;
    const dz = p.across1 - p.across0;
    const length = hypot2(dx, dz);
    if (length === 0) continue;
    const cx = (x0 + x1) / 2;
    const cz = (p.across0 + p.across1) / 2;
    let nx = -dz / length;
    let nz = dx / length;
    // The normal that points to the plan's middle is the inward one.
    if (nx * -cx + nz * -cz < 0) {
      nx = -nx;
      nz = -nz;
    }
    panes.push(cx, (p.y0 + p.y1) / 2, cz, nx, nz, length * (p.y1 - p.y0), p.level);
  }
  for (let level = 0; level < plan.floors.length; level++) {
    for (const wall of plan.walls) {
      if (wall.shell || wall.level !== level) continue;
      for (const b of wallBoxes(wall, plan.floors[level]!, ceilingOver(plan.floors, plan.topCeiling, level))) {
        boxes.push(plan.depth / 2 - b.deep1, b.y0, b.across0, plan.depth / 2 - b.deep0, b.y1, b.across1);
      }
    }
    boxFrom.push(boxes.length / BOX);
  }
  const levels = plan.floors.flatMap((floor, level) => [floor, ceilingOver(plan.floors, plan.topCeiling, level)]);
  return {
    ambient: ROOM_LIGHT[plan.kind].ambient,
    fixtures: Float32Array.from(fixtures),
    fixtureCount: fixtures.length / FIXTURE,
    panes: Float32Array.from(panes),
    paneCount: panes.length / PANE,
    boxes: Float32Array.from(boxes),
    boxFrom: Int32Array.from(boxFrom),
    lastWall: new Int32Array(fixtures.length / FIXTURE).fill(-1),
    levels: Float32Array.from(levels),
    levelCount: plan.floors.length,
    halfDepth: plan.depth / 2 - SHELL_WALL,
    halfWidth: plan.width / 2 - PARTY_WALL,
  };
}
