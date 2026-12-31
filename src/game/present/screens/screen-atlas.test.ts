import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { phoneCell, SCREEN_CELLS, SCREEN_GRID, turnScreens } from "./screen-atlas.ts";
import { LOOP, LOOPS, PHONE_LOOP, PHONE_LOOPS, PICTURE } from "./screen-pictures.ts";

/** The most a screen's brightness may change from one picture to the next (of 1): from a tenth on, a run of changes counts as flashing (WCAG 2.3.1). */
const FLASH = 0.1;
const linear = (channel: number): number => (channel <= 10 ? channel / 3294 : ((channel / 255 + 0.055) / 1.055) ** 2.4);

/** The relative luminance (0 to 1) of the pictures of a loop, each its mean. */
function luminances(draw: (typeof LOOPS)[number], count: number): number[] {
  return Array.from({ length: count }, (_, at) => {
    const canvas = createCanvas(PICTURE.width, PICTURE.height);
    const pen = canvas.getContext("2d");
    // The drawing calls used are the same in both.
    draw(pen as unknown as CanvasRenderingContext2D, at);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let texel = 0; texel < data.length; texel += 4) sum += 0.2126 * linear(data[texel]!) + 0.7152 * linear(data[texel + 1]!) + 0.0722 * linear(data[texel + 2]!);
    return sum / (data.length / 4);
  });
}

describe("given the pictures the city's screens show", () => {
  it("when each loop is run round, a channel's or a phone's, then no picture is so much brighter or darker than the one before it that it flashes", () => {
    const loops = [...LOOPS.map((draw) => luminances(draw, LOOP)), ...PHONE_LOOPS.map((draw) => luminances(draw, PHONE_LOOP))];
    for (const [at, loop] of loops.entries()) for (const [picture, bright] of loop.entries()) expect(Math.abs(bright - loop[(picture + 1) % loop.length]!), `loop ${at}, after picture ${picture}`).toBeLessThan(FLASH);
  });

  it("when a minute goes by, then every channel's picture moves and stays in the atlas, two channels never show one picture but for the old movie, and a phone's is never a TV's", () => {
    const seen = Array.from(SCREEN_CELLS.value, () => new Set<number>());
    const phones = new Set<number>();
    for (let frame = 0; frame < 60 * FRAME_HZ; frame++) {
      turnScreens(1 / FRAME_HZ);
      for (const [channel, cell] of SCREEN_CELLS.value.entries()) if (channel !== CHANNEL.off) seen[channel]!.add(cell);
      phones.add(phoneCell(4)).add(phoneCell(5));
    }
    const shown = seen.filter((_, channel) => channel !== CHANNEL.off && channel !== CHANNEL.movie);
    const all = [...shown.flatMap((cells) => [...cells]), ...phones];
    expect(shown.every((cells) => cells.size > 1), "every channel moves").toBe(true);
    expect(new Set(all).size, "no picture in two loops").toBe(all.length);
    expect(Math.max(...all), "in the atlas").toBeLessThan(SCREEN_GRID.columns * SCREEN_GRID.rows);
  });
});
