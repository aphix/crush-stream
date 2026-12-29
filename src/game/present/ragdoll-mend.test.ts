import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { stubBrowser } from "../engine/engine-headless.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { MAX_CARS } from "../scenes/fleet.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { placeProps, type Placed } from "../world/placements.ts";
import { parseTrack } from "../world/track-schema.ts";
import { square } from "../world/track.test-util.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { plainMaterials } from "./prefab-materials.test-util.ts";
import { PropTumble } from "./prop-tumble.ts";
import type { RagdollRemote } from "./ragdoll-remote.ts";
import type { ResultMessage } from "./ragdoll-wire.ts";

const FRAME = 1 / FRAME_HZ;
const LAMP = 0;
const OTHER_LAMP = 1;
const BENCH = 2;
const SPOTS = [
  { prefab: PREFAB.acornLamp, x: 60, z: 60 },
  { prefab: PREFAB.acornLamp, x: 60, z: 66 },
  { prefab: PREFAB.bench, x: 66, z: 60 },
] as const;
/** Longer (s) than a mended thing takes to be solid. */
const SOLID_BY = 2;

let sys: RagdollSystem;
let tumble: PropTumble;
let placed: readonly Placed[];

beforeEach(async () => {
  stubBrowser();
  const track = new Track(parseTrack(square({ props: SPOTS.map((spot) => ({ ...spot, yaw: 0, scale: 1 })) })));
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  placed = placeProps(track);
  tumble = new PropTumble(placed, plainMaterials(new THREE.MeshBasicMaterial()), () => {});
  sys.setCourse(track, placed, tumble);
});

afterEach(() => {
  sys.dispose();
  setGround(null);
});

function run(seconds: number): void {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
    sys.update(FRAME, [], true, false, null);
    tumble.frame(FRAME);
  }
}

/** A man on his feet at `x`, `z`. */
function manAt(x: number, z: number): void {
  sys.stopWalker();
  sys.startWalker(new THREE.Vector3(x, 0, z), 0, { cop: false, look: driverLook(0, 0) });
}

/** How many fixed colliders that meet something stand on thing `index`'s spot. */
function solidsOn(index: number): number {
  const { x, z } = placed[index]!;
  let count = 0;
  sys["world"]!.forEachCollider((collider) => {
    const at = collider.translation();
    const body = collider.parent();
    if ((body === null || body.isFixed()) && collider.collisionGroups() !== 0 && at.y > 0 && hypot2(at.x - x, at.z - z) < 1.5) count++;
  });
  return count;
}

/** Everything that says where thing `index` is drawn: its slot in each of its meshes. */
function drawnAt(index: number): string {
  const at = tumble["slot"][index]! * 16;
  return tumble["meshes"][tumble["cell"][index]!]!.map((mesh) => mesh.instanceMatrix.array.slice(at, at + 16).join()).join();
}

/** The man stands between the three, which are knocked over and lie: how solid each was, and where it was drawn, before. */
function knockedOver(): { solid: number[]; drawn: string[] } {
  manAt(63, 63);
  run(0.1);
  const all = [LAMP, OTHER_LAMP, BENCH];
  const whole = { solid: all.map(solidsOn), drawn: all.map(drawnAt) };
  for (const index of all) sys.knockProp(index, -1, 0, 1, 0);
  run(3);
  expect(all.map(solidsOn), "control: solid on their spots while they lie").toEqual([0, 0, 0]);
  return whole;
}

describe("given a man on foot by two lamps and a bench, all three off their spots", () => {
  // mutation: sed -i 's/^      if (this.posts\[i\] === 1) this.tiles.mendPost(i);/      if (this.posts[i] === 1) void 0;/' src/game/present/ragdoll-props.ts
  it("when a lamp and the bench are mended, then both are drawn upright and solid as at the start, and the other lamp lies as it lay", () => {
    const whole = knockedOver();
    const lies = drawnAt(OTHER_LAMP);
    for (const index of [LAMP, BENCH]) sys.mendProp(index, true);
    run(SOLID_BY);
    expect([solidsOn(LAMP), solidsOn(BENCH)].join(), "solid").toBe([whole.solid[LAMP], whole.solid[BENCH]].join());
    expect([drawnAt(LAMP), drawnAt(BENCH)].join(), "drawn").toBe([whole.drawn[LAMP], whole.drawn[BENCH]].join());
    expect(solidsOn(OTHER_LAMP), "the other lamp's solids").toBe(0);
    expect(drawnAt(OTHER_LAMP), "the other lamp's drawing").toBe(lies);
  });

  // mutation: sed -i 's/ || isBlocked(rise.pieces, dolls)) continue;/) continue;/' src/game/present/ragdoll-props.ts
  it("when he stands on the spot of each as it is mended, then he keeps his feet and it is solid only once he has gone", () => {
    const whole = knockedOver();
    for (const index of [LAMP, BENCH]) {
      const { x, z } = placed[index]!;
      manAt(x, z);
      run(0.5);
      const before = new THREE.Vector3();
      const at = new THREE.Vector3();
      sys.walkerTorso(before);
      sys.mendProp(index, true);
      run(SOLID_BY);
      expect(sys.walkerTorso(at), "control: he is out").toBe(true);
      expect(hypot2(at.x - before.x, at.z - before.z), `how far thing ${index} moved him (m; he stood ${hypot2(before.x - x, before.z - z).toFixed(2)} m from it)`).toBeLessThan(0.1);
      expect(sys.walker.state, "on his feet").toBe("stand");
      expect(solidsOn(index), "solid while he is in it").toBe(0);
      manAt(63, 63);
      run(0.1);
      expect(solidsOn(index), "solid once he has gone").toBe(whole.solid[index]);
    }
  });

  // mutation: sed -i 's/ || this.state\[i\] === GONE) return;/) return;/' src/game/present/ragdoll-props.ts
  it("when all are taken away, then nothing is drawn, thrown, held or tied; when they are mended, all is as at the start", () => {
    const whole = knockedOver();
    const all = [LAMP, OTHER_LAMP, BENCH];
    for (const index of all) sys.takePropAway(index);
    const held = { at: new THREE.Vector3(63, 1, 63), turn: new THREE.Quaternion(), share: 1 };
    sys.knockProp(BENCH, -1, 3, 1, 0);
    expect(sys.holdProp(BENCH, held), "held").toBe(false);
    expect(all.every((index) => sys["props"].take(index) === null), "nothing a rope can tie").toBe(true);
    run(1);
    expect(all.some((index) => sys.propAt(index, new THREE.Vector3(), new THREE.Vector3())), "anywhere").toBe(false);
    for (const index of all) expect(tumble["meshes"][tumble["cell"][index]!]!.some((mesh) => mesh.instanceMatrix.array[tumble["slot"][index]! * 16] !== 0), `thing ${index} drawn`).toBe(false);
    for (const index of all) sys.mendProp(index, false);
    run(SOLID_BY);
    expect(all.map(solidsOn).join(), "solid").toBe(whole.solid.join());
    expect(all.map(drawnAt).join(), "drawn").toBe(whole.drawn.join());
  });

  // mutation: sed -i 's/^    this.rising.delete(i);/    void 0;/' src/game/present/ragdoll-props.ts
  it("when one is mended and knocked again at once, then it leaves from its spot and nothing solid is left there", () => {
    knockedOver();
    for (const index of [LAMP, BENCH]) {
      sys.mendProp(index, false);
      sys.knockProp(index, -1, 0, 1, 0);
      const at = new THREE.Vector3();
      sys.propAt(index, at, new THREE.Vector3());
      expect(hypot2(at.x - placed[index]!.x, at.z - placed[index]!.z), "from its spot (m)").toBeLessThan(0.05);
      run(SOLID_BY);
      expect(solidsOn(index), "solid on its spot").toBe(0);
    }
  });

  // mutation: sed -i 's/^    this.props.harden(this.dolls, Infinity);/    void 0;/' src/game/present/ragdoll-pool.ts
  it("when a new run starts with one taken away and one just mended, then all are solid at once", () => {
    const whole = knockedOver();
    sys.takePropAway(LAMP);
    sys.mendProp(BENCH, true);
    sys.reset();
    manAt(63, 63);
    run(FRAME);
    expect([LAMP, OTHER_LAMP, BENCH].map(solidsOn).join()).toBe(whole.solid.join());
  });
});

describe("given two lamps and a bench knocked over in the worker's world", () => {
  /** What the worker is told of them from then on; it is at frame 7. */
  function inWorker(): string[] {
    const sent: string[] = [];
    const worker: Pick<RagdollRemote, "knock" | "reset" | "dispose" | "settle"> = { knock: () => {}, reset: () => {}, dispose: () => {}, settle: (type, prop) => sent.push(`${type} ${prop}`) && 7 };
    sys["remote"] = worker as RagdollRemote;
    sys["mode"] = "remote";
    for (const index of [LAMP, OTHER_LAMP, BENCH]) sys.knockProp(index, -1, 0, 0, 0);
    return sent;
  }

  /** The worker's answer to frame `seq`: thing `index` lies 5 m from its spot. */
  function answer(seq: number, index: number): void {
    const { x, y, z } = placed[index]!;
    const result: ResultMessage = { type: "result", seq, epoch: 0, dolls: new Float32Array(0), alpha: 0, lastSlot: 0, purses: new Float32Array(0), props: Float32Array.of(index, x + 5, y, z, 0, 0, 0, 1), spawned: [], hits: [], wanted: new Uint8Array(MAX_CARS), active: true, stepMs: new Float64Array(0), colliders: 0, bodies: 0, ropes: new Float32Array(0), ropeCommand: 0, thuds: null };
    sys["adopt"](result);
  }

  // mutation: sed -i 's/this.tumble?.leansTo?.(i, _leant.set(0, 0));/this.tumble?.leanOf?.(i, _leant.set(0, 0));/' src/game/present/ragdoll-throw.ts
  it("when he gets out on foot while a mended lamp still swings up, then it comes to stand upright all the same", () => {
    inWorker();
    const lean = new THREE.Vector2();
    answer(8, LAMP);
    sys.mendProp(LAMP, true);
    tumble.frame(FRAME);
    expect(tumble.leanOf(LAMP, lean).length(), "control: it swings (rad)").toBeGreaterThan(0.5);
    manAt(63, 63);
    run(3);
    expect(tumble.leanOf(LAMP, lean).length(), "its lean (rad)").toBe(0);
  });

  // mutation: sed -i 's/^      if (r.seq <= (this.settledAt.get(r.props\[k\]!) ?? -1)) continue;/      void 0;/' src/game/present/ragdoll-throw.ts
  it("when the lamp is mended and an answer to an earlier frame comes, then it stands on; one to a later frame moves it", () => {
    const sent = inWorker();
    sys.mendProp(LAMP, false);
    const stands = drawnAt(LAMP);
    answer(7, LAMP);
    expect(drawnAt(LAMP), "after the late answer").toBe(stands);
    answer(8, LAMP);
    expect(drawnAt(LAMP), "after the next one").not.toBe(stands);
    expect(sent.join(), "told the worker").toBe(`mend ${LAMP}`);
  });

  // mutation: sed -i 's/^      if (pose === null) {/      if (pose === undefined) {/;s/^      this.away.set(i, null);/      void 0;/' src/game/present/ragdoll-throw.ts
  it("when the bench is taken away, the lamp mended and somebody gets out on foot, then in this thread's world the bench is nowhere, the lamp is solid and the other lies", () => {
    const sent = inWorker();
    sys.takePropAway(BENCH);
    sys.mendProp(LAMP, false);
    manAt(63, 63);
    run(0.1);
    expect(sys.propAt(BENCH, new THREE.Vector3(), new THREE.Vector3()), "the bench is out").toBe(false);
    expect([solidsOn(BENCH), solidsOn(OTHER_LAMP)], "solid: the bench, the other lamp").toEqual([0, 0]);
    expect(solidsOn(LAMP), "the lamp's solids").toBeGreaterThan(0);
    expect(sent.join(), "told the worker").toBe(`takeAway ${BENCH},mend ${LAMP}`);
  });
});
