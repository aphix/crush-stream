import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { forceCollect } from "../kernel/gc.test-util.ts";
import { drawNextFrame, standInRenderer } from "./gpu-device.test-util.ts";
import { onDisposed, takeApart } from "./let-go.ts";

stubBrowser();

/** A stand-in engine whose car's body calls it before each draw, drawn once by three's WebGPU renderer, which is then disposed; whether anything still holds the engine. */
async function stillHeld(apart: boolean): Promise<boolean> {
  const drawn = async (): Promise<WeakRef<object>> => {
    const { renderer } = await standInRenderer();
    const scene = new THREE.Scene();
    const car = new THREE.Group();
    const engine = { drawn: 0 };
    const [body, wheel] = [1, 2].map(() => new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial()));
    body!.onBeforeRender = () => void engine.drawn++;
    car.add(body!, wheel!);
    scene.add(car);
    for (const mesh of [body!, wheel!]) mesh.frustumCulled = false;
    drawNextFrame(renderer, scene, new THREE.PerspectiveCamera());
    expect(engine.drawn, "control: the engine was asked").toBeGreaterThan(0);
    if (apart) takeApart(scene);
    await renderer.dispose();
    return new WeakRef(engine);
  };
  const engine = await drawn();
  // A reference read in this turn is kept to its end.
  await delay(0);
  forceCollect();
  return engine.deref() !== undefined;
}

describe("given an engine whose WebGPU renderer is disposed as the player picks WebGL", () => {
  it("when its scene is left whole, then three still holds it through the last mesh it drew (control); taken apart, nothing does", async () => {
    expect(await stillHeld(false), "whole").toBe(true);
    expect(await stillHeld(true), "taken apart").toBe(false);
  });
});

describe("given a car's paint that is to free more as it goes", () => {
  it("when it is disposed, twice, then what was left with it runs once, and the paint keeps no listener that knows the car", () => {
    const paint = new THREE.MeshStandardMaterial();
    const free = vi.fn();
    onDisposed(paint, free);
    expect(free, "before").not.toHaveBeenCalled();
    paint.dispose();
    paint.dispose();
    expect(free, "runs").toHaveBeenCalledTimes(1);
    expect(Object.values(Reflect.get(paint, "_listeners") as object).flat(), "listeners left").toHaveLength(0);
  });
});
