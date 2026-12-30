import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FILM, newAutoPose } from "../ai/openworld-auto/auto-scan.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { CityFilmCam } from "./city-film-cam.ts";
import { viewBlocked } from "./ride-cam.ts";
import { type Occluder, occluder, type Sight } from "./spectate-cam.ts";

const DT = 1 / FRAME_HZ;
const LENS_DEG = 50;
const WALK_MPS = 1.4;
const SEEDS = [1, 2, 3, 4, 5, 6];
/** The eye moves farther than this (m) in a frame only at a cut. */
const CUT_M = 1.2;

const street = (occ: Occluder[] = []): Sight => ({ ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ });

type Frame = { take: string; eye: THREE.Vector3; aim: THREE.Vector3; cut: boolean };

/** `seconds` of the camera on somebody going along +z at `speed` m/s (0: he stands). */
function film(seed: number, sight: Sight, seconds: number, speed: number, isNear: (x: number, z: number, within: number) => boolean = () => false): Frame[] {
  const cam = new CityFilmCam(seed, isNear);
  const camera = new THREE.PerspectiveCamera(LENS_DEG, 16 / 9, 0.1, 400);
  const pose = { ...newAutoPose(), back: 3.6, height: 1.9, aimUp: 1.3, vz: speed, doing: speed > 0 ? FILM.walk : FILM.still };
  const frames: Frame[] = [];
  cam.cut(0.3);
  for (let at = 0; at < seconds * FRAME_HZ; at++) {
    pose.z += speed * DT;
    const from = camera.position.clone();
    cam.update(camera, pose, sight, DT, LENS_DEG);
    frames.push({ take: cam.take, eye: camera.position.clone(), aim: new THREE.Vector3(pose.x, pose.y + pose.aimUp, pose.z), cut: at === 0 || camera.position.distanceTo(from) > CUT_M });
  }
  return frames;
}

const isFilmed = (frame: Frame): boolean => frame.take !== "follow";

describe("given the city's camera on somebody walking an open street", () => {
  // mutation: sed -i 's/if (take.name === this.last || (this.line !== 0 \&\& side !== this.line)) return false;/if (take.name === this.last) return false;/' src/game/present/city-film-cam.ts
  it("when two minutes are filmed, then the shots vary, none is a flash, and no cut goes straight from one side of his line to the other", () => {
    const takes = new Set<string>();
    for (const seed of SEEDS) {
      const frames = film(seed, street(), 120, WALK_MPS);
      let since = 0;
      for (let at = 1; at < frames.length; at++) {
        const [before, now] = [frames[at - 1]!, frames[at]!];
        takes.add(now.take);
        since += DT;
        if (!now.cut) continue;
        expect(since, `seed ${seed}: seconds the ${before.take} shot lasted`).toBeGreaterThan(2);
        since = 0;
        if (isFilmed(before) && isFilmed(now)) expect(Math.sign(now.eye.x - now.aim.x), `seed ${seed}: the side of the ${now.take} shot after the ${before.take} one`).toBe(Math.sign(before.eye.x - before.aim.x));
      }
    }
    expect([...takes].sort().join(" ")).toBe("ahead follow high long low side");
  });

  // mutation: sed -i 's/ || this.isNear(x, z, ELBOW_ROOM)) return false;/) return false;/' src/game/present/city-film-cam.ts
  it("when people stand about the street, then no film shot begins in the face of one", () => {
    const others = Array.from({ length: 60 }, (_, at) => ({ x: ((at * 7) % 13) - 6, z: at * 2 }));
    const isNear = (x: number, z: number, within: number): boolean => others.some((other) => (other.x - x) ** 2 + (other.z - z) ** 2 < within * within);
    let filmed = 0;
    for (const seed of SEEDS) {
      for (const frame of film(seed, street(), 60, WALK_MPS, isNear)) {
        if (!frame.cut || !isFilmed(frame)) continue;
        filmed++;
        expect(isNear(frame.eye.x, frame.eye.z, 1.2), `seed ${seed}: somebody within 1.2 m of the ${frame.take} shot's eye`).toBe(false);
      }
    }
    expect(filmed, "film shots").toBeGreaterThan(10);
  });
});

/** Seconds the first film shot of seed `seed` holds once a tall van has parked right before somebody standing at the origin; null when no shot was far enough off for one. */
function secondsOnVan(seed: number): number | null {
  const cam = new CityFilmCam(seed, () => false);
  const camera = new THREE.PerspectiveCamera(LENS_DEG, 16 / 9, 0.1, 400);
  const pose = { ...newAutoPose(), back: 3.6, height: 1.9, aimUp: 1.3, doing: FILM.still };
  let sight = street();
  let since: number | null = null;
  cam.cut(0.3);
  for (let at = 0; at < 30 * FRAME_HZ; at++) {
    const from = camera.position.clone();
    cam.update(camera, pose, sight, DT, LENS_DEG);
    const isCut = at > 0 && camera.position.distanceTo(from) > CUT_M;
    if (since !== null) {
      if (isCut) return since;
      since += DT;
    } else if (cam.take !== "follow" && !isCut && Math.hypot(camera.position.x, camera.position.z) > 4) {
      const yaw = Math.atan2(camera.position.x, camera.position.z);
      sight = { ...street(), cars: [occluder(Math.sin(yaw) * 1.6, Math.cos(yaw) * 1.6, yaw, 2.4, 0.5, false, 0, 8)] };
      since = 0;
    }
  }
  return since;
}

describe("given the city's camera on somebody who stands in the street", () => {
  // mutation: sed -i 's/^const ASKS_BEHIND_CAR = 2;/const ASKS_BEHIND_CAR = 200;/' src/game/present/city-film-cam.ts
  it("when a van parks between a film shot's eye and him, then that shot is over within 1.1 s", () => {
    const held = SEEDS.map(secondsOnVan).filter((seconds) => seconds !== null);
    expect(held.length, "shots a van parked in").toBeGreaterThan(3);
    expect(Math.max(...held), "the longest look at the van (s)").toBeLessThan(1.1);
  });

  // mutation: sed -i 's/ || this.isInHisFace(camera.position, pose);/;/' src/game/present/city-film-cam.ts
  it("when he turns about under the shot from behind him, then the lens does not pass within arm's reach before his face", () => {
    const cam = new CityFilmCam(1, () => true);
    const camera = new THREE.PerspectiveCamera(LENS_DEG, 16 / 9, 0.1, 400);
    const pose = { ...newAutoPose(), back: 1.4, height: 1.9, aimUp: 1.3, doing: FILM.still };
    let close = 0;
    cam.cut(0.3);
    for (let at = 0; at < 20 * FRAME_HZ; at++) {
      if (at % (4 * FRAME_HZ) === 2 * FRAME_HZ) pose.yaw += Math.PI;
      cam.update(camera, pose, street(), DT, LENS_DEG);
      const { x, z } = camera.position;
      if (Math.hypot(x, z) < 1.5 && x * Math.sin(pose.yaw) + z * Math.cos(pose.yaw) > 0) close++;
    }
    expect(close * DT, "seconds in his face").toBeLessThan(0.1);
  });
});

describe("given the city's camera on somebody by a house wall", () => {
  // mutation: sed -i 's/^    return !isInBox(this\.lines\.eye, .*$/    return true;/' src/game/present/city-film-cam.ts
  it("when he leans on it, thin as a room's, then no film shot is taken through it", () => {
    const wall = occluder(0.5, 0, 0, 0.08, 40, false, 0, 4);
    let filmed = 0;
    for (const seed of SEEDS) {
      for (const frame of film(seed, street([wall]), 40, 0)) {
        if (!isFilmed(frame)) continue;
        filmed++;
        expect(viewBlocked(street([wall]), frame.eye, frame.aim), `seed ${seed}: the ${frame.take} shot, eye at x ${frame.eye.x.toFixed(1)}`).toBe(false);
      }
    }
    expect(filmed, "frames filmed").toBeGreaterThan(1000);
  });

  // mutation: sed -i 's/^      this.toFollow(camera, pose, lens, RETRY);/      this.start("film", RETRY);/' src/game/present/city-film-cam.ts
  it("when he sits in a closet with room for no camera, then the shot is the one from behind", () => {
    const closet = [occluder(1, 0, 0, 0.1, 1.1, false, 0, 3), occluder(-1, 0, 0, 0.1, 1.1, false, 0, 3), occluder(0, 1, 0, 1.1, 0.1, false, 0, 3), occluder(0, -1, 0, 1.1, 0.1, false, 0, 3), occluder(0, 0, 0, 1.1, 1.1, false, 2.6, 3)];
    for (const frame of film(1, street(closet), 10, 0)) expect(frame.take).toBe("follow");
  });
});
