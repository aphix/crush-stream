import { describe, expect, it } from "vitest";
import { once } from "../kernel/scalar.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { drawCity } from "./city-plan.ts";

const lots = once(layOutLots);
const plan = once(() => drawCity(lots()));

/** The boxes a path is made of, as west, north, east, south. */
function boxesOf(path: string): number[][] {
  return [...path.matchAll(/M(-?[\d.]+) (-?[\d.]+)H(-?[\d.]+)V(-?[\d.]+)H/g)].map(([, west, north, east, south]) => [Number(west), Number(north), Number(east), Number(south)]);
}

/** Whether a box of `path` has (x, z) on it. */
const isOn = (path: string, x: number, z: number): boolean => boxesOf(path).some(([west, north, east, south]) => x >= west! && x <= east! && z >= north! && z <= south!);

describe("given the drawing of the town", () => {
  it("when a building inside the walls is looked up on it, then it is drawn where it stands, a home with the homes and a shop with the rest, and nothing beyond the walls is drawn", () => {
    const { west, north, width, depth, homes, others } = plan();
    const inside = lots().buildings.filter(({ x, z }) => Math.abs(x) < width / 2 && Math.abs(z) < depth / 2);
    expect(inside.length, "buildings inside the walls").toBeGreaterThan(100);
    const drawn = [...boxesOf(homes), ...boxesOf(others)];
    expect(drawn.length, "one box a building").toBe(inside.length);
    expect(inside.filter(({ x, z }) => !isOn(homes, x, z) && !isOn(others, x, z)), "not drawn").toHaveLength(0);
    expect(drawn.filter((box) => box[0]! < west || box[1]! < north || box[2]! > west + width || box[3]! > north + depth), "over the sheet's edge").toHaveLength(0);
  });

  it("when a shop's front door is looked up, then the shop is drawn beside it, and the middle of a street and of the park have no building", () => {
    const { homes, others, park, streets, avenues } = plan();
    const bodega = lots().places.find(({ name }) => name === "Bodega Supreme")!;
    expect(isOn(others, bodega.x, bodega.z), "the bodega among the shops").toBe(true);
    expect(isOn(homes, bodega.x, bodega.z), "and not among the homes").toBe(false);
    const corner = [avenues[1]!.at, streets[1]!.at] as const;
    expect(isOn(others, ...corner) || isOn(homes, ...corner), "a building on 9th and Tasker").toBe(false);
    expect(isOn(park, 0, 0), "the park in the middle of town").toBe(true);
  });

  it("when its streets are read, then they have their names from west to east and from north to south", () => {
    const { avenues, streets } = plan();
    expect(avenues.map(({ name }) => name).join(", ")).toBe("10th St, 9th St, 8th St, 7th St");
    expect(streets.map(({ name }) => name).join(", ")).toBe("Morris St, Tasker St, Moore St, Mifflin St");
    expect(avenues[0]!.at, "10th is west of 7th").toBeLessThan(avenues[3]!.at);
    expect(streets[0]!.at, "Morris is north of Mifflin").toBeLessThan(streets[3]!.at);
  });
});
