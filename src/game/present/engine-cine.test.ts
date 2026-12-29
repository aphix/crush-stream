import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { element, stubBrowser } from "../engine/engine-headless.test-util.ts";
import { shaderRenderer } from "./wgsl-build.test-util.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { parseTrack } from "../world/track-schema.ts";
import { blankPoint, Track } from "../world/track.ts";
import { TRACKS } from "../world/tracks/index.ts";
import stunt from "../world/tracks/stunt.json" with { type: "json" };
import { camUsable, carsBlock, occluder, sightLine, withCars, type Sight } from "./spectate-cam.ts";
import { ChaseCamera } from "./engine-camera.ts";
import { Cinematics, CrashCam, CrashPick, crashEye, CUTS, easeWarp, heldCut, hitAim, laterHits } from "./engine-cine.ts";
import { GlassDotSystem, SparkSystem } from "./engine-fx.ts";
import { FountainSystem } from "./fountain-system.ts";
import { aimSink, CAR_HIT, hitFoot, hitSource, type HitSource } from "./hit-foot.ts";
import { courseCensus, crashAxis, crashSeen } from "./engine-cine-courses.test-util.ts";
import { fovFor } from "./highlight-cam.ts";
import { Witness } from "./witness.ts";
import { clipTimeline } from "../engine/engine-highlights.ts";
import { TIMELINE_HZ } from "../engine/constants.ts";
import { DriverSeat } from "../vehicle/car-drive.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { blankPad } from "../vehicle/gamepad.ts";
import { SLOMO_HOLD } from "../match/phase.ts";
import { FINE_HZ, FRAME_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";

const STILL = { x: 0, y: 0, z: 0 };

courseCensus(TRACKS.filter((json) => parseTrack(json).id === "stunt"));

describe("given a reel's crash camera in an open field where every cut has its full eye", () => {
  it("when three hits shove the car about, then the camera keeps its first cut (the crane), a wall across its sight line moves it once to the long lens, it holds the long lens once the way is clear again, and with no eye on any cut it falls back to the reel's own camera", () => {
    const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
    const at = new THREE.Vector3(0, 0.55, 0);
    const n = new THREE.Vector3(1, 0, 0);
    const reach = new Float32Array(3);
    crashAxis(open, at, n, reach);
    expect(firstMismatch([...reach], [1, 1, 1]), "an open field leaves every cut its full eye").toBeUndefined();
    // The car after each of three hits: shoved a few metres about the impact, all on the near side of the wall below.
    const walk = [[0, 0], [-3, 1], [2, -2], [-4, 4], [-6, -2], [-1, 3]];
    const target = new THREE.Vector3();
    const run = (s: Sight, from: number): { cut: number; cuts: number } => {
      let cut = from;
      let cuts = 0;
      for (const [x, z] of walk) {
        const next = heldCut(s, at, n, reach, target.set(x!, 0.55, z!), cut);
        if (cut >= 0 && next !== cut) cuts++;
        cut = next;
      }
      return { cut, cuts };
    };
    const first = heldCut(open, at, n, reach, target.set(0, 0.55, 0), -1);
    expect(first, "the crane is the first choice").toBe(1);
    const calm = run(open, first);
    expect(calm.cut, "no cut through the hits: held cut").toBe(1);
    expect(calm.cuts, "no cut through the hits: cuts").toBe(0);
    // A tall wall across the crane eye's sight line to the car where the hits start.
    const eye = new THREE.Vector3();
    crashEye(eye, 2.9, at, n, 0, 1);
    const dx = eye.x - at.x;
    const dz = eye.z - at.z;
    const d = Math.hypot(dx, dz);
    const walled: Sight = { ...open, occ: [occluder(at.x + (dx / d) * 3.3, at.z + (dz / d) * 3.3, Math.atan2(dx, dz), 8, 0.5, false, 0, 30)] };
    const blocked = run(walled, first);
    expect(blocked.cut, "the long lens takes over from the blocked crane and keeps the shot through the hits: held cut").toBe(2);
    expect(blocked.cuts, "the long lens takes over from the blocked crane once: cuts").toBe(1);
    expect(heldCut(open, at, n, reach, target.set(0, 0.55, 0), 2), "it holds once the way is clear again").toBe(2);
    expect(heldCut(walled, at, n, new Float32Array(3), target, first), "no eye on any cut: the reel's own camera").toBe(-1);
  });
});

describe("given a reel's crash camera in an open field and a later impact of its window, 12 m from the first", () => {
  /** The field, the first hit, the crane eye's offset and the long lens's direction from the hit. */
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const at = new THREE.Vector3(0, 0.55, 0);
  const n = new THREE.Vector3(1, 0, 0);
  const reach = new Float32Array([1, 1, 1]);
  const target = new THREE.Vector3(0, 0.55, 0);
  const crane = new THREE.Vector3();
  crashEye(crane, CUTS[1], at, n, 0, 1);
  const long = new THREE.Vector3();
  crashEye(long, CUTS[2], at, n, 0, 1);
  /** The later impact 12 m round from the first hit, off the crane's side; and 12 m past it on the long lens's line, so the long lens has both in line. */
  const beside = laterHits(1);
  beside.n = 1;
  beside.at[0]!.set(-crane.z * (12 / Math.hypot(crane.x, crane.z)), 0.55, crane.x * (12 / Math.hypot(crane.x, crane.z)));
  const beyond = laterHits(1);
  beyond.n = 1;
  beyond.at[0]!.set(-long.x * (12 / Math.hypot(long.x, long.z)), 0.55, -long.z * (12 / Math.hypot(long.x, long.z)));
  /** A wall 6 m wide, 8 m in front of the later point `p` on the line to the crane's eye. */
  const shadow = (p: THREE.Vector3): Sight => {
    const toEye = new THREE.Vector3(crane.x - p.x, 0, crane.z - p.z).normalize();
    return { ...open, occ: [occluder(p.x + toEye.x * 8, p.z + toEye.z * 8, Math.atan2(toEye.x, toEye.z), 3, 0.5, false, 0, 30)] };
  };
  const still = { x: 0, y: 0, z: 0 };

  it("when the crane's eye sees the car but a wall hides the later impact from it, and the long lens has the first hit in line with it, then the cam leaves the crane for the long lens until the impact has passed, and keeps the crane after it", () => {
    const shadowed = shadow(beyond.at[0]!);
    expect(heldCut(shadowed, at, n, reach, target, 1), "the wall hides only the later impact: the car alone, the crane holds").toBe(1);
    expect(camUsable(shadowed, crane, beyond.at[0]!, still, 0), "the crane cannot see the later impact").toBe(false);
    expect(heldCut(shadowed, at, n, reach, target, 1, beyond, 0), "the long lens sees the car and the later impact, with the first hit in its frame as it turns to it").toBe(2);
    expect(heldCut(shadowed, at, n, reach, target, 1, beyond, 1), "the impact has passed: the crane holds again").toBe(1);
  });

  it("when a wall hides the later impact beside the first hit from the crane, and the cuts that see it cannot keep the first hit in frame as they turn to it, then the crane that sees the car holds, so the viewer keeps the place", () => {
    const shadowed = shadow(beside.at[0]!);
    const eye = new THREE.Vector3();
    const sees = [0, 2].filter((cut) => {
      crashEye(eye, CUTS[cut]!, at, n, 0, 1);
      return camUsable(shadowed, eye, target, still, 0) && camUsable(shadowed, eye, beside.at[0]!, still, 0);
    });
    expect(sees.length, "another cut sees the car and the later impact").toBeGreaterThanOrEqual(1);
    expect(camUsable(shadowed, crane, beside.at[0]!, still, 0), "the crane cannot see the later impact").toBe(false);
    expect(heldCut(shadowed, at, n, reach, target, 1, beside, 0), "no cut that sees the later impact keeps the first hit in frame: the crane holds").toBe(1);
  });

  it("when a wall box round the later impact hides it from every cut, then the cam keeps the cut that sees the car alone, as it did before it knew the impacts", () => {
    const a = beside.at[0]!;
    const box: Sight = { ...open, occ: [occluder(a.x + 3, a.z, 0, 0.5, 4, false, 0, 30), occluder(a.x - 3, a.z, 0, 0.5, 4, false, 0, 30), occluder(a.x, a.z + 3, 0, 4, 0.5, false, 0, 30), occluder(a.x, a.z - 3, 0, 4, 0.5, false, 0, 30)] };
    expect(heldCut(box, at, n, reach, target, 1, beside, 0), "no cut sees the impact: the crane that sees the car holds").toBe(1);
  });

  it("when the held cam reaches a later crash's look, then its eyes stand round that crash from then on, and at a thrown driver's look they stay round the first hit", () => {
    const camera = new THREE.PerspectiveCamera();
    /** Metres from the cam's axis point to the later point, before its look (2.5 s in) and after it began (3.5 s). */
    const axisOff = (thrown: number): [number, number] => {
      const cam = new CrashCam(false);
      cam.begin(at, n, null, 20);
      const later = laterHits(1);
      later.n = 1;
      later.from[0] = 3;
      later.until[0] = 4;
      later.at[0]!.copy(beside.at[0]!);
      later.thrown[0] = thrown;
      const hold = { target, sight: () => open, hit: 0.3, later };
      const off = (): number => Math.hypot(cam["camAt"].x - later.at[0]!.x, cam["camAt"].z - later.at[0]!.z);
      for (let i = 0; i < 25; i++) cam.direct(camera, 0.1, true, hold);
      const before = off();
      for (let i = 0; i < 10; i++) cam.direct(camera, 0.1, true, hold);
      return [Math.round(before), Math.round(off())];
    };
    expect(firstMismatch(axisOff(0), [12, 0]), "a later crash: the axis moves onto it").toBeUndefined();
    expect(firstMismatch(axisOff(1), [12, 12]), "a thrown driver: the axis stays on the first hit").toBeUndefined();
  });
});

describe("given a reel's crash camera in an open field and walls boxing the wreck in, so no cut's eye can see it", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const at = new THREE.Vector3(0, 0.55, 0);
  const n = new THREE.Vector3(1, 0, 0);
  const reach = new Float32Array([1, 1, 1]);
  const target = new THREE.Vector3(1, 0.55, 0);
  const boxed: Sight = { ...open, occ: [occluder(4, 0, 0, 0.5, 4, false, 0, 30), occluder(-2, 0, 0, 0.5, 4, false, 0, 30), occluder(1, 3, 0, 4, 0.5, false, 0, 30), occluder(1, -3, 0, 4, 0.5, false, 0, 30)] };

  it("when the car has moved behind the walls after the hit, then the cam keeps its cut instead of handing the shot to the reel's own camera, and with no eye on any cut it still hands over", () => {
    const eye = new THREE.Vector3();
    for (const cut of [0, 1, 2]) {
      crashEye(eye, CUTS[cut]!, at, n, 0, 1);
      expect(camUsable(boxed, eye, target, STILL, 0), `the walls hide the car from cut ${cut}`).toBe(false);
    }
    expect(heldCut(boxed, at, n, reach, target, 2), "the long lens it holds keeps the shot").toBe(2);
    expect(heldCut(boxed, at, n, reach, target, -1), "no cut held yet: the crane, the first of the order").toBe(1);
    expect(heldCut(boxed, at, n, new Float32Array(3), target, 2), "no eye on any cut: the reel's own camera").toBe(-1);
  });
});

describe("given a crash camera begun at a hit with the sandbox's slow-motion hold", () => {
  const camera = new THREE.PerspectiveCamera();
  const begin = (): CrashCam => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), null, SLOMO_HOLD);
    return cam;
  };

  it("when the cam steps from its hit through its hand-back, then it holds from the hit to the end of the crash cam, through the lead-in before its first cut, and not before or after", () => {
    const idle = new CrashCam(false);
    expect(idle.holding, "not begun").toBe(false);
    const cam = begin();
    expect(cam.holding, "begun").toBe(true);
    for (let i = 0; i < 11; i++) cam.direct(camera, 0.1, true);
    expect(cam.cutting, "still in the lead-in, 1.1 s in").toBe(false);
    expect(cam.holding, "a ride-along waits through the lead-in").toBe(true);
    for (let i = 0; i < 48; i++) cam.direct(camera, 0.1, true);
    expect(cam.cutting).toBe(true);
    expect(cam.holding, "and through the cuts, 5.9 s in").toBe(true);
    for (let i = 0; i < 4; i++) cam.direct(camera, 0.1, true);
    expect(cam.holding, "handed back by 6.3 s").toBe(false);
    expect(cam.letterbox, "the bars are still leaving").toBeGreaterThan(0);
  });

  it("when the user frames the camera in the window, then the crash cam stops and so does the wait", () => {
    const cam = begin();
    cam.direct(camera, 0.1, false);
    expect(cam.holding).toBe(false);
  });

  it("when a later crash lands while it cuts, then its cuts start over at once on a fresh axis at that hit and hand back as far past it as a first crash's, and one before the first cut has played is left to it", () => {
    const cam = begin();
    const later = new THREE.Vector3(10, 0.5, 0);
    for (let i = 0; i < 20; i++) cam.direct(camera, 0.1, true);
    cam.recut(later, new THREE.Vector3(0, 0, 1), null, SLOMO_HOLD);
    cam.direct(camera, 0.1, true);
    expect(cam["camAt"].x, "2.0 s in, the bumper cut still playing: left to the first crash").toBeLessThan(1);
    for (let i = 0; i < 9; i++) cam.direct(camera, 0.1, true);
    cam.recut(later, new THREE.Vector3(0, 0, 1), null, SLOMO_HOLD);
    expect(Math.abs(cam.camT - CUTS[0]) < 1e-9 && cam.cutting, "3.0 s in: its cuts start over, no second lead-in").toBeTruthy();
    cam.direct(camera, 0.1, true);
    expect(cam["camAt"].x, "on the later hit").toBeGreaterThan(9);
    for (let i = 0; i < 59; i++) cam.direct(camera, 0.1, true);
    expect(cam.holding, "6.0 s past the later hit").toBe(true);
    for (let i = 0; i < 3; i++) cam.direct(camera, 0.1, true);
    expect(cam.holding, "handed back by 6.3 s past it").toBe(false);
  });
});

describe("given a reel's crash camera in an open field holding the crane, and two drivers thrown 3.2 m apart in the same moment", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const camera = new THREE.PerspectiveCamera();
  /** The cam 2.4 s in, its hold's beats: `n` of them over 2.0 to 3.0 s, `gap` m apart across the hit's line. */
  const lens = (n: number, gap: number): number => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(2);
    later.n = n;
    for (let k = 0; k < n; k++) {
      later.from[k] = 2.0;
      later.until[k] = 3.0;
      later.at[k]!.set(0, 1, (k - (n - 1) / 2) * gap);
      later.thrown[k] = 1;
    }
    const hold = { target: new THREE.Vector3(0, 0.55, 0), sight: () => open, hit: 0.3, later };
    for (let i = 0; i < 24; i++) cam.direct(camera, 0.1, true, hold);
    return camera.fov;
  };

  it("when one thrown driver is the moment, then the lens stays the crane's, and when two are, then it opens to keep both in the frame of the narrowest screen, never past 70 degrees", () => {
    expect(lens(1, 0), "one point, aimed at: the crane's own lens").toBe(LENS.crane);
    const wide = lens(2, 3.2);
    expect(wide > LENS.crane && wide <= 70, `two points 3.2 m apart: ${wide.toFixed(1)} deg`).toBeTruthy();
    expect(lens(2, 12), "never past the cap, however far apart").toBeLessThanOrEqual(70);
  });

  /** The cam over a hit at the origin whose window holds two drivers thrown from `from` s, `gap` m apart along z and 2 m beyond the hit; `hit`: until when (wall s) the hit is still one of its beats. Run to `until` s. */
  const held = (hit: number, gap: number, from: number, until: number): CrashCam => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(2);
    later.n = 2;
    for (let k = 0; k < 2; k++) {
      later.from[k] = from;
      later.until[k] = from + 2;
      later.at[k]!.set(0, 1, 2 + k * gap);
      later.thrown[k] = 1;
    }
    const hold = { target: new THREE.Vector3(0, 0.55, 0), sight: () => open, hit, later };
    while (cam.camT < until) cam.direct(camera, 0.05, true, hold);
    return cam;
  };

  it("when two drivers are thrown 3.2 m apart beyond a hit that is still one of the moment's beats, then the aim settles on their middle, not on a mean pulled toward the hit", () => {
    const cam = held(10, 3.2, 1.4, 2.6);
    expect(cam["aim"].z, "the aim's z (m): the drivers' middle is 3.6").toBeCloseTo(3.6, 1);
  });

  // mutation: sed -i 's/^    _aim.addScaledVector(_v, 1 \/ away);/    _aim.add(_v);/' src/game/present/engine-cine.ts
  it("when one of two thrown drivers is nearer the eye than the other, then both are as far from the frame's middle", () => {
    held(0, 5, 1.4, 3.3);
    camera.updateMatrixWorld();
    const out = [2, 7].map((z) => {
      const p = new THREE.Vector3(0, 1, z).project(camera);
      return Math.hypot(p.x * camera.aspect, p.y);
    });
    expect(out[0], "the farther one: out from the middle, in half heights").toBeGreaterThan(0.2);
    expect(out[1]! / out[0]!, "the nearer one's share of that").toBeCloseTo(1, 2);
  });

  it("when two drivers are thrown 12 m apart, then the lens is open to its cap 0.75 s before they land, the lead the reel gives it", () => {
    held(0, 12, 2.0, 2.75);
    expect(camera.fov, "the lens (deg) 0.75 s into the beat").toBeGreaterThanOrEqual(69.9);
  });
});

describe("given a reel's crash camera holding a cut with a later crash 2.0 s into its window", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const camera = new THREE.PerspectiveCamera();

  it("when the held cam has not yet begun to look at that crash, then its sink is not read, and once it has, the crash's is read once and a thrown driver's never", () => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(2);
    later.n = 2;
    for (let k = 0; k < 2; k++) {
      later.from[k] = 2.0;
      later.until[k] = 3.0;
      later.at[k]!.set(0, 1, 6 * k);
      later.thrown[k] = k;
    }
    const read: number[] = [];
    const hold = {
      target: new THREE.Vector3(0, 0.55, 0),
      sight: () => open,
      hit: 0.3,
      later,
      refresh: (k: number) => {
        read.push(k);
        later.sink[k] = 0.5;
      },
    };
    for (let i = 0; i < 18; i++) cam.direct(camera, 0.1, true, hold);
    expect(cam.camT, "the cam is before the crash's look").toBeLessThan(2.0);
    expect(read.length, "reads before the look").toBe(0);
    for (let i = 0; i < 8; i++) cam.direct(camera, 0.1, true, hold);
    expect(cam.camT, "the cam is past the crash's look").toBeGreaterThan(2.0);
    expect(read.join(","), "the sinks read after it: the crash, not the driver").toBe("0");
  });
});

/** The crash cam's lens on each cut: bumper, crane, long lens. */
const LENS = { bumper: 34, crane: 46, long: 21 };
const SCHEDULES = [
  { hold: 6.5, take: 1.3, crane: 2.9, long: 4.5, back: 6.1 },
  { hold: 9.5, take: 1.3, crane: 3.9, long: 6.5, back: 9.1 },
  { hold: 11.2, take: 1.3, crane: 4.47, long: 7.63, back: 10.8 },
];

describe("given the crash cam on a hit in an open field", () => {
  for (const s of SCHEDULES) {
    it(`when the slow-mo holds ${s.hold} s of wall clock, then it takes the camera on the bumper cam at ${s.take} s, cuts to the crane at ${s.crane} s and the long lens at ${s.long} s, and hands the camera back at ${s.back} s`, () => {
      const cam = new CrashCam(false);
      const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 900);
      cam.begin(new THREE.Vector3(), new THREE.Vector3(1, 0, 0), null, s.hold);
      const dt = 1 / FINE_HZ;
      const changes: [number, number][] = [];
      let lens = 0;
      while (cam.camT >= 0 && cam.camT < s.hold + 1) {
        const now = cam.direct(camera, dt, true) ? camera.fov : 0;
        if (now !== lens) changes.push([cam.camT, now]);
        lens = now;
      }
      const want: [number, number][] = [[s.take, LENS.bumper], [s.crane, LENS.crane], [s.long, LENS.long], [s.back, 0]];
      expect(changes.length, `lens changes ${JSON.stringify(changes)}`).toBe(want.length);
      for (const [i, [t, f]] of changes.entries()) {
        expect(f, `change ${i} to a ${f}° lens, not ${want[i]![1]}°`).toBe(want[i]![1]);
        expect(Math.abs(t - want[i]![0]), `change ${i} at ${t.toFixed(3)} s, not ${want[i]![0]} s`).toBeLessThan(0.02);
      }
    });
  }
});

describe("given a reel's crash camera holding the crane over a hit, and the subject car leaving it at speed once the hit has landed (a take-off)", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const camera = new THREE.PerspectiveCamera();
  /** The car's speed on screen (m per wall s) as it leaves, and the frame step (wall s). */
  const SPEED = 20;
  const STEP = 0.05;
  /** The furthest (m) the camera's aim may trail the car it follows. */
  const TRAIL_MAX = 1;

  it("when the car has been leaving for 1.5 s, then the camera's aim is within a metre of it and its point is inside the frame of the narrowest screen at the crane's lens", () => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(1);
    const target = new THREE.Vector3(0, 0.55, 0);
    const hold = { target, sight: () => open, hit: 0.3, later };
    while (cam.camT < 2.5) cam.direct(camera, STEP, true, hold);
    let worst = 0;
    for (let frame = 0; frame < 30; frame++) {
      target.z += SPEED * STEP;
      cam.direct(camera, STEP, true, hold);
      worst = Math.max(worst, cam["aim"].distanceTo(target));
    }
    expect(worst, "the furthest the aim trailed the car (m)").toBeLessThan(TRAIL_MAX);
    expect(fovFor(camera.position, cam["aim"], target, 0), "the lens the car's point needs in the narrowest screen (deg)").toBeLessThanOrEqual(camera.fov);
  });

  /** The lead's cap (m) in `crash-cam-lead.ts`, and the aim's ease per wall s (`HOLD_AIM`), which the bound below follows. */
  const CAP_OF_LEAD = 4;
  const AIM_EASE = 4;
  const JUMP = 10;

  it("when the subject switches to a car 10 m away in one frame, then the aim that frame moves by no more than that jump plus the lead's cap, eased by one frame", () => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const target = new THREE.Vector3(0, 0.55, 0);
    const hold = { target, sight: () => open, hit: 0.3, later: laterHits(1) };
    while (cam.camT < 2.5) cam.direct(camera, STEP, true, hold);
    const before = cam["aim"].clone();
    target.z += JUMP;
    cam.direct(camera, STEP, true, hold);
    const moved = cam["aim"].distanceTo(before);
    const bound = (JUMP + CAP_OF_LEAD) * (1 - Math.exp(-STEP * AIM_EASE));
    expect(moved, "the aim moved toward the new car (m)").toBeGreaterThan(0.5 * JUMP * (1 - Math.exp(-STEP * AIM_EASE)));
    expect(moved, "the furthest the aim may move in the frame (m)").toBeLessThanOrEqual(bound + 1e-6);
  });
});

describe("given a reel's crash camera following a car 40 m from the hit, and a later crash beside the hit that takes its own angle", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const camera = new THREE.PerspectiveCamera();
  const STEP = 0.05;
  /** The later crash's window (wall s into the cam), and how far (m) the aim may be from it a third of a second after the angle changed. */
  const FROM = 2.0;
  const UNTIL = 3.0;
  const ON_THE_HIT = 0.5;

  it("when the later crash's angle takes the cam, then the new shot begins on that crash, not gliding to it from the car 40 m away", () => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(1);
    later.n = 1;
    later.from[0] = FROM;
    later.until[0] = UNTIL;
    later.at[0]!.set(3, 1, 2);
    const hold = { target: new THREE.Vector3(0, 0.55, 40), sight: () => open, hit: 0.3, later };
    while (cam.camT < FROM + 0.3) cam.direct(camera, STEP, true, hold);
    expect(cam["aim"].distanceTo(later.at[0]!), "the aim's distance from the later crash (m)").toBeLessThan(ON_THE_HIT);
  });

  /** How far (m) below its aim point the later crash's car is judged. */
  const SINK = 1;

  it("when the later crash's car is judged 1 m below its aim point, then the shot is aimed half way between the two, so both stay in the narrow lens", () => {
    const cam = new CrashCam(false);
    cam.begin(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(1, 0, 0), open, SLOMO_HOLD);
    const later = laterHits(1);
    later.n = 1;
    later.from[0] = FROM;
    later.until[0] = UNTIL;
    later.at[0]!.set(3, 1.7, 2);
    later.sink[0] = SINK;
    const hold = { target: new THREE.Vector3(3, 0.7, 2), sight: () => open, hit: 0.3, later };
    while (cam.camT < FROM + 0.3) cam.direct(camera, STEP, true, hold);
    expect(cam["aim"].y, "the aim's height (m)").toBeCloseTo(1.7 - SINK / 2, 1);
  });
});

/** A car this far above the road (m) at its hit: in flight over the stunt course. */
const FLIGHT_HEIGHT = 5;
/** A car this deep in the road (m) at its hit: a wheel through the surface. */
const SUNK_DEPTH = 0.3;

describe("given the crash camera aiming at a hit on the stunt course's road", () => {
  const track = new Track(parseTrack(stunt));
  const spot = blankPoint();
  track.pointAt(track.length / 2, spot);
  const sight: Sight = { ground: track.ground(), path: null, wallTop: 0, rim: Infinity, occ: [] };
  const roadHeight = sight.ground.heightAt(spot.x, spot.z, spot.y + 1);
  const riseOverCar = hitAim(new THREE.Vector3(), 0, 0, 0, null).y;
  const aimHeight = (carHeight: number): number => hitAim(new THREE.Vector3(), spot.x, carHeight, spot.z, sight).y;
  const assertAimsAt = (carHeight: number, want: number): void => {
    expect(Math.abs(aimHeight(carHeight) - want), `aims ${aimHeight(carHeight).toFixed(3)} m, not ${want.toFixed(3)} m, for a car ${carHeight.toFixed(3)} m up`).toBeLessThan(1e-9);
  };

  const testCases = [
    { it: "when the car is on the road at the hit, then the camera aims the same rise over the road as over a car on flat ground", carAbove: 0, aimAbove: 0 },
    { it: `when the car is ${FLIGHT_HEIGHT} m above the road at the hit, then the camera aims that rise over the car, not over the road under it`, carAbove: FLIGHT_HEIGHT, aimAbove: FLIGHT_HEIGHT },
    { it: `when the car is ${SUNK_DEPTH} m into the road at the hit, then the camera aims that rise over the road, not over the car`, carAbove: -SUNK_DEPTH, aimAbove: 0 },
  ];

  for (const testCase of testCases) {
    it(testCase.it, () => {
      assertAimsAt(roadHeight + testCase.carAbove, roadHeight + testCase.aimAbove + riseOverCar);
    });
  }
});

describe("given a crash on flat ground whose car sits 0.11 m under the road the camera aims over, and a wall lip across the crane's line", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const at = new THREE.Vector3(0, 0.55, 0);
  const n = new THREE.Vector3(1, 0, 0);
  /** The car's depth under the aim (m): a city wall hit measured 0.11, and the crane's line cleared the aim over the wall's top by 5 cm. */
  const SINK = 0.11;
  /** The times through a cut the pick tries an eye at (`CUT_SAMPLES`). */
  const SAMPLES = 9;
  const eyes = Array.from({ length: SAMPLES }, (_, i) => {
    const eye = new THREE.Vector3();
    crashEye(eye, CUTS[1] + ((CUTS[2] - CUTS[1]) * i) / (SAMPLES - 1), at, n, 1, 1);
    return eye;
  });
  /** A thin wall 3.3 m from the hit toward the crane's first eye, wide across that line, `top` m high. */
  const lipOfHeight = (top: number): Sight => {
    const dx = eyes[0]!.x - at.x;
    const dz = eyes[0]!.z - at.z;
    const d = Math.hypot(dx, dz);
    return { ...open, occ: [occluder(at.x + (dx / d) * 3.3, at.z + (dz / d) * 3.3, Math.atan2(dx, dz), 8, 0.15, false, 0, top)] };
  };
  const underAim = new THREE.Vector3(at.x, at.y - SINK, at.z);
  /** The lowest lip that the crane's line clears at the aim from every eye of its cut, and does not clear at the car's own point from the cut's first eye. */
  const lips: number[] = [];
  for (let top = 1; top < 4; top += 0.02) {
    const wall = lipOfHeight(top);
    if (eyes.every((eye) => camUsable(wall, eye, at, STILL, 0)) && sightLine(wall, eyes[0]!.x, eyes[0]!.y, eyes[0]!.z, underAim.x, underAim.y, underAim.z) < 0) lips.push(top);
  }

  it("when the lip stands where the crane clears the aim and not the car's own point, then the pick that knows the car's depth takes the crane no full eye, and the one that aims alone takes it whole", () => {
    expect(lips.length, "heights of lip between the aim's line and the car's").toBeGreaterThan(0);
    const wall = lipOfHeight(lips[0]!);
    const aimed = new Float32Array(3);
    const sunk = new Float32Array(3);
    crashSeen(wall, at, n, aimed);
    crashSeen(wall, at, n, sunk, SINK);
    expect(aimed[1], "the crane's reach with the aim alone").toBe(1);
    expect(sunk[1], "the crane's reach with the car's own point too").toBeLessThan(1);
  });

  it("when the same lip stands in a held cut's way to a later impact sunk that deep, then the crane that held it gives way, and keeps it with no sink or no lip", () => {
    const wall = lipOfHeight(lips[0]!);
    const reach = new Float32Array([1, 1, 1]);
    const later = laterHits(1);
    later.n = 1;
    later.until[0] = 99;
    later.at[0]!.copy(at);
    expect(heldCut(wall, at, n, reach, at, 1, later, 0, at), "no sink: the crane holds").toBe(1);
    expect(heldCut(open, at, n, reach, at, 1, later, 0, at), "no lip: the crane holds").toBe(1);
    later.sink[0] = SINK;
    expect(heldCut(wall, at, n, reach, at, 1, later, 0, at), "the lip hides the car's own point: another cut").not.toBe(1);
  });
});

describe("given a hit recorded at height y on flat ground, its camera aim over the road and the lowest point the reel judges", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const sinkAt = (y: number, source: HitSource): number => aimSink(hitAim(new THREE.Vector3(), 0, y, 0, open), hitFoot(new THREE.Vector3(), 0, y, 0, open, source));
  const WALL: HitSource = { wall: true, under: 0 };
  const testCases = [
    { it: "when a car meets another at a contact 0.5 m up, then the judged point is 0.5 m under the aim", y: 0.5, source: CAR_HIT, expectedSink: 0.5 },
    { it: "when a car hits a wall on the road, then the judged point is the aim", y: 0, source: WALL, expectedSink: 0 },
    { it: "when a car sunk 0.11 m into the road hits a wall, then the judged point is 0.11 m under the aim", y: -0.11, source: WALL, expectedSink: 0.11 },
    { it: "when two cars meet 5 m above the road, then the judged point is the contact's 0.7 m above an origin, not the road's", y: 5, source: CAR_HIT, expectedSink: 0.7 },
    { it: "when a car hits a wall 5 m above the road, then the judged point is the aim: the record is the car's own origin", y: 5, source: WALL, expectedSink: 0 },
    { it: "when a car sitting 0.11 m under the road meets another at a contact 0.5 m up, then the judged point is 0.61 m under the aim", y: 0.5, source: { wall: false, under: 0.11 }, expectedSink: 0.61 },
    { it: "when a car hits a wall 5 mm above the road, then the judged point is under the sight's tolerance and counts as the aim", y: 0.005, source: WALL, expectedSink: 0 },
  ];
  for (const testCase of testCases) {
    it(testCase.it, () => {
      expect(sinkAt(testCase.y, testCase.source), "the foot's depth under the aim (m)").toBeCloseTo(testCase.expectedSink, 6);
    });
  }

  it("when the source of a hit is read off a car 0.11 m under the road, off one above it and off a wall hit, then the depth under the road and the wall flag follow", () => {
    const read = (y: number, wall: boolean): string => {
      const source = hitSource({ wall: false, under: 0 }, open, 0, y, 0, wall);
      return `${source.wall} ${source.under.toFixed(2)}`;
    };
    expect(read(-0.11, false), "a car 0.11 m under the road, car to car").toBe("false 0.11");
    expect(read(0.3, true), "a car above the road, wall hit").toBe("true 0.00");
  });

  it("when the pick is run a few calls at a time, then a hit with a foot under its aim spends two calls a sample and a hit without spends one", () => {
    const [at, n] = [new THREE.Vector3(0, 1.05, 0), new THREE.Vector3(1, 0, 0)];
    const samplesRun = (sink: number): number => {
      const pick = new CrashPick();
      pick.begin(open, at, n.clone(), new Float32Array(3), 1, sink);
      pick.run(6);
      return pick["i"];
    };
    expect(samplesRun(0), "no foot: samples tried in 6 calls").toBe(6);
    expect(samplesRun(0.5), "a foot: samples tried in 6 calls").toBe(3);
  });
});

describe("given two cars meeting at a contact 0.5 m up beside a wall lip that the crane's line clears at the camera's aim and not at the car's origin height", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const contact = new THREE.Vector3(0, 0.5, 0);
  const aim = hitAim(new THREE.Vector3(), contact.x, contact.y, contact.z, open);
  const foot = hitFoot(new THREE.Vector3(), contact.x, contact.y, contact.z, open, CAR_HIT);
  const n = new THREE.Vector3(1, 0, 0);
  /** The times through a cut the pick tries an eye at (`CUT_SAMPLES`). */
  const SAMPLES = 9;
  const eyesOf = (cut: number, axis: THREE.Vector3, reach: number): THREE.Vector3[] =>
    Array.from({ length: SAMPLES }, (_, i) => {
      const eye = new THREE.Vector3();
      crashEye(eye, CUTS[cut]! + ((CUTS[cut + 1]! - CUTS[cut]!) * i) / (SAMPLES - 1), aim, axis, 1, reach);
      return eye;
    });
  const craneEyes = eyesOf(1, n, 1);
  const lipOfHeight = (top: number): Sight => {
    const dx = craneEyes[0]!.x - aim.x;
    const dz = craneEyes[0]!.z - aim.z;
    const d = Math.hypot(dx, dz);
    return { ...open, occ: [occluder(aim.x + (dx / d) * 3.3, aim.z + (dz / d) * 3.3, Math.atan2(dx, dz), 8, 0.15, false, 0, top)] };
  };
  const lips: number[] = [];
  for (let top = 1; top < 4; top += 0.02) {
    const wall = lipOfHeight(top);
    if (craneEyes.every((eye) => camUsable(wall, eye, aim, STILL, 0)) && sightLine(wall, craneEyes[0]!.x, craneEyes[0]!.y, craneEyes[0]!.z, foot.x, foot.y, foot.z) < 0) lips.push(top);
  }
  const sink = aimSink(aim, foot);

  it("when the pick over a lip that hides the origin's height from the crane is told the hit's foot, then the crane keeps no full eye, and told only the aim it keeps one whole", () => {
    expect(lips.length, "heights of lip between the aim's line and the origin's").toBeGreaterThan(0);
    const wall = lipOfHeight(lips[0]!);
    const reachOf = (told: number): number => {
      const reach = new Float32Array(3);
      const pick = new CrashPick();
      pick.begin(wall, aim, n.clone(), reach, 1, told);
      pick.run(Infinity);
      return reach[1]!;
    };
    expect(sink, "the foot's depth under the aim (m)").toBeCloseTo(0.5, 6);
    expect(reachOf(0), "the crane's reach told the aim alone").toBe(1);
    expect(reachOf(sink), "the crane's reach told the foot").toBeLessThan(1);
  });

  it("when the crane holds a cut and a later car-to-car impact lies behind the lip at the origin's height, then the crane gives way", () => {
    const wall = lipOfHeight(lips[0]!);
    const later = laterHits(1);
    later.n = 1;
    later.until[0] = 99;
    later.at[0]!.copy(aim);
    later.sink[0] = sink;
    expect(heldCut(wall, aim, n, new Float32Array([1, 1, 1]), aim, 1, later, 0, aim), "the lip hides the origin's height: another cut").not.toBe(1);
  });

  /** Half the width (m) of each of four lips, one on the crane's first eye line of each axis the pick turns to: narrow enough that no axis's lens eyes are cut off by another's lip. */
  const RING_LIP_HALF = 0.6;
  const ringOfLips = (): Sight => {
    const lipsOnAxes = [n, new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)].map((axis) => {
      const eye = eyesOf(1, axis, 1)[0]!;
      const d = Math.hypot(eye.x - aim.x, eye.z - aim.z);
      return occluder(aim.x + ((eye.x - aim.x) / d) * 3.3, aim.z + ((eye.z - aim.z) / d) * 3.3, Math.atan2(eye.x - aim.x, eye.z - aim.z), RING_LIP_HALF, 0.15, false, 0, lips[0]!);
    });
    return { ...open, occ: lipsOnAxes };
  };
  const keptReach = (source: HitSource): number => {
    const cam = new CrashCam(false);
    cam.begin(contact, n, ringOfLips(), 6.3, source);
    cam["pick"].run(Infinity);
    return cam["camReach"].reduce((sum, reach) => sum + reach, 0);
  };

  it("when the crash cam begins on that car-to-car hit inside four lips, then its eyes keep less reach than for a wall hit at the same point, whose record is the origin itself", () => {
    expect(keptReach({ wall: true, under: 0 }), "the wall hit's summed reach: the lips hide nothing from its eyes").toBe(1);
    expect(keptReach(CAR_HIT), "the car-to-car hit's summed reach").toBeLessThan(1);
  });
});

describe("given a crash in an open field and the cars of the pile standing about the hit", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const at = new THREE.Vector3(0, 0.55, 0);
  const axis = new THREE.Vector3(1, 0, 0);
  const scene = new THREE.Scene();
  /** The times through a cut the pick tries an eye at (`CUT_SAMPLES`). */
  const PICKED = 9;
  /** A parked car with its wheels at height `y`, its nose along `yaw` (rad from +z). */
  const carAt = (x: number, y: number, z: number, yaw = 0): DeformableCar => {
    const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, scene);
    car.group.position.set(x, y, z);
    car.fwdFlat.set(Math.sin(yaw), 0, Math.cos(yaw));
    return car;
  };
  const _eye = new THREE.Vector3();
  /** The eye of cut `cut` at `reach`, a share `u` of the way through the cut. */
  const eyeAt = (cut: number, reach: number, u: number): THREE.Vector3 => {
    crashEye(_eye, CUTS[cut]! + (CUTS[cut + 1]! - CUTS[cut]!) * u, at, axis, 1, reach);
    return _eye.clone();
  };
  /** Each cut's reach after one axis of the pick over `s`. */
  const reachOf = (s: Sight): Float32Array => {
    const reach = new Float32Array(3);
    crashSeen(s, at, axis, reach);
    return reach;
  };
  /** No eye the pick samples on cut `cut` at `reach` is inside a car or has one on its line to the hit. */
  const eyesClear = (s: Sight, cut: number, reach: number): boolean => {
    for (let i = 0; i < PICKED; i++) if (carsBlock(s, eyeAt(cut, reach, i / (PICKED - 1)), at)) return false;
    return true;
  };
  const free = reachOf(open);

  it("when a car stands where the bumper cam's eye would be, then that cut takes a nearer eye or none, and no eye the pick samples is inside the car", () => {
    expect(free[0], "no cars: the bumper cam's eye at full reach").toBe(1);
    const old = eyeAt(0, 1, 0.5);
    const s = withCars(open, [carAt(old.x, 0, old.z)]);
    expect(carsBlock(s, old, at), "the eye the pick would take is inside the car").toBe(true);
    const reach = reachOf(s);
    expect(reach[0]!, `the bumper cam kept its eye in the car (reach ${reach[0]})`).toBeLessThan(1);
    expect(reach[0] === 0 || eyesClear(s, 0, reach[0]!), "an eye of the cut it took is in the car").toBeTruthy();
  });

  it("when a car stands between the long lens's eye and the hit, then that cut takes a nearer eye or none, and no eye the pick samples has a car on its line to the hit", () => {
    expect(free[2], "no cars: the long lens's eye at full reach").toBe(1);
    const old = eyeAt(2, 1, 0.5);
    const car = carAt(old.x / 2, 0, old.z / 2);
    const s = withCars(open, [car]);
    expect(carsBlock(s, old, at), "a car stands on the line from the eye the pick would take").toBe(true);
    expect(Math.hypot(old.x - car.group.position.x, old.z - car.group.position.z), "the eye itself is well clear of the car").toBeGreaterThan(4);
    const reach = reachOf(s);
    expect(reach[2]!, `the long lens kept its eye behind the car (reach ${reach[2]})`).toBeLessThan(1);
    expect(reach[2] === 0 || eyesClear(s, 2, reach[2]!), "an eye of the cut it took has the car on its line").toBeTruthy();
  });

  it("when the cars stand above and below the line and the eyes, then the pick answers as it does with no cars", () => {
    const old = eyeAt(2, 1, 0.5);
    const s = withCars(open, [carAt(old.x / 2, 6, old.z / 2), carAt(old.x / 2, -3, old.z / 2), carAt(old.x, 6, old.z), carAt(old.x, -3, old.z)]);
    const reach = reachOf(s);
    for (let cut = 0; cut < 3; cut++) expect(reach[cut], `cut ${cut} reach with cars over and under: ${reach[cut]}, without: ${free[cut]}`).toBe(free[cut]);
  });

  it("when a later crash 7 m off has a car standing on the crane's eye round it, then the crash cam gives it its own shot: its axis moves onto it, its eye outside every car with none on its line to it", () => {
    const b = new THREE.Vector3(5, 0.55, 5);
    const old = new THREE.Vector3();
    crashEye(old, CUTS[1]!, b, axis, 0, 1);
    const s = withCars(open, [carAt(old.x, old.y - 0.4, old.z, 0.7)]);
    expect(carsBlock(s, old, b), "the crane's eye round the later crash is inside the car").toBe(true);
    const later = laterHits(1);
    later.n = 1;
    later.from[0] = 3;
    later.until[0] = 4;
    later.at[0]!.copy(b);
    const cam = new CrashCam(false);
    cam.begin(at, axis, s, 20);
    const hold = { target: b, sight: () => s, hit: 0.3, later };
    const camera = new THREE.PerspectiveCamera();
    let on = false;
    for (let i = 0; i < 74; i++) on = cam.direct(camera, 0.05, true, hold);
    expect(cam["camAt"].distanceTo(b), "3.7 s in, the axis is on the later crash").toBeLessThan(1e-6);
    expect(on, "the crash cam holds the camera at it").toBe(true);
    expect(carsBlock(s, camera.position, b), "its eye is in a car or has one on its line to the later crash").toBe(false);
  });

  it("when a 3-hit pile-up's later crashes come with a car standing between an eye and the second, then the crash cam holds the camera at each of them and to the last slow-mo's hand-back, so a thrown driver's ride-along starts only after it", () => {
    const hits = [3.313, 3.946, 4.133];
    const tl = clipTimeline(hits[0]!, 6, [], hits.slice(1));
    const stepOf = (t: number): number => {
      let k = 0;
      while (k < tl.sim.length - 1 && tl.sim[k]! < t) k++;
      return k;
    };
    const points = [new THREE.Vector3(10, 0.55, 0), new THREE.Vector3(10, 0.55, 6)];
    const old = new THREE.Vector3();
    crashEye(old, CUTS[1]!, points[0]!, axis, 0, 1);
    const mid = old.clone().add(points[0]!).multiplyScalar(0.5);
    const s = withCars(open, [carAt(mid.x, mid.y - 0.7, mid.z)]);
    expect(carsBlock(s, old, points[0]!), "a car stands on the crane eye's line to the second crash").toBe(true);
    const later = laterHits(2);
    later.n = 2;
    const walls = hits.slice(1).map((t) => stepOf(t) / TIMELINE_HZ - tl.impact);
    for (const [k, w] of walls.entries()) {
      later.from[k] = w - 0.75;
      later.until[k] = w + 0.3;
      later.at[k]!.copy(points[k]!);
    }
    const cam = new CrashCam(false);
    cam.begin(at, axis, s, tl.hold);
    const hold = { target: at, sight: () => s, hit: tl.contact - tl.impact + 0.3, later };
    const camera = new THREE.PerspectiveCamera();
    const onAt = walls.map(() => false);
    let back = -1;
    for (let i = 1; back < 0 && i < 60 * FRAME_HZ; i++) {
      const on = cam.direct(camera, 1 / FRAME_HZ, true, hold);
      for (const [k, w] of walls.entries()) if (Math.abs(cam.camT - w) < 0.5 / FRAME_HZ) onAt[k] = on;
      if (!cam.holding) back = cam.camT;
    }
    expect(firstMismatch(onAt, [true, true]), `the crash cam on the camera at the later crashes (wall ${walls.map((w) => (tl.impact + w).toFixed(2)).join(" / ")} s, it handed back at ${(tl.impact + back).toFixed(2)} s)`).toBeUndefined();
    const lastBack = tl.phase.indexOf("aftermath", stepOf(hits[2]!)) / TIMELINE_HZ;
    const early = lastBack - (tl.impact + back);
    expect(early >= 0 && early <= 0.5, `handed back at ${(tl.impact + back).toFixed(2)} wall s, the last slow-mo at ${lastBack.toFixed(2)} s`).toBeTruthy();
  });
});

describe("given a reel's crash camera holding the crane with two drivers thrown 6 m apart, and a wall that then hides the crane's eye", () => {
  const open: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0.6, rim: Infinity, occ: [] };
  const at = new THREE.Vector3(0, 0.55, 0);
  const n = new THREE.Vector3(1, 0, 0);

  it("when the held cut changes to the long lens as they are thrown, then its lens is open to keep both in frame of the narrowest screen on the new cut's first frame, not eased open after it", () => {
    const eye = new THREE.Vector3();
    crashEye(eye, CUTS[1]!, at, n, 0, 1);
    const d = Math.hypot(eye.x - at.x, eye.z - at.z);
    const walled: Sight = { ...open, occ: [occluder(at.x + ((eye.x - at.x) / d) * 3.3, at.z + ((eye.z - at.z) / d) * 3.3, Math.atan2(eye.x - at.x, eye.z - at.z), 8, 0.5, false, 0, 30)] };
    let wall = false;
    const later = laterHits(2);
    later.n = 2;
    for (let k = 0; k < 2; k++) {
      later.from[k] = 2.0;
      later.until[k] = 3.4;
      later.at[k]!.set(0, 1, k === 0 ? -3 : 3);
      later.thrown[k] = 1;
    }
    const hold = { target: new THREE.Vector3(0, 0.55, 0), sight: () => (wall ? walled : open), hit: 0.3, later };
    const cam = new CrashCam(false);
    const camera = new THREE.PerspectiveCamera();
    cam.begin(at.clone(), n.clone(), open, SLOMO_HOLD);
    let held = cam["held"];
    let changed = false;
    for (let i = 0; i < 80 && !changed; i++) {
      wall = cam.camT >= 2.1;
      cam.direct(camera, 0.05, true, hold);
      changed = held === 1 && cam["held"] === 2;
      held = cam["held"];
    }
    expect(changed, "the wall moved the cam from the crane to the long lens").toBeTruthy();
    for (const p of later.at.slice(0, 2)) expect(fovFor(camera.position, cam["aim"], p, camera.fov), `the thrown driver at z ${p.z} needs a ${fovFor(camera.position, cam["aim"], p, camera.fov).toFixed(1)} deg lens, the long lens's first frame has ${camera.fov.toFixed(1)}`).toBeLessThanOrEqual(camera.fov + 1e-6);
  });
});

describe("given a shot WebGPU draws that watches a car at 30 m/s while the seat's own car stands", () => {
  /** The pace the picture is drawn with in the frame the game moved on in, and in one drawn again with the game paused; `calm`: the player asked for reduced motion. */
  function pacesDrawn(calm: boolean): string {
    stubBrowser();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const view = new ChaseCamera(camera, element(), new DriverSeat(), blankPad(), calm, { at: () => -1, choose() {} });
    const fx = { sparks: new SparkSystem(scene), fountains: new FountainSystem(scene), glass: new GlassDotSystem(scene), witness: new Witness() };
    const cine = new Cinematics(Object.assign(shaderRenderer(element()), { render() {} }), scene, view, fx, 2, calm, () => {});
    cine.setTier("minimal");
    const drawn: number[] = [];
    vi.spyOn(cine.post, "render").mockImplementation(() => void drawn.push(cine.post.pace));
    const [seat, watched] = [0, 1].map(() => new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, scene));
    watched!.velocity.set(18, 0, 24);
    cine.update(1 / FRAME_HZ, 1 / FRAME_HZ, [seat!, watched!], seat!, false, false, null, watched!);
    for (let frame = 0; frame < 2; frame++) cine.render(scene, camera, 1 / FRAME_HZ, camera.position);
    cine.dispose();
    return drawn.join();
  }

  it("when a frame is drawn and the game then pauses, then the first is drawn at the watched car's pace and the next at none, and with reduced motion both at none", () => {
    expect(pacesDrawn(false), "metres a second").toBe("30,0");
    expect(pacesDrawn(true), "with reduced motion").toBe("0,0");
  });
});

describe("given the hit-stop's sim rate over the frames of a 90 ms stop at 60 Hz", () => {
  it("when the stop begins and ends, then the rate dips and recovers without a snap, and is 1 again within half a second", () => {
    const FRAME = 1 / FRAME_HZ;
    let warp = 1;
    let biggest = 0;
    let lowest = 1;
    for (let f = 0; f < 36; f++) {
      const next = easeWarp(warp, f * FRAME < 0.09, FRAME);
      biggest = Math.max(biggest, Math.abs(next - warp));
      lowest = Math.min(lowest, next);
      warp = next;
    }
    expect(biggest, `the rate moved ${biggest.toFixed(2)} in one frame`).toBeLessThan(0.7);
    expect(lowest, `the stop barely slowed the sim: ${lowest.toFixed(2)}`).toBeLessThan(0.5);
    expect(warp).toBe(1);
  });
});
