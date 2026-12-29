import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { blankEjection } from "../vehicle/ejection.ts";
import { NO_CAR_PICK, NO_PERSON_PICK } from "../match/look-data.ts";
import { ownLook } from "../present/driver-look.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { AMBULANCE_COLOUR, MANNER, RESIDENT_CAR_COLOURS, SERVICE_COLOURS } from "../ai/openworld-traffic/traffic-constants.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { aboutCar, freshCity, leased } from "./openworld-street.test-util.ts";
import { CALM, TIMID } from "./openworld-wheel.test-util.ts";

const LINK = "#scene=openworld&seed=beef";
/** How far a held car may creep (m). */
const HELD_CREEP_M = 0.5;
/** A car within this far (m) of a kerb space's middle stands in it. */
const CAR_LENGTH_M = 5;
const MINUTE_S = 60;
const DRIVE_S = 2;
const DROVE_OFF_M = 3;
const CLEAR_M = 20;
/** How far (m) behind his own car the traffic's car on a trip stands in the row that holds Enter. */
const TRIP_CAR_BEHIND_M = 5.5;
/** A resident's empty car counts as this much (m) farther than one of nobody's. */
const OWNED_FARTHER_M = 1000;

describe("given the real engine in the open world, its player out of his car with a kerb car near", () => {
  // One engine for the file: a second `CrashEngine` in the same process never resolves `ready`.
  let rig: OnFootRig;
  const world = () => rig.engine["openWorld"];

  /** The nearest car (to the player's own car) the open world says is empty, other than car 0. */
  function nearestEmptyCar(): number {
    const own = rig.cars()[0]!;
    let best = -1;
    let bestGap = Infinity;
    for (let index = 1; index < rig.cars().length; index++) {
      const car = rig.cars()[index]!;
      if (!world().canEnter(index) || !car.group.visible) continue;
      // One of nobody's first: a resident may get into hers and drive off while he walks to it.
      const hers = world()["traffic"]!.cityOwnerOf(index) >= 0 ? OWNED_FARTHER_M : 0;
      const gap = hers + hypot2(car.group.position.x - own.group.position.x, car.group.position.z - own.group.position.z);
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = index;
    }
    return best;
  }

  /** No bus and no rubbish truck today: one waiting for him in the lane stands between him and the kerb car's door. */
  function keepServicesIn(): void {
    const services = world()["traffic"]!.services!;
    for (const duty of services["duties"]) {
      if (duty.handle !== null) services["putAway"](duty);
      duty.downUntil = Infinity;
    }
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
  });
  beforeEach(() => {
    freshCity(rig);
    keepServicesIn();
  });
  afterAll(() => rig.dispose());

  it("when he gets out, walks to an empty kerb car's driver door and presses Enter, then he is at its wheel: the seat and the lobby's own car are it", () => {
    const target = nearestEmptyCar();
    expect(target, "an empty car stands near").toBeGreaterThan(0);
    rig.getOut();
    rig.walkToDoor(rig.cars()[target]!);
    rig.press("Enter");
    rig.run(1);
    expect(rig.phase(), "the climb is over").toBe("inCar");
    expect(rig.engine["seat"].carIndex, "the seat has the kerb car").toBe(target);
    expect(rig.engine["seat"].mode, "he drives").toBe("drive");
    expect(rig.engine["race"].self, "it is the car this browser drives").toBe(target);
  });

  it("when F is pressed at the wheel in the open world, then he gets out, and F at his own car's door gets him back in, and the prompt names F", () => {
    rig.press("KeyF");
    rig.run(2);
    expect(rig.phase(), "F got him out").toBe("onFoot");
    expect(rig.engine["onFoot"].prompt(), "the prompt").toBe("E, F or Y: get in");
    rig.press("KeyF");
    rig.run(2);
    expect(rig.phase(), "F got him back in").toBe("inCar");
  });

  it("when the car at the door only passes by and its driver is a timid one, then Enter has that resident out of it, and he is at its wheel", () => {
    const held = aboutCar(rig, 0);
    const driver = world().people.occupantAt(held, SEAT_DRIVER);
    expect(driver, "control: one of the city's drives it").toBeGreaterThanOrEqual(0);
    world()["traffic"]!.behave(held, MANNER.stands, MINUTE_S);
    // Calm while the player walks up, or he would lock his door.
    const nerve = { ...CALM };
    world().driverNerve = (_car, out) => void Object.assign(out, nerve);
    try {
      const own = rig.cars()[0]!.group.position;
      rig.place(held, own.x - TRIP_CAR_BEHIND_M, own.z);
      rig.getOut();
      // At the driver's door itself: a walk ends anywhere within 1.3 m of it, and one who stands nearer the rear door gets in there.
      const door = doorSpot(rig.cars()[held]!, new THREE.Vector3());
      rig.standAt(door.x, door.z, 0, door.y);
      rig.run(0.2);
      Object.assign(nerve, TIMID);
      rig.press("Enter");
      rig.run(1.5);
      expect(world().city!.state.outOfCars.newest, "who came out of a car").toBe(driver);
      expect(world().city!.poses.shown[driver], "he stands in the street").toBe(1);
      expect(rig.phase(), "the player").toBe("inCar");
      expect(rig.engine["seat"].carIndex, "the seat is on the car he took").toBe(held);
      expect(rig.engine["race"].self, "this browser drives it").toBe(held);
    } finally {
      Reflect.deleteProperty(world(), "driverNerve");
    }
  });

  it("when he has taken a kerb car, then it stays his for a minute (traffic does not put it away or stand it anew) and he drives it off", () => {
    const target = nearestEmptyCar();
    rig.getOut();
    rig.walkToDoor(rig.cars()[target]!);
    rig.press("Enter");
    rig.run(1);
    const place = () => `${rig.phase()}, seat ${rig.engine["desk"].mySeat()} of car ${rig.engine["desk"].myCar()}, drives car ${rig.engine["race"].self}`;
    expect(place(), "control: he is at its wheel").toBe(`inCar, seat ${SEAT_DRIVER} of car ${target}, drives car ${target}`);
    rig.run(MINUTE_S);
    const car = rig.cars()[target]!;
    expect(car.group.visible && !car.stored, `still on the street, not put away (${place()})`).toBe(true);
    const before = car.group.position.clone();
    // Nobody is parked in the space before him; they are back in theirs, and his car in its own, for the rows that follow.
    const stood = rig.cars().flatMap((other, id) => {
      const { x, z } = other.group.position;
      return id === target || (!other.stored && hypot2(x - before.x, z - before.z) < CLEAR_M) ? [{ id, other, x, z, yaw: other.yaw }] : [];
    });
    for (const { id } of stood) if (id !== target) rig.place(id, before.x + 100 + 8 * id, before.z + 100);
    rig.hold("KeyW", DRIVE_S);
    expect(hypot2(car.group.position.x - before.x, car.group.position.z - before.z), "he drove it off").toBeGreaterThan(DROVE_OFF_M);
    for (const { other, x, z, yaw } of stood) other.spawnFacing(x, z, yaw, 0);
  });

  it("when he has got into another car, then he is the same person in it: the driver drawn in it and the one thrown from it are his, not the seed's driver of that car", () => {
    const target = nearestEmptyCar();
    const ragdolls = rig.engine["ragdolls"];
    const own = JSON.stringify(ownLook(rig.engine["looks"].mine.person));
    const before = JSON.stringify(ragdolls.carDriverLook(target));
    expect(before, "before: that car's driver is another person (the check can fail)").not.toBe(own);
    rig.getOut();
    rig.walkToDoor(rig.cars()[target]!);
    rig.press("Enter");
    rig.run(1);
    expect(rig.engine["seat"].carIndex, "he is in the other car").toBe(target);
    expect(JSON.stringify(ragdolls.carDriverLook(target)), "the driver drawn in it").toBe(own);
    const thrown = ragdolls["dressingOf"]({ car: target, cop: false } as Parameters<(typeof ragdolls)["dressingOf"]>[0], null);
    expect(JSON.stringify(thrown.look), "the driver thrown from it").toBe(own);
    rig.getOut();
    rig.run(0.5);
    expect(JSON.stringify(ragdolls.carDriverLook(target)), "and still his once he is out of it").toBe(own);
  });

  it("when another player of the room is on foot, nobody at the wheel of his car, then he is drawn in the clothes he picked, not as the seed's driver of that car", () => {
    const { engine } = rig;
    const person = { ...NO_PERSON_PICK, shirt: 0x123456, mustache: true };
    engine["wearLook"](1, { ...engine["looks"].data(), person });
    expect(engine["desk"].table.driverOf(1), "control: nobody is at the wheel of his car").toBe(-1);
    const drawn = { ...ownLook(NO_PERSON_PICK) };
    world()["playersArt"]!.dressOf!(1, drawn);
    engine["dropLooks"]();
    const own = ownLook(person);
    const clothes = ({ shirt, pants, hair, mustache, woman }: typeof own): string => [shirt, pants, hair, mustache, woman].join(" ");
    expect(clothes(drawn), "how he is drawn").toBe(clothes(own));
  });

  it("when he is thrown from a car whose own driver wears the uniform, then the man thrown wears no uniform and is him", () => {
    const ragdolls = rig.engine["ragdolls"];
    const target = rig.engine["seat"].carIndex;
    const car = rig.cars()[target]!;
    expect(ragdolls.uniformOn(target, true), "a patrol car he drives: no uniform").toBe(false);
    expect(ragdolls.uniformOn(target + 1, true), "a patrol car nobody took: its driver's uniform").toBe(true);
    const e = blankEjection();
    e.car = target;
    e.cop = true;
    e.dir.set(0, 0, 1).applyQuaternion(car.group.quaternion);
    e.pos.copy(car.group.position).addScaledVector(THREE.Object3D.DEFAULT_UP, 1.3).addScaledVector(e.dir, 0.6);
    e.quat.copy(car.group.quaternion);
    e.rel.copy(e.dir).multiplyScalar(3).addScaledVector(THREE.Object3D.DEFAULT_UP, 6);
    e.carVel.copy(car.velocity);
    const dressed: { cop: boolean; look: unknown }[] = [];
    const dressingOf = ragdolls["dressingOf"].bind(ragdolls);
    ragdolls["dressingOf"] = (t, given) => {
      const out = dressingOf(t, given);
      if (t.car === target) dressed.push({ cop: t.cop, look: out.look });
      return out;
    };
    try {
      ragdolls.launch(e, rig.cars());
    } finally {
      ragdolls["dressingOf"] = dressingOf;
    }
    expect(dressed.length, "his throw was dressed").toBeGreaterThan(0);
    expect(dressed[0]!.cop, "no uniform on the man thrown").toBe(false);
    expect(JSON.stringify(dressed[0]!.look), "the man thrown is him").toBe(JSON.stringify(ownLook(rig.engine["looks"].mine.person)));
  });

  it("when a patrol car nobody took ejects its driver, then the man thrown wears the uniform", () => {
    const ragdolls = rig.engine["ragdolls"];
    const other = rig.engine["seat"].carIndex + 1;
    const car = rig.cars()[other]!;
    const e = blankEjection();
    e.car = other;
    e.cop = true;
    e.dir.set(0, 0, 1).applyQuaternion(car.group.quaternion);
    e.pos.copy(car.group.position).addScaledVector(THREE.Object3D.DEFAULT_UP, 1.3).addScaledVector(e.dir, 0.6);
    e.quat.copy(car.group.quaternion);
    e.rel.copy(e.dir).multiplyScalar(3).addScaledVector(THREE.Object3D.DEFAULT_UP, 6);
    e.carVel.copy(car.velocity);
    const dressed: boolean[] = [];
    const dressingOf = ragdolls["dressingOf"].bind(ragdolls);
    ragdolls["dressingOf"] = (t, given) => {
      if (t.car === other) dressed.push(t.cop);
      return dressingOf(t, given);
    };
    try {
      ragdolls.launch(e, rig.cars());
    } finally {
      ragdolls["dressingOf"] = dressingOf;
    }
    expect(dressed.length, "his throw was dressed").toBeGreaterThan(0);
    expect(dressed[0], "the uniform on the man thrown").toBe(true);
  });

  it("when he has got into a kerb car and his look is restyled, then that car keeps its own body and colour and his own car keeps his paint", () => {
    const target = nearestEmptyCar();
    const engine = rig.engine;
    const picked = 0x336699;
    engine["looks"].mine.car = { ...NO_CAR_PICK, body: picked };
    engine["restyle"]();
    const own = rig.cars()[0]!;
    expect(own.lookMeshes().bodyPaint.color.getHex(), "his own car wears his pick").toBe(picked);
    const kerb = rig.cars()[target]!;
    rig.getOut();
    rig.walkToDoor(kerb);
    rig.press("Enter");
    rig.run(1);
    expect(engine["seat"].carIndex, "he is in the kerb car").toBe(target);
    const kerbPaint = kerb.lookMeshes().bodyPaint.color.getHex();
    const kerbBody = kerb.style.id;
    engine["restyle"]();
    expect(kerb.lookMeshes().bodyPaint.color.getHex(), "the kerb car keeps its own colour").toBe(kerbPaint);
    expect(kerb.style.id, "and its own body").toBe(kerbBody);
    expect(own.lookMeshes().bodyPaint.color.getHex(), "his own car keeps his paint").toBe(picked);
  });

  it("when he has got into another car, then the one he left stands where it was, empty, and he can walk back and get into it again", () => {
    const target = nearestEmptyCar();
    const own = rig.cars()[0]!;
    const left = own.group.position.clone();
    rig.getOut();
    rig.walkToDoor(rig.cars()[target]!);
    rig.press("Enter");
    rig.run(1);
    expect(rig.engine["seat"].carIndex, "he is in the other car").toBe(target);
    rig.run(5);
    expect(own.group.position.distanceTo(left), "his old car stood still").toBeLessThan(HELD_CREEP_M);
    expect(world().canEnter(0), "and it is an empty car anyone may take").toBe(true);
    rig.getOut();
    rig.walkToDoor(own);
    rig.press("Enter");
    rig.run(1);
    expect(rig.engine["seat"].carIndex, "he is back in his first car").toBe(0);
    expect(rig.engine["race"].self).toBe(0);
    expect(world().canEnter(target), "the kerb car he left is empty again").toBe(true);
  });

  it("when he gets out in the open world, then his driver's door swings open and shuts once he has walked off; when he gets back in, it opens and shuts behind him", () => {
    const car = rig.cars()[rig.engine["seat"].carIndex]!;
    const widestOver = (frames: number): number => {
      let widest = 0;
      for (let f = 0; f < frames; f++) {
        rig.run(FRAME);
        widest = Math.max(widest, Math.abs(car.doorAngle(DRIVER_SIDE)));
      }
      return widest;
    };
    rig.press("Enter");
    expect(widestOver(54), "the door's widest angle while he got out (rad)").toBeGreaterThan(0.5);
    expect(rig.phase(), "he is out").toBe("onFoot");
    rig.walkTo(rig.beside(car, 6.5, 0), 1, 15);
    rig.run(1);
    expect(Math.abs(car.doorAngle(DRIVER_SIDE)), "shut once he has walked off").toBeLessThan(0.02);
    rig.walkToDoor(car);
    rig.press("Enter");
    expect(widestOver(42), "the door's widest angle while he got in").toBeGreaterThan(0.5);
    rig.run(1);
    expect(rig.phase(), "he is in").toBe("inCar");
    expect(Math.abs(car.doorAngle(DRIVER_SIDE)), "shut behind him").toBeLessThan(0.02);
  });

  it("when he is on foot beside his own car and looks at it, then the look panel names it his car", () => {
    rig.getOut();
    const car = rig.cars()[rig.engine["seat"].carIndex]!;
    const eye = rig.beside(car, 3, 0);
    const ray = world()["ray"];
    ray.eyeX = eye.x;
    ray.eyeY = car.group.position.y + 1;
    ray.eyeZ = eye.z;
    const toX = car.group.position.x - eye.x;
    const toZ = car.group.position.z - eye.z;
    const length = hypot2(toX, toZ);
    ray.dirX = toX / length;
    ray.dirY = 0;
    ray.dirZ = toZ / length;
    // Nobody of the crowd stands in the way: the row reads the car, not whoever walks past.
    const crowd = world()["crowd"]!;
    const shown = crowd.poses.shown.slice();
    crowd.poses.shown.fill(0);
    try {
      expect(world()["lookText"](crowd)?.title, "the panel's title").toBe("Your car");
    } finally {
      crowd.poses.shown.set(shown);
    }
  });

  it("when a car of the traffic's waits in its space to pull out while his own stands in the lane beside it, then its driver is drawn and the car is not his to take; a parked car near has nobody in it", () => {
    const own = rig.cars()[0]!;
    const parked = nearestEmptyCar();
    expect(rig.engine["parkedEmpty"](parked), "the parked car is drawn empty").toBe(true);
    const traffic = world()["traffic"]!;
    const { parkingSpots: spots } = traffic;
    const { network } = traffic["context"];
    // The nearest space with no car in it: put into a taken one, it is pushed out.
    let spot = -1;
    let gap = Infinity;
    for (let at = 0; at < spots.x.length; at++) {
      const away = hypot2(spots.x[at]! - own.group.position.x, spots.z[at]! - own.group.position.z);
      if (away >= gap || rig.cars().some((car) => car !== own && hypot2(car.group.position.x - spots.x[at]!, car.group.position.z - spots.z[at]!) < CAR_LENGTH_M)) continue;
      gap = away;
      spot = at;
    }
    const yaw = spots.yaw[spot]!;
    const toLane = network.parkingOffset - network.laneOffset;
    own.spawnFacing(spots.x[spot]! + Math.cos(yaw) * toLane, spots.z[spot]! - Math.sin(yaw) * toLane, yaw, 0);
    const told = leased(rig, () => traffic.spawnDrivenCar(-1, spot, traffic.nearestSpot(spots.x[spot]! + 80, spots.z[spot]!)));
    rig.run(3);
    const waiting = rig.cars()[told.index]!;
    expect(hypot2(waiting.group.position.x - spots.x[spot]!, waiting.group.position.z - spots.z[spot]!), "control: it waits in its space (m)").toBeLessThan(HELD_CREEP_M);
    expect(rig.engine["parkedEmpty"](told.index), "the waiting car is drawn empty").toBe(false);
    expect(world().canEnter(told.index), "he may take it").toBe(false);
    const { carEmpty } = rig.engine["net"]["game"];
    expect(carEmpty(told.index), "what a guest is told of the waiting car").toBe(false);
    expect(carEmpty(parked), "what a guest is told of the parked one").toBe(true);
  });

  it("when the host says in which paint its traffic stood a car, then a guest draws the car in that paint, and in its own again when the host says so", () => {
    const { carPaint, hearCarPaint } = rig.engine["net"]["game"];
    const dress = rig.engine["trafficDress"];
    const standing = rig.cars().flatMap((car, index) => (dress.wornBy(car) === null ? [] : [index]));
    expect(standing.length, "control: cars the city's traffic stood in a paint").toBeGreaterThan(0);
    for (const index of standing) expect(carPaint(index), `the number of car ${index}'s paint`).toBeGreaterThan(0);

    const parked = nearestEmptyCar();
    const car = rig.cars()[parked]!;
    const drawn = () => car.lookMeshes().bodyPaint.color.getHex();
    const stood = dress.wornBy(car);
    for (const colour of [...RESIDENT_CAR_COLOURS, AMBULANCE_COLOUR, ...SERVICE_COLOURS]) {
      dress.stand(car, colour);
      const told = carPaint(parked);
      hearCarPaint(parked, 0);
      expect(drawn(), "told of its own paint").toBe(car.paint.body);
      hearCarPaint(parked, told);
      expect(drawn(), `told of paint ${colour.toString(16)}`).toBe(colour);
    }
    dress.stand(car, stood);
  });

  it("when this machine is a guest's, which has no traffic, then a car standing in its kerb space has nobody at its wheel exactly while the host says so and no player is", () => {
    const parked = nearestEmptyCar();
    const { hearCarEmpty } = rig.engine["net"]["game"];
    const traffic = world()["traffic"];
    world()["traffic"] = null;
    try {
      for (const empty of [true, false, true]) {
        hearCarEmpty(parked, empty);
        expect(rig.engine["parkedEmpty"](parked), `the host says ${empty}: drawn empty`).toBe(empty);
      }
      rig.engine["desk"].table.sit(2, parked, 1);
      expect(rig.engine["parkedEmpty"](parked), "another player sits beside its wheel: nobody drawn at it").toBe(true);
      rig.engine["desk"].table.leave(2);
      rig.engine["desk"].table.sit(2, parked, 0);
      expect(rig.engine["parkedEmpty"](parked), "another player at its wheel").toBe(false);
    } finally {
      rig.engine["desk"].table.leave(2);
      hearCarEmpty(parked, false);
      world()["traffic"] = traffic;
    }
  });

  // mutation: sed -i 's/^    return this.hands.load.index >= 0 || this.words === null || .*$/    return true;/' src/game/engine/engine-onfoot-interact.ts
  it("when something lies on the ground beside a car's door he stands at, then E is for the one he faces, and the prompt says which", () => {
    if (rig.phase() !== "onFoot") rig.getOut();
    const car = rig.cars()[rig.away()]!;
    rig.walkToDoor(car);
    const { x, z } = rig.torso();
    const toCar = detAtan2(car.group.position.x - x, car.group.position.z - z);
    const lying = rig.engine["lyingNear"].bind(rig.engine);
    rig.engine["lyingNear"] = (_x, _z, feet, out) => Object.assign(out, { id: HELD.cup, x: x - 0.7 * detSin(toCar), y: feet, z: z - 0.7 * detCos(toCar) }) !== null;
    const facing = (yaw: number) => {
      rig.standAt(x, z, yaw);
      rig.run(0.5);
      return rig.engine["onFoot"].hud()!;
    };
    try {
      const away = facing(toCar + Math.PI);
      expect(away.door, "control: the door is in reach").not.toBeNull();
      expect(away.act?.verb, "facing the cup").toBe("Pick up");
      expect(away.door!.first, "facing the cup, E is the door's").toBe(false);
      expect(facing(toCar).door?.first, "facing the car, E is the door's").toBe(true);
    } finally {
      rig.engine["lyingNear"] = lying;
    }
  });
});
