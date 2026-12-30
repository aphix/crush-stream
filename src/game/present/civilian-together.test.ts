import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { newCast } from "../ai/civilians/society-scenes.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { DOOR } from "../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../world/openworld/openworld-stoops.ts";
import { emptyPoses } from "./civilian-art.test-util.ts";
import { type CrowdSight, CivilianArt } from "./civilian-art.ts";
import { CrowdGaze } from "./civilian-gaze.ts";
import { blankSenses } from "./civilian-gaze-table.ts";
import { LifeArt } from "./life-art.ts";
import { PARTS } from "./ragdoll-body.ts";

const FRAME = 1 / FRAME_HZ;
const SEEN: CrowdSight = { probe: { x: 0, z: 0, yaw: 0, radius: 0, halfDepth: 0, halfWidth: 0, top: 0, under: 0, feet: 0 }, seenAtProbe: () => true };
/** Seconds they walk before anything is measured, and until they come to a street corner. */
const SETTLED = 1;
const CORNER = 4;
const FOREARMS = [3, 5] as const;
const FEET = [10, 11] as const;
const CHEST = 0;
const HEAD = 1;
/** A heel or a toe this near (m) the ground bears on it: a walker carries his foot only 3 cm over it. */
const ON_THE_GROUND = 0.003;

/** People drawn as the game draws them, looking where the game has them look, with their prams. */
class Street {
  readonly poses;
  readonly art;
  readonly life = new LifeArt(2, []);
  private readonly gaze;
  private readonly city = newCast(12);

  constructor(count: number) {
    this.poses = emptyPoses(count);
    this.poses.age.fill(34);
    this.poses.partner.fill(-1);
    this.art = new CivilianArt(count, count);
    this.gaze = new CrowdGaze(count);
    this.art.gaze = this.gaze;
    this.life.follow(this.art);
  }

  /** `who` is at `seconds` of a way north and, from `CORNER`, east, `aside` m to the left of its line. */
  walk(who: number, pace: number, aside: number, seconds: number): void {
    const { x, z, yaw, speed, stride } = this.poses;
    const past = pace * (seconds - CORNER);
    x[who] = past < 0 ? aside : past;
    z[who] = past < 0 ? past : -aside;
    yaw[who] = past < 0 ? 0 : Math.PI / 2;
    speed[who] = pace;
    stride[who] = pace * seconds * STRIDE_RADIANS_PER_METRE;
  }

  does(who: number, activity: number, seconds: number, partner = -1): void {
    this.poses.activity[who] = activity;
    this.poses.activityClock[who] = seconds;
    this.poses.activityLeft[who] = ACTIVITY_OPEN_ENDED;
    this.poses.partner[who] = partner;
  }

  frame(): void {
    this.gaze.update(this.poses, FRAME, blankSenses());
    this.art.update(this.poses, 0, 0, SEEN, FRAME);
    this.life.update(this.poses, null, this.city.state, this.city.tick, 0, 0, FRAME);
  }

  palm(who: number, side: number): THREE.Vector3 {
    const rest = new THREE.Vector3();
    this.art.palmRest(who, rest);
    if (side === 0) rest.x = -rest.x;
    return this.point(who, FOREARMS[side]!, rest);
  }

  point(who: number, part: number, rest: THREE.Vector3): THREE.Vector3 {
    const out = new THREE.Vector3();
    if (!this.art.partPoint(who, part, rest, out)) throw new Error(`nobody draws ${who}`);
    return out;
  }

  /** How far (rad) her face is up or down from level. */
  headTilt(who: number): number {
    const middle = new THREE.Vector3(...PARTS[HEAD].c);
    return Math.abs(Math.asin(this.point(who, HEAD, middle.clone().add(new THREE.Vector3(0, 0, 1))).sub(this.point(who, HEAD, middle)).normalize().y));
  }
}

describe.each([[5, 0.62], [5, -0.62], [9, 0.62]])("given a parent with a child of %i by the hand, %f m to the left, on the way to school", (years, aside) => {
  let farthest = 0;
  let steepest = 0;
  let ahead = 0;
  let frames = 0;
  const street = new Street(2);
  street.poses.age[1] = years;
  for (let frame = 0; frame < 19 * FRAME_HZ; frame++) {
    const seconds = frame * FRAME;
    street.walk(0, 1.1, 0, seconds);
    street.walk(1, 1.1, aside, seconds);
    street.does(0, ACTIVITY.leadChild, seconds, 1);
    street.does(1, ACTIVITY.ledByHand, seconds, 0);
    street.frame();
    if (seconds < SETTLED) continue;
    const [parents, childs] = aside > 0 ? [1, 0] : [0, 1];
    farthest = Math.max(farthest, street.palm(0, parents).distanceTo(street.palm(1, childs)));
    frames += 2;
    for (const who of [0, 1]) {
      const tilt = street.headTilt(who);
      steepest = Math.max(steepest, tilt);
      if (tilt < 0.26) ahead++;
    }
  }

  // mutation: sed -i 's/^    pose.gripAhead = (dx \* sin + dz \* cos) \/ size;/    pose.gripAhead = 0.4;/' src/game/present/civilian-pose.ts
  it("when they walk and turn a corner, then the child's palm is in the parent's in every frame", () => {
    expect(farthest, "from palm to palm (m)").toBeLessThan(0.05);
  });

  // mutation: sed -i 's/^    if (!isHandInHand(poses.activity\[civilian\]!)) return true;/    return true;/' src/game/present/civilian-gaze.ts
  it("when they walk for eighteen seconds, then they glance at each other but mostly look ahead, no head ever tipped back to the sky or down on the chest", () => {
    expect(steepest, "the steepest a face is (rad)").toBeLessThan(0.62);
    expect(steepest, "they do glance (rad)").toBeGreaterThan(0.2);
    expect(ahead / frames, "the share of the time a face is near level").toBeGreaterThan(0.7);
  });
});

describe("given somebody who pushes a pram", () => {
  const HANDLE = { up: 0.95, behind: 0.45, half: 0.24 } as const;

  // mutation: sed -i 's/^    this.prams.pushers = art;/    void art;/' src/game/present/life-art.ts
  it.each([31, 80])("when she is %i years old, walks and turns a corner, then both her palms are on its handle in every frame", (years) => {
    const street = new Street(1);
    street.poses.age[0] = years;
    const matrix = new THREE.Matrix4();
    let farthest = 0;
    for (let frame = 0; frame < 8 * FRAME_HZ; frame++) {
      const seconds = frame * FRAME;
      street.walk(0, 1.1, 0, seconds);
      street.does(0, ACTIVITY.pushPram, seconds);
      street.frame();
      if (seconds < SETTLED) continue;
      street.life.prams.mesh.getMatrixAt(0, matrix);
      matrix.invert();
      for (const side of [0, 1]) {
        const palm = street.palm(0, side).applyMatrix4(matrix);
        farthest = Math.max(farthest, Math.hypot(Math.max(0, Math.abs(palm.x) - HANDLE.half), palm.y - HANDLE.up, palm.z + HANDLE.behind));
      }
    }
    expect(farthest, "from a palm to the handle (m)").toBeLessThan(0.06);
  });
});

describe("given somebody who goes up or down a house's front steps", () => {
  // mutation: sed -i 's/^  if (evenly) stoops.liftFeet(/  if (false) stoops.liftFeet(/' src/game/present/civilian-pose.ts
  it.each([1, -1])("when the way is %i (up, down) at a brisk walk, then the chest goes evenly, not by a jump a step", (up) => {
    const PACE = 1.6;
    const street = new Street(1);
    const { poses, art } = street;
    art.stoops = new Stoops([{ x: 0, z: 0, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 }]);
    const way = up * PACE;
    let before = NaN;
    let most = 0;
    let climbed = 0;
    for (let frame = 0; frame < 120; frame++) {
      poses.x[0] = (up > 0 ? 3.4 : 0.3) - way * frame * FRAME;
      poses.z[0] = DOOR.across;
      poses.yaw[0] = (-up * Math.PI) / 2;
      poses.speed[0] = PACE;
      poses.stride[0] = PACE * frame * FRAME * STRIDE_RADIANS_PER_METRE;
      poses.onSpur[0] = 1;
      art.stoops.liftFeet(poses.x, poses.z, poses.feetY, 0);
      street.frame();
      const height = street.point(0, CHEST, new THREE.Vector3(...PARTS[CHEST].c)).y;
      if (frame > 0) {
        most = Math.max(most, Math.abs(height - before));
        climbed += height - before;
      }
      before = height;
    }
    expect(climbed * up, "control: the metres climbed").toBeGreaterThan(0.6);
    expect(most, "the chest's most in a frame (m)").toBeLessThan(0.035);
  });
});

describe("given somebody who walks, runs or sprints down the street", () => {
  // mutation: sed -i 's/^  step\[STEP_GROUND\] = Math.min(1, LONGEST_STRIDE \/ strideQuery\[STRIDE_LENGTH\]!);/  step[STEP_STRIDE] = Math.min(LONGEST_STRIDE, strideQuery[STRIDE_LENGTH]!);\n  step[STEP_GROUND] = 1;/' src/game/present/civilian-anim-walk.ts
  it.each([1.4, 3, 4.8, 6])("when the pace is %f m/s, then a foot that is down stays where it came down", (pace) => {
    const street = new Street(1);
    const down = new Map<string, THREE.Vector3>();
    let slip = 0;
    let steps = 0;
    for (let frame = 0; frame < (CORNER - 0.2) * FRAME_HZ; frame++) {
      street.walk(0, pace, 0, frame * FRAME);
      street.frame();
      if (frame * FRAME < SETTLED) continue;
      for (const foot of FEET) {
        const { c, h } = PARTS[foot];
        for (const end of [-1, 1]) {
          const at = street.point(0, foot, new THREE.Vector3(c[0], c[1] - h[1], c[2] + end * h[2]));
          const key = `${foot} ${end}`;
          const from = down.get(key);
          if (at.y > ON_THE_GROUND) down.delete(key);
          else if (from === undefined) {
            down.set(key, at);
            steps++;
          } else slip = Math.max(slip, hypot2(at.x - from.x, at.z - from.z));
        }
      }
    }
    expect(steps, "times a heel or a toe came down").toBeGreaterThan(8);
    expect(slip, "the farthest one slid (m)").toBeLessThan(0.03);
  });
});
