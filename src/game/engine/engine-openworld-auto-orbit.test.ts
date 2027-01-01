import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { detAtan2, detCos, detSin } from "../kernel/physics-core.js";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { HOLD_MAX_SECONDS } from "../ai/openworld-auto/auto-constants.ts";
import { SUBJECT, type SubjectKind } from "../ai/openworld-auto/auto-director.ts";
import { newAutoPose, OpenWorldScan } from "../ai/openworld-auto/auto-scan.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { ChaseCamera, type CarPicker, RIDE_PAUSE } from "../present/engine-camera.ts";
import type { Sight } from "../present/spectate-cam.ts";
import type { PadState } from "../vehicle/gamepad.ts";
import { DriverSeat } from "../vehicle/car-drive.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { type AutoOrbit, autoOrbitOf, OpenWorldAuto } from "./engine-openworld-auto.ts";
import { type AutoScene, type SceneParts, sceneOf } from "./openworld-auto-world.test-util.ts";

const SEED = 33;
const DT = 1 / FRAME_HZ;
/** The owner's rule, stated here and not read from the code: a pick or a turn of the view keeps its subject this long (s) after the last one. */
const MANUAL_HOLD_S = 30;
const OPEN: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [] };
const NO_PICK: CarPicker = { at: () => -1, choose() {} };
const DRAG_PX = 60;
/** The whole of a 60 px drag is 0.3 rad of bearing round the subject; a fraction of it is plainly a turn. */
const TURNED_RAD = 0.15;

/** What each kind of subject needs in the scene for the camera to follow it, two of them so there is somewhere to cut to, the first the more interesting. */
const KINDS: readonly { it: string; kind: SubjectKind; parts: SceneParts }[] = [
  { it: "a person", kind: SUBJECT.civilian, parts: { civilians: [{ x: 0, z: 10 }, { x: 8, z: 10 }] } },
  { it: "a foot cop", kind: SUBJECT.cop, parts: { cops: [{ x: 0, z: 10, speed: 4 }, { x: 8, z: 10, speed: 0 }] } },
  { it: "a resident driving", kind: SUBJECT.driver, parts: { cars: [{ x: 0, z: 10, speed: 18, resident: true }, { x: 8, z: 10, speed: 4, resident: true }] } },
  { it: "a patrol car", kind: SUBJECT.driver, parts: { cars: [{ x: 0, z: 10, speed: 18, police: true }, { x: 8, z: 10, speed: 18, police: true }] } },
  { it: "the ambulance", kind: SUBJECT.driver, parts: { cars: [{ x: 0, z: 10, speed: 0, police: true }, { x: 8, z: 10, speed: 18, police: true }], ambulance: 0 } },
];

/** The Auto camera over `scene`, begun, and stepped until it has a subject. */
function autoOver(scene: AutoScene): OpenWorldAuto {
  const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
  auto.begin();
  auto.step(DT);
  return auto;
}

/** The lens the view eases to (deg). */
const LENS_DEG = 50;

/** An orbit camera that notes what it is asked and whether the player holds the view. */
class RecordedOrbit {
  holding = false;
  readonly looks: THREE.Vector3[] = [];
  orbited = 0;

  held(): boolean {
    return this.holding;
  }

  aim(look: THREE.Vector3): void {
    this.looks.push(look.clone());
  }

  orbit(): void {
    this.orbited++;
  }

  release(): void {}

  lens(): number {
    return LENS_DEG;
  }
}

function recorded(): RecordedOrbit {
  return new RecordedOrbit();
}

/** `seconds` of frames: the director steps, the camera is framed; whether the last frame was the Auto camera's (false: the regular camera had the view). */
function run(auto: OpenWorldAuto, camera: THREE.PerspectiveCamera, orbit: AutoOrbit, seconds: number): boolean {
  let framed = false;
  for (let frame = 0; frame < seconds * FRAME_HZ; frame++) {
    auto.step(DT);
    framed = auto.aim(camera, OPEN, DT, orbit);
  }
  return framed;
}

describe.each(KINDS)("given the Auto camera following $it", ({ kind, parts }) => {
  it("when the player does not touch the view, then the orbit is aimed at the subject's chest and the shot is the Auto camera's, not the orbit's", () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const camera = new THREE.PerspectiveCamera();
    const orbit = recorded();
    expect(run(auto, camera, orbit, 1), "the Auto camera has the view, not the regular camera's").toBe(true);
    const pose = newAutoPose();
    new OpenWorldScan(scene.world, scene.sizes.residents).poseOf(auto.subject!.kind, auto.subject!.id, pose);
    expect(auto.subject?.kind, "the kind of subject").toBe(kind);
    expect(orbit.looks.length, "frames the orbit was aimed in").toBeGreaterThan(0);
    expect(orbit.looks.at(-1)!.x, "where the orbit is aimed, across").toBeCloseTo(pose.x, 5);
    expect(orbit.looks.at(-1)!.z, "where the orbit is aimed, along").toBeCloseTo(pose.z, 5);
    expect(orbit.looks.at(-1)!.y, "the aim is over the subject's feet").toBeGreaterThan(pose.y + 0.5);
    expect(orbit.orbited, "frames the orbit placed the camera").toBe(0);
    expect(camera.position.distanceTo(new THREE.Vector3(pose.x, pose.y, pose.z)), "the camera stands a shot away from him (m)").toBeGreaterThan(2);
  });

  it("when the player holds the view past the longest hold of a subject, then the orbit has the camera, the Auto camera does not touch it, and the same subject is kept", () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const camera = new THREE.PerspectiveCamera();
    const orbit = recorded();
    run(auto, camera, orbit, 1);
    const subject = named(auto);
    orbit.holding = true;
    run(auto, camera, orbit, DT);
    camera.position.set(100, 5, 100);
    expect(run(auto, camera, orbit, HOLD_MAX_SECONDS + 3), "the Auto camera has the view while he holds it").toBe(true);
    expect(named(auto), "still the subject he turned the view round").toBe(subject);
    expect(orbit.orbited, "frames the orbit placed the camera").toBe(1 + Math.round((HOLD_MAX_SECONDS + 3) * FRAME_HZ));
    expect([camera.position.x, camera.position.y, camera.position.z].join(" "), "the Auto camera left the camera where the orbit put it").toBe("100 5 100");
  });

  it(`when he lets go, then the shot eases back from where the camera stands, the subject is kept until ${MANUAL_HOLD_S} s after the last turn, and then the cuts go on`, () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const camera = new THREE.PerspectiveCamera();
    const orbit = recorded();
    run(auto, camera, orbit, 1);
    const subject = named(auto);
    orbit.holding = true;
    run(auto, camera, orbit, DT);
    camera.position.set(100, 5, 100);
    run(auto, camera, orbit, 1);
    orbit.holding = false;
    run(auto, camera, orbit, DT);
    expect(camera.position.distanceTo(new THREE.Vector3(100, 5, 100)), "one frame after he lets go the camera has moved less than a metre: the shot eases, it does not cut").toBeLessThan(1);
    run(auto, camera, orbit, MANUAL_HOLD_S - 2);
    expect(named(auto), "the subject shortly before the hold is up").toBe(subject);
    // His fight or his chase is over by now: a story would keep the camera.
    scene.crowd.poses.activity.fill(ACTIVITY.none);
    scene.cops.speed.fill(0);
    run(auto, camera, orbit, 4);
    expect(named(auto), "the subject after the hold").not.toBe(subject);
  });
});

/** An orbit camera of the engine's own kind (`ChaseCamera`) with its canvas, in the driver's seat as the open world's player is. */
function realView() {
  const canvas = new EventTarget() as unknown as HTMLCanvasElement;
  Object.assign(canvas, { style: {}, setPointerCapture: () => {}, releasePointerCapture: () => {} });
  const seat = new DriverSeat();
  seat.mode = "drive";
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400);
  camera.position.set(4, 2, 6);
  const pad = { rx: 0, ry: 0 } as PadState;
  const view = new ChaseCamera(camera, canvas, seat, pad, false, NO_PICK);
  view.attach();
  return { canvas, camera, view, pad };
}

function pointer(canvas: HTMLCanvasElement, type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number): void {
  canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }));
}

/** The bearing (rad) of the camera round the subject's aim. */
function bearing(camera: THREE.Camera, look: THREE.Vector3): number {
  return detAtan2(camera.position.x - look.x, camera.position.z - look.z);
}

describe.each(KINDS)("given the engine's own orbit camera under the Auto camera, following $it", ({ parts }) => {
  it("when the mouse drags, then the camera turns round the subject and goes on following him as he moves, and when the drag has been over for the ride pause the Auto shot is back", () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const { canvas, camera, view } = realView();
    const orbit = autoOrbitOf(view);
    run(auto, camera, orbit, 1);
    const look = view.look.clone();
    const before = bearing(camera, look);
    pointer(canvas, "pointerdown", 100, 100);
    pointer(canvas, "pointermove", 100 - DRAG_PX, 100);
    run(auto, camera, orbit, 1);
    const turned = Math.abs(detAtan2(detSin(bearing(camera, view.look) - before), detCos(bearing(camera, view.look) - before)));
    expect(turned, "bearing turned by a drag (rad)").toBeGreaterThan(TURNED_RAD);
    const held = camera.position.clone();
    scene.shift(10);
    run(auto, camera, orbit, 1);
    expect(camera.position.x - held.x, "the camera moved with the subject (m)").toBeGreaterThan(5);
    pointer(canvas, "pointerup", 100 - DRAG_PX, 100);
    run(auto, camera, orbit, RIDE_PAUSE + 2);
    expect(view.rideHeld(true, DT), "the player no longer holds the view").toBe(false);
  });

  it("when the right stick is held, then the view turns round the subject, and once released for the ride pause the Auto shot is back", () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const { camera, view, pad } = realView();
    const orbit = autoOrbitOf(view);
    run(auto, camera, orbit, 1);
    const before = bearing(camera, view.look);
    pad.rx = 1;
    run(auto, camera, orbit, 1);
    const turned = Math.abs(detAtan2(detSin(bearing(camera, view.look) - before), detCos(bearing(camera, view.look) - before)));
    expect(turned, "bearing turned by the stick (rad)").toBeGreaterThan(TURNED_RAD);
    expect(view.rideHeld(true, DT), "the stick holds the view").toBe(true);
    pad.rx = 0;
    run(auto, camera, orbit, RIDE_PAUSE + 2);
    expect(view.rideHeld(true, DT), "the player no longer holds the view").toBe(false);
  });

  it("when the wheel turns one notch, then the view is held and the distance changes", () => {
    const scene = sceneOf(parts);
    const auto = autoOver(scene);
    const { canvas, camera, view } = realView();
    const orbit = autoOrbitOf(view);
    run(auto, camera, orbit, 1);
    const before = camera.position.distanceTo(view.look);
    canvas.dispatchEvent(Object.assign(new Event("wheel"), { deltaY: -200 }));
    run(auto, camera, orbit, 1);
    expect(view.rideHeld(true, DT), "the wheel holds the view").toBe(true);
    expect(camera.position.distanceTo(view.look), "distance to the subject (m)").not.toBeCloseTo(before, 0);
  });
});

/** A foot cop 5 m off, a resident driving at 10, a person (the one in a fight) at 20, a patrol car at 30 and the ambulance (car 2) at 40, along +x from where the camera is asked from: nearest first is not the order the world lists them in. */
const STREET: SceneParts = {
  civilians: [{ x: 20, z: 0 }],
  cops: [{ x: 5, z: 0, speed: 0 }],
  cars: [
    { x: 10, z: 0, speed: 5, resident: true },
    { x: 30, z: 0, speed: 5, police: true },
    { x: 40, z: 0, speed: 0, police: true },
  ],
  ambulance: 2,
};
/** Who stands where along it: the kind and the id of each, nearest first. */
const WALK: readonly { kind: SubjectKind; id: number }[] = [
  { kind: SUBJECT.cop, id: 0 },
  { kind: SUBJECT.driver, id: 0 },
  { kind: SUBJECT.civilian, id: 0 },
  { kind: SUBJECT.driver, id: 1 },
  { kind: SUBJECT.driver, id: 2 },
];

/** A subject as `OpenWorldAuto.subject` gives it, as text for a row's message. */
function named(auto: OpenWorldAuto): string {
  return auto.subject === null ? "nobody" : `${auto.subject.kind}:${auto.subject.id}`;
}

describe("given the Auto camera asked for the next and the previous subject on a street of every kind", () => {
  function pressed(dir: 1 | -1, auto: OpenWorldAuto): boolean {
    return auto.cycle(dir, 0, 0);
  }

  it("when E is pressed from nowhere, then the camera goes to the nearest and on outward, to a foot cop, a driver, a person, a patrol car and the ambulance, and round to the first again", () => {
    const scene = sceneOf(STREET);
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    const visited: string[] = [];
    for (let press = 0; press < WALK.length + 1; press++) {
      expect(pressed(1, auto), `press ${press} went somewhere`).toBe(true);
      visited.push(named(auto));
    }
    const expected = [...WALK, WALK[0]!].map((who) => `${who.kind}:${who.id}`);
    expect(visited.join(" "), "who the presses went to").toBe(expected.join(" "));
  });

  it("when E is pressed in a room with the camera sent off to watch, then it goes first to the other player's car, the farthest, and then from the nearest outward; as the car's own view it never goes to him", () => {
    const scene = sceneOf({ ...STREET, cars: [...STREET.cars!, { x: 60, z: 0, speed: 5, peer: "Rook" }] });
    const pinned = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    pinned.begin();
    pinned.withPeers();
    pressed(1, pinned);
    expect(named(pinned), "the first press").toBe(`${SUBJECT.driver}:3`);
    expect(pinned.text()?.title, "his bubble names him").toBe("Rook");
    pressed(1, pinned);
    expect(named(pinned), "the second press").toBe(`${WALK[0]!.kind}:${WALK[0]!.id}`);
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    const visited: string[] = [];
    for (let press = 0; press < WALK.length + 1; press++) {
      pressed(1, auto);
      visited.push(named(auto));
    }
    expect(visited, "Auto on: the walk without him").not.toContain(`${SUBJECT.driver}:3`);
  });

  it("when Q undoes E, then the camera comes back through the same subjects to where it began; and Q from nowhere goes to the farthest", () => {
    const scene = sceneOf(STREET);
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    pressed(1, auto);
    pressed(1, auto);
    pressed(1, auto);
    expect(named(auto), "after three presses on").toBe(`${WALK[2]!.kind}:${WALK[2]!.id}`);
    pressed(-1, auto);
    expect(named(auto), "one press back").toBe(`${WALK[1]!.kind}:${WALK[1]!.id}`);
    pressed(-1, auto);
    expect(named(auto), "two presses back").toBe(`${WALK[0]!.kind}:${WALK[0]!.id}`);
    const fresh = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    fresh.begin();
    pressed(-1, fresh);
    expect(named(fresh), "Q from nowhere").toBe(`${WALK[4]!.kind}:${WALK[4]!.id}`);
  });

  it("when he has lined the people up by a stat, then E starts at whoever has most of it and goes on to whoever has less, the rest after them nearest first; with the stat put away the nearest is next again", () => {
    const scene = sceneOf({ civilians: [{ x: 10, z: 0 }, { x: 20, z: 0 }, { x: 30, z: 0 }, { x: 40, z: 0 }], cops: [{ x: 5, z: 0, speed: 0 }] });
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    pressed(1, auto);
    expect(named(auto), "by distance").toBe(`${SUBJECT.cop}:0`);
    const drunk = [0.2, 0, 0.9, 0.5];
    const levelOf = (resident: number): number => drunk[resident]!;
    const visited = [0, 1, 2, 3].map(() => (auto.cycle(1, 0, 0, levelOf), named(auto)));
    expect(visited.join(" "), "by the stat").toBe([`${SUBJECT.civilian}:2`, `${SUBJECT.civilian}:3`, `${SUBJECT.civilian}:0`, `${SUBJECT.cop}:0`].join(" "));
    auto.cycle(-1, 0, 0, levelOf);
    expect(named(auto), "Q goes back up the line").toBe(`${SUBJECT.civilian}:0`);
    pressed(1, auto);
    expect(named(auto), "by distance again").toBe(`${SUBJECT.cop}:0`);
  });

  it("when a subject on the walk has gone, then the press goes past it", () => {
    const scene = sceneOf(STREET);
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    pressed(1, auto);
    scene.cars[0]!.group.visible = false;
    pressed(1, auto);
    expect(named(auto), "the press after the resident's car drove out of sight").toBe(`${WALK[2]!.kind}:${WALK[2]!.id}`);
  });

  it("when a subject is picked, then the camera stays on it for good, also after he has turned the view round it, until he picks another", () => {
    for (let presses = 1; presses <= WALK.length; presses++) {
      const scene = sceneOf(STREET);
      const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
      auto.begin();
      const camera = new THREE.PerspectiveCamera();
      const orbit = recorded();
      for (let press = 0; press < presses; press++) pressed(1, auto);
      const picked = named(auto);
      run(auto, camera, orbit, MANUAL_HOLD_S + 4);
      expect(named(auto), "long after the pick").toBe(picked);
      orbit.holding = true;
      run(auto, camera, orbit, 1);
      orbit.holding = false;
      run(auto, camera, orbit, MANUAL_HOLD_S + 4);
      expect(named(auto), "long after he turned the view").toBe(picked);
      pressed(1, auto);
      expect(named(auto), "after the next press").not.toBe(picked);
    }
  });

  it("when the person he picked goes where nobody sees her, then the camera stays with her", () => {
    const scene = sceneOf({ civilians: [{ x: 10, z: 0 }, { x: 20, z: 0 }] });
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    pressed(1, auto);
    const picked = named(auto);
    scene.crowd.poses.shown[auto.subject!.id] = 0;
    run(auto, new THREE.PerspectiveCamera(), recorded(), MANUAL_HOLD_S + 4);
    expect(named(auto), "the subject").toBe(picked);
  });

  it("when the driver he picked gets out and goes where nobody sees her, then the camera goes from the car to her and stays with her", () => {
    const scene = sceneOf({ civilians: [{ x: 10, z: 0 }, { x: 20, z: 0 }], cars: [{ x: 1, z: 0, speed: 5, resident: true }] });
    const { shown } = scene.crowd.poses;
    shown[0] = 0;
    let driver = 0;
    const auto = new OpenWorldAuto({ ...scene.world, residentAt: () => driver }, scene.sizes, SEED);
    auto.begin();
    pressed(1, auto);
    expect(named(auto), "control: he picked the car").toBe(`${SUBJECT.driver}:0`);
    const camera = new THREE.PerspectiveCamera();
    run(auto, camera, recorded(), 1);
    driver = -1;
    shown[0] = 1;
    run(auto, camera, recorded(), 1);
    expect(named(auto), "she got out").toBe(`${SUBJECT.civilian}:0`);
    shown[0] = 0;
    run(auto, camera, recorded(), MANUAL_HOLD_S + 4);
    expect(named(auto), "long after she went in").toBe(`${SUBJECT.civilian}:0`);
  });

  it("when somebody is picked by name, then the camera stays on them past the manual hold and a drag still turns round them", () => {
    const scene = sceneOf(STREET);
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    const camera = new THREE.PerspectiveCamera();
    const orbit = recorded();
    auto.watch(0);
    const picked = named(auto);
    run(auto, camera, orbit, MANUAL_HOLD_S + 4);
    expect(named(auto), "the pick long after the manual hold").toBe(picked);
    orbit.holding = true;
    run(auto, camera, orbit, 1);
    expect(orbit.orbited, "frames the drag turned the view round them").toBeGreaterThan(0);
    expect(named(auto), "the pick while the view is turned").toBe(picked);
  });

  it("when there is nobody on the street, then nothing is gone to", () => {
    const scene = sceneOf({});
    const auto = new OpenWorldAuto(scene.world, scene.sizes, SEED);
    auto.begin();
    expect(pressed(1, auto), "E in an empty world").toBe(false);
    expect(pressed(-1, auto), "Q in an empty world").toBe(false);
    expect(auto.subject, "the subject").toBeNull();
  });
});
