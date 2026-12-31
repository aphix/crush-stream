import type { DoorSpot } from "../civilians/civilian-car-door.ts";
import type { Edge } from "./suspect-will.ts";

/** A point on the ground. */
export type Spot = { x: number; z: number };
/** A person on the street: where, and which way they face (a unit vector on the ground). */
export type Walk = { x: number; z: number; dirX: number; dirZ: number };
/** What decides how somebody takes the police, each 0 to 1 (`traitOf` and the body's rows). */
export type Nerve = { thrill: number; neuroticism: number; aggression: number; discipline: number; sociability: number; strength: number; fitness: number; weight: number; drunk: number };
/** Whether a person standing at (ax, az) sees one at (bx, bz): nothing solid between their eyes. */
export type LineOfSight = (ax: number, az: number, bx: number, bz: number) => boolean;

/** Whether some cop the foot law does not hold (a patrol car's) within `range` m of (x, z) sees it. */
export type OtherCopsSee = (x: number, z: number, range: number) => boolean;

/** What the cops perceive with: the sight lines between people (null: open ground, every line clear), the crossings' signals (null: no signals, nobody jaywalks) and what the patrol cars see. */
export type LawSenses = { lineOfSight: LineOfSight | null; signals: CrossingSignals | null; otherCopsSee: OtherCopsSee | null };

/** What a player on foot does that the law asks after: he lies or gets up, pulls at the hands that hold him, is in a leap, has a gun in his hand. */
export type FootDoes = { lies: boolean; strains: boolean; leaps: boolean; armed: boolean };
/** The player on foot: where he stands, his feet's height over the street (m), the way he faces (a unit vector on the ground), how fast he moves (m/s) and what he does; `present` false while he is in a car or is not this peer's to judge. */
export type FootBody = FootDoes & { present: boolean; x: number; z: number; feet: number; dirX: number; dirZ: number; speed: number };

/** The signals the zebra crossings obey. */
export interface CrossingSignals {
  /** Whether a walker on the crossing at (x, z) whose line runs along (dirX, dirZ) crosses at crowd time `seconds` while the cars it crosses have green. */
  againstSignal(x: number, z: number, dirX: number, dirZ: number, seconds: number): boolean;
}

/** What the law reads of the society, per resident: kept apart from the brain's row layout so the chase can be driven by a fixture. */
export interface OffenceSource {
  readonly residentCount: number;
  /** Whether the society holds an offence (a crime, a fight) against the resident at `tick`: not busted, not past its spell. */
  wanted(resident: number, tick: number): boolean;
  /** Names the resident's wanted spell: the tick it ends at, so a new offence has a new one. */
  spellOf(resident: number): number;
  /** The tick the resident's fight began, `NEVER_TICK` when none; and who they fight (-1: nobody, or the player). */
  fightTick(resident: number): number;
  fightPartner(resident: number): number;
  /** Where the resident stands at `seconds` (on the street, or at their place's door); false when nowhere. */
  standing(resident: number, seconds: number, out: Spot): boolean;
  /** The crowd second the resident's current walk began. */
  legDepartSeconds(resident: number): number;
  /** The society has heard that the resident is in custody: it says where they are from now on. */
  held(resident: number): boolean;
  /** Where the resident is drawn on the street now and which way they face; false when they are not out on it. */
  onStreet(resident: number, out: Walk): boolean;
  /** A grown-up person the city keeps no stories for (`FLAG.cast`): no animal, no child and none of those is stopped for crossing against the signal. */
  mayBeStopped(resident: number): boolean;
  /** Whether the resident walks on from `seconds` for long enough to be stopped on her way: on foot to the end, no child by her hand, and not there before the society has heard of it. */
  walksOn(resident: number, seconds: number): boolean;
  /** Of the people the police were told of over a rumor, resident number `at` (0 to `askedOfCount`), -1 for none there. */
  readonly askedOfCount: number;
  askedOf(at: number): number;
  /** Whether the police were told of player `actor` over a rumor. */
  askedPlayer(actor: number): boolean;
  /** Run down by a car and in hospital: nobody is arrested for anything while so. */
  knocked(resident: number): boolean;
  /** The tick the first call reporting the resident's offence ends (a witness within reach phoning it in), `NEVER_TICK` while nobody is. */
  reportDoneTick(resident: number): number;
  /** The tick the first call of a witness about what happened at (x, z) at tick `since` ends, `NEVER_TICK` while nobody is on the phone. */
  callDoneTick(x: number, z: number, since: number): number;
  /** What the resident is made of and how drunk she is at `seconds`, into `out`. */
  nerveOf(resident: number, seconds: number, out: Nerve): void;
  /** Where life has brought the resident by `seconds`, into `out`. */
  edgeOf(resident: number, seconds: number, out: Edge): void;
  /** What a suspect of a `kind` case (`CASE_KIND`) with nerve `nerve` does with `cops` cops about her (`WILL`), by the draw `unit`. */
  willOf(resident: number, kind: number, nerve: Nerve, cops: number, unit: number): number;
  /** The walk-graph node at the resident's own door, -1 for none. */
  homeNode(resident: number): number;
  /** Whether place `place` of the map lets anyone in at `seconds`. */
  isOpen(place: number, seconds: number): boolean;
}

/** What the engine does for the player on foot the cops arrest, on the machine whose player he is (the host's own, or a guest's: the host's events and the cop's place as that machine draws him drive it). */
export interface FootArrestPorts {
  /** He was held slow beside a cop long enough, at crowd second `seconds`: the cop has him, and his walker is the cop's to lead. */
  busted(seconds: number): void;
  /** A cop has laid hands on him, or he is loose again: held, his walker only pulls. */
  held(on: boolean): void;
  /** Arrested on a roof he climbs down way `way` of the city (`OpenWorldMap.ways`) by himself, his cop behind him. */
  climbsDown(way: number): void;
  /** He goes down through the house he has climbed into: out of sight till he is led again. */
  goesIn(): void;
  /** His arrest cannot be finished as it goes, and his cop strikes him down: he goes limp, sees black, and is set down by `delivered`, as at the end of any arrest. */
  knockedOut(): void;
  /** His cop has gone down on the roof with him, or on its ladder: he is free where his body is, his own car left alone. */
  letGo(): void;
  /** Where the cop leads him now: his walker goes there, on the way to a patrol car or to the station. */
  led(x: number, z: number): void;
  /** Patrol car `carIndex` (the engine's list) has him aboard: he is off the street. */
  taken(carIndex: number): void;
  /** The law sets him down at (x, z) facing `yaw`: at the station's door, or (`letGo`) where he stood when his cop went down: that near the door too he is free. */
  delivered(x: number, z: number, yaw: number, letGo?: boolean): void;
  /** He climbed out of the wrecked patrol car and stands at (x, z) facing `yaw`, nobody's prisoner any more; his own car stays where it is. */
  freed(x: number, z: number, yaw: number): void;
}

/** What a getaway by car asks of the traffic, on the machine that runs the cars. */
export interface GetawayPorts {
  /** The car resident `resident` at (x, z) goes for: her own near by, else the nearest that stands empty, or (`bold`) waits in traffic with somebody at its wheel, that `isClear`, asked with its place and its number; never a police car or a player's. -1 for none. */
  findCar(resident: number, x: number, z: number, bold: boolean, isClear: (x: number, z: number, car: number) => boolean): number;
  /** Car `carIndex` is kept for her a little longer, whoever drives it waiting, its driver's door into `out`; false once it is not to be had any more. */
  holdCar(carIndex: number, out: DoorSpot): boolean;
  /** Whether no car but `carIndex` stands on the straight way from (x, z) to (toX, toZ). */
  isOpenGround(carIndex: number, x: number, z: number, toX: number, toZ: number): boolean;
  openDoor(carIndex: number, radians: number): void;
  /** Whoever sits in car `carIndex` is pulled out of it; false when she cannot have it. */
  takeWheel(carIndex: number): boolean;
  /** Resident `resident`, in at the wheel of car `carIndex`, drives off: the car's number from now on, -1 when it does not go. */
  driveOff(carIndex: number, resident: number): number;
  /** Whether `resident` is at the wheel of a car she got away in. */
  isAtWheel(resident: number): boolean;
}

/** What the law does to the world: the host's events, called only with authority. */
export interface LawPorts {
  bust(resident: number, seconds: number): void;
  /** The cuffs are on `resident` at (x, z); her `bust` comes only at the station. */
  cuffed(resident: number, x: number, z: number): void;
  /** A walker stopped for crossing against the signal: told off or fined where she stands. */
  jaywalked(resident: number, seconds: number): void;
  /** A cop has stopped `resident` and asks about what people say of her. */
  asked(resident: number, seconds: number): void;
  /** Cop `cop` has come up to player `actor` on foot over what people say of him, and says so. */
  playerAsked(actor: number, cop: number, seconds: number): void;
  /** The suspect `resident` took to her heels with a cop in sight; got away from the cops who were after her; fought the cop who laid hands on her. */
  ran(resident: number, seconds: number): void;
  gotAway(resident: number, seconds: number): void;
  resisted(resident: number, seconds: number): void;
  /** The suspect `resident` drove off in car `carIndex` of the engine's list. */
  droveOff(resident: number, carIndex: number, seconds: number): void;
  /** Foot cop `cop` run down by a car. */
  copDown(cop: number, seconds: number): void;
  /** Host: `resident` was let out of a cop's hands at crowd second `seconds`. */
  spared(resident: number, seconds: number): void;
  /** Patrol car `carIndex` has come for the arrested `resident` (`playerSubject(actor)` for a player on foot) and her cop, who waited for it, at crowd second `seconds`; `NO_CAR_COMES`: they walk. */
  carComes(resident: number, carIndex: number, seconds: number): void;
  /** The arrested `resident` (`playerSubject(actor)` for a player on foot) and her cop start getting into patrol car `carIndex` of the engine's list at crowd second `seconds`. */
  rode(resident: number, carIndex: number, seconds: number): void;
  /** The arrested `resident` and her cop start getting out of patrol car `carIndex` at crowd second `seconds`: it is at the station, or it found no way there; or they do not ride in it after all. */
  alighted(resident: number, carIndex: number, seconds: number): void;
  /** Car `carIndex`, with the arrested `resident` (or a player, `playerSubject`) in it, has come to stand after a crash. */
  wrecked(resident: number, carIndex: number, seconds: number): void;
  /** The arrested `resident` (or a player, `playerSubject`) climbed out of the wrecked police car and is gone. */
  brokeOut(resident: number, seconds: number): void;
  /** The cops were sent after player `actor` (a car index) on foot at crowd second `seconds`, foot cop `cop` first (-1: none free yet): the host's event, which every other peer's law opens the same chase from. */
  footChased(actor: number, cop: number, seconds: number): void;
  /** Foot cop `cop` has player `actor` on foot in custody at crowd second `seconds`: the host's event, which every other peer's law takes the same arrest from. */
  footArrested(actor: number, cop: number, seconds: number): void;
  /** A cop who dived at him brings player `actor` down: his body leaves at (vx, vy, vz) m/s. */
  footFelled(actor: number, vx: number, vy: number, vz: number): void;
  /** Foot cop `cop` has hold of player `actor` on foot from crowd second `seconds`, or he is loose again (-1): the host's event, for his own machine and every other law. */
  footGripped(actor: number, cop: number, seconds: number): void;
  /** The chase of player `actor`, on foot or in a car, is on step `step` of the ladder (`CHASE_STEP`, `none`: over) from crowd second `seconds`: the host's word, for his own strip. */
  chaseStep(actor: number, step: number, seconds: number, why: number): void;
  /** The player (actor) at the wheel of car `carIndex` of the engine's list, -1 for none. */
  driverActor(carIndex: number): number;
  /** Where whoever sits at the wheel of car `carIndex` of the engine's list comes out, into `out`; false for no such car. */
  driverDoor(carIndex: number, out: Spot): boolean;
  /** The car player `actor` drives, -1 for none. */
  carOfActor(actor: number): number;
  /** The resident at the wheel of car `carIndex` comes out of it: pulled out, or by herself; false when nobody of the city's did. */
  driverOut(carIndex: number, pulled: boolean): boolean;
  /** The cars suspects get away in; null: they run on foot only. */
  getaway: GetawayPorts | null;
  /** The actor (car index) this machine's player is: the one whose arrest `footArrest` leads. */
  self(): number;
  /** Player `actor` was just set down (the start, a reset, out of the station): small offences of his start no chase. */
  graced?(actor: number): boolean;
  /** The host puts player `actor`'s car fresh on the road nearest (x, z), facing `yaw`, where the law sets him down: a guest's car is the host's to move. False where there is no clear spot. */
  placeCarNear(actor: number, x: number, z: number, yaw: number): boolean;
  /** What the engine does for this machine's own player once the cops have him: the same calls on the host and on a guest, driven by the host's events and the cop as this machine draws him. */
  footArrest: FootArrestPorts;
}
