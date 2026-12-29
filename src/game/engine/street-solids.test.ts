import "../kernel/rapier-node.test-util.ts";
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { RagdollSystem } from "../present/engine-ragdoll.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { RUN_SPEED, WALK_SPEED } from "../present/walker-locomotion.ts";
import { gap } from "../world/collider-drawn.test-util.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { citySeats, SEAT } from "../world/openworld/street-seats.ts";
import { type Placed, placeProps, propColliders, solidsOf } from "../world/placements.ts";
import { SCENERY_ASSETS } from "../world/scenery-assets/index.ts";
import { armSolids } from "../world/surfaces.ts";
import { Track } from "../world/track.ts";

const FRAME = 1 / FRAME_HZ;
const WAYS = 8;
/** He is up from a stumble within this long (s). */
const BACK_SECONDS = 6;
/** Whoever has gone this far (m) from where he was stopped is out. */
const OUT_M = 0.8;
/** Half his width (m): he starts where nothing solid is nearer. */
const BODY_HALF = 0.25;
/** Standing, his torso is lower than this (m). */
const STANDING = 1.4;

/** Whether somebody with his middle at (`ahead`, `across`) of `prop`'s own frame (m) has his legs in what is drawn: a pot's own half, a table or a chair, the shelter's glass at its back or an end. */
function isInDrawn(prop: Placed, ahead: number, across: number): boolean {
  if (prop.prefab === PREFAB.cafeSet) return hypot2(ahead, across) < 0.3 || (Math.abs(ahead) < 0.15 && Math.abs(Math.abs(across) - 0.62) < 0.15);
  if (prop.prefab === PREFAB.busShelter) return (Math.abs(across) < 1.9 && Math.abs(ahead + 0.5) < 0.05) || (Math.abs(ahead) < 0.4 && Math.abs(Math.abs(across) - 2) < 0.05);
  return hypot2(ahead, across) < 0.2 * prop.sx;
}

const track = new Track(openWorldCourse(layOutLots()));
const placed = placeProps(track);
const colliders = propColliders(placed);
const isPot = (prop: Placed): boolean => prop.asset !== undefined && SCENERY_ASSETS[prop.asset]!.id.startsWith("greenery-pot-");
const indexesOf = (is: (prop: Placed) => boolean): number[] => placed.flatMap((prop, index) => (is(prop) ? [index] : []));

let sys: RagdollSystem;
beforeAll(async () => {
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  armSolids(solidsOf([], colliders));
  sys.setCourse(track, placed, null);
}, 60_000);
afterAll(() => {
  sys.dispose();
  armSolids(null);
});

const torso = () => sys["dolls"][WALKER_SLOT]!.bodies[0]!.translation();

/** He walks along `yaw` at `speed` for `seconds`; `each` is called every frame. */
function walk(yaw: number, speed: number, seconds: number, each: () => void = () => {}): void {
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
    sys.walker.heading = yaw;
    sys.walker.command = speed;
    sys.walker.ask();
    sys.update(FRAME, [], true, false, null);
    each();
  }
}

describe("given the player on foot by a café set, the bus shelter and the pots beside the stoops", () => {
  const cafes = indexesOf((prop) => prop.prefab === PREFAB.cafeSet);
  const shelters = indexesOf((prop) => prop.prefab === PREFAB.busShelter);
  const pots = indexesOf(isPot);
  /** Each kind, one of each it stands as, and how far (m) off its middle he starts. */
  const kinds = [
    { name: "café set", at: cafes, out: 2 },
    { name: "bus shelter", at: shelters, out: 3.2 },
    { name: "pot", at: [pots[0]!, pots[Math.floor(pots.length / 2)]!, pots.at(-1)!], out: 1.1 },
  ];

  // mutation: sed -i 's/^  for (const prop of placed) if (prop.asset !== undefined \&\& POTS.has(prop.asset)) .*//' src/game/present/ragdoll-solids.ts
  // mutation: sed -i 's/^  const plan = \[circlePiece(0.2, 0, 0.02), .*/  const plan = [circlePiece(0.2, 0, 0.02)];/' src/game/world/street-kit.ts
  // mutation: sed -i '/^    plan.push(boxPiece(0.45, 0.015, 0, side \* 2, 0.2, 2.2));/d' src/game/world/street-kit.ts
  it("when he walks and runs at each from eight sides and then turns back, then he is never in it, and he gets back out from between it and whatever stands by it", () => {
    const wrong: string[] = [];
    let met = 0;
    let walks = 0;
    for (const { name, at, out } of kinds) {
      for (const index of at) {
        const prop = placed[index]!;
        for (let way = 0; way < WAYS; way++) {
          const yaw = (way * 2 * Math.PI) / WAYS;
          const from = new THREE.Vector3(prop.x - detSin(yaw) * out, 0, prop.z - detCos(yaw) * out);
          if (colliders.some((solid) => solid.base < 1.6 && hypot2(solid.x - from.x, solid.z - from.z) < solid.r + 1 && gap(solid, from.x, Math.min(solid.top, 0.5), from.z) < BODY_HALF)) continue;
          for (const speed of [WALK_SPEED, RUN_SPEED]) {
            walks++;
            const label = `${name} ${index}, way ${way} at ${speed} m/s`;
            sys.stopWalker();
            sys.startWalker(from, yaw, { cop: false, look: driverLook(1, 0) });
            let isIn = false;
            const look = (): void => {
              const { x, y, z } = torso();
              const cos = detCos(prop.yaw);
              const sin = detSin(prop.yaw);
              isIn ||= y < STANDING && isInDrawn(prop, (x - prop.x) * cos - (z - prop.z) * sin, (x - prop.x) * sin + (z - prop.z) * cos);
            };
            walk(yaw, speed, out / speed + 1.5, look);
            const reached = torso();
            const deep = { x: reached.x, z: reached.z };
            if ((deep.x - prop.x) * detSin(yaw) + (deep.z - prop.z) * detCos(yaw) < 0.2) met++;
            // Back the way he came, or, with a house there, to either side.
            let isOut = false;
            for (const turn of [Math.PI, Math.PI / 2, -Math.PI / 2]) {
              if (isOut) break;
              walk(yaw + turn, WALK_SPEED, sys.walker.state === "stand" ? 1.5 : BACK_SECONDS, look);
              const now = torso();
              isOut = sys.walker.state === "stand" && hypot2(now.x - deep.x, now.z - deep.z) > OUT_M;
            }
            if (isIn) wrong.push(`${label}: in it`);
            if (!isOut) wrong.push(`${label}: held at ${(deep.x - prop.x).toFixed(2)}, ${(deep.z - prop.z).toFixed(2)}`);
          }
        }
      }
    }
    expect(walks, "control: walks from where he can stand").toBeGreaterThan(70);
    expect(met, "control: walks one of them stopped").toBeGreaterThan(20);
    expect(wrong.slice(0, 6).join("; "), `${wrong.length} walks`).toBe("");
  }, 120_000);

  // mutation: sed -i 's/for (const way of \[-CHAIR.walk, CHAIR.walk\])/for (const way of [-0.1, 0.1])/' src/game/world/openworld/street-seats.ts
  it("when he comes to every seat of a café set or the shelter from the street, stands before it to sit and gets up, then he is on his feet there and walks away from it", () => {
    const rows = citySeats(placed, []);
    const wrong: string[] = [];
    let seats = 0;
    for (const index of [...cafes, ...shelters]) {
      const prop = placed[index]!;
      for (let row = 0; row < rows.length; row += SEAT.FLOATS) {
        if (hypot2(rows[row + SEAT.hipX]! - prop.x, rows[row + SEAT.hipZ]! - prop.z) > 1.6) continue;
        seats++;
        const x = rows[row + SEAT.walkX]!;
        const z = rows[row + SEAT.walkZ]!;
        // Out of the shelter's open front; along the set, off the chair's end.
        const isCafe = prop.prefab === PREFAB.cafeSet;
        const side = isCafe ? Math.sign((x - prop.x) * detCos(prop.yaw) - (z - prop.z) * detSin(prop.yaw)) : 1;
        const outX = side * detCos(prop.yaw);
        const outZ = -side * detSin(prop.yaw);
        const yaw = Math.atan2(-outX, -outZ);
        sys.stopWalker();
        sys.startWalker(new THREE.Vector3(x + outX, 0, z + outZ), yaw, { cop: false, look: driverLook(1, 0) });
        let nearest = Infinity;
        walk(yaw, WALK_SPEED, 1.4, () => {
          const at = torso();
          nearest = Math.min(nearest, hypot2(at.x - x, at.z - z));
        });
        const label = `${prop.prefab}'s seat at ${rows[row]!.toFixed(1)}, ${rows[row + SEAT.hipZ]!.toFixed(1)}`;
        if (nearest > 0.25 || sys.walker.state !== "stand") wrong.push(`${label}: ${nearest.toFixed(2)} m short, ${sys.walker.state}`);
        // Up again he stands at the walk's spot.
        sys.stopWalker();
        sys.startWalker(new THREE.Vector3(x, 0, z), yaw, { cop: false, look: driverLook(1, 0) });
        walk(yaw + Math.PI, WALK_SPEED, 1.5);
        const away = torso();
        if ((away.x - x) * outX + (away.z - z) * outZ < 1 || sys.walker.state !== "stand") wrong.push(`${label}: ${((away.x - x) * outX + (away.z - z) * outZ).toFixed(2)} m away, ${sys.walker.state}`);
      }
    }
    expect(seats, "ways to the seats of the café sets and the shelter").toBe(cafes.length * 4 + shelters.length * 3);
    expect(wrong.slice(0, 6).join("; "), `${wrong.length} seats`).toBe("");
  }, 60_000);
});
