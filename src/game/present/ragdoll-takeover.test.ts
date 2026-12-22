import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { placeProps, type Placed } from "../world/placements.ts";
import { ACORN_LAMP } from "../world/street-kit.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";
import type { RagdollRemote } from "./ragdoll-remote.ts";
import type { ResultMessage } from "./ragdoll-wire.ts";

const FRAME = 1 / FRAME_HZ;
/** Two lamps in the square course's infield: the first is broken in the run, the second leans. */
const BROKEN = 0;
const LEANING = 1;
const SPOTS = [{ x: 60, z: 60 }, { x: 60, z: 63 }] as const;
const LEAN = 0.3;
/** How far (m, +x) from its spot the broken lamp's foot came to lie in the worker's world, on its side along +z. */
const FLUNG = 5;
const LYING = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

let sys: RagdollSystem;
let tumble: PropTumble;
let placed: readonly Placed[];

/** The worker's answer with the props `props` placed, nothing else out. */
function answerWith(props: Float32Array): ResultMessage {
  return { type: "result", seq: 0, epoch: 0, dolls: new Float32Array(0), alpha: 0, lastSlot: 0, purses: new Float32Array(0), props, spawned: [], hits: [], wanted: new Uint8Array(MAX_CARS), active: true, stepMs: new Float64Array(0), colliders: 0, bodies: 0, ropes: new Float32Array(0), ropeCommand: 0, thuds: null };
}

/** The two lamps drawn, in a run whose dummies' world is the worker's (one that hears and says nothing). */
beforeEach(async () => {
  stubBrowser();
  const track = new Track(parseTrack(square({ props: SPOTS.map((spot) => ({ prefab: PREFAB.acornLamp, ...spot, yaw: 0, scale: 1 })) })));
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  placed = placeProps(track);
  tumble = new PropTumble(placed, plainMaterials(new THREE.MeshBasicMaterial()), () => {});
  sys.setCourse(track, placed, tumble);
  const worker: Pick<RagdollRemote, "knock" | "reset" | "dispose"> = { knock: () => {}, reset: () => {}, dispose: () => {} };
  sys["remote"] = worker as RagdollRemote;
  sys["mode"] = "remote";
});

afterEach(() => {
  sys.dispose();
  setGround(null);
});

/** The fixed colliders (no body of their own) standing on lamp `index`'s spot. */
function solidsOn(index: number): number {
  let count = 0;
  sys["world"]!.forEachCollider((collider) => {
    const at = collider.translation();
    if (collider.parent() === null && Math.hypot(at.x - SPOTS[index]!.x, at.z - SPOTS[index]!.z) < 0.01) count++;
  });
  return count;
}

describe("given a race whose dummies' world is the worker's", () => {
  it("when a post leans after a new run and the worker's first answer of it comes later, then the post is still drawn leaning", () => {
    sys.reset();
    sys["mode"] = "remote";
    tumble.lean(LEANING, LEAN, 0, true);
    sys["adopt"](answerWith(new Float32Array(0)));
    expect(tumble.leanOf(LEANING, new THREE.Vector2()).x, "its lean (rad)").toBe(LEAN);
  });

  it("when a lamp broken in it lies on the road, another leans and he gets out on foot, then in this thread's world the first lies where it lay with nothing solid on its spot, and the second leans, solid", () => {
    const spot = placed[BROKEN]!;
    const foot = new THREE.Vector3(spot.x + FLUNG, spot.y + 0.15, spot.z);
    sys.knockProp(BROKEN, -1, 0, 0, 0);
    tumble.lean(LEANING, LEAN, 0, true);
    sys["adopt"](answerWith(Float32Array.of(BROKEN, ...foot.toArray(), ...LYING.toArray())));
    sys.startWalker(new THREE.Vector3(spot.x - 2, spot.y, spot.z), 0, { cop: false, look: driverLook(0, 0) });
    sys.update(FRAME, [], true, false, null);
    const at = sys["props"]["bodies"][BROKEN]!.translation();
    const middle = foot.clone().add(new THREE.Vector3(0, ACORN_LAMP.height / 2, 0).applyQuaternion(LYING));
    expect(middle.distanceTo(new THREE.Vector3(at.x, at.y, at.z)), "the broken lamp's middle from where it lay (m)").toBeLessThan(0.3);
    expect(solidsOn(BROKEN), "solids on the broken lamp's spot").toBe(0);
    expect(solidsOn(LEANING), "solids on the leaning lamp's spot").toBeGreaterThan(0);
    expect(tumble.leanOf(LEANING, new THREE.Vector2()).x, "the second's lean (rad)").toBe(LEAN);
  });
});
