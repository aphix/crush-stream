import { afterEach, describe, expect, it } from "vitest";
import { LAMP_CODE, STREET_LAMP, STREET_LAMP_GRID, STREET_LAMP_GROUND, StreetLamps, type LampHead } from "./street-lamps.ts";

const HEADS: readonly LampHead[] = [
  { x: 0, y: 3.8, z: 0, size: 1 },
  { x: 14, y: 4.4, z: 0, size: 1 },
  { x: 300, y: 3.8, z: -90, size: 1 },
];
let lamps: StreetLamps | null = null;

/** The globes a shader finds for a fragment at (x, z), by its own arithmetic on the shared grid, the nearest to its square first. */
function headsAt(x: number, z: number): LampHead[] {
  const { image } = STREET_LAMP_GRID.value;
  const { x: lowX, y: lowZ, z: perMetre } = STREET_LAMP_GROUND.value;
  const column = Math.min(image.width - 1, Math.max(0, Math.floor((x - lowX) * perMetre)));
  const row = Math.min(image.height - 1, Math.max(0, Math.floor((z - lowZ) * perMetre)));
  const step = (STREET_LAMP.reach + 2 / perMetre) / (LAMP_CODE.noOffset - 1);
  return [0, 2].flatMap((lamp) => {
    const [offsets, stands] = (image.data as Float32Array).subarray(4 * (row * image.width + column) + lamp);
    const size = (stands! % LAMP_CODE.sizes) / LAMP_CODE.size;
    if (size === 0) return [];
    const metres = (code: number): number => (code - LAMP_CODE.noOffset) * step * size;
    return [{ x: lowX + (column + 0.5) / perMetre + metres(Math.floor(offsets! / LAMP_CODE.offsets)), y: Math.floor(stands! / LAMP_CODE.sizes) / LAMP_CODE.heights - LAMP_CODE.lowest, z: lowZ + (row + 0.5) / perMetre + metres(offsets! % LAMP_CODE.offsets), size }];
  });
}
const headAt = (x: number, z: number): LampHead | null => headsAt(x, z)[0] ?? null;
const placed = (heads = HEADS): StreetLamps => (lamps = new StreetLamps(new Map(heads.map((head, at) => [at, head]))));

describe("given a course's street lamps laid in the grid the shaders read", () => {
  afterEach(() => {
    lamps?.dispose();
    lamps = null;
  });

  it("when two lamps reach a square and a third stands behind them, then the square holds the two nearest, whichever was laid first, and where one alone reaches, that one", () => {
    const row = [{ x: 0, y: 4, z: 0, size: 1 }, { x: 13, y: -3, z: 0, size: 1.5 }, { x: -11, y: 60, z: 0, size: 1 }];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
      placed(order.map((lamp) => row[lamp]!));
      const [first, second, ...more] = headsAt(3, 0);
      expect(first!.x, `${order}: the nearest`).toBeCloseTo(0, 1);
      expect(second!.x, `${order}: the next`).toBeCloseTo(13, 1);
      expect(second!.y, `${order}: its height`).toBeCloseTo(-3, 1);
      expect(second!.size, `${order}: its size`).toBeCloseTo(1.5, 1);
      expect(more, `${order}: no third`).toHaveLength(0);
      lamps!.dispose();
    }
    placed([row[0]!]);
    expect(headsAt(3, 0), "one lamp alone").toHaveLength(1);
  });

  it("when a spot between two lamps is asked for, then it takes the nearer one's globe, to a few centimetres, and a spot far from all of them none", () => {
    placed();
    for (const [x, z, lamp] of [[2, 1, 0], [-9, 3, 0], [11, -2, 1], [22, 4, 1], [305, -95, 2]] as const) {
      const head = headAt(x, z);
      expect(head, `a lamp for ${x}, ${z}`).not.toBeNull();
      expect(head!.x, `its x at ${x}, ${z}`).toBeCloseTo(HEADS[lamp]!.x, 1);
      expect(head!.y, `its height at ${x}, ${z}`).toBeCloseTo(HEADS[lamp]!.y, 1);
      expect(head!.z, `its z at ${x}, ${z}`).toBeCloseTo(HEADS[lamp]!.z, 1);
    }
    expect(headAt(150, -40), "in the dark between").toBeNull();
    expect(headAt(-5000, 5000), "off the grid").toBeNull();
  });

  // mutation: sed -i 's/^      if (this.broken.has(index)) continue;$//' src/game/vehicle/street-lamps.ts
  it("when a lamp is knocked over, then its street is dark but where the next lamp reaches, and it is lit again once it stands", () => {
    const street = placed();
    street.follow(0, true);
    expect(headAt(-6, 0), "round the broken lamp").toBeNull();
    expect(headAt(5, 0)!.x, "where its neighbour reaches").toBeCloseTo(14, 1);
    street.follow(0, false);
    expect(headAt(-6, 0)!.x, "standing again").toBeCloseTo(0, 1);
  });

  it("when the power is cut at a lamp, then its street is dark until it is back", () => {
    const street = placed();
    street.darken((x) => x < 5);
    expect(headAt(-6, 0), "without power").toBeNull();
    expect(headAt(22, 4)!.x, "its neighbour").toBeCloseTo(14, 1);
    street.darken(() => false);
    expect(headAt(-6, 0)!.x, "with power again").toBeCloseTo(0, 1);
  });

  it("when another prop than a lamp breaks, then the grid is not sent again", () => {
    const street = placed();
    const sent = STREET_LAMP_GRID.value.version;
    street.follow(99, true);
    expect(STREET_LAMP_GRID.value.version, "a prop that is no lamp").toBe(sent);
    street.follow(1, true);
    expect(STREET_LAMP_GRID.value.version, "control: a lamp").toBeGreaterThan(sent);
  });

  it("when a course is kilometres wide, then the grid stays within 256 squares a side and still holds every lamp", () => {
    placed([{ x: -1500, y: 4, z: 0, size: 1 }, { x: 1500, y: 4, z: 900, size: 1 }]);
    expect(Math.max(STREET_LAMP_GRID.value.image.width, STREET_LAMP_GRID.value.image.height)).toBeLessThanOrEqual(256);
    expect(headAt(1500 + STREET_LAMP.reach / 2, 900)!.x, "the far lamp").toBeCloseTo(1500, 0);
  });

  it("when the course is left, then nothing is lit", () => {
    placed().dispose();
    expect(headAt(0, 0)).toBeNull();
  });
});
