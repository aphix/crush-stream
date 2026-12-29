import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hypot2 } from "../kernel/physics-core.js";
import { setGround } from "./ground.ts";
import { OPENWORLD_ID } from "./openworld/openworld-constants.ts";
import { makeWorld, type World } from "./race-world.test-util.ts";

const FAR = 300;

describe("given the open world's lobby with the player's car and another's", () => {
  let w: World;
  beforeAll(() => {
    w = makeWorld();
    w.race.enter(false, true);
    w.race.showLobby(OPENWORLD_ID);
    w.race["host"].setCarCount(2);
  });
  afterAll(() => {
    w.race.exit();
    setGround(null);
  });

  const at = (car: number) => w.live()[car]!.group.position;
  const apart = (): number => hypot2(at(0).x - at(1).x, at(0).z - at(1).z);

  // mutation: sed -i 's/for (let next = 1; midPlay \&\& next < LOBBY_SPAWNS/for (let next = 1; false \&\& next < LOBBY_SPAWNS/' src/game/engine/engine-race-field.ts
  it("when the other stands on his spawn as he asks to go back there, then he goes to the next one that is free", () => {
    w.race.resetLobbyCar(0);
    const { x, z } = at(0);
    w.live()[0]!.spawnFacing(FAR, FAR, 0, 0);
    w.live()[1]!.spawnFacing(x, z, 0, 0);
    w.race.resetLobbyCar(0);
    expect(apart(), "metres between them").toBeGreaterThan(4);
    expect(hypot2(at(0).x - x, at(0).z - z), "metres from his own spawn").toBeLessThan(30);
  });

  // mutation: sed -i 's/^const ON_SPAWN = 4;/const ON_SPAWN = 6;/' src/game/engine/engine-race-field.ts
  it("when the other stands on its own spawn beside his, as at the start, then he goes to his own", () => {
    const own = w.race["lobbySlot"](0);
    const next = w.race["lobbySlot"](1);
    w.live()[1]!.spawnFacing(next.x, next.z, next.yaw, 0);
    w.race.resetLobbyCar(0);
    expect(hypot2(at(0).x - own.x, at(0).z - own.z), "metres from his own spawn").toBeLessThan(0.01);
  });

  // mutation: sed -i 's/ || this.carDrivesBy(id, sx, sz);/;/' src/game/engine/engine-race-field.ts
  it("when the other drives at the road he is to be put on, then he is put out of its way", () => {
    w.live()[1]!.spawnFacing(FAR, FAR, 0, 0);
    expect(w.race.placeNear(0, -120, -35.6, Math.PI / 2)).toBe(true);
    const { x, z } = at(0);
    w.live()[0]!.spawnFacing(FAR, FAR, 0, 0);
    w.live()[1]!.spawnFacing(x - 15, z, Math.PI / 2, 12);
    expect(w.race.placeNear(0, x, z, Math.PI / 2)).toBe(true);
    const ahead = at(0).x - (x - 15);
    expect(ahead < 0 || ahead > 24, `metres ahead of a car at 12 m/s: ${ahead.toFixed(1)}`).toBe(true);
  });
});
