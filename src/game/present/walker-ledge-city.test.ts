import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { setGround } from "../world/ground.ts";
import { placeProps, propColliders, solidsOf } from "../world/placements.ts";
import { armSolids } from "../world/surfaces.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { LADDER, overRoof, type Roof, roofPoint } from "../world/openworld/openworld-roofs.ts";
import { type RoofSolids, roofSolidsOf, wayPoint } from "../world/openworld/openworld-ways-up.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import type { RagdollSystem } from "./engine-ragdoll.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { loadedRagdolls } from "./ragdoll-throws.test-util.ts";
import { STANDING } from "./walker-leap-moves.ts";
import { SPRINT_SPEED, WALK_SPEED } from "./walker-locomotion.ts";

const FRAME = 1 / FRAME_HZ;
/** The lanes behind the streets are this wide at most (m), and he runs up this far (m). */
const LANE_MOST = 6;
const RUN_UP = 4.5;
/** The far roof is this much (m) higher at most for him to catch it across a lane, and this much lower at most to land on it on his feet. */
const CATCHES_UP = 1.6;
const LANDS_DOWN = 2;

const lots = layOutLots();
const solids = roofSolidsOf(lots);
const look = { cop: false, look: driverLook(0, 0) };
const at = new THREE.Vector3();
let sys: RagdollSystem;

beforeAll(async () => {
  const track = new Track(parseTrack(openWorldCourse(lots)));
  const placed = placeProps(track);
  sys = await loadedRagdolls();
  setGround(track.ground());
  armSolids(solidsOf([], propColliders(placed)));
  sys.setCourse(track, placed, null);
});

afterAll(() => {
  sys.dispose();
  armSolids(null);
  setGround(null);
});

/** A leap from one roof to another: where he leaves the first (x, z), the way he goes, how wide the gap is and how much higher the other roof (m). */
type Lane = { from: RoofSolids; to: RoofSolids; x: number; z: number; yaw: number; gap: number; rise: number };

/** Whether a man goes freely over `roof` at (x, z): nothing of what stands on it is in his way. */
const isFree = ({ roof, boxes }: RoofSolids, x: number, z: number): boolean => overRoof(roof, x, z) && !boxes.some((box) => x > box.x0 - 0.35 && x < box.x1 + 0.35 && z > box.z0 - 0.35 && z < box.z1 + 0.35 && box.y1 > roof.top + 0.05);

/** Every lane between two roofs a man could run at, one way over each, where nothing on either roof stands in his way. */
function lanes(): Lane[] {
  const out: Lane[] = [];
  const near = (roof: Roof, x: number, z: number): RoofSolids | undefined => solids.find((other) => other.roof !== roof && overRoof(other.roof, x, z));
  for (const from of solids)
    for (const side of [-1, 1]) {
      const { roof } = from;
      const dirX = side * roof.sin;
      const dirZ = side * roof.cos;
      for (let out0 = 1 - roof.halfDepth; out0 < roof.halfDepth - 1; out0 += 0.5) {
        const { x, z } = roofPoint(roof, out0, side * roof.halfWidth);
        let gap = 0.1;
        while (gap < LANE_MOST && near(roof, x + dirX * gap, z + dirZ * gap) === undefined) gap += 0.05;
        const to = near(roof, x + dirX * gap, z + dirZ * gap);
        if (gap < 1 || to === undefined) continue;
        const steps = Array.from({ length: 20 }, (_, k) => 0.2 + k * 0.25);
        if (steps.some((back) => !isFree(from, x - dirX * back, z - dirZ * back)) || steps.slice(0, 6).some((on) => !isFree(to, x + dirX * (gap + on), z + dirZ * (gap + on)))) continue;
        out.push({ from, to, x, z, yaw: Math.atan2(dirX, dirZ), gap, rise: to.roof.top - roof.top });
        break;
      }
    }
  return out;
}

const run = (seconds: number, each: () => void = () => {}): void => {
  for (let f = 0; f < Math.round(seconds * FRAME_HZ); f++) {
    each();
    sys.update(FRAME, [], true, false, null);
    sys.walkerTorso(at);
  }
};

/** He leaves the roof at `speed` m/s, by a jump or not: whether he caught an edge, how far (m) down he went loose (NaN: he did not), and how high he stands over the other roof (m; NaN when he does not). */
function leaps({ from, to, x, z, yaw }: Lane, speed: number, jumps: boolean): { caught: boolean; loose: number; stands: number } {
  const { top } = from.roof;
  const back = { x: x - RUN_UP * Math.sin(yaw), z: z - RUN_UP * Math.cos(yaw) };
  sys.setFixedBoxes([...from.boxes, ...to.boxes]);
  // The roofs come into the dummies' world with the first to stand there.
  sys.startWalker(new THREE.Vector3(back.x, top + 1, back.z), yaw, look);
  run(0.3);
  sys.stopWalker();
  sys.startWalker(new THREE.Vector3(back.x, top, back.z), yaw, look, WALKER_SLOT, new THREE.Vector3(speed * Math.sin(yaw), 0, speed * Math.cos(yaw)));
  const { walker } = sys;
  const out = { caught: false, loose: NaN, stands: NaN };
  let jumped = !jumps;
  run(speed === WALK_SPEED ? 5 : 3.5, () => {
    const gone = (at.x - x) * Math.sin(yaw) + (at.z - z) * Math.cos(yaw);
    walker.heading = yaw;
    walker.command = walker.state === "stand" && gone > 1 ? 0 : speed;
    walker.ask();
    if (!jumped && gone > -0.15 - 0.06 * speed) jumped = walker.jump();
    out.caught ||= walker.state === "leap" && walker.leap.caught >= 0;
    if (walker.state === "down" && Number.isNaN(out.loose)) out.loose = top + STANDING - at.y;
  });
  if (walker.state === "stand") out.stands = at.y - STANDING - to.roof.top;
  sys.stopWalker();
  return out;
}

describe("given the city's own roofs with a lane between them", () => {
  const all = lanes();

  // mutation: sed -i 's/ \&\& (asked > 0 || clings)) {/ \&\& clings) {/' src/game/present/walker-leap.ts
  it("when he sprints and jumps over the lane, then he stands on the other roof, where it is not too high or low for him, and most often by its edge", () => {
    const within = all.filter(({ rise }) => rise > -LANDS_DOWN && rise < CATCHES_UP);
    expect(within.length, "control: such lanes").toBeGreaterThan(5);
    let caught = 0;
    for (const lane of within) {
      const went = leaps(lane, SPRINT_SPEED, true);
      const said = `a lane ${lane.gap.toFixed(2)} m wide, the other roof ${lane.rise.toFixed(2)} m higher, at ${lane.x.toFixed(1)}, ${lane.z.toFixed(1)}`;
      expect(Math.abs(went.stands), `${said}: over the other roof (m)`).toBeLessThan(0.15);
      if (went.caught) caught++;
    }
    expect(caught, `of ${within.length} by its edge`).toBeGreaterThan(within.length / 2);
  });

  // mutation: sed -i 's/^    return down > LOOSE_AT || (down > LOOSE_FROM/    return down > 99 || (down > 99/' src/game/present/walker-leap.ts
  it("when he only walks off into the lane, or jumps at a wall far too high, then he goes loose before he is 3.2 m down", () => {
    const lane = all.find(({ rise }) => Math.abs(rise) < 1)!;
    const high = all.find(({ rise }) => rise > 3)!;
    for (const [said, went] of [["walks off", leaps(lane, WALK_SPEED, false)], ["at a high wall", leaps(high, SPRINT_SPEED, true)]] as const) {
      expect(went.caught, said).toBe(false);
      expect(went.loose, `${said}: how far down (m)`).toBeGreaterThan(0.9);
      expect(went.loose, `${said}: how far down (m)`).toBeLessThan(3.2);
    }
  });
});

describe("given the city's fire escapes", () => {
  // mutation: sed -i 's/^const LOOKS_WITHIN = -0.1;/const LOOKS_WITHIN = 0.5;/' src/game/present/walker-leap.ts
  it("when a man lets go of the ladder beside a landing and steers to it, then he catches its floor's edge and stands on it", () => {
    const escapes = lots.ways.filter((way) => way.landings.length > 0);
    expect(escapes.length, "control: fire escapes").toBeGreaterThan(5);
    for (const way of escapes.slice(0, 6)) {
      const landing = way.landings.at(-1)!;
      const from = landing - 0.6;
      const on = wayPoint(way, 0, LADDER.climber);
      const yaw = Math.atan2(-way.outX, -way.outZ);
      sys.setFixedBoxes(solids[way.roof]!.boxes);
      sys.startWalker(new THREE.Vector3(on.x, from, on.z), yaw, look);
      const { walker } = sys;
      run(0.3, () => walker.hang(on.x, from + STANDING, on.z, yaw));
      walker.fall(0, 0);
      let caught = false;
      run(2.5, () => {
        walker.heading = Math.atan2(way.sideX, way.sideZ);
        walker.command = walker.state === "leap" ? WALK_SPEED : 0;
        caught ||= walker.state === "leap" && walker.leap.caught >= 0;
      });
      const said = `${lots.places[way.place]!.name}, ${landing.toFixed(1)} m up`;
      expect([caught, walker.state], said).toEqual([true, "stand"]);
      expect(at.y - STANDING - landing, `${said}: over the landing (m)`).toBeCloseTo(0, 1);
      sys.stopWalker();
    }
  });
});
