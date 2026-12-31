import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { MINUTES_PER_GAME_DAY, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { playerOwner } from "../ai/civilians/dog-table.ts";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { residentNameText } from "../ai/civilians/civilian-mood.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { rumorLines } from "../ai/civilians/rumor-words.ts";
import { struckAt } from "../ai/civilians/society-golf.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { BODY_KIND } from "../net/body-codec.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { DeformableCar } from "../vehicle/car.ts";
import type { CarPick } from "./openworld-struck.ts";
import { GolfHits, type GolfPeople } from "./openworld-golf-hits.ts";
import { type GolfTargets, OpenWorldGolf } from "./openworld-golf.ts";
import { personOf } from "./people-index.ts";

const map = buildOpenWorldMap(layOutLots());
const SEED = 5;
const SWINGS = 1200;
/** A grown-up of this city: nobody under 18 is talked about. */
const GOLFER = 3;
/** Somebody in the park and a car on the street under the range. */
const PERSON = [12, 1.2, 4] as const;
const CAR = [-30, 1.1, -36] as const;

/** Nobody but residents about. */
const NO_PEOPLE: GolfPeople = { struck: () => {}, actorPlace: () => false, strikeActor: () => {}, met: (ray, _radius, reach, out) => out.aim(ray, reach), bonked: () => {} };

/** `GolfPeople.met` for a crowd nobody draws, with no police about. */
const metIn = (crowd: CivilianCrowd): GolfPeople["met"] => (ray, radius, reach, out) => {
  out.aim(ray, reach);
  out.ask(0, crowd.poses, crowd.poses.bodies, null, null, null, radius);
};

type Shot = { swing: number; at: readonly [number, number, number]; nearest: number };

/** Every bad shot of `SWINGS` that goes for the person or the car, and how near (m) its ball comes. */
function badShots(): Shot[] {
  const shots: Shot[] = [];
  for (let swing = 0; swing < SWINGS; swing++) {
    let at: Shot["at"] | null = null;
    const aimAt = (point: Shot["at"], out: Float64Array): boolean => (out.set(point), (at = point), true);
    const targets: GolfTargets = { person: (_, out) => aimAt(PERSON, out), standingCar: (_, out) => aimAt(CAR, out), meet: () => Infinity, cracked: () => {} };
    const golf = new OpenWorldGolf(map, targets);
    const tee = swing % TEES.length;
    const ball = golf.strike(SEED, tee, swing, true);
    if (at === null) continue;
    let nearest = Infinity;
    for (let step = 1; step < 6 * FRAME_HZ; step++) {
      golf.advance(struckAt(tee, swing) + (step + 0.5) / FRAME_HZ);
      nearest = Math.min(nearest, hypot3(golf.x[ball]! - at[0], golf.y[ball]! - at[1], golf.z[ball]! - at[2]));
    }
    shots.push({ swing, at, nearest });
  }
  return shots;
}

/** How many swings of `SWINGS` crack a pane, and how far (m) from the house fronts beyond the park the cracks are. */
function crackedPanes(): { cracks: number; golf: OpenWorldGolf } {
  const golf = new OpenWorldGolf(map);
  let cracks = 0;
  for (let swing = 0; swing < SWINGS; swing++) {
    const before = Math.max(...golf.panes.crackedAt);
    golf.strike(SEED, 0, swing, true);
    golf.advance(struckAt(0, swing) + 13);
    if (Math.max(...golf.panes.crackedAt) > before) cracks++;
  }
  return { cracks, golf };
}

describe("given a golfer whose swing goes badly wrong", () => {
  it("when the ball goes for somebody in the park or a standing car, then it bends back onto it, about one swing in thirteen", () => {
    const shots = badShots();
    expect(shots.length, "of 1200").toBeGreaterThan(60);
    expect(shots.length, "of 1200").toBeLessThan(130);
    expect(shots.filter(({ nearest }) => nearest > 0.35).slice(0, 5)).toEqual([]);
  });

  it("when it goes for a window, then a pane beyond the park is cracked, and it is whole again a game day later", () => {
    const { cracks, golf } = crackedPanes();
    expect(cracks, "of 1200 swings").toBeGreaterThan(80);
    const { panes } = golf;
    const last = panes.crackedAt.indexOf(Math.max(...panes.crackedAt));
    expect(panes.crackAt[3 * last + 2], "the fronts beyond the park").toBeGreaterThan(40);
    golf.advance(panes.crackedAt[last]! + MINUTES_PER_GAME_DAY - 1);
    expect(panes.cracked, "a day less a minute later").toBe(1);
    golf.advance(panes.crackedAt[last]! + MINUTES_PER_GAME_DAY + 1);
    expect(panes.cracked, "a day later").toBe(0);
  });
});

/** The morning's city with resident 0 set in the middle of the park at age `age`, a ball on its way at his chest, and what became of him. */
function inTheWay(age: number, people: Partial<GolfPeople> = {}, isGuest = false): { hits: GolfHits; crowd: CivilianCrowd; ray: LookRay; told: string[] } {
  const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
  crowd.step(1, [], true);
  const { poses } = crowd;
  poses.shown.fill(0);
  poses.shown[0] = 1;
  poses.age[0] = age;
  poses.activity[0] = ACTIVITY.none;
  poses.feetY[0] = 0;
  poses.x[0] = PERSON[0];
  poses.z[0] = PERSON[2];
  const ray = Object.assign(new LookRay(), { eyeX: PERSON[0] - 1, eyeY: PERSON[1], eyeZ: PERSON[2], dirX: 1, dirY: 0, dirZ: 0 });
  const told: string[] = [];
  return { hits: new GolfHits(crowd, { cars: () => [], pickCar: () => {}, shotSparks: () => {}, isClient: () => isGuest }, { ...NO_PEOPLE, met: metIn(crowd), struck: (actor, fells) => void told.push(`${actor} ${fells ? "fells" : "stings"}`), ...people }), crowd, ray, told };
}

/** What balls that come down all over a car standing on the street do to it: the showers of sparks and the blows on its glass of each. */
function onACar(balls: number): { sparks: number; glass: number }[] {
  const car = new DeformableCar({ body: 0x808080, accent: 0x404040, name: "car" }, new THREE.Scene());
  car.group.position.x = CAR[0];
  car.group.position.z = CAR[2];
  car.group.updateMatrixWorld(true);
  const told = { sparks: 0, glass: 0 };
  car.shootGlass = () => (told.glass++, true);
  const raycaster = new THREE.Raycaster();
  const pickCar = (ray: LookRay, range: number, out: CarPick): void => {
    raycaster.set(new THREE.Vector3(ray.eyeX, ray.eyeY, ray.eyeZ), new THREE.Vector3(ray.dirX, ray.dirY, ray.dirZ));
    raycaster.far = range;
    const hit = raycaster.intersectObject(car.group, true)[0];
    out.car = hit === undefined ? -1 : 0;
    if (hit === undefined) return;
    Object.assign(out, hit.point, { along: hit.distance, pane: car.glassPanes.find(({ mesh }) => mesh === hit.object)?.name ?? null });
  };
  const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
  crowd.poses.shown.fill(0);
  const golf = new OpenWorldGolf(map, new GolfHits(crowd, { cars: () => [car], pickCar, shotSparks: () => void told.sparks++, isClient: () => false }, { ...NO_PEOPLE, met: metIn(crowd) }));
  return Array.from({ length: balls }, (_, at) => {
    told.sparks = told.glass = 0;
    const ball = golf.strike(SEED, 0, at, true);
    golf["window"][ball] = -1;
    for (const [axis, value] of [[golf.x, CAR[0] - 1.6 + 0.4 * (at % 9)], [golf.y, 6], [golf.z, CAR[2] - 2 + 0.4 * Math.floor(at / 9)], [golf.vx, 1], [golf.vy, 0], [golf.vz, 2]] as const) axis[ball] = value;
    golf.advance(struckAt(0, at) + 13);
    return { ...told };
  });
}

describe("given a car that stands where golf balls come down", () => {
  it("when one lands on it, then it strikes once and is off it again", () => {
    const blows = onACar(99);
    // Its metal sparks, its glass does not.
    expect(blows.filter(({ sparks, glass }) => sparks + glass > 0).length, "control: balls on the car").toBeGreaterThan(20);
    expect(blows.filter(({ glass }) => glass > 0).length, "control: balls on its glass").toBeGreaterThan(3);
    expect(blows.filter(({ sparks, glass }) => sparks + glass > 1)).toEqual([]);
  });
});

describe("given somebody in the way of a golf ball in the park", () => {
  it("when it is a child, then nobody aims at it, but a stray ball bonks it: it feels it, rubs its head, and is as it was within seconds, on its feet and not hurt", () => {
    const { hits, crowd, ray } = inTheWay(ADULT_AGE - 1);
    expect(hits.person(0, new Float64Array(3)), "somebody to aim at").toBe(false);
    const row = crowd.state.ints.slice(0, RESIDENT_INT_STRIDE).join();
    const { shown, activity } = crowd.poses;
    expect(hits.meet(ray, 2, GOLFER), "metres to its chest").toBeLessThan(2);
    for (const [was, pace] of [[ACTIVITY.none, 0], [ACTIVITY.none, 1.2], [ACTIVITY.ledByHand, 1.2]] as const) {
      const doing = [0.1, 2, 8].map((later) => {
        activity[0] = was;
        crowd.poses.speed[0] = pace;
        crowd["writeActivity"](crowd.crowdSeconds + later);
        return activity[0];
      });
      expect(doing.join(), `activity ${was} at ${pace} m/s`).toBe([ACTIVITY.hit, ACTIVITY.wipeSweat, was].join());
    }
    expect(shown[0], "on its feet").toBe(1);
    expect(crowd.state.ints.slice(0, RESIDENT_INT_STRIDE).join(), "its row in the brain").toBe(row);
  });

  it("when it is a child or a pet and a grown-up is by, then she speaks up for it, and the police hear of a player's third in a day", () => {
    const heard: string[] = [];
    const { hits, crowd, ray, told } = inTheWay(ADULT_AGE - 1, { bonked: (who, grownUp, striker) => void heard.push([who, grownUp, striker].join()) });
    const { poses } = crowd;
    hits.meet(ray, 2, GOLFER);
    const other = Array.from({ length: poses.count }, (_, who) => who).find((who) => who > 0 && !crowd.isAnimal(who))!;
    poses.shown[other] = 1;
    poses.age[other] = 40;
    poses.x[other] = PERSON[0];
    poses.z[other] = PERSON[2] + 3;
    for (let ball = 0; ball < 3; ball++) hits.meet(ray, 2, playerOwner(3));
    expect(heard.join(" ")).toBe(`0,-1,-1 0,${other},3 0,${other},3 0,${other},3`);
    expect(told.join(), "what the law hears").toBe("3 stings");
  });

  it("when a stray dog at rest is hit, then it makes off, and comes back once it is over it", () => {
    const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
    const { poses } = crowd;
    let seconds = 0;
    const run = (until: number): void => { while (seconds < until) crowd.step((seconds += 1 / 30), [], true); };
    const strayAtRest = (): number => Array.from({ length: poses.bodies - poses.count }, (_, dog) => poses.count + dog).find((dog) => poses.shown[dog] === 1 && poses.speed[dog] === 0 && crowd.dogs.holder[dog - poses.count] === -1) ?? -1;
    for (run(5); strayAtRest() < 0 && seconds < 200; ) run(seconds + 1);
    const dog = strayAtRest();
    const from = [poses.x[dog]!, poses.z[dog]!] as const;
    const away = (): number => hypot2(poses.x[dog]! - from[0], poses.z[dog]! - from[1]);
    crowd.stung(dog, seconds, 1, 0);
    run(seconds + 1.5);
    expect(away(), "metres off after a moment").toBeGreaterThan(1.5);
    expect(poses.shown[dog], "well").toBe(1);
    const far = away();
    run(seconds + 2.5);
    expect(away(), "metres off once it is over it").toBeLessThan(far / 2);
  });

  it("when a cat at rest is hit, then it darts off, and lies where it lay seconds later", () => {
    const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
    const { poses } = crowd;
    crowd.step(5, [], true);
    const cat = Array.from({ length: poses.count }, (_, who) => who).find((who) => crowd.isAnimal(who) && poses.shown[who] === 1 && poses.speed[who] === 0)!;
    const from = [poses.x[cat]!, poses.z[cat]!] as const;
    crowd.stung(cat, 5, 1, 0);
    const away = [6, 10].map((seconds) => {
      crowd.step(seconds, [], true);
      return hypot2(poses.x[cat]! - from[0], poses.z[cat]! - from[1]);
    });
    expect(away[0], "metres off after a second").toBeGreaterThan(1.5);
    expect(away[1], "metres off after five").toBeLessThan(0.1);
  });

  it("when it is a player, then the ball stops at him on every machine, and at the host the first of the day fells him and the next staggers him", () => {
    for (const isGuest of [false, true]) {
      const blows: string[] = [];
      const { hits, crowd, ray } = inTheWay(40, {
        actorPlace: (actor, out) => (Object.assign(out, { x: PERSON[0], y: PERSON[1] - 0.1, z: PERSON[2] }), actor === 2),
        strikeActor: (victim, _dirX, _dirZ, fells) => void blows.push(`${victim} ${fells ? "falls" : "staggers"}`),
      }, isGuest);
      crowd.poses.shown[0] = 0;
      expect(hits.meet(ray, 2, GOLFER), "metres to him").toBeCloseTo(1, 1);
      expect(hits.meet(ray, 0.5, GOLFER), "short of him").toBe(Infinity);
      hits.meet(ray, 2, playerOwner(1));
      hits.meet(ray, 2, playerOwner(2));
      expect(blows.join(", "), isGuest ? "a guest's word counts for nothing" : "a resident's ball, another player's, and his own goes past him").toBe(isGuest ? "" : "2 falls, 2 staggers");
    }
  });

  it("when it is a cop on foot, then the ball stops at him", () => {
    const { hits, crowd, ray } = inTheWay(40, { met: (_ray, _radius, reach, out) => void Object.assign(out, reach > 1 ? { person: personOf(BODY_KIND.cop, 0, crowd.poses.bodies), along: 1 } : { person: -1, along: reach }) });
    crowd.poses.shown[0] = 0;
    expect(hits.meet(ray, 2, GOLFER)).toBe(1);
    expect(hits.meet(ray, 0.5, GOLFER), "short of him").toBe(Infinity);
  });

  it("when a player hit it, then it does to a grown-up what a resident's does and the law is told whose it was, and it goes over an empty lawn", () => {
    const grown = inTheWay(40);
    for (let ball = 0; ball < 2; ball++) {
      grown.crowd.poses.shown[0] = 1;
      expect(grown.hits.meet(grown.ray, 2, playerOwner(3)), "metres to him").toBeCloseTo(1, 1);
    }
    expect(grown.hits.meet(grown.ray, 2, GOLFER), "a resident's").toBeCloseTo(1, 1);
    expect(grown.told.join(", "), "what the law hears").toBe("3 fells, 3 stings");
    const child = inTheWay(ADULT_AGE - 1);
    child.crowd.poses.shown[0] = 0;
    child.ray.dirY = -1;
    expect(child.hits.meet(child.ray, 2, playerOwner(3)), "into the lawn").toBe(Infinity);
    expect(child.told).toHaveLength(0);
  });

  it("when it is a grown-up, then the first of the day goes down and the next only feels it", () => {
    const { hits, crowd, ray } = inTheWay(40);
    expect(hits.person(0, new Float64Array(3)), "somebody to aim at").toBe(true);
    expect(hits.meet(ray, 2, GOLFER), "metres to his chest").toBeCloseTo(1, 1);
    expect(crowd.poses.shown[0], "he goes down").toBe(0);
    crowd.poses.shown[0] = 1;
    hits.meet(ray, 2, GOLFER);
    expect(crowd.poses.shown[0], "the next one stays on his feet").toBe(1);
  });

  it("when a ball cracks a pane by day, then those who saw it know whose it was and that he blames the wind", () => {
    const crowd = new CivilianCrowd(map, SEED, 60, CivilianRemote.open((error) => { throw error; }), true);
    let seconds = 0;
    while (seconds < 500) crowd.step((seconds += 0.5), [], true);
    const hits = new GolfHits(crowd, { cars: () => [], pickCar: () => {}, shotSparks: () => {}, isClient: () => false }, { ...NO_PEOPLE, met: metIn(crowd) });
    const who = Array.from({ length: crowd.state.capacity }, (_, resident) => resident).find((resident) => crowd.poses.shown[resident] === 1 && resident !== GOLFER)!;
    hits.cracked(crowd.poses.x[who]!, crowd.poses.z[who]!, GOLFER);
    for (const until = seconds + 10; seconds < until; ) crowd.step((seconds += 0.5), [], true);
    const told = Array.from({ length: crowd.state.capacity }, (_, resident) => rumorLines(crowd.state, resident, tickAt(seconds))).flat();
    expect(told.filter((line) => line.includes(residentNameText(crowd.state, GOLFER)) && line.includes("blames the wind")).length, "people who can tell it").toBeGreaterThan(0);
  });
});
