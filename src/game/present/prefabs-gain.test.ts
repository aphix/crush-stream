import { describe, expect, it } from "vitest";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { gainOf } from "./prefabs.ts";

stubBrowser();

/** A canvas whose 2d context counts its readbacks and answers a mid-grey pixel. */
function readableCanvas(): { canvas: HTMLCanvasElement; readbacks: () => number } {
  let readbacks = 0;
  const canvas = Object.assign(element(), {
    getContext: () => ({
      getImageData: () => {
        readbacks++;
        return { data: new Uint8ClampedArray([128, 128, 128, 255]) };
      },
    }),
  });
  return { canvas, readbacks: () => readbacks };
}

describe("given a procedural surface canvas measured for its gain", () => {
  it("when its gain is asked for again, then the canvas is read back once and the same colour comes back", () => {
    const { canvas, readbacks } = readableCanvas();
    const first = gainOf(canvas);
    const second = gainOf(canvas);
    expect(readbacks(), "readbacks of the canvas").toBe(1);
    expect(second, "the colour the second ask got").toBe(first);
    expect(first.r, "gain of a mid-grey canvas").toBeGreaterThan(1);
  });

  it("when two different canvases are measured, then each is read back once", () => {
    const a = readableCanvas();
    const b = readableCanvas();
    gainOf(a.canvas);
    gainOf(b.canvas);
    expect(a.readbacks() + b.readbacks(), "readbacks of both canvases").toBe(2);
  });
});
