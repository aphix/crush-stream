import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NodeMaterial } from "three/webgpu";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { must } from "../kernel/must.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { placeCourse, type Placed } from "../world/placements.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { OFF_MENU } from "../world/tracks/index.ts";
import { WorldStage } from "./engine-world.ts";
import { type CourseHydrants, hydrantWaterOf } from "./hydrant-water.ts";
import { provideNodePatches } from "./node-patches.ts";
import { TrackArt } from "./track-art.ts";
import { SPOUT } from "./water-spray.ts";
import { installNodePatches } from "./webgpu-boot.ts";
import { buildShader, litScene, shaderRenderer } from "./wgsl-build.test-util.ts";

const FRAME = 1 / FRAME_HZ;
/** An eye 12 m off and 3 m up, looking down its -z. */
const EYE = new THREE.Matrix4().setPosition(0, 3, 12).elements;
const hydrant = (x: number): Placed => ({ prefab: PREFAB.hydrant, x, y: 0, z: 0, yaw: Math.PI / 4, sx: 1, sy: 1, sz: 1 });
/** Six hydrants 40 m apart, a lamp among them. */
const PLACED: readonly Placed[] = [hydrant(0), hydrant(40), hydrant(80), { ...hydrant(100), prefab: PREFAB.lamp }, hydrant(120), hydrant(160), hydrant(200)];
const LAMP = 3;

function water(): CourseHydrants {
  stubBrowser();
  const made = hydrantWaterOf(PLACED, new THREE.MeshBasicMaterial());
  must(made, "the course's hydrants");
  return made;
}

/** `seconds` of frames at `share` of the drops. */
function run(of: CourseHydrants, seconds: number, share = 1): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) of.frame(FRAME, EYE, share, 1);
}

/** The x of each hydrant whose water runs. */
function running(of: CourseHydrants): number[] {
  const { spouts } = of.spray;
  const out: number[] = [];
  for (let at = 0; at < spouts.length; at += SPOUT.size) if (spouts[at + SPOUT.flow]! > 0) out.push(spouts[at + SPOUT.x]!);
  return out.sort((a, b) => a - b);
}

/** The highest corner of the water drawn (m). */
function top(of: CourseHydrants): number {
  const position = of.spray.mesh.geometry.getAttribute("position");
  let high = 0;
  for (let at = 0; at < (of.spray.mesh.geometry.drawRange.count / 6) * 4; at++) high = Math.max(high, position.getY(at));
  return high;
}

/** How wet the first puddle's corners are (0 dry). */
const wetness = (of: CourseHydrants): number => of.puddles.mesh.geometry.getAttribute("color").getW(0);

describe("given a course's hydrants, one of them broken off its foot this moment", () => {
  // mutation: sed -i 's/, full: 12, end: 16 }/, full: 4, end: 6 }/' src/game/present/hydrant-water.ts
  it("when its water runs, then the column stands 6 to 9 m high until 12 s, is lower at 14 s and gone at 16 s, in one draw of at most 336 triangles", () => {
    const of = water();
    of.burst(0);
    run(of, 2);
    expect(of.spray.mesh.visible, "drawn").toBe(true);
    expect(of.spray.mesh.geometry.drawRange.count / 3, "triangles").toBeLessThanOrEqual(336);
    for (let second = 2; second < 12; second++) {
      expect(top(of), `the head at ${second} s (m)`).toBeGreaterThan(6);
      expect(top(of), `the head at ${second} s (m)`).toBeLessThan(9);
      run(of, 1);
    }
    run(of, 2);
    expect(top(of), "the head at 14 s (m)").toBeLessThan(5);
    expect(top(of), "the head at 14 s (m)").toBeGreaterThan(1);
    run(of, 2.1);
    expect(of.spray.mesh.visible, "drawn after 16 s").toBe(false);
  });

  // mutation: sed -i 's/^const DRY_SECONDS = 120;/const DRY_SECONDS = 12;/' src/game/present/hydrant-water.ts
  it("when the water has ended, then its puddle is wettest then, drier a minute on, and gone two minutes on, with nothing left to do", () => {
    const of = water();
    of.burst(0);
    run(of, 16);
    const full = wetness(of);
    expect(full, "wet as the water ends").toBeGreaterThan(0.5);
    run(of, 60);
    expect(of.puddles.mesh.visible, "there a minute on").toBe(true);
    expect(wetness(of), "drier a minute on").toBeLessThan(full);
    expect(wetness(of), "not dry a minute on").toBeGreaterThan(0);
    run(of, 61);
    expect([of.puddles.mesh.visible, of.active], "gone two minutes on: drawn, active").toEqual([false, false]);
  });

  // mutation: sed -i 's/^      if (strip === CURB) .*/      if (strip === 99) this.normals.setXYZ(at, toX, 0, toZ);/' src/game/present/wet-patch.ts
  it("when its puddle lies, then every face of it, the one down the curb too, faces the way its normals point: one that lies in its own face is a black pixel, and the bloom makes a white glow of it", () => {
    const of = water();
    of.burst(0);
    run(of, 16);
    const { geometry } = of.puddles.mesh;
    const { index } = geometry;
    must(index, "the puddle's index");
    const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
    const corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
    const triangle = new THREE.Triangle();
    const facing = new THREE.Vector3();
    let faces = 0;
    for (let at = 0; at < index.count; at += 3) {
      for (const [k, to] of corner.entries()) to.fromBufferAttribute(position, index.getX(at + k));
      if (triangle.set(...corner).getArea() === 0) continue;
      triangle.getNormal(facing);
      faces++;
      for (let k = 0; k < 3; k++) expect(corner[0].fromBufferAttribute(normal, index.getX(at + k)).dot(facing), `face ${at / 3}, corner ${k}`).toBeGreaterThan(0.99);
    }
    expect(faces, "over the paving, down the curb, over the road").toBe(6);
  });

  // mutation: sed -i 's/^    for (let row = 0; row < MOST; row++) if (this\.whose\[row\]! >= 0) this\.end(row);/    void 0;/' src/game/present/hydrant-water.ts
  it("when the scene is reset while it runs, then water and puddle are gone at once and it can break again", () => {
    const of = water();
    of.burst(0);
    run(of, 5);
    of.reset();
    expect([of.spray.mesh.visible, of.puddles.mesh.visible, of.active], "spray, puddle, active").toEqual([false, false, false]);
    of.burst(0);
    run(of, 1);
    expect(running(of), "broken again").toEqual([0]);
  });

  // mutation: sed -i 's/^const MOST = 4;/const MOST = 5;/' src/game/present/hydrant-water.ts
  it("when four more break a second apart, then four run and the first has ended", () => {
    const of = water();
    for (const index of [0, 1, 2, 4, 5]) {
      of.burst(index);
      run(of, 1);
    }
    expect(running(of), "the hydrants that run, by x").toEqual([40, 80, 120, 160]);
  });

  // mutation: sed -i 's/^    if (hydrant === undefined) return;/    if (hydrant === undefined) return void (this.active = true);/' src/game/present/hydrant-water.ts
  it("when a lamp breaks instead, then nothing runs", () => {
    const of = water();
    of.burst(LAMP);
    expect(of.active).toBe(false);
  });

  // mutation: sed -i 's/for (let at = 0; share > 0 \&\& at < spouts.length;/for (let at = 0; at < spouts.length;/' src/game/present/water-spray.ts
  it("when the effects are off, then its puddle is drawn and no water", () => {
    const of = water();
    of.burst(0);
    run(of, 3, 0);
    expect([of.spray.mesh.visible, of.puddles.mesh.visible], "water, puddle").toEqual([false, true]);
  });
});

describe("given the water and the puddle built for WebGPU", () => {
  // mutation: sed -i 's/vertexColors: true, transparent: true/vertexColors: false, transparent: true/' src/game/present/wet-patch.ts
  it("when each is built, then its opacity follows its corners' own, as WebGL's does", () => {
    const of = water();
    provideNodePatches();
    const renderer = shaderRenderer(element());
    installNodePatches(renderer.library);
    for (const mesh of [of.spray.mesh, of.puddles.mesh]) {
      const node = renderer.library.fromMaterial(mesh.material);
      must(node instanceof NodeMaterial, "a node material");
      const { vertex } = buildShader(renderer, mesh, node, litScene(renderer));
      expect(vertex, mesh.material.type).toMatch(/color : vec4<f32>/);
    }
  });
});

describe("given a hydrant drawn off its foot, however long ago it broke", () => {
  // mutation: sed -i 's/^    this.stubs.visible = shown > 0;/    this.stubs.visible = false;/' src/game/present/hydrant-water.ts
  it("when it is drawn so, then its stub shows and no water; when it stands again, then the stub is gone", () => {
    const of = water();
    of.follow(1, true);
    const at = new THREE.Matrix4();
    of.stubs.getMatrixAt(0, at);
    expect([of.stubs.visible, of.stubs.count, at.elements[12], of.active], "stub, how many, its x (m), water").toEqual([true, 1, 40, false]);
    of.follow(1, false);
    expect([of.stubs.visible, of.stubs.count], "stub, how many").toEqual([false, 0]);
  });
});

describe("given hydrants none of which is broken", () => {
  // mutation: sed -i 's/^    this.mesh.frustumCulled = quads > 0;/    this.mesh.frustumCulled = true;/' src/game/present/water-spray.ts
  it("when a warm-up looks through the scene before any has broken and again once all is dry, then no camera culls their hidden meshes, so their shaders are built then", () => {
    const of = water();
    const culled = (): boolean[] => [of.stubs, of.puddles.mesh, of.spray.mesh].map((mesh) => mesh.frustumCulled);
    expect(culled(), "before: stubs, puddles, spray").toEqual([false, false, false]);
    of.burst(0);
    of.follow(0, true);
    run(of, 1);
    expect(culled(), "while it runs").toEqual([true, true, true]);
    of.follow(0, false);
    run(of, 136);
    expect(culled(), "dry").toEqual([false, false, false]);
  });

  // mutation: sed -i 's/^    this.stubs.visible = false;/    this.stubs.visible = true;/' src/game/present/hydrant-water.ts
  it("when frames go by as the engine draws them, then none of their meshes shows and nothing is allocated", () => {
    const of = water();
    const idle = (): void => {
      for (let f = 0; f < 5000; f++) if (of.active) of.frame(FRAME, EYE, 1, 1);
    };
    const bytes = untilQuiet(() => allocatedBytes(idle), 1000);
    expect([of.stubs.visible, of.puddles.mesh.visible, of.spray.mesh.visible], "stubs, puddles, spray").toEqual([false, false, false]);
    expect(bytes, "bytes in 5000 frames").toBeLessThanOrEqual(1000);
  });
});

describe("given the open world's art and every hydrant of it broken in turn", () => {
  // mutation: sed -i 's/hydrant.yaw - HYDRANT_ITEM.turn/hydrant.yaw/' src/game/present/hydrant-water.ts
  it("when its puddle is laid, then each corner of it lies 5 to 45 mm over the paving or the road drawn under it, the curb between them", () => {
    stubBrowser();
    const track = new Track(OFF_MENU.find((json) => parseTrack(json).id === OPENWORLD_ID)!);
    const course = placeCourse(track);
    const art = new TrackArt(track, course.placed, new WorldStage(new THREE.Scene()), course.drawn);
    art.group.updateMatrixWorld(true);
    const ground: THREE.Object3D[] = [];
    art.group.traverse((o) => {
      if (o.name === "prop:sidewalk" || o.name === "ground-depth" || o.name.startsWith("terrain")) ground.push(o);
    });
    const of = art.hydrants;
    must(of, "the open world's hydrants");
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    const corner = new THREE.Vector3();
    const foot = new THREE.Vector3();
    const off: string[] = [];
    let laid = 0;
    for (const [index, prop] of course.placed.entries()) {
      if (prop.prefab !== PREFAB.hydrant) continue;
      laid++;
      of.reset();
      of.burst(index);
      foot.set(prop.x, 0, prop.z);
      const position = of.puddles.mesh.geometry.getAttribute("position");
      for (let at = 0; at < 12; at++) {
        corner.fromBufferAttribute(position, at);
        // A hair toward the row's own side of the curb: the four rows at the fold stand on its face.
        const inward = at < 6 ? 0.03 : -0.03;
        const row = new THREE.Vector3().fromBufferAttribute(position, 10 + (at % 2)).sub(new THREE.Vector3().fromBufferAttribute(position, at % 2)).setY(0).normalize();
        ray.ray.origin.copy(corner).addScaledVector(row, -inward).setY(1);
        const hit = ray.intersectObjects(ground, false)[0];
        const over = corner.y - (hit?.point.y ?? -Infinity);
        if (over < 0.005 || over > 0.045) off.push(`hydrant ${index} corner ${at}: ${over.toFixed(3)} m over ${hit?.object.name}`);
      }
    }
    expect(laid, "hydrants").toBeGreaterThan(30);
    expect(off.slice(0, 4).join("; "), "corners not lying on the ground").toBe("");
    art.dispose();
  });
});
