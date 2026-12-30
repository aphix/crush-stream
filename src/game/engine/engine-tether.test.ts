import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { setGround } from "../world/ground.ts";
import { RAPIER, WORLD } from "../contact/tether.ts";
import { AIM } from "../present/tether-art.ts";
import { ROPE_JOINED, ROPE_NONE, ROPE_STATE } from "../present/ragdoll-wire.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import type { CrashEngine } from "./engine.ts";
import { bootEngine, element, pressKey, runSeconds, stubBrowser } from "./engine-headless.test-util.ts";
import { TETHER_KEYS } from "./engine-keys.ts";

const FRAME = 1 / FRAME_HZ;
const PLAYER = 0;
const OTHER = 1;
/** The most (m) a decal on the floor (the rings, the pools) can pull the first surface of a shallow ray off the floor mesh's own hit. */
const GROUND_DECAL_M = 1;
/** Where the second car waits (m to the side of the player's), on the fleet disc and off the sight line. */
const ASIDE_M = 40;
/** How close (m) a cable's end is to the point the sight line first touches. */
const HIT_TOLERANCE_M = 0.02;

/** The camera's centre ray as the last frame left it: where it starts, which way it points, and how far it runs to the ground plane (infinity when it never gets there). */
interface Sight {
  eye: THREE.Vector3;
  dir: THREE.Vector3;
  ground: number;
}

describe("given the real engine in the fleet with the player at the wheel of car 0, and the camera's centre ray over the field", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let engine: CrashEngine;
  const tethers = () => engine["world"].tethers;
  const scene = () => engine["scene"] as THREE.Scene;
  const built: THREE.Mesh[] = [];

  /** Two cars at rest and drawn, the player at the wheel, the camera settled, and every drawn matrix current. */
  const stage = (): void => {
    engine["setCarCount"](2);
    engine["fadeScenes"] = false;
    engine["seat"].focus(PLAYER);
    engine["seat"].mode = "drive";
    engine["seat"].view = "first";
    engine["seat"].viewPicked = true;
    place(PLAYER, 0, -10);
    place(OTHER, ASIDE_M, -10);
    engine.autoSlomo = false;
    engine.tether.cut();
    runSeconds(engine, 1);
    scene().updateMatrixWorld(true);
  };
  const sight = (): Sight => {
    const matrix = engine["camera"].matrixWorld;
    const eye = new THREE.Vector3().setFromMatrixPosition(matrix);
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(matrix);
    return { eye, dir, ground: dir.y < -1e-3 ? -eye.y / dir.y : Infinity };
  };
  const along = (s: Sight, metres: number): THREE.Vector3 => s.eye.clone().addScaledVector(s.dir, metres);
  /** A wall `width` m wide and 8 m tall, centred at `centre`, facing back along the sight line, in the scene. */
  const wall = (s: Sight, centre: THREE.Vector3, width: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 8, 0.4), new THREE.MeshBasicMaterial());
    mesh.position.copy(centre);
    mesh.lookAt(centre.clone().sub(s.dir));
    scene().add(mesh);
    built.push(mesh);
    return mesh;
  };
  /** Where the sight line first meets a drawn mesh of `object` (nothing invisible), as the last matrix update left it. */
  const firstHit = (s: Sight, object: THREE.Object3D): THREE.Vector3 => {
    for (const hit of new THREE.Raycaster(s.eye, s.dir).intersectObject(object, true)) {
      let drawn = hit.object instanceof THREE.Mesh;
      for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) drawn &&= o.visible;
      if (drawn) return hit.point;
    }
    return expect.fail("the sight line misses what the row put in its way");
  };
  /** The sandbox's floor, grid, rings, lamp poles and pools hidden (or shown again): what is left in the scene is the row's own. */
  const studio = (shown: boolean): void => {
    for (const part of engine["studio"]) part.visible = shown;
    for (const pole of engine["poles"]) pole.group.visible = shown;
    engine["lampLights"].pools.visible = shown;
  };
  const press = (code: string): void => {
    scene().updateMatrixWorld(true);
    pressKey(engine, code);
    engine["keys"].delete(code);
    engine.advance(FRAME, { frameDt: FRAME });
    scene().updateMatrixWorld(true);
  };
  /** The hook's fire, taken at the next frame. */
  const fire = (): void => {
    scene().updateMatrixWorld(true);
    engine.tether.fire();
    engine.advance(FRAME, { frameDt: FRAME });
    scene().updateMatrixWorld(true);
  };
  const endPoint = (end: number): THREE.Vector3 => {
    const point = new THREE.Vector3();
    expect(tethers().anchor(0, end, engine["live"](), point), "the cable's end has a car").toBeTruthy();
    return point;
  };
  /** A car at (x, z) at rest, drawn. */
  const place = (car: number, x: number, z: number): void => {
    engine["live"]()[car]!.spawnFacing(x, z, 0, 0);
    engine["live"]()[car]!.group.visible = true;
  };
  /** How far (m) along the sight line the rows put their things: to the ground plane, but no farther than 60 m. */
  const reach = (s: Sight): number => Math.min(s.ground, 60);
  /** A spot `fraction` of the way along `reach`. */
  const overGround = (s: Sight, fraction: number): THREE.Vector3 => along(s, fraction * reach(s));
  /** Where the sight line crosses a car's body height (0.7 m), or 25 m out when it runs level above it. */
  const bodySpot = (s: Sight): THREE.Vector3 => along(s, s.dir.y < -1e-3 ? Math.min(25, (s.eye.y - 0.7) / -s.dir.y) : 25);

  beforeAll(async () => {
    stubBrowser();
    const events = new EventTarget();
    const canvas = Object.assign(element(), {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
      setPointerCapture() {},
      releasePointerCapture() {},
    });
    engine = await bootEngine({ pacer: true, canvas });
    await engine["ragdolls"].preload();
    Object.assign(engine.tether["host"], {
      offered: () => true,
      afoot: () => true,
      playerCar: () => (engine["view"].flying ? -1 : engine["seat"].carIndex),
      chase: () => !engine["view"].flying && engine["seat"].mode !== "global" && engine["seat"].view !== "first",
    });
  });
  afterAll(() => {
    for (const mesh of built) {
      scene().remove(mesh);
      mesh.geometry.dispose();
    }
    engine.dispose();
    setGround(null);
  });

  // mutation: sed -i 's/^    if (ready) this.followSight();/    void ready;/' src/game/engine/engine-tether.ts
  it("when the camera turns at 1.5 rad/s, then the ring stands at the middle of the view in every frame, though what it is on is asked ten times a second", () => {
    const eye = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
    eye.position.set(0, 3, 0);
    const { host } = engine.tether as unknown as { host: { camera: THREE.PerspectiveCamera } };
    const kept = host.camera;
    host.camera = eye;
    let [off, asked] = [0, 0];
    const aim = vi.spyOn(engine.tether as unknown as { aim(): void }, "aim");
    try {
      for (let frame = 0; frame < FRAME_HZ / 2; frame++) {
        eye.rotation.set(0, (1.5 * frame) / FRAME_HZ, 0);
        engine.tether.frame(FRAME);
        off = Math.max(off, Math.abs(engine.tether.art["reticle"].position.clone().project(eye).x));
      }
      asked = aim.mock.calls.length;
    } finally {
      host.camera = kept;
      aim.mockRestore();
    }
    expect(off, "the furthest it was from the middle (1: the view's edge)").toBeLessThan(0.002);
    expect(asked, "times the city was asked in half a second").toBeLessThanOrEqual(6);
  });

  it("when fire is pressed with a car's body under the ray, then the cable hooks the car at the first point the ray touches it", () => {
    stage();
    const s = sight();
    expect(reach(s) > 8, `the sight line (eye ${s.eye.toArray().map((v) => v.toFixed(1))}, dir ${s.dir.toArray().map((v) => v.toFixed(2))}) meets the ground ${s.ground.toFixed(1)} m out: no room for a car`).toBeTruthy();
    const spot = bodySpot(s);
    place(OTHER, spot.x, spot.z);
    scene().updateMatrixWorld(true);
    const expected = firstHit(s, engine["live"]()[OTHER]!.group);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is on the car").toBe(OTHER);
    expect(tethers().endCar(0, 1), "the second end is the player's car").toBe(PLAYER);
    expect(endPoint(0).distanceTo(expected) < HIT_TOLERANCE_M, `hooked ${endPoint(0).distanceTo(expected).toFixed(3)} m from the ray's first hit`).toBeTruthy();
    expect(endPoint(0).distanceTo(engine["live"]()[OTHER]!.group.position) > 0.3, "the hook is on the body, not at its centre").toBeTruthy();
  });

  it("when a wall stands in front of a car in the ray, then the cable hooks the wall's face at the world point, not the car behind", () => {
    stage();
    const s = sight();
    const spot = overGround(s, 0.9);
    place(OTHER, spot.x, spot.z);
    const front = wall(s, along(s, 0.6 * reach(s)), 8);
    scene().updateMatrixWorld(true);
    const expected = firstHit(s, front);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is a world point").toBe(WORLD);
    expect(endPoint(0).distanceTo(expected) < HIT_TOLERANCE_M, `hooked ${endPoint(0).distanceTo(expected).toFixed(3)} m from the wall's face`).toBeTruthy();
    scene().remove(front);
  });

  it("when nothing but the ground is in the ray, then the cable hooks the ground at the first point the ray touches it", () => {
    stage();
    const s = sight();
    const onGround = firstHit(s, engine["stage"].ground);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is a world point").toBe(WORLD);
    expect(endPoint(0).distanceTo(onGround) < GROUND_DECAL_M, `hooked ${endPoint(0).distanceTo(onGround).toFixed(3)} m from the floor's own hit`).toBeTruthy();
    expect(Math.abs(endPoint(0).y) < 0.1, `hooked ${endPoint(0).y.toFixed(3)} m above the ground`).toBeTruthy();
    expect(new THREE.Ray(s.eye, s.dir).distanceToPoint(endPoint(0)) < HIT_TOLERANCE_M, "the hook is on the sight line").toBeTruthy();
  });

  it("when the ray passes a car's corner without touching it, then the cable hooks the wall behind, not the car", () => {
    stage();
    const s = sight();
    const side = new THREE.Vector3(-s.dir.z, 0, s.dir.x).normalize();
    const nearSpot = overGround(s, 0.5).addScaledVector(side, 2.4);
    place(OTHER, nearSpot.x, nearSpot.z);
    const behind = wall(s, along(s, 0.8 * reach(s)), 30);
    scene().updateMatrixWorld(true);
    expect(new THREE.Raycaster(s.eye, s.dir).intersectObject(engine["live"]()[OTHER]!.group, true).length, "the ray touches the car: the row's geometry is off").toBe(0);
    const expected = firstHit(s, behind);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is a world point: the wall's").toBe(WORLD);
    expect(endPoint(0).distanceTo(expected) < HIT_TOLERANCE_M, `hooked ${endPoint(0).distanceTo(expected).toFixed(3)} m from the wall behind the car`).toBeTruthy();
    scene().remove(behind);
  });

  it("when the first surface is beyond 80 m, then the reticle reads out of reach and fire makes no cable", () => {
    stage();
    studio(false);
    const s = sight();
    const far = wall(s, along(s, 110), 60);
    scene().updateMatrixWorld(true);
    fire();
    studio(true);
    scene().remove(far);
    expect(engine.tether.hud()?.aim, "the reticle's state").toBe(AIM.far);
    expect(tethers().count, "cables out").toBe(0);
  });

  it("when the ray touches nothing, then the reticle reads nothing and fire makes no cable", () => {
    stage();
    studio(false);
    fire();
    studio(true);
    expect(engine.tether.hud()?.aim, "the reticle's state").toBe(AIM.none);
    expect(tethers().count, "cables out").toBe(0);
  });

  it("when fire is pressed again at something else, then the player's end moves there and the cable runs from the first target to it", () => {
    stage();
    const s = sight();
    const spot = bodySpot(s);
    place(OTHER, spot.x, spot.z);
    fire();
    place(OTHER, ASIDE_M, -10);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end stays on the target").toBe(OTHER);
    expect(tethers().endCar(0, 1), "the second end is a world point").toBe(WORLD);
  });

  it("when a cable is out and the cut key is pressed, then no cable is left", () => {
    stage();
    fire();
    expect(tethers().count, "cables out before the cut").toBe(1);
    press(TETHER_KEYS.cut);
    expect(tethers().count, "cables out after the cut").toBe(0);
  });

  it("when the retract key is held, then the cables reel, and when it is let go, they stop", () => {
    stage();
    fire();
    engine["keys"].add(TETHER_KEYS.retract);
    engine.advance(FRAME, { frameDt: FRAME });
    expect(tethers().reeling, "reeling while held").toBe(true);
    engine["keys"].delete(TETHER_KEYS.retract);
    engine.advance(FRAME, { frameDt: FRAME });
    expect(tethers().reeling, "reeling after the release").toBe(false);
  });

  it("when fire is pressed with a dummy under the ray, then the cable is a rope tied to him in the dummies' world, the drawn cable ends on him, and the cut key unties it", () => {
    stage();
    const s = sight();
    const spot = along(s, 0.5 * reach(s));
    const ragdolls = engine["ragdolls"];
    ragdolls.place(spot, new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), 30, 0);
    engine.advance(FRAME, { frameDt: FRAME });
    scene().updateMatrixWorld(true);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is a thing of the dummies' world").toBe(RAPIER);
    runSeconds(engine, 0.5);
    expect(ragdolls.ropeReport.floats[ROPE_STATE], "the rope's state in the dummies' world").toBe(ROPE_JOINED);
    const torso = new THREE.Vector3();
    expect(ragdolls.torso(0, torso, null), "he is still out").toBeTruthy();
    expect(endPoint(0).distanceTo(torso) < 1.5, `the drawn cable ends ${endPoint(0).distanceTo(torso).toFixed(2)} m from his torso`).toBeTruthy();
    press(TETHER_KEYS.cut);
    runSeconds(engine, 0.2);
    expect(ragdolls.ropeReport.floats[ROPE_STATE], "the rope's state after the cut").toBe(ROPE_NONE);
  });

  it("when the camera is a chase camera, then the reticle is 38 % from the top and the cable hooks the ground farther out than the middle of the view looks", () => {
    stage();
    engine["seat"].view = "third";
    runSeconds(engine, 1);
    scene().updateMatrixWorld(true);
    const s = sight();
    expect(Number.isFinite(s.ground), "the chase camera's middle looks at the ground").toBeTruthy();
    fire();
    expect(engine.tether.hud()?.sight, "the reticle's height").toBe(0.38);
    expect(tethers().count, "cables out").toBe(1);
    expect(endPoint(0).distanceTo(s.eye) > 1.5 * s.ground, `hooked ${endPoint(0).distanceTo(s.eye).toFixed(1)} m out; the middle of the view meets the ground at ${s.ground.toFixed(1)} m`).toBeTruthy();
    engine["seat"].view = "first";
    runSeconds(engine, 0.3);
    expect(engine.tether.hud()?.sight, "the reticle's height in first person").toBe(0.5);
  });

  /** The free camera flying over the same two cars: no car of the player's. */
  const stageFree = (): void => {
    stage();
    engine["seat"].mode = "follow";
    engine["view"].enterFree();
    runSeconds(engine, 0.3);
    scene().updateMatrixWorld(true);
    expect(engine["view"].flying, "the free camera is flying").toBe(true);
  };

  it("when the free camera fires at one car, then no cable is made yet and the object is held; fired at a second car, a cable ties the two", () => {
    stageFree();
    const s = sight();
    const spot = bodySpot(s);
    place(PLAYER, spot.x, spot.z);
    fire();
    expect(tethers().count, "cables out after the first fire").toBe(0);
    expect(engine.tether.hud()?.pending, "the second fire is awaited").toBe(true);
    expect(engine.tether.hud()?.free, "the HUD knows there is no player's car").toBe(true);
    place(PLAYER, ASIDE_M, -10);
    place(OTHER, spot.x, spot.z);
    fire();
    expect(tethers().count, "cables out after the second fire").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is the first car").toBe(PLAYER);
    expect(tethers().endCar(0, 1), "the second end is the second car").toBe(OTHER);
  });

  it("when the free camera fires at a wall and then at a car, then the cable runs from the wall's world point to the car", () => {
    stageFree();
    const s = sight();
    const front = wall(s, along(s, 0.6 * reach(s)), 8);
    scene().updateMatrixWorld(true);
    fire();
    scene().remove(front);
    const spot = bodySpot(s);
    place(OTHER, spot.x, spot.z);
    fire();
    expect(tethers().count, "cables out").toBe(1);
    expect(tethers().endCar(0, 0), "the first end is the wall's world point").toBe(WORLD);
    expect(tethers().endCar(0, 1), "the second end is the car").toBe(OTHER);
  });

  it("when the free camera fires twice at the same car, then the second fire makes no cable", () => {
    stageFree();
    const s = sight();
    const spot = bodySpot(s);
    place(OTHER, spot.x, spot.z);
    fire();
    fire();
    expect(tethers().count, "cables out").toBe(0);
  });

  it("when the free camera's second object is beyond 80 m of it, then no cable is made, the reach counting from the camera", () => {
    stageFree();
    studio(false);
    const s = sight();
    const near = wall(s, along(s, 20), 30);
    scene().updateMatrixWorld(true);
    fire();
    scene().remove(near);
    const far = wall(s, along(s, 120), 60);
    scene().updateMatrixWorld(true);
    fire();
    studio(true);
    scene().remove(far);
    expect(tethers().count, "cables out").toBe(0);
    expect(engine.tether.hud()?.aim, "the reticle's state").toBe(AIM.far);
  });
});
