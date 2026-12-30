import { describe, expect, it } from "vitest";
import { launch, makeCar, makeWorld } from "../contact/crash-scenarios.test-util.ts";
import { FINE_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { HIT_PARTS } from "../vehicle/car-core.ts";
import { applyDrive, idleDrive } from "../vehicle/car-drive.ts";
import { HANDLING } from "../vehicle/vehicle-classes.ts";
import { PoseBlend } from "../present/pose-blend.ts";
import { CrashRecorder } from "./engine-record.ts";
import { ClipSim } from "./engine-replay.ts";
import { settleStep, stepWorld } from "./world-step.ts";

/** A step as the engine takes it: the float32 a clip stores. */
const H = Math.fround(1 / FINE_HZ);
/** Each car's speed: a hit the recorder keeps, off the pedals as they are. */
const HEAD_ON_MPS = 13;
/** After this many steps the game writes to the cars: a door swung, a push given, a pane shot, and a torso thrown on another pane. */
const WRITTEN_AT = 300;
const REAR = HIT_PARTS.indexOf("rear");

/** What a car does after a step: where it is, how it moves, its right door's angle, and whether its rear window is cracked or gone. */
function stateOf(car: DeformableCar): number[] {
  const { position } = car.group;
  const rear = car.glassPanes.find((pane) => pane.name === "rear")!;
  return [position.x, position.y, position.z, car.velocity.x, car.velocity.y, car.velocity.z, car.doorHinge(1).theta, ["intact", "cracked", "shattered"].indexOf(rear.state)];
}

describe("given a recorded head-on after which a door was swung, a car pushed, one rear window shot and the other struck by a torso", () => {
  // mutation: sed -i 's/^    this.poked?.(this, POKE.door, side, theta, 0);//' src/game/vehicle/car-parts.ts
  // mutation: sed -i 's/^    this.poked?.(this, POKE.shove, x, y, z);//' src/game/vehicle/car-core.ts
  // mutation: sed -i 's/^    this.poked?.(this, POKE.glass, .*$//' src/game/vehicle/car-glass-break.ts
  // mutation: sed -i 's/^      this.hitGlass(GLASS_NAMES\[code\]!);/      this.shootGlass(GLASS_NAMES[code]!);/' src/game/vehicle/car-parts.ts
  it("when its clip is replayed, then both cars, the door and both windows are after every step what they were", () => {
    const cars = [makeCar(), makeCar()];
    launch(cars[0]!, -5, 0, Math.PI / 2, HEAD_ON_MPS, 0);
    launch(cars[1]!, 5, 0, -Math.PI / 2, -HEAD_ON_MPS, 0);
    const { world } = makeWorld(cars, false, false, null);
    const rec = new CrashRecorder();
    rec.begin("flat", HANDLING.realism, false, cars.length, (i) => `c${i}`, 1);
    world.pairHit = (a, b, hit) => rec.pairHit(a, b, hit);
    const live: number[][] = [];
    for (let s = 0; s < 2 / H; s++) {
      rec.startStep(cars);
      // As the game does every step, its feet off the pedals: tyres and air slow it.
      for (const car of cars) applyDrive(car, idleDrive(), H);
      stepWorld(world, H);
      rec.endStep(cars, H, world.shape, world.loners);
      settleStep(cars, H, false);
      live.push(cars.flatMap(stateOf));
      if (s !== WRITTEN_AT - 1) continue;
      cars[0]!.setDoorOpen(1, 0.6);
      cars[1]!.shove(0.5, 0, 1.2);
      cars[1]!.shootGlass("rear");
      const push = { x: 0, y: 0, z: -3 };
      cars[0]!.hitPart(REAR, 100, push);
      rec.partHit(0, REAR, 100, push.x, push.y, push.z);
    }
    rec.end();
    const clip = rec.ledger.kept[0];
    must(clip, "the head-on made no clip");
    expect([live[WRITTEN_AT]![7], live[WRITTEN_AT]![15]], "both rear windows are cracked and hold").toEqual([1, 1]);
    const from = Math.round(clip.t0 / H);
    const sim = new ClipSim(clip, clip.cars.map((car) => cars[car.slot]!), { dress: () => {}, collide: () => {}, blend: new PoseBlend() });
    sim.restart();
    const strayed: string[] = [];
    let compared = 0;
    while (!sim.done) {
      sim.advanceTo(sim.time + 1e-6);
      const now = cars.flatMap(stateOf);
      const then = live[from + sim.step - 1]!;
      compared++;
      const at = now.findIndex((value, k) => value !== then[k]);
      if (at >= 0) strayed.push(`step ${sim.step}, number ${at}: ${now[at]} for ${then[at]}`);
    }
    expect(from + compared, "steps compared, past the writes").toBeGreaterThan(WRITTEN_AT + 60);
    expect(strayed.length, strayed[0]).toBe(0);
  });
});
