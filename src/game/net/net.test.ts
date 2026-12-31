import { describe, expect, it, vi } from "vitest";
import { todoRow } from "../kernel/todo-row.test-util.ts";
import { idleDrive } from "../vehicle/car-drive.ts";
import { DerbyMatch } from "../match/derby.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import * as THREE from "three";
import { FREEWHEEL, launch, makeCar, makeWorld, runWall, tickWorld } from "../contact/crash-scenarios.test-util.ts";
import { buildCar } from "../vehicle/drawn-body.test-util.ts";
import { assertSameDigest, assertSameNumbers, itModes } from "../vehicle/test-support.ts";
import { EPICENTER, epicenterValues, loadEpicenter } from "../deform/epicenter.ts";
import { EPICENTER_AT_LOAD } from "../deform/epicenter.test-util.ts";
import {
  ensureFrames,
  makeCarFrame,
  makeSnapshot,
  Q,
  readDerby,
  readInput,
  Reader,
  readSnapshot,
  snapshotMaxBytes,
  writeDerby,
  writeInput,
  writeSnapshot,
  Writer,
  type CarFrame,
  type DerbyNetState,
  type NetLayout,
  type Snapshot,
} from "./codec.ts";
import { carLayout, readCarPose } from "./car-pose.ts";
import { tyreClearance } from "../vehicle/tyre-clearance.test-util.ts";
import { drawnTriangles } from "../vehicle/drawn-body.test-util.ts";
import { applyScratch, PaintScratches } from "../present/paint-scratch.ts";
import { channelTexels, wearTexels } from "../present/paint-scratch.test-util.ts";
import { drawSnapshots } from "./net-view.ts";
import { NO_GAME, sentAll } from "./sent-snapshot.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { HIT_MAX } from "../vehicle/paint-hits.ts";
import { SCRAPE_MAX } from "../vehicle/paint-scrapes.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { VEHICLE_CLASS_IDS } from "../vehicle/vehicle-classes.ts";
import { makeShell, poseShell } from "../vehicle/car-panels.ts";

const L: NetLayout = { masses: 20, clusters: 16, sensors: 21, parts: 8, wheels: 4 };

/** `car`'s body skin as the sim wrote it, before the drawn tyre hold (`TyreSkin`): what crosses the wire. Each peer holds it over its own drawn wheels, as it draws its own springs. */
function simSkin(car: DeformableCar): ArrayLike<number> {
  return car["bodyTyres"]?.["written"] ?? car.body.geometry.getAttribute("position").array;
}

/** The clearance (m) a drawn tyre top keeps under the drawn skin (`tyre-hood.test.ts`). */
const TYRE_CLEARANCE_M = 0.005;
/** Steps of 255 a dent texel may differ between peers: the client's skin is the host's within 2 mm (the wire's quantization), 6.4 steps of `DENT_FULL`. */
const DENT_WIRE_STEPS = 7;

/** `host`'s snapshot at host time `time` (s) after a trip through the wire, its wreck section on it as `NetPlay.hostFrame` puts it. */
function sent(host: DeformableCar, time: number): Snapshot {
  return sentAll(host, 1, time);
}

/** The host car's frame after a trip through the wire (`writeSnapshot` → `readSnapshot`). */
function wire(host: DeformableCar): CarFrame {
  return sent(host, 1).cars[0]!;
}

/** Applies a frame the way `drawSnapshots` does: pose first, then the wreck, then the frame's skins and parts. */
function apply(client: DeformableCar, g: CarFrame): DeformableCar {
  client.group.position.set(g.x, g.y, g.z);
  client.group.rotation.set(g.pitch, g.yaw, g.roll, "YXZ");
  client.crashed = g.crashed;
  client.refreshBasis();
  client.takeNetState(g.deform, g.parts);
  client.deform.adoptHubPlaces();
  client.netFrame(1 / FRAME_HZ);
  client.drawNetSkin();
  return client;
}

function looseParts(car: DeformableCar): number {
  const f = makeCarFrame(carLayout(car));
  car.readPartNetState(f.parts);
  return f.parts.flags.filter((x) => x & 1).length;
}

describe("given a network snapshot carrying the host's scene clear count (0..127) beside its keyframe flag", () => {
  it("when snapshots with clear counts 0, 1, 77 and 127 and mixed keyframe flags are written and read, then each count and flag comes back unchanged, a count of 0 being what an older host sends", () => {
    const testCases = [
      { clearGen: 0, keyframe: false },
      { clearGen: 1, keyframe: true },
      { clearGen: 77, keyframe: false },
      { clearGen: 127, keyframe: true },
    ] as const;
    for (const testCase of testCases) {
      const s = makeSnapshot();
      ensureFrames(s, 1, L);
      s.count = 1;
      s.keyframe = testCase.keyframe;
      s.clearGen = testCase.clearGen;
      const w = new Writer();
      writeSnapshot(w, s, L);
      const got = makeSnapshot();
      readSnapshot(new Reader().reset(w.done()), got, L);
      expect(got.clearGen, `clear count ${testCase.clearGen}`).toBe(testCase.clearGen);
      expect(got.keyframe, `keyframe flag beside clear count ${testCase.clearGen}`).toBe(testCase.keyframe);
    }
  });
});

describe("given a two-car network snapshot with every field filled in", () => {
  it("when it is written and read back, then everything matches within the quantization steps and the wreck section is left out when asked", () => {
    const s = makeSnapshot();
    ensureFrames(s, 2, L);
    s.seq = 70000;
    s.time = 12345.678;
    s.keyframe = true;
    s.count = 2;
    s.realism = 0.25;
    s.weather = 7;
    s.phase = 2;
    s.timeScale = 0.032;
    for (let c = 0; c < 2; c++) {
      const f = s.cars[c]!;
      // Car 0 a falling fake, car 1 vaporized with its sirens on: each flag must come back on its own car only.
      Object.assign(f, { x: 12.345 + c, y: 0.0123, z: -40.5, yaw: 3.1, pitch: -0.12, roll: 0.4, vx: 17.3, vy: -1.2, vz: -0.07, wy: 2.345, crashed: true, wreck: c === 0, falling: c === 0, vaporized: c === 1, sirens: c === 1, marked: c === 1, empty: c === 0, paint: 7 + c, style: 4 + c, cls: VEHICLE_CLASS_IDS.length - 1 - c, meter: c === 0 ? 0.4 : -1, spin: c === 0 ? 12.37 : 0 });
      const d = f.deform;
      for (let i = 0; i < d.local.length; i++) d.local[i] = Math.sin(i * 1.7) * 2.2;
      for (let i = 0; i < d.skinPos.length; i++) d.skinPos[i] = Math.cos(i * 0.9) * 2.1;
      for (let i = 0; i < d.skinXf.length; i++) d.skinXf[i] = Math.sin(i) * 1.3;
      for (let i = 0; i < d.sensor.length; i++) d.sensor[i] = (i % 5) * 0.11;
      d.impact.set([0.3, 0.36, 2.1, 0, 0, -1, 0.07, 0.45, 0.4]);
      d.popped = (1 << 16) | (1 << 19);
      d.skinPopped = 1 << 16;
      d.flags = 1 | 2 | 8;
      d.engineTravel = 0.123;
      d.killTravel = 0.5;
      d.crush.set([0.008, 0, 0.0123, 0.4, 0.05]);
      d.crushBaked.set([0.008, 0, 0.012, 0.39, 0.05]);
      const p = f.parts;
      p.flags.set([1, 0, 2, 3, 5, 4, 1, 0]);
      for (let i = 0; i < p.hinge.length; i++) p.hinge[i] = (i % 3) * 0.37;
      p.lamps = 0b1010;
      p.glass = 0b10_01_00_10_01_00;
      p.wheelLoose = 0b0101;
      for (let i = 0; i < L.wheels; i++) p.wheels.set([-2.5 + i, 0.32, 9.75, 0, 0.7071068, 0, 0.7071068], i * 7);
    }
    const w = new Writer();
    writeSnapshot(w, s, L);
    const got = makeSnapshot();
    readSnapshot(new Reader().reset(w.done()), got, L);

    expect(got.seq).toBe(70000 & 0xffff);
    expect(got.time).toBe(12345.678);
    expect(got.keyframe).toBe(true);
    expect(got.count).toBe(2);
    expect(Math.abs(got.realism - 0.25)).toBeLessThanOrEqual(0.5 / 255);
    expect(got.weather, "the host's weather").toBe(7);
    expect(got.phase).toBe(2);
    expect(Math.abs(got.timeScale - 0.032)).toBeLessThanOrEqual(0.5e-4);
    for (let c = 0; c < 2; c++) {
      const a = s.cars[c]!;
      const b = got.cars[c]!;
      expect(b.x).toBe(Math.fround(a.x));
      expect(b.z).toBe(Math.fround(a.z));
      expect(Math.abs(b.yaw - a.yaw)).toBeLessThanOrEqual(Q.fine / 2 + 1e-12);
      expect(Math.abs(b.roll - a.roll)).toBeLessThanOrEqual(Q.fine / 2 + 1e-12);
      expect(Math.abs(b.vx - a.vx)).toBeLessThanOrEqual(Q.vel / 2 + 1e-9);
      expect(Math.abs(b.wy - a.wy)).toBeLessThanOrEqual(Q.rate / 2 + 1e-9);
      expect(b.crashed).toBe(true);
      expect(b.style).toBe(a.style);
      expect(b.cls).toBe(a.cls);
      expect(b.wreck).toBe(c === 0);
      expect(b.falling).toBe(c === 0);
      expect(b.vaporized).toBe(c === 1);
      expect(b.sirens).toBe(c === 1);
      expect(b.marked).toBe(c === 1);
      expect(b.empty, "nobody in it").toBe(c === 0);
      expect(b.paint, "the paint its host stood it in").toBe(a.paint);
      if (c === 0) expect(Math.abs(b.meter - 0.4), `meter ${b.meter}`).toBeLessThanOrEqual(0.5 / 254);
      else expect(b.meter, "a car with no nitrous reads back as none").toBe(-1);
      expect(Math.abs(b.spin - a.spin), `spin ${b.spin}`).toBeLessThanOrEqual(0.125 + 1e-9);
    }
    const a = s.cars[0]!;
    const b = got.cars[0]!;
    assertSameNumbers(b.deform.local, a.deform.local, "particles within 0.25 mm", Q.pos / 2 + 1e-6);
    assertSameNumbers(b.deform.skinPos, a.deform.skinPos, "skinPos", Q.pos / 2 + 1e-6);
    assertSameNumbers(b.deform.skinXf, a.deform.skinXf, "skinXf", Q.xf / 2 + 1e-6);
    assertSameNumbers(b.deform.sensor, a.deform.sensor, "sensor", Q.fine / 2 + 1e-6);
    assertSameNumbers(b.deform.impact, a.deform.impact, "impact", Q.fine / 2 + 1e-6);
    expect(b.deform.popped).toBe(a.deform.popped);
    expect(b.deform.skinPopped).toBe(a.deform.skinPopped);
    expect(b.deform.flags).toBe(a.deform.flags);
    expect(Math.abs(b.deform.engineTravel - 0.123)).toBeLessThanOrEqual(Q.pos / 2 + 1e-6);
    expect(Math.abs(b.deform.killTravel - 0.5)).toBeLessThanOrEqual(Q.pos / 2 + 1e-6);
    assertSameNumbers(b.deform.crush, a.deform.crush, "face depths within 0.05 mm", Q.fine / 2 + 1e-6);
    assertSameNumbers(b.deform.crushBaked, a.deform.crushBaked, "crushBaked", Q.fine / 2 + 1e-6);
    assertSameNumbers(b.parts.flags, a.parts.flags, "part flags");
    assertSameNumbers(b.parts.hinge, a.parts.hinge, "hinge", Q.fine / 2 + 1e-6);
    expect(b.parts.lamps).toBe(a.parts.lamps);
    expect(b.parts.glass).toBe(a.parts.glass);
    expect(b.parts.wheelLoose).toBe(a.parts.wheelLoose);
    for (const i of [0, 2]) {
      for (let k = 0; k < 3; k++) expect(b.parts.wheels[i * 7 + k]).toBe(Math.fround(a.parts.wheels[i * 7 + k]!));
      for (let k = 3; k < 7; k++) expect(Math.abs(b.parts.wheels[i * 7 + k]! - a.parts.wheels[i * 7 + k]!)).toBeLessThanOrEqual(Q.quat);
    }
    // 18-byte header, 31-byte poses (body, paint, meter, spin, pose), a 695-byte wreck (6 of it where each pane's cracks start, its impact block is 12 numbers of 2 bytes, its load crush 10, its paint's stroke count and hit count 1 each) with 20 more per loose wheel (2): a loose part's pose is not sent.
    expect(w.off).toBe(18 + 31 + (695 + 20 * 2) + 31);
  });
});

describe("given a host car whose driven wheels spin ahead of the body", () => {
  it("when its pose crosses the wire and a client car draws it, then the client's wheelspin is the host's within a wire step, and one past the byte's range reads as its top", () => {
    const host = makeCar();
    const layout = carLayout(host);
    const s = makeSnapshot();
    ensureFrames(s, 1, layout);
    s.count = 1;
    s.time = 5;
    const client = makeCar();
    const testCases = [
      { spin: 12.37, expected: 12.37 },
      { spin: 0, expected: 0 },
      { spin: 70, expected: 63.75 },
    ] as const;
    for (const testCase of testCases) {
      host.drive.spinSpeed = testCase.spin;
      readCarPose(host, s.cars[0]!);
      const w = new Writer();
      writeSnapshot(w, s, layout);
      const got = makeSnapshot();
      readSnapshot(new Reader().reset(w.done()), got, layout);
      drawSnapshots([got], [1], [], [client], 5, 1 / FRAME_HZ, { setVaporized: () => {}, clearScene: () => {} }, -1);
      expect(Math.abs(client.drive.spinSpeed - testCase.expected), `spin ${testCase.spin} drew as ${client.drive.spinSpeed}`).toBeLessThanOrEqual(0.125 + 1e-9);
    }
  });
});

describe("given a client car standing whole, its sun shadow cast by the one rest caster", () => {
  /** A whole client car, drawn from `host`'s snapshot for a frame. */
  function drawnOnce(host: DeformableCar): { client: DeformableCar; applied: number[] } {
    const client = makeCar();
    client.spawnFacing(0, 0, 0, 0);
    expect(client.restCasts, "the control: whole, the rest caster casts").toBe(true);
    const applied: number[] = [];
    drawSnapshots([sent(host, 5)], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    return { client, applied };
  }

  it("when the host's car is wrecked and then repaired, then the client's casts part by part as a wreck and by the rest caster alone again", () => {
    const { host } = heldWreck();
    const { client, applied } = drawnOnce(host);
    expect([client.restCasts, client.body.castShadow], "wrecked: rest caster, body").toEqual([false, true]);
    host.spawnFacing(0, 0, 0, 0);
    drawSnapshots([sent(host, 6)], [2], applied, [client], 6, 1 / FRAME_HZ, NO_GAME, -1);
    expect([client.restCasts, client.body.castShadow], "repaired: rest caster, body").toEqual([true, false]);
  });

  it("when the host opens a door of his whole car, then the client's door casts its own shadow, not the shut one of the rest caster", () => {
    const host = makeCar();
    host.spawnFacing(0, 0, 0, 0);
    host.setDoorOpen(-1, 1);
    const { client } = drawnOnce(host);
    expect(client.doorAngle(-1), "the control: the client's door is open (rad)").toBeCloseTo(1, 3);
    expect([client.restCasts, client.body.castShadow], "rest caster, body").toEqual([false, true]);
  });
});

describe("given a client drawing a car between two of the host's snapshots, 33 ms apart", () => {
  const GAP_S = 1 / 30;
  const DEG = Math.PI / 180;

  /** The car drawn `u` of the way from the host's pose `from` to its pose `to`, each sent over the wire. */
  function drawnBetween(from: (host: DeformableCar) => void, to: (host: DeformableCar) => void, u: number): DeformableCar {
    const host = makeCar();
    const client = makeCar();
    from(host);
    const before = sent(host, 5);
    to(host);
    const after = sent(host, 5 + GAP_S);
    drawSnapshots([before, after], [1, 2], [], [client], 5 + u * GAP_S, 1 / FRAME_HZ, NO_GAME, -1);
    return client;
  }

  it("when the car pitches from 80 to 100 degrees, past nose-up, then half way it stands within 1 degree of the shortest turn between the two", () => {
    const turned = (deg: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0, "YXZ")).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), deg * DEG));
    const stand = (deg: number) => (host: DeformableCar) => {
      host.group.rotation.order = "YXZ";
      host.group.quaternion.copy(turned(deg));
    };
    const client = drawnBetween(stand(80), stand(100), 0.5);
    expect(client.group.quaternion.angleTo(turned(90)) / DEG, "off the slerp (degrees)").toBeLessThan(1);
    expect(client.yaw, "the car's own yaw is the drawn one").toBe(client.group.rotation.y);
  });

  it("when the car is respawned 6 m or 300 m away, then every frame in between draws it at the spot it landed on, turned as it landed", () => {
    for (const metres of [6, 300]) {
      for (const u of [0.1, 0.5, 0.9]) {
        const client = drawnBetween((host) => host.spawnFacing(0, 0, 0, 0), (host) => host.spawnFacing(metres, 0, 1, 0), u);
        expect(client.group.position.x, `${metres} m, ${u} of the way: x`).toBeCloseTo(metres, 4);
        expect(client.yaw, `${metres} m, ${u} of the way: yaw`).toBeCloseTo(1, 3);
      }
    }
  });

  it("when the car drives on at 60 m/s and the snapshots between are lost for 0.1 s, then half way it is drawn half way, not where it will be", () => {
    const [host, client] = [makeCar(), makeCar()];
    host.spawnFacing(0, 0, 0, 60);
    const before = sent(host, 5);
    host.group.position.z += 6;
    drawSnapshots([before, sent(host, 5.1)], [1, 2], [], [client], 5.05, 1 / FRAME_HZ, NO_GAME, -1);
    expect(client.group.position.z, "metres driven").toBeCloseTo(3, 3);
  });
});

describe("given 32 cars wrecked as far as a snapshot can carry: every part and wheel loose, every paint stroke and hit used", () => {
  it("when they are written, then the snapshot is exactly the most bytes a snapshot is allowed to hold (the recorder sizes its fixed buffers from it)", () => {
    const s = makeSnapshot();
    ensureFrames(s, 32, L);
    s.count = 32;
    for (let c = 0; c < 32; c++) {
      const f = s.cars[c]!;
      Object.assign(f, { crashed: true, wreck: true, meter: 0.5 });
      f.parts.flags.fill(1);
      f.parts.wheelLoose = (1 << L.wheels) - 1;
      f.parts.scrapeCount = SCRAPE_MAX;
      f.parts.dintCount = HIT_MAX;
    }
    const w = new Writer();
    writeSnapshot(w, s, L);
    expect(w.off).toBe(snapshotMaxBytes(32, L));
  });
});

describe("given the network writer's 16-bit fixed-point numbers", () => {
  it("when values far outside the 16-bit range are written, then they clamp to its ends instead of wrapping", () => {
    const w = new Writer();
    w.q16(1e9, 1);
    w.q16(-1e9, 1);
    const r = new Reader().reset(w.done());
    expect(r.q16(1)).toBe(32767);
    expect(r.q16(1)).toBe(-32767);
  });
});

describe("given a drive input of throttle, steer, brake, handbrake and boost, sent with the peer's boost meter", () => {
  it("when it is written and read back, then each value and the meter come back within their quantization step", () => {
    const input = { throttle: -0.5, steer: 1, brake: 0.25, ebrake: true, boost: false };
    const w = new Writer();
    writeInput(w, input, 0, 0.6);
    const out = idleDrive();
    const meter = new Float64Array(1);
    readInput(new Reader().reset(w.done()), out, meter);
    expect(Math.abs(out.throttle - input.throttle)).toBeLessThan(1 / 127);
    expect(out.steer).toBe(1);
    expect(Math.abs(out.brake - 0.25)).toBeLessThan(1 / 255);
    expect(out.ebrake).toBe(true);
    expect(out.boost).toBe(false);
    expect(Math.abs(meter[0]! - 0.6), `meter ${meter[0]}`).toBeLessThan(1 / 254);
  });
});

describe("given a client car that applies the host car's state from the wire", () => {
  itModes("when the host hits a wall at 64 km/h with 40% overlap and the client applies its state, then the client's skin, cage, part states and graded engine damage match the host's", (mode) => {
    const host = makeCar(mode);
    // An arcade-end kill travel the client's default does not share: graded damage must come over the wire.
    host.deform.killTravel = 0.5;
    runWall(64, 0.4, "front", { car: host, after: 1.5 });
    expect(host.crashed && host.deform.massActive).toBeTruthy();
    const client = apply(makeCar(mode), wire(host));

    const hv = simSkin(host);
    const cv = simSkin(client);
    const rest = makeCar(mode).body.geometry.getAttribute("position").array;
    const dent = Array.from(hv, (v, i) => Math.abs(v - rest[i]!)).reduce((m, d) => Math.max(m, d), 0);
    expect(dent, `the host car is dented (${dent.toFixed(3)} m)`).toBeGreaterThan(0.05);
    // The client re-skins from the host's baked inputs; only quantization (≤ 0.25 mm per particle) separates them.
    assertSameNumbers(cv, hv, "skin vertices within 2 mm", 0.002);
    const tris = drawnTriangles(client);
    for (const wheel of [0, 1]) {
      if (client["looseWheels"][wheel]!.loose) continue;
      const clearance = tyreClearance(client, wheel, tris);
      expect(clearance, `the client's wheel ${wheel} stands ${(clearance * 1000).toFixed(1)} mm under its drawn hood`).toBeGreaterThanOrEqual(TYRE_CLEARANCE_M);
    }

    host.refitCage();
    client.refitCage();
    assertSameNumbers(client.cage.fields.planBox, host.cage.fields.planBox, "cage plan box within 1 mm", 0.001);

    const a = makeCarFrame(carLayout(host));
    const b = makeCarFrame(carLayout(host));
    host.readPartNetState(a.parts);
    client.readPartNetState(b.parts);
    assertSameNumbers(b.parts.flags, a.parts.flags, "part states identical");
    expect(b.parts.lamps).toBe(a.parts.lamps);
    expect(b.parts.glass).toBe(a.parts.glass);
    expect(client.deform.drivetrainAlive).toBe(host.deform.drivetrainAlive);
    expect(host.deform.drivetrainHealth, "the hit cost the engine some health").toBeLessThan(1);
    expect(Math.abs(client.deform.drivetrainHealth - host.deform.drivetrainHealth), "graded damage matches").toBeLessThan(0.01);
  });

  it("when the host's next wreck has a part back on that an earlier crash tore off, then the client re-attaches it", () => {
    const host = makeCar();
    runWall(72, 1, "front", { car: host, after: 1.5 });
    const client = apply(makeCar(), wire(host));
    expect(looseParts(client), "a 72 km/h wall hit tears a part off").toBeGreaterThan(0);
    expect(looseParts(client)).toBe(looseParts(host));

    host.resetVisual();
    host.crashed = false;
    runWall(24, 1, "front", { car: host, after: 1 });
    expect(host.crashed && looseParts(host) === 0).toBeTruthy();
    apply(client, wire(host));
    expect(looseParts(client)).toBe(0);
    assertSameNumbers(simSkin(client), simSkin(host), "skin vertices within 2 mm", 0.002);
  });

  // todo -> after the plan: recalibrate the off-centre wall hit's crush against the lever's spin. The 58 km/h rear corner hit tears no quarter
  // panel (0 of the 1 the test needs): the lever spins the car away, so the corner crushes less.
  todoRow("when a body panel is torn off and another hinged loose, then the client shows the same hole and shell, throws its own loose panel, and the next wreck clears them", true, () => {
    type Row = { name: string; detached: boolean; hingeT: number; pos: { x: number; y: number; z: number } };
    const panels = (c: DeformableCar) => (c.snapshot().parts as Row[]).filter((p) => /^(quarter|arch)/.test(p.name));
    const primer = (c: DeformableCar) => (c.body.geometry.getAttribute("primer").array as Float32Array).reduce((a, b) => a + b, 0);
    const host = makeCar();
    runWall(58, 0.3, "rear", { car: host, after: 1.5 });
    const client = apply(makeCar(), wire(host));
    const h = panels(host);
    const c = panels(client);
    expect(h.filter((p) => p.detached).length, "the 58 km/h rear corner hit tears one quarter panel").toBe(1);
    expect(h.some((p) => !p.detached && p.hingeT > 0.1), "and hinges another panel").toBeTruthy();
    for (const [i, p] of h.entries()) {
      expect(c[i]!.detached, `${p.name} torn on the client`).toBe(p.detached);
      expect(Math.abs(c[i]!.hingeT - p.hingeT), `${p.name} hinge ${c[i]!.hingeT} vs ${p.hingeT}`).toBeLessThan(1e-3);
      if (p.detached) expect(Math.hypot(c[i]!.pos.x - client.group.position.x, c[i]!.pos.y, c[i]!.pos.z - client.group.position.z), `${p.name} is loose in the client's own world, near its car (the host's pose is not sent: debris is per player)`).toBeLessThan(20);
    }
    expect(primer(host) > 20 && Math.abs(primer(client) - primer(host)) < 0.5, `primer under the panels: host ${primer(host)}, client ${primer(client)}`).toBeTruthy();

    host.resetVisual();
    host.crashed = false;
    runWall(24, 1, "front", { car: host, after: 1 });
    apply(client, wire(host));
    expect(panels(client).every((p) => !p.detached && p.hingeT === 0), "the next wreck has every panel on, flat").toBeTruthy();
    expect(primer(client)).toBe(0);
  });

  it("when a wheel is torn off on the host, then the client's wheel lies where the host's does, the client never throws one itself, and the next wreck has all four wheels on", () => {
    const host = makeCar();
    runWall(40, 1, "front", { car: host, after: 0.5 });
    host.deform.popHub(host.deform.masses.find((m) => m.name === "hubFL")!);
    for (let i = 0; i < 90; i++) {
      host.integrate(1 / FRAME_HZ);
      host.afterContacts(1 / FRAME_HZ);
    }
    const hostWheel = host.wheels[0]!.getWorldPosition(host.wheels[0]!.position.clone());
    expect(hostWheel.distanceTo(host.group.position), "the host's wheel left the car").toBeGreaterThan(0.5);

    const client = apply(makeCar(), wire(host));
    for (let i = 0; i < 30; i++) client.netFrame(1 / FRAME_HZ);
    const f = makeCarFrame(carLayout(client));
    client.readPartNetState(f.parts);
    expect(f.parts.wheelLoose, "only wheel 0 is loose").toBe(1);
    const clientWheel = client.wheels[0]!.getWorldPosition(client.wheels[0]!.position.clone());
    expect(clientWheel.distanceTo(hostWheel), `loose wheel within 1 mm (${clientWheel.distanceTo(hostWheel)})`).toBeLessThan(0.001);

    host.resetVisual();
    host.crashed = false;
    runWall(24, 1, "front", { car: host, after: 1 });
    apply(client, wire(host));
    client.readPartNetState(f.parts);
    expect(f.parts.wheelLoose, "the next wreck has all four wheels on").toBe(0);
    const wheel = client.wheels[0]!;
    expect(wheel.rotation.y, "the wheel put back stands square on its axle, not as it lay (y, rad)").toBe(0);
    expect(wheel.rotation.z, "the wheel put back stands square on its axle, not as it lay (z, rad)").toBe(0);
    expect(client.body.geometry.getAttribute("position").array.every(Number.isFinite), "the body held off it is drawn at finite places").toBe(true);
  });
});

/** A pickup at the fleet's crumple settings, as the tyre-hood rows build it. */
function pickup(): DeformableCar {
  const car = buildCar("pickup", "truck");
  car.deform.squash = 0.32;
  car.deform.buckle = 0.45;
  return car;
}
/** How long (s) the head-on runs before the host's state is sent: its hood is crushed down onto its front tyres by then. */
const HEAD_ON_S = 1;
const HEAD_ON_MPS = 50 / 3.6;

describe("given a host pickup that met a second pickup head-on at 50 km/h, and a client that applies its state from the wire", () => {
  it("when the client draws it, then the sim's skin matches the host's, and the client's drawn hood stands over its own front tyres by the clearance (each peer holds the hood over its own drawn wheels)", () => {
    const host = pickup();
    const other = pickup();
    const w = makeWorld([host, other], false, false);
    w.pedals.set(host, FREEWHEEL);
    w.pedals.set(other, FREEWHEEL);
    launch(host, -5, 0, Math.PI / 2, HEAD_ON_MPS, 0);
    launch(other, 5, 0, -Math.PI / 2, -HEAD_ON_MPS, 0);
    for (let f = 0; f < HEAD_ON_S * FRAME_HZ; f++) tickWorld(w, 1 / FRAME_HZ);
    host.updateSkin();
    const client = apply(pickup(), wire(host));
    assertSameNumbers(simSkin(client), simSkin(host), "skin vertices within 2 mm", 0.002);
    const tris = drawnTriangles(client);
    let kept = 0;
    for (const wheel of [0, 1]) {
      if (client["looseWheels"][wheel]!.loose) continue;
      kept++;
      const clearance = tyreClearance(client, wheel, tris);
      expect(clearance, `the client's wheel ${wheel} stands ${(clearance * 1000).toFixed(1)} mm under its drawn hood`).toBeGreaterThanOrEqual(TYRE_CLEARANCE_M);
    }
    expect(kept, "no front wheel kept: the row proves nothing").toBeGreaterThan(0);
  });
});

describe("given a host wreck the epicenter freeze holds (the activation on) and a client that applies its state from the wire", () => {
  it("when the host hits a wall at 64 km/h and sits 9 s, then the client's skin, cage and engine damage match the host's, as for a wreck that never froze", () => {
    const saved = epicenterValues();
    try {
      loadEpicenter(EPICENTER_AT_LOAD);
      EPICENTER.on = 1;
      const host = makeCar();
      host.deform.killTravel = 0.5;
      runWall(64, 0.4, "front", { car: host, after: 9 });
      expect(host.crashed && host.deform.massActive && host.deform.frozen, "the host wreck is frozen: the row proves nothing otherwise").toBeTruthy();
      const client = apply(makeCar(), wire(host));
      const hv = simSkin(host);
      const cv = simSkin(client);
      assertSameNumbers(cv, hv, "skin vertices within 2 mm", 0.002);
      host.refitCage();
      client.refitCage();
      assertSameNumbers(client.cage.fields.planBox, host.cage.fields.planBox, "cage plan box within 1 mm", 0.001);
      expect(Math.abs(client.deform.drivetrainHealth - host.deform.drivetrainHealth), "graded damage matches").toBeLessThan(0.01);
    } finally {
      loadEpicenter(saved);
    }
  });
});

describe("given a derby match played on the host and sent to clients as derby state", () => {
  /** A match on the host after `steps` 1 s steps: car 1 scored on car 2, car 2's engine died, car 3 never moves. */
  function playedMatch(steps: number): DerbyMatch {
    const m = new DerbyMatch();
    m.begin(
      [0, 1, 2, 3].map((id) => ({ id, name: id === 2 ? "Player 2" : `Car ${id}` })),
      { radius: 18.5, hitClock: 20, start: 0 },
    );
    const moving = (id: number, t: number) => ({ id, name: "", alive: true, x: id === 3 ? 0 : 5 * Math.sin(t + id), z: 0 });
    for (let t = 1; t <= steps; t++) {
      if (t === 2) expect(m.noteHit(1, 2, 6, 0.5, 6), "a hard hit is a contact").toBeTruthy();
      m.step(1, [0, 1, 2, 3].map((id) => ({ ...moving(id, t), alive: !(id === 2 && t >= 3) })));
    }
    return m;
  }

  function netState(m: DerbyMatch, round: number, lobby: number | null): DerbyNetState {
    return { round, active: m.active, time: m.time, hold: m.hold, radius: 18.5, winnerId: m.winnerId, winnerName: m.winnerName, decided: m.decided, lobby, seats: 1 << 2, board: m.board };
  }

  function wire(s: DerbyNetState): DerbyNetState {
    const w = new Writer();
    writeDerby(w, s);
    return readDerby(new Reader().reset(w.done()));
  }

  it("when a running match is sent over the wire, then scores, hits, disables, alive flags, count-out clocks and seats all come back", () => {
    const m = playedMatch(10);
    const s = netState(m, 70001, null);
    expect(m.winnerId, "still running after 10 s").toBe(null);
    expect(m.board.find((r) => r.id === 1)!.score > 0 && !m.board.find((r) => r.id === 2)!.alive, "the host's board moved").toBeTruthy();
    const got = wire(s);
    expect(got.round).toBe(70001 & 0xffff);
    expect(got.active).toBe(true);
    expect(got.lobby).toBe(null);
    expect(got.seats).toBe(1 << 2);
    expect(got.winnerId).toBe(null);
    expect(got.decided).toBe(null);
    expect(Math.abs(got.time - s.time) < 1e-5 && Math.abs(got.radius - 18.5) < 1e-5).toBeTruthy();
    expect(got.board.length).toBe(4);
    for (let i = 0; i < 4; i++) {
      const [a, b] = [s.board[i]!, got.board[i]!];
      assertSameDigest({ ...b, clock: 0 }, { ...a, clock: 0 }, `row ${a.id}`);
      expect(Math.abs(b.clock - a.clock), `row ${a.id} clock ${a.clock} → ${b.clock}`).toBeLessThanOrEqual(0.05);
    }
  });

  it("when a decided match and a lobby are sent over the wire, then the winner and how he won come back, and the lobby comes back with its countdown and no match", () => {
    // Car 3 never moves: hitClock 20 s counts every idle car out, the last standing wins.
    const m = playedMatch(25);
    expect(m.winnerId, "decided within 25 s").not.toBe(null);
    const got = wire(netState(m, 3, null));
    expect(got.winnerId).toBe(m.winnerId);
    expect(got.winnerName).toBe(m.winnerName);
    expect(got.decided).toBe(m.decided);
    assertSameDigest(
      got.board.map((r) => [r.id, r.score, r.alive, r.out]),
      m.board.map((r) => [r.id, r.score, r.alive, r.out]),
      "board",
    );

    const lobby = new DerbyMatch();
    const l = wire(netState(lobby, 4, 12.5));
    expect(l.active).toBe(false);
    expect(l.lobby).toBe(12.5);
    expect(l.board).toHaveLength(0);
  });
});

describe("given snapshots and derby boards of values a host never sends", () => {
  /** A 2-car snapshot written with `edit` applied, then read back. */
  function readBack(edit: (s: Snapshot) => void): () => void {
    const s = makeSnapshot();
    ensureFrames(s, 2, L);
    s.count = 2;
    s.time = 1;
    for (const f of s.cars) {
      f.crashed = true;
      f.wreck = true;
      f.parts.flags[0] = 1;
    }
    edit(s);
    const w = new Writer(1 << 17);
    writeSnapshot(w, s, L);
    return () => readSnapshot(new Reader().reset(w.done()), makeSnapshot(), L);
  }

  it("when a well-formed snapshot is read, then it is accepted", () => {
    readBack(() => {})();
  });

  it("when the snapshot has an empty or oversized field or a non-finite clock or pose, then reading refuses it as a RangeError", () => {
    expect(readBack((s) => (s.count = 0))).toThrow(RangeError);
    expect(readBack((s) => {
        ensureFrames(s, 33, L);
        s.count = 33;
      })).toThrow(RangeError);
    expect(readBack((s) => (s.time = Number.NaN))).toThrow(RangeError);
    expect(readBack((s) => (s.cars[1]!.z = Number.POSITIVE_INFINITY))).toThrow(RangeError);
  });

  it("when a derby board is larger than any field, names a winner outside it, or has a non-finite clock or bowl, then reading refuses it as a RangeError, and a well-formed board reads fine", () => {
    const base: DerbyNetState = { round: 1, active: true, time: 3, hold: 0, radius: 18, winnerId: null, winnerName: null, decided: null, lobby: null, seats: 0, board: [] };
    const row = (id: number) => ({ id, name: `Car ${id}`, score: 0, hits: 0, disables: 0, alive: true, out: false, clock: 60 });
    const read = (s: DerbyNetState) => () => {
      const w = new Writer(1 << 15);
      writeDerby(w, s);
      return readDerby(new Reader().reset(w.done()));
    };
    read({ ...base, board: [row(0), row(1)] })();
    expect(read({ ...base, board: Array.from({ length: 33 }, (_, i) => row(i)) })).toThrow(RangeError);
    expect(read({ ...base, board: [row(0)], winnerId: 40, winnerName: "x", decided: "wreck" })).toThrow(RangeError);
    expect(read({ ...base, radius: Number.NaN })).toThrow(RangeError);
    expect(read({ ...base, time: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });
});

describe("given a host car whose paint a slide scratched, and nothing else: not crashed, no load crush", () => {
  it("when its snapshots cross the wire and a client draws them, then the client's strokes and wear mask are the host's byte for byte, and once the host repairs the car the client's are gone", () => {
    const host = makeCar();
    const client = makeCar();
    host.spawnFacing(0, 0, 0, 0);
    client.spawnFacing(0, 0, 0, 0);
    const inward = new THREE.Vector3(1, 0, 0);
    const slide = new THREE.Vector3(0, 0, 8);
    for (const z of [-1, -0.4]) {
      host.scrape(new THREE.Vector3(-0.85, 0.5, z), inward, slide, 0.3, 3, 1);
      host.scratches.slice(0.25);
    }
    host.scratches.slice(0.25);
    expect(host.scratches.count > 0 && !host.crashed && !host.deform.loadCrushed(), "the control: scratched only").toBeTruthy();
    const applied: number[] = [];
    drawSnapshots([sent(host, 5)], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    expect(client.scratches.count, "the client's stroke count").toBe(host.scratches.count);
    expect(firstMismatch(client.scratches.list, host.scratches.list), "the client's stroke bytes").toBeUndefined();
    // Each peer draws its own masks.
    const hostView = new PaintScratches();
    const clientView = new PaintScratches();
    applyScratch(host);
    applyScratch(client);
    hostView.frame([host], 1 / FRAME_HZ);
    clientView.frame([client], 1 / FRAME_HZ);
    expect(wearTexels(host).some((v) => v > 0), "the control: the host's mask is marked").toBe(true);
    expect(firstMismatch(wearTexels(client), wearTexels(host)), "the client's wear mask").toBeUndefined();
    const clientMask = wearTexels(client);
    host.spawnFacing(0, 0, 0, 0);
    drawSnapshots([sent(host, 6)], [2], applied, [client], 6, 1 / FRAME_HZ, NO_GAME, -1);
    expect(client.scratches.count, "repaired on the client").toBe(0);
    clientView.frame([client], 1 / FRAME_HZ);
    expect(wearTexels(client).length, "the repaired car samples no mask").toBeLessThan(clientMask.length);
    expect(clientMask.some((v) => v > 0), "its old mask, back in the pool, is clean").toBe(false);
  });
});

describe("given a host's parked car that was shot once and struck with a club once, and nothing else", () => {
  it("when its snapshots cross the wire and a client draws them, then the client's car has the same hole and dent and is no wreck, and once the host repairs the car they are gone", () => {
    const host = makeCar();
    const client = makeCar();
    for (const car of [host, client]) car.spawnFacing(0, 0, 0, 0);
    host.dint({ x: -0.85, y: 0.7, z: 0.2 }, { radius: 0.03, depth: 0.003, holed: true });
    host.dint({ x: 0.2, y: 0.95, z: 1.5 }, { radius: 0.05, depth: 0.0095, holed: false });
    host.shootGlass("doorL", 0x3a);
    const applied: number[] = [];
    drawSnapshots([sent(host, 5)], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    expect([client.hits.count, client.crashed], "hits, a wreck").toEqual([2, false]);
    expect(firstMismatch(client.hits.list, host.hits.list), "the client's hits").toBeUndefined();
    expect([client.glassPanes[2]!.state, client.glassPanes[2]!.crackAt], "its pane, cracked where it was shot").toEqual(["cracked", 0x3a]);
    const view = new PaintScratches();
    applyScratch(client);
    view.frame([client], 1 / FRAME_HZ);
    const mask = wearTexels(client);
    expect(mask.some((v) => v > 0), "control: they are in what its paint is drawn from").toBe(true);
    host.spawnFacing(0, 0, 0, 0);
    drawSnapshots([sent(host, 6)], [2], applied, [client], 6, 1 / FRAME_HZ, NO_GAME, -1);
    view.frame([client], 1 / FRAME_HZ);
    expect(client.hits.count, "repaired on the client").toBe(0);
    expect(mask.some((v) => v > 0), "its old mask, back in the pool, is clean").toBe(false);
  });
});

/** A sedan at rest 4 s after its nose hit a wall at 50 km/h, drawn, and the float offsets of the body vertices its tyre hold moved by over 1 mm. */
function heldWreck(): { host: DeformableCar; held: number[] } {
  const host = makeCar();
  runWall(50, 1, "front", { car: host, after: 4 });
  host.updateSkin();
  const drawn = host.body.geometry.getAttribute("position").array;
  const written = simSkin(host);
  const held: number[] = [];
  for (let i = 0; i < drawn.length; i += 3) if (gapAt(drawn, written, i) > 0.001) held.push(i);
  return { host, held };
}

/** How far (m) apart the points at float offset `i` of two position arrays are. */
const gapAt = (a: ArrayLike<number>, b: ArrayLike<number>, i: number): number => Math.hypot(a[i]! - b[i]!, a[i + 1]! - b[i + 1]!, a[i + 2]! - b[i + 2]!);

/** The most (m) the two cars' drawn bodies are apart at the float offsets `at`. */
function farthest(a: DeformableCar, b: DeformableCar, at: readonly number[]): number {
  const [pa, pb] = [a.body.geometry.getAttribute("position").array, b.body.geometry.getAttribute("position").array];
  return at.reduce((most, i) => Math.max(most, gapAt(pa, pb, i)), 0);
}

describe("given a host sedan whose nose hit a wall at 50 km/h, and a client that applies its state from the wire", () => {
  it("when each peer draws its own wear mask as it draws the car, its skin held over its own tyres, then the client's dents (G) are the host's within a few steps of 255: they need no wire of their own", () => {
    const host = makeCar();
    runWall(50, 1, "front", { car: host, after: 1 });
    host.updateSkin();
    host.flushDeferredSkin();
    const client = apply(makeCar(), wire(host));
    const written = host["bodyTyres"]!["written"];
    const drawnBody = host.lookMeshes().body.geometry.getAttribute("position").array;
    expect(firstMismatch(drawnBody, written), "the control: the host draws its body held off its tyres, not as written").toBeDefined();
    expect(firstMismatch(client.body.geometry.getAttribute("position").array, simSkin(client)), "the client draws its body held off its tyres too").toBeDefined();
    applyScratch(host);
    applyScratch(client);
    new PaintScratches().frame([host], 1 / FRAME_HZ);
    new PaintScratches().frame([client], 1 / FRAME_HZ);
    const hostDents = channelTexels(host, 1);
    const clientDents = channelTexels(client, 1);
    expect(hostDents.some((v) => v > 0), "the control: the host's nose is dented").toBe(true);
    expect(clientDents.length, "the client draws a mask").toBe(hostDents.length);
    const worst = hostDents.reduce((m, v, i) => Math.max(m, Math.abs(v - clientDents[i]!)), 0);
    expect(worst, "the most a texel's dent differs").toBeLessThanOrEqual(DENT_WIRE_STEPS);
  });

  it("when the client draws the host's snapshots for 2 s, then every body vertex the host holds off its tyres stands where the host has it within 1 mm", () => {
    const { host, held } = heldWreck();
    const client = makeCar();
    const applied: number[] = [];
    const snapshot = sent(host, 5);
    for (let f = 0; f < 2 * FRAME_HZ; f++) drawSnapshots([snapshot], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    expect(held.length, "the control: body vertices the host's hold moved by over 1 mm").toBeGreaterThan(0);
    expect(farthest(client, host, held), "the farthest of them on the client (m)").toBeLessThan(0.001);
  });

  it("when no camera sees the client's car as its wreck arrives, then its body is not written or held, and the first frame it is seen in draws it held as the host's", () => {
    const { host, held } = heldWreck();
    const client = makeCar();
    client.deform.skinDeferred = true;
    client.setHoldDeferred(true);
    const drawn = client.body.geometry.getAttribute("position").array;
    const ring = [sent(host, 5)];
    const applied: number[] = [];
    drawSnapshots(ring, [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    expect(client.crashed, "the wreck has arrived").toBe(true);
    expect(firstMismatch(drawn, client.deform.restSkin), "the unseen body, still as it stood").toBeUndefined();
    client.deform.skinDeferred = false;
    client.setHoldDeferred(false);
    drawSnapshots(ring, [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    assertSameNumbers(simSkin(client), simSkin(host), "skin vertices within 2 mm", 0.002);
    expect(farthest(client, host, held), "the farthest held vertex on the client (m)").toBeLessThan(0.002);
  });

  it("when a wheel of the drawn client car moves 4 mm, then it waits for a turn close up, and drawn so small that its hold ignores 8 mm it takes none", () => {
    const { host } = heldWreck();
    const client = makeCar();
    const snapshot = sent(host, 5);
    const applied: number[] = [];
    for (let f = 0; f < 2 * FRAME_HZ; f++) drawSnapshots([snapshot], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    expect(client.waitForSkin(), "the control: at rest it waits for nothing").toBe(0);
    client.wheels[0]!.position.y += 0.004;
    client.setHoldDeferred(false, false, 0.008);
    expect(client.waitForSkin(), "frames waited, drawn small").toBe(0);
    client.setHoldDeferred(false, false, 0);
    expect(client.waitForSkin(), "frames waited, close up").toBe(1);
  });

  it("when ten such wrecks land in one frame, then at most four are drawn anew a frame, the followed one first, and all within three; one that waits keeps its last skin, hold and all; and the same state sent again draws none", () => {
    const { host } = heldWreck();
    const harder = makeCar();
    runWall(60, 1, "front", { car: harder, after: 4 });
    const clients = Array.from({ length: 10 }, () => makeCar());
    const FOLLOWED = 7;
    const applied: number[] = [];
    let order = 0;
    const turns = clients.map((car) => vi.spyOn(car, "drawNetSkin"));
    const land = (car: DeformableCar): Snapshot => sentAll(car, clients.length, 5 + ++order);
    /** Draws one frame of `snapshot`; the cars whose skin it wrote, in list order. */
    const frame = (snapshot: Snapshot): number[] => {
      for (const turn of turns) turn.mockClear();
      const before = clients.map((car) => ({ writes: car.unheldSerial(0), drawn: Float32Array.from(car.body.geometry.getAttribute("position").array) }));
      drawSnapshots([snapshot], [order], applied, clients, snapshot.time, 1 / FRAME_HZ, NO_GAME, -1, FOLLOWED);
      const drawn = clients.map((_car, i) => turns[i]!.mock.calls.length > 0);
      expect(drawn.filter(Boolean).length, "cars drawn anew in one frame").toBeLessThanOrEqual(4);
      for (const [i, car] of clients.entries()) if (!drawn[i]) expect(firstMismatch(car.body.geometry.getAttribute("position").array, before[i]!.drawn), `car ${i}, waiting, keeps the skin it showed`).toBeUndefined();
      return clients.flatMap((car, i) => (car.unheldSerial(0) > before[i]!.writes ? [i] : []));
    };
    for (const car of [host, harder]) {
      const landing = land(car);
      const skinned = [frame(landing), frame(landing), frame(landing)];
      expect(skinned[0], "cars skinned in the first frame").toHaveLength(4);
      expect(skinned[0]!.includes(FOLLOWED), "the followed car among them").toBe(true);
      expect(new Set(skinned.flat()).size, "cars skinned within three frames").toBe(clients.length);
      for (let f = 0; f < 2 * FRAME_HZ; f++) drawSnapshots([landing], [order], applied, clients, landing.time, 1 / FRAME_HZ, NO_GAME, -1, FOLLOWED);
    }
    expect(frame(land(harder)), "cars skinned for a state they show already").toHaveLength(0);
  });
});

describe("given a host sedan whose nose took a light hit on one side, its arch flares hinged, and a client that draws it", () => {
  const ARCHES = ["archFL", "archFR", "archRL", "archRR"] as const;
  const arch = (car: DeformableCar, name: (typeof ARCHES)[number]) => car["parts"].find((p) => p.name === name)!;
  /** The client's skin is the host's within this (m): the wire's quantization. */
  const WIRE_M = 0.002;

  it("when a flare is bent again between two skins, as one the road held is every frame, then its shell stands on the skin as the host has it, not on what is sunk under the bumper cover, and that skin is sunk again", () => {
    // Its bumper hangs rolled over the arch's skin, which is sunk 27 mm under it: the wagon's hangs `level` and sinks none there.
    const host = buildCar("sedan", "sedan");
    runWall(10, 0.4, "front", { car: host });
    for (const name of ARCHES) {
      arch(host, name).hingeT = 0.6;
      host["posePart"](arch(host, name));
    }
    host.updateSkin();
    const client = buildCar("sedan", "sedan");
    const applied: number[] = [];
    const snapshot = sent(host, 5);
    const draw = (): number => drawSnapshots([snapshot], [1], applied, [client], 5, 1 / FRAME_HZ, NO_GAME, -1);
    for (let f = 0; f < 2 * FRAME_HZ; f++) draw();
    const drawn = client.body.geometry.getAttribute("position").array;
    const shown = Float32Array.from(drawn);
    for (const name of ARCHES) arch(client, name).held = true;
    draw();
    expect(firstMismatch(drawn, shown), "the client's body, drawn as before").toBeUndefined();
    host["sink"].raise();
    const skin = host.body.geometry.getAttribute("position").array;
    let deepest = 0;
    let off = 0;
    for (const name of ARCHES) {
      const mine = arch(client, name);
      const { verts } = mine.region!;
      const want = makeShell(mine.region!, host.body.geometry);
      poseShell(mine.region!, want, host.body.geometry, mine.posed, mine.shellFlutter);
      const [is, should] = [(mine.object as THREE.Mesh).geometry.getAttribute("position").array, want.getAttribute("position").array];
      for (let k = 0; k < verts.length; k++) {
        deepest = Math.max(deepest, gapAt(drawn, skin, verts[k]! * 3));
        off = Math.max(off, gapAt(is, should, k * 3));
      }
    }
    expect(deepest, "the control: how deep the skin under a flare is sunk (m)").toBeGreaterThan(2 * WIRE_M);
    expect(off, "how far a flare's shell stands off the host's (m)").toBeLessThan(WIRE_M);
  });
});
