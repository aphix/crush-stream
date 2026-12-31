import * as THREE from "three";
import { BODY_KIND, makeBodyFrame } from "../net/body-codec.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ, QUIET_HZ } from "../kernel/constants.ts";
import { describe, expect, it, vi } from "vitest";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { carAtWalker, FRAME_SECONDS, newCrowd, shownResident, stepUntilShown } from "../ai/civilians/civilian-crowd.test-util.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, EVENT_TRIPLE, FIGHT_PLAYER, FIGHT_TICKS, FLAG, GENDER, HOURS_PER_GAME_DAY, NEED, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { CHEST_HEIGHT, EVENT_LOG_CAPACITY, LOOK, CROWD_TIER_SCALE, LOOK_HZ, POPULATION, POPULATION_TIER, WALKER_BEARING_STEPS, WRECK_SPEED } from "../ai/civilians/civilian-crowd-constants.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { chestMet, LookRay, placeMet } from "../ai/civilians/civilian-look.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { CrewPose } from "../ai/civilians/city-transit.ts";
import { chestOver, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { SUBJECT } from "../ai/openworld-auto/auto-director.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { launch, pooledCar } from "../contact/crash-scenarios.test-util.ts";
import { INTERP_DELAY } from "../net/net-constants.ts";
import { moonTurnAt } from "../present/day-cycle.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import { STIMULUS, type CrowdGaze } from "../present/civilian-gaze.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { CrowdSight } from "../present/civilian-art.ts";
import { blankStrike, felled, type FigureStrike } from "../scenes/figure-strike.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import type { Sight } from "../present/spectate-cam.ts";
import { FLAT_GROUND } from "../world/ground.ts";
import { type Blow, blowOf, HELD } from "../world/openworld/held-items.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { hourOfDay, tickAt } from "../ai/civilians/civilian-clock.ts";
import { sceneryShare } from "./scenery-share.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-course.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { GRACE_SECONDS, HEAD_GRACE_SECONDS } from "./engine-openworld-grace.ts";
import { OpenWorldMinds } from "./engine-openworld-minds.ts";
import type { AutoOrbit } from "./engine-openworld-auto.ts";
import { MEDICS } from "./engine-openworld-medics.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";
import { IDLE_FOOT_ARREST } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { fillAwakeAtHomes } from "../ai/civilians/society-awake.ts";
import { ImaginedHouseholds } from "../ai/civilians/society-households.ts";
import { stageResident, walksToFight } from "../ai/civilians/society.test-util.ts";
import { FACADE_HOMES, FACADE_HOMES_FRAME, HOME_SHARE_BY_AWAKE, homeCell, texelOfShare } from "../present/facade-homes.ts";
import { shareOfTexel } from "../present/facade-homes.test-util.ts";
import { PLACE_KIND } from "../world/openworld/walk-graph.ts";
import { FakeBodyHost } from "./openworld-bodies.test-util.ts";
import { FakeField } from "../ai/openworld-traffic/traffic-world.test-util.ts";
import { detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { personOf } from "./people-index.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { COP_DOWN_SECONDS, FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";

const map = buildFixtureMap();
const SEED = 5;
/** The host's own player's actor (his car index). */
const PLAYER = 0;
const HOST_TIME = 1000;
/** A host's crowd has been out this long when it runs a civilian down, so a client's catch-up has a day's morning to replay. */
const HOST_DAY_SECONDS = 100;
const FRAME = FRAME_SECONDS;
/** Drawings a crowd makes: its own, the ambulance crew's (`MEDICS.count` scrubs) and the players on foot's (`MAX_CARS` rows), each drawn by an art of its own. */
const ARTS_PER_CROWD = 3;
/** Frames (a thirtieth of a second) the eye follows a civilian until her body stands: she may start in a doorway. */
const BODY_WAIT_FRAMES = 1800;

type WallListener = (closing: number, x: number, z: number) => void;

const camera = new THREE.PerspectiveCamera();
const NO_ORBIT: AutoOrbit = { held: () => false, aim() {}, orbit() {}, release() {}, lens: () => camera.fov };
const NO_SOLIDS: Sight = { ground: FLAT_GROUND, path: null, wallTop: 0, rim: Infinity, occ: [] };

/** The director with its ports as fields a test sets, and what it was asked to do kept. */
class Harness {
  open = true;
  client = false;
  seed = SEED;
  /** This machine is in a shared room (a host's or a client's). */
  room = false;
  tier: number = POPULATION_TIER.phone;
  now = 100;
  cars: DeformableCar[] = [];
  /** Where the player on foot stands and how fast he moves, null while he is in a car. */
  footAt: { x: number; y?: number; z: number; velocityX: number; velocityZ: number } | null = null;
  readonly eye = new LookRay();
  readonly thrown: FigureStrike[] = [];
  readonly strikes: { dirX: number; dirZ: number }[] = [];
  readonly staggers: { dirX: number; dirZ: number }[] = [];
  readonly looks: DriverLook[] = [];
  /** The figures the ambulance's loading took away (`removeFigure`): the slot asked for and the spawn given. */
  readonly removed: { slot: number; spawn: number }[] = [];
  /** How many figures each slot has held: one per throw, slots are never reused here. */
  private readonly spawned = new Map<number, number>();

  spawnOf(slot: number): number {
    return this.spawned.get(slot) ?? 0;
  }
  readonly updates: { poses: CrowdPoses; eyeX: number; sight: CrowdSight; wallDt: number; held: Uint8Array | null }[] = [];
  /** The game hours the stage's day was set to, null for it being left. */
  readonly dayHours: (number | null)[] = [];
  /** The moon's place in its month at each of them. */
  readonly moons: (number | undefined)[] = [];
  artsMade = 0;
  artsDisposed = 0;
  unhooked = 0;
  listener: WallListener | null = null;
  readonly director: OpenWorldDirector;

  /** `bodies`: the dummies' world the civilians near the eye have bodies in; none: the crowd's art draws them all. `traffic`: the cars and lights on a fake field, as a host or solo player has them. */
  constructor(bodies: FakeBodyHost | null = null, police = false, traffic = false) {
    this.director = new OpenWorldDirector({
    ...idleOpenWorldPorts(),
    inOpenWorld: () => this.open,
    isClient: () => this.client,
    inRoom: () => this.room,
    seed: () => this.seed,
    tier: () => this.tier,
    cars: () => this.cars,
    foot: (out) => {
      if (this.footAt === null) return false;
      Object.assign(out, this.footAt);
      return true;
    },
    actorPlace: (actor, out) => {
      if (actor !== 0 || this.footAt === null) return false;
      out.x = this.footAt.x;
      out.z = this.footAt.z;
      return true;
    },
    now: () => this.now,
    setDayHour: (hour, moon) => void (this.dayHours.push(hour), this.moons.push(moon)),
    eye: (ray) => Object.assign(ray, this.eye),
    throwFigure: (strike, look) => {
      this.thrown.push(strike);
      this.looks.push(look);
      const slot = this.thrown.length - 1;
      this.spawned.set(slot, 1);
      // With a dummies' world the figure lies in it, as the real pool's does: the table of dummies asks that world whether it is still out.
      bodies?.start(strike.x, strike.y, strike.z, 0, look, slot, 0, 0);
      return slot;
    },
    spawnOf: (slot) => this.spawnOf(slot),
    removeFigure: (slot, spawn) => {
      this.removed.push({ slot, spawn });
      bodies?.stop(slot);
      return true;
    },
    ...(bodies === null ? {} : { bodies }),
    ...(traffic ? { traffic: { ...new FakeField().ports, setFreeDrivers: () => {}, makeLights: () => ({ update: () => {}, darken: () => {}, dispose: () => {} }) } } : {}),
    ...(police ? { law: { solids: () => null, playerBusted: () => {}, sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: IDLE_FOOT_ARREST } } : {}),
    strikeWalker: (dirX, dirZ) => void this.strikes.push({ dirX, dirZ }),
    staggerWalker: (dirX, dirZ) => void this.staggers.push({ dirX, dirZ }),
    hookWallHits: (listener) => {
      this.listener = listener;
      return () => void this.unhooked++;
    },
    makeArt: (capacity) => {
      this.artsMade++;
      const crewsOwn = capacity === MEDICS.count || capacity === MAX_CARS;
      return { update: (poses, eyeX, _eyeZ, sight, wallDt, held) => void (crewsOwn || this.updates.push({ poses, eyeX, sight, wallDt, held: held ?? null })), dispose: () => void this.artsDisposed++ };
    },
    });
  }

  /** A frame: the sim steps `FRAME` s first (a host), then the frame. */
  frame(): void {
    this.director.step(FRAME);
    this.director.frame(FRAME);
  }

  crowd(): CivilianCrowd {
    return this.director["crowd"]!;
  }
}

function hostWithMap(bodies: FakeBodyHost | null = null, police = false, traffic = false): Harness {
  const harness = new Harness(bodies, police, traffic);
  harness.director.startOpenWorld(map);
  return harness;
}

/** The eye `away` m east of (x, z), as a player's is when he acts there: a knock farther than the art's range from every eye throws no ragdoll (`OpenWorldCulling.anyoneNear`). One frame, no step: the law's poses stay as set. */
function eyeNear(harness: Harness, x: number, z: number, away: number): void {
  harness.eye.eyeX = x + away;
  harness.eye.eyeZ = z;
  harness.director.frame(FRAME);
}

describe("given the open world's course up and a map given", () => {
  it("when the first frame comes, then the crowd is made at the population of the tier, drawn each frame from the eye, and the crowd link carries the tier above the seed", () => {
    const harness = hostWithMap();
    harness.eye.eyeX = 12;
    harness.frame();
    harness.frame();
    expect(harness.artsMade, "drawings made").toBe(ARTS_PER_CROWD);
    expect(harness.crowd().poses.count, "capacity at least the phone tier's residents").toBeGreaterThanOrEqual(POPULATION[0]);
    expect(harness.updates.length, "draws").toBe(2);
    expect(harness.updates[0]!.poses, "drew the crowd's own poses").toBe(harness.crowd().poses);
    expect(harness.updates[0]!.eyeX, "from the eye").toBe(12);
    expect(harness.updates[0]!.sight, "as the sight field sees it").toBe(harness.director.sight);
    expect(harness.updates[0]!.wallDt, "the frame's seconds").toBe(FRAME);
    expect(harness.director.link()?.seed, "the link's key").toBe(POPULATION_TIER.phone * CROWD_TIER_SCALE + SEED);
    expect(harness.listener, "wall hits heard").not.toBeNull();
  });

  it("when the device's population tier changes after the crowd is made (an FX tier picked mid-run), then the same crowd, drawings and link stay and its clock runs on; a new seed then makes a crowd of the new tier", () => {
    const harness = hostWithMap();
    harness.tier = POPULATION_TIER.desktop;
    harness.frame();
    const crowd = harness.crowd();
    for (let frame = 0; frame < 30; frame++) harness.frame();
    const seconds = crowd.crowdSeconds;
    expect(seconds, "control: the crowd's clock has run").toBeGreaterThan(0);
    for (const tier of [POPULATION_TIER.ultra, POPULATION_TIER.desktop]) {
      harness.tier = tier;
      harness.frame();
      expect(harness.crowd(), `the same crowd after a switch to tier ${tier}`).toBe(crowd);
      expect(harness.artsMade, "no drawing was remade").toBe(ARTS_PER_CROWD);
      expect(harness.artsDisposed, "no drawing was dropped").toBe(0);
      expect(crowd.crowdSeconds, "its clock was not restarted").toBeGreaterThan(seconds);
      expect(harness.director.link()?.seed, "the link's key").toBe(POPULATION_TIER.desktop * CROWD_TIER_SCALE + SEED);
    }
    harness.tier = POPULATION_TIER.ultra;
    harness.seed = SEED + 1;
    harness.frame();
    expect(harness.crowd(), "a new seed is a new crowd").not.toBe(crowd);
    expect(harness.director.link()?.seed, "of the device's tier now").toBe(POPULATION_TIER.ultra * CROWD_TIER_SCALE + SEED + 1);
  });

  it("when the Minds are on Auto and Auto says no for 30 frames (FX booting low), then yes, then no again, then the Minds go on at the first yes and stay on", () => {
    const harness = hostWithMap();
    let frames = 0;
    harness.director["ports"].mindsAuto = () => frames >= 30 && frames < 60;
    const told: boolean[] = [];
    const frame = vi.spyOn(OpenWorldMinds.prototype, "frame").mockImplementation((_crowd, _gaze, _eye, on) => void told.push(on));
    try {
      for (; frames < 90; frames++) harness.frame();
    } finally {
      frame.mockRestore();
    }
    const firstOn = told.indexOf(true);
    expect(firstOn, "control: the Minds were told on at some frame").toBeGreaterThan(0);
    expect(told.slice(0, firstOn).every((on) => !on), "off before Auto first said yes").toBe(true);
    expect(told.slice(firstOn).every((on) => on), `on from frame ${firstOn} to the last, through Auto's later no`).toBe(true);
    expect(told.length - firstOn, "frames on").toBeGreaterThan(30);
  });

  it("when the map is not given, or the course is not up, then there is no crowd and no link", () => {
    const noMap = new Harness();
    noMap.frame();
    expect(noMap.artsMade, "drawings without a map").toBe(0);
    expect(noMap.director.link(), "link without a map").toBeNull();
    const away = hostWithMap();
    away.open = false;
    away.frame();
    expect(away.artsMade, "drawings away from the course").toBe(0);
    expect(away.director.link(), "link away from the course").toBeNull();
  });

  it("when the sim steps, then the crowd's clock runs on the sim's seconds and the host's link reports them", () => {
    const harness = hostWithMap();
    harness.frame();
    for (let step = 0; step < 64; step++) harness.frame();
    expect(harness.director.crowdTime(), "crowd seconds after the 64 sim steps that found a crowd").toBeCloseTo(64 * FRAME, 9);
  });
});

/** The harness's crowd stepped until a person is shown, the director's clock brought to the crowd's, then framed until a shown person of no cast walks with nothing of the brain's to do (a cast member is no free person, and a brain clip outranks a hit's) and `suits`: that person. */
function shownOnTheHost(harness: Harness, suits: (resident: number) => boolean = () => true): number {
  harness.frame();
  const crowd = harness.crowd();
  harness.director["seconds"] = stepUntilShown(crowd, crowd.crowdSeconds);
  const { shown, activity } = crowd.poses;
  const ints = crowd.state.ints;
  for (let frame = 0; frame < 60 / FRAME; frame++) {
    for (let resident = 0; resident < crowd.poses.count; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      if (shown[resident] === 1 && activity[resident] === ACTIVITY.none && ints[base + RESIDENT_INT.species] === SPECIES.person && (ints[base + RESIDENT_INT.flags]! & FLAG.cast) === 0 && suits(resident)) return resident;
    }
    harness.frame();
  }
  throw new Error("no free person walked the fixture's streets in a minute");
}

/** A free shown person of the harness's crowd and a ray from `far` m off to 0.1 m beside her chest line (so a chest radius of 0 misses her) along which no building stands within `far` + 1 m and no other shown person is nearer: the first such person, of sixteen headings and then of four pitches down onto her (the fixture's streets end in buildings under 30 m, so a level ray seldom clears them), in that order; framed for up to a minute until one does (a person inside a place's box, as the fixture's lots cover some pavements, is out of reach from the street). */
function clearShot(harness: Harness, far: number): { resident: number; ray: LookRay } {
  const crowd = harness.crowd();
  const { shown, activity, x, z, feetY } = crowd.poses;
  const ints = crowd.state.ints;
  const ray = new LookRay();
  const met = { index: -1, along: 0 };
  for (let frame = 0; frame < 60 / FRAME; frame++, harness.frame()) {
    for (let resident = 0; resident < crowd.poses.count; resident++) {
      const base = resident * RESIDENT_INT_STRIDE;
      if (shown[resident] !== 1 || activity[resident] !== ACTIVITY.none || ints[base + RESIDENT_INT.species] !== SPECIES.person || (ints[base + RESIDENT_INT.flags]! & FLAG.cast) !== 0) continue;
      for (let pitch = 0; pitch < 4; pitch++) {
        for (let k = 0; k < 16; k++) {
          const level = detCos(pitch * 0.3);
          ray.dirX = detSin((k * Math.PI) / 8) * level;
          ray.dirY = -detSin(pitch * 0.3);
          ray.dirZ = detCos((k * Math.PI) / 8) * level;
          ray.eyeX = x[resident]! - ray.dirX * far + ray.dirZ * 0.1;
          ray.eyeY = feetY[resident]! + 1.3 - ray.dirY * far;
          ray.eyeZ = z[resident]! - ray.dirZ * far - ray.dirX * 0.1;
          if (placeMet(map, ray, 250, { index: -1, along: 0 }).along > far + 1 && chestMet(crowd.poses, crowd.poses.count, null, ray, 0.35, far + 1, met).index === resident) return { resident, ray };
        }
      }
    }
  }
  throw new Error(`no free person stood ${far} m down an open line in a minute`);
}

/** Harness frames until the director's clock reaches `seconds`. */
function frameUntil(harness: Harness, seconds: number): void {
  while (harness.director["seconds"] < seconds) harness.frame();
}

/** A shown resident of the host's crowd turned on the player standing east of her (a fight and a walker's bearing in the log), and the player 1 m east of her fight spot: the crowd second she squares up. */
function turnedOnHim(harness: Harness): number {
  // A child or someone on a trip by car turns on nobody.
  const resident = shownOnTheHost(harness, (person) => walksToFight(harness.crowd().state, person, tickAt(harness.director["seconds"])));
  const crowd = harness.crowd();
  const seconds = harness.director["seconds"];
  crowd["log"].logHostEvent(EVENT_KIND.fight, resident, seconds);
  crowd["log"].logHostEvent(EVENT_KIND.walker, WALKER_BEARING_STEPS / 4, seconds);
  crowd["log"].postBatch();
  const ints = crowd.state.ints;
  const base = resident * RESIDENT_INT_STRIDE;
  for (let frame = 0; frame < 20 / FRAME && ints[base + RESIDENT_INT.fightPartner] !== FIGHT_PLAYER; frame++) harness.frame();
  expect(ints[base + RESIDENT_INT.fightPartner], "control: she turned on him").toBe(FIGHT_PLAYER);
  harness.footAt = { x: ints[base + RESIDENT_INT.fightX]! / CENTIMETRES_PER_METRE + 1, z: ints[base + RESIDENT_INT.fightZ]! / CENTIMETRES_PER_METRE, velocityX: 0, velocityZ: 0 };
  // A walker comes back for him before her first blow; one at a door is there at once.
  return (ints[base + RESIDENT_INT.pathCount]! > 0 ? ints[base + RESIDENT_INT.asideTick]! - FIGHT_TICKS : ints[base + RESIDENT_INT.arriveTick]!) / DECISION_HZ;
}

/** Friends out together walk side by side, and a punch lands on the nearest: whether no one else is drawn within 3 m of `person`. */
function walksAlone(harness: Harness, person: number): boolean {
  const { x, z, shown } = harness.crowd().poses;
  return shown.every((there, other) => other === person || there === 0 || hypot2(x[other]! - x[person]!, z[other]! - z[person]!) > 3);
}

/** Whether the crowd's log holds a push of `resident` followed by a walker's bearing. */
function pushedByWalker(log: Float64Array, resident: number): boolean {
  for (let at = 0; at + 2 * EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.push && log[at + 1] === resident && log[at + EVENT_TRIPLE] === EVENT_KIND.walker) return true;
  return false;
}

/** The player's punch from a metre short of `resident`'s drawn spot, along +x at her. */
function punchAt(harness: Harness, resident: number): void {
  const poses = harness.crowd().poses;
  harness.director.punch(PLAYER, poses.x[resident]! - 1, poses.feetY[resident]!, poses.z[resident]!, 1, 0);
}

describe("given a host's screen of 60 frames a second over a sim of 80 steps", () => {
  /** Runs `frames` frames; every table's x and z as it is drawn, frame by frame, as the Auto camera aims by it, and as the last step left it and the frame leaves it. */
  function drawnFrames(frames: number) {
    const harness = hostWithMap(null, true);
    const { director } = harness;
    harness.frame();
    let [simmed, share] = [0, 1];
    director["ports"].stepShare = () => share;
    const read = (poses: CrowdPoses) => ({ x: poses.x.slice(), z: poses.z.slice(), yaw: poses.yaw.slice(), stride: poses.stride.slice(), feetY: poses.feetY.slice(), shown: poses.shown.slice() });
    type Read = ReturnType<typeof read>;
    const tables = { people: { drawn: [] as Read[], poses: director["crowd"]!.poses }, cops: { drawn: [] as Read[], poses: director["law"]!.copPoses }, medics: { drawn: [] as Read[], poses: director["medics"]!.poses } };
    // The rubbish truck's man walks by the crowd's clock, as he does at a stop.
    const collector = new CrewPose();
    vi.spyOn(director["serviceCars"], "collector").mockImplementation((crowd) => Object.assign(collector, { x: 1.8 * crowd.crowdSeconds, walked: 1.8 * crowd.crowdSeconds }));
    vi.spyOn(director["medics"]!["art"], "update").mockImplementation((poses) => void tables.medics.drawn.push(read(poses)));
    vi.spyOn(director["art"]!, "update").mockImplementation((poses) => void tables.people.drawn.push(read(poses)));
    vi.spyOn(director["law"]!["art"], "update").mockImplementation((poses) => void tables.cops.drawn.push(read(poses)));
    const aimed: Read[] = [];
    director.setAuto(true);
    vi.spyOn(director["auto"]!, "aim").mockImplementation(() => (aimed.push(read(tables.people.poses), read(tables.cops.poses)), true));
    const left: Read[][] = [];
    for (let frame = 1; frame <= frames; frame++) {
      while (simmed < frame / FRAME_HZ - 1e-9) {
        director.step(1 / QUIET_HZ);
        simmed += 1 / QUIET_HZ;
      }
      share = 1 - (simmed - frame / FRAME_HZ) * QUIET_HZ;
      const all = () => Object.values(tables).map(({ poses }) => read(poses));
      const stepped = all();
      director.aimAuto(camera, NO_SOLIDS, 1 / FRAME_HZ, NO_ORBIT);
      director.frame(1 / FRAME_HZ);
      left.push([...stepped, ...all()]);
    }
    director.stop();
    return { tables, aimed, left };
  }

  /** How far (m) each move of everybody who walks is off the mean of her moves before and after it, sorted. */
  function unevenness(drawn: { x: Float32Array; z: Float32Array; shown: Uint8Array }[]): number[] {
    const off: number[] = [];
    const move = (row: number, frame: number) => Math.hypot(drawn[frame]!.x[row]! - drawn[frame - 1]!.x[row]!, drawn[frame]!.z[row]! - drawn[frame - 1]!.z[row]!);
    for (let row = 0; row < drawn[0]!.x.length; row++) {
      for (let frame = 2; frame < drawn.length - 1; frame++) {
        const [before, now, after] = [move(row, frame - 1), move(row, frame), move(row, frame + 1)];
        if (drawn[frame]!.shown[row] === 1 && Math.min(before, now, after) > 0.005) off.push(Math.abs(now - (before + after) / 2));
      }
    }
    return off.sort((a, b) => a - b);
  }

  // mutation: sed -i 's/^    if (!client) this.showPeople(crowd.poses, this.ports.stepShare());//' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^      if (!client) this.copsBetween?.show(this.law.copPoses, this.ports.stepShare());//' src/game/engine/engine-openworld.ts
  // mutation: sed -i '/^      if (!client) this.medicsBetween?.show(this.medics.poses, this.ports.stepShare());/d' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^    if (people !== null) this.showPeople(people, share);//' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^    if (cops !== null) this.copsBetween?.show(cops, share);//' src/game/engine/engine-openworld.ts
  it("when people, foot cops and the rubbish truck's man walk, then nine moves in ten of theirs are within 1 mm of the moves beside them, and the Auto camera aims by where they are drawn", () => {
    const { tables, aimed } = drawnFrames(90);
    for (const [who, { drawn }] of Object.entries(tables)) {
      const off = unevenness(drawn);
      expect(off.length, `${who}: moves of walkers`).toBeGreaterThan(60);
      expect(off[Math.floor(off.length * 0.9)]!, `${who}: how uneven the moves are (m)`).toBeLessThan(0.001);
    }
    for (let frame = 0; frame < 90; frame++) {
      expect(firstMismatch(aimed[2 * frame]!.x, tables.people.drawn[frame]!.x), `frame ${frame}: the people the camera aims by`).toBeUndefined();
      expect(firstMismatch(aimed[2 * frame + 1]!.x, tables.cops.drawn[frame]!.x), `frame ${frame}: the cops`).toBeUndefined();
    }
  });

  // mutation: sed -i '/^    this.crowdBetween?.giveBack(crowd.poses);/d' src/game/engine/engine-openworld.ts
  // mutation: sed -i '/^      this.copsBetween?.giveBack(this.law.copPoses);/d' src/game/engine/engine-openworld.ts
  // mutation: sed -i '/^      this.medicsBetween?.giveBack(this.medics.poses);/d' src/game/engine/engine-openworld.ts
  it("when a frame has been drawn, then the people, the cops and the medics' table stand as the last step left them, bit for bit", () => {
    const { left, tables } = drawnFrames(30);
    let changed = 0;
    for (const [frame, [people, cops, medics, peopleAfter, copsAfter, medicsAfter]] of left.entries()) {
      for (const key of ["x", "z", "yaw", "stride", "feetY"] as const) {
        expect(firstMismatch(peopleAfter![key], people![key]), `frame ${frame}: the people's ${key}`).toBeUndefined();
        expect(firstMismatch(copsAfter![key], cops![key]), `frame ${frame}: the cops' ${key}`).toBeUndefined();
        expect(firstMismatch(medicsAfter![key], medics![key]), `frame ${frame}: the medics' ${key}`).toBeUndefined();
      }
      if (firstMismatch(tables.people.drawn[frame]!.x, people!.x) !== undefined) changed++;
    }
    expect(changed, "control: frames drawn between two steps").toBeGreaterThan(15);
  });
});

describe("given somebody who from this step on is drawn for her body, which stands 0.3 m beside her spot", () => {
  // mutation: sed -i '/^    this.bodies?.standOnBodies(people);/d' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^    this.isShown = true;/    this.isShown = share < 1;/' src/game/present/crowd-between.ts
  it("when the very next frame is drawn, half a step on or a whole one, then she stands on her body, for the Auto camera too, and her row is given back as the step left it", () => {
    const host = new FakeBodyHost();
    const harness = hostWithMap(host);
    const { director } = harness;
    harness.frame();
    stepUntilShown(harness.crowd());
    const { poses } = harness.crowd();
    let resident = shownResident(harness.crowd());
    for (let frames = 0; frames < BODY_WAIT_FRAMES && director["bodies"]!.slotOf(resident) < 0; frames++) {
      harness.eye.eyeX = poses.x[resident]!;
      harness.eye.eyeZ = poses.z[resident]!;
      harness.frame();
      host.advance(FRAME);
      if (poses.shown[resident] === 0) resident = shownResident(harness.crowd());
    }
    const body = host.bodies.get(director["bodies"]!.slotOf(resident))!;
    expect(body, "she has a body").toBeDefined();
    const seen: Record<string, number> = {};
    director.setAuto(true);
    vi.spyOn(director["auto"]!, "aim").mockImplementation(() => ((seen.aimed = poses.x[resident]!), true));
    vi.spyOn(director["art"]!, "update").mockImplementation((drawn) => void (seen.drawn = drawn.x[resident]!));
    for (const share of [0.5, 1]) {
      director["ports"].stepShare = () => share;
      director.step(FRAME);
      const stepped = poses.x[resident]!;
      director["bodies"]!.drawn[resident] = 0;
      body.x = stepped + 0.3;
      director.aimAuto(camera, NO_SOLIDS, FRAME, NO_ORBIT);
      expect(poses.x[resident], `share ${share}: her row after the camera's look`).toBe(stepped);
      director.frame(FRAME);
      expect(seen.aimed, `share ${share}: where the camera has her`).toBeCloseTo(body.x, 4);
      expect(seen.drawn, `share ${share}: where she is drawn`).toBeCloseTo(body.x, 4);
      expect(poses.x[resident], `share ${share}: her row after the frame`).toBe(stepped);
    }
    director.stop();
  });
});

describe("given the player on foot in the open world", () => {
  it("when the host steps, then the crowd has him as a body at the spot and with the velocity the ragdoll world gives, and when he is in a car again, then it has none", () => {
    const harness = hostWithMap();
    harness.frame();
    harness.footAt = { x: 5, z: 6, velocityX: 2, velocityZ: -1 };
    harness.frame();
    const { walkers } = harness.crowd();
    expect(firstMismatch([walkers.count, walkers.x[0], walkers.z[0], walkers.velocityX[0], walkers.velocityZ[0]], [1, 5, 6, 2, -1]), "walkers, and his spot and velocity").toBeUndefined();
    harness.footAt = null;
    harness.frame();
    expect(harness.crowd().walkers.count, "walkers after he is back in a car").toBe(0);
  });

  // mutation: sed -i 's/ => y > OFF_THE_STREET \&\& !underARoof/ => y > 99 \&\& !underARoof/' src/game/engine/engine-openworld.ts
  it("when he hangs 8 m up a ladder over the street, then nobody down there has him for a body: no one steps round him, no car stops for him, no swing reaches him", () => {
    const harness = hostWithMap();
    harness.frame();
    harness.footAt = { x: 5, y: 8, z: 6, velocityX: 0, velocityZ: 0 };
    harness.frame();
    expect(harness.crowd().walkers.count, "walkers with him up the ladder").toBe(0);
    harness.footAt = { x: 5, y: 1, z: 6, velocityX: 0, velocityZ: 0 };
    harness.frame();
    expect(harness.crowd().walkers.count, "walkers once he is down").toBe(1);
  });

  it("when the crowd is a client's, then it has him the same way", () => {
    const harness = hostWithMap();
    harness.client = true;
    harness.director.hear(POPULATION_TIER.phone * CROWD_TIER_SCALE + SEED, 500, 40, new Float64Array(0));
    harness.footAt = { x: 5, z: 6, velocityX: 2, velocityZ: -1 };
    harness.frame();
    const { walkers } = harness.crowd();
    expect(firstMismatch([walkers.count, walkers.x[0], walkers.velocityX[0]], [1, 5, 2]), "walkers, and his spot and velocity").toBeUndefined();
  });

  it("when a civilian who turned on him lands two swings inside four seconds, then he is staggered and on his feet; the third puts him down", () => {
    const harness = hostWithMap();
    const arrive = turnedOnHim(harness);
    frameUntil(harness, arrive + 0.4);
    expect([harness.staggers.length, harness.strikes.length], "after the first swing: staggers, knockdowns").toEqual([1, 0]);
    frameUntil(harness, arrive + 1.6);
    expect([harness.staggers.length, harness.strikes.length], "after the second").toEqual([2, 0]);
    frameUntil(harness, arrive + 2.8);
    expect(harness.strikes.length, "knockdowns after the third").toBe(1);
  });

  it("when he punches a drawn civilian a metre ahead, then a push is logged and she plays the hit clip; the third punch inside ten seconds knocks her out: hidden, thrown, the log ending with a knock", () => {
    const harness = hostWithMap();
    const c = shownOnTheHost(harness, (person) => walksAlone(harness, person));
    const crowd = harness.crowd();
    eyeNear(harness, crowd.poses.x[c]!, crowd.poses.z[c]!, 1);
    punchAt(harness, c);
    harness.frame();
    expect(crowd.poses.activity[c], "her clip").toBe(ACTIVITY.hit);
    expect(pushedByWalker(harness.director.eventLog(), c), "a push by a walker in the log").toBe(true);
    const thrown = harness.thrown.length;
    for (let blow = 1; blow < 3; blow++) {
      punchAt(harness, c);
      harness.frame();
    }
    expect(crowd.poses.shown[c], "shown").toBe(0);
    expect(harness.thrown.length - thrown, "figures thrown").toBe(1);
    const log = harness.director.eventLog();
    let lastKnock = -1;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.knock) lastKnock = log[at + 1]!;
    expect(lastKnock, "the log's last knock").toBe(c);
  });

  /** One grown-up or child of `age` alone in the street, and how often `blow` from 1.2 m off lands on her, across the front wall of a building or `open` m out from it. */
  function blowsAcross(age: number) {
    const harness = hostWithMap();
    const c = shownOnTheHost(harness, () => true);
    const { poses } = harness.crowd();
    poses.shown.fill(0);
    poses.shown[c] = 1;
    poses.age[c] = age;
    poses.feetY[c] = 0;
    const landed = vi.spyOn(harness.crowd(), "punched");
    const place = map.places.find(({ doorNode, host }) => doorNode >= 0 && host === undefined)!;
    const [cos, sin] = [detCos(place.yaw), detSin(place.yaw)];
    const across = 0.4 * place.width;
    const strike = (blow: Blow, open = 0): number => {
      landed.mockClear();
      const out = place.depth / 2 + open;
      poses.x[c] = place.x + cos * (out - 0.6) + sin * across;
      poses.z[c] = place.z - sin * (out - 0.6) + cos * across;
      harness.director.punch(PLAYER, place.x + cos * (out + 0.6) + sin * across, 0, place.z - sin * (out + 0.6) + cos * across, -cos, sin, blow);
      return landed.mock.calls.length;
    };
    return { harness, c, strike };
  }

  it("when a golf ball hits a child, then he hears its cry and the grown-up's answer near by, only the answer from afar if the ball was his, and nothing of somebody else's", () => {
    const harness = hostWithMap();
    const child = shownOnTheHost(harness, () => true);
    const { x, z } = harness.crowd().poses;
    const heard: string[] = [];
    Object.assign(harness.director["ports"], { golfHeads: { isClear: () => true, isInMenu: () => false, callOut: (_name: string, line: string, answer?: { line: string } | null) => void heard.push(answer ? `${line} | ${answer.line}` : line) } });
    const hears = (away: number, striker: number): string => {
      heard.length = 0;
      harness.footAt = { x: x[child]! + away, z: z[child]!, velocityX: 0, velocityZ: 0 };
      harness.director["hearBonk"](child, child + 1, striker);
      return heard.join();
    };
    expect(hears(10, -1), "near by").toMatch(/^Ow!.* \| Hey!/);
    expect(hears(90, PLAYER), "his own, from afar").toMatch(/^Hey!/);
    expect(hears(90, -1), "a resident's, from afar").toBe("");
  });

  it("when a golfer's ball meets his head, then she blames the wind, and with the police after him she has helped them; with a cop's hands on him he is no target", () => {
    const harness = hostWithMap();
    harness.footAt = { x: 5, z: 12, velocityX: 0, velocityZ: 0 };
    harness.director.frame(FRAME);
    const heard: string[] = [];
    Object.assign(harness.director["ports"], { golfHeads: { isClear: () => true, isInMenu: () => false, callOut: (_name: string, line: string) => void heard.push(line) } });
    const heads = harness.director["headPorts"](harness.crowd());
    for (const isHelp of [false, true]) heads.struck(PLAYER, 7, 5, 1.7, 12, 0, 1, isHelp);
    expect(heard[0]).toContain("the wind");
    expect(heard[1]).toMatch(/officer|helping|peace/);
    harness.director["grace"].pass(HEAD_GRACE_SECONDS);
    expect(heads.isFair(PLAYER), "control: on his own").toBe(true);
    Object.assign(harness.director, { law: { isHeld: () => true } });
    expect(heads.isFair(PLAYER), "held").toBe(false);
  });

  it("when he was just set down in the park and stands there, then after half a minute a golfer may go for his head, though the police still let small things pass", () => {
    const harness = hostWithMap();
    harness.footAt = { x: 5, z: 12, velocityX: 0, velocityZ: 0 };
    harness.director.frame(FRAME);
    const heads = harness.director["headPorts"](harness.crowd());
    harness.director.giveGrace(PLAYER);
    for (let second = 1; second < HEAD_GRACE_SECONDS; second++) harness.director.step(1);
    expect(heads.isFair(PLAYER), "a second before").toBe(false);
    harness.director.step(1.5);
    expect(heads.isFair(PLAYER), "half a second after").toBe(true);
    expect(harness.director["grace"].has(PLAYER), "the police's grace").toBe(true);
  });

  it("when a wall stands between him and somebody, then neither fist, bat nor golf club reaches her; in the open all three do", () => {
    for (const held of [HELD.none, HELD.bat, HELD.golfClub]) {
      // Somebody new for each: a fist and a bat together already knock her out.
      const { strike } = blowsAcross(40);
      expect(strike(blowOf(held)), `${held} through the wall`).toBe(0);
      expect(strike(blowOf(held), 3), `${held} in the open`).toBe(1);
    }
  });

  it("when he swings a bat or a golf club at a child, then it goes past and the child runs from it", () => {
    for (const held of [HELD.bat, HELD.golfClub]) {
      const { harness, c, strike } = blowsAcross(9);
      expect(strike(blowOf(held), 3), `${held}: blows on the child`).toBe(0);
      const log = harness.director.eventLog();
      let scared = 0;
      for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.scared && log[at + 1] === c) scared++;
      expect(scared, `${held}: the child is told to run`).toBe(1);
    }
  });

  it("when a rifle's ray passes a drawn civilian's chest 30 m off, then she is hidden and thrown and the log ends with a knock", () => {
    const harness = hostWithMap();
    shownOnTheHost(harness);
    const { resident: c, ray } = clearShot(harness, 30);
    eyeNear(harness, ray.eyeX, ray.eyeZ, 0);
    const crowd = harness.crowd();
    const poses = crowd.poses;
    expect(placeMet(map, ray, 250, { index: -1, along: 0 }).along, "control: no building in the way (m)").toBeGreaterThan(31);
    const thrown = harness.thrown.length;
    expect(harness.director.shoot(PLAYER, ray, WEAPONS.rifle), "how far the shot went (m)").toBeCloseTo(30, 1);
    harness.frame();
    expect(poses.shown[c], "shown").toBe(0);
    expect(harness.thrown.length - thrown, "figures thrown").toBe(1);
    const log = harness.director.eventLog();
    let lastKnock = -1;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.knock) lastKnock = log[at + 1]!;
    expect(lastKnock, "the log's last knock").toBe(c);
  });

  it("when a building stands between the ray's eye and a civilian, then the shot stops at the wall and she walks on", () => {
    const harness = hostWithMap();
    const c = shownOnTheHost(harness);
    const poses = harness.crowd().poses;
    const chest = { x: poses.x[c]!, y: poses.feetY[c]! + 1.3, z: poses.z[c]! };
    let place = map.places[0]!;
    for (const entry of map.places) if (entry.doorNode >= 0 && (place.doorNode < 0 || hypot2(entry.x - chest.x, entry.z - chest.z) < hypot2(place.x - chest.x, place.z - chest.z))) place = entry;
    const away = hypot2(place.x - chest.x, place.z - chest.z);
    const beyond = away + hypot2(place.depth, place.width) / 2 + 5;
    const ray = new LookRay();
    ray.eyeX = chest.x + ((place.x - chest.x) / away) * beyond;
    ray.eyeY = chest.y;
    ray.eyeZ = chest.z + ((place.z - chest.z) / away) * beyond;
    ray.dirX = (chest.x - ray.eyeX) / beyond;
    ray.dirY = 0;
    ray.dirZ = (chest.z - ray.eyeZ) / beyond;
    expect(harness.director.shoot(PLAYER, ray, WEAPONS.rifle), "how far the shot went (m)").toBeLessThan(beyond - 0.5);
    harness.frame();
    expect(poses.shown[c], "she is still shown").toBe(1);
  });

  it("when a rifle is fired from the middle of a building at its wall, with open ground beyond, then the shot goes no farther than the wall", () => {
    const harness = hostWithMap();
    harness.frame();
    /** A level ray from the middle of `entry` toward its street face (local x +). */
    const outward = (entry: (typeof map.places)[number]): LookRay => {
      const ray = new LookRay();
      ray.eyeX = entry.x;
      ray.eyeY = 1.3;
      ray.eyeZ = entry.z;
      ray.dirX = detCos(entry.yaw);
      ray.dirY = 0;
      ray.dirZ = -detSin(entry.yaw);
      return ray;
    };
    // The fixture's boxes crowd each other: the building is one with no other box within 5 m past its street wall, so only its own wall can stop the shot there.
    const index = map.places.findIndex((entry) => entry.doorNode >= 0 && placeMet(map, outward(entry), entry.depth / 2 + 5, { index: -1, along: 0 }).index < 0);
    expect(index, "control: a building with open ground past its street wall").toBeGreaterThanOrEqual(0);
    const place = map.places[index]!;
    expect(harness.director.shoot(PLAYER, outward(place), WEAPONS.rifle), "how far the shot went (m)").toBeLessThanOrEqual(place.depth / 2 + 0.01);
  });
});

describe("given the hook aimed at the drawn people of the open world", () => {
  /** A ray 5 m short of (x, feetY + chest, z) along +x, at chest height. */
  function rayAtChest(x: number, feetY: number, z: number): LookRay {
    const ray = new LookRay();
    ray.eyeX = x - 5;
    ray.eyeY = feetY + CHEST_HEIGHT;
    ray.eyeZ = z;
    ray.dirX = 1;
    ray.dirZ = 0;
    return ray;
  }

  /** A solo host with bodies and police, stepped until its crowd shows people: the law has stepped under authority by then. */
  function hostWithBodies(): Harness {
    const harness = hostWithMap(new FakeBodyHost(), true);
    shownOnTheHost(harness);
    return harness;
  }

  /** The crowd's knocks of foot cops in the director's log. */
  function copKnocks(harness: Harness): number[] {
    const log = harness.director.eventLog();
    const cops: number[] = [];
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.copDown) cops.push(log[at + 1]!);
    return cops;
  }

  /** Foot cop 2 on his beat, the player's eye 5 m from him; his chest under a sight line names him. */
  function copInSight(harness: Harness): { person: number; cop: number } {
    const cop = 2;
    const { copPoses } = harness.director["law"]!;
    for (let frame = 0; frame < 30 / FRAME && copPoses.shown[cop] === 0; frame++) harness.frame();
    eyeNear(harness, copPoses.x[cop]!, copPoses.z[cop]!, 5);
    harness.frame();
    return { person: harness.crowd().poses.bodies + cop, cop };
  }

  /** `seconds` of frames, the bodies moving as they are steered; `each` after every one. */
  function walkOn(harness: Harness, fake: FakeBodyHost, seconds: number, each: () => void = () => {}): void {
    for (let frame = 0; frame < seconds / FRAME; frame++) {
      harness.frame();
      fake.advance(FRAME);
      each();
    }
  }

  /** Somebody of the crowd with a body goes down, felled by whoever is in pool slot `runner` (-1: nobody); a cop stands `copGap` m from her. The chase of the player, and whether her fall in the log is for others to tell of. */
  function felledBy(runner: number, copGap: number): { isChased: boolean; isForOthers: boolean } {
    const fake = new FakeBodyHost();
    const harness = hostWithMap(fake, true);
    shownOnTheHost(harness);
    const crowd = harness.crowd();
    const law = harness.director["law"]!;
    const who = clearShot(harness, 4).resident;
    const at = { x: crowd.poses.x[who]!, z: crowd.poses.z[who]! };
    harness.footAt = { x: at.x - 1, z: at.z, velocityX: 6, velocityZ: 0 };
    eyeNear(harness, at.x, at.z, 3);
    harness.director["grace"].spend(0, harness.footAt.velocityX, GRACE_SECONDS);
    const slot = harness.director.hookBody(who);
    expect(slot, "control: she has a body").toBeGreaterThanOrEqual(0);
    for (let cop = 0; cop < 3; cop++) law["scene"].foot.walkers.place(cop, at.x + (cop === 0 ? copGap : 400), at.z);
    fake.bodies.get(slot)!.standing = false;
    if (runner >= 0) fake.runners.set(slot, runner);
    for (let frame = 0; frame < 1.2 / FRAME; frame++) harness.frame();
    const log = harness.director.eventLog();
    let fell = -1;
    for (let entry = 0; entry + EVENT_TRIPLE <= log.length; entry += EVENT_TRIPLE) if (log[entry] === EVENT_KIND.fell && log[entry + 1] === who) fell = entry;
    expect(fell, "control: her fall is in the log").toBeGreaterThanOrEqual(0);
    return { isChased: law["scene"].footChaseOf({ cops: 0, hold: 0, left: 0 }), isForOthers: log[fell + 3 * EVENT_TRIPLE] === EVENT_KIND.walker && log[fell + 3 * EVENT_TRIPLE + 2] === log[fell + 2] };
  }

  it("when he runs into somebody and she falls, then a cop beside her comes for him; with no cop near, her fall is told as one for others to report; nobody ran into her, neither", () => {
    expect(felledBy(WALKER_SLOT, 5), "a cop beside her").toEqual({ isChased: true, isForOthers: false });
    expect(felledBy(WALKER_SLOT, 400), "no cop near").toEqual({ isChased: false, isForOthers: true });
    expect(felledBy(-1, 5), "she fell by herself").toEqual({ isChased: false, isForOthers: false });
  });

  it("when the sight line passes a foot cop's chest, then the reticle names him, and the fire has him on his feet in a body of his own: nobody is thrown, no peer hears a knock, his art draws him no more", () => {
    const harness = hostWithBodies();
    const { person, cop } = copInSight(harness);
    const cops = harness.director["law"]!.copPoses;
    const met = { index: -1, along: 0 };
    harness.director.hookMet(rayAtChest(cops.x[cop]!, cops.feetY[cop]!, cops.z[cop]!), 60, met);
    expect(met.index, "the cop's number past the crowd's").toBe(person);
    const thrown = harness.thrown.length;
    const slot = harness.director.hookBody(met.index);
    const bodies = harness.director["bodies"]!;
    expect(slot, "the body's pool slot").toBe(bodies.slotOf(personOf(BODY_KIND.cop, cop, harness.crowd().poses.bodies)));
    expect(slot, "a slot").toBeGreaterThanOrEqual(0);
    expect(harness.thrown.length - thrown, "figures thrown").toBe(0);
    expect(copKnocks(harness), "knocks peers hear").toHaveLength(0);
    expect(bodies.heldOf[BODY_KIND.cop]![cop], "a body stands for him").toBe(1);
  });

  it("when a cop on his beat hangs on a cable, then he pulls at it and his place in the law goes no farther than his body lets it; cut loose he walks on from there, and is himself again within 15 s, with no jump", () => {
    const fake = new FakeBodyHost();
    const harness = hostWithMap(fake, true);
    shownOnTheHost(harness);
    const { person, cop } = copInSight(harness);
    const cops = harness.director["law"]!.copPoses;
    const slot = harness.director.hookBody(person);
    fake.ropedSlots.add(slot);
    const body = fake.bodies.get(slot)!;
    const at = { x: body.x, z: body.z };
    let pulled = 0;
    let farthest = 0;
    walkOn(harness, fake, 12, () => {
      if (body.speed > 0.2) pulled++;
      Object.assign(body, at);
      farthest = Math.max(farthest, hypot2(cops.x[cop]! - at.x, cops.z[cop]! - at.z));
    });
    expect(pulled, "frames he pulls at the cable").toBeGreaterThan(60);
    expect(farthest, "how far his place goes from his body (m)").toBeLessThan(1.2);
    expect(body.out, "still his body").toBe(true);
    fake.ropedSlots.delete(slot);
    let gap = Infinity;
    let took = 0;
    walkOn(harness, fake, 15, () => {
      if (!body.out) return;
      took += FRAME;
      gap = hypot2(cops.x[cop]! - body.x, cops.z[cop]! - body.z);
    });
    expect(body.out, "his body is let go").toBe(false);
    expect(took, "how long he had it after the cut (s)").toBeGreaterThan(0);
    expect(gap, "how far his drawn self stands from where his body last was (m)").toBeLessThan(0.7);
    expect([cops.shown[cop], harness.director["bodies"]!.heldOf[BODY_KIND.cop]![cop]], "drawn, by his art").toEqual([1, 0]);
  });

  it("when a car knocks down a cop who has a body, then that body goes down as the thrown cop he is, with the cable on it, and no second one is thrown", () => {
    const fake = new FakeBodyHost();
    const harness = hostWithMap(fake, true);
    shownOnTheHost(harness);
    const { person, cop } = copInSight(harness);
    const slot = harness.director.hookBody(person);
    fake.ropedSlots.add(slot);
    harness.frame();
    const thrown = harness.thrown.length;
    const law = harness.director["law"]!;
    const cops = law.copPoses;
    vi.spyOn(law["scene"], "takeCopStrikes").mockReturnValueOnce([felled(cop, cops.x[cop]!, 0, cops.z[cop]!, 0, 1, blankStrike())]);
    law.throwTakedowns();
    expect(fake.left.join(), "the body left lying").toBe(String(slot));
    expect(harness.thrown.length - thrown, "figures thrown beside it").toBe(0);
    expect(harness.director["bodies"]!.count(), "bodies steered on").toBe(0);
    expect(fake.stopped, "bodies taken away").not.toContain(slot);
  });

  it("when the sight line passes a kneeling medic's chest, then the reticle names him, and the fire has him on his feet in a body of his own, thrown nowhere", () => {
    const harness = hostWithBodies();
    const { poses } = harness.director["medics"]!;
    poses.shown[1] = 1;
    poses.x[1] = 5000;
    poses.z[1] = 5000;
    const people = harness.crowd().poses.bodies;
    const met = { index: -1, along: 0 };
    harness.eye.eyeX = 5005;
    harness.eye.eyeZ = 5000;
    harness.director.hookMet(rayAtChest(5000, 0, 5000), 60, met);
    expect(met.index, "the medic's number past the cops'").toBe(people + FOOT_COP_COUNT + 1);
    const thrown = harness.thrown.length;
    expect(harness.director.hookBody(met.index), "his body's slot").toBeGreaterThanOrEqual(0);
    expect(harness.thrown.length - thrown, "figures thrown").toBe(0);
    expect(harness.director["bodies"]!.heldOf[BODY_KIND.medic]![1], "a body stands for him").toBe(1);
    expect(harness.director["medics"]!["taken"][1], "still one of his crew").toBe(0);
  });

  it("when the fire takes a civilian, then a body is stood for her and the law is told to let her out of any arrest", () => {
    const harness = hostWithBodies();
    const c = shownOnTheHost(harness);
    const released = vi.spyOn(harness.director["law"]!, "releaseSuspect");
    expect(harness.director.hookBody(c), "a body for her").toBeGreaterThanOrEqual(0);
    expect(released).toHaveBeenCalledWith(c);
  });

  // mutation: sed -i 's/^      crowd.befell?.(index, OUT_HOW.work);$//' src/game/engine/engine-openworld.ts
  it("when the fire takes a civilian, then the crew that has her out on repairs is told, so that she comes off them", () => {
    const harness = hostWithBodies();
    const c = shownOnTheHost(harness);
    const told: number[] = [];
    harness.crowd().befell = (resident) => void told.push(resident);
    expect(harness.director.hookBody(c), "a body for her").toBeGreaterThanOrEqual(0);
    expect(told.join(), "whom it befell").toBe(String(c));
  });

  it("when the fire takes a civilian, then the host logs her release from the police for every peer's law", () => {
    const harness = hostWithBodies();
    const c = shownOnTheHost(harness);
    expect(harness.director.hookBody(c), "a body for her").toBeGreaterThanOrEqual(0);
    const log = harness.director.eventLog();
    const spared: number[] = [];
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.spared) spared.push(log[at + 1]!);
    expect(spared.length, "releases logged").toBe(1);
    expect(spared[0], "the resident released").toBe(c);
  });

  it("when the fire takes a civilian, then the interior's floor is held at her drawn spot before her body is stood", () => {
    const harness = hostWithBodies();
    const c = shownOnTheHost(harness);
    const { poses } = harness.crowd();
    const calls: string[] = [];
    harness.director["interiors"] = { update: () => {}, holdFloorAt: (x, z) => void calls.push(`floor ${x === poses.x[c] && z === poses.z[c]}`), isBuiltAt: () => true, dispose: () => {} };
    const bodies = harness.director["bodies"]!;
    const stand = bodies.stand.bind(bodies);
    bodies.stand = (...asked) => {
      calls.push("stand");
      return stand(...asked);
    };
    harness.director.hookBody(c);
    expect(calls.join(", "), "the order").toBe("floor true, stand");
  });

  /** A shown civilian with no body, her look word made `species`, and a ray at her chest (a person's, or an animal's own, lower). */
  function aimedAt(harness: Harness, species: number): { c: number; ray: LookRay } {
    const c = shownOnTheHost(harness);
    harness.director["bodies"]!.dispose();
    const { poses } = harness.crowd();
    poses.look[c] = ((species << LOOK.speciesShift) | (poses.look[c]! & ((1 << LOOK.speciesShift) - 1))) >>> 0;
    return { c, ray: rayAtChest(poses.x[c]!, poses.feetY[c]! + chestOver(poses, c) - CHEST_HEIGHT, poses.z[c]!) };
  }

  // mutation: sed -i 's/^  return CHEST_OF_SPECIES\[poses.look\[row\]! >>> LOOK.speciesShift\]! \* sizeOf(poses, row);/  return CHEST_OF_SPECIES[0]!;/' src/game/ai/civilians/crowd-poses.ts
  it("when the sight line passes a cat's or a dog's chest, then the reticle names it as it names a person there, and a body of its own size is stood for it", () => {
    const harness = hostWithBodies();
    const person = aimedAt(harness, SPECIES.person);
    const met = { index: -1, along: 0 };
    harness.director.hookMet(person.ray, 60, met);
    expect(met.index, "control: a person there is named").toBe(person.c);
    for (const species of [SPECIES.cat, SPECIES.dog]) {
      const animal = aimedAt(harness, species);
      harness.director.hookMet(animal.ray, 60, met);
      expect(met.index, `species ${species}`).toBe(animal.c);
      expect(harness.director.hookBody(animal.c), `species ${species}: a body on the hook`).toBeGreaterThanOrEqual(0);
    }
  });

  it("when no body can be stood for her (every one on a cable), then the reticle names no civilian, and names her once one can", () => {
    const harness = hostWithBodies();
    const { c, ray } = aimedAt(harness, SPECIES.person);
    const met = { index: -1, along: 0 };
    const canStand = vi.spyOn(harness.director["bodies"]!, "canStand").mockReturnValue(false);
    harness.director.hookMet(ray, 60, met);
    expect(met.index, "none can be stood").toBe(-1);
    canStand.mockReturnValue(true);
    harness.director.hookMet(ray, 60, met);
    expect(met.index, "one can").toBe(c);
  });

  it("when an actor's ray is asked about and a body is stood for her, then the pool is asked from that actor's eye, not the local player's", () => {
    const harness = hostWithBodies();
    const { c, ray } = aimedAt(harness, SPECIES.person);
    const canStand = vi.spyOn(harness.director["bodies"]!, "canStand");
    const stand = vi.spyOn(harness.director["bodies"]!, "stand");
    harness.director.hookMet(ray, 60, { index: -1, along: 0 });
    expect(canStand, "asked from the ray's eye").toHaveBeenCalledWith(ray.eyeX, ray.eyeZ);
    harness.director.hookBody(c, 123, 456);
    expect(stand.mock.calls[0]![2], "eye x").toBe(123);
    expect(stand.mock.calls[0]![3], "eye z").toBe(456);
  });

  it("when a guest's machine aims at a civilian, then it names her from the crowd mirror's poses, since it cannot know the host's body pool; the host with a full pool names no one for the same ray", () => {
    const harness = hostWithBodies();
    const { c, ray } = aimedAt(harness, SPECIES.person);
    const met = { index: -1, along: 0 };
    vi.spyOn(harness.director["bodies"]!, "canStand").mockReturnValue(false);
    harness.director.hookMet(ray, 60, met);
    expect(met.index, "the host with no body to stand").toBe(-1);
    harness.client = true;
    harness.director.hookMet(ray, 60, met);
    expect(met.index, "a guest's machine").toBe(c);
  });

  /** One foot cop shown at (x, z) on the ground, the others not: a person for a ray to meet. */
  function copOnlyAt(harness: Harness, x: number, z: number): number {
    const cops = harness.director["law"]!.copPoses;
    cops.shown.fill(0);
    cops.shown[1] = 1;
    cops.x[1] = x;
    cops.z[1] = z;
    cops.feetY[1] = 0;
    return harness.crowd().poses.bodies + 1;
  }

  /** A building a chest-high ray, level along its own depth axis from 40 m out, enters first: the ray, and the point `behind` m past its middle on the ray's line. */
  function buildingAhead(): { ray: LookRay; middle: THREE.Vector2; past: (behind: number) => THREE.Vector2 } {
    for (const [place, entry] of map.places.entries()) {
      if (entry.doorNode < 0) continue;
      const dirX = detCos(entry.yaw);
      const dirZ = -detSin(entry.yaw);
      const ray = new LookRay();
      ray.eyeX = entry.x - 40 * dirX;
      ray.eyeY = CHEST_HEIGHT;
      ray.eyeZ = entry.z - 40 * dirZ;
      ray.dirX = dirX;
      ray.dirZ = dirZ;
      if (placeMet(map, ray, 300, { index: -1, along: 0 }).index === place) return { ray, middle: new THREE.Vector2(entry.x, entry.z), past: (behind) => new THREE.Vector2(entry.x + behind * dirX, entry.z + behind * dirZ) };
    }
    throw new Error("the fixture map has no building a level ray enters first");
  }

  it("when another actor's ray passes a building and a cop stands 60 m behind it, then he is passed; the same ray as the host's own is not cut by footprints", () => {
    const harness = hostWithBodies();
    const { ray, past } = buildingAhead();
    const behind = past(60);
    const cop = copOnlyAt(harness, behind.x, behind.y);
    const met = { index: -1, along: 0 };
    harness.director.hookMet(ray, 300, met, true);
    expect(met.index, "another actor, a building in the way").toBe(-1);
    harness.director.hookMet(ray, 300, met, false);
    expect(met.index, "the host's own ray").toBe(cop);
  });

  it("when another actor's ray enters a building and a cop stands in its middle, then he is met", () => {
    const harness = hostWithBodies();
    const { ray, middle } = buildingAhead();
    const cop = copOnlyAt(harness, middle.x, middle.y);
    const met = { index: -1, along: 0 };
    harness.director.hookMet(ray, 300, met, true);
    expect(met.index).toBe(cop);
  });

  it("when a cop thrown down by a car is up again after his time, then the dummy thrown for him is the one taken away, and not before", () => {
    const harness = hostWithBodies();
    const { cop } = copInSight(harness);
    const scene = harness.director["law"]!["scene"];
    scene["downCop"](cop, felled(cop, scene.copPoses.x[cop]!, 0, scene.copPoses.z[cop]!, 0, 1, blankStrike()), harness.director["seconds"]);
    const slot = harness.thrown.length;
    harness.frame();
    expect(harness.thrown.length, "a dummy for him").toBe(slot + 1);
    for (let frame = 0; frame < Math.round((COP_DOWN_SECONDS - 5) / FRAME); frame++) harness.frame();
    expect(harness.removed.length, "still down").toBe(0);
    for (let frame = 0; frame < Math.round(10 / FRAME); frame++) harness.frame();
    expect(harness.removed.length, "dummies taken away").toBe(1);
    expect(harness.removed[0]!.slot, "the dummy thrown for him").toBe(slot);
  });
});

describe("given a 14-year-old suspect the police take down on the host, the eye near her", () => {
  // mutation: sed -i 's/^    dressOfRow(poses, strike.guard, look);/    dressOfRow(this.scene.copPoses, strike.guard, look);/' src/game/engine/engine-openworld-law.ts
  it("when the law throws her down, then the ragdoll wears her drawn clothes and marks and is her age, so she lies as tall as she ran", () => {
    const harness = hostWithMap(null, true);
    harness.frame();
    const crowd = harness.crowd();
    stepUntilShown(crowd, crowd.crowdSeconds);
    const suspect = shownResident(crowd);
    const { poses } = crowd;
    const x = poses.x[suspect]!;
    const z = poses.z[suspect]!;
    poses.age[suspect] = 14;
    eyeNear(harness, x, z, 1);
    const law = harness.director["law"]!;
    vi.spyOn(law["scene"], "takeStrikes").mockReturnValueOnce([felled(suspect, x, 0, z, 0, 1, blankStrike())]);
    law.throwTakedowns();
    const drawn: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
    dressOfRow(poses, suspect, drawn); // as the crowd's drawing dresses her: what she put on for the weather too
    expect(harness.thrown.length, "ragdolls thrown").toBe(1);
    expect(harness.thrown[0]!.guard, "the one thrown").toBe(suspect);
    expect(harness.looks[0]!.shirt, "her shirt").toBe(drawn.shirt);
    expect(harness.looks[0]!.marks, "her build, years and bruises").toBe(poses.marks[suspect]);
    expect(harness.looks[0]!.age, "her age").toBe(14);
  });
});

describe("given a crowd that has been made and the course is then left, or the seed changes", () => {
  it("when the course is left, then the drawing, the wall hook and the crowd's brain are let go, and the link is gone", () => {
    const harness = hostWithMap();
    harness.frame();
    const crowd = harness.crowd();
    harness.open = false;
    harness.frame();
    expect(harness.artsDisposed, "drawings disposed").toBe(ARTS_PER_CROWD);
    expect(harness.unhooked, "wall hooks let go").toBe(1);
    expect(crowd.usingWorker, "no worker left").toBe(false);
    expect(harness.director.link(), "link").toBeNull();
    harness.frame();
    expect(harness.artsDisposed, "disposed once").toBe(ARTS_PER_CROWD);
  });

  it("when the run's seed changes, then a new crowd starts from time zero on the new seed", () => {
    const harness = hostWithMap();
    for (let frame = 0; frame < 10; frame++) harness.frame();
    const first = harness.crowd();
    harness.seed = SEED + 1;
    harness.frame();
    expect(harness.crowd(), "a new crowd").not.toBe(first);
    expect(harness.artsMade, "drawings made").toBe(2 * ARTS_PER_CROWD);
    expect(harness.artsDisposed, "the old crowd's drawings disposed").toBe(ARTS_PER_CROWD);
    expect(harness.director.link()?.seed, "the new key").toBe(SEED + 1);
    expect(harness.director.crowdTime(), "clock restarted").toBeLessThanOrEqual(FRAME);
  });
});

describe("given a car on the host driving at a civilian, and a building hit", () => {
  function carAtSomeone(harness: Harness): void {
    harness.frame();
    const probe = harness.crowd();
    stepUntilShown(probe, probe.crowdSeconds);
  }

  it("when the car runs them down, then the ragdoll is thrown with the strike and they are gone from the drawn crowd", () => {
    const harness = hostWithMap();
    carAtSomeone(harness);
    const crowd = harness.crowd();
    const resident = shownResident(crowd);
    eyeNear(harness, crowd.poses.x[resident]!, crowd.poses.z[resident]!, 0);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    harness.cars = [car];
    for (let travelled = FRAME; travelled < 2 && harness.thrown.length === 0; travelled += FRAME) {
      place(travelled);
      harness.director.step(FRAME);
    }
    expect(firstMismatch(harness.thrown.map((strike) => strike.guard), [resident]), "ragdolls thrown, by civilian").toBeUndefined();
    expect(crowd.poses.shown[resident], "shown").toBe(0);
    const drawn: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
    dressOfRow(crowd.poses, resident, drawn);
    expect(drawn.marks, "control: her build, years or bruises show on her").not.toBe(0);
    expect(crowd.poses.colouring[resident], "control: she has a skin and hair of her own").not.toBe(0);
    expect(JSON.stringify(harness.looks[0]), "the thrown civilian's dress, build, marks and age are the drawn dummy's").toBe(JSON.stringify(drawn));
    expect(harness.looks[0]!.woman, "a woman is thrown a woman").toBe(crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] === GENDER.female);
    const log = harness.director.eventLog();
    let knocked = false;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) knocked ||= log[at] === EVENT_KIND.knock && log[at + 1] === resident;
    expect(knocked, "the knock of the civilian run down is in the log (the crowd may log pushes before it)").toBe(true);
  });

  it("when the car runs down a civilian who has a body near the eye, then her live body is knocked, nothing is thrown as a separate figure, and the art is told she is held", () => {
    const host = new FakeBodyHost();
    const harness = hostWithMap(host);
    carAtSomeone(harness);
    const crowd = harness.crowd();
    let resident = shownResident(crowd);
    // She may have just come out of her door (no body inside or at a building): the eye follows her until she has one.
    for (let frames = 0; frames < BODY_WAIT_FRAMES && harness.director["bodies"]!.slotOf(resident) < 0; frames++) {
      harness.eye.eyeX = crowd.poses.x[resident]!;
      harness.eye.eyeZ = crowd.poses.z[resident]!;
      harness.frame();
      host.advance(FRAME);
      if (crowd.poses.shown[resident] === 0) resident = shownResident(crowd);
    }
    expect(host.started.length, "she and anyone else near the eye have bodies").toBeGreaterThan(0);
    expect(harness.director["bodies"]!.slotOf(resident), "she has a body").toBeGreaterThanOrEqual(0);
    expect(harness.updates.at(-1)!.held?.[resident], "the art is told she is held by a body").toBe(1);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    harness.cars = [car];
    for (let travelled = FRAME; travelled < 2 && host.knocks.length === 0; travelled += FRAME) {
      place(travelled);
      harness.director.step(FRAME);
      host.advance(FRAME);
    }
    expect(host.knocks.map((knock) => knock.strike.guard), "bodies knocked, by civilian").toContain(resident);
    expect(harness.thrown.map((strike) => strike.guard), "no separate throw of her").not.toContain(resident);
    expect(crowd.poses.shown[resident], "the crowd has her down").toBe(0);
  });

  it("when the ambulance has loaded a civilian a car ran down far from the eye, then the figure thrown for her is the one taken away, from its slot", () => {
    const harness = hostWithMap();
    carAtSomeone(harness);
    const crowd = harness.crowd();
    const resident = shownResident(crowd);
    eyeNear(harness, crowd.poses.x[resident]!, crowd.poses.z[resident]!, 60);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    harness.cars = [car];
    for (let travelled = FRAME; travelled < 2 && harness.thrown.length === 0; travelled += FRAME) {
      place(travelled);
      harness.director.step(FRAME);
    }
    expect(harness.thrown.map((strike) => strike.guard), "thrown, by civilian").toContain(resident);
    for (let frame = 0; frame < 60; frame++) harness.director.step(FRAME);
    harness.director["removeVictim"](resident);
    expect(harness.removed.length, "one figure taken away").toBe(1);
    expect(harness.removed[0]!.slot, "the slot the throw gave").toBe(harness.thrown.findIndex((strike) => strike.guard === resident));
    expect(harness.removed[0]!.spawn, "the spawn the throw gave the slot").toBe(harness.spawnOf(harness.removed[0]!.slot));
    harness.director["removeVictim"](resident);
    expect(harness.removed.length, "taken away once").toBe(1);
  });

  it("when the ambulance has loaded a civilian whose live body lay, then that body goes and no figure is asked for", () => {
    const host = new FakeBodyHost();
    const harness = hostWithMap(host);
    carAtSomeone(harness);
    const crowd = harness.crowd();
    let resident = shownResident(crowd);
    for (let frames = 0; frames < BODY_WAIT_FRAMES && harness.director["bodies"]!.slotOf(resident) < 0; frames++) {
      harness.eye.eyeX = crowd.poses.x[resident]!;
      harness.eye.eyeZ = crowd.poses.z[resident]!;
      harness.frame();
      host.advance(FRAME);
      if (crowd.poses.shown[resident] === 0) resident = shownResident(crowd);
    }
    const slot = harness.director["bodies"]!.slotOf(resident);
    expect(slot, "she has a body").toBeGreaterThanOrEqual(0);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    harness.cars = [car];
    for (let travelled = FRAME; travelled < 2 && host.knocks.length === 0; travelled += FRAME) {
      place(travelled);
      harness.director.step(FRAME);
      host.advance(FRAME);
    }
    expect(host.knocks.length, "her body was knocked").toBeGreaterThan(0);
    harness.director["removeVictim"](resident);
    expect(host.stopped, "her body went").toContain(slot);
    expect(harness.removed.length, "no figure asked for").toBe(0);
  });

  it("when a car hits a building's face at the wreck speed, then the wall hook makes it a wreck event in the log", () => {
    const harness = hostWithMap();
    harness.frame();
    harness.frame();
    const house = map.places[harness.crowd().state.ints[RESIDENT_INT.home]!]!;
    harness.listener!(WRECK_SPEED, house.x + house.depth / 2 + 0.5, house.z);
    expect(harness.director.eventLog()[0], "kind of the first event").toBe(EVENT_KIND.wreck);
  });
});

describe("given a civilian a car is about to run down, with no player's car within 120 m of her", () => {
  /** A fresh host whose eye is `offset` m east of a shown civilian; a car runs her down. */
  function runDownWithEyeAt(offset: number): { harness: Harness; resident: number } {
    const harness = hostWithMap();
    harness.frame();
    const crowd = harness.crowd();
    stepUntilShown(crowd, crowd.crowdSeconds);
    const resident = shownResident(crowd);
    harness.eye.eyeX = crowd.poses.x[resident]! + offset;
    harness.eye.eyeZ = crowd.poses.z[resident]!;
    harness.frame();
    expect(crowd.poses.shown[resident], "control: she is still drawn before the car comes").toBe(1);
    const { car, place } = carAtWalker(crowd, resident, 6, 14);
    harness.cars = [car];
    for (let travelled = FRAME; travelled < 2 && crowd.poses.shown[resident] === 1; travelled += FRAME) {
      place(travelled);
      harness.director.step(FRAME);
    }
    return { harness, resident };
  }

  it("when the eye is 300 m from her, then no ragdoll is thrown, she is gone from the drawn crowd and the knock is in the log; and when the eye is 50 m from her, then the ragdoll is thrown", () => {
    const far = runDownWithEyeAt(300);
    const log = far.harness.director.eventLog();
    let knocked = false;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) knocked ||= log[at] === EVENT_KIND.knock && log[at + 1] === far.resident;
    expect(far.harness.thrown.length, "ragdolls thrown with the eye 300 m off").toBe(0);
    expect(far.harness.crowd().poses.shown[far.resident], "she is gone from the drawn crowd").toBe(0);
    expect(knocked, "the knock is in the log").toBe(true);
    const near = runDownWithEyeAt(50);
    expect(near.harness.thrown.length, "ragdolls thrown with the eye 50 m off").toBe(1);
    expect(near.harness.thrown[0]!.guard, "thrown for her").toBe(near.resident);
  });
});

describe("given a client that has heard nothing yet, and then the host's crowd message", () => {
  function clientHarness(): Harness {
    const harness = hostWithMap();
    harness.client = true;
    return harness;
  }

  it("when frames pass before the message, then there is no crowd, and when it comes, then the crowd is the host's seed and tier, and the clock is the host's clock behind by the interpolation delay", () => {
    const harness = clientHarness();
    harness.frame();
    expect(harness.artsMade, "drawings before the message").toBe(0);
    harness.director.hear(POPULATION_TIER.desktop * CROWD_TIER_SCALE + SEED, 500, 40, new Float64Array(0));
    harness.now += 2;
    harness.frame();
    expect(harness.crowd().poses.count, "capacity of the host's tier").toBeGreaterThanOrEqual(POPULATION[POPULATION_TIER.desktop]);
    expect(harness.director.link()?.seed, "the host's key").toBe(POPULATION_TIER.desktop * CROWD_TIER_SCALE + SEED);
    expect(harness.director.crowdTime(), "host's crowd seconds, run on two seconds, minus the delay").toBeCloseTo(40 + 2 - INTERP_DELAY, 9);
  });

  it("when the host's key changes, then the client's crowd is made again", () => {
    const harness = clientHarness();
    harness.director.hear(SEED, HOST_TIME, 0, new Float64Array(0));
    harness.frame();
    harness.director.hear(SEED + 1, HOST_TIME, 0, new Float64Array(0));
    harness.frame();
    expect(harness.artsMade, "drawings made").toBe(2 * ARTS_PER_CROWD);
    expect(harness.director.link()?.seed, "key").toBe(SEED + 1);
  });

  const HOST_KEY = POPULATION_TIER.desktop * CROWD_TIER_SCALE + SEED;
  /** The leaver's own scene seed: not the host's. */
  const OWN_SEED = SEED + 7;

  /** A client of `deviceTier`, its own scene seed another than the host's, that follows a desktop host's crowd 100 s in, with `events` in its log. */
  function following(deviceTier: number, events: readonly number[] = []): Harness {
    const harness = hostWithMap(null, true, true);
    harness.seed = OWN_SEED;
    harness.tier = deviceTier;
    harness.client = true;
    harness.director.hear(HOST_KEY, HOST_TIME, HOST_DAY_SECONDS, Float64Array.from(events));
    harness.frame();
    expect(harness.director["traffic"], "control: a client has no traffic of its own").toBeNull();
    return harness;
  }

  /** The client leaves its room and draws one frame as a solo player. */
  function leave(harness: Harness): void {
    harness.client = false;
    harness.frame();
  }

  it("when the client leaves the room, then the crowd is the one it followed, at the second it was, with traffic and patrol cars beside it, and it stays that one until the player's own seed changes, whose crowd is his own", () => {
    const harness = following(POPULATION_TIER.desktop);
    const followed = harness.crowd();
    const seconds = followed.crowdSeconds;
    expect(harness.director["law"]!.patrolling, "control: a client's police have no cars").toBe(false);
    leave(harness);
    expect(harness.crowd(), "the crowd").toBe(followed);
    expect(harness.director.crowdTime(), "its clock (s)").toBe(seconds);
    expect(harness.director["traffic"], "traffic").not.toBeNull();
    expect(harness.director["law"]!.patrolling, "the police have cars").toBe(true);
    expect(harness.director["tables"][BODY_KIND.cop], "the cops drawn for the host's records are the new police's").toBe(harness.director["law"]!.copPoses);
    for (let frame = 1; frame <= 30; frame++) {
      harness.frame();
      expect(harness.director.link()?.seed, `the key at frame ${frame}`).toBe(HOST_KEY);
    }
    expect(harness.crowd(), "the crowd a second on").toBe(followed);
    expect(harness.director.crowdTime(), "its clock a second on (s)").toBeCloseTo(seconds + 30 * FRAME, 6);
    harness.seed = OWN_SEED + 1;
    harness.frame();
    expect(harness.director.link()?.seed, "the key of the next scene").toBe(POPULATION_TIER.desktop * CROWD_TIER_SCALE + OWN_SEED + 1);
    expect(harness.crowd(), "the next scene's crowd").not.toBe(followed);
  });

  it("when a person stands or walks near the player as he leaves, then she is drawn at the same place just after, and a step on she is no more than a step from it", () => {
    const harness = following(POPULATION_TIER.desktop);
    const { poses } = harness.crowd();
    let near = -1;
    for (let tries = 0; near < 0 && tries < 7200; tries++) {
      harness.now += 0.5;
      harness.frame();
      near = poses.shown.findIndex((shown, person) => shown === 1 && poses.activity[person] === ACTIVITY.none);
    }
    expect(near, "control: a person is on the street").toBeGreaterThanOrEqual(0);
    const x = poses.x[near]!;
    const z = poses.z[near]!;
    leave(harness);
    expect(firstMismatch([harness.crowd().poses.shown[near], harness.crowd().poses.x[near], harness.crowd().poses.z[near]], [1, x, z]), "drawn, x, z just after").toBeUndefined();
    harness.frame();
    expect(harness.crowd().poses.shown[near], "still drawn a step on").toBe(1);
    expect(hypot2(harness.crowd().poses.x[near]! - x, harness.crowd().poses.z[near]! - z), "metres from there a step on").toBeLessThan(0.3);
  });

  it("when a phone leaves a desktop host's room, then the crowd is made again at the phone's population in the host's seed, brought to the same second with the host's events in its log, and stays that one", () => {
    const events = [EVENT_KIND.danger, 0, HOST_DAY_SECONDS / 2];
    const harness = following(POPULATION_TIER.phone, events);
    const followed = harness.crowd();
    const seconds = followed.crowdSeconds;
    expect(followed.poses.count, "control: it followed the host's tier").toBeGreaterThanOrEqual(POPULATION[POPULATION_TIER.desktop]);
    leave(harness);
    const kept = harness.crowd();
    expect(kept.poses.count, "the phone's population").toBeLessThan(POPULATION[POPULATION_TIER.desktop]);
    expect(harness.director.crowdTime(), "its clock (s)").toBe(seconds);
    expect(kept["advancedThrough"], "the tick its people have lived to").toBe(tickAt(seconds));
    expect(firstMismatch(harness.director.eventLog(), events), "its log").toBeUndefined();
    expect(harness.director["traffic"], "traffic").not.toBeNull();
    for (let frame = 1; frame <= 5; frame++) harness.frame();
    expect(harness.crowd(), "the crowd five frames on").toBe(kept);
    expect(harness.director.link()?.seed, "its key").toBe(POPULATION_TIER.phone * CROWD_TIER_SCALE + SEED);
  });

  it("when the leaver joins another room, then nothing changes until its host is heard, and then the city and the clock are that host's", () => {
    const harness = following(POPULATION_TIER.desktop);
    leave(harness);
    const kept = harness.crowd();
    harness.client = true;
    harness.frame();
    expect(harness.crowd(), "the crowd before the new host is heard").toBe(kept);
    const nextKey = POPULATION_TIER.desktop * CROWD_TIER_SCALE + SEED + 1;
    // A machine whose clock started later than the last host's.
    harness.director.hear(nextKey, HOST_TIME / 100, 30, new Float64Array(0));
    harness.frame();
    expect(harness.crowd(), "the crowd once he is heard").not.toBe(kept);
    expect(harness.director.link()?.seed, "his key").toBe(nextKey);
    expect(harness.director.crowdTime(), "his clock (s)").toBeCloseTo(30 - INTERP_DELAY, 9);
    expect(harness.director["traffic"], "no traffic of the guest's own").toBeNull();
  });

  it("when the player leaves before he heard the host's city, then his own is made plainly: his seed, his tier, the clock at its start", () => {
    const harness = hostWithMap();
    harness.seed = OWN_SEED;
    harness.client = true;
    harness.frame();
    leave(harness);
    expect(harness.director.link()?.seed, "his own key").toBe(POPULATION_TIER.phone * CROWD_TIER_SCALE + OWN_SEED);
    expect(harness.director.crowdTime(), "its clock (s)").toBe(0);
  });

  it("when a player with a city of his own leaves a room whose host he never heard, then his old crowd is dropped for a fresh one: its cars were the host's meanwhile", () => {
    const harness = hostWithMap();
    harness.frame();
    const own = harness.crowd();
    harness.client = true;
    harness.frame();
    harness.director.leaveRoom();
    leave(harness);
    expect(harness.crowd(), "the crowd").not.toBe(own);
    expect(harness.director.link()?.seed, "his own key").toBe(POPULATION_TIER.phone * CROWD_TIER_SCALE + SEED);
  });

  it("when a host closes his room after his device's tier has changed, then his city stays: the same crowd and key, its clock running on", () => {
    const harness = hostWithMap();
    harness.room = true;
    harness.frame();
    harness.frame();
    const crowd = harness.crowd();
    const seconds = crowd.crowdSeconds;
    harness.tier = POPULATION_TIER.desktop;
    harness.room = false;
    harness.frame();
    expect(harness.crowd(), "the crowd").toBe(crowd);
    expect(harness.director.link()?.seed, "its key").toBe(POPULATION_TIER.phone * CROWD_TIER_SCALE + SEED);
    expect(harness.director.crowdTime(), "its clock (s)").toBeCloseTo(seconds + FRAME, 9);
  });

  it("when the host's log tells of a knock and a car is by, then the client throws the civilian and the sim's own step does nothing", () => {
    const harness = clientHarness();
    const host = newCrowd(map, POPULATION[0], SEED);
    for (let seconds = 1; seconds <= HOST_DAY_SECONDS; seconds++) host.step(seconds, [], true);
    const seconds = stepUntilShown(host, HOST_DAY_SECONDS);
    const resident = shownResident(host);
    const { car } = carAtWalker(host, resident, 6, 14);
    harness.cars = [car];
    const knock = Float64Array.of(EVENT_KIND.knock, resident, seconds);
    harness.director.hear(SEED, HOST_TIME, seconds, knock);
    harness.director.step(FRAME);
    harness.frame();
    expect(harness.thrown.length, "the client's clock is behind the knock: nobody thrown yet").toBe(0);
    harness.now += 2 * INTERP_DELAY;
    harness.frame();
    expect(firstMismatch(harness.thrown.map((strike) => strike.guard), [resident]), "thrown by civilian once its clock reaches the knock").toBeUndefined();
    for (let frame = 0; frame < 8 / FRAME; frame++) {
      harness.now += FRAME;
      harness.director.frame(FRAME);
    }
    expect(harness.crowd().state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt, "the knock, ahead of the client's clock when it was heard, reached its society").toBe(FLAG.hurt);
  });
});

describe("given a look-at panel kept up four times a second", () => {
  it("when the eye looks at a civilian, then the panel names them once the period has passed, and keeps the same object while the text is the same", () => {
    const harness = hostWithMap();
    harness.frame();
    const crowd = harness.crowd();
    const seconds = stepUntilShown(crowd, crowd.crowdSeconds);
    const resident = shownResident(crowd);
    const { x, z, yaw } = crowd.poses;
    harness.eye.eyeX = x[resident]! - detSin(yaw[resident]!) * 8;
    harness.eye.eyeZ = z[resident]! - detCos(yaw[resident]!) * 8;
    harness.eye.eyeY = 1.5;
    harness.eye.dirX = detSin(yaw[resident]!);
    harness.eye.dirZ = detCos(yaw[resident]!);
    harness.eye.dirY = 0;
    expect(harness.director.lookAt(), "before the period").toBeNull();
    for (let frame = 0; frame < 64 / LOOK_HZ + 1; frame++) harness.director.frame(FRAME);
    const first = harness.director.lookAt();
    expect(first?.title.startsWith(residentNameText(crowd.state, resident)), `title ${first?.title}, seconds ${seconds}`).toBe(true);
    for (let frame = 0; frame < 64 / LOOK_HZ; frame++) harness.director.frame(FRAME);
    expect(harness.director.lookAt(), "the same object").toBe(first);
  });
});

describe("given the Auto camera asked for in the open world", () => {
  it("when Auto is switched on, then it is on across the first frame and has no subject to frame yet, and when it is switched off the regular camera keeps the view", () => {
    const harness = hostWithMap();
    harness.director.setAuto(true);
    harness.frame();
    expect(harness.director.autoOn, "Auto after the first frame").toBe(true);
    expect(harness.director.aimAuto(camera, NO_SOLIDS, FRAME, NO_ORBIT), "framing a subject before anyone is out").toBe(false);
    harness.director.setAuto(false);
    expect(harness.director.autoOn, "Auto after it is switched off").toBe(false);
  });
});

describe("given a client hearing the host's ambulance through its event log", () => {
  const CALLED_CAR = 5;
  const STATE_STEP = 4;

  /** A client whose host ran a civilian down: the knock and the call are in the log it hears, its car is by, and its clock is past the knock, so the civilian is thrown where he lay. */
  function knocked(traffic = false) {
    const harness = hostWithMap(null, false, traffic);
    harness.client = true;
    const host = newCrowd(map, POPULATION[0], SEED);
    for (let seconds = 1; seconds <= HOST_DAY_SECONDS; seconds++) host.step(seconds, [], true);
    const seconds = stepUntilShown(host, HOST_DAY_SECONDS);
    const resident = shownResident(host);
    harness.cars = [carAtWalker(host, resident, 6, 14).car];
    const log = [EVENT_KIND.knock, resident, seconds];
    harness.director.hear(SEED, HOST_TIME, seconds, Float64Array.from(log));
    harness.director.step(FRAME);
    harness.frame();
    harness.now += 2 * INTERP_DELAY;
    harness.frame();
    for (let frame = 0; frame < 8 / FRAME; frame++) {
      harness.now += FRAME;
      harness.frame();
    }
    log.push(EVENT_KIND.ambulance, resident, seconds + 10);
    return { harness, log, resident, seconds };
  }

  /** The host's log with an ambulance stage appended: its car and state. */
  function heardStage(world: ReturnType<typeof knocked>, car: number, state: number): void {
    world.log.push(EVENT_KIND.ambulanceStage, car * STATE_STEP + state, world.seconds + 20);
    world.harness.director.hear(SEED, HOST_TIME, world.seconds + 20, Float64Array.from(world.log));
    world.harness.now += FRAME;
    world.harness.frame();
  }

  it("when no stage has been heard, then no ambulance is out and the medics are not drawn", () => {
    const world = knocked();
    expect(world.harness.director.ambulanceState(), "state").toBe(0);
    expect(world.harness.director.ambulanceCar(), "car").toBe(-1);
    expect(Array.from(world.harness.director["medics"]!.poses.shown), "medics drawn").toEqual([0, 0, 0, 0]);
  });

  it("when the host's log says its ambulance is on its way, then the client reads that state and car, and the medics are not out yet", () => {
    const world = knocked();
    heardStage(world, CALLED_CAR, AMBULANCE.coming);
    expect(world.harness.director.ambulanceState(), "state").toBe(AMBULANCE.coming);
    expect(world.harness.director.ambulanceCar(), "car").toBe(CALLED_CAR);
    expect(world.harness.director["medics"]!.poses.shown[0], "a medic drawn").toBe(0);
  });

  it("when the log says it is loading, then both medics kneel where the civilian run down lay, and when it says idle, they are gone", () => {
    const world = knocked();
    const lay = world.harness.thrown.find((strike) => strike.guard === world.resident)!;
    expect(lay, "the civilian was thrown on the client").toBeDefined();
    heardStage(world, CALLED_CAR, AMBULANCE.coming);
    heardStage(world, CALLED_CAR, AMBULANCE.loading);
    const poses = world.harness.director["medics"]!.poses;
    expect(Array.from(poses.shown), "medics drawn").toEqual([1, 1, 0, 0]);
    expect((poses.x[0]! + poses.x[1]!) / 2, "x they kneel round").toBeCloseTo(lay.x, 4);
    expect((poses.z[0]! + poses.z[1]!) / 2, "z they kneel round").toBeCloseTo(lay.z, 4);
    heardStage(world, CALLED_CAR, AMBULANCE.idle);
    expect(Array.from(poses.shown), "medics drawn after it left").toEqual([0, 0, 0, 0]);
    expect(world.harness.director.ambulanceCar(), "car after it left").toBe(-1);
  });

  // mutation: sed -i 's/^    this.knockY\[resident\] = strike.y;/    this.knockY[resident] = 0;/' src/game/engine/engine-openworld.ts
  it("when the civilian was knocked down on a roof, then the medics kneel at the roof's height", () => {
    const world = knocked();
    const lay = world.harness.thrown.find((strike) => strike.guard === world.resident)!;
    const strikes = vi.spyOn(world.harness.director["crowd"]!, "takeStrikes").mockReturnValue([{ ...lay, y: 9 }]);
    heardStage(world, CALLED_CAR, AMBULANCE.coming);
    strikes.mockRestore();
    heardStage(world, CALLED_CAR, AMBULANCE.loading);
    const { feetY } = world.harness.director["medics"]!.poses;
    for (const medic of [0, 1]) expect(feetY[medic], `medic ${medic}'s feet (m)`).toBe(9);
  });

  it("when the client hears the call while the host's frames are fresh and the frames then stop for 2 s mid-loading, then its medics kneel where the call was heard; with the frames still fresh they are not drawn by the client", () => {
    const world = knocked();
    const lay = world.harness.thrown.find((strike) => strike.guard === world.resident)!;
    world.harness.director.hearBodies(makeBodyFrame());
    heardStage(world, CALLED_CAR, AMBULANCE.coming);
    heardStage(world, CALLED_CAR, AMBULANCE.loading);
    const poses = world.harness.director["medics"]!.poses;
    expect(poses.shown[0], "control: while the frames are fresh the host's pose records draw the medics, and it has none").toBe(0);
    for (let frame = 0; frame < 2 / FRAME; frame++) {
      world.harness.now += FRAME;
      world.harness.frame();
    }
    expect(poses.shown[0], "a medic kneels").toBe(1);
    expect((poses.x[0]! + poses.x[1]!) / 2, "x they kneel round").toBeCloseTo(lay.x, 4);
    expect((poses.z[0]! + poses.z[1]!) / 2, "z they kneel round").toBeCloseTo(lay.z, 4);
  });

  it("when the client leaves the room while the host's ambulance is loading, then an ambulance of his own sets out for where the civilian lies, and the log has it in place of the host's", () => {
    const world = knocked(true);
    const lay = world.harness.thrown.find((strike) => strike.guard === world.resident)!;
    heardStage(world, CALLED_CAR, AMBULANCE.coming);
    heardStage(world, CALLED_CAR, AMBULANCE.loading);
    world.harness.client = false;
    world.harness.frame();
    const scene = { x: NaN, z: NaN };
    expect(world.harness.director["traffic"]!.ambulanceScene(scene), "an ambulance is out").toBe(true);
    expect(scene.x, "x it is called to").toBeCloseTo(lay.x, 4);
    expect(scene.z, "z it is called to").toBeCloseTo(lay.z, 4);
    expect(world.harness.director.ambulanceState(), "its state").toBe(AMBULANCE.coming);
    world.harness.frame();
    const log = world.harness.director.eventLog();
    let subject = -1;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.ambulanceStage) subject = log[at + 1]!;
    expect(subject, "the newest stage in the log").toBe(world.harness.director.ambulanceCar() * STATE_STEP + AMBULANCE.coming);
  });

  // Seen in review, 2026-12-29: whoever joined a long evening saw the ambulance as a plain pickup.
  // mutation: sed -i 's/^    this.stages.tellAgain(this.crowd);$//' src/game/engine/engine-openworld.ts
  // mutation: sed -i 's/^    this.serviceCars.tellAgain(this.crowd);$//' src/game/engine/engine-openworld.ts
  it("when the full log has long dropped which cars are the bus and the ambulance, then the city sent to whoever joins now names both", () => {
    const world = knocked();
    heardStage(world, CALLED_CAR, AMBULANCE.loading);
    world.harness.client = false;
    world.harness.frame();
    world.harness.frame();
    const { director } = world.harness;
    const crowd = director["crowd"]!;
    director["serviceCars"].tell(crowd, SERVICE.bus, 3);
    for (let event = 0; event < EVENT_LOG_CAPACITY; event++) crowd.raiseEvent(EVENT_KIND.footChase, 0);
    const told = (): boolean[] => [EVENT_KIND.serviceCar, EVENT_KIND.ambulanceStage].map((kind) => director.eventLog().some((entry, at) => at % EVENT_TRIPLE === 0 && entry === kind));
    expect(told(), "control: the log names neither").toEqual([false, false]);
    expect(director.packedCity(), "control: this machine has the city").not.toBeNull();
    expect(told(), "the bus, the ambulance").toEqual([true, true]);
  });

  it("when the Auto camera is up while the host's ambulance is loading, then the client follows the ambulance's car", () => {
    const world = knocked();
    const ambulance = pooledCar(1);
    launch(ambulance, 40, 0, 0, 0, 0);
    ambulance.setSirens(true);
    world.harness.cars = [...world.harness.cars, ambulance];
    heardStage(world, 1, AMBULANCE.coming);
    heardStage(world, 1, AMBULANCE.loading);
    world.harness.director.setAuto(true);
    for (let frame = 0; frame < 2 / FRAME; frame++) {
      world.harness.now += FRAME;
      world.harness.frame();
    }
    expect(world.harness.director["auto"]!.subject?.kind, "kind of subject followed").toBe(SUBJECT.driver);
    expect(world.harness.director["auto"]!.subject?.id, "the car followed").toBe(1);
  });

  it("when the host steps with its own ambulance out, then its state is in the log for every guest", () => {
    const harness = hostWithMap();
    harness.frame();
    harness.frame();
    const crowd = harness.crowd();
    const stages = harness.director["stages"];
    stages.note(crowd, AMBULANCE.coming, CALLED_CAR, CALLED_CAR);
    stages.note(crowd, AMBULANCE.coming, CALLED_CAR, CALLED_CAR);
    const log = harness.director.eventLog();
    let stageEvents = 0;
    for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.ambulanceStage) stageEvents++;
    expect(stageEvents, "stage events after the same stage twice").toBe(1);
    expect(log[log.length - EVENT_TRIPLE + 1], "its subject: car and state").toBe(CALLED_CAR * STATE_STEP + AMBULANCE.coming);
  });
});

describe("given the open world's stage light following the crowd's clock", () => {
  /** Frames to run a whole number of crowd seconds (a game minute each) and a little over. */
  const framesFor = (crowdSeconds: number): number => Math.round(crowdSeconds / FRAME);
  const MINUTES_PER_HOUR = 60;
  /** Crowd seconds (game minutes) a home's share takes to rise to one person's, and to fall from it, with room to spare, and a day's ticks for a dwell that outlasts the row. */
  const FADE_MINUTES = 8;
  const NEXT_DAY_TICKS = TICKS_PER_GAME_DAY;
  /** An hour no imagined household is up (the households' midday), and one nearly every household is. */
  const QUIET_HOUR = 13;
  const EVENING_HOUR = 20;

  it("when frames pass, then the stage is told the hour once a game minute, not once a frame, and the hour is the crowd's start hour and the minutes since over sixty", () => {
    const harness = hostWithMap();
    const frames = framesFor(5);
    for (let at = 0; at < frames; at++) harness.frame();
    const minutes = Math.floor(harness.crowd().crowdSeconds) + 1;
    expect(harness.dayHours.length, "calls for the frames run").toBe(minutes);
    expect(harness.dayHours.length, "calls against frames").toBeLessThan(frames / 10);
    const start = harness.crowd().state.startHour;
    for (const [minute, hour] of harness.dayHours.entries()) expect(hour, `hour at minute ${minute}`).toBeCloseTo((start + minute / MINUTES_PER_HOUR) % 24, 9);
  });

  // mutation: sed -i 's/(crowd.state.startHour \* MINUTES_PER_GAME_HOUR + this.dayMinute)/this.dayMinute/' src/game/engine/engine-openworld.ts
  it("when the stage is told the hour, then the moon it is handed is the seed's at the city's days since its first midnight, so whoever holds the crowd's clock sees the same one", () => {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(3); at++) harness.frame();
    const { seed, startHour } = harness.crowd().state;
    expect(harness.moons.length, "a moon an hour told").toBe(harness.dayHours.length);
    for (const [minute, moon] of harness.moons.entries()) expect(moon, `at minute ${minute}`).toBeCloseTo(moonTurnAt(seed, (startHour + minute / MINUTES_PER_HOUR) / 24), 9);
  });

  it("when the open world is left, then the stage gets one null and no more, and comes back to the hour when it is entered again", () => {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(2); at++) harness.frame();
    const before = harness.dayHours.length;
    harness.open = false;
    harness.frame();
    harness.frame();
    expect(harness.dayHours.slice(before), "calls after leaving").toEqual([null]);
    harness.open = true;
    harness.director.startOpenWorld(map);
    harness.frame();
    expect(harness.dayHours.at(-1), "the hour again once the crowd is back").not.toBeNull();
  });

  /** The last hour the stage was told, as game minutes of the day. */
  const lastMinutes = (harness: Harness): number => Math.round(harness.dayHours.filter((hour): hour is number => hour !== null).at(-1)! * MINUTES_PER_HOUR);
  const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
  const modDay = (minutes: number): number => ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;

  it("when solo skips forward and back, then the crowd's clock lands at once on the next or the previous whole game hour (minus a day on: the society cannot run backwards), its society's tick with it, and the light one stage call each", () => {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(7.4); at++) harness.frame();
    const crowd = harness.crowd();
    const before = lastMinutes(harness);
    const startSeconds = harness.director.crowdTime();
    const calls = harness.dayHours.length;
    expect(harness.director.skipDay(1), "a forward skip is taken").toBe(true);
    expect(harness.dayHours.length, "one stage call").toBe(calls + 1);
    const forward = lastMinutes(harness);
    expect(forward % MINUTES_PER_HOUR, "lands on a whole hour").toBe(0);
    const ahead = modDay(forward - before);
    expect(ahead, "the next hour's start is under an hour ahead").toBeGreaterThan(0);
    expect(ahead, "the next hour's start is under an hour ahead").toBeLessThanOrEqual(MINUTES_PER_HOUR);
    expect(harness.director.crowdTime() - startSeconds, "the crowd's clock is the game minutes on, a crowd second each").toBe(ahead);
    expect(crowd.state.nextTick, "the society has lived to the new clock").toBe(tickAt(harness.director.crowdTime()));
    expect(harness.director.skipDay(-1), "a back skip is taken").toBe(true);
    expect(lastMinutes(harness), "from a whole hour, back is the hour before").toBe(modDay(forward - MINUTES_PER_HOUR));
    expect(harness.director.crowdTime() - startSeconds, "reached by living the day's other hours").toBe(ahead + MINUTES_PER_DAY - MINUTES_PER_HOUR);
    expect(crowd.state.nextTick, "the society's tick with it").toBe(tickAt(harness.director.crowdTime()));
    expect(harness.director.skipDay(-1), "again").toBe(true);
    expect(lastMinutes(harness), "and again").toBe(modDay(forward - 2 * MINUTES_PER_HOUR));
    expect(harness.dayHours.length, "one call a skip").toBe(calls + 3);
    expect(harness.crowd(), "the same crowd").toBe(crowd);
  });

  it("when a day's skips are made one after another, then twenty-four forward are a whole day on: the same hour, the clock a day later, and the minutes after a skip go on from the new hour", () => {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(2.2); at++) harness.frame();
    harness.director.skipDay(1);
    const landed = lastMinutes(harness);
    const landedSeconds = harness.director.crowdTime();
    for (let skip = 0; skip < 24; skip++) harness.director.skipDay(1);
    expect(lastMinutes(harness), "a day of skips lands on the same hour").toBe(landed);
    expect(harness.director.crowdTime() - landedSeconds, "a game day of crowd seconds on").toBe(MINUTES_PER_DAY);
    const calls = harness.dayHours.length;
    for (let at = 0; at < framesFor(1.2); at++) harness.frame();
    expect(harness.dayHours.length, "the next game minute calls the stage once").toBe(calls + 1);
    expect(modDay(lastMinutes(harness) - landed), "the light moved on by the game minute, from the skipped hour").toBeGreaterThan(0);
    expect(modDay(lastMinutes(harness) - landed), "the light moved on by the game minute, from the skipped hour").toBeLessThanOrEqual(2);
  });

  it("when a city opens a game day old, then its clock reads its start hour and its people are out and about; in a new one nobody has got anywhere yet", () => {
    const arrivedAway = (harness: Harness): number => {
      const { ints } = harness.crowd().state;
      const tick = tickAt(harness.director.crowdTime());
      let away = 0;
      for (let at = 0; at < ints.length; at += RESIDENT_INT_STRIDE) if (ints[at + RESIDENT_INT.species] === SPECIES.person && ints[at + RESIDENT_INT.place] !== ints[at + RESIDENT_INT.home] && ints[at + RESIDENT_INT.arriveTick]! <= tick) away++;
      return away;
    };
    const fresh = hostWithMap();
    const lived = hostWithMap();
    lived.director["ports"].livedSeconds = MINUTES_PER_DAY;
    for (const harness of [fresh, lived]) for (let at = 0; at < 2; at++) harness.frame();
    expect(lived.director.crowdTime() - fresh.director.crowdTime(), "a game day of crowd seconds on").toBe(MINUTES_PER_DAY);
    expect(lived.dayHours.at(-1), "the same hour").toBe(fresh.dayHours.at(-1));
    expect(arrivedAway(fresh), "control: people somewhere other than home in a new city").toBe(0);
    expect(arrivedAway(lived), "in one a day old").toBeGreaterThan(10);
  });

  it("when a skip is asked with no crowd, or before the crowd has stepped, then nothing is skipped; and after the open world is left and entered again, the new crowd's clock and light are its own", () => {
    const harness = hostWithMap();
    expect(harness.director.skipDay(1), "no crowd yet").toBe(false);
    harness.director.frame(FRAME);
    expect(harness.director.skipDay(1), "a crowd that has not stepped").toBe(false);
    expect(harness.director.crowdTime(), "its clock stands").toBe(0);
    for (let at = 0; at < framesFor(1.5); at++) harness.frame();
    const own = harness.dayHours.at(-1)!;
    harness.director.skipDay(1);
    expect(harness.dayHours.at(-1), "the skip moved the light").not.toBe(own);
    harness.open = false;
    harness.frame();
    harness.open = true;
    harness.director.startOpenWorld(map);
    harness.frame();
    harness.frame();
    const start = harness.crowd().state.startHour;
    expect(harness.dayHours.at(-1), "the crowd's own hour again").toBeCloseTo(start, 9);
    expect(harness.director.crowdTime(), "the new crowd's clock began at its first step").toBeCloseTo(FRAME, 9);
  });

  it("when this machine is in a room, host or client, then neither key skips anything: no stage call, and the crowd's clock and tick stand", () => {
    const host = hostWithMap();
    for (let at = 0; at < framesFor(2.2); at++) host.frame();
    const client = hostWithMap();
    client.client = true;
    client.director.hear(SEED, HOST_TIME, 40, new Float64Array(0));
    client.now += 2;
    client.frame();
    for (const harness of [host, client]) {
      harness.room = true;
      const calls = harness.dayHours.length;
      const seconds = harness.director.crowdTime();
      const tick = harness.crowd().state.nextTick;
      expect(harness.director.skipDay(1), "plus").toBe(false);
      expect(harness.director.skipDay(-1), "minus").toBe(false);
      expect(harness.dayHours.length, "no stage call").toBe(calls);
      expect(harness.director.crowdTime(), "the clock").toBe(seconds);
      expect(harness.crowd().state.nextTick, "the society's tick").toBe(tick);
    }
  });

  it("when the hour is set, then the light reads that hour, the crowd's clock is the matching minutes on, and setting it again moves nothing", () => {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(7.4); at++) harness.frame();
    const before = lastMinutes(harness);
    const startSeconds = harness.director.crowdTime();
    expect(harness.director.setHour(18.5), "taken").toBe(true);
    expect(lastMinutes(harness), "the light's last hour").toBe(18.5 * MINUTES_PER_HOUR);
    const ahead = modDay(18.5 * MINUTES_PER_HOUR - before);
    expect(harness.director.crowdTime() - startSeconds, "the crowd's clock is those game minutes on").toBe(ahead);
    const calls = harness.dayHours.length;
    const seconds = harness.director.crowdTime();
    expect(harness.director.setHour(18.5), "taken again").toBe(true);
    expect(harness.director.crowdTime(), "the clock stands").toBe(seconds);
    expect(lastMinutes(harness), "the light stands").toBe(18.5 * MINUTES_PER_HOUR);
    expect(harness.dayHours.length - calls, "one stage call at most").toBeLessThanOrEqual(1);
  });

  it("when the hour is set in a room, or before the first crowd frame, then it is refused and nothing moves", () => {
    const early = hostWithMap();
    expect(early.director.setHour(18.5), "no crowd yet").toBe(false);
    early.director.frame(FRAME);
    expect(early.director.setHour(18.5), "a crowd that has not stepped").toBe(false);
    expect(early.director.crowdTime(), "its clock stands").toBe(0);
    const room = hostWithMap();
    for (let at = 0; at < framesFor(2.2); at++) room.frame();
    room.room = true;
    const calls = room.dayHours.length;
    const seconds = room.director.crowdTime();
    expect(room.director.setHour(18.5), "in a room").toBe(false);
    expect(room.dayHours.length, "no stage call").toBe(calls);
    expect(room.director.crowdTime(), "the clock").toBe(seconds);
  });

  it("when the first game minute is lit, then each home's texel holds the share of the people awake in it, taken from the crowd's own state at that tick, and the shaders' grid is the map's", () => {
    const harness = hostWithMap();
    harness.frame();
    const crowd = harness.crowd();
    const awake = new Uint8Array(crowd.state.index.placeCount);
    const tick = tickAt(crowd.crowdSeconds);
    fillAwakeAtHomes(crowd.state, tick, awake);
    new ImaginedHouseholds(crowd.state).fill(tick, awake);
    expect(FACADE_HOMES_FRAME.value.z, "a grid for the map's homes").toBeGreaterThan(1);
    const data = FACADE_HOMES.value.image.data!;
    const frame = FACADE_HOMES_FRAME.value;
    let homes = 0;
    for (const [index, place] of map.places.entries()) {
      if (place.kind !== PLACE_KIND.home) continue;
      homes++;
      const cell = homeCell(place.x, place.z, frame.x, frame.y);
      const texel = data[cell.row * frame.z + cell.column]!;
      expect(texel, `${place.name}'s texel`).toBe(texelOfShare(HOME_SHARE_BY_AWAKE[Math.min(awake[index]!, HOME_SHARE_BY_AWAKE.length - 1)]!));
    }
    expect(homes, "homes in the fixture map").toBeGreaterThan(1);
  });

  it("when the open world is left, then the shaders' homes grid is empty again and every style reads its fixed share", () => {
    const harness = hostWithMap();
    harness.frame();
    expect(FACADE_HOMES_FRAME.value.z, "a grid while it is up").toBeGreaterThan(1);
    harness.open = false;
    harness.frame();
    expect(FACADE_HOMES_FRAME.value.z, "an empty grid after").toBe(1);
    expect(FACADE_HOMES.value.image.data![0], "no home in it").toBe(0);
  });

  /** A city with one person, who is the first home's: the harness's crowd after a game minute and a half, every home some resident's, everyone gone and the clock at an hour when no household is up. `stay` puts the person at a place with a day of dwell there (they are awake unless it is their own home on rest); `toHour` skips the clock on to an hour. */
  function loneResident() {
    const harness = hostWithMap();
    for (let at = 0; at < framesFor(1.5); at++) harness.frame();
    const crowd = harness.crowd();
    const state = crowd.state;
    for (let resident = 0; resident < state.capacity; resident++) state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.alive] = 0;
    state.occupants.fill(1);
    const homes = map.places.flatMap((place, index) => (place.kind === PLACE_KIND.home ? [index] : []));
    const frame = FACADE_HOMES_FRAME.value;
    const toHour = (hour: number): void => {
      for (let skips = 0; skips < HOURS_PER_GAME_DAY && hourOfDay(tickAt(harness.director.crowdTime()), state.startHour) !== hour; skips++) harness.director.skipDay(1);
    };
    toHour(QUIET_HOUR);
    return {
      harness,
      homes,
      toHour,
      lone: homes[0]!,
      shop: map.places.findIndex((place) => place.kind === PLACE_KIND.shop),
      shareOf: (place: number): number => {
        const cell = homeCell(map.places[place]!.x, map.places[place]!.z, frame.x, frame.y);
        return shareOfTexel(FACADE_HOMES.value.image.data![cell.row * frame.z + cell.column]!);
      },
      stay: (place: number): void => {
        const tick = tickAt(crowd.crowdSeconds);
        stageResident(state, 0, { place, home: homes[0]!, tick, dwell: 1, nextDecision: tick + NEXT_DAY_TICKS, purpose: NEED.social });
      },
      minutes: (count: number): void => {
        for (let at = 0; at < framesFor(count); at++) harness.frame();
      },
    };
  }

  it("when the only person in the city is awake in one home, then that home's windows light over a few game minutes and every other home stays dark, and when they go out it goes dark again", () => {
    const city = loneResident();
    city.stay(city.lone);
    city.minutes(FADE_MINUTES);
    expect(city.shareOf(city.lone), "the home with one person awake").toBeCloseTo(HOME_SHARE_BY_AWAKE[1]!, 1);
    for (const other of city.homes.slice(1)) expect(city.shareOf(other), `home ${other} with nobody`).toBe(0);
    city.stay(city.shop);
    city.minutes(FADE_MINUTES);
    expect(city.shareOf(city.lone), "the person has gone out").toBe(0);
  });

  it("when solo skips the clock to another hour, then each home's windows are at the share of the people awake there at the new hour at once, not eased over minutes from the old hour's", () => {
    const city = loneResident();
    city.stay(city.lone);
    expect(city.harness.director.skipDay(1), "the skip is taken").toBe(true);
    expect(city.shareOf(city.lone), "the home with one person awake, at once").toBeCloseTo(HOME_SHARE_BY_AWAKE[1]!, 2);
    for (const other of city.homes.slice(1)) expect(city.shareOf(other), `home ${other} with nobody, at once`).toBe(0);
  });

  it("when it is eight in the evening and every resident is out, then every home, the homes some resident lives in too, is lit by its household at once, and at midday every one is dark", () => {
    const city = loneResident();
    const { state } = city.harness.crowd();
    const households = new ImaginedHouseholds(state);
    const awake = new Uint8Array(state.index.placeCount);
    city.toHour(EVENING_HOUR);
    households.fill(tickAt(city.harness.director.crowdTime()), awake);
    const lit = city.homes.filter((place) => awake[place]! > 0);
    expect(state.occupants[city.lone], "the lone home has a resident, out").toBeGreaterThan(0);
    expect(lit.length, "homes lit by their households in the evening").toBeGreaterThan(0);
    for (const place of city.homes) expect(city.shareOf(place), `home ${place} with ${awake[place]} awake`).toBeCloseTo(HOME_SHARE_BY_AWAKE[Math.min(awake[place]!, HOME_SHARE_BY_AWAKE.length - 1)]!, 2);
    city.toHour(QUIET_HOUR);
    for (const place of city.homes) expect(city.shareOf(place), `home ${place} at midday`).toBe(0);
  });
});

describe("given the open world's scenery share", () => {
  it("when the course is the open world, then the share is 1 on a desktop and 0.6 on a phone whatever the tier; a race keeps its tier's", () => {
    expect(`${sceneryShare(OPENWORLD_ID, "minimal", true)} ${sceneryShare(OPENWORLD_ID, "minimal", false)} ${sceneryShare("other", "minimal", false)}`).toBe("1 0.6 0.3");
  });
});

describe("given the open world's director, a free person walking near the eye, and a car that meets a wall 4 m to her front right", () => {
  it("when the hooked wall hit comes, then the gaze the crowd's art draws looks at the crash and her head turns toward it", () => {
    const harness = hostWithMap();
    const resident = shownOnTheHost(harness);
    const poses = harness.crowd().poses;
    const gaze = (harness.director["art"] as { gaze?: CrowdGaze | null }).gaze ?? null;
    expect(gaze, "the art draws the director's gaze").not.toBeNull();
    eyeNear(harness, poses.x[resident]!, poses.z[resident]!, 10);
    const crash = { x: 0, z: 0 };
    // A crash turns a share of heads (by neuroticism): hit again, half a second apart, until hers turns.
    for (let hit = 0; hit < 10 && gaze!.lookKind[resident] !== STIMULUS.crash; hit++) {
      const yaw = poses.yaw[resident]!;
      crash.x = poses.x[resident]! + 4 * Math.sin(yaw + 0.9);
      crash.z = poses.z[resident]! + 4 * Math.cos(yaw + 0.9);
      harness.listener!(15, crash.x, crash.z);
      for (let frame = 0; frame < 0.6 / FRAME && gaze!.lookKind[resident] !== STIMULUS.crash; frame++) harness.frame();
    }
    expect(gaze!.lookKind[resident], "she looks at the crash").toBe(STIMULUS.crash);
    for (let frame = 0; frame < 0.3 / FRAME; frame++) harness.frame();
    const off = Math.atan2(crash.x - poses.x[resident]!, crash.z - poses.z[resident]!) - poses.yaw[resident]!;
    const bearing = Math.atan2(Math.sin(off), Math.cos(off));
    const turn = gaze!.headYaw[resident]! + gaze!.torsoTwist[resident]!;
    expect(bearing, "control: the crash is off to her side").toBeGreaterThan(0.3);
    expect(turn, "her head's turn toward it (rad)").toBeGreaterThan(0.3);
  });
});
