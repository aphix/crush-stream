import { beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { CivilianArt } from "./civilian-art.ts";
import { FRAME_SECONDS, IN_SIGHT, posesAlongStreet } from "./civilian-art.test-util.ts";
import { FADE_SECONDS, FadeDoors } from "./fade-doors.ts";

const FADE_FRAMES = Math.ceil(FADE_SECONDS / FRAME_SECONDS);

describe("given two residents in the street before the player, one 5 m off", () => {
  let poses: CrowdPoses;
  let art: CivilianArt;
  let doors: FadeDoors;
  beforeEach(() => {
    poses = posesAlongStreet([5, 9]);
    art = new CivilianArt(2, 2);
    art.fades = true;
    doors = new FadeDoors(() => [art.group]);
    draw(FADE_FRAMES + 2);
  });

  function draw(frames = 1, held: Uint8Array | null = null): void {
    for (let f = 0; f < frames; f++) {
      doors.begin();
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS, held);
      art.fadeFrame(FRAME_SECONDS, doors);
      doors.end();
    }
  }
  const doorAt = (): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(doors.mesh.instanceMatrix.array));

  // mutation: sed -i 's/      if (!isGone) this.meshOf(slot).hide(this.indexIn(slot));/      this.meshOf(slot).hide(this.indexIn(slot));/' src/game/present/civilian-art.ts
  it("when she goes in, then she is drawn on for a third of a second behind a door that shuts round her, then no more", () => {
    expect(doors.mesh.count, "control: nobody fades").toBe(0);
    poses.shown[1] = 0;
    draw(FADE_FRAMES + 2);
    expect(art.dummies[0]!.count, "the other has gone").toBe(1);
    poses.shown[0] = 0;
    draw(2);
    expect(art.dummies[0]!.count, "still drawn").toBe(1);
    expect(doors.mesh.count, "her door").toBe(1);
    expect(Math.abs(doorAt().x - poses.x[0]!), "metres off her").toBeLessThan(0.5);
    const early = doors.mesh.instanceColor!.array[0]!;
    draw(FADE_FRAMES / 2);
    expect(doors.mesh.instanceColor!.array[0]!).toBeGreaterThan(early + 0.3);
    draw(FADE_FRAMES);
    expect(doors.mesh.visible).toBe(false);
    expect(art.dummies[0]!.count, "gone").toBe(0);
  });

  // mutation: sed -i '/^        this.meshOf(slot).slide(/d' src/game/present/civilian-art.ts
  it("when she walks in at a door and out of it again, then she walks on through it as she goes, and starts as far inside it as she comes", () => {
    const WALK = 1.4;
    poses.speed[0] = WALK;
    poses.yaw[0] = 0;
    draw();
    poses.shown[0] = 0;
    draw(1);
    const from = doorAt().z;
    draw(FADE_FRAMES - 2);
    expect(doorAt().z - from, "metres she goes on").toBeCloseTo(WALK * (FADE_FRAMES - 2) * FRAME_SECONDS, 2);
    draw(3);
    poses.shown[0] = 1;
    draw(1);
    const started = doorAt().z;
    draw(FADE_FRAMES - 2);
    expect(doorAt().z - started, "metres she comes out of the wall").toBeGreaterThan(0.3);
  });

  // mutation: sed -i 's/=== 1 \&\& poses.activity\[civilian\] !== ACTIVITY.carOut ? -FADE_SECONDS : 0/=== 1 ? 0 : 0/' src/game/present/civilian-art.ts
  it("when she comes out again, then the door opens round her", () => {
    poses.shown[0] = 0;
    draw(FADE_FRAMES + 2);
    poses.shown[0] = 1;
    draw(1);
    expect(doors.mesh.count).toBe(1);
    expect(doors.mesh.instanceColor!.array[0]!).toBeGreaterThan(0.8);
    draw(FADE_FRAMES + 1);
    expect(doors.mesh.visible).toBe(false);
  });

  // mutation: sed -i 's/^    this.wasOut\[civilian\] = 0;/    void civilian;/' src/game/present/civilian-art.ts
  it("when she is knocked down, then nothing of her stands there while her dummy flies, whichever is heard first", () => {
    art.cut(0);
    poses.shown[0] = 0;
    draw();
    expect(doors.mesh.count, "cut, then hidden").toBe(0);
    poses.shown[1] = 0;
    draw();
    expect(doors.mesh.count, "control: the other goes").toBe(1);
    art.cut(1);
    draw();
    expect(doors.mesh.count, "hidden, then cut").toBe(0);
  });

  // mutation: sed -i 's/ \&\& this.slotDoing\[slot\] !== ACTIVITY.carIn / /' src/game/present/civilian-art.ts
  it("when she takes her seat in a car, or a body takes her place, then she does not fade: she is drawn there", () => {
    poses.activity[0] = ACTIVITY.carIn;
    draw();
    poses.shown[0] = 0;
    draw();
    expect(doors.mesh.count, "in her seat").toBe(0);
    draw(1, Uint8Array.of(0, 1));
    expect(doors.mesh.count, "in her body").toBe(0);
  });
});
