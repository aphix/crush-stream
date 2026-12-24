import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { AI_EVERY_SLICE } from "../ai/constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HudStore } from "../hud/hud-store.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { BUMPER_F } from "../vehicle/constants.ts";
import { carClass } from "../vehicle/vehicle-classes.ts";
import { TRACK_ID } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { CrashEngine } from "./engine.ts";
import { element, stubBrowser } from "./engine-headless.test-util.ts";

const FRAME = 1 / FRAME_HZ;
const RACE_SECONDS = 3;

describe("given the real engine drawing a city race and then the derby", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  /** The direct children of the engine's scene that the renderer found hidden in its last draw of it. */
  let hiddenWhenDrawn: string[] = [];
  let arenaDrawn = false;
  /** Per wheel-batch draw (`WheelBatch.meshes`, the shadow prisms last): whether the graph the renderer last drew held it. */
  let wheelDrawsInGraph = "";
  const scene = (): CrashEngine["scene"] => engine["scene"];
  /** Frames with the warm-ups `queueWarm` starts ended between them, as the browser's loop lets them. */
  const run = async (seconds: number): Promise<void> => {
    for (let i = 0; i < seconds * FRAME_HZ; i++) {
      engine.advance(FRAME, { frameDt: FRAME });
      await engine.warmsIdle();
    }
  };

  beforeAll(async () => {
    stubBrowser();
    engine = new CrashEngine(element(), new HudStore(), element());
    const render = (drawn: THREE.Object3D): void => {
      if (drawn !== scene()) return;
      hiddenWhenDrawn = drawn.children.filter((child) => !child.visible && !(child as THREE.Light).isLight).map((child) => child.name || child.type);
      arenaDrawn = drawn.children.includes(engine["arena"]) && engine["arena"].visible;
      wheelDrawsInGraph = engine["wheels"].meshes
        .map((mesh) => {
          let p: THREE.Object3D | null = mesh;
          while (p && p !== drawn) p = p.parent;
          return p === drawn;
        })
        .join();
    };
    Object.assign(engine["renderer"], { render, compile() {}, compileAsync: () => Promise.resolve() });
    await engine.ready;
    engine.fadeScenes = false;
    engine.toggleRace();
    engine.raceCommand({ type: "program", options: { trackId: TRACK_ID.city, laps: 1, aiCount: 3, police: false, aggression: 0.5, aiDifficulty: AI_EVERY_SLICE, spectate: false, noReset: false } });
    engine.raceCommand({ type: "start" });
    await run(RACE_SECONDS);
  });
  afterAll(() => {
    engine.dispose();
    setGround(null);
  });

  it("when the race has run, then the scene the renderer draws holds no hidden child", () => {
    expect(hiddenWhenDrawn).toHaveLength(0);
  });

  it("when the scene is walked, then the arena the race hides is still the scene's own", () => {
    let found = false;
    scene().traverse((object) => void (found ||= object === engine["arena"]));
    expect(found).toBe(true);
  });

  it("when the race has run, then every wheel draw is in the graph the renderer draws, the shadow prisms hidden outside the shadow pass and the designs no car uses included", () => {
    expect(wheelDrawsInGraph).toBe(engine["wheels"].meshes.map(() => true).join());
  });

  it("when the derby is picked, then the arena is drawn in the scene again", async () => {
    expect(arenaDrawn, "the control: the race did not draw it").toBe(false);
    engine["setScene"]("derby");
    await run(1);
    expect(arenaDrawn).toBe(true);
  });

  it("when no car is cut at the scene's parking pass, then the cover draws stay in the graph for the frame a cut car shows them", () => {
    const covers = engine["coverBatch"];
    covers.sync([]);
    expect(covers.meshes.map((mesh) => mesh.visible).join(), "the control: hidden at the pass").toBe("false,false,false");
    scene().sync(true);
    const inGraph = (mesh: THREE.Object3D): boolean => {
      let p: THREE.Object3D | null = mesh;
      while (p && p !== scene()) p = p.parent;
      return p === scene();
    };
    expect(covers.meshes.map(inGraph).join()).toBe("true,true,true");
  });

  const FREED_BY: readonly (readonly [string, (car: DeformableCar) => void])[] = [
    ["a guest's car takes the host's body", (car) => engine.matchCar(1, car.style.id === "pickup" ? "sedan" : "pickup", carClass(car))],
    ["a car is swapped for its slot's", () => engine["rebuildCar"](1)],
  ];
  for (const [how, free] of FREED_BY) {
    it(`when ${how} after it lost its bumper, then the cover draws hold no part of the one freed`, async () => {
      const covers = engine["coverBatch"];
      const car = engine["cars"][1]!;
      car["detachPart"](car["parts"].find((p) => p.name === BUMPER_F)!, 0);
      covers.sync([car]);
      const held = (): number => [covers["paint"], covers["glass"], covers["insides"]].reduce((sum, lane) => sum + lane["covers"].length, 0);
      expect(held(), "the control: parts held").toBeGreaterThan(0);
      free(car);
      expect(engine["cars"][1] === car, "the control: still the same car").toBe(false);
      expect(held(), "parts held once it is freed").toBe(0);
      await engine.warmsIdle();
    });
  }

  it("when a scene is emptied while a car that is only hidden has lost its bumper, then the cover draws hold no part of it", () => {
    const covers = engine["coverBatch"];
    const car = engine["live"]()[0]!;
    car["detachPart"](car["parts"].find((p) => p.name === BUMPER_F)!, 0);
    covers.sync([car]);
    const held = (): number => [covers["paint"], covers["glass"], covers["insides"]].reduce((sum, lane) => sum + lane["covers"].length, 0);
    expect(held(), "the control: parts held").toBeGreaterThan(0);
    car.group.visible = false;
    engine["clearLocal"]();
    car.group.visible = true;
    expect(held(), "parts held once it is emptied").toBe(0);
  });
});
