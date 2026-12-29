import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { overRoof } from "../../world/openworld/openworld-roofs.ts";
import type { WayUp } from "../../world/openworld/openworld-ways-up.ts";
import { WAY } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "../civilians/civilian-activity.ts";
import { CAR_AWAITED, stationOf } from "./arrests.ts";
import { HOLD_HEIGHT } from "./crime-constants.ts";
import { GOES_IN, harness, kerbCar, KNOCKED_OUT, LET_GO, runFor, STEP_SECONDS, type Harness } from "./crime-fixture.test-util.ts";
import { COP_MODE } from "./foot-cops.ts";
import { HOLD } from "./player-hold.ts";
import { realMap } from "./real-map.test-util.ts";

const real = realMap();
const station = stationOf(real.map)!;
const ways = real.map.ways!;
const roofs = real.map.roofs!;
/** He stands so far (m) in over the roof from where one steps off the way up. */
const IN_M = 3;
const armed = { lies: false, strains: false, leaps: false, armed: true };

/** A way of `kind` up a building of `interior`, number `nth` of them. */
function wayUp(kind: number, interior: string, nth = 0): { way: WayUp; index: number } {
  const all = ways.map((way, index) => ({ way, index })).filter(({ way }) => way.kind === kind && real.map.places[way.place]!.interior === interior);
  const found = all[nth];
  must(found, `way ${nth} of kind ${kind} up a ${interior}`);
  return found;
}

/** The middle of roof `roof`, or a point `IN_M` on from the way's top toward it. */
function onRoofBy(way: WayUp): { x: number; z: number } {
  const { roof } = roofs[way.roof]!;
  const gap = Math.max(1, hypot2(roof.x - way.topX, roof.z - way.topZ));
  return { x: way.topX + ((roof.x - way.topX) / gap) * IN_M, z: way.topZ + ((roof.z - way.topZ) / gap) * IN_M };
}

/** The player on the roof `way` leads to, with a chase of him open and two cops after him, one of them at the way's foot. */
class RoofChase {
  readonly run: Harness;
  readonly way: WayUp;
  x: number;
  z: number;
  feet: number;

  constructor(way: WayUp, seed: number, cops = 1) {
    this.way = way;
    this.run = harness([], { map: real.map, sight: real.sight, seed, rides: { ...kerbCar({ x: 0 }), carForArrest: () => CAR_AWAITED } });
    const at = onRoofBy(way);
    this.x = at.x;
    this.z = at.z;
    this.feet = way.top;
    const { climbs, walkers } = this.run.scene.foot;
    const foot = { x: 0, z: 0 };
    climbs.footOf(ways.indexOf(way), foot);
    for (let cop = 0; cop < cops; cop++) {
      const node = walkers.nearestSeenNode(foot.x, foot.z);
      walkers.place(cop, real.map.graph.nodeX[node]! + cop, real.map.graph.nodeZ[node]!);
    }
    this.stand();
    runFor(this.run, STEP_SECONDS);
    this.run.scene.playerFought(this.run.now);
  }

  stand(does = { ...armed, armed: false }): void {
    this.run.scene.setFoot(true, this.x, this.z, 1, 0, 0, 0, this.feet, does);
  }

  /** The cop on a ladder, in the house or on the roofs, -1 for none. */
  get climber(): number {
    const { climbs } = this.run.scene.foot;
    return [0, 1, 2].find((cop) => climbs.isUp(cop)) ?? -1;
  }

  /** Steps until `ready` or `seconds` are over: the seconds it took. */
  until(seconds: number, ready: () => boolean, each: () => void = () => {}): number {
    let took = 0;
    while (took < seconds && !ready()) {
      runFor(this.run, STEP_SECONDS);
      each();
      took += STEP_SECONDS;
    }
    return took;
  }

  get hold() {
    return this.run.scene.foot.players[0]!.hold;
  }
}

const CASES = [
  { it: "a rowhome's fire escape", way: () => wayUp(WAY.escape, "rowhome").way },
  { it: "a rowhome's ladder", way: () => wayUp(WAY.ladder, "rowhome").way },
  { it: "a rowhome's hatch", way: () => wayUp(WAY.hatch, "rowhome").way },
  { it: "a corner store's ladder", way: () => wayUp(WAY.ladder, "store").way },
];

describe("given a player on foot on a roof with the police after him", () => {
  // mutation: sed -i 's/^      else if (cop === climber) climbs.send(cop, taken, this.roof, seconds);/      else if (cop === climber) void taken;/' src/game/ai/openworld-crime/player-law.ts
  it.each(CASES)("when $it leads to it, then a cop comes up that way within its climb's time and the way there, the bar empty till he is on the roof, and cuffs him there", ({ way }) => {
    for (const seed of [1, 2, 3]) {
      const chase = new RoofChase(way(), seed);
      const { walkers } = chase.run.scene.foot;
      let throughHeight = 0;
      let climbed = 0;
      const poses = chase.run.scene.copPoses;
      const took = chase.until(60, () => chase.hold.kind !== HOLD.none, () => {
        const cop = chase.climber;
        if (chase.hold.heldFor > 0 && (cop < 0 || Math.abs(walkers.y[cop]! - chase.feet) > HOLD_HEIGHT)) throughHeight++;
        if (cop >= 0 && poses.activity[cop] === ACTIVITY.climb) climbed++;
      });
      const cop = chase.hold.hands[0]!;
      expect(cop, `seed ${seed}: a cop has him`).toBeGreaterThanOrEqual(0);
      expect(took, `seed ${seed}: seconds to him`).toBeLessThan(chase.way.top / 1.7 + 16);
      expect(throughHeight, `seed ${seed}: steps the bar ran through the height`).toBe(0);
      expect(climbed, `seed ${seed}: steps he was drawn on the rungs`).toBeGreaterThan(chase.way.kind === WAY.hatch ? -1 : 20);
      expect(walkers.y[cop]!, `seed ${seed}: on that roof`).toBeCloseTo(chase.way.top, 1);
      expect(poses.feetY[cop]!, `seed ${seed}: drawn on it`).toBeCloseTo(chase.way.top, 1);
      chase.until(20, () => chase.run.footBusts.length > 0);
      expect(chase.run.footBusts, `seed ${seed}: cuffed`).toHaveLength(1);
    }
  });

  // mutation: sed -i 's/^      else if (cops.isAfter(cop)) {/      else if (cops.isAfter(cop)) climbs.send(cop, taken, this.roof, seconds);\n      else if (rank > 9) {/' src/game/ai/openworld-crime/player-law.ts
  it("when two cops are after him, then one goes up and the other waits in the street where he may come down", () => {
    for (const seed of [1, 2, 3]) {
      const chase = new RoofChase(wayUp(WAY.escape, "rowhome").way, seed, 2);
      chase.run.scene.foot.ladder.add(0, 20);
      const { walkers, table } = chase.run.scene.foot;
      chase.until(30, () => chase.hold.kind !== HOLD.none);
      const others = [0, 1, 2].map((index) => table.copAt(0, index)).filter((cop) => cop >= 0 && cop !== chase.hold.hands[0]);
      expect(others.length, `seed ${seed}: control: more than one is after him`).toBeGreaterThan(0);
      for (const cop of others) expect(walkers.y[cop], `seed ${seed}: cop ${cop} is in the street`).toBe(0);
    }
  });

  // mutation: sed -i 's/^    climbs.goFor(cop, this.roof);/    void climbs;/' src/game/ai/openworld-crime/player-law.ts
  it("when he steps over to the next roof while the cop is on the ladder, then the cop goes over after him and has him there", () => {
    const { routes } = harness([], { map: real.map, sight: real.sight }).scene.foot.climbs;
    const over = ways.flatMap((way) => roofs.map((_, at) => ({ way, at })).filter(({ at }) => at !== way.roof && way.kind !== WAY.hatch && routes.serves(way, at) && roofs[at]!.roof.top !== way.top && roofs[at]!.roof.halfDepth > 4));
    expect(over.length, "control: roofs a cop gets to over another").toBeGreaterThan(3);
    for (const { way, at } of over.slice(0, 4)) {
      const chase = new RoofChase(way, 1);
      const { walkers } = chase.run.scene.foot;
      chase.until(40, () => chase.climber >= 0 && walkers.y[chase.climber]! > 4);
      const { roof } = roofs[at]!;
      Object.assign(chase, { x: roof.x, z: roof.z, feet: roof.top });
      chase.stand();
      chase.until(40, () => chase.hold.kind !== HOLD.none);
      const cop = chase.hold.hands[0]!;
      expect(cop, `roof ${at}: a cop has him`).toBeGreaterThanOrEqual(0);
      runFor(chase.run, 1);
      expect(walkers.y[cop], `roof ${at}: on that roof`).toBeCloseTo(roof.top, 1);
    }
  });

  // mutation: sed -i 's/^    if (on >= 0 \&\& (wanted < 0 || !routes.leads(on, wanted))) {/    if (on < -9) {/' src/game/ai/openworld-crime/cop-climbs.ts
  it("when he is down in the street again as the cop gets up there, then the cop comes down after him and runs on", () => {
    for (const seed of [1, 2, 3]) {
      const chase = new RoofChase(wayUp(WAY.ladder, "rowhome").way, seed);
      const { walkers, cops } = chase.run.scene.foot;
      chase.until(40, () => cops.mode.includes(COP_MODE.roof));
      const cop = cops.mode.indexOf(COP_MODE.roof);
      expect(cop, `seed ${seed}: control: he is up`).toBeGreaterThanOrEqual(0);
      const foot = { x: 0, z: 0 };
      chase.run.scene.foot.climbs.footOf(ways.indexOf(chase.way), foot);
      Object.assign(chase, { x: foot.x + chase.way.outX * 2, z: foot.z + chase.way.outZ * 2, feet: 0 });
      chase.stand();
      const took = chase.until(40, () => chase.hold.kind !== HOLD.none);
      expect(walkers.y[cop], `seed ${seed}: down`).toBe(0);
      expect(took, `seed ${seed}: seconds till he has him in the street`).toBeLessThan(chase.way.top / 1.7 + 8);
    }
  });

  // mutation: sed -i 's/^      const gap = this.cops.gapTo(cop, body.x, body.z);/      const gap = -1;/; s/^      if (this.walkers.y\[cop\] === 0 \&\& this.climbs.routes.overEdge(.*$/      return true;/' src/game/ai/openworld-crime/foot-law.ts
  it("when he keeps behind the parapet of a roof nothing leads to, then the cops in the street do not see him and the chase of him runs out; at its edge they do", () => {
    const { routes } = harness([], { map: real.map, sight: real.sight }).scene.foot.climbs;
    const lone = roofs.findIndex(({ roof }, at) => !ways.some((way) => routes.serves(way, at)) && roof.halfDepth > 5 && roof.top > 10);
    const { roof } = roofs[lone]!;
    const chaseLasts = (out: number): boolean => {
      const run = harness([], { map: real.map, sight: real.sight, seed: 3 });
      const { walkers, table } = run.scene.foot;
      const street = { x: roof.x + roof.cos * (roof.halfDepth + 9), z: roof.z - roof.sin * (roof.halfDepth + 9) };
      const x = roof.x + roof.cos * out;
      const z = roof.z - roof.sin * out;
      expect(overRoof(roof, x, z), "control: he is on it").toBe(true);
      walkers.place(0, street.x, street.z);
      run.scene.setFoot(true, x, z, 1, 0, 0, 0, roof.top);
      runFor(run, STEP_SECONDS);
      run.scene.playerFought(run.now);
      for (let step = 0; step < 400 && run.scene.foot.players[0]!.openCase >= 0; step++) {
        walkers.place(table.copAt(0, 0), street.x, street.z);
        runFor(run, STEP_SECONDS);
      }
      expect(run.grips, "nobody has him through the height").toHaveLength(0);
      return run.scene.foot.players[0]!.openCase >= 0;
    };
    expect(chaseLasts(0), "in its middle").toBe(false);
    expect(chaseLasts(roof.halfDepth - 0.4), "at its edge").toBe(true);
  });
});

describe("given a cop left up on a roof", () => {
  // mutation: sed -i 's/^      if (over >= 0 \&\& goal >= 0 \&\& !this.routes.isOnward(on, over, goal)) continue;/      void over;/' src/game/ai/openworld-crime/cop-climbs.ts
  it("when he goes down from any metre of a roof somebody can climb, then he is in the street within 20 s: he never steps onto one that leads nowhere", () => {
    const { climbs, walkers, cops } = harness([], { map: real.map, sight: real.sight }).scene.foot;
    let tried = 0;
    let left = 0;
    for (const [at, { roof }] of roofs.entries()) {
      if (climbs.wayDown(at, roof.x, roof.z) < 0) continue;
      for (let out = -roof.halfDepth; out <= roof.halfDepth; out++) {
        for (let along = -roof.halfWidth; along <= roof.halfWidth; along++) {
          const x = roof.x + roof.cos * out + roof.sin * along;
          const z = roof.z - roof.sin * out + roof.cos * along;
          if (!climbs.routes.holds(x, z, roof.top) || climbs.routes.under(x, roof.top, z) !== at) continue;
          tried++;
          walkers.place(0, x, z, roof.top);
          cops.mode[0] = COP_MODE.roof;
          for (let step = 0; step < 200 && climbs.isUp(0); step++) climbs.step(0, step * STEP_SECONDS);
          if (climbs.isUp(0)) left++;
        }
      }
    }
    expect(tried, "control: places tried").toBeGreaterThan(1000);
    expect(left, "places he is still up from").toBe(0);
  });
});

describe("given a cop on a ladder", () => {
  // mutation: sed -i 's/^      if (body.feet - walkers.y\[cop\]! < KICKED) this.kicked(cop, body);/      void body;/' src/game/ai/openworld-crime/cop-climbs.ts
  it("when the player comes down on him, then the cop is kicked off it and falls from there", () => {
    const chase = new RoofChase(wayUp(WAY.ladder, "rowhome").way, 2);
    const { walkers } = chase.run.scene.foot;
    chase.until(40, () => chase.climber >= 0 && walkers.y[chase.climber]! > 3);
    const cop = chase.climber;
    const height = walkers.y[cop]!;
    Object.assign(chase, { x: walkers.x[cop], z: walkers.z[cop], feet: height + 1.3 });
    chase.stand();
    runFor(chase.run, 2 * STEP_SECONDS);
    expect(chase.run.copDowns, "cops down").toHaveLength(1);
    const [fall] = chase.run.scene.takeCopStrikes();
    expect(fall!.y, "from the height he was at").toBeGreaterThan(height - 0.5);
    expect(chase.hold.kind, "nobody holds him").toBe(HOLD.none);
  });
});

describe("given a player cuffed on a roof", () => {
  /** His own machine does as the law says: he walks where he is led and climbs down when told. */
  function obeys(chase: RoofChase): void {
    const { run, way } = chase;
    const led = run.footLed.at(-1);
    if (run.footClimbs.length === 0 && led !== undefined) {
      const gap = hypot2(led.x - chase.x, led.z - chase.z);
      const share = Math.min(1, (1.4 * STEP_SECONDS) / Math.max(gap, 1e-6));
      chase.x += (led.x - chase.x) * share;
      chase.z += (led.z - chase.z) * share;
    } else if (run.footClimbs.length > 0) chase.feet = Math.max(way.foot, chase.feet - 1.3 * STEP_SECONDS);
    chase.stand();
  }

  /** What may hold an arrest up on a roof, and how long (s) the law lets it. */
  const HELD_UP = [
    { it: "he never gets to the ladder", limit: () => 25, stuck: () => {} },
    { it: "he never comes down the ladder", limit: (way: WayUp) => way.top - way.foot + 8, stuck: (chase: RoofChase) => Object.assign(chase, { x: chase.way.topX, z: chase.way.topZ }) },
    { it: "his cop never comes down after him", limit: (way: WayUp) => way.top + 8, stuck: (chase: RoofChase, cop: number, from: { x: number; z: number }) => {
      Object.assign(chase, chase.run.footClimbs.length === 0 ? { x: chase.way.topX, z: chase.way.topZ } : { feet: chase.way.foot });
      chase.run.scene.foot.walkers.place(cop, from.x, from.z, chase.way.top);
    } },
  ];

  // mutation: sed -i 's/^    if (this.custody.isStuck) {/    if (false) {/' src/game/ai/openworld-crime/player-law.ts
  it.each(HELD_UP)("when $it, then within two seconds of that stage's limit his cop has struck him down and he is at the station, once, and the cop comes down by himself", ({ limit, stuck }) => {
    for (const seed of [1, 2]) {
      const chase = new RoofChase(wayUp(WAY.ladder, "rowhome").way, seed);
      const { run, way } = chase;
      chase.until(60, () => run.footBusts.length > 0);
      const cop = run.arrested[0]!.cop;
      const { walkers, cops, players } = run.scene.foot;
      const from = { x: walkers.x[cop]!, z: walkers.z[cop]! };
      const took = chase.until(120, () => run.footDelivered.length > 0, () => {
        if (!run.footClimbs.includes(KNOCKED_OUT)) stuck(chase, cop, from);
        chase.stand();
      });
      expect(took, `seed ${seed}: seconds`).toBeLessThan(limit(way) + 2.5);
      expect(took, `seed ${seed}: the stage had its time`).toBeGreaterThan(limit(way));
      expect(run.footClimbs.filter((said) => said === KNOCKED_OUT), `seed ${seed}: struck down once`).toHaveLength(1);
      const { x, z, letGo } = run.footDelivered[0]!;
      expect(hypot2(x - station.x, z - station.z), `seed ${seed}: from the station's door (m)`).toBeLessThan(0.1);
      expect(letGo, `seed ${seed}: brought there`).toBe(false);
      run.scene.setFoot(true, x, z, 1, 0, 0, 0, 0);
      runFor(run, 25);
      expect(run.footDelivered, `seed ${seed}: set down once`).toHaveLength(1);
      expect(players[0]!["arrested"], `seed ${seed}: in nobody's hands`).toBe(false);
      expect(walkers.y[cop], `seed ${seed}: his cop's feet`).toBe(0);
      expect(cops.mode[cop], `seed ${seed}: his cop`).toBe(COP_MODE.patrol);
    }
  });

  // mutation: sed -i 's/^      this.engine?.letGo();/      void 0;/' src/game/ai/openworld-crime/player-law.ts
  it("when somebody puts his cop down up there, then he is free where he stands, not set down in the street", () => {
    const chase = new RoofChase(wayUp(WAY.escape, "rowhome").way, 1);
    const { run } = chase;
    chase.until(60, () => run.footBusts.length > 0);
    runFor(run, 1);
    run.scene.foot.knockCop(run.arrested[0]!.cop, run.now);
    runFor(run, 1);
    expect(run.footClimbs.join(","), "what his machine was told").toBe(String(LET_GO));
    expect(run.footDelivered, "set down nowhere").toHaveLength(0);
    expect(run.scene.foot.players[0]!["arrested"], "in nobody's hands").toBe(false);
  });

  // mutation: sed -i 's/^      engine?.climbsDown(this.way);/      void engine;/' src/game/ai/openworld-crime/roof-custody.ts
  it.each([{ kind: WAY.escape, it: "a fire escape" }, { kind: WAY.hatch, it: "a hatch" }])("when $it is the way down, then he climbs down it, his cop after him, and he is led off from its foot", ({ kind }) => {
    for (const seed of [1, 2]) {
      const chase = new RoofChase(wayUp(kind, "rowhome").way, seed);
      const { run } = chase;
      const { foot } = run.scene;
      chase.until(60, () => run.footBusts.length > 0);
      const cop = run.arrested[0]!.cop;
      run.footLed.length = 0;
      chase.until(60, () => foot.players[0]!["custody"].active === false, () => obeys(chase));
      expect(run.footClimbs.join(","), `seed ${seed}: what his machine was told`).toBe(kind === WAY.hatch ? `${ways.indexOf(chase.way)},${GOES_IN}` : `${ways.indexOf(chase.way)}`);
      expect(foot.walkers.y[cop], `seed ${seed}: his cop is down`).toBe(0);
      const street = { x: 0, z: 0 };
      foot.climbs.footOf(ways.indexOf(chase.way), street);
      runFor(run, STEP_SECONDS);
      const at = run.footLed.at(-1)!;
      expect(hypot2(at.x - street.x, at.z - street.z), `seed ${seed}: led from the foot of it (m)`).toBeLessThan(1.5);
    }
  });
});
