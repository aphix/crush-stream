import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import * as THREE from "three";
import { FREEWHEEL, launch, makeCar, makeWorld, PARKED, Probe, run } from "./crash-scenarios.test-util.ts";
import { layOnGround } from "../vehicle/car-air-points.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { DriveInput } from "../vehicle/car-drive.ts";
import { EPICENTER, epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { EPICENTER_AT_LOAD } from "../deform/epicenter.test-util.ts";

/**
 * `whole` (the epicenter activation off, set by `staged`: the default is on) is the solver as it was before the activation existed: a hash of every mass (world, velocity, local) and every car's pose and
 * velocity after four staged crashes reads the same on the tree before the activation (`ed4aef07`) and after it. The pins are of THIS solver: a deliberate change to contact,
 * deform or car physics moves them and re-pins them (the commit says why); an activation change that moves one has changed `whole`.
 */
const KPH = 1 / 3.6;
const saved = epicenterValues();
afterEach(() => loadEpicenter(saved));

function digestOf(cars: DeformableCar[]): string {
  const hash = createHash("sha1");
  const n: number[] = [];
  for (const c of cars) {
    for (const m of c.deform.masses) n.push(m.world.x, m.world.y, m.world.z, m.vel.x, m.vel.y, m.vel.z, m.local.x, m.local.y, m.local.z);
    const p = c.group.position;
    const q = c.group.quaternion;
    n.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w, c.velocity.x, c.velocity.y, c.velocity.z, c.angular.x, c.angular.y, c.angular.z);
  }
  hash.update(new Uint8Array(new Float64Array(n).buffer));
  return hash.digest("hex").slice(0, 16);
}

function staged(cars: DeformableCar[], barrier: boolean, probes: Probe[], pedals: DriveInput[], after: number): string {
  loadEpicenter(EPICENTER_AT_LOAD);
  EPICENTER.on = 0;
  for (const c of cars) layOnGround(c);
  const w = makeWorld(cars, barrier, false, FREEWHEEL);
  for (const [i, c] of cars.entries()) w.pedals.set(c, pedals[i]!);
  run(w, probes, after);
  return digestOf(cars);
}

const X = new THREE.Vector3(1, 0, 0);
const NX = new THREE.Vector3(-1, 0, 0);

// Three re-pinned for a pair's crush patch at most its face wide (`feedOverlap`): head-on e2fe2a6ea3f54ade -> baff0220de6d5ea7, door 4338c12666a975b6 -> a822a3b1f1a859d0, pile-up d15a38884ad0eaac -> 8bfde84dd16812c1; the barrier's is unchanged (no pair).
// Re-pinned for the cage's refit skipping the pose of a torn-off or shattered pane and refitting for a panel's pose only once its tip has moved 1 cm (REPLAY 162, 163; the cage stands up to 1 cm off a swinging lid or door between fits, which the contact reads): door a822a3b1f1a859d0 -> a5928a5241b57ca2, barrier 9fd91e7d5989df85 -> ca2e30a830f5a144, pile-up 8bfde84dd16812c1 -> 89f13dd0b4f77e81; the head-on is unchanged.
// Pile-up re-pinned for land-163, the other three unchanged: the creeping wreck's 2 mm skin rebake (5eba324a, `SKIN_DRIFT`: the cage follows the creep) 89f13dd0b4f77e81 -> dd2e1cfe38b39d3b, a striker along the car springing the shut lid's latch by contact (0714f314) -> b7ebb3306d68d636, and that latch springing on 2 cm of tail crush instead of the striker's energy (31bd7f13) -> 9808dbe9f7b483e3.
// Re-pinned for the cage refitting when a cluster map or a cage corner moves a vertex past 1 cm, not only a mass (`movedSince`): door a5928a5241b57ca2 -> 5111dbba1807e959, pile-up fc11e97a2bb17e08 -> f75772b22e2a2f31; the head-on and barrier are unchanged.
// Pile-up re-pinned for a squeezed wreck's seat on its cell's rest, as its clamp reads it (`seatOffset`): f75772b22e2a2f31 -> df77ad3c11d7b56d; the other three have no squeeze and are unchanged.
// Pile-up re-pinned for a squeeze's set pulling a sprung-back mass in again in plan, its height kept (`clampMass`): df77ad3c11d7b56d -> 8d4ffb4a9531934d; the other three have no squeeze and are unchanged.
// All four re-pinned for the engine block's spacing of a squeezed pair restored in the body's plan to the length that meets the stretched rule at rest, not along its slanted line (`clampLocal`'s A3, `holdEngineBlock`): head-on baff0220de6d5ea7 -> 1dc09f756fcdc818, door 5111dbba1807e959 -> ecfc7ab25d87f9a0, barrier ca2e30a830f5a144 -> ff5c9c6857b0d4c6, pile-up 8d4ffb4a9531934d -> 1dd5e212bd1698b9.
// Three re-pinned for REPLAY 219-220 (the cage mirrors; the pair SAT tries a slanted node's ends): head-on 1dc09f756fcdc818 -> 2c007e59f7922659, door ecfc7ab25d87f9a0 -> 9fa8bafd89d86513, pile-up 1dd5e212bd1698b9 -> 0cae913293674637; the barrier's is unchanged (no pair, its cage reads the same). The digest is the sha1's first 16 hex digits; full values 2c007e59f7922659c98adb65e269ff14443e4127, 9fa8bafd89d865130c3bd4ba8842ef3c5ee1f235, 0cae91329367463722082d1c7fa464608089080b.
// Head-on, door and pile-up re-pinned for the hood folding (`HingeSpec.fold`: a crushed hood buckles into a ridge, the cage hood standing the same one): head-on 2c007e59f7922659 -> ce244cbebf8b6587, door 9fa8bafd89d86513 -> 07f1e5d5bc3b20d4, pile-up 0cae913293674637 -> 279af62d4675f221.
// Head-on, door and pile-up re-pinned for the sedan's cage hood lid resting on the deck edge and its hull holding the shoulder-top points at the rear half of the hood's span (REPLAY): head-on ce244cbebf8b6587 -> 5e0963d787bbdd9d, door 07f1e5d5bc3b20d4 -> 42ee2b9dfbe05e93, pile-up 279af62d4675f221 -> 57adf97d371d8b86; the barrier's is unchanged.
// All four re-pinned for the wreck's frame taking its masses' tilt after a contact and a deep crush's hubs riding the yielding cage and keeping the place it leaves (REPLAY): head-on 5e0963d787bbdd9d -> b666c9b63f88325d, door 42ee2b9dfbe05e93 -> b225b4f1c71bb26d, barrier ff5c9c6857b0d4c6 -> 331cddc94d9a960f, pile-up 57adf97d371d8b86 -> 0107e6848f67d5e0.
// All four re-derived once for the landing pass's union (REPLAY 251 to 254: the pinned hubs, the rigid exchange carrying a wreck as its whole body, the frame's tilt and the hub riding the cage, and those rest rules only on a wreck that is not turning and stands on its hubs): head-on b666c9b63f88325d -> 578179c51e7d0c3c, door b225b4f1c71bb26d -> 77748622b28723a2, barrier 331cddc94d9a960f -> f973cc6d030bd48c, pile-up 0107e6848f67d5e0 -> e6eeda918021e1eb.
// Door and pile-up re-derived once for the skin cluster tables' arch sill rule (REPLAY 255: a struck arch's rear lip rides the sill beside it): door 77748622b28723a2 -> 14bf79a95d52e720, pile-up e6eeda918021e1eb -> 98f629f8b0fa310d; the head-on and barrier are unchanged.
// Pile-up re-pinned for a hit's tail lift taken from its height over the struck car's origin (REPLAY 276, `impulseAt`): its second impact meets two cars whose origins stand 0.16 and 0.17 mm off the road (frames 52 and 54), lift factor 0.26005 -> 0.26022 and 0.32391 -> 0.32408, and every car ends at the same x to the millimetre: 98f629f8b0fa310d -> 5893966afe381447; the other three are unchanged.
// Door re-pinned for a braked wreck falling asleep (REPLAY 278, `applyDrive`): the parked car that is struck now sleeps, so its four attached hubs keep the `local` read from their world place, where each awake step wrote their pin over it, 4.7 to 4.8 mm away; every pose is the same and no mass's world place moves by over 0.001 mm: 14bf79a95d52e720 -> e16d1222c349c86d; the other three are unchanged.
describe("given four staged crashes with the epicenter activation off", () => {
  it("when the owner's head-on, 20 m/s each, runs 5 s, then every mass and pose is the pinned one", () => {
    const a = makeCar("shape");
    const b = makeCar("shape");
    launch(a, -5, 0, Math.PI / 2, 20, 0);
    launch(b, 5, 0, -Math.PI / 2, -20, 0);
    expect(staged([a, b], false, [new Probe(a, X), new Probe(b, NX)], [FREEWHEEL, FREEWHEEL], 5)).toBe("578179c51e7d0c3c");
  });

  it("when a car meets a parked one's door at 50 km/h, 5 s, then every mass and pose is the pinned one", () => {
    const a = makeCar("shape");
    const b = makeCar("shape");
    launch(a, 0, 0, 0, 0, 0);
    launch(b, 6, 0, -Math.PI / 2, -50 * KPH, 0);
    expect(staged([a, b], false, [new Probe(a, NX), new Probe(b, NX)], [PARKED, FREEWHEEL], 5)).toBe("e16d1222c349c86d");
  });

  it("when a car hits the held barrier at 50 km/h, 5 s, then every mass and pose is the pinned one", () => {
    const a = makeCar("shape");
    launch(a, 6.2, 0, -Math.PI / 2, -50 * KPH, 0);
    expect(staged([a], true, [new Probe(a, a.velocity)], [FREEWHEEL], 5)).toBe("f973cc6d030bd48c");
  });

  it("when three cars pile up, 6 s, then every mass and pose is the pinned one", () => {
    const a = makeCar("shape");
    const b = makeCar("shape");
    const c = makeCar("shape");
    launch(a, -4, 0, Math.PI / 2, 50 * KPH, 0);
    launch(b, 4, 0, -Math.PI / 2, -50 * KPH, 0);
    launch(c, 28, 0, -Math.PI / 2, -90 * KPH, 0);
    expect(staged([a, b, c], false, [new Probe(a, X), new Probe(b, NX), new Probe(c, NX)], [FREEWHEEL, FREEWHEEL, FREEWHEEL], 6)).toBe("5893966afe381447");
  });
});
