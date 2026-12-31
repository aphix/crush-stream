import { describe, expect, it } from "vitest";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { DECISION_HZ, NO_PLACE, PURPOSE, RESIDENT_INT, TICKS_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { holderOf } from "../ai/civilians/civilian-roles.ts";
import { runTicks } from "../ai/civilians/civilian-run.test-util.ts";
import { createCrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { carStandsAt } from "../ai/civilians/society-cars.ts";
import { intAt } from "../ai/civilians/society.test-util.ts";
import { createCityState } from "../ai/civilians/society.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { KERB_SEAT, kerbSeatOf } from "../world/openworld/kerb-seat.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { buildParkingSpots, residentSpotAt } from "../world/openworld/openworld-parking.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { SavedSpot, type ChairPorts } from "./saved-spot.ts";

const map = buildOpenWorldMap(layOutLots());
const spots = buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT)));
const SEED = 1;

/** The chair as the course has it: where it is, whether it lies on its side, and how often it was put somewhere. */
class Chair {
  readonly index = 0;
  x = 0;
  z = 0;
  isOver = false;
  held = false;
  away = false;
  off = false;
  puts = 0;
  hasCar = false;
  isHeld = (): boolean => this.held;
  isTakenAway = (): boolean => this.away;
  isOff = (): boolean => this.off;
  takeAway = (): void => void (this.away = this.off = true);
  isCarNear = (): boolean => this.hasCar;
  lies = (_: number, pose: Float32Array): boolean => {
    pose.set([this.x, 0.46, this.z, this.isOver ? Math.SQRT1_2 : 0, 0, 0, this.isOver ? Math.SQRT1_2 : 1]);
    return !this.held && !this.away;
  };
  stand = (_: number, x: number, z: number): void => {
    Object.assign(this, { x, z, isOver: false, away: false, off: true });
    this.puts++;
  };
}

/** An hour-old city, its chair, and somebody's eyes on the street. */
function street() {
  const state = createCityState(SEED, map, 150);
  runTicks(state, TICKS_PER_GAME_HOUR + 1);
  const chair = new Chair();
  const ports: ChairPorts = chair;
  const eyes = { open: false };
  /** Whether somebody else has his parking space, and which one is kept for him. */
  const parking = { isTaken: false, saved: -1, carHeldFor: -1 };
  // Nobody is drawn on his feet: who is home is indoors.
  const poses = createCrowdPoses(state.capacity);
  const keeper = new SavedSpot({ state, poses, befell: null, putOut: () => {}, dress: () => {} }, ports, spots, {
    isSeen: () => eyes.open,
    saveSpace: (spot) => {
      parking.saved = parking.isTaken ? -1 : spot;
      return spot >= 0 && !parking.isTaken;
    },
    holdCar: (resident) => void (parking.carHeldFor = resident),
  });
  const run = (ticks: number, until: () => boolean = () => false): void => {
    for (let tick = 0; tick < ticks && !until(); tick++) {
      runTicks(state, 1);
      poses.shown.fill(0);
      keeper.step(state.nextTick / DECISION_HZ);
    }
  };
  const owner = (): number => holderOf(state, state.stories.findIndex(({ member }) => member.key === "frank"));
  return { state, chair, eyes, parking, keeper, run, owner };
}

const homeOf = (state: CityState, owner: number): number => intAt(state, owner, RESIDENT_INT.home);
const isParkedAway = (state: CityState, owner: number): boolean => ![NO_PLACE, homeOf(state, owner)].includes(carStandsAt(state, owner, state.nextTick));

/** How far (m) the chair is from its place at the kerb, and from the middle of his space. */
function away({ state, chair, owner }: ReturnType<typeof street>): { fromKerb: number; fromSpace: number } {
  const home = homeOf(state, owner());
  const seat = kerbSeatOf(map, home);
  const spot = residentSpotAt(spots, map.places[home]!.doorX, map.places[home]!.doorZ, owner());
  return { fromKerb: hypot2(chair.x - seat[KERB_SEAT.x]!, chair.z - seat[KERB_SEAT.z]!), fromSpace: hypot2(chair.x - spots.x[spot]!, chair.z - spots.z[spot]!) };
}

describe("given the lawn chair of somebody who guards his parking spot, and nobody on the street", () => {
  it("when his car is home, then it stands at the kerb before his door; when he has driven off, then in his space; when he is back, then at the kerb again", () => {
    const s = street();
    s.run(4);
    expect(away(s).fromKerb, "car at home").toBeLessThan(0.01);
    // The traffic sends the car off from that very space a little later than the city has it under way.
    s.run(48 * TICKS_PER_GAME_HOUR, () => carStandsAt(s.state, s.owner(), s.state.nextTick) === NO_PLACE);
    s.run(4);
    expect(away(s).fromKerb, "car on its way").toBeLessThan(0.01);
    s.run(48 * TICKS_PER_GAME_HOUR, () => isParkedAway(s.state, s.owner()));
    s.run(4);
    expect(away(s).fromSpace, "car away").toBeLessThan(0.01);
    expect(s.parking.saved, "the space kept for him").toBeGreaterThanOrEqual(0);
    s.run(48 * TICKS_PER_GAME_HOUR, () => carStandsAt(s.state, s.owner(), s.state.nextTick) === homeOf(s.state, s.owner()));
    s.run(4);
    expect(away(s).fromKerb, "car back").toBeLessThan(0.01);
    expect(s.parking.saved, "no space kept any more").toBe(-1);
  });

  it("when he comes home without his car to guard the spot, then it stands at the kerb for him and not in his empty space", () => {
    const s = street();
    const isOnFoot = (): boolean => intAt(s.state, s.owner(), RESIDENT_INT.legPurpose) === PURPOSE.guardSpot && isParkedAway(s.state, s.owner());
    s.run(14 * 24 * TICKS_PER_GAME_HOUR, isOnFoot);
    expect(isOnFoot(), "control: he does").toBe(true);
    s.run(4);
    expect(away(s).fromKerb).toBeLessThan(0.01);
  });

  it("when a car stands in his space, then the chair is not put into it", () => {
    const s = street();
    s.run(4);
    s.chair.hasCar = true;
    s.run(48 * TICKS_PER_GAME_HOUR, () => isParkedAway(s.state, s.owner()));
    s.run(20);
    expect(away(s).fromKerb).toBeLessThan(0.01);
  });
});

describe("given somebody who drives home while his lawn chair stands in his space and others have it in view", () => {
  it("when he is on the road, then his car is not let into the space; when he is home, then he brings the chair to the kerb himself and the car may come", () => {
    const s = street();
    s.run(48 * TICKS_PER_GAME_HOUR, () => isParkedAway(s.state, s.owner()));
    s.run(4);
    s.eyes.open = true;
    const { puts } = s.chair;
    s.run(48 * TICKS_PER_GAME_HOUR, () => carStandsAt(s.state, s.owner(), s.state.nextTick) === NO_PLACE);
    s.run(4);
    expect(s.chair.puts, "it was moved before their eyes").toBe(puts);
    expect(s.parking.carHeldFor, "whose car waits").toBe(s.owner());
    s.run(48 * TICKS_PER_GAME_HOUR, () => carStandsAt(s.state, s.owner(), s.state.nextTick) === homeOf(s.state, s.owner()));
    s.run(4);
    expect(s.parking.carHeldFor, "while he fetches it").toBe(s.owner());
    s.run(4 * TICKS_PER_GAME_HOUR, () => s.chair.away);
    expect(s.chair.away, "in his hands").toBe(true);
    s.run(4);
    expect(s.parking.carHeldFor, "its way is clear").toBe(-1);
    s.run(4 * TICKS_PER_GAME_HOUR, () => !s.chair.away);
    expect(away(s).fromKerb, "from its place at the kerb (m)").toBeLessThan(0.01);
  });
});

describe("given the lawn chair of somebody whose parking space another car has", () => {
  it("when he has driven off, then the chair stays at the kerb until that car is gone", () => {
    const s = street();
    s.run(4);
    s.parking.isTaken = true;
    s.run(48 * TICKS_PER_GAME_HOUR, () => isParkedAway(s.state, s.owner()));
    s.run(20);
    expect(away(s).fromKerb, "while it is there").toBeLessThan(0.01);
    s.parking.isTaken = false;
    s.run(4);
    expect(away(s).fromSpace, "once it is gone").toBeLessThan(0.01);
  });
});

describe("given the parking space somebody keeps for himself", () => {
  it("when it is asked whose a place is, then in that space it is his, and a car's length on nobody's", () => {
    const s = street();
    s.run(4);
    const { spots } = s.keeper as unknown as { spots: { x: Float32Array; z: Float32Array } };
    const spot = s.keeper["spaceOf"](s.owner());
    expect(s.keeper.ownerAt(spots.x[spot]!, spots.z[spot]!)).toBe(s.owner());
    expect(s.keeper.ownerAt(spots.x[spot]! + 5, spots.z[spot]! + 5)).toBe(-1);
  });
});

describe("given somebody who sits down at the kerb to guard his parking spot", () => {
  /** What he is drawn doing once `spoil` has been done to his chair. */
  function drawn(spoil: (chair: Chair) => void): number {
    const s = street();
    s.run(4);
    s.run(48 * TICKS_PER_GAME_HOUR, () => intAt(s.state, s.owner(), RESIDENT_INT.legPurpose) === PURPOSE.guardSpot);
    s.run(4);
    spoil(s.chair);
    const activity = new Uint8Array(s.state.capacity).fill(ACTIVITY.sit);
    s.keeper.settle({ activity });
    return activity[s.owner()]!;
  }

  it("when his chair stands there, then he sits; when it was thrown over, carried off or is in somebody's hands, then he stands", () => {
    expect(drawn(() => {}), "his chair there").toBe(ACTIVITY.sit);
    expect(drawn((chair) => void (chair.isOver = true)), "thrown over").toBe(ACTIVITY.idle);
    expect(drawn((chair) => void (chair.x += 5)), "carried off").toBe(ACTIVITY.idle);
    expect(drawn((chair) => void (chair.held = true)), "in somebody's hands").toBe(ACTIVITY.idle);
  });
});

describe("given the lawn chair of somebody who guards his parking spot, and somebody who looks at it", () => {
  it("when his car drives off, then the chair does not move before he looks away", () => {
    const s = street();
    s.run(4);
    s.eyes.open = true;
    const { puts } = s.chair;
    s.run(48 * TICKS_PER_GAME_HOUR, () => isParkedAway(s.state, s.owner()));
    s.run(20);
    expect(s.chair.puts, "while he looks").toBe(puts);
    s.eyes.open = false;
    s.run(4);
    expect(away(s).fromSpace, "once he looks away").toBeLessThan(0.01);
  });

  it("when he throws it over and goes, then it lies there for a while and stands again before the hour is over", () => {
    const s = street();
    s.run(4);
    s.chair.isOver = true;
    s.run(TICKS_PER_GAME_HOUR / 4);
    expect(s.chair.isOver, "a quarter of an hour later").toBe(true);
    s.run(TICKS_PER_GAME_HOUR);
    expect(s.chair.isOver, "an hour later").toBe(false);
  });

  it("when he has it in his hands, then nobody takes it from him", () => {
    const s = street();
    s.run(4);
    const { puts } = s.chair;
    s.chair.held = true;
    s.run(2 * TICKS_PER_GAME_HOUR);
    expect(s.chair.puts).toBe(puts);
  });
});
