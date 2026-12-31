import { describe, expect, it } from "vitest";
import { detCos, detSin, hypot2 } from "../../kernel/physics-core.js";
import { must } from "../../kernel/must.test-util.ts";
import { NEVER_TICK } from "../civilians/civilian-constants.ts";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildParkingSpots } from "../../world/openworld/openworld-parking.ts";
import { drawnHalf, STOOP } from "../../world/openworld/openworld-facade-solids.ts";
import { buildRoadNetwork } from "../../world/openworld/openworld-roads.ts";
import { carDoorSpot, type DoorSpot } from "../civilians/civilian-car-door.ts";
import { PathFinder } from "../civilians/walk-path.ts";
import { BOARD_REACH, CAR_BOARD_SECONDS, CRIME_HZ, DOOR_APPROACH, ESCORT_ARRIVE, FOOT_COP_COUNT, LAST_NODE_APPROACH, MAX_SUBJECTS, PATROL_COPS, PATROL_RECENT } from "./crime-constants.ts";
import { stationOf } from "./arrests.ts";
import { FootCops } from "./foot-cops.ts";
import { roundCar } from "./round-car.ts";
import { FootLaw } from "./foot-law.ts";
import type { WalkGraph } from "../../world/openworld/walk-graph.ts";
import { FootWalkers } from "./foot-walkers.ts";
import type { OffenceSource, Spot, Walk } from "./offence-source.ts";
import { IDLE_FOOT_ARREST } from "./crime-fixture.test-util.ts";
import { realMap, type RealMap } from "./real-map.test-util.ts";
import { WILL } from "./suspect-will.ts";

const real: RealMap = realMap();
const station = stationOf(real.map);
must(station, "the real map has its police station");
const STATION = station;
const SEEDS = [7, 8, 9];
/** Ten minutes of the law's grid steps, a new crime at a random door every twenty seconds (the real city has far more). */
const MINUTES = 10;
const STEPS = MINUTES * 60 * CRIME_HZ;
const CRIME_EVERY_STEPS = 20 * CRIME_HZ;
const RESIDENTS = 8;
const WALKERS = FOOT_COP_COUNT + MAX_SUBJECTS;
/** A walker may come to the same corner (as the nearest node, entering it afresh) this many times in the ten minutes: a chase round a block passes a corner a few times, a loop passes it dozens. */
const MOST_REVISITS = 8;
/** The beat covers ground: over ten minutes the patrolling cops are, on average, in at least this many of the city's `CELL` m squares (a beat of a block or two gets 13; legs of a block or less, 9). */
const CELL = 40;
const LEAST_MEAN_CELLS = 11;
/** Sample points round the walk graph's nodes, each a few metres off one: a corner lot has some whose nearest node is across its wall. */
const SAMPLES = 2000;
const NODE_STRIDE = 7;
/** The reference pass asks a sight line of nearly every node a sample, so the row reads fewer samples. */
const REFERENCE_SAMPLES = 150;
const SAMPLE_OFFSET = 5;

/** The society's rows as the law reads them, for the doors of the real map: a crime at a door is wanted until the host's bust. */
class Scene {
  readonly law: FootLaw;
  readonly wanted = new Uint8Array(RESIDENTS);
  private readonly spotX = new Float64Array(RESIDENTS);
  private readonly spotZ = new Float64Array(RESIDENTS);
  private readonly doors = real.map.places.filter((place) => place.doorNode >= 0);
  private crimes = 0;
  /** How far (m) the arresting cop stood from the station's door at each arrest the host was asked to raise. */
  readonly doorGaps: number[] = [];

  constructor(seed: number, sight: boolean) {
    const source: OffenceSource = {
      residentCount: RESIDENTS,
      askedOfCount: 0,
      askedOf: () => -1,
      askedPlayer: () => false,
      callDoneTick: () => NEVER_TICK,
      wanted: (resident) => this.wanted[resident] === 1,
      spellOf: (resident) => 5000 + resident,
      fightTick: () => NEVER_TICK,
      fightPartner: () => -1,
      standing: (resident, _seconds, out: Spot) => {
        out.x = this.spotX[resident]!;
        out.z = this.spotZ[resident]!;
        return true;
      },
      legDepartSeconds: () => 0,
      held: () => false,
      onStreet: (_resident, out: Walk) => {
        out.x = 0;
        out.z = 0;
        out.dirX = 0;
        out.dirZ = 1;
        return false;
      },
      mayBeStopped: () => true,
      walksOn: () => true,
      knocked: () => false,
      reportDoneTick: () => 0,
      nerveOf: () => {},
      willOf: () => WILL.runs,
      edgeOf: () => {},
      homeNode: () => -1,
      isOpen: () => false,
    };
    this.law = new FootLaw(
      real.map,
      source,
      { bust: (resident) => this.raised(resident), cuffed: () => {}, jaywalked: () => {}, asked: () => {}, playerAsked: () => {}, copDown: () => {}, spared: () => {}, ran: () => {}, gotAway: () => {}, resisted: () => {}, carComes: () => {}, rode: () => {}, alighted: () => {}, wrecked: () => {}, brokeOut: () => {}, droveOff: () => {}, getaway: null, footChased: () => {}, footFelled: () => {}, footGripped: () => {}, footArrested: () => {}, chaseStep: () => {}, driverActor: () => -1, carOfActor: () => -1, driverDoor: () => false, driverOut: () => false, self: () => 0, placeCarNear: () => false, footArrest: IDLE_FOOT_ARREST },
      { opened: () => true, closed: () => {}, cars: () => null, rides: () => null, copBeaten: () => {}, droveOff: () => {} },
      seed,
      { lineOfSight: sight ? real.sight : null, signals: null, otherCopsSee: null },
      12,
    );
    this.law.authority = true;
  }

  private raised(resident: number): void {
    const { table, walkers } = this.law;
    const cop = table.holder[table.subjectOf[resident]!]!;
    this.wanted[resident] = 0;
    this.doorGaps.push(hypot2(walkers.x[cop]! - STATION.x, walkers.z[cop]! - STATION.z));
  }

  /** A crime at a door picked by (step, seed). */
  commit(step: number, seed: number): void {
    const resident = this.crimes % RESIDENTS;
    const door = this.doors[(step * 7 + seed * 13) % this.doors.length]!;
    this.spotX[resident] = door.doorX;
    this.spotZ[resident] = door.doorZ;
    this.wanted[resident] = 1;
    this.crimes++;
  }
}

type Tally = { insideSteps: number; mostRevisits: number; cells: number[]; doorGaps: number[] };

const tallies = new Map<string, Tally>();

/** Runs ten minutes of crimes and counts, over every walker, the steps spent inside a building and the most times one corner was entered afresh; `corners` the distinct corners each patrolling cop was at. */
function tally(seed: number, sight: boolean, crimes: boolean): Tally {
  const key = `${seed}/${sight}/${crimes}`;
  const kept = tallies.get(key);
  if (kept !== undefined) return kept;
  const scene = new Scene(seed, sight);
  const walkers = scene.law.walkers;
  const last = new Int32Array(WALKERS).fill(-1);
  const visits = Array.from({ length: WALKERS }, () => new Map<number, number>());
  const out: Tally = { insideSteps: 0, mostRevisits: 0, cells: [], doorGaps: scene.doorGaps };
  const cells = Array.from({ length: PATROL_COPS }, () => new Set<string>());
  for (let step = 1; step <= STEPS; step++) {
    if (crimes && step % CRIME_EVERY_STEPS === 0) scene.commit(step, seed);
    scene.law.advance();
    for (let cop = 0; cop < PATROL_COPS; cop++) cells[cop]!.add(`${Math.floor(walkers.x[cop]! / CELL)},${Math.floor(walkers.z[cop]! / CELL)}`);
    for (let walker = 0; walker < WALKERS; walker++) {
      if (real.insideBuilding(walkers.x[walker]!, walkers.z[walker]!)) out.insideSteps++;
      const node = walkers.nearestNode(walkers.x[walker]!, walkers.z[walker]!);
      if (node === last[walker]) continue;
      last[walker] = node;
      const seen = (visits[walker]!.get(node) ?? 0) + 1;
      visits[walker]!.set(node, seen);
      out.mostRevisits = Math.max(out.mostRevisits, seen);
    }
  }
  for (let cop = 0; cop < PATROL_COPS; cop++) out.cells.push(cells[cop]!.size);
  tallies.set(key, out);
  return out;
}

describe("given the real open world and ten minutes of crimes", () => {
  it("when cops chase and arrest, then nobody walks into a building, whatever corner the chase turns", () => {
    for (const seed of SEEDS) expect(tally(seed, true, true).insideSteps, `walker-steps inside a building (seed ${seed})`).toBe(0);
  });

  it("when cops chase and arrest, then no walker keeps coming back to one corner", () => {
    for (const seed of SEEDS) expect(tally(seed, true, true).mostRevisits, `most times one corner was entered (seed ${seed})`).toBeLessThanOrEqual(MOST_REVISITS);
  });
});

describe("given the real open world with its police station and ten minutes of crimes", () => {
  it("when cops arrest, then each arrest is raised with the cop at the station's door, wherever the suspect was cuffed", () => {
    let arrests = 0;
    for (const seed of SEEDS) {
      const { doorGaps } = tally(seed, true, true);
      arrests += doorGaps.length;
      for (const gap of doorGaps) expect(gap, `cop's distance from the station's door at an arrest (seed ${seed})`).toBeLessThanOrEqual(ESCORT_ARRIVE);
    }
    expect(arrests, "arrests raised in the ten minutes, three seeds").toBeGreaterThanOrEqual(3);
  });
});

describe("given a patrol car parked in a kerb space of the real map and a cop with his suspect at the sidewalk's corner nearest it", () => {
  /** Every this many kerb spaces one is read: 45 of the 450. */
  const SPACE_STRIDE = 10;

  it("when he leads her to it, then he is at its driver's door before the time for that is up, whichever space it is (at 8 of 45 he stood at the corner, too far off to leave the sidewalk)", () => {
    const { nodeX, nodeZ } = real.map.graph;
    const spots = buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT)));
    const walkers = new FootWalkers(real.map.graph, FOOT_COP_COUNT, real.sight);
    const cops = new FootCops(walkers, real.map.graph, new PathFinder(real.map.graph), 7);
    const door: DoorSpot = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    const way = { x: 0, z: 0 };
    const missed: number[] = [];
    for (let spot = 0; spot < spots.count; spot += SPACE_STRIDE) {
      carDoorSpot(spots.x[spot]!, spots.z[spot]!, spots.yaw[spot]!, 0, CAR_STYLES.police, door);
      const corner = walkers.nearestSeenNode(door.x, door.z);
      walkers.place(0, nodeX[corner]!, nodeZ[corner]!);
      cops.escort(0, door.x, door.z);
      cops.leaveSidewalkFor(0, DOOR_APPROACH);
      for (let step = 0; step < CAR_BOARD_SECONDS * CRIME_HZ && cops.gapTo(0, door.x, door.z) > BOARD_REACH; step++) {
        const aim = roundCar(door.x, door.z, door.yaw, walkers.x[0]!, walkers.z[0]!, true, way) ? way : door;
        if (cops.hasStopped(0)) cops.leaveSidewalkFor(0, LAST_NODE_APPROACH);
        cops.aimX[0] = aim.x;
        cops.aimZ[0] = aim.z;
        cops.step(0, step);
      }
      if (cops.gapTo(0, door.x, door.z) > BOARD_REACH) missed.push(spot);
    }
    expect(spots.count, "kerb spaces").toBeGreaterThan(400);
    expect(missed.join(" "), "spaces he did not get to").toBe("");
  });
});

describe("given a cop standing beside a corner lot of the real map", () => {
  it("when the nearest corner is across a building, then the node he walks to is the nearest one he can see", () => {
    const walkers = new FootWalkers(real.map.graph, 1, real.sight);
    const { nodeX, nodeZ } = real.map.graph;
    let across = 0;
    for (let sample = 0; sample < SAMPLES; sample++) {
      const node = (sample * NODE_STRIDE) % nodeX.length;
      const x = nodeX[node]! + SAMPLE_OFFSET * detCos(sample);
      const z = nodeZ[node]! + SAMPLE_OFFSET * detSin(sample);
      if (real.insideBuilding(x, z) || !real.sight(x, z, nodeX[node]!, nodeZ[node]!)) continue;
      const seen = walkers.nearestSeenNode(x, z);
      if (seen !== walkers.nearestNode(x, z)) across++;
      expect(real.sight(x, z, nodeX[seen]!, nodeZ[seen]!), `a clear line from sample ${sample} to its node`).toBe(true);
    }
    expect(across, "samples whose nearest node was across a building").toBeGreaterThan(0);
  });
});

describe("given a cop at a rowhome's front door and the one he chases gone out by the back", () => {
  // mutation: sed -i 's/      if (this.clear(x, z, nodeX\[next\]!, nodeZ\[next\]!)) return next;/      return next;/' src/game/ai/openworld-crime/foot-walkers.ts
  it("when he goes after him to the foot of the back steps or the yard's end, then the corner he runs to is one that sees him, there is a way to it, and at its end the last metres are clear (guard)", () => {
    const { graph, places } = real.map;
    const walkers = new FootWalkers(graph, 1, real.sight);
    const finder = new PathFinder(graph);
    const noFear = new Float32Array(graph.nodeX.length);
    const lost: string[] = [];
    const homes = places.filter((place) => place.backDoor === true && place.doorNode >= 0);
    expect(homes.length, "houses with a back door").toBeGreaterThan(100);
    for (const home of homes) {
      for (const out of [STOOP.landing / 2, STOOP.run + 0.4, 7]) {
        const back = drawnHalf(home.depth) + out;
        const x = home.x - back * detCos(home.yaw);
        const z = home.z + back * detSin(home.yaw);
        walkers.place(0, home.doorX, home.doorZ);
        const node = walkers.nearestSeenNode(x, z);
        const isSeen = real.sight(graph.nodeX[node]!, graph.nodeZ[node]!, x, z);
        if (!isSeen || !walkers.plan(0, finder, node, noFear, 0) || walkers.routeEnd(0) !== node) lost.push(`${home.name} ${out.toFixed(1)} m out: ${isSeen ? "no way" : "a wall between"}`);
      }
    }
    expect(lost.slice(0, 3).join("; "), "he loses him at").toBe("");
  });
});

describe("given points on and beside the real map's sidewalks, some inside buildings", () => {
  it("when the nearest node in the clear is asked for, then it is the one a pass over every node in index order finds, with a fraction of the sight lines", () => {
    let lines = 0;
    let referenceLines = 0;
    let seeingLines = 0;
    let seeingReferenceLines = 0;
    const counted = (ax: number, az: number, bx: number, bz: number): boolean => {
      lines++;
      return real.sight(ax, az, bx, bz);
    };
    const walkers = new FootWalkers(real.map.graph, 1, counted);
    const { nodeX, nodeZ } = real.map.graph;
    for (let sample = 0; sample < REFERENCE_SAMPLES; sample++) {
      const node = (sample * NODE_STRIDE) % nodeX.length;
      const x = nodeX[node]! + SAMPLE_OFFSET * detCos(sample);
      const z = nodeZ[node]! + SAMPLE_OFFSET * detSin(sample);
      let seen = -1;
      let seenGap = Infinity;
      let any = 0;
      let anyGap = Infinity;
      const referenceBefore = referenceLines;
      const before = lines;
      for (let n = 0; n < nodeX.length; n++) {
        const gap = hypot2(nodeX[n]! - x, nodeZ[n]! - z);
        if (gap < anyGap) {
          anyGap = gap;
          any = n;
        }
        if (gap >= seenGap) continue;
        referenceLines++;
        if (!real.sight(x, z, nodeX[n]!, nodeZ[n]!)) continue;
        seenGap = gap;
        seen = n;
      }
      expect(walkers.nearestSeenNode(x, z), `sample ${sample}`).toBe(seen >= 0 ? seen : any);
      // A point that sees no node (inside a building) has every pass ask about every node: only the others tell the passes apart.
      if (seen >= 0) {
        seeingReferenceLines += referenceLines - referenceBefore;
        seeingLines += lines - before;
      }
    }
    expect(seeingLines, "sight lines asked from points that see a node, against the plain pass's").toBeLessThan(seeingReferenceLines / 3);
  });
});

describe("given a graph of a few nodes and a sight that blocks some of them", () => {
  const graphOf = (xs: number[], zs: number[]): WalkGraph => ({ nodeX: Float32Array.from(xs), nodeZ: Float32Array.from(zs), edgeStart: new Int32Array(xs.length + 1), edgeTo: new Int32Array(0), edgeLength: new Float32Array(0), edgeCrossing: new Uint8Array(0) });
  /** A sight that asks `asked` its target's x and is clear to the nodes at x in `clear`. */
  const sightTo = (asked: number[], clear: readonly number[]) => (_ax: number, _az: number, bx: number): boolean => {
    asked.push(bx);
    return clear.includes(bx);
  };

  it("when two nodes are as near and the lower one is blocked, then the higher one is the node he sees, and the lower is asked about once", () => {
    const asked: number[] = [];
    const walkers = new FootWalkers(graphOf([0, 3, 9], [-3, 0, 9]), 1, sightTo(asked, [3, 9]));
    expect(walkers.nearestSeenNode(0, 0)).toBe(1);
    expect(asked, "the x of each node asked, in order").toEqual([0, 3]);
  });

  it("when seven nearer nodes are blocked and a far one is clear, then the far one is the node he sees after the six nearest-first tries and the full pass; with every node blocked, the nearest", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 20];
    const zs = xs.map(() => 0);
    const asked: number[] = [];
    expect(new FootWalkers(graphOf(xs, zs), 1, sightTo(asked, [20])).nearestSeenNode(0, 0)).toBe(7);
    expect(asked.length, "six tries, then the pass over all eight").toBe(14);
    expect(new FootWalkers(graphOf(xs, zs), 1, sightTo([], [])).nearestSeenNode(0, 0)).toBe(0);
  });
});

describe("given the real open world and ten minutes of patrolling", () => {
  it("when no crime calls them, then the cops walk the sidewalks and crossings without entering a building", () => {
    for (const seed of SEEDS) expect(tally(seed, true, false).insideSteps, `walker-steps inside a building (seed ${seed})`).toBe(0);
  });

  it("when no crime calls them, then each cop walks a beat across the city, not round one corner", () => {
    const cells: number[] = [];
    for (const seed of SEEDS) {
      const patrol = tally(seed, true, false);
      cells.push(...patrol.cells);
      expect(patrol.mostRevisits, `most times one corner was entered (seed ${seed})`).toBeLessThanOrEqual(MOST_REVISITS);
    }
    expect(cells.reduce((sum, count) => sum + count, 0) / cells.length, "cells a cop was in, on average").toBeGreaterThanOrEqual(LEAST_MEAN_CELLS);
  });
});

describe("given a cop's last few corners", () => {
  it("when he picks the next from the same spot by the same draws again and again, then none is one of the last `PATROL_RECENT` he went to, and the first is free again after those", () => {
    for (const seed of SEEDS) {
      const cop = 0;
      const pickedFrom = ({ doorX, doorZ }: { doorX: number; doorZ: number }): number[] => {
        const { cops, walkers } = new Scene(seed, true).law;
        const draw = cops["patrolDraws"][cop]!;
        return Array.from({ length: PATROL_RECENT + 2 }, () => {
          walkers.place(cop, doorX, doorZ);
          cops["patrolDraws"][cop] = draw;
          cops["pauseLeft"][cop] = 0;
          cops["patrol"](cop);
          return walkers.routeEnd(cop);
        });
      };
      // From a door whose draws hold a corner for each time: by the city's edge few are in reach.
      let picked: number[] = [-1];
      for (const place of real.map.places) if (place.doorNode >= 0 && picked.includes(-1)) picked = pickedFrom(place);
      expect(picked.includes(-1), `a corner each time (seed ${seed})`).toBe(false);
      expect(new Set(picked.slice(0, PATROL_RECENT + 1)).size, `different corners in a row (seed ${seed})`).toBe(PATROL_RECENT + 1);
      expect(picked[PATROL_RECENT + 1], `then the first again (seed ${seed})`).toBe(picked[0]);
    }
  });
});
