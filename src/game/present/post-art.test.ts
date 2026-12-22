import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { FRAME_HZ } from "../kernel/constants.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import type { Placed } from "../world/placements.ts";
import { postOf } from "../world/posts.ts";
import { makeWorld, type World } from "../world/race-world.test-util.ts";
import { armSolids } from "../world/surfaces.ts";
import { WorldStage } from "./engine-world.ts";
import { TrackArt } from "./track-art.ts";
import { TrafficLightArt } from "./traffic-lights.ts";

/** Everything on a post stands within this far (m, plan) of its foot: a signal's head and signs, a street sign's names. */
const ON_POST = 1.5;
/** What a signal carries: its pole, its head, four lamps, two signs and their two backs. */
const ON_SIGNAL = 10;
const SIGNAL = "a traffic signal";
const LEAN = 0.36;

let world: World;
let art: TrackArt;
let lights: TrafficLightArt;
let placed: readonly Placed[];

beforeAll(() => {
  stubBrowser();
  world = makeWorld();
  world.race.showLobby(OPENWORLD_ID);
  placed = world.race["placed"];
  art = new TrackArt(world.race["track"]!, placed, new WorldStage(new THREE.Scene()), []);
  world.race["art"] = art;
  lights = new TrafficLightArt(buildRoadNetwork(openWorldGeometry(LAYOUT)));
  // As the engine wires them.
  world.race.followSignals((head, by, broken) => lights.move(head, by, broken));
});
afterAll(() => {
  world.race["art"] = null;
  setGround(null);
  armSolids(null);
});

type Drawn = { mesh: THREE.Mesh; kind: string; at: Float32Array; stride: number; x: number; z: number };

/** Every number that says where something is drawn in the city: an instance's matrix, and the street names' corners (one mesh for them all). */
function drawn(): Drawn[] {
  const out: Drawn[] = [];
  const take = (kind: (mesh: THREE.Mesh) => string | undefined) => (object: THREE.Object3D): void => {
    if (!(object instanceof THREE.Mesh)) return;
    const what = kind(object);
    if (what === undefined) return;
    if (object instanceof THREE.InstancedMesh) out.push({ mesh: object, kind: what, at: (object.instanceMatrix.array as Float32Array).slice(), stride: 16, x: 12, z: 14 });
    else out.push({ mesh: object, kind: what, at: (object.geometry.getAttribute("position").array as Float32Array).slice(), stride: 3, x: 0, z: 2 });
  };
  art.group.traverse(take((mesh) => (mesh.userData.race?.kind === "prop" ? mesh.userData.race.prefab : undefined)));
  lights.group.traverse(take(() => SIGNAL));
  return out;
}

type Move = { kind: string; gap: number };

/** What `after` draws elsewhere than `before`: its kind and how far (m, plan) from `post` it stood; a mesh `before` lacks counts by the instances it shows, as standing at the post. */
function moves(before: readonly Drawn[], after: readonly Drawn[], post: Placed): Move[] {
  const was = new Map(before.map((it) => [it.mesh, it]));
  const out: Move[] = [];
  for (const now of after) {
    const old = was.get(now.mesh);
    for (let at = 0; at < now.at.length; at += now.stride) {
      if (old === undefined) {
        if (now.at[at] !== 0 || now.at[at + 1] !== 0) out.push({ kind: now.kind, gap: 0 });
        continue;
      }
      let same = true;
      for (let k = at; same && k < at + now.stride; k++) same = Math.abs(now.at[k]! - old.at[k]!) < 1e-5;
      if (!same) out.push({ kind: now.kind, gap: hypot2(old.at[at + now.x]! - post.x, old.at[at + now.z]! - post.z) });
    }
  }
  return out;
}

/** The first post of each kind on the course, under the kind it is drawn as. */
function firstPosts(): { kind: string; index: number }[] {
  const seen = new Map<string, number>();
  for (const [index, p] of placed.entries()) {
    if (postOf(p.prefab, p.style) === undefined) continue;
    const kind = p.prefab === PREFAB.invisibleWall ? SIGNAL : p.prefab;
    if (!seen.has(kind)) seen.set(kind, index);
  }
  return Array.from(seen, ([kind, index]) => ({ kind, index }));
}

/** Fails unless `all` is something, all of it of `kind` and on the post. */
function expectOwn(all: readonly Move[], kind: string, when: string): void {
  expect(all.length, `${when}: pieces moved`).toBeGreaterThan(0);
  if (kind === SIGNAL) expect(all.length, `${when}: everything on the signal, its signs too`).toBe(ON_SIGNAL);
  expect(all.filter((move) => move.kind !== kind).map((move) => move.kind).join(), `${when}: other kinds moved`).toBe("");
  expect(all.filter((move) => move.gap > ON_POST).length, `${when}: others of its kind moved`).toBe(0);
}

describe("given the open world's course drawn with its traffic signals", () => {
  it("when one post of every kind leans, breaks and stands up again, then only that post and what hangs on it moves, no building, tree or other prop, and all of it is back at the end", () => {
    const posts = firstPosts();
    expect(posts.map((post) => post.kind).sort().join(), "the kinds").toBe(["acorn-lamp", "bollard", "bus-stop-sign", "hydrant", "parking-meter", "street-sign", SIGNAL].sort().join());
    const lying = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const before = drawn();
    for (const { kind, index } of posts) {
      const post = placed[index]!;
      art.props.lean(index, LEAN, 0, true);
      art.props.frame(1 / FRAME_HZ);
      expectOwn(moves(before, drawn(), post), kind, `${kind} leaning`);
      art.props.place(index, new THREE.Vector3(post.x + 3, post.y + 0.1, post.z), lying);
      expectOwn(moves(before, drawn(), post), kind, `${kind} broken`);
      art.props.reset();
      expect(moves(before, drawn(), post).length, `${kind} standing again: pieces out of place`).toBe(0);
    }
  });
});
