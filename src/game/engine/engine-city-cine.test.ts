import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { beginImpact, easeTimeScale, laterImpact, phaseClock, SLOMO_HOLD } from "../match/phase.ts";
import { CrashCam } from "../present/engine-cine.ts";
import { nearMetal } from "../present/lens-metal.ts";
import { type Sight, withCars } from "../present/spectate-cam.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { blankPad } from "../vehicle/gamepad.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { CityCine } from "./engine-city-cine.ts";
import { stubBrowser } from "./engine-headless.test-util.ts";

const DT = 1 / FRAME_HZ;
const LENS_DEG = 50;
const OWN_EYE = new THREE.Vector3(0, 3, -12);
const OPEN: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [] };
const BODY = 2;

stubBrowser();
const page = new EventTarget();
Object.assign(globalThis, { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page) });

function carAt(x: number, z: number): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, new THREE.Scene());
  car.group.position.set(x, 0, z);
  car.refreshBasis();
  return car;
}

/** The city's cinematic on the real clock, crash cam and cars, in an open field: the player's car 0 has crashed into car 1 at the origin; car 2 stands far off. */
class Stage {
  readonly cars = [carAt(0, 0), carAt(0, 5), carAt(0, -200)];
  readonly clock = phaseClock();
  readonly pad = blankPad();
  readonly camera = new THREE.PerspectiveCamera(LENS_DEG, 16 / 9, 0.1, 400);
  readonly crash = new CrashCam(false);
  /** Where the thrown driver lies. */
  readonly body = new THREE.Vector3(0, 0.3, 14);
  readonly cine: CityCine;
  alone = true;
  offered = true;
  now = 100;
  rides = 0;
  slowest = 1;

  constructor() {
    const { cars, clock, pad, camera, crash, body } = this;
    const sight = (): Sight => withCars(OPEN, cars);
    this.camera.position.copy(OWN_EYE);
    this.cine = new CityCine({
      cars: () => cars,
      clock,
      pad,
      camera,
      cine: {
        crash,
        get cutting() {
          return crash.cutting;
        },
        get holding() {
          return crash.holding;
        },
        beginCrashCam: (contact, normal, at, hold) => crash.begin(contact, normal, at, hold),
        recutCrashCam: (contact, normal, at, hold) => crash.recut(contact, normal, at, hold),
        direct: (view, dt, allowed) => crash.direct(view, dt, allowed),
      },
      ragdolls: {
        leaveRide: () => void this.rides++,
        spawnOf: () => 1,
        dollMotion: (slot, out) => {
          Object.assign(out, { x: body.x, y: body.y, z: body.z, vx: 0, vy: 0, vz: 0 });
          return slot === BODY;
        },
      },
      now: () => this.now,
      offered: () => this.offered,
      car: () => 0,
      alone: () => this.alone,
      firstCrash: (contact, normal) => {
        beginImpact(clock, true);
        crash.begin(contact, normal, sight(), clock.hold);
      },
      laterCrash: (contact, normal) => {
        laterImpact(clock, SLOMO_HOLD);
        crash.recut(contact, normal, sight(), clock.hold - clock.wallSinceImpact);
      },
      crashSight: sight,
      thrownFrom: () => BODY,
      solids: sight,
      isSomebodyNear: () => false,
      lens: () => LENS_DEG,
    });
    this.run(0.1);
  }

  /** `seconds` of frames; `each` sees every one after it was drawn. */
  run(seconds: number, each: () => void = () => {}): void {
    for (let frame = 0; frame < Math.round(seconds * FRAME_HZ); frame++) {
      this.now += DT;
      easeTimeScale(this.clock, DT);
      this.slowest = Math.min(this.slowest, this.clock.timeScale);
      this.crash.cars = this.cars;
      this.pad.pressed = 0;
      this.cine.aim();
      each();
    }
  }

  /** Cars 0 and `other` meet at (x, z), closing at `closing` m/s. */
  meet(x: number, z: number, other = 1, closing = 60): void {
    this.cine.hit(0, other, { impulse: closing, contact: new THREE.Vector3(x, 0.5, z), normal: new THREE.Vector3(0, 0, 1) });
  }

  get isOwnView(): boolean {
    return this.camera.position.distanceTo(OWN_EYE) < 1e-6;
  }
}

let stage = new Stage();
afterEach(() => {
  stage.cine.stop(false);
  stage = new Stage();
});

describe("given the player's car in the open world, nobody else in the room", () => {
  // mutation: sed -i 's/^    clock.phase = "approach";/    clock.phase = "aftermath";/' src/game/engine/engine-city-cine.ts
  it("when it crashes hard, then time slows and the camera cuts to the crash, then both are his again, and the next crash does the same", () => {
    for (const crash of ["the first crash", "the next crash"]) {
      let cuts = 0;
      stage.slowest = 1;
      stage.meet(0, 2.5);
      stage.run(8, () => (cuts += stage.isOwnView ? 0 : 1));
      expect(stage.slowest, `${crash}: the slowest time ran`).toBeLessThan(0.05);
      expect(cuts, `${crash}: frames on the crash`).toBeGreaterThan(100);
      expect(stage.cine.on, `${crash}: over`).toBe(false);
      expect(stage.clock.phase, `${crash}: the clock after it`).toBe("approach");
      expect(stage.clock.wallSinceImpact, `${crash}: seconds since a crash`).toBe(0);
      expect(stage.clock.timeScale, `${crash}: time after it`).toBe(1);
      expect(stage.isOwnView, `${crash}: his own view back`).toBe(true);
      expect(stage.rides, `${crash}: the camera eased back`).toBeGreaterThan(0);
      stage.run(6);
    }
  });

  // mutation: sed -i 's/ || !host.offered()) {/) {/; s/this.watchNext(host.offered() ? host.car() : -1);/this.watchNext(host.car());/' src/game/engine/engine-city-cine.ts
  it("when it crashes as hard with the slow motion setting off, then time and the camera stay as they are", () => {
    stage.offered = false;
    stage.run(0.1);
    stage.meet(0, 2.5);
    stage.run(2);
    expect(stage.slowest, "the slowest time ran").toBe(1);
    expect(stage.isOwnView, "his own view").toBe(true);
    stage.offered = true;
    stage.run(0.1);
    stage.meet(0, 2.5);
    stage.run(2);
    expect(stage.cine.on, "control: with the setting on it plays").toBe(true);
  });

  // mutation: sed -i 's/(hit.impulse \* other) \/ (other + cars\[this.car\]!.deform.totalMass)/60/' src/game/engine/engine-city-cine.ts
  it("when it touches another car at parking pace, then nothing happens", () => {
    stage.meet(0, 2.5, 1, 3);
    stage.run(0.5);
    expect(stage.cine.on, "a cinematic").toBe(false);
    stage.meet(0, 2.5);
    stage.run(0.5);
    expect(stage.cine.on, "control: the hard crash plays").toBe(true);
  });
});

describe("given another player in the room", () => {
  // mutation: sed -i 's/^    this.slows = host.alone();/    this.slows = true;/; s/^    if (this.slows \&\& !host.alone()) this.letTimeGo(true);//' src/game/engine/engine-city-cine.ts
  it("when the player's car crashes and its driver is thrown, then the cuts play and time never slows", () => {
    stage.alone = false;
    let placed = 0;
    stage.meet(0, 2.5);
    stage.cine.threw(0);
    stage.run(8, () => (placed += stage.isOwnView ? 0 : 1));
    expect(placed, "frames the cinematic had the camera").toBeGreaterThan(100);
    expect(stage.slowest, "the slowest time ran").toBe(1);
    expect(stage.clock.phase, "the clock, which the room follows").toBe("approach");
  });

  // mutation: sed -i 's/^    if (this.slows \&\& !host.alone()) this.letTimeGo(true);//' src/game/engine/engine-city-cine.ts
  it("when he comes in during the slow motion, then time is at its own pace on that frame and the cuts go on", () => {
    stage.meet(0, 2.5);
    stage.run(1);
    expect(stage.clock.timeScale, "control: slow").toBeLessThan(0.05);
    stage.alone = false;
    stage.run(DT);
    expect(stage.clock.timeScale, "time as he comes in").toBe(1);
    stage.run(0.5);
    expect(stage.clock.timeScale, "time after that").toBe(1);
    expect(stage.cine.on, "the cinematic").toBe(true);
  });
});

describe("given the crash cinematic on screen, the player's gas and steering held since before the crash", () => {
  const cases = [
    { it: "when he presses a key, then the camera and time are his on the next frame", key: true, button: 0, lx: 0.6, ends: true },
    { it: "when he presses a pad button, then the camera and time are his on the next frame", key: false, button: 1, lx: 0.6, ends: true },
    { it: "when he pushes the stick the other way, then the camera and time are his on the next frame", key: false, button: 0, lx: -0.6, ends: true },
    { it: "when he only lets the stick go, then the cinematic goes on", key: false, button: 0, lx: 0, ends: false },
    { it: "when he only holds on, then the cinematic goes on", key: false, button: 0, lx: 0.6, ends: false },
  ] as const;

  // mutation: sed -i 's/^    if (this.input.touched()) {/    if (this.input.touched() \&\& dt < 0) {/' src/game/engine/engine-city-cine.ts
  for (const testCase of cases) {
    it(testCase.it, () => {
      Object.assign(stage.pad, { lx: 0.6, rt: 1 });
      stage.meet(0, 2.5);
      stage.run(1);
      expect(stage.isOwnView, "control: on the crash").toBe(false);
      if (testCase.key) page.dispatchEvent(Object.assign(new Event("keydown"), { repeat: false }));
      stage.pad.lx = testCase.lx;
      stage.now += DT;
      stage.pad.pressed = testCase.button;
      stage.cine.aim();
      expect(stage.cine.on, "the cinematic").toBe(!testCase.ends);
      expect(stage.isOwnView, "his own view").toBe(testCase.ends);
      expect(stage.clock.targetScale === 1, "time goes to its own pace").toBe(testCase.ends);
    });
  }

  // mutation: sed -i 's/if (!("repeat" in e \&\& e.repeat === true)) this.pressed = true;/this.pressed = true;/' src/game/engine/any-input.ts
  it("when a key he has held since before the crash repeats, then the cinematic goes on", () => {
    stage.meet(0, 2.5);
    stage.run(1);
    page.dispatchEvent(Object.assign(new Event("keydown"), { repeat: true }));
    stage.run(0.1);
    expect(stage.cine.on, "after the repeat").toBe(true);
    page.dispatchEvent(Object.assign(new Event("keydown"), { repeat: false }));
    stage.run(0.1);
    expect(stage.cine.on, "control: after a new press").toBe(false);
  });
});

/** The seconds from now to the first frame with the eye within 8 m of the thrown driver, Infinity when there is none within `limit`. */
function cutToBodyAfter(limit: number): number {
  const from = stage.now;
  let cut = Infinity;
  stage.run(limit, () => {
    if (cut === Infinity && !stage.isOwnView && stage.camera.position.distanceTo(stage.body) < 8 && stage.clock.targetScale === 1) cut = stage.now - from;
  });
  return cut;
}

describe("given a driver thrown out in the crash, lying 14 m on", () => {
  // mutation: sed -i 's/^const THROW_CUT = 0.618;/const THROW_CUT = 1.5;/' src/game/engine/engine-city-cine.ts
  it("when 0.618 s have passed since the throw, then the camera cuts near him and time runs at its own pace", () => {
    stage.meet(0, 2.5);
    stage.run(0.5);
    stage.cine.threw(0);
    const cut = cutToBodyAfter(2);
    expect(cut, "seconds from the throw to the cut").toBeGreaterThan(0.6);
    expect(cut, "seconds from the throw to the cut").toBeLessThan(0.68);
    expect(stage.clock.timeScale, "time on him").toBe(1);
  });

  // mutation: sed -i 's/detAtan2(this.at.x - from.group.position.x, this.at.z - from.group.position.z)/detAtan2(from.group.position.x - this.at.x, from.group.position.z - this.at.z)/' src/game/engine/thrown-film.ts
  it("when a car comes at him from the side, then it is behind him in the picture", () => {
    const comer = stage.cars[2]!;
    comer.group.position.set(-40, 0, 14);
    comer.velocity.set(15, 0, 0);
    stage.meet(0, 2.5);
    stage.cine.threw(0);
    stage.run(1);
    const toBody = stage.body.clone().sub(stage.camera.position).setY(0);
    const toComer = comer.group.position.clone().sub(stage.camera.position).setY(0);
    expect(toBody.length(), "metres from the eye to him").toBeLessThan(8);
    expect(toComer.length(), "the comer is farther off than he is (m)").toBeGreaterThan(toBody.length());
    expect(toBody.angleTo(toComer), "the angle between them as the eye sees them (rad)").toBeLessThan(0.5);
  });

  // mutation: sed -i 's/^const LATER_WITHIN = 25;/const LATER_WITHIN = 2500;/' src/game/engine/engine-city-cine.ts
  it("when a car then crashes 60 m off, then the camera stays on him, and when one crashes 10 m from him, then it cuts to that", () => {
    stage.meet(0, 2.5);
    stage.cine.threw(0);
    stage.run(1.5);
    stage.meet(0, 74, 2);
    stage.run(0.5);
    expect(stage.camera.position.distanceTo(stage.body), "metres from him after the far crash").toBeLessThan(8);
    expect(stage.clock.targetScale, "time after the far crash").toBe(1);
    stage.meet(0, 24, 2);
    stage.run(0.5);
    expect(stage.clock.targetScale, "time after the near crash").toBeLessThan(0.05);
    expect(stage.crash.hit.z, "the crash on screen (z, m)").toBeCloseTo(24, 1);
  });
});

/** Frames the cinematic had the camera, and those of them with its eye in a car's metal, over `seconds` in which car 2 is where `drive` puts it. */
function lensOver(seconds: number, drive: (car: DeformableCar) => void): { placed: number; inMetal: number } {
  let placed = 0;
  let inMetal = 0;
  stage.run(seconds, () => {
    if (!stage.isOwnView) {
      placed++;
      if (nearMetal(stage.cars, stage.camera.position)) inMetal++;
    }
    drive(stage.cars[2]!);
  });
  return { placed, inMetal };
}

describe("given the cinematic on screen and a car sliding into its lens", () => {
  /** Car 2 rolls at the eye at 6 m/s from where it stands, and never turns away. */
  const chaseEye = (car: DeformableCar): void => {
    const way = stage.camera.position.clone().sub(car.group.position).setY(0);
    if (way.length() > 0.1) car.group.position.addScaledVector(way.normalize(), 6 * DT);
  };

  // mutation: sed -i 's/^    if (!nearMetal(this.cars, _eye) .*return false;/    return false;/' src/game/present/engine-cine.ts
  it("when it is a crash cut, then no frame has the eye within half a meter of the car", () => {
    stage.meet(0, 2.5);
    stage.run(0.5);
    stage.cars[2]!.group.position.copy(stage.camera.position).setY(0).multiplyScalar(1.8);
    const { placed, inMetal } = lensOver(4, chaseEye);
    expect(placed, "frames on the crash").toBeGreaterThan(60);
    expect(inMetal, "frames in the metal").toBe(0);
  });

  // mutation: sed -i 's/ \&\& !this.isBehindBody(_eye, fov)) return false;/) return false;/' src/game/present/engine-cine.ts
  it("when somebody flung about comes a meter before the lens of a crash cut, then that cut is over at once", () => {
    stage.meet(0, 2.5);
    stage.run(0.5);
    const first = stage.camera.position.clone();
    const him = stage.camera.getWorldDirection(new THREE.Vector3()).add(first);
    stage.crash.bodies = {
      torso: (slot, at) => {
        at.copy(him);
        return slot === 3;
      },
    };
    stage.run(DT);
    expect(stage.camera.position.distanceTo(first), "metres to the next eye").toBeGreaterThan(2);
  });

  // mutation: sed -i 's/^      this.camT = at;/      void at;/; s/^      return true;$/      return false;/' src/game/present/engine-cine.ts
  it("when a car is in the eye of the first crash cut, then the next cut is on screen that same frame, not his own view", () => {
    stage.meet(0, 2.5);
    stage.run(0.5);
    const first = stage.camera.position.clone();
    stage.cars[2]!.group.position.copy(first).setY(0);
    stage.run(DT);
    expect(stage.isOwnView, "his own view").toBe(false);
    expect(stage.camera.position.distanceTo(first), "metres to the next eye").toBeGreaterThan(2);
  });

  // mutation: sed -i 's/^    if (!nearMetal(cars, camera.position)) return true;/    return true;/' src/game/engine/thrown-film.ts
  it("when it is a shot of the thrown driver, then no frame has the eye within half a meter of the car", () => {
    stage.meet(0, 2.5);
    stage.cine.threw(0);
    stage.run(1);
    const beyond = stage.camera.position.clone().sub(stage.body).setY(0).normalize();
    stage.cars[2]!.group.position.copy(stage.camera.position).setY(0).addScaledVector(beyond, 6);
    const { placed, inMetal } = lensOver(5, chaseEye);
    expect(placed, "frames on him").toBeGreaterThan(60);
    expect(inMetal, "frames in the metal").toBe(0);
  });
});
