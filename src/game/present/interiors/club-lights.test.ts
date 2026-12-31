import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { must } from "../../kernel/must.test-util.ts";
import { planInterior } from "../../world/openworld/interior-plan.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { danceFloorOf } from "../../world/openworld/interior-aisle.ts";
import { ROOM_LOOK } from "../../world/openworld/interior-kinds.ts";
import { ClubLights, type ClubShow } from "./club-lights.ts";
import type { Parts } from "./kit-parts.ts";
import { NIGHT_MAKERS } from "./night-kit.ts";

const FRAME = 1 / FRAME_HZ;
const club = layOutLots().places.find((place) => place.interior === "club");
must(club, "the city has a club");
const plan = planInterior(club);
const floorY = plan.floors[0]!;
/** Somebody's eyes on the dance floor, a little to its side. */
const EYE = [club.x + 1.5, floorY + 1.6, club.z - 2] as const;

/** The lights after `seconds` with somebody at the decks, or as `isPlayed` says at each second; `each` is called after every frame. */
function lit({ seconds = 5, swell = () => 0.5, still = false, full = true, isPlayed = () => true, each = () => {} }: { seconds?: number; swell?: ClubShow["swell"]; still?: boolean; full?: boolean; isPlayed?: (at: number) => boolean; each?: (lights: ClubLights, at: number) => void } = {}): ClubLights {
  const lights = new ClubLights(club!, plan, { swell, still, full });
  for (let at = 0; at < seconds; at += FRAME) {
    lights.update(...EYE, FRAME, isPlayed(at));
    each(lights, at);
  }
  return lights;
}

const meshOf = (lights: ClubLights, name: string): THREE.InstancedMesh => {
  const mesh = lights.group.getObjectByName(name);
  must(mesh instanceof THREE.InstancedMesh, `the ${name} are there`);
  return mesh;
};
/** All the light of `name`, in one number. */
const brightness = (lights: ClubLights, name: string): number => Array.from(meshOf(lights, name).instanceColor!.array).reduce((sum, value) => sum + value, 0);
/** Where each light of `name` stands and points. */
const poses = (lights: ClubLights, name: string): string => Array.from(meshOf(lights, name).instanceMatrix.array, (value) => value.toFixed(3)).join();

describe("given the lights in the air of the club", () => {
  it("when the bass goes from nothing to full from one frame to the next and back, five times a second, then the room's light changes by under 3 % a frame once the show is up", () => {
    let before = 0;
    let most = 0;
    let least = Infinity;
    let peak = 0;
    let clock = 0;
    // The meter eases what it reads (`WorldMusic.swell`): at most 4 a second up, 2 down.
    let eased = 0;
    const swell = (dt: number): number => {
      clock += dt;
      eased = Math.min(eased + 4 * dt, Math.max(eased - 2 * dt, Math.floor(clock * 10) % 2));
      return eased;
    };
    lit({
      seconds: 8,
      swell,
      each: (lights, at) => {
        const now = brightness(lights, "club-haze");
        if (at > 2) {
          most = Math.max(most, Math.abs(now - before));
          [least, peak] = [Math.min(least, now), Math.max(peak, now)];
        }
        before = now;
      },
    });
    expect(peak, "control: the haze is lit").toBeGreaterThan(0);
    expect(most / peak, "the most it changes in a frame").toBeLessThan(0.03);
    expect(least / peak, "its darkest against its brightest").toBeGreaterThan(0.5);
  });

  it("when somebody begins to play and then stops, then the show comes up and goes over about a second, and nothing is drawn after", () => {
    const seen = new Map<number, number>();
    const lights = lit({ seconds: 8, isPlayed: (at) => at < 4, each: (now, at) => void seen.set(Math.round(at / FRAME), brightness(now, "club-beams")) });
    const at = (second: number): number => seen.get(Math.round(second / FRAME))!;
    expect(at(0.15) / at(3), "a seventh of a second in").toBeLessThan(0.25);
    expect(at(4.3), "just after").toBeGreaterThan(0);
    expect(meshOf(lights, "club-beams").visible, "at the end").toBe(false);
    expect(meshOf(lights, "club-haze").visible, "at the end").toBe(false);
  });

  it("when less motion was asked for, then nothing moves and nothing swells", () => {
    let [first, light] = ["", 0];
    const lights = lit({ still: true, swell: () => Math.random(), each: (now, at) => { if (first === "" && at > 2) [first, light] = [poses(now, "club-beams"), brightness(now, "club-beams")]; } });
    expect(poses(lights, "club-beams")).toBe(first);
    expect(brightness(lights, "club-beams")).toBeCloseTo(light, 6);
  });

  it("when an hour of it is watched, then no laser comes under 2.2 m over the floor before the far wall", () => {
    const [matrix, from, tip] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Vector3()];
    let lowest = Infinity;
    const lights = new ClubLights(club!, plan, { swell: () => 0.5, still: false, full: true });
    for (let at = 0; at < 3600; at += 5) {
      lights.update(...EYE, 5, true);
      const beams = meshOf(lights, "club-beams");
      for (let ray = 6; ray < beams.count; ray++) {
        beams.getMatrixAt(ray, matrix);
        from.set(0, 0, 0).applyMatrix4(matrix);
        tip.set(0, 1, 0).applyMatrix4(matrix);
        lowest = Math.min(lowest, from.y, tip.y);
      }
    }
    expect(lowest - floorY).toBeGreaterThan(2.2);
  });

  it("when a phone draws them, then they are half as many, with no haze", () => {
    const phone = lit({ full: false });
    expect(meshOf(phone, "club-beams").count).toBe(meshOf(lit(), "club-beams").count / 2);
    expect(phone.group.getObjectByName("club-haze")).toBeUndefined();
  });
});

describe("given the club's dance floor", () => {
  it("when it is built, then nothing of it stands a centimetre over the room's floor, on which whoever dances stands", () => {
    const out: Parts = { solid: [], glow: [] };
    NIGHT_MAKERS.danceFloor(danceFloorOf(plan)!, ROOM_LOOK.club, "club", out);
    const pieces = [...out.solid, ...out.glow];
    expect(pieces.length, "control: tiles and their frame").toBeGreaterThan(20);
    for (const [geometry] of pieces) {
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.max.y, "its top (m)").toBeLessThan(0.01);
    }
  });
});
