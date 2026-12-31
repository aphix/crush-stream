import { afterEach, describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, EVENT_TRIPLE, FLAG, NEED, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_DAY } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { stateDigest } from "../ai/civilians/civilian-run.test-util.ts";
import { legPose } from "../ai/civilians/civilian-leg.ts";
import { civilianLine } from "../ai/civilians/civilian-mood.ts";
import { nodeToward } from "../ai/civilians/crowd-places.ts";
import { mulberry32 } from "../world/placements.ts";
import { IDLE_FOOT_ARREST } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { allocatedBytes, untilQuiet } from "../kernel/alloc-sample.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { BODY_KIND, makeBodyFrame } from "../net/body-codec.ts";
import { PREFAB } from "../world/constants.ts";
import { setGround } from "../world/ground.ts";
import { OPENWORLD_ID } from "../world/openworld/openworld-constants.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../world/openworld/openworld-programme.ts";
import { makeWorld, type World } from "../world/race-world.test-util.ts";
import { armSolids } from "../world/surfaces.ts";
import { type Lies, repairPortsOf, skipToHour } from "./city-works.test-util.ts";
import { CityWorks } from "./city-works.ts";
import { OpenWorldDirector, type OpenWorldPorts } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

afterEach(() => {
  setGround(null);
  armSolids(null);
});

const map = buildOpenWorldMap(layOutLots());
const DEPOT = map.places.findIndex((place) => place.name === PLACE_NAMES.cityWorks);
/** The city's step (s) in these rows: as long as she walks at once. */
const STEP = 0.25;
const DAY_S = TICKS_PER_GAME_DAY / DECISION_HZ;

/** `seconds`: the city's clock. `run`: steps it so long (s), or until `each` says so; whether it did. */
type City = { w: World; crowd: CivilianCrowd; works: CityWorks; lies: Lies; eyes: { watched: boolean }; state: { seconds: number }; run(seconds: number, each?: () => boolean): boolean };

/** The host's city of `residents` at `hour` on its second day, with a course whose things break, and its crew. `watched`: a player stands about and sees every spot. */
function city(seed = 5, residents = 300, hour = 10): City {
  const w = makeWorld();
  w.race.enter(false, true);
  w.race.showLobby(OPENWORLD_ID);
  w.race["host"].setCarCount(1);
  w.live()[0]!.spawnFacing(5000, 5000, 0, 0);
  const crowd = newCrowd(map, residents, seed);
  const lies: Lies = new Map();
  const eyes = { watched: false };
  const state = { seconds: skipToHour(crowd, hour) };
  const works = new CityWorks(crowd, map, repairPortsOf(w.race, lies), { seen: () => eyes.watched, anyoneNear: () => eyes.watched }, null, seed);
  crowd.overlay = (_poses, now) => works.step(now);
  const run = (seconds: number, each?: () => boolean): boolean => {
    for (const end = state.seconds + seconds; state.seconds < end; ) {
      state.seconds += STEP;
      crowd.step(state.seconds, [], true);
      if (each?.() === true) return true;
    }
    return false;
  };
  run(STEP);
  return { w, crowd, works, lies, eyes, state, run };
}

/** The `prefab` nearest the depot's door, broken now and due at once. */
function brokenNearDepot({ w, works, run }: City, prefab: number | string = PREFAB.bench): number {
  const { doorX, doorZ } = map.places[DEPOT]!;
  let nearest = -1;
  let gap = Infinity;
  for (const [index, prop] of w.race.props.entries()) {
    const away = hypot2(prop.x - doorX, prop.z - doorZ);
    if (prop.prefab !== prefab || away >= gap) continue;
    gap = away;
    nearest = index;
  }
  w.race["fell"](nearest);
  run(1.5);
  works.book.dueTick[nearest] = 1;
  return nearest;
}

/** What becomes of `index`, told in order: `gone`, `swings` up or `stands`, and whether she kneels by it. `lies` says where it lies. */
function toldOf({ w, crowd, works, lies }: City, index: number): string[] {
  const told: string[] = [];
  const spot = w.race.props[index]!;
  w.onMend = (which, swing) => {
    const { poses } = crowd;
    const { worker } = works;
    const at = swing === null ? lies.get(index)! : spot;
    const isByHer = worker >= 0 && poses.activity[worker] === ACTIVITY.mend && hypot2(poses.x[worker]! - at.x, poses.z[worker]! - at.z) < 2.5;
    told.push(`${which === index ? "bench" : which} ${swing === null ? "gone" : swing ? "swings" : "stands"} ${isByHer ? "by her" : "alone"}`);
  };
  return told;
}

/** She has knelt for so long (s) where the thing she fetches lies. */
const kneelsFor = ({ works }: City, seconds: number) => (): boolean => works["isFetching"] && works["atIt"] >= seconds;

/** A worker out on her way to a broken bench a player watches, `metres` or more from the depot's door. */
function outOnTheStreet(scene: City, metres = 15): { worker: number; index: number } {
  scene.eyes.watched = true;
  const index = brokenNearDepot(scene);
  const { doorX, doorZ } = map.places[DEPOT]!;
  const { poses } = scene.crowd;
  const isOut = scene.run(60, () => scene.works.worker >= 0 && hypot2(poses.x[scene.works.worker]! - doorX, poses.z[scene.works.worker]! - doorZ) >= metres);
  expect(isOut, `control: she is ${metres} m on her way`).toBe(true);
  return { worker: scene.works.worker, index };
}

const intOf = (crowd: CivilianCrowd, resident: number, field: number): number => crowd.state.ints[resident * RESIDENT_INT_STRIDE + field]!;

const kindsSince = (crowd: CivilianCrowd, second: number): number[] => {
  const log = crowd.eventLog();
  const kinds: number[] = [];
  for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at + 2]! >= second) kinds.push(log[at]!);
  return kinds;
};

describe("given things knocked off in several cities", () => {
  // mutation: sed -i 's/ : tick + TICKS_PER_GAME_DAY + residentPick(/ : tick + residentPick(/' src/game/engine/city-works.ts
  it("when each gets its time, then it is due one to two game days later, by a draw of its own that another city does not share", () => {
    const { w } = city();
    for (let index = 0; index < w.race.props.length; index += 3) if (!w.race.isPole(index)) w.race["fell"](index);
    const draws = new Set<string>();
    for (const seed of [1, 2, 3, 4]) {
      const { book } = new CityWorks(newCrowd(map, 20, seed), map, repairPortsOf(w.race), { seen: () => false, anyoneNear: () => false }, null, seed);
      book.read(100);
      const waits = Array.from(book.list.subarray(0, book.count), (index) => (book.dueTick[index]! - 100) / TICKS_PER_GAME_DAY);
      expect(waits.length, "things down").toBeGreaterThan(1000);
      expect(Math.min(...waits), "the soonest (days)").toBeGreaterThanOrEqual(1);
      expect(Math.max(...waits), "the latest (days)").toBeLessThan(2);
      expect(Math.max(...waits) - Math.min(...waits), "spread (days)").toBeGreaterThan(0.9);
      draws.add(waits.slice(0, 5).join());
    }
    expect(draws.size, "cities with draws of their own").toBe(4);
  });

  // mutation: sed -i 's/ports.isTakenAway(index) ? Math.max(1, tick) : //' src/game/engine/city-works.ts
  it("when a new host has the city, then what was taken away already is due at once and the rest in its own time", () => {
    const { w, crowd } = city();
    const [gone, down] = [PREFAB.bench, PREFAB.litterBin].map((prefab) => w.race.props.findIndex((prop) => prop.prefab === prefab)) as [number, number];
    for (const index of [gone, down]) w.race["fell"](index);
    w.race.takeAway(gone);
    const { book } = new CityWorks(crowd, map, repairPortsOf(w.race), { seen: () => false, anyoneNear: () => false }, null, 5);
    book.read(700);
    expect(book.isDue(gone, 700), "taken away: due").toBe(true);
    expect(book.isDue(down, 700 + TICKS_PER_GAME_DAY - 1), "lying: not for a day").toBe(false);
  });
});

describe("given the pole that carries a block's power is knocked over", () => {
  it("when nobody is about, then it stands again 90 to 150 game minutes later, time enough for the stoops to fill", () => {
    const scene = city(5, 60);
    const { w, state, run } = scene;
    const waits = w.race.props.flatMap((_, pole) => (w.race.isPole(pole) ? [pole] : [])).slice(0, 4).map((pole) => {
      w.race["fell"](pole);
      const fell = state.seconds;
      run(240, () => !w.race.propKnocked(pole));
      return state.seconds - fell;
    });
    expect(Math.min(...waits), "the shortest (game minutes)").toBeGreaterThanOrEqual(90);
    expect(Math.max(...waits), "the longest (game minutes)").toBeLessThanOrEqual(152);
  });

  it("when a player watches it and a bench that has waited longer, then the worker walks to the pole first, and it swings up by her", () => {
    const scene = city();
    const { w, works, eyes, run } = scene;
    eyes.watched = true;
    const pole = w.race.props.findIndex((_, index) => w.race.isPole(index));
    w.race["fell"](pole);
    const bench = brokenNearDepot(scene);
    expect(works.worker, "control: the worker has not left").toBe(-1);
    works.book.dueTick[pole] = 2;
    const told = toldOf(scene, bench);
    run(600, () => told.length === 2);
    expect(told.map((what) => what.split(" ")[0]).join(), "what stood up, in order").toBe(`${pole},bench`);
  });
});

/** What a car knocks down in a day of these rows, and the most that lies about: two days of it, the one under way and, by a player, one more for the crew's night. */
const A_DAY = 12;
const DAYS_DOWN = { alone: 3, watched: 4 } as const;
/** A player in the middle of the park sees so far (m) all day; the art draws people so far from him. */
const HE_SEES = 60;
const HE_IS_NEAR = 120;

describe("given a city whose street a car goes through every day of a week", () => {
  // mutation: sed -i 's/^    this.mendUnseen(tick);$/    void 0;/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^    this.worker = best;$/    return;/' src/game/engine/city-works.ts
  for (const watched of [false, true]) {
    const mostDown = A_DAY * (watched ? DAYS_DOWN.watched : DAYS_DOWN.alone);
    it(`when ${watched ? "a player stands in the park all the while" : "nobody is about"}, then never more than ${mostDown} things are down, the street is whole two days after the last, and whoever works is a living resident on shift, one of her`, () => {
      const scene = city(5, watched ? 300 : 100, 8);
      const { w, crowd, works, run } = scene;
      if (watched) Object.assign(works["eyes"], { seen: (x: number, z: number) => hypot2(x, z) < HE_SEES, anyoneNear: (x: number, z: number) => hypot2(x, z) < HE_IS_NEAR });
      const things = w.race.props.flatMap((prop, index) => ([PREFAB.bench, PREFAB.litterBin, PREFAB.hydrant, PREFAB.acornLamp] as (number | string)[]).includes(prop.prefab) ? [index] : []);
      const pick = mulberry32(9);
      const down = new Int32Array(w.race.props.length);
      const shown = { most: 0, outings: 0, wrong: "" };
      let last = -1;
      const look = (): boolean => {
        const { worker } = works;
        if (worker >= 0) {
          const onShift = intOf(crowd, worker, RESIDENT_INT.alive) === 1 && intOf(crowd, worker, RESIDENT_INT.work) === DEPOT && intOf(crowd, worker, RESIDENT_INT.place) === DEPOT && intOf(crowd, worker, RESIDENT_INT.legPurpose) === NEED.work;
          if (!onShift || crowd.poses.shown[worker] !== 1 || crowd.poses.atWheel[worker] !== 0) shown.wrong ||= `resident ${worker} at ${crowd.crowdSeconds}`;
          if (worker !== last) shown.outings++;
        }
        last = worker;
        return false;
      };
      for (let day = 0; day < 10; day++) {
        for (let hit = 0; hit < A_DAY && day < 7; hit++) {
          const index = things[Math.floor(pick() * things.length)]!;
          if (!w.race.propKnocked(index)) w.race["fell"](index);
        }
        for (let quarter = 0; quarter < 4; quarter++) {
          run(DAY_S / 4, look);
          shown.most = Math.max(shown.most, w.race.broken(down));
        }
      }
      expect(shown.wrong, "a worker who should not be out").toBe("");
      expect(shown.outings > 0, "somebody went out").toBe(watched);
      expect(shown.most, "the most down at once").toBeLessThanOrEqual(mostDown);
      expect(w.race.broken(down), "still down").toBe(0);
    });
  }
});

describe("given a bench knocked across the street before a player's eyes, and its time has come", () => {
  // mutation: sed -i 's/^    this.ports.takeAway(this.target);$/    this.ports.mend(this.target, true);/' src/game/engine/city-works.ts
  // mutation: sed -i 's/ && hypot2(thing.lieX - thing.x, thing.lieZ - thing.z) > FETCH_M;/ \&\& false;/' src/game/engine/city-works.ts
  it("when the worker comes, then she kneels where it lies and it goes, kneels at its spot and it stands up before her, and nothing goes or stands with her away from it", () => {
    const scene = city();
    const { w, works, lies, eyes, run } = scene;
    eyes.watched = true;
    const index = brokenNearDepot(scene);
    const spot = w.race.props[index]!;
    lies.set(index, { x: spot.x + 6, z: spot.z });
    const told = toldOf(scene, index);
    run(400, () => told.length === 2 && works.worker < 0);
    expect(told.join(), "what happened to it").toBe("bench gone by her,bench swings by her");
  });

  // mutation: sed -i 's/^    if (this.atIt < FETCH_S || !this.isStillSo(tick)) return;$/    if (this.atIt < FETCH_S) return;/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^    if (this.atIt < this.nextTry || !this.isStillSo(tick)) return;$/    if (this.atIt < this.nextTry) return;/' src/game/engine/city-works.ts
  for (const [when, from, isTime] of [
    ["while she is on her way", 6, ({ works }: City) => () => works.worker >= 0 && works["atIt"] < 0],
    ["while she kneels to fetch it", 6, (scene: City) => kneelsFor(scene, 2)],
    ["from beside its spot while she kneels there", 1, ({ works }: City) => () => works["atIt"] >= 2],
  ] as const) {
    it(`when somebody carries it 30 m off ${when}, then she goes after it: it is taken where it lies now, by her, and nowhere else`, () => {
      const scene = city();
      const { w, works, lies, eyes, run } = scene;
      eyes.watched = true;
      const index = brokenNearDepot(scene);
      const { x, z } = w.race.props[index]!;
      lies.set(index, { x: x + from, z });
      const told = toldOf(scene, index);
      expect(run(200, isTime(scene)), "control: she is at that").toBe(true);
      lies.set(index, { x: x + 30, z });
      run(400, () => told.length === 2 && works.worker < 0);
      expect(told.join(), "what happened to it").toBe("bench gone by her,bench swings by her");
    });
  }

  // mutation: sed -i 's/^    if (ports.isHeld(target)) {$/    if (false) {/' src/game/engine/city-works.ts
  it("when somebody has it in his hands as she gets there, then she does not follow him about, and it is left for later", () => {
    const scene = city();
    const { w, works, lies, eyes, run } = scene;
    eyes.watched = true;
    const index = brokenNearDepot(scene);
    const { x, z } = w.race.props[index]!;
    lies.set(index, { x: x + 6, z });
    const told = toldOf(scene, index);
    expect(run(200, () => works.worker >= 0), "control: she comes").toBe(true);
    w.hooked.add(index);
    lies.set(index, { x: x + 30, z });
    expect(run(100, () => works.worker < 0), "she goes back").toBe(true);
    expect(told.join(), "what happened to it").toBe("");
    expect(works.book.isDue(index, tickAt(scene.state.seconds)), "due while he has it").toBe(false);
  });

  // mutation: sed -i 's/^    if (this.ports.canStand(this.target)) {$/    if (true) {/' src/game/engine/city-works.ts
  it("when somebody stands on its spot, then it stays down while the worker waits and goes, and stands once he has left", () => {
    const scene = city();
    const { w, works, eyes, run } = scene;
    eyes.watched = true;
    const index = brokenNearDepot(scene);
    const { x, y, z } = w.race.props[index]!;
    w.people.push({ x, y: y + 1, z, lies: false });
    expect(run(200, () => works.worker >= 0), "control: she comes").toBe(true);
    run(200, () => works.worker < 0);
    expect(w.race.propKnocked(index), "down with him on it").toBe(true);
    w.people.length = 0;
    run(400, () => !w.race.propKnocked(index));
    expect(w.race.propKnocked(index), "down once he has gone").toBe(false);
  });

  // mutation: sed -i 's/^    if (best === NOTHING) return;$/    if (best === NOTHING) best = 0;/' src/game/engine/city-works.ts
  // mutation: sed -i 's/ + OVERDUE_TICKS) continue;/ - OVERDUE_TICKS) continue;/' src/game/engine/city-works.ts
  it("when it comes due at night, then nobody goes out for it, and it is mended only when he has long looked away", () => {
    const scene = city(5, 300, 22);
    const { w, works, eyes, run, state } = scene;
    const index = brokenNearDepot(scene);
    eyes.watched = true;
    works.book.dueTick[index] = tickAt(state.seconds);
    let isSeen = false;
    works["eyes"].seen = () => isSeen;
    run(3);
    expect(w.race.propKnocked(index), "down when he only looks away a moment").toBe(true);
    isSeen = true;
    expect(run(400, () => works.worker >= 0), "somebody out").toBe(false);
    expect(w.race.propKnocked(index), "down before his eyes").toBe(true);
    isSeen = false;
    run(3);
    expect(w.race.propKnocked(index), "down when it is long due and he looks away").toBe(false);
  });
});

describe("given a bench knocked across the street with nobody near enough to see a worker, and its time has come", () => {
  // mutation: sed -i 's/^        if (eyes.seen(thing.lieX, thing.lieZ)) continue;$//' src/game/engine/city-works.ts
  // mutation: sed -i 's/^      if (eyes.seen(thing.x, thing.z)) continue;$//' src/game/engine/city-works.ts
  // mutation: sed -i 's/^      if (!ports.canStand(index)) continue;$//' src/game/engine/city-works.ts
  it("when somebody has it in view from afar, then its spot, and then stands on the spot, then it goes and stands up only out of his view and with the spot clear", () => {
    const scene = city(5, 100, 22);
    const { w, works, lies, run } = scene;
    const told: string[] = [];
    const index = brokenNearDepot(scene);
    const { x, y, z } = w.race.props[index]!;
    lies.set(index, { x: x + 6, z });
    w.onMend = (_index, swing) => void told.push(swing === null ? "gone" : swing ? "swings" : "stands");
    let inView = x + 6;
    works["eyes"].seen = (atX) => Math.abs(atX - inView) < 1;
    const after = (): string => {
      run(3);
      return told.join();
    };
    works.book.dueTick[index] = 1;
    expect(after(), "where it lies in his view").toBe("");
    inView = x;
    expect(after(), "its spot in his view").toBe("gone");
    inView = Infinity;
    w.people.push({ x, y: y + 1, z, lies: false });
    expect(after(), "somebody on its spot").toBe("gone");
    w.people.length = 0;
    expect(after(), "nobody there").toBe("gone,stands");
  });
});

describe("given a worker of City Works out in the street, watched by a player", () => {
  // mutation: sed -i 's/^    this.crowd.dress(best);$//' src/game/engine/city-works.ts
  it("when she is looked at, then she is the resident on shift with her own look and job, and kneeling she is said to be repairing something", () => {
    const scene = city();
    const { worker } = outOnTheStreet(scene, 1);
    const { crowd, run } = scene;
    expect(civilianLine(crowd.state, worker, tickAt(crowd.crowdSeconds)), "her line").toContain(PLACE_NAMES.cityWorks);
    const drawn = [crowd.poses.look[worker], crowd.poses.age[worker]];
    crowd.poses.look[worker] = -1;
    crowd.dress(worker);
    expect(drawn.join(), "her look and age").toBe([crowd.poses.look[worker], crowd.poses.age[worker]].join());
    expect(run(200, () => crowd.poses.activity[worker] === ACTIVITY.mend), "she kneels at it").toBe(true);
  });

  /** The bench, bin or hydrant near the depot with the walk node toward the depot farthest away. */
  function farFromANode({ w }: City): number {
    const { doorX, doorZ } = map.places[DEPOT]!;
    const { nodeX, nodeZ } = map.graph;
    let far = -1;
    let most = 0;
    for (const [index, { prefab, x, z }] of w.race.props.entries()) {
      if ((prefab !== PREFAB.bench && prefab !== PREFAB.litterBin && prefab !== PREFAB.hydrant) || hypot2(x - doorX, z - doorZ) > 120) continue;
      const node = nodeToward(map, x, z, doorX - x, doorZ - z);
      const gap = hypot2(nodeX[node]! - x, nodeZ[node]! - z);
      if (gap <= most) continue;
      most = gap;
      far = index;
    }
    expect(most, "control: the next node from it (m)").toBeGreaterThan(12);
    return far;
  }

  // mutation: sed -i 's/^    this.isGoingBack = true;$/    this.comeOff();/' src/game/engine/city-works.ts
  // mutation: sed -i 's/ <= pace \* HAND_OVER_S) this.comeOff();/ <= 99) this.comeOff();/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^  out.yaw = worked ? detAtan2(wayX, wayZ) : /  out.yaw = /' src/game/ai/civilians/out-of-car.ts
  it("when her last job is done far from any walk node, then she walks off, and into her own row, at a walking pace, and never turns back", () => {
    const scene = city();
    const { w, crowd, works, eyes, run } = scene;
    eyes.watched = true;
    const index = farFromANode(scene);
    w.race["fell"](index);
    run(1.5);
    works.book.dueTick[index] = 1;
    expect(run(400, () => !w.race.propKnocked(index)), "control: mended").toBe(true);
    const { worker } = works;
    const { poses } = crowd;
    const pace = Math.max(1.3, crowd.state.floats[worker * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace]!);
    // Once her row places her she is drawn a step aside for whoever stands in her way: her walk is read from the spot before that.
    const { brainX, brainZ, present } = crowd["separation"];
    const from = { x: poses.x[worker]!, z: poses.z[worker]!, yaw: poses.yaw[worker]! };
    let fastest = 0;
    let turns = 0;
    let off = 0;
    run(60, () => {
      if (poses.shown[worker] !== 1) return true;
      const isPlaced = present[worker] === 1;
      const x = isPlaced ? brainX[worker]! : poses.x[worker]!;
      const z = isPlaced ? brainZ[worker]! : poses.z[worker]!;
      const metres = hypot2(x - from.x, z - from.z);
      fastest = Math.max(fastest, metres / STEP);
      if (off > 0 && Math.cos(poses.yaw[worker]! - from.yaw) < -0.9) turns++;
      off += metres;
      Object.assign(from, { x, z, yaw: poses.yaw[worker]! });
      return false;
    });
    expect(works.worker, "her own row has her").toBe(-1);
    expect(off, "how far she got (m)").toBeGreaterThan(12);
    expect(fastest, "the fastest she walks (m/s), the seam included").toBeLessThan(pace + 0.3);
    expect(turns, "times she turns round").toBe(0);
  });

  /** `hasBody`: what is drawn meanwhile is her body where it lies, not her row's spot. `hurries`: she is startled and goes no faster than a jog; else she walks. */
  type Ending = { it: string; befalls: (scene: City, worker: number) => void; shown: number; kinds: readonly number[]; hasBody?: true; hurries?: true };
  const WALK = 1.7;
  const JOG = 3;
  const setInt = (scene: City, worker: number, field: number, value: number): void => void (scene.crowd.state.ints[worker * RESIDENT_INT_STRIDE + field] = value);
  const OUT = EVENT_KIND.outOfCar;
  const endings: readonly Ending[] = [
    { it: "she is shot", befalls: ({ crowd, state }, worker) => crowd.shoot(worker, state.seconds, 1, 0, 3), shown: 0, kinds: [OUT, EVENT_KIND.knock] },
    { it: "a player knocks her out", befalls: ({ crowd, state }, worker) => crowd.knockOut(worker, state.seconds, 1, 0), shown: 0, kinds: [OUT, EVENT_KIND.knock] },
    { it: "a player punches her", befalls: ({ crowd, state }, worker) => crowd.punched(worker, crowd.poses.x[worker]! + 1, crowd.poses.z[worker]!, state.seconds), shown: 1, kinds: [OUT, EVENT_KIND.push], hurries: true },
    { it: "her body falls", befalls: ({ crowd }, worker) => void crowd.raiseFall(worker, crowd.poses.x[worker]!, crowd.poses.z[worker]!), shown: 1, kinds: [OUT, EVENT_KIND.fell], hasBody: true },
    { it: "a car crashes beside her", befalls: ({ crowd }, worker) => void crowd.alarm(crowd.poses.x[worker]!, crowd.poses.z[worker]!), shown: 1, kinds: [EVENT_KIND.danger, OUT], hurries: true },
    { it: "the police want her", befalls: (scene, worker) => { setInt(scene, worker, RESIDENT_INT.flags, FLAG.wanted); setInt(scene, worker, RESIDENT_INT.wantedUntilTick, 1e8); }, shown: 1, kinds: [OUT] },
    { it: "she is taken ill", befalls: (scene, worker) => setInt(scene, worker, RESIDENT_INT.flags, FLAG.injured), shown: 1, kinds: [OUT] },
    // With work still among her choices she may well go on with it when she thinks again.
    { it: "her shift ends", befalls: (scene, worker) => { setInt(scene, worker, RESIDENT_INT.flags, FLAG.laidOff); setInt(scene, worker, RESIDENT_INT.nextDecisionTick, tickAt(scene.state.seconds) + 1); }, shown: 1, kinds: [OUT] },
  ];

  // mutation: sed -i 's/^    this.befell?.(resident, OUT_HOW.fell);$//' src/game/ai/civilians/civilian-crowd.ts
  // mutation: sed -i 's/^    this.befell?.(victim, OUT_HOW.work);$//' src/game/ai/civilians/civilian-crowd.ts
  // mutation: sed -i 's/^    this.befell?.(resident, OUT_HOW.work);$//' src/game/ai/civilians/civilian-crowd.ts
  // mutation: sed -i 's/ || this.isFrightened(since)) {/) {/' src/game/engine/city-works.ts
  // mutation: sed -i 's/ \&\& !isWanted(state, resident, tick);/;/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^    if (!this.isOnShift(this.worker, tick) || /    if (/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^    this.crowd.putOut(resident, how, this.spot, ANY_WAY);$//' src/game/engine/city-works.ts
  for (const ending of endings) {
    it(`when ${ending.it}, then she comes off the work there, her own row takes her on from that spot, and the bench stays for the next one`, () => {
      const scene = city();
      const { worker, index } = outOnTheStreet(scene);
      const { crowd, works, w, run, state } = scene;
      const at = { x: 0, z: 0 };
      const since = state.seconds;
      const isOff = (): boolean => {
        if (works.worker >= 0) Object.assign(at, { x: crowd.poses.x[worker]!, z: crowd.poses.z[worker]! });
        return works.worker < 0;
      };
      isOff();
      ending.befalls(scene, worker);
      expect(run(1, isOff), "out no more").toBe(true);
      const kinds = kindsSince(crowd, since);
      expect(ending.kinds.map((kind) => kinds.indexOf(kind)).every((place, step, places) => place >= 0 && (step === 0 || place > places[step - 1]!)), `in the log, in order: ${kinds}`).toBe(true);
      expect(kinds.filter((kind) => kind === OUT).length, "comes off once").toBe(1);
      expect(crowd.poses.shown[worker], "drawn").toBe(ending.shown);
      if (ending.shown === 1) expect(hypot2(crowd.poses.x[worker]! - at.x, crowd.poses.z[worker]! - at.z), "where she was (m)").toBeLessThan(1);
      let far = 0;
      let from = at;
      run((EVENT_LEAD_TICKS + 4) / DECISION_HZ, () => {
        if (crowd.poses.shown[worker] !== 1) return false;
        far = Math.max(far, hypot2(crowd.poses.x[worker]! - from.x, crowd.poses.z[worker]! - from.z));
        from = { x: crowd.poses.x[worker]!, z: crowd.poses.z[worker]! };
        return false;
      });
      if (ending.hasBody !== true) expect(far / STEP, "the fastest she goes (m/s)").toBeLessThan(ending.hurries === true ? JOG : WALK);
      if (ending.shown === 0) expect(hypot2(intOf(crowd, worker, RESIDENT_INT.knockX) / 100 - at.x, intOf(crowd, worker, RESIDENT_INT.knockZ) / 100 - at.z), "the ambulance's spot from hers (m)").toBeLessThan(0.5);
      expect(w.race.propKnocked(index), "the bench").toBe(true);
    });
  }

  // mutation: sed -i 's/^    this.takeOnWorker();$//' src/game/engine/city-works.ts
  it("when the host is gone and another machine has the city, then she goes on there from where she stands", () => {
    const scene = city();
    const { worker } = outOnTheStreet(scene);
    const { crowd, w, state } = scene;
    const at = { x: crowd.poses.x[worker]!, z: crowd.poses.z[worker]! };
    const works = new CityWorks(crowd, map, repairPortsOf(w.race, scene.lies), { seen: () => true, anyoneNear: () => true }, null, 5);
    crowd.overlay = (_poses, now) => works.step(now);
    crowd.step(state.seconds + STEP, [], true);
    expect(crowd.poses.shown[worker], "drawn").toBe(1);
    expect(hypot2(crowd.poses.x[worker]! - at.x, crowd.poses.z[worker]! - at.z), "from where she stood (m)").toBeLessThan(1);
  });

  // mutation: sed -i 's/^      this.book.read(tick);$/      void 0;/' src/game/engine/city-works.ts
  // mutation: sed -i 's/^      if (poses.activity\[resident\] === ACTIVITY.mend) this.goOnWith(.*$/      void 0;/' src/game/engine/city-works.ts
  for (const [where, isTime] of [
    ["to fetch it", (scene: City) => kneelsFor(scene, 2)],
    ["at its spot", ({ works }: City) => () => !works["isFetching"] && works["atIt"] >= 2],
    ["no more and brings it to its spot", ({ works, w }: City, index: number) => () => w.race.isTakenAway(index) && works["atIt"] < 0],
  ] as const) {
    it(`when the host goes as she kneels ${where}, then on the new host's machine she does it to its end, and nobody else is sent for it`, () => {
      const scene = city();
      const { w, crowd, lies, eyes, run } = scene;
      eyes.watched = true;
      const index = brokenNearDepot(scene);
      const { x, z } = w.race.props[index]!;
      lies.set(index, { x: x + 9, z });
      expect(run(200, isTime(scene, index)), "control: she is at that").toBe(true);
      const { worker } = scene.works;
      const works = new CityWorks(crowd, map, repairPortsOf(w.race, lies), { seen: () => true, anyoneNear: () => true }, null, 77);
      scene.works = works;
      crowd.overlay = (_poses, now) => works.step(now);
      const out = new Set<number>();
      const isGone = w.race.isTakenAway(index);
      const told = toldOf(scene, index);
      run(60, () => {
        if (works.worker >= 0) out.add(works.worker);
        return !w.race.propKnocked(index);
      });
      expect(told.join(), "what happened to it").toBe(isGone ? "bench swings by her" : "bench gone by her,bench swings by her");
      expect([...out].join(), "who was out").toBe(String(worker));
    });
  }

  // mutation: sed -i 's/ || how > OUT_HOW.work || / || how > OUT_HOW.fell || /' src/game/ai/civilians/civilian-events.ts
  it("when she is done and a guest's city hears the host's log, then both cities are the same and she is on her way back to work in both", () => {
    const scene = city();
    const { worker, index } = outOnTheStreet(scene, 1);
    const { crowd, works, w, run, state } = scene;
    const guest = newCrowd(map, 300, 5);
    expect(run(300, () => !w.race.propKnocked(index) && works.worker < 0), "control: mended, and she is off").toBe(true);
    run((EVENT_LEAD_TICKS + 2) / DECISION_HZ);
    guest.hear(crowd.eventLog());
    guest.step(state.seconds, [], false);
    expect(stateDigest(guest.state), "the guest's city").toBe(stateDigest(crowd.state));
    expect([intOf(crowd, worker, RESIDENT_INT.place), intOf(crowd, worker, RESIDENT_INT.legPurpose)].join(), "bound for").toBe([DEPOT, NEED.work].join());
    expect(legPose(crowd.state, worker, state.seconds, crowd.state.pose), "on foot").toBe(true);
  });
});

describe("given a host and a guest in one city, and a worker sent out on the host's machine", () => {
  /** A machine's open world with police, over the course of `race`, the host's repairs its own. */
  function machine(race: World["race"], now: () => number, isClient: boolean): OpenWorldDirector {
    const law: OpenWorldPorts["law"] = { solids: () => null, playerBusted: () => {}, sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: IDLE_FOOT_ARREST };
    const director = new OpenWorldDirector({ ...idleOpenWorldPorts(), tier: () => POPULATION_TIER.desktop, seed: () => 5, livedSeconds: DAY_S, law, now, isClient: () => isClient, repairs: repairPortsOf(race) });
    director.startOpenWorld(map);
    return director;
  }

  // mutation: sed -i 's/^    this.ports.crew?.()?.writePoses(out, crowdPoses);$//' src/game/engine/engine-openworld-law.ts
  // mutation: sed -i 's/^        this.dressHeard(shared.frame);$//' src/game/engine/engine-openworld-law.ts
  // mutation: sed -i 's/^      if (authority) ports.crew?.()?.step(crowdSeconds);$//' src/game/engine/engine-openworld-law.ts
  it("when the guest hears the host's frames, then he sees the same resident at her spot, in her own look, doing the same, and nothing is mended by his machine", () => {
    const w = makeWorld();
    w.race.enter(false, true);
    w.race.showLobby(OPENWORLD_ID);
    w.race["host"].setCarCount(0);
    let now = 0;
    const host = machine(w.race, () => now, false);
    const guest = machine(w.race, () => now, true);
    host.frame(STEP);
    host.setHour(11);
    host.step(STEP);
    const { doorX, doorZ } = map.places[DEPOT]!;
    const bench = w.race.props.findIndex((prop) => prop.prefab === PREFAB.bench && hypot2(prop.x - doorX, prop.z - doorZ) < 120);
    w.race["fell"](bench);
    const works = host.works!;
    for (let step = 0; step < 8; step++) host.step(STEP);
    works.book.dueTick[bench] = 1;
    for (let step = 0; step < 1200 && !(works.worker >= 0 && host.city!.poses.activity[works.worker] === ACTIVITY.mend); step++) host.step(STEP);
    const { worker } = works;
    expect(worker, "control: she kneels at it on the host's").toBeGreaterThanOrEqual(0);
    const frame = makeBodyFrame();
    host.writeBodies(frame);
    frame.crowdTime = host.crowdTime();
    expect(Array.from(frame.id).some((id, at) => at < frame.count && id === worker && frame.kind[at] === BODY_KIND.civilian), "her record is sent").toBe(true);
    guest.hear(host.seed, 0, host.crowdTime(), host.city!.eventLog());
    // A day and a half to catch up with, a minute of it a frame.
    for (let step = 0; step < 120; step++) {
      now += STEP / 10;
      guest.hear(host.seed, now, host.crowdTime(), host.city!.eventLog());
      guest.hearBodies(frame);
      guest.frame(STEP / 10);
    }
    const [mine, his] = [host.city!.poses, guest.city!.poses];
    expect(his.shown[worker], "drawn on the guest's").toBe(1);
    expect(hypot2(his.x[worker]! - mine.x[worker]!, his.z[worker]! - mine.z[worker]!), "between the two (m)").toBeLessThan(0.3);
    expect([his.activity[worker], his.look[worker], his.colouring[worker], his.age[worker]].join(), "what she does and looks like").toBe([ACTIVITY.mend, mine.look[worker], mine.colouring[worker], mine.age[worker]].join());
    expect(guest.works, "a crew on the guest's machine").toBeNull();
  });
});

/** Bytes a step: the few numbers V8 boxes when a call is not inlined, and no object. */
const NEXT_TO_NOTHING = 128;

describe("given a crew at work on a street full of broken things", () => {
  // mutation: sed -i 's/^    const since = this.seconds;$/    const since = this.seconds; this.trash = Array.from({ length: 64 }, () => ({ now }));/' src/game/engine/city-works.ts
  it("when it steps for ten seconds, then it allocates next to nothing a step", () => {
    const scene = city();
    const { index } = outOnTheStreet(scene);
    const { works, state } = scene;
    const from = { x: works["walkers"].x[0]!, z: works["walkers"].z[0]!, seconds: state.seconds };
    // Every reading is the same ten seconds: her way there, or as much of it as she gets.
    const again = (): void => {
      state.seconds = from.seconds;
      works["nextLook"] = 0;
      works["walkers"].place(0, from.x, from.z);
      works["goTo"](index, tickAt(from.seconds));
    };
    const tenSeconds = (): void => {
      for (let step = 0; step < 600; step++) works.step((state.seconds += 1 / FRAME_HZ));
    };
    const bytes = untilQuiet(() => {
      again();
      return allocatedBytes(tenSeconds) / 600;
    }, NEXT_TO_NOTHING);
    expect(works.worker, "control: she is at it still").toBeGreaterThanOrEqual(0);
    expect(bytes, "bytes a step").toBeLessThan(NEXT_TO_NOTHING);
  });
});
