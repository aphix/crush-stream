import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { emptyPoses } from "./civilian-art.test-util.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { EYE_YAW_LIMIT } from "./civilian-gaze-constants.ts";
import { poseCivilian } from "./civilian-pose.ts";
import { driverLook } from "./driver-look.ts";
import { EYES_KEPT } from "./dummy-eyes.ts";
import { HEAD, LIDS_AT, ORBS_AT, ROW_TEXELS } from "./dummy-rig.ts";
import { PRINT_CELL } from "./dummy-texture.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

/** Her lit program's fragment stage, as compiled over three's standard shader. */
function litFragment(): string {
  const mesh = new DummyMesh(1);
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader, fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
  mesh.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.fragmentShader;
}

/** Slot 0's eye turn in its row: yaw, then pitch. */
function eyesOf(mesh: DummyMesh): [number, number] {
  const rows = mesh["rows"];
  return [rows[ORBS_AT * 4 + 3]!, rows[(ORBS_AT + 1) * 4 + 3]!];
}

const ORIGIN = new THREE.Vector3();
const UPRIGHT = new THREE.Quaternion();
const lidsOf = (mesh: DummyMesh, slot: number): number => mesh["rows"][(slot * ROW_TEXELS + LIDS_AT) * 4 + 3]!;

/** Two men with a number each, their heads posed once. */
function pair(): DummyMesh {
  const mesh = new DummyMesh(2);
  for (const slot of [0, 1]) {
    mesh.dress(slot, false, { ...driverLook(1, 0), woman: false, who: 11 + slot });
    mesh.pose(slot, HEAD, ORIGIN, UPRIGHT);
  }
  return mesh;
}

/** `seconds` of frames, `each` called after each with its time. */
function watch(mesh: DummyMesh, seconds: number, each: (time: number) => void): void {
  for (let frame = 1; frame <= seconds * FRAME_HZ; frame++) {
    mesh.jiggle(1 / FRAME_HZ);
    each(frame / FRAME_HZ);
  }
}

type Blink = { from: number; to: number; shut: number };

/** Slot `slot`'s blinks over `seconds`: when each began and ended (s), and how far shut it got. */
function blinksOf(mesh: DummyMesh, slot: number, seconds: number): Blink[] {
  const blinks: Blink[] = [];
  let open = true;
  watch(mesh, seconds, (time) => {
    const shut = lidsOf(mesh, slot);
    if (shut > 0 && open) blinks.push({ from: time, to: time, shut });
    open = shut === 0;
    if (!open) Object.assign(blinks.at(-1)!, { to: time, shut: Math.max(shut, blinks.at(-1)!.shut) });
  });
  return blinks;
}

const WATCHED_S = 240;

describe("given two men standing awake", () => {
  // mutation: sed -i 's/^const BLINK_WITHIN_S = 2;/const BLINK_WITHIN_S = 0;/' src/game/present/dummy-eyes.ts
  it("when one is watched for four minutes, then he blinks 2 to 6 s apart at irregular times, now and then twice, each blink about 0.15 s", () => {
    const blinks = blinksOf(pair(), 0, WATCHED_S);
    const gaps = blinks.slice(1).map((blink, k) => blink.from - blinks[k]!.from);
    const twice = gaps.filter((gap) => gap < 0.5).length;
    // A second blink puts the next one that much nearer, and a frame either way.
    const plain = gaps.filter((gap) => gap >= 0.5);
    expect(blinks.length, "blinks").toBeGreaterThan(WATCHED_S / 6);
    expect(Math.min(...plain), "the shortest gap (s)").toBeGreaterThan(1.65);
    expect(Math.max(...plain), "the longest gap (s)").toBeLessThan(6.05);
    expect(Math.max(...plain) - Math.min(...plain), "the gaps' spread (s)").toBeGreaterThan(2);
    expect(twice, "double blinks").toBeGreaterThan(0);
    expect(twice, "double blinks").toBeLessThan(blinks.length / 4);
    expect(Math.max(...blinks.map((blink) => blink.to - blink.from)), "the longest blink (s)").toBeLessThan(0.16);
    expect(Math.min(...blinks.map((blink) => blink.shut)), "the least shut").toBeGreaterThan(0.6);
  });

  // mutation: sed -i 's/hash16(look.who ?? look.face ?? 0, s)/0/' src/game/present/ragdoll-mesh.ts
  it("when both are watched for four minutes, then they do not blink together", () => {
    const [mine, his] = [blinksOf(pair(), 0, WATCHED_S), blinksOf(pair(), 1, WATCHED_S)];
    const together = mine.filter((blink) => his.some((other) => Math.abs(other.from - blink.from) < 0.05)).length;
    expect(his.length, "control: the other blinks").toBeGreaterThan(WATCHED_S / 6);
    expect(together, "blinks begun together").toBeLessThan(mine.length / 8);
  });

  // mutation: sed -i 's/^const WANDER = Float64Array.of(0.1, 0.05);/const WANDER = Float64Array.of(0, 0);/' src/game/present/dummy-eyes.ts
  it("when one looks at nothing for a minute, then his eyes wander a few degrees about the middle and never jump", () => {
    const mesh = pair();
    let [widest, fastest, before] = [0, 0, 0];
    watch(mesh, 60, () => {
      const [yaw] = eyesOf(mesh);
      widest = Math.max(widest, Math.abs(yaw));
      fastest = Math.max(fastest, Math.abs(yaw - before));
      before = yaw;
    });
    expect(widest, "the widest (rad)").toBeGreaterThan(0.04);
    expect(widest, "the widest (rad)").toBeLessThan(0.105);
    expect(fastest, "the most in a frame (rad)").toBeLessThan(0.01);
  });

  // mutation: sed -i 's/Math.min(LIMIT\[axis\]!, this.turned/Math.min(9, this.turned/' src/game/present/dummy-eyes.ts
  it("when his eyes are already as far aside as an eye goes, then wandering takes them no farther; told to look there at something, they hold still", () => {
    const mesh = pair();
    let widest = 0;
    mesh.eyes(0, EYE_YAW_LIMIT, 0, true);
    watch(mesh, 60, () => (widest = Math.max(widest, eyesOf(mesh)[0])));
    expect(widest, "the widest (rad)").toBeCloseTo(EYE_YAW_LIMIT, 6);
    mesh.eyes(0, 0.2, 0.1);
    watch(mesh, 1, () => {});
    expect(eyesOf(mesh)[0], "on the thing, across (rad)").toBeCloseTo(0.2, 6);
    expect(eyesOf(mesh)[1], "on the thing, down (rad)").toBeCloseTo(0.1, 6);
  });

  // mutation: sed -i 's/      if (((this.headsPosed >> s) \& 1) === 0) moved = /      moved = /' src/game/present/ragdoll-mesh.ts
  it("when their heads are posed every frame, then drawing them never sends their rows a second time that frame", () => {
    const mesh = pair();
    let sentAgain = 0;
    let blinked = 0;
    for (let frame = 0; frame < 20 * FRAME_HZ; frame++) {
      for (const slot of [0, 1]) mesh.pose(slot, HEAD, ORIGIN, UPRIGHT);
      blinked += Number(lidsOf(mesh, 0) > 0);
      const { version } = mesh["dolls"];
      mesh.jiggle(1 / FRAME_HZ);
      sentAgain += mesh["dolls"].version - version;
    }
    expect(blinked, "control: frames he blinked").toBeGreaterThan(0);
    expect(sentAgain, "rows sent again").toBe(0);
  });
});

describe("given people who are not awake", () => {
  // mutation: sed -i 's/ACTIVITY.asleep ? EYES_KEPT.asleep/ACTIVITY.asleep ? EYES_KEPT.awake/' src/game/present/civilian-pose.ts
  it("when a civilian is asleep in bed, then her eyes are shut; up again, they are open", () => {
    const mesh = new DummyMesh(1);
    const poses = emptyPoses(1);
    const smoothing = new PoseSmoothing(1);
    /** The least and the most her lids are shut in ten seconds of `activity`. */
    const lidsIn = (activity: number): [number, number] => {
      poses.activity[0] = activity;
      const seen: number[] = [];
      for (let frame = 0; frame < 10 * FRAME_HZ; frame++) {
        smoothing.begin(1, 1 / FRAME_HZ);
        poseCivilian(mesh, 0, poses, 0, smoothing, null);
        mesh.jiggle(1 / FRAME_HZ);
        seen.push(lidsOf(mesh, 0));
      }
      return [Math.min(...seen), Math.max(...seen)];
    };
    expect(lidsIn(ACTIVITY.asleep), "asleep").toEqual([1, 1]);
    expect(lidsIn(ACTIVITY.none)[0], "up").toBe(0);
  });

  // mutation: sed -i 's/this.walkers\[s\]!.state !== "down" ? EYES_KEPT.awake : EYES_KEPT.out/true ? EYES_KEPT.awake : EYES_KEPT.awake/' src/game/present/ragdoll-pool.ts
  it("when a man on his feet is knocked down, then he blinked before and lies with his eyes open and still", async () => {
    const sys = await flatSystem();
    sys.startWalker(ORIGIN, 0, { cop: false, look: driverLook(1, 0) });
    const seen = (seconds: number): number => {
      let shut = 0;
      for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
        sys.update(1 / FRAME_HZ, [], true, true, null);
        sys.pickMesh.jiggle(1 / FRAME_HZ);
        shut += Number(lidsOf(sys.pickMesh, WALKER_SLOT) > 0);
      }
      return shut;
    };
    expect(seen(12), "frames his lids moved on his feet").toBeGreaterThan(0);
    sys.walker["drop"]();
    seen(1);
    expect(seen(5), "frames his lids moved as he lay").toBe(0);
    expect(sys.walker.state, "control: he lies").toBe("down");
    sys.dispose();
  });

  it("when somebody out cold is watched, then his eyes stay where they were turned", () => {
    const mesh = pair();
    mesh.eyes(0, 0.2, 0.1);
    mesh.keepEyes(0, EYES_KEPT.out);
    expect(blinksOf(mesh, 0, 20), "blinks").toHaveLength(0);
    expect(eyesOf(mesh)[0], "across (rad)").toBeCloseTo(0.2, 6);
  });
});

describe("given a person's dummy whose eyes turn in her head", () => {
  it("when they are turned 0.3 rad toward her +x and 0.2 down, then her row carries both; dressed again, they are centred", () => {
    const mesh = new DummyMesh(1);
    mesh.eyes(0, 0.3, 0.2);
    mesh.pose(0, HEAD, ORIGIN, UPRIGHT);
    const [yaw, pitch] = eyesOf(mesh);
    expect(yaw, "across (rad)").toBeCloseTo(0.3, 6);
    expect(pitch, "down (rad)").toBeCloseTo(0.2, 6);
    mesh.dress(0, false, driverLook(1, 0));
    expect(eyesOf(mesh), "dressed again").toEqual([0, 0]);
  });

  it("when her lit program is compiled, then her face print is sampled through the iris warp, which reads the eye turn from her row's orb texels", () => {
    const fragment = litFragment();
    expect(fragment, "the face print through the warp").toMatch(/vec2 inkUv = .*dollEyes\(printUv, eyeShare, vDollSlot\)/);
    expect(fragment, "the ink read at the warped point").toContain("texture2D(prints, vec2(inkUv.x,");
    expect(fragment, "the turn from her row").toContain(`vec2(dollRow(${ORBS_AT}, slot).w, dollRow(${ORBS_AT + 1}, slot).w)`);
  });

  it("when the warp is read, then the print is sampled against the turn across and with it down: the iris moves toward her +x as her eyes turn there, and down as they look down", () => {
    expect(litFragment()).toContain("* vec2(turn.x, -turn.y);");
  });

  it("when the warp is read, then the capped man's face, whose picture wears dark glasses, is not warped", () => {
    expect(litFragment()).toContain(`printCell != ${PRINT_CELL.CAP_MAN.toFixed(6)} ? dollEyeShare(printUv) : 0.0`);
  });
});
