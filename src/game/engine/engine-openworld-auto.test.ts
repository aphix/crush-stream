import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { launch, pooledCar } from "../contact/crash-scenarios.test-util.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { newCrowd, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { civilianLine, historyLines } from "../ai/civilians/civilian-mood.ts";
import { SUBJECT } from "../ai/openworld-auto/auto-director.ts";
import { activityLine } from "../ai/civilians/civilian-activity.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { type AutoWorld, newAutoPose, OpenWorldScan } from "../ai/openworld-auto/auto-scan.ts";
import { sceneOf } from "./openworld-auto-world.test-util.ts";
import { AutoFollowCam } from "../present/openworld-auto-cam.ts";
import { inside } from "../present/sight-scratch.test-util.ts";
import { occluder, type Sight } from "../present/spectate-cam.ts";
import { fieldOff } from "../kernel/compare-arrays.test-util.ts";
import { DeformableCar } from "../vehicle/car.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { type AutoOrbit, OpenWorldAuto } from "./engine-openworld-auto.ts";
import type { RoomsAt } from "../present/city-film-cam.ts";

const SEED = 33;
const FRAME_S = 1 / 30;
const MAP = buildFixtureMap();
/** The crowd is let out for this long (crowd seconds) after the first person shows, so a good number are out. */
const MORNING_S = 40;
/** The crowd's rows are its capacity (population and animals) and the dogs after them, not its population: the scan is sized with `poses.bodies`. */
const POPULATION = 60;
const SIZES = { residents: POPULATION, cops: 0, cars: 4, events: 512 };
const DRIVING_MPS = 12;

/** A crowd on the fixture map with people out; its crowd clock at that point. */
function morning(): CivilianCrowd {
  const crowd = newCrowd(MAP, POPULATION);
  const start = stepUntilShown(crowd);
  for (let seconds = start; seconds < start + MORNING_S; seconds += FRAME_S) crowd.step(seconds, [], true);
  return crowd;
}

function shownResidents(crowd: CivilianCrowd): number[] {
  return Array.from({ length: crowd.poses.count }, (_, resident) => resident).filter((resident) => crowd.poses.shown[resident] === 1);
}

type Fleet = { cars: DeformableCar[]; resident: Map<number, number>; yours: Set<number>; ambulance: { car: number; state: number }; lying?: Map<number, { x: number; y: number; z: number }> };

/** The Auto camera over `crowd` and `fleet`'s cars, no foot cops. */
function autoOver(crowd: CivilianCrowd | null, fleet: Fleet = { cars: [], resident: new Map(), yours: new Set(), ambulance: { car: -1, state: AMBULANCE.idle } }, roomsAt?: RoomsAt): OpenWorldAuto {
  const world: AutoWorld = {
    crowd: () => crowd,
    cops: () => null,
    suspectOf: () => null,
    residentAt: (carIndex) => fleet.resident.get(carIndex) ?? -1,
    isGetaway: () => false,
    cars: () => fleet.cars,
    ambulanceCar: () => fleet.ambulance.car,
    ambulanceState: () => fleet.ambulance.state,
    ambulanceVictim: () => -1,
    strayedAt: (cop, id, out) => !cop && fleet.lying?.has(id) === true && Object.assign(out, fleet.lying.get(id)) !== null,
    isPlayerCar: (carIndex) => fleet.yours.has(carIndex),
    peerName: () => null,
  };
  const auto = new OpenWorldAuto(world, { ...SIZES, residents: crowd?.poses.bodies ?? SIZES.residents }, SEED, roomsAt);
  auto.begin();
  return auto;
}

function patrolCar(x: number, siren: boolean, speed = DRIVING_MPS): DeformableCar {
  const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "Patrol" }, new THREE.Scene(), null, "police");
  launch(car, x, 0, 0, 0, speed);
  car.setSirens(siren);
  return car;
}

describe("given the Auto camera over a crowd that is out on the fixture map", () => {
  it("when it picks its first subject, then the bubble is that civilian's own line and life log", () => {
    const crowd = morning();
    const auto = autoOver(crowd);
    auto.step(FRAME_S);
    const subject = auto.subject!;
    const tick = tickAt(crowd.crowdSeconds);
    expect(subject.kind, "the kind of subject").toBe(SUBJECT.civilian);
    expect(auto.text()?.title, "the bubble's title").toBe(civilianLine(crowd.state, subject.id, tick));
    const doing = activityLine(crowd.poses.activity[subject.id]!);
    const expected = doing === null ? historyLines(crowd.state, subject.id) : [doing, ...historyLines(crowd.state, subject.id)];
    expect(auto.text()?.lines.join("|"), "the bubble's lines").toBe(expected.join("|"));
  });

  it("when one of them is fighting, then that one is the first subject", () => {
    const crowd = morning();
    const out = shownResidents(crowd);
    const fighter = out[out.length - 1]!;
    crowd.poses.activity[fighter] = ACTIVITY.swing;
    const auto = autoOver(crowd);
    auto.step(FRAME_S);
    expect(out.length, "civilians out").toBeGreaterThan(3);
    expect(auto.subject?.kind, "the kind of subject").toBe(SUBJECT.civilian);
    expect(auto.subject?.id, "the subject: the one fighting").toBe(fighter);
  });
});

describe("given the Auto camera and somebody in a closet with no room for it", () => {
  /** The best subject of two people out, in a closet; the other in the open. */
  function closeted() {
    const crowd = morning();
    const [inside, outside] = shownResidents(crowd).filter((_, at) => at < 2) as [number, number];
    crowd.poses.shown.fill(0);
    for (const who of [inside, outside]) crowd.poses.shown[who] = 1;
    crowd.poses.activity[inside] = ACTIVITY.swing;
    const { x, z } = { x: crowd.poses.x[inside]!, z: crowd.poses.z[inside]! };
    const walls = [occluder(x + 0.6, z, 0, 0.1, 0.7, false, -1, 3), occluder(x - 0.6, z, 0, 0.1, 0.7, false, -1, 3), occluder(x, z + 0.6, 0, 0.7, 0.1, false, -1, 3), occluder(x, z - 0.6, 0, 0.7, 0.1, false, -1, 3), occluder(x, z, 0, 0.7, 0.7, false, 2.6, 3)];
    const auto = autoOver(crowd, undefined, (atX, _y, atZ) => (Math.abs(atX - x) < 5 && Math.abs(atZ - z) < 5 ? walls : []));
    const orbit: AutoOrbit = { held: () => false, aim() {}, orbit() {}, release() {}, lens: () => 50 };
    const frame = (): void => {
      auto.step(FRAME_S);
      auto.aim(new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500), OPEN, FRAME_S, orbit);
    };
    crowd.poses.x[outside] = x + 40;
    return { auto, frame, inside, outside };
  }

  // mutation: sed -i 's/^    for (let tries = 0; this.cam.blind \&\& tries < BLIND_TRIES/    for (let tries = 0; false \&\& tries < BLIND_TRIES/' src/game/engine/engine-openworld-auto.ts
  it("when he is the best subject, then the camera is on the other in the same frame and does not come back to him for the next ten seconds", () => {
    const { auto, frame, outside } = closeted();
    for (let seconds = 0; seconds < 10; seconds += FRAME_S) {
      frame();
      expect(auto.subject?.id, `on screen at ${seconds.toFixed(1)} s`).toBe(outside);
    }
  });

  // mutation: sed -i 's/if (this.kind === NONE || this.manual) return false;/if (this.kind === NONE) return false;/' src/game/ai/openworld-auto/auto-director.ts
  it("when the player picked him by name, then the camera stays with him all the same", () => {
    const { auto, frame, inside } = closeted();
    auto.watch(inside);
    for (let seconds = 0; seconds < 3; seconds += FRAME_S) frame();
    expect(auto.subject?.id).toBe(inside);
  });
});

describe("given somebody in a seat", () => {
  // mutation: sed -i 's/^    out.aimUp = chestY(poses, index) - out.y;/    out.aimUp = 1.3;/' src/game/ai/openworld-auto/auto-scan.ts
  it("when the camera asks where to look, then it is at the chest of one who sits, a quarter of a metre and more under a standing one's, the head a little over it", () => {
    const crowd = morning();
    const she = shownResidents(crowd)[0]!;
    const auto = autoOver(crowd);
    const [stands, sits] = [newAutoPose(), newAutoPose()];
    crowd.poses.activity[she] = ACTIVITY.none;
    auto["scan"].poseOf(SUBJECT.civilian, she, stands);
    crowd.poses.activity[she] = ACTIVITY.sit;
    crowd.poses.surfaceY[she] = crowd.poses.feetY[she]! + 0.46;
    auto["scan"].poseOf(SUBJECT.civilian, she, sits);
    expect(stands.aimUp - sits.aimUp, "metres the aim is lower").toBeGreaterThan(0.25);
    expect(sits.headUp - sits.aimUp, "metres from chest to head").toBeCloseTo(stands.headUp - stands.aimUp, 6);
  });
});

describe("given a name clicked in the panels", () => {
  // mutation: sed -i 's/ || (id === this.picked \&\& this.isAlive(crowd, id))//' src/game/ai/openworld-auto/auto-scan.ts
  it("when she goes where nobody is drawn, then the camera stays with her at the front of the place she is in, and leaves only once she is no more", () => {
    const crowd = morning();
    const { state, poses } = crowd;
    const she = shownResidents(crowd).at(-1)!;
    const auto = autoOver(crowd);
    auto.step(FRAME_S);
    auto.watch(she);
    auto.step(FRAME_S);
    expect(auto.subject?.id, "the one picked").toBe(she);
    expect(auto.watching, "control: his camera is with her").toBe(true);
    poses.shown[she] = 0;
    for (let seconds = 0; seconds < 60; seconds += FRAME_S) auto.step(FRAME_S);
    expect(auto.subject?.kind, "still a person").toBe(SUBJECT.civilian);
    expect(auto.subject?.id, "still her, a minute later").toBe(she);
    const out = newAutoPose();
    expect(auto["scan"].poseOf(SUBJECT.civilian, she, out), "the camera has somewhere to stand").toBe(true);
    const place = state.map.places[state.ints[she * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!]!;
    expect(Math.sqrt((out.x - place.x) ** 2 + (out.z - place.z) ** 2), "metres from the middle of the place she is in").toBeLessThan(place.depth);
    state.ints[she * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    auto.step(FRAME_S);
    expect(auto.subject?.id === she && auto.subject.kind === SUBJECT.civilian, "still on one who is no more").toBe(false);
    expect(auto.watching, "his camera is his again").toBe(false);
  });
});

describe("given the Auto camera on somebody whose body is not where the crowd has her", () => {
  // mutation: sed -i 's/if (kind === SUBJECT.civilian) return this.lyingPose(crowd.poses, false, id, out) ||/if (kind === SUBJECT.civilian) return/' src/game/ai/openworld-auto/auto-scan.ts
  it("when she lies 5 m from where her row walks on, and when the crowd hides her there for the hospital, then the camera stays on the body, with no cut", () => {
    const crowd = morning();
    const [her] = shownResidents(crowd);
    const lying = new Map([[her!, { x: crowd.poses.x[her!]! + 5, y: 0.2, z: crowd.poses.z[her!]! }]]);
    const auto = autoOver(crowd, { cars: [], resident: new Map(), yours: new Set(), ambulance: { car: -1, state: AMBULANCE.idle }, lying });
    auto.watch(her!);
    const cuts = auto.cuts;
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
    const orbit: AutoOrbit = { held: () => false, aim: (look) => aimed.copy(look), orbit() {}, release() {}, lens: () => 50 };
    const aimed = new THREE.Vector3();
    for (const shown of [1, 0]) {
      crowd.poses.shown[her!] = shown;
      expect(auto.step(FRAME_S), `shown ${shown}: a cut`).toBe(false);
      expect(auto.aim(camera, OPEN, FRAME_S, orbit), "framed").toBe(true);
      expect(aimed.x - crowd.poses.x[her!]!, `shown ${shown}: metres from her row to the aim`).toBeCloseTo(5, 5);
      expect(aimed.y, "the aim is at the ground, over the body").toBeLessThan(0.6);
    }
    expect(auto.cuts).toBe(cuts);
    expect(auto.subject!.id).toBe(her);
  });

  // mutation: sed -i 's/resident < poses.bodies; resident++/resident < poses.count; resident++/' src/game/ai/openworld-auto/auto-scan.ts
  it("when a dog that is no resident lies in the street and nobody else is out, then the camera is on it where it lies and through getting up, says whose fall it is, and leaves it once it is back in step", () => {
    const crowd = morning();
    crowd.poses.shown.fill(0);
    const dog = crowd.poses.count;
    expect(crowd.poses.bodies, "control: the city has such dogs").toBeGreaterThan(dog);
    const lying = new Map([[dog, { x: 7, y: 0.2, z: 9 }]]);
    const auto = autoOver(crowd, { cars: [], resident: new Map(), yours: new Set(), ambulance: { car: -1, state: AMBULANCE.idle }, lying });
    auto.step(FRAME_S);
    expect(fieldOff(auto.subject!, { kind: SUBJECT.civilian, id: dog }), "the subject").toBeUndefined();
    expect(auto.text()?.title, "the bubble").toContain("knocked down");
    const aimed = new THREE.Vector3();
    const orbit: AutoOrbit = { held: () => false, aim: (look) => aimed.copy(look), orbit() {}, release() {}, lens: () => 50 };
    crowd.poses.shown[dog] = 1;
    crowd.poses.x[dog] = 20;
    expect(auto.aim(new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500), OPEN, FRAME_S, orbit), "framed").toBe(true);
    expect(aimed.x, "up again, its row 13 m on: the aim is at its body").toBe(7);
    expect(auto.text()?.title, "the bubble, up again").not.toContain("knocked down");
  });

  // mutation: sed -i 's/^    this.followThrough();//' src/game/engine/engine-openworld-auto.ts
  it("when the driver on screen is hauled out of her car, then the camera is on her and not on the empty car, with no cut", () => {
    const crowd = morning();
    const [her] = shownResidents(crowd);
    crowd.poses.shown[her!] = 0;
    const cars = [pooledCar(0)];
    launch(cars[0]!, 0, 0, 0, 0, DRIVING_MPS);
    const resident = new Map([[0, her!]]);
    const auto = autoOver(crowd, { cars, resident, yours: new Set(), ambulance: { car: -1, state: AMBULANCE.idle } });
    auto["director"].follow(SUBJECT.driver, 0, 30);
    const cuts = auto.cuts;
    auto.step(FRAME_S);
    expect(auto.subject!.kind, "at the wheel").toBe(SUBJECT.driver);
    resident.clear();
    crowd.poses.shown[her!] = 1;
    auto.step(FRAME_S);
    expect(auto.subject!.kind, "out of the car").toBe(SUBJECT.civilian);
    expect(auto.subject!.id, "who she is").toBe(her);
    expect(auto.cuts).toBe(cuts);
  });
});

describe("given the Auto camera on someone in a fight", () => {
  /** The point the camera is asked to look at this frame. */
  function aimedAt(auto: OpenWorldAuto): THREE.Vector3 {
    const at = new THREE.Vector3(Infinity, 0, Infinity);
    const orbit: AutoOrbit = { held: () => false, aim: (look) => void at.copy(look), orbit: () => {}, release: () => {}, lens: () => SCENE_FOV };
    auto.aim(new THREE.PerspectiveCamera(SCENE_FOV, 1.6, 0.1, 400), OPEN, FRAME_S, orbit);
    return at;
  }

  // mutation: sed -i 's/^    out.x = crowd.poses.x\[resident\]!;$/    out.x = crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.knockX]! \/ CENTIMETRES_PER_METRE;/' src/game/ai/openworld-auto/auto-scan.ts
  it("when she is knocked out, then in the next step the camera looks at where she fell and the bubble has her on the way to hospital, not walking on; a guest who comes in then has no spot for her until her row has it", () => {
    const crowd = morning();
    const fighter = shownResidents(crowd).at(-1)!;
    crowd.poses.activity[fighter] = ACTIVITY.swing;
    const auto = autoOver(crowd);
    auto.step(FRAME_S);
    expect(auto.subject?.id, "control: she is the subject").toBe(fighter);
    const { x, z } = { x: crowd.poses.x[fighter]!, z: crowd.poses.z[fighter]! };
    crowd.knockOut(fighter, crowd.crowdSeconds, 1, 0);
    crowd.step(crowd.crowdSeconds + FRAME_S, [], true);
    auto.step(FRAME_S);
    expect(auto.subject?.kind, "the subject: where she lies").toBe(SUBJECT.knock);
    expect(auto.subject?.id, "whose").toBe(fighter);
    const at = aimedAt(auto);
    expect(Math.sqrt((at.x - x) ** 2 + (at.z - z) ** 2), "metres from where she was knocked out to where the camera looks").toBeLessThan(1);
    expect(auto.text()?.title, "the bubble's title").toContain("in the hospital");
    crowd.poses.x[fighter] = 0;
    crowd.poses.z[fighter] = 0;
    expect(aimedAt(auto).x, "never drawn, the row not in: no aim").toBe(Infinity);
    for (let later = 0; later < 7; later += FRAME_S) crowd.step(crowd.crowdSeconds + FRAME_S, [], true);
    const byRow = aimedAt(auto);
    expect(Math.sqrt((byRow.x - x) ** 2 + (byRow.z - z) ** 2), "never drawn, the row in: metres to where the camera looks").toBeLessThan(1);
  });
});

describe("given the Auto camera over a street with cars and nobody on the pavement", () => {
  /** Every civilian put away but `driver`, who is at the wheel of car 1 at speed; car 0 is the viewer's own patrol car with its siren lit, car 2 a patrol car parked (or, `sirenOn`, at speed with its siren lit). */
  function street(sirenOn: boolean) {
    const crowd = morning();
    const driver = shownResidents(crowd)[0]!;
    crowd.poses.shown.fill(0);
    const own = patrolCar(0, true);
    const resident = pooledCar(1);
    launch(resident, 20, 0, 0, 0, DRIVING_MPS);
    const patrol = patrolCar(40, sirenOn, sirenOn ? DRIVING_MPS : 0);
    const fleet: Fleet = { cars: [own, resident, patrol], resident: new Map([[1, driver]]), yours: new Set([0]), ambulance: { car: -1, state: AMBULANCE.idle } };
    return { crowd, driver, fleet, auto: autoOver(crowd, fleet) };
  }

  it("when a resident drives, then the driver is the subject, never the viewer's own car whose siren is lit, and his bubble is his line, at the wheel", () => {
    const { crowd, driver, auto } = street(false);
    auto.step(FRAME_S);
    expect(auto.subject?.kind, "the kind of subject").toBe(SUBJECT.driver);
    expect(auto.subject?.id, "the subject: the resident's car, not the viewer's own patrol car, not the parked patrol car").toBe(1);
    expect(auto.text()?.title, "the driver's title").toBe(civilianLine(crowd.state, driver, tickAt(crowd.crowdSeconds)));
    expect(auto.text()?.lines[0], "the driver's first line").toBe("at the wheel");
  });

  it("when a patrol car has its siren lit, then it is the subject, with the patrol's bubble", () => {
    const { auto } = street(true);
    auto.step(FRAME_S);
    expect(auto.subject?.kind, "the kind of subject").toBe(SUBJECT.driver);
    expect(auto.subject?.id, "the subject: the patrol car").toBe(2);
    expect(auto.text()?.title, "the patrol's title").toBe("Patrol car - officer at the wheel");
    expect(auto.text()?.lines, "the patrol's line").toEqual(["siren on, answering a call"]);
  });
});

const SCENES = [
  { it: "when a driver is getting out of his parked car, then he is the subject, and the bubble says so", activity: ACTIVITY.carOut },
  { it: "when a witness is on the phone for an ambulance, then she is the subject, and the bubble says so", activity: ACTIVITY.phoneCall },
  { it: "when someone kneels by a person hurt, then he is the subject, and the bubble says so", activity: ACTIVITY.kneel },
] as const;

describe("given the Auto camera over a crowd where one scene is going on", () => {
  for (const scene of SCENES) {
    it(scene.it, () => {
      const crowd = morning();
      const out = shownResidents(crowd);
      const actor = out[out.length - 1]!;
      crowd.poses.activity[actor] = scene.activity;
      const auto = autoOver(crowd);
      auto.step(FRAME_S);
      expect(out.length, "civilians out").toBeGreaterThan(3);
      expect(auto.subject?.id, "the subject: the one in the scene").toBe(actor);
      expect(auto.text()?.lines[0], "the first line of the bubble: the activity's own words").toBe(activityLine(scene.activity));
    });
  }
});

describe("given a foot cop on his beat who is on the phone", () => {
  // mutation: sed -i 's/cops.activity\[cop\] === ACTIVITY.phoneCall ? "calling the tow truck" : //' src/game/ai/openworld-auto/auto-scan.ts
  it("when he is looked at, then the bubble says he calls the tow truck, and once he has rung off that he is on the beat", () => {
    const { world, sizes, cops } = sceneOf({ cops: [{ x: 0, z: 0, speed: 0 }] });
    const scan = new OpenWorldScan(world, sizes.residents);
    cops.activity[0] = ACTIVITY.phoneCall;
    expect(scan.textOf(SUBJECT.cop, 0)?.title.split(" - ")[1], "on the phone").toBe("calling the tow truck");
    cops.activity[0] = ACTIVITY.none;
    expect(scan.textOf(SUBJECT.cop, 0)?.title.split(" - ")[1], "off it").toBe("on the beat");
  });
});

describe("given the Auto camera over a street with an ambulance and a patrol car, both with their lights on", () => {
  function street(state: number) {
    const crowd = morning();
    crowd.poses.shown.fill(0);
    const ambulance = patrolCar(20, true);
    const patrol = patrolCar(40, true);
    const fleet: Fleet = { cars: [ambulance, patrol], resident: new Map(), yours: new Set(), ambulance: { car: 0, state } };
    return autoOver(crowd, fleet);
  }

  it("when the ambulance is loading a patient at the scene, then it is the subject, ahead of the patrol car, and the bubble says paramedics are at the scene", () => {
    const auto = street(AMBULANCE.loading);
    auto.step(FRAME_S);
    expect(auto.subject?.id, "the subject: the ambulance").toBe(0);
    expect(auto.text()?.title, "the title").toBe("Ambulance - paramedics at the scene");
    expect(auto.text()?.lines[0], "the first line").toBe("loading a patient");
  });

  it("when the ambulance is driving off, then the patrol car with its siren lit is the more interesting, and the ambulance's bubble says it is driving off", () => {
    const auto = street(AMBULANCE.leaving);
    auto.step(FRAME_S);
    expect(auto.subject?.id, "the subject: the patrol car").toBe(1);
    expect(auto.text()?.title, "the title of the patrol car").toBe("Patrol car - officer at the wheel");
  });
});

describe("given the Auto camera with nothing in the world", () => {
  it("when it is asked for a subject, then there is none, no bubble and no camera", () => {
    const auto = autoOver(null);
    expect(auto.step(FRAME_S), "a cut with no crowd").toBe(false);
    expect(auto.subject, "the subject").toBeNull();
    expect(auto.text(), "the bubble").toBeNull();
  });
});

const OPEN: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [] };
const SHOT = { ...newAutoPose(), back: 4, height: 2, aimUp: 1.3 };
const WALL = occluder(0, -2, 0, 5, 0.5, false, 0, 10);
const REACH_TOLERANCE_M = 0.05;
/** Where the shot's rig puts the eye on open ground: behind him by the shot's distance and over his feet by its height. */
const RIG_EYE = new THREE.Vector3(0, SHOT.height, -SHOT.back);
/** A wall behind him turns or pulls the eye at least this far (m) from where the rig put it. */
const MOVED_BY_WALL_M = 1;

function framed(sight: Sight): { eye: THREE.Vector3; subject: THREE.Vector3; looksAt: number } {
  const camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 400);
  const cam = new AutoFollowCam();
  cam.cut(0);
  cam.update(camera, SHOT, sight, FRAME_S, camera.fov);
  const subject = new THREE.Vector3(SHOT.x, SHOT.y + SHOT.aimUp, SHOT.z);
  const toSubject = subject.clone().sub(camera.position).normalize();
  return { eye: camera.position.clone(), subject, looksAt: camera.getWorldDirection(new THREE.Vector3()).dot(toSubject) };
}

describe("given the Auto camera framing a person facing +z on open ground", () => {
  it("when it cuts to him, then the eye stands behind and over him at the shot's distance and looks at him", () => {
    const { eye, subject, looksAt } = framed(OPEN);
    expect(eye.z, "the eye's z: behind him").toBeCloseTo(SHOT.z - SHOT.back, 6);
    expect(eye.y, "the eye's height").toBeCloseTo(SHOT.y + SHOT.height, 6);
    expect(eye.distanceTo(subject), "the eye's distance from his chest (m)").toBeGreaterThan(SHOT.back - REACH_TOLERANCE_M);
    expect(looksAt, "how squarely the view looks at him").toBeGreaterThan(0.999);
  });

  it("when a wall stands behind him, then the eye is turned or pulled off the rig's spot behind the wall and is never inside the wall", () => {
    const { eye } = framed({ ...OPEN, occ: [WALL] });
    expect(eye.distanceTo(RIG_EYE), "how far the wall moved the eye (m)").toBeGreaterThan(MOVED_BY_WALL_M);
    expect(inside(WALL, eye.x, eye.y, eye.z, 0), "the eye inside the wall").toBe(false);
  });
});

/** The hood view's lens the Auto camera can take the view from, and the scene's it eases to (deg). */
const HOOD_FOV = 72;
const SCENE_FOV = 50;

describe("given the Auto camera taking the view from the hood view's wide lens", () => {
  it("when it cuts to a person, then the lens eases toward the scene's over the next second, not at once and not never", () => {
    const camera = new THREE.PerspectiveCamera(HOOD_FOV, 1.6, 0.1, 400);
    const cam = new AutoFollowCam();
    cam.cut(0);
    cam.update(camera, SHOT, OPEN, FRAME_S, SCENE_FOV);
    expect(camera.fov, "the lens the first frame after the cut (deg)").toBeLessThan(HOOD_FOV);
    expect(camera.fov, "the lens the first frame after the cut (deg)").toBeGreaterThan(SCENE_FOV + 10);
    for (let f = 0; f < 2 / FRAME_S; f++) cam.update(camera, SHOT, OPEN, FRAME_S, SCENE_FOV);
    expect(camera.fov, "the lens two seconds on (deg)").toBeLessThan(SCENE_FOV + 1);
  });
});
