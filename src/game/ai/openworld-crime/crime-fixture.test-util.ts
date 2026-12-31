import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { PLACE_KIND, type OpenWorldMap, type Place } from "../../world/openworld/walk-graph.ts";
import { NEVER_TICK } from "../civilians/civilian-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../civilians/crowd-poses.ts";
import { CRIME_HZ, FOOT_COP_COUNT } from "./crime-constants.ts";
import type { DeformableCar } from "../../vehicle/car.ts";
import { CAR_STYLES } from "../../vehicle/car-variants.ts";
import { carDoorSpot } from "../civilians/civilian-car-door.ts";
import type { ArrestCars } from "./arrests.ts";
import type { Obstacles } from "../obstacles.ts";
import type { MakeHunters } from "./chase-pack.ts";
import { CrimeScene, type CrimePorts } from "./crime-scene.ts";
import type { Hurdles } from "./hurdles.ts";
import { FakeStreet } from "./crime-street.test-util.ts";
import type { FootArrestPorts, LineOfSight, Nerve, Spot, Walk } from "./offence-source.ts";
import { blankNerve, CASE_KIND } from "./case-table.ts";
import { type Edge, WILL } from "./suspect-will.ts";

/** Nodes of the line city, 10 m apart from x = 0 to x = 120 on z = 0. */
export const LINE_NODES = 13;
export const NODE_SPACING = 10;
const WEST_HIDE = 0;
export const EAST_HIDE = LINE_NODES - 1;
/** The street between these two corners (x = 60 to 70) is a zebra crossing. */
const CROSSING_WEST_NODE = 6;
const CROSSING_EAST_NODE = 7;
/** The corner a fixture's police station (when it has one) has its door at, past the east end at `STATION_X`: an arrest at x = 60 is far enough from it for a ride, one at x = 90 is not. */
const STATION_NODE = LINE_NODES;
export const STATION_X = 200;
/** Residents in the fixture society. */
export const RESIDENTS = 4;
/** A wanted spell that outlasts every row (ticks). */
export const FAR_TICK = 1_000_000;
/** Crowd seconds per fixture step. */
export const STEP_SECONDS = 1 / CRIME_HZ;

function placeAt(kind: Place["kind"], name: string, node: number): Place {
  const x = node === STATION_NODE ? STATION_X : node * NODE_SPACING;
  return { kind, name, doorNode: node, doorX: x, doorZ: 0, yaw: 0, x, z: 8, width: 8, depth: 8, storeys: 2, style: "rowbrick", sector: "" };
}

/** One street of thirteen corners in a line with a hiding place at each end and one zebra crossing, and a police station at `STATION_NODE` when asked: the simplest city a flight can be read in. */
export function lineCity(withStation = false): OpenWorldMap {
  const nodes = LINE_NODES + (withStation ? 1 : 0);
  const xOf = (node: number): number => (node === STATION_NODE ? STATION_X : node * NODE_SPACING);
  const nodeX = Float32Array.from({ length: nodes }, (_, node) => xOf(node));
  const nodeZ = new Float32Array(nodes);
  const edgeStart = new Int32Array(nodes + 1);
  const edgeLength: number[] = [];
  const edgeTo: number[] = [];
  const crossing: number[] = [];
  const isCrossing = (from: number, to: number): number => (Math.min(from, to) === CROSSING_WEST_NODE && Math.max(from, to) === CROSSING_EAST_NODE ? 1 : 0);
  for (let node = 0; node < nodes; node++) {
    for (const to of [node - 1, node + 1]) {
      if (to < 0 || to >= nodes) continue;
      edgeTo.push(to);
      edgeLength.push(Math.abs(xOf(to) - xOf(node)));
      crossing.push(isCrossing(node, to));
    }
    edgeStart[node + 1] = edgeTo.length;
  }
  const graph = { nodeX, nodeZ, edgeStart, edgeTo: Int32Array.from(edgeTo), edgeLength: Float32Array.from(edgeLength), edgeCrossing: Uint8Array.from(crossing) };
  const places = [placeAt(PLACE_KIND.hide, "West alley", WEST_HIDE), placeAt(PLACE_KIND.hide, "East alley", EAST_HIDE)];
  if (withStation) places.push(placeAt(PLACE_KIND.work, PLACE_NAMES.policeStation, STATION_NODE));
  return { graph, places, portals: new Int32Array(0), halfX: 120, halfZ: 20 };
}

/** The society's rows as the law reads them, set by the row and cleared by the bust the way the brain clears them. */
class FixtureOffences {
  readonly residentCount = RESIDENTS;
  /** The player the police were told of over a rumor, -1 for none. */
  talkedOfPlayer = -1;
  /** Whom the police were told of over a rumor. */
  readonly talkedOf: number[] = [];
  readonly askedOfCount = 2;
  readonly wantedUntil = new Int32Array(RESIDENTS);
  readonly fightAt = new Int32Array(RESIDENTS).fill(NEVER_TICK);
  readonly partner = new Int32Array(RESIDENTS).fill(-1);
  readonly x = new Float64Array(RESIDENTS);
  readonly present = new Uint8Array(RESIDENTS).fill(1);
  readonly departSeconds = new Float64Array(RESIDENTS);
  readonly custody = new Uint8Array(RESIDENTS);
  /** The tick each resident's offence is reported by (a witness's call ends then): `NEVER_TICK` while nobody phones it in. */
  readonly reportedAt = new Int32Array(RESIDENTS).fill(NEVER_TICK);
  /** Which way along the street each resident faces (+1 east, -1 west), and whether a car has run them down. */
  readonly facing = new Float64Array(RESIDENTS).fill(1);
  readonly hurt = new Uint8Array(RESIDENTS);

  /** What each resident does about the police where a row says so (`WILL`); else one wanted for a crime runs and anyone else gives up. */
  readonly wills = new Uint8Array(RESIDENTS);
  /** What each resident is made of: average and sober until a row says otherwise. */
  readonly nerves: readonly Nerve[] = Array.from({ length: RESIDENTS }, blankNerve);
  /** The node at each resident's own door (-1: none). */
  readonly homes = new Int32Array(RESIDENTS).fill(-1);

  /** The tick a call about anything on the street ends (`NEVER_TICK`: nobody phones). */
  callEnds = NEVER_TICK;
  callDoneTick(): number {
    return this.callEnds;
  }

  nerveOf(resident: number, _seconds: number, out: Nerve): void {
    Object.assign(out, this.nerves[resident]!);
  }

  willOf(resident: number, kind: number): number {
    if (this.wills[resident] !== WILL.none) return this.wills[resident]!;
    return kind === CASE_KIND.crime ? WILL.runs : WILL.givesUp;
  }

  /** Where life has brought each resident: thirty, no record, nothing wrong, until a row says otherwise. */
  readonly edges: readonly Edge[] = Array.from({ length: RESIDENTS }, () => ({ age: 30, record: false, atEnd: false }));

  edgeOf(resident: number, _seconds: number, out: Edge): void {
    Object.assign(out, this.edges[resident]!);
  }

  homeNode(resident: number): number {
    return this.homes[resident]!;
  }

  isOpen(): boolean {
    return true;
  }

  /** What the society does with the host's word that the resident ran: wanted for it, out of the fight. */
  applyRan(resident: number): void {
    this.wantedUntil[resident] = FAR_TICK;
  }

  askedPlayer(actor: number): boolean {
    return this.talkedOfPlayer === actor;
  }

  askedOf(at: number): number {
    return this.talkedOf[at] ?? -1;
  }

  wanted(resident: number, tick: number): boolean {
    return tick < this.wantedUntil[resident]!;
  }

  spellOf(resident: number): number {
    return this.wantedUntil[resident]!;
  }

  fightTick(resident: number): number {
    return this.fightAt[resident]!;
  }

  fightPartner(resident: number): number {
    return this.partner[resident]!;
  }

  standing(resident: number, _seconds: number, out: Spot): boolean {
    out.x = this.x[resident]!;
    out.z = 0;
    return this.present[resident] === 1;
  }

  held(resident: number): boolean {
    return this.custody[resident] === 1;
  }

  legDepartSeconds(resident: number): number {
    return this.departSeconds[resident]!;
  }

  onStreet(resident: number, out: Walk): boolean {
    out.x = this.x[resident]!;
    out.z = 0;
    out.dirX = this.facing[resident]!;
    out.dirZ = 0;
    return this.present[resident] === 1;
  }

  /** 1 for a child. */
  readonly young = new Uint8Array(RESIDENTS);

  mayBeStopped(resident: number): boolean {
    return this.young[resident] === 0;
  }

  walksOn(): boolean {
    return true;
  }

  knocked(resident: number): boolean {
    return this.hurt[resident] === 1;
  }

  /** A car runs the resident down: in hospital, off the street. */
  knockDown(resident: number): void {
    this.hurt[resident] = 1;
    this.present[resident] = 0;
  }

  /** A crime the society holds from now: reported by a witness at once, unless `unreported`. */
  commitCrime(resident: number, unreported = false): void {
    this.wantedUntil[resident] = FAR_TICK;
    this.reportedAt[resident] = unreported ? NEVER_TICK : 0;
  }

  reportDoneTick(resident: number): number {
    return this.reportedAt[resident]!;
  }

  /** A fight between two residents (or with the player: `second` `FIGHT_PLAYER`), reported by a witness at once unless `unreported`. */
  startFight(first: number, second: number, unreported = false): void {
    this.reportedAt[first] = unreported ? NEVER_TICK : 0;
    if (second >= 0) this.reportedAt[second] = unreported ? NEVER_TICK : 0;
    this.wantedUntil[first] = FAR_TICK;
    this.fightAt[first] = 0;
    this.partner[first] = second;
    if (second < 0) return;
    this.wantedUntil[second] = FAR_TICK + 1;
    this.fightAt[second] = 0;
    this.partner[second] = first;
  }

  endFight(first: number, second: number): void {
    this.fightAt[first] = NEVER_TICK;
    this.fightAt[second] = NEVER_TICK;
    this.partner[first] = -1;
    this.partner[second] = -1;
  }

  /** What the society does with the host's bust: nothing is held against them, their fight is over. */
  applyBust(resident: number): void {
    const other = this.partner[resident]!;
    this.wantedUntil[resident] = 0;
    this.fightAt[resident] = NEVER_TICK;
    this.partner[resident] = -1;
    if (other < 0) return;
    this.fightAt[other] = NEVER_TICK;
    this.partner[other] = -1;
  }
}

export type Bust = { resident: number; seconds: number };

/** The host's word that `resident` and her cop boarded or left patrol car `car` at crowd second `seconds`. */
export type Ride = { resident: number; car: number; seconds: number };

/** The host's word about a player on foot: which actor, which cop, at which crowd second. */
type PlayerEvent = { actor: number; cop: number; seconds: number };

/** The host's car for `actor` put near (x, z) facing `yaw`. */
type CarPlacing = { actor: number; x: number; z: number; yaw: number };

/** Signals that show every crossing one way: `against` true, a walker on any crossing crosses against them. */
class FixtureSignals {
  against = false;

  againstSignal(): boolean {
    return this.against;
  }
}

export type Harness = {
  scene: CrimeScene;
  offences: FixtureOffences;
  poses: CrowdPoses;
  busts: Bust[];
  jaywalks: Bust[];
  askeds: Bust[];
  playerAskeds: PlayerEvent[];
  /** Foot cops the host's hit test ran down (cop number and crowd second), and the engine's cars it tests. */
  copDowns: Bust[];
  /** Residents let out of a cop's hands. */
  spareds: Bust[];
  /** Who ran, who got away and who fought a cop, by the host's word. */
  rans: Bust[];
  gotAways: Bust[];
  resisteds: Bust[];
  cuffeds: { resident: number; x: number; z: number }[];
  /** The rides and alightings the host told the engine of. */
  /** The cars that came for an arrest, or `NO_CAR_COMES`, by the host's word. */
  carsCame: Ride[];
  rodes: Ride[];
  alighteds: Ride[];
  /** The cars with an arrested one in them that crashed, and who climbed out of one, by the host's word. */
  wreckeds: Ride[];
  brokeOuts: Bust[];
  /** Who drove off in which car, by the host's word. */
  droveOffs: Ride[];
  /** The host's word that the cops were sent after, and that a cop has in custody, a player on foot (actor, cop, crowd second). */
  chased: PlayerEvent[];
  arrested: PlayerEvent[];
  /** The cars the host was asked to put near where a player was set down. */
  placed: CarPlacing[];
  /** What the engine was told of the player this machine is (`self`, actor 0 unless the harness says): the crowd seconds he was busted at, where his cop led him on the way, the patrol cars that took him (engine indexes) and where he was set down. */
  /** Each grip of a player on foot the host told of (-1: he is loose), and what his own machine heard of it. */
  grips: { actor: number; cop: number; seconds: number }[];
  footHeld: boolean[];
  /** The ways down his own machine was told to climb, `GOES_IN` for a walk down the stairs of a house, `LET_GO` for his freedom up there, and `KNOCKED_OUT`. */
  footClimbs: number[];
  /** Each player a cop brought down, and the way his body left (m/s). */
  felled: { actor: number; vx: number; vz: number }[];
  footBusts: number[];
  footLed: Spot[];
  footTaken: number[];
  footDelivered: { x: number; z: number; yaw: number; letGo: boolean }[];
  /** Where he stood out of a crashed police car. */
  footFreed: { x: number; z: number; yaw: number }[];
  cars: DeformableCar[];
  signals: FixtureSignals;
  playerBusts: number[];
  /** The host's word of how far the police go after a player (actor, step, crowd second). */
  chaseSteps: { actor: number; step: number; seconds: number; why: number }[];
  /** The residents who came out of the cars they drove, by themselves or pulled out. */
  driversOut: { resident: number; pulled: boolean }[];
  street: FakeStreet | null;
  now: number;
  authority: boolean;
};

/** A building standing across the street between these x (m): it blocks every sight line that passes it. */
export type Wall = { minX: number; maxX: number };

/** `hurdles`: the low things a runner gets over; `map` and `sight`: another city than the line's (`station` and `wall` are the line's). */
export type HarnessOptions = { seed?: number; withCars?: boolean; authority?: boolean; wall?: Wall; station?: boolean; rides?: ArrestCars; self?: number; hunters?: MakeHunters; map?: OpenWorldMap; sight?: LineOfSight; hurdles?: Hurdles; obstacles?: Obstacles };

/** Sight lines along the line city past `wall`. */
function sightPast(wall: Wall): LineOfSight {
  return (ax, _az, bx) => Math.max(ax, bx) <= wall.minX || Math.min(ax, bx) >= wall.maxX;
}

/** A scene on the line city whose foot cops stand at `copX` (patrol cop number by number; the rest far west), the host's bust applied to the fixture society. */
export function harness(copX: readonly number[], options: HarnessOptions = {}): Harness {
  const offences = new FixtureOffences();
  const busts: Bust[] = [];
  const jaywalks: Bust[] = [];
  const askeds: Bust[] = [];
  const playerAskeds: PlayerEvent[] = [];
  const cuffeds: Harness["cuffeds"] = [];
  const copDowns: Bust[] = [];
  const spareds: Bust[] = [];
  const rans: Bust[] = [];
  const gotAways: Bust[] = [];
  const resisteds: Bust[] = [];
  const carsCame: Ride[] = [];
  const rodes: Ride[] = [];
  const alighteds: Ride[] = [];
  const wreckeds: Ride[] = [];
  const brokeOuts: Bust[] = [];
  const droveOffs: Ride[] = [];
  const footFreed: Harness["footFreed"] = [];
  const footBusts: number[] = [];
  const grips: Harness["grips"] = [];
  const footHeld: boolean[] = [];
  const footClimbs: number[] = [];
  const felled: Harness["felled"] = [];
  const footLed: Spot[] = [];
  const footTaken: number[] = [];
  const footDelivered: { x: number; z: number; yaw: number; letGo: boolean }[] = [];
  const chased: PlayerEvent[] = [];
  const arrested: PlayerEvent[] = [];
  const placed: CarPlacing[] = [];
  const signals = new FixtureSignals();
  const playerBusts: number[] = [];
  const chaseSteps: { actor: number; step: number; seconds: number; why: number }[] = [];
  const driversOut: { resident: number; pulled: boolean }[] = [];
  const street = options.withCars ? new FakeStreet() : null;
  const ports: CrimePorts = {
    bust: (resident, seconds) => {
      busts.push({ resident, seconds });
      offences.applyBust(resident);
    },
    cuffed: (resident, x, z) => void cuffeds.push({ resident, x, z }),
    jaywalked: (resident, seconds) => void jaywalks.push({ resident, seconds }),
    asked: (resident, seconds) => void askeds.push({ resident, seconds }),
    playerAsked: (actor, cop, seconds) => {
      playerAskeds.push({ actor, cop, seconds });
      offences.talkedOfPlayer = -1;
    },
    copDown: (cop, seconds) => void copDowns.push({ resident: cop, seconds }),
    spared: (resident, seconds) => void spareds.push({ resident, seconds }),
    ran: (resident, seconds) => {
      rans.push({ resident, seconds });
      offences.applyRan(resident);
    },
    gotAway: (resident, seconds) => void gotAways.push({ resident, seconds }),
    resisted: (resident, seconds) => void resisteds.push({ resident, seconds }),
    carComes: (resident, car, seconds) => void carsCame.push({ resident, car, seconds }),
    rode: (resident, car, seconds) => void rodes.push({ resident, car, seconds }),
    alighted: (resident, car, seconds) => void alighteds.push({ resident, car, seconds }),
    wrecked: (resident, car, seconds) => void wreckeds.push({ resident, car, seconds }),
    brokeOut: (resident, seconds) => void brokeOuts.push({ resident, seconds }),
    droveOff: (resident, car, seconds) => {
      droveOffs.push({ resident, car, seconds });
      offences.present[resident] = 0;
    },
    getaway: street,
    footArrest: {
      held: (on) => void footHeld.push(on),
      climbsDown: (way) => void footClimbs.push(way),
      goesIn: () => void footClimbs.push(GOES_IN),
      letGo: () => void footClimbs.push(LET_GO),
      knockedOut: () => void footClimbs.push(KNOCKED_OUT),
      busted: (seconds) => void footBusts.push(seconds),
      led: (x, z) => void footLed.push({ x, z }),
      taken: (carIndex) => void footTaken.push(carIndex),
      delivered: (x, z, yaw, letGo = false) => void footDelivered.push({ x, z, yaw, letGo }),
      freed: (x, z, yaw) => void footFreed.push({ x, z, yaw }),
    },
    footChased: (actor, cop, seconds) => void chased.push({ actor, cop, seconds }),
    footFelled: (actor, vx, _vy, vz) => void felled.push({ actor, vx, vz }),
    footGripped: (actor, cop, seconds) => void grips.push({ actor, cop, seconds }),
    footArrested: (actor, cop, seconds) => void arrested.push({ actor, cop, seconds }),
    chaseStep: (actor, step, seconds, why) => void chaseSteps.push({ actor, step, seconds, why }),
    driverActor: (car) => (street !== null && street.residents[car] === -1 && !street.leased.has(car) && !street.left.has(car) ? 0 : -1),
    carOfActor: (actor) => (street === null || actor !== 0 ? -1 : street.residents.findIndex((resident, car) => resident === -1 && !street.leased.has(car) && !street.left.has(car))),
    driverDoor: (car, out) => {
      const at = street?.snaps[car];
      if (at === undefined) return false;
      out.x = at.x;
      out.z = at.z;
      return true;
    },
    driverOut: (car, pulled) => {
      const resident = street!.residents[car]!;
      driversOut.push({ resident, pulled });
      offences.x[resident] = street!.snaps[car]!.x;
      offences.present[resident] = 1;
      street!.residents[car] = -1;
      street!.left.add(car);
      return resident >= 0;
    },
    hunters: options.hunters ?? null,
    self: () => options.self ?? 0,
    placeCarNear: (actor, x, z, yaw) => {
      placed.push({ actor, x, z, yaw });
      return true;
    },
    signals,
    playerBusted: (carIndex) => void playerBusts.push(carIndex),
    cars: street,
    rides: options.rides ?? null,
    obstacles: options.obstacles ?? null,
    hurdles: options.hurdles ?? null,
    playerBustSeconds: 12,
    lineOfSight: options.sight ?? (options.wall === undefined ? null : sightPast(options.wall)),
  };
  const scene = new CrimeScene(options.map ?? lineCity(options.station ?? false), offences, ports, options.seed ?? 7);
  for (let cop = 0; cop < FOOT_COP_COUNT - 1; cop++) scene.foot.walkers.place(cop, copX[cop] ?? 0, 0);
  return { scene, offences, poses: createCrowdPoses(RESIDENTS), busts, cuffeds, jaywalks, askeds, playerAskeds, copDowns, spareds, rans, gotAways, resisteds, carsCame, rodes, alighteds, wreckeds, brokeOuts, droveOffs, footFreed, chased, arrested, placed, grips, footHeld, footClimbs, felled, footBusts, footLed, footTaken, footDelivered, cars: [], signals, playerBusts, chaseSteps, driversOut, street, now: 0, authority: options.authority ?? true };
}

export const GOES_IN = -1;
export const LET_GO = -2;
export const KNOCKED_OUT = -3;

/** A car at the kerb of the line city's sidewalk has its middle this far (m) off the sidewalk's line. */
export const KERB_CAR_OFFSET = 3.2;

/** The one car of a law with no patrol cars (`HarnessOptions.rides`): number 0, parked at the kerb at `parked.x` along the sidewalk, its driver's door to the street. It says it drives off when asked and stays where `parked` has it. */
export function kerbCar(parked: { x: number }): ArrestCars {
  return {
    carForArrest: () => 0,
    carIndexOf: () => 0,
    isStill: () => true,
    openDoor: () => {},
    convey: () => true,
    finishRide: () => {},
    doorSpot: (_car, out) => {
      carDoorSpot(parked.x, -KERB_CAR_OFFSET, Math.PI / 2, 0, CAR_STYLES.police, out);
      return true;
    },
  };
}

/** The player's arrest ports for a harness that does not look at them. */
export const IDLE_FOOT_ARREST: FootArrestPorts = { held: () => {}, climbsDown: () => {}, goesIn: () => {}, letGo: () => {}, knockedOut: () => {}, busted: () => {}, led: () => {}, taken: () => {}, delivered: () => {}, freed: () => {} };

/** Runs the harness `seconds` more: each step the crowd's poses are written where the society stands the residents (the crowd's own step), the street's cars drive, then the law steps. */
export function runFor(harnessed: Harness, seconds: number): void {
  const steps = Math.round(seconds * CRIME_HZ);
  for (let step = 0; step < steps; step++) {
    harnessed.now = Math.round((harnessed.now + STEP_SECONDS) * CRIME_HZ) / CRIME_HZ;
    for (let resident = 0; resident < RESIDENTS; resident++) {
      harnessed.poses.shown[resident] = harnessed.offences.present[resident]!;
      harnessed.poses.x[resident] = harnessed.offences.x[resident]!;
      harnessed.poses.z[resident] = 0;
    }
    harnessed.street?.step(STEP_SECONDS);
    harnessed.scene.step(harnessed.now, harnessed.authority, harnessed.poses, harnessed.cars);
  }
}

/** The residents the host busted, in the order of their numbers, comma-joined: one scalar for a row to read. */
export function bustedResidents(harnessed: Harness): string {
  return harnessed.busts
    .map((bust) => bust.resident)
    .sort((first, second) => first - second)
    .join(",");
}

/** Runs the harness until `done` or `seconds` more have passed, a grid step at a time: a row reads the moment something happens, not what is left of it later. */
export function runUntil(harnessed: Harness, seconds: number, done: () => boolean): void {
  const steps = Math.round(seconds * CRIME_HZ);
  for (let step = 0; step < steps && !done(); step++) runFor(harnessed, STEP_SECONDS);
}

/** The player on foot strikes somebody where he stands: a cop who sees it goes after him. */
export function playerStrikes(harnessed: Harness): void {
  // The scene learns on its first step whether it is the host's.
  runFor(harnessed, STEP_SECONDS);
  harnessed.scene.playerStruck(harnessed.now);
}

/** Where a foot walker stands, for a row to read. */
export function footX(harnessed: Harness, walker: number): number {
  return harnessed.scene.foot.walkers.x[walker]!;
}

/** The first seed in 1..400 whose draw for (stream, resident, spell) is under (`below` true) or at least (false) the chance. */
export function seedWhere(draw: (seed: number) => number, chance: number, below: boolean): number {
  for (let seed = 1; seed <= 400; seed++) if (draw(seed) < chance === below) return seed;
  throw new Error("no seed in 1..400 draws that way");
}

const FNV_PRIME = 16777619;
const FNV_OFFSET = 2166136261;
/** Millimetres: a walker's place is compared to this. */
const MILLIMETRES = 1000;

/** One number for where every walker stands and what every suspect is doing: a row compares runs by it, not by deep compares. */
export function digestOf(harnessed: Harness): number {
  const { walkers, table } = harnessed.scene.foot;
  let hash = FNV_OFFSET;
  for (let walker = 0; walker < walkers.x.length; walker++) {
    hash = Math.imul(hash ^ Math.round(walkers.x[walker]! * MILLIMETRES), FNV_PRIME);
    hash = Math.imul(hash ^ Math.round(walkers.z[walker]! * MILLIMETRES), FNV_PRIME);
  }
  for (let slot = 0; slot < table.mode.length; slot++) hash = Math.imul(hash ^ table.mode[slot]!, FNV_PRIME);
  return hash >>> 0;
}

/** Runs `seconds` a second at a time and folds the digest of every second into one number. */
export function traceOf(harnessed: Harness, seconds: number): number {
  let trace = FNV_OFFSET;
  for (let second = 0; second < seconds; second++) {
    runFor(harnessed, 1);
    trace = Math.imul(trace ^ digestOf(harnessed), FNV_PRIME);
  }
  return trace >>> 0;
}
