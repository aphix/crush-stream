import type * as THREE from "three";
import type { CrowdSight } from "../present/civilian-art.ts";
import type { Sight } from "../present/spectate-cam.ts";
import type { SightField } from "../present/openworld-sight.ts";
import { dressOfRow } from "../present/civilian-dress.ts";
import { CrowdBetween } from "../present/crowd-between.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { FigureStrike, StrikePoint } from "../scenes/figure-strike.ts";
import { DrawnMet, type DrawnPeople } from "./drawn-met.ts";
import type { ChaseHud, FootHud } from "../hud/hud-store.ts";
import { hasMind } from "../hud/mind-readers.ts";
import { residentFirstName } from "../ai/civilians/civilian-mood.ts";
import { dressesForCold } from "../ai/civilians/winter-wear.ts";
import { COMPANY, COMPANY_LINE, companyOf, LIMP, type Nerve, nerveOf } from "../ai/civilians/driver-nerve.ts";
import { copDriver } from "../vehicle/ejection.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import type { DarkAt } from "../vehicle/street-lamps.ts";
import type { SignSight } from "../present/openworld-signs.ts";
import { dayGradeAt, makeDayGrade, moonTurnAt } from "../present/day-cycle.ts";
import { PLACE_KIND, type OpenWorldMap, type Place } from "../world/openworld/walk-graph.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { TRAIT, traitOf } from "../ai/civilians/civilian-traits.ts";
import { StreetFights } from "../ai/civilians/street-fights.ts";
import { ClientCrowdClock } from "../ai/civilians/crowd-clock.ts";
import type { BlockParty } from "../ai/civilians/block-party.ts";
import type { PrefabId } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { PARTY_TABLE_REACH } from "../world/openworld/party-street.ts";
import { dayOf, gameHourAtMinute, gameMinuteAt, hourOfDay, secondsOfGameMinutes, tickAt } from "../ai/civilians/civilian-clock.ts";
import { NOBODY, playerOwner } from "../ai/civilians/dog-table.ts";
import { copLine } from "../ai/civilians/rumor-words.ts";
import { officerText } from "../ai/openworld-auto/cop-words.ts";
import { MINUTES_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, NEWS, PLAYER_ACTORS, PLAYER_KO_BLOWS, PLAYER_KO_WINDOW, SPECIES } from "../ai/civilians/civilian-constants.ts";
import { fillAwakeAtHomes } from "../ai/civilians/society-awake.ts";
import { shutsInTheDark } from "../ai/civilians/society-blackout.ts";
import { ImaginedHouseholds } from "../ai/civilians/society-households.ts";
import { HomeLights } from "../present/facade-homes.ts";
import { OFF_THE_STREET } from "../present/roof-floors.ts";
import { barsMet, type Cell } from "../world/openworld/openworld-cells.ts";
import { underARoof, type WayUp } from "../world/openworld/openworld-ways-up.ts";
import { fillClosedPlaces } from "../ai/civilians/society-hours.ts";
import { HomeTvs } from "../ai/civilians/society-tv.ts";
import { CROWD_SEED_MASK, CROWD_TIER_SCALE, DOWNED_LIFE_SECONDS, LOOK, LOOK_HZ, LOOK_RADIUS, LOOK_REACH, POPULATION, POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { chestMet, insidePlace, lookAtOf, LookRay, placeMet, type LookText, type Meeting } from "../ai/civilians/civilian-look.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { atTable, type CrowdPoses, sizeOf } from "../ai/civilians/crowd-poses.ts";
import { fillCommuterFeed } from "../ai/civilians/society-commuters.ts";
import { clientCarSpot, makeBonnets, makeDriverDoors, groundUnderCars } from "./engine-openworld-doors.ts";
import { CarLook } from "./engine-openworld-car-look.ts";
import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { buildParkingSpots } from "../world/openworld/openworld-parking.ts";
import { buildRoadNetwork } from "../world/openworld/openworld-roads.ts";
import { findWalkerStrike, WalkerStrike } from "../ai/civilians/society-activity.ts";
import { backFrontages, hasStoop, homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../world/openworld/openworld-stoops.ts";
import { SEAT } from "../world/openworld/street-seats.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { GarageDoor } from "../ai/openworld-traffic/garage-door.ts";
import { OpenWorldTraffic, type FreeDrivers } from "../ai/openworld-traffic/openworld-traffic.ts";
import type { HookDesk } from "../ai/openworld-traffic/tow-hook.ts";
import { isTowed, repoLot } from "../ai/civilians/society-cars.ts";
import { ritaOf } from "../ai/civilians/society-tow.ts";
import { isFairGame, isPayingRita } from "../ai/civilians/society-repo.ts";
import { REPO_ENDS, type RepoDesk } from "../ai/openworld-traffic/repo-truck.ts";
import { BAY_ROOM, type TowDesk } from "../ai/openworld-traffic/tow-truck.ts";
import type { CommuterFeed } from "../ai/openworld-traffic/traffic-sight.ts";
import { AMBULANCE_CARS, KERB_CARS, MOVER_CARS, PATROL_CARS, SERVICE_CARS } from "../ai/openworld-traffic/traffic-constants.ts";
import { carPoseAtSpot } from "../ai/openworld-traffic/traffic-look.ts";
import type { TrafficPorts } from "../ai/openworld-traffic/traffic-ports.ts";
import { INTERP_DELAY } from "../net/net-constants.ts";
import type { CrowdLink } from "../net/net-ports.ts";
import { BODY_KIND, clearBodyFrame, DOING, makeBodyFrame, PLAYER_FLAG, type BodyFrame, type BodyMotion, type FootRecord } from "../net/body-codec.ts";
import { OpenWorldShared, writePoseRows } from "./openworld-shared.ts";
import { idOf, kindOf, personOf } from "./people-index.ts";
import { OpenWorldDoings } from "./openworld-doings.ts";
import { type FigurePose, OpenWorldPlayers } from "./openworld-players.ts";
import { writeCables } from "./openworld-cables.ts";
import type { TetherSet } from "../contact/tether.ts";
import type { SightPlayer } from "../present/openworld-sight.ts";
import { OpenWorldLaw, type ActorPlace, type LawEnginePorts } from "./engine-openworld-law.ts";
import { OpenWorldCulling, type OpenWorldCullPorts } from "./engine-openworld-cull.ts";
import { type AutoOrbit, OpenWorldAuto } from "./engine-openworld-auto.ts";
import { RoomSolids } from "../present/room-solids.ts";
import { SHOT } from "../ai/openworld-traffic/shot-seats.ts";
import type { SeatTable } from "../scenes/seat-table.ts";
import { CarPeople } from "./engine-openworld-car-people.ts";
import type { FadeDoors } from "../present/fade-doors.ts";
import { PlayerGrace } from "./engine-openworld-grace.ts";
import { getawayPorts } from "./engine-openworld-getaway.ts";
import { putOut } from "./engine-openworld-put-out.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { AmbulanceStages, newestCalled } from "./engine-openworld-ambulance.ts";
import { DOWN, OpenWorldDowned } from "./engine-openworld-downed.ts";
import { OpenWorldClientDoors } from "./engine-openworld-door-clips.ts";
import { OpenWorldCarDoors } from "./engine-openworld-cars.ts";
import { BODY_COUNT, copyLook, OpenWorldBodies, type BodyHost } from "./openworld-bodies.ts";
import { litterSubject } from "../ai/civilians/civilian-events.ts";
import { CENTIMETRES_PER_METRE, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS } from "../ai/civilians/civilian-constants.ts";
import { NO_FLOOR } from "../world/ground.ts";
import { LITTER, PIECE, PIECE_INTS, SERVICE } from "../ai/civilians/litter-table.ts";
import { sweptWay } from "../ai/civilians/city-transit.ts";
import { animalPoses, animalRow } from "../ai/civilians/dog-spot.ts";
import { handFedSubject } from "../ai/civilians/society-dogs.ts";
import { litterKindAt, litterNear } from "../ai/civilians/society-litter.ts";
import { placeOfDeed } from "../ai/civilians/society-rumors.ts";
import { type Bodies, type Holder, leashHandOf, NO_TABLE, poseHeld } from "../present/hand-grips.ts";
import { type Blow, FIST, HELD, heldItem, itemOfLitter, type LitterName } from "../world/openworld/held-items.ts";
import { OpenWorldGaze } from "./engine-openworld-gaze.ts";
import { HeadstoneSolids } from "./engine-openworld-graves.ts";
import { type GolfBallDrawing, MAT_TAKEN, OpenWorldGolf } from "./openworld-golf.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { GolfHits } from "./openworld-golf-hits.ts";
import { blankCarPick, type CarPick, forceOf, SHOT_FORCE, strikeCar } from "./openworld-struck.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { type SoundMat, surfaceSoundMat } from "../present/hit-sound.ts";
import { PANE_CRACK_IMPULSE } from "../present/hit-synth.ts";
import { GolfHeads, type HeadPorts } from "./openworld-golf-heads.ts";
import { PUTT_FASTEST } from "./mini-golf.ts";
import { TEES } from "../world/openworld/roof-range.ts";
import { OpenWorldMinds } from "./engine-openworld-minds.ts";
import { PlaceMusic } from "./engine-openworld-music.ts";
import { CarRadios } from "./engine-openworld-radios.ts";
import type { WorldSong } from "../present/world-music.ts";
import { cityMoment, type CityMoment } from "./engine-moments.ts";
import { OpenWorldWeather } from "./engine-openworld-weather.ts";
import type { Stroke, Weather, WeatherChoice } from "../world/openworld/weather.ts";
import { OpenWorldThoughts } from "./engine-openworld-thoughts.ts";
import { SUBJECT } from "../ai/openworld-auto/auto-director.ts";
import type { HeadTurns } from "../present/civilian-gaze.ts";
import type { DrawnFloor } from "../present/civilian-pose.ts";
import { CellOfficer, type HeldIn, type StationCells, stationCells } from "./engine-openworld-cells.ts";
import { AmbulanceCrew } from "./ambulance-crew.ts";
import { MEDICS, OpenWorldMedics } from "./engine-openworld-medics.ts";
import { CityWorks, type RepairPorts } from "./city-works.ts";
import { partyMusic, StreetParty } from "./street-party.ts";
import { CarHorns } from "./car-horns.ts";
import { backSubject, GOT_BACK, isAtHerLot, PlayersTows, RepoWords, type PlayersCars, type StreetView } from "./repo-players.ts";
import { SavedSpot, type ChairPorts } from "./saved-spot.ts";
import { REPO_CAR, ServiceCars, type StreetCounter, TOW_CAR } from "./engine-openworld-services.ts";
import { CREW } from "./engine-openworld-takeover.ts";
import { StreetSweeper, takeAlong } from "./street-sweeper.ts";
import { CityAwaited } from "./engine-openworld-joining.ts";
import { isOutOfCar, OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { SeatsShotAt } from "./engine-openworld-shot-seats.ts";
import { ShotSeats, TEMPER, woundOf } from "../ai/openworld-traffic/shot-seats.ts";
import { BARRIER } from "../vehicle/seat-body.ts";
import type { LitterTable } from "../ai/civilians/litter-table.ts";
import { COP_SIGHT, FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";
import { EVENT_LOG_CAPACITY } from "../ai/civilians/civilian-crowd-constants.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { KILL_HITS_MIN, KILL_HITS_SPREAD } from "../scenes/lawn-guard.ts";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import type { FootDoes } from "../ai/openworld-crime/offence-source.ts";
import { gunAt, type Gun } from "./engine-onfoot-arms.ts";
import { PlayerBlows } from "./engine-openworld-acts.ts";
import { NamedThings, type Placed } from "./engine-openworld-named.ts";
import { NAMED, type Named } from "../net/act-codec.ts";
import { activeGround } from "../world/ground.ts";
import { hypot2, hypot3 } from "../kernel/physics-core.js";

/** A bullet takes somebody whose drawing cannot say where she is hit when it passes within this (m) of a grown-up's chest; anybody smaller within as much less (`DrawnMet.ask`). */
const SHOT_BODY_RADIUS = 0.35;
/** A guest's shot is aimed here at the point he saw it land, where her arm or leg is a moment further on: it lands when it passes this near (m) to that point. */
const AIMED_WITHIN_M = 0.12;
/** Whom the crowd's, the law's and the ambulance's art draw. */
const DRAWN_KINDS = [BODY_KIND.civilian, BODY_KIND.cop, BODY_KIND.medic] as const;
/** A driver more neurotic than this (`TRAIT`, 0 to 1; most people are near a half) ducks and stops when he is shot at; the others make off. */
const ANXIOUS = 0.5;
/** Two points nearer than this (m) have no wall between them (`wallBetween`). */
const NO_WALL_QUERY_M = 1e-6;
/** What a bullet's ray met in the ragdoll pool: the slot (-1: none), the point, the distance. */
export type DollPick = { slot: number; x: number; y: number; z: number; along: number };

const NO_EVENTS = new Float64Array(0);
/** A guest who goes on in the city as its host has it made again at his own device's size only up to this age (s): five game days, about 0.6 s of work for 300 people. */
const REBUILD_SECONDS = secondsOfGameMinutes(5 * MINUTES_PER_GAME_DAY);
/** Every kind of person a host's frame has records of, as `OpenWorldShared.bodyRecords` takes them. */
const EVERY_KIND = (1 << BODY_KIND.civilian) | (1 << BODY_KIND.player) | (1 << BODY_KIND.cop) | (1 << BODY_KIND.medic);
/** Where an actor's first hook end is, as `writeBodies` asks it. */
const _hold = { x: 0, y: 0, z: 0 };
const _torso = { x: 0, y: 0, z: 0 };
/** How high (m) a ball in the air goes over the line between the two hands. */
const BALL_RISE = 0.7;
/** A player on foot, as `onlookers` asks for him. */
const _onlooker: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
/** The HUD hears of the clock once every five game minutes, so it does not publish every real second. */
const CLOCK_STEP_MINUTES = 5;
/** The pursuit strip prints seconds to a tenth and its meter moves in hundredths: finer changes are not a change. */
const BUST_LEFT_STEPS = 10;
const BUST_HOLD_STEPS = 100;

/** A player on foot: where he stands and his velocity (m, m/s). `y`: his torso's height; absent, he is on the street. */
type FootBody = { x: number; y?: number; z: number; velocityX: number; velocityZ: number };

/** What each kind of litter is in the hand of whoever picks it up, by `LITTER` code. */
// The cast holds: Object.keys lists exactly the table's keys.
const ITEM_OF_LITTER = (Object.keys(LITTER) as LitterName[]).map(itemOfLitter);

/** The city's rows hear of a piece picked up this long (s) after it was: its event's lead, and what a room adds. */
export const CITY_HEARS_S = EVENT_LEAD_TICKS / DECISION_HZ + 3;
/** Pieces picked up at once that the city's rows still have: past them the oldest is seen again until they catch up. */
const LIFTED_PIECES = 16;
/** A piece within this far (m) of where one was picked up is that one. */
const LIFTED_NEAR = 0.3;

/** Something lying about: what it is (`HELD`) and where. */
export type LyingThing = { id: number; x: number; y: number; z: number };

/** The drawn crowd: `update` once a frame after the crowd's step. */
type CrowdArt = DrawnPeople & {
  readonly group?: THREE.Object3D;
  /** The stoops the crowd's walkers climb, so a foot on a tread is drawn on it: set once the crowd has them; art that draws no feet leaves it. */
  stoops?: Stoops | null;
  /** How high the street is drawn under its figures; art that draws no feet leaves it. */
  floor?: DrawnFloor | null;
  /** Where the crowd looks: set once the crowd has it; art that draws no heads leaves it. */
  gaze?: HeadTurns | null;
  /** The row drawn exactly where it is put (-1: none): this machine's own player's, set by the players' art. */
  steady?: number;
  /** Dresses a row in place of its look word: set by the players' art; art that dresses by look word leaves it. */
  dressOf?: ((row: number, out: DriverLook) => void) | null;
  /** Where a point of a row's part was last posed (`CivilianArt.partPoint`); art that poses no bodies leaves it. */
  partPoint?(row: number, part: number, rest: THREE.Vector3, out: THREE.Vector3): boolean;
  /** A row's hand closes round what it holds (`CivilianArt.closeHand`). */
  closeHand?(row: number, id: number, axis: THREE.Vector3): void;
  palmRest?(row: number, out: THREE.Vector3): void;
  /** Where a row was last drawn standing (`CivilianArt.drawnInto`), a moment behind it; art that eases nobody leaves it. */
  drawnInto?(row: number, out: Float64Array): boolean;
  /** Those who come and go fade behind doors (`CivilianArt.fadeFrame`), but for one who was knocked down (`cut`); art with none leaves it. */
  fades?: boolean;
  cut?(row: number): void;
  fadeFrame?(dt: number, doors: FadeDoors): void;
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, held?: Uint8Array | null): void;
  dispose(): void;
};

/** The crowd's cats and dogs: `update` once a frame after the crowd's step; `knocked` lays one run down where it was struck; `petted` puts a hand on one (`AnimalArt`). */
type AnimalDrawing = DrawnPeople & {
  /** The stoops the animals' paws stand on beside the ground. */
  stoops: Stoops | null;
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, dogs: CivilianCrowd["dogs"], drawn: Uint8Array | null): void;
  petted(resident: number, seconds: number, x: number, z: number, liked: boolean): void;
  dispose(): void;
};

/** What births and deaths leave in the street: `update` once a frame after the crowd's step (`LifeArt`). */
type LifeDrawing = {
  /** What goes with somebody goes where the crowd's art draws her. */
  follow?(art: Required<Pick<CrowdArt, "drawnInto">>): void;
  update(poses: CrowdPoses, held: Uint8Array | null, state: CityState, tick: number, eyeX: number, eyeZ: number, wallDt: number): void;
  dispose(): void;
};

/** The signage on the buildings: `update` once a frame. */
type PlaceSigns = {
  update(eyeX: number, eyeZ: number, namesOn: boolean, sight: SignSight | null, closed: Uint8Array | null): void;
  /** The day cycle's step: how far into the night (0-1, the day's lamps) the shops' signs glow. */
  setNight(night: number): void;
  dispose(): void;
};

/** A lamp of the street the engine lights with its own light: where it is and whether it is lit. */
type WorkLamp = { readonly isLit: boolean; readonly x: number; readonly y: number; readonly z: number };

/** What people's feeds leave on homes and in streets, drawn: `update` once a frame with the crowd's rows and tick. */
type FeedSigns = {
  /** How near the eye is to a party's music (0-1), and to the club's. */
  readonly music: number;
  readonly clubMusic: number;
  /** The lamp on the pirate radio's mast: lit while it is on the air and near enough to be drawn. */
  readonly workLamp: WorkLamp;
  update(state: CityState, tick: number, eyeX: number, eyeZ: number, channels: ArrayLike<number> | null): void;
  dispose(): void;
};

/** The rowhomes' bays, stoops, railings and cornices: made with the open world's course, gone when it is left. */
type FacadeArt = { dispose(): void };
/** The traffic lights drawn: `update` once a frame with the crowd's clock. */
type LightsArt = {
  update(seconds: number): void;
  /** The junctions where `isDark` have no power: their lamps are out. */
  darken(isDark: DarkAt): void;
  dispose(): void;
};

/** What the open world's cars need of the engine: the field's cars (`TrafficPorts`), who drives the lobby's cars no human does, and the lights' drawing. */
type TrafficHostPorts = TrafficPorts & {
  setFreeDrivers(drivers: FreeDrivers | null): void;
  makeLights(): LightsArt;
};

const NO_WAYS: readonly WayUp[] = [];
const NO_PLACES: readonly Place[] = [];
/** Somebody of the city's sits on a seat whose hips are this near (m) hers. */
const SITS_ON = 0.4;
const NO_CELLS: readonly Cell[] = [];
/** The trucks that somebody of the city drives by name, by their place in `ServiceCars.carOf`. */
/** Rita Repo sets out from this hour on, and after the last one no more: she is to be back when her lot opens. */
const REPO_HOURS = { from: 8, last: 11 } as const;
const CREWED_TITLES: Readonly<Record<number, string>> = { [SERVICE.sweeper]: "Street sweeper", [SERVICE.iceCream]: "Ice cream truck", [TOW_CAR]: "Tow truck", [REPO_CAR]: "Rita Repo's tow truck" };
/** A thing knocked down in the street, a lamp's length of it, is this wide (m) to an eye. */
const REPAIR_SEEN_M = 2;
/** A fist flies so high (m) over the feet of whoever strikes. */
const FIST_HEIGHT = 1.3;
/** What a blow's ray can come upon first (`touch`). */
const TOUCH = { none: 0, person: 1, car: 2, prop: 3, solid: 4, wall: 5, bars: 6, ground: 7 } as const;
/** A solid this near (m) before a building's wall is that wall. */
const WALL_SKIN = 0.35;
/** Without an aim he strikes at the first thing before him, level first, then lower, then higher (m up a level metre), unless one of the later ones is nearer by this much (m). */
const BLOW_RISES = [0, -0.35, -0.8, -1.5, 0.4] as const;
const CLEARLY_NEARER = 0.4;
/** A blow's reach at people counts his lean and theirs: a thing is struck only where the fist or the head of what he swings really is, this much (m) less far. */
const LEAN = 0.7;
/** The steepest blow, up or down. */
const STEEPEST_BLOW = 2.4;
/** What he looks at is looked for this far (m) from the camera, and lies ahead of him from this cosine off his facing on. */
const LOOKS_AT_REACH = 12;
const STRIKES_AHEAD = 0.5;
/** Heads turn to a window that breaks as to a car that hits a wall at this speed (m/s). */
const SMASH_LOOK_SPEED = 7;
/** A run of smashed windows is news once in this long (s). */
const PANE_TOLD_EVERY = 60;
/** What a child cries whom a golf ball has hit and what an animal says, heard this near (m); what a grown-up beside them shouts, which the player who hit the ball hears wherever he is. */
const BONKED = { child: "Ow! My head!", pet: "Yelp!", forChild: "Hey! You hit a kid! Watch where you aim those!", forPet: "Hey! What did that poor animal do to you?" } as const;
const BONK_EARSHOT = 25;
/** The grown-up shouts so long (s) after the child cried out. */
const SCOLD_AFTER_S = 1.4;
/** What a golfer calls to a player whose head her ball has met. */
/** Music in a place is heard once it has more than this share of the ear (`WorldMusic.share`): up to there the game's own only makes room for it. */
const HEARD_FROM = 0.5;
const FORE = "Fore! ... That was the wind, I swear!";
/** And to one the police are after. */
const HELPS = ["Got him, officer!", "Just helping out!", "Keeping the peace!"] as const;

/** Who opens the interiors' doors: the drawn crowd and the player's walker, null where there is none. */
type DoorOpeners = { poses: CrowdPoses | null; walker: FootBody | null; others: CrowdPoses[]; closed: Uint8Array | null; unlit?: Uint8Array | null; channels?: Uint8Array | null; cells?: Uint8Array | null; high?: boolean; seconds?: number; club?: { played: boolean; eyeY: number }; pinned?: { count: number; x: Float32Array; z: Float32Array }; sounds?: CitySounds };

/** The streamed interiors of the map's places: `update` once a frame with the eye and the sight field, `dispose` when the course is left. */
type InteriorArt = {
  update(eyeX: number, eyeZ: number, dt: number, sight: SightField, openers: DoorOpeners): void;
  /** The interior around (x, z) is held whole for the physics now, until the next `update` finds no hooked body in it. */
  holdFloorAt(x: number, z: number): void;
  isBuiltAt(x: number, z: number): boolean;
  dispose(): void;
};
/** What the open world needs of the engine. */
export type OpenWorldPorts = {
  /** The open world's course is up (solo, or in a room's lobby). */
  inOpenWorld(): boolean;
  /** A netplay client: it hears the host's crowd instead of making its own. */
  isClient(): boolean;
  /** This machine is in a shared room (host or client): the crowd's clock is the room's, so no key skips it. */
  inRoom(): boolean;
  /** This run's seed: the host's and the solo player's crowd is made from it. */
  seed(): number;
  /** The crowd seconds a new city of this machine's own has lived when it opens (none by default): at second 0 nobody has done or needs anything yet, and all sit at home. */
  livedSeconds?: number;
  /** The population tier of this device (`POPULATION_TIER`). */
  tier(): number;
  cars(): readonly DeformableCar[];
  /** The name of the player in engine car `carIndex` when it is another player's (a seated peer's, in a room), else null. */
  peerName(carIndex: number): string | null;
  /** The car this browser's player drives, or got out of (the lobby's own); null: none. */
  ownCar(): DeformableCar | null;
  /** Writes where this browser's player on foot stands and how fast he moves, as the ragdoll world's last step has him (not the blended drawn torso); false while he is in a car. */
  foot(out: FootBody): boolean;
  /** Writes where actor `actor` (a car index; the host's own player and each guest's) stands on foot and which way he faces, the way a walker is shared; false while he is in a car or is not known on this machine. */
  actorPlace(actor: number, out: ActorPlace): boolean;
  /** Host: whether actor `actor` has a seat in a car, which one climbing in has while his walker is still on the street (`actorPlace`): the law lets go of him there and then. False on a client, which must hear the host's arrest of him all through the climb. Absent: nobody has one. */
  seated?(actor: number): boolean;
  /** The actor (car index) this browser's player is. */
  ownActor(): number;
  /** The actor at the wheel of car `car`, -1 for nobody's. */
  driverOf(car: number): number;
  /** The x sign of a door of car `car` with room to come out by, `side`'s first (`mayCross`: else the far one); 0 for none. */
  exitSide(car: number, side: number, mayCross: boolean): number;
  /** Who sits where and whose the city's cars are: the host's, or a guest's copy of it. */
  seatTable(): SeatTable;
  /** The look of the driver drawn in car `car`. */
  driverLook(car: number): DriverLook;
  /** The host puts the car actor `actor` last drove fresh on the road nearest (x, z), facing `yaw` (`RaceField.placeNear`), or leaves it where it is while someone sits at its wheel; false where the caller must send the actor's start car back instead. */
  placeCarNear(actor: number, x: number, z: number, yaw: number): boolean;
  /** This machine's wall clock (s). */
  now(): number;
  /** How far the drawn frame stands from the step before last to the last one (0 to 1). */
  stepShare(): number;
  /** Writes where the eye is and which way it looks. */
  eye(ray: LookRay): void;
  /** A civilian run down is thrown dressed as the crowd draws them (`look`). */
  /** `life`: sim s the body lies (default: the pool's). */
  throwFigure(strike: FigureStrike, look: DriverLook, life?: number): number;
  /** Where the driver a crash threw out of car `car` lies, into `out`; false when his figure is not about. */
  thrownFrom?(car: number, out: { x: number; z: number }): boolean;
  /** The pool slot of his dummy, which lies there for `life` more seconds; -1 for none. */
  thrownSlot?(car: number, life: number): number;
  /** The figure `throwFigure` put in pool slot `slot`, the `spawn`th the slot held (`spawnOf`, read when it was thrown), is taken away; false when the slot holds another by now. */
  removeFigure(slot: number, spawn: number): boolean;
  /** How many dummies pool slot `slot` has held: with the slot, the identity of the one in it. */
  spawnOf(slot: number): number;
  /** Calls `listener` for every solid a car meets (closing speed, contact point) until the returned function is called. */
  hookWallHits(listener: (closing: number, x: number, z: number) => void): () => void;
  makeArt(capacity: number): CrowdArt;
  /** The crowd's cats and dogs drawn; absent: they walk unseen (a harness without art). */
  makeAnimals?(residents: number, dogs: number): AnimalDrawing;
  /** The prams and the graveyard's stones (`LifeArt`); a host without them draws none. */
  makeLife?(capacity: number, places: readonly Place[]): LifeDrawing;
  /** The graveyard's stone `grave` is solid from now on, or is not there (yet); absent: a harness without a course. */
  headstone?(grave: number, stands: boolean): void;
  /** The cable from the tow truck's arm; absent: no tow truck runs (a harness without cables). */
  towCable?: HookDesk;
  playersCars?: PlayersCars;
  /** The garage's roller door is `open` (0 down, 1 up): solid until a car fits under it. */
  garageDoor?(open: number): void;
  /** Car `car` honks; absent: a harness without sound. */
  horn?(car: number): void;
  /** The Track debug button is on: every place's name is printed on its building. */
  signsOn(): boolean;
  /** The signage of `places`, in the scene. */
  makeSigns(places: readonly Place[]): PlaceSigns;
  /** The signs people's feeds leave, in the scene; absent: they stand unseen (a harness without art). */
  makeFeedSigns?(places: readonly Place[]): FeedSigns;
  /** What the police need of the engine (the course's solids, a busted player, the light bars, sight lines past the buildings); absent: no police. */
  law?: Pick<LawEnginePorts, "solids" | "hurdles" | "hunters" | "playerBusted" | "sirens" | "lineOfSight" | "footArrest" | "actorDoes" | "fells">;
  /** What culling reads of the engine. */
  cull: OpenWorldCullPorts;
  /** The dummies' world the civilians near a player have bodies in; absent: they are drawn by the crowd's art alone. */
  bodies?: BodyHost;
  /** Whether the Minds' Auto is on now; read each frame until it first says yes, then held for the crowd (the FX tier boots low and rises; a later dip does not switch Needle off mid-walk). Absent: off. */
  mindsAuto?(): boolean;
  /** The facade kit for the map's homes inside the walls. */
  makeFacades(map: OpenWorldMap): FacadeArt;
  /** The stage's light follows this game hour (0-24), or the time of day again (null): called once a game minute, never a frame. `moon`: the moon's place in its month (`moonTurnAt`). */
  setDayHour(hour: number | null, moon?: number): void;
  /** The weather over the city moved to `now` (the same object each time), or went with the city (null); never called while it stands. Absent: none is drawn. */
  drawWeather?(now: Weather | null, map: OpenWorldMap | null): void;
  /** A stroke of lightning fell. Absent: none is drawn. */
  strikeLightning?(stroke: Stroke): void;
  /** The street lamps where `isDark` says so are out, until told again. */
  darken?(isDark: DarkAt): void;
  /** `note` hears of each pole that carries a block's power, and whether it is down. */
  forPoles?(note: (x: number, z: number, isDown: boolean) => void): void;
  /** Whether a prop of kind `prefab` stands on its spot within `reach` m of (x, z). Absent: none does. */
  hasStanding?(prefab: PrefabId, x: number, z: number, reach: number): boolean;
  /** The cars and lights of the open world; a harness without them has a crowd and no traffic. */
  traffic?: TrafficHostPorts;
  /** The bodies of the bus and the rubbish truck and the litter of `litter`, less what `isLifted` says is in a hand already; absent: none is drawn. */
  makeServices?(litter: LitterTable, isLifted: (x: number, z: number) => boolean): ServiceArt;
  /** Absent in a director that draws no interiors (the tests'). */
  makeInteriors?(map: OpenWorldMap): InteriorArt;
  /** The golf balls over the city, in the scene; absent: they fly unseen (a harness without art). */
  makeGolfBalls?(): GolfBallDrawing;
  /** What a golf ball that goes for a player's head needs: whether nothing hides a man from one point to the other, whether this machine's player has a menu before him, and what the golfer (or whoever a ball has hit, with what somebody `answer`s) calls to this machine's player. */
  golfHeads?: { isClear: HeadPorts["isClear"]; isInMenu(): boolean; callOut(name: string, line: string, answer?: FootHud["said"]): void };
  /** Resident `resident` says `line` to this machine's player, `after` so many seconds; absent: it is only read. */
  says?(resident: number, line: string, after?: number): void;
  /** Resident `resident` is thrown off her feet or shot at (x, y, z); absent: nobody listens. */
  thrown?(resident: number, x: number, y: number, z: number): void;
  /** A civilian who turned on this browser's player on foot lands a swing: he takes the walker's knockdown, pushed along (dirX, dirZ). */
  strikeWalker(dirX: number, dirZ: number): void;
  /** Another player gives this browser's own, who lies, a hand: he gets up. */
  raiseWalker(): void;
  /** His punch lands where no cop or civilian took it: a knockable prop within reach and arc is knocked. */
  punchProp(x: number, feet: number, z: number, dirX: number, dirZ: number, blow: Blow): boolean;
  /** How far (m) along `ray` the nearest thing of the course that stands fast (a post, a tree, a bench) nearer than `limit` m is, Infinity for none, and in `out` what it sounds of; absent: there are none (a harness without a course). */
  solidMet?(ray: LookRay, limit: number, out: { of: SoundMat }): number;
  /** A civilian's swing lands on him and does not fell him yet: a blow and a stagger, pushed along (dirX, dirZ). */
  staggerWalker(dirX: number, dirZ: number): void;
  /** The first dummy of the ragdoll pool that the ray meets within `range` m, into `out`, skipping the walker of actor `actor` when he is this machine's own player. */
  pickDoll(actor: number, ray: LookRay, range: number, out: DollPick): void;
  /** Player `victim` takes a punch along (dirX, dirZ); `knockedOut`: it is the blow that fells him. */
  strikeActor(victim: number, dirX: number, dirZ: number, knockedOut: boolean): void;
  /** The first live car the ray meets within `range` m, into `out`. */
  pickCar(ray: LookRay, range: number, out: CarPick): void;
  /** The dummy in pool slot `slot` is struck at (x, y, z) along the ray at `speed` m/s, as a showcase click strikes one. */
  strikeDoll(slot: number, x: number, y: number, z: number, ray: LookRay, speed: number): void;
  /** Sparks where a shot lands on a car's body. */
  shotSparks(x: number, y: number, z: number, ray: LookRay): void;
  /** What the city's doings are heard by; absent: nothing hears them (a harness without sound). */
  sounds?: CitySounds;
  /** The ray against the knockable props (`RaceField.shootProp`). */
  shootProp(ray: LookRay, limit: number, vx: number, vz: number): number;
  /** The hook's cables of this machine's world: the host sends them to every guest. */
  tethers(): TetherSet;
  /** This browser's player on foot as the ragdoll world has him (torso, velocity, facing, posture) into `out`; false while he is in a car. */
  footAnchor(out: BodyMotion): boolean;
  /** The engine index of the car this browser's player drives, or got out of; -1 for none. */
  ownCarIndex(): number;
  /** The look player `actor` picked, as every peer draws him on foot (not the look of his car's driver: nobody drives it then). */
  playerLook(actor: number): DriverLook;
  /** The host's car or shot struck this machine's walker: knocked limp, launched at (vx, vy, vz) m/s; false while that cannot be. */
  knockWalker(vx: number, vy: number, vz: number): boolean;
  /** The host's cable holds this machine's walker's body at `t`: he follows it. */
  dragWalker(t: BodyMotion): void;
  /** Whether actor `actor` holds a first hook end on this machine (`TetherDirector.heldPoint`): where, into `out`; the host tells his machine so. */
  hookHold(actor: number, out: { x: number; y: number; z: number }): boolean;
  /** This machine's own player as a figure drawn in his walker's place, null while the walker is drawn or his own eyes are the camera. */
  ownFigure(): FigurePose | null;
  /** The seats' rows (`citySeats`). */
  seats(): Float64Array;
  /** How far along the ray the nearest standing knockable prop nearer than `limit` m is, Infinity for none; nothing is knocked (`RaceField.propMet`). */
  propMet(ray: LookRay, limit: number): number;
  /** The course's things as City Works mends them; absent: nothing is mended (a harness without a course). */
  repairs?: RepairPorts;
  /** The lawn chair somebody saves his parking spot with; absent: there is none (a harness without a course). */
  chair?: ChairPorts;
};

/** The city's services as drawn: each body on the car it is now (`ServiceCars.bodies`, and the `ambulance`, its back doors open while it is `loading`), and the litter near the eye. */
type ServiceArt = { update(cars: readonly DeformableCar[], bodies: ServiceCars["bodies"], eyeX: number, eyeZ: number, garageDoor: number, seconds: number, ambulance: number, loading: boolean): void; lifted(): void; slide(slot: number, x: number, z: number): void; dispose(): void };

/**
 * The open world's society and crowd in the engine: made when the course is up and a map is given (`startOpenWorld`), stepped with the sim (host and solo) or by the host's clock (a client), drawn each frame, and gone when the
 * course is left. It is the crowd's end of the netplay crowd message (`CrowdLink`) and answers the look-at panel.
 */
export class OpenWorldDirector {
  private readonly ports: OpenWorldPorts;
  private readonly culling: OpenWorldCulling;
  private map: OpenWorldMap | null = null;
  private crowd: CivilianCrowd | null = null;
  private art: CrowdArt | null = null;
  private animals: AnimalDrawing | null = null;
  private life: LifeDrawing | null = null;
  private headstones: HeadstoneSolids | null = null;
  private signs: PlaceSigns | null = null;
  private feedSigns: FeedSigns | null = null;
  private music: PlaceMusic | null = null;
  /** The radios of the city's cars. */
  readonly radios = new CarRadios({ cars: () => this.ports.cars(), personOf: (car) => this.people.personOf(car), isDriven: (car) => this.people.occupantAt(car, SEAT_DRIVER) >= 0 });
  private facades: FacadeArt | null = null;
  private law: OpenWorldLaw | null = null;
  /** The crew that mends the street, on the machine that has the city; null on a guest. */
  works: CityWorks | null = null;
  /** The neighbors' party in the street, on the machine that has the city. */
  private party: StreetParty | null = null;
  /** The lawn chair of whoever guards his parking spot: only the machine that has the city moves it. */
  private savedSpot: SavedSpot | null = null;
  private medics: OpenWorldMedics | null = null;
  /** The ambulance's two at a scene, where the city is this machine's. */
  private ambulanceCrew: AmbulanceCrew | null = null;
  /** Where the ambulance is: noted in the log by the host, read from it by a client (which has no traffic). */
  private readonly stages = new AmbulanceStages();
  /** Which cars are the bus and the rubbish truck, and their bodies and the litter as drawn. */
  private readonly serviceCars = new ServiceCars();
  private readonly carHorns = new CarHorns();
  /** Rita Repo and the players' cars: whose she may tow, on the machine that has the city; what she calls to this one's player. */
  private playersTows: PlayersTows | null = null;
  private repoWords: RepoWords | null = null;
  private readonly honk = (car: number): void => this.ports.horn?.(car);
  private readonly garageDoor = new GarageDoor();
  private readonly sweeper = new StreetSweeper();
  private readonly isGone = (x: number, z: number): boolean => this.isLifted(x, z);
  private readonly slideLitter = (slot: number, x: number, z: number): void => this.serviceArt?.slide(slot, x, z);
  private readonly sweepUp = (x: number, z: number): void => this.unlittered(x, z);
  private serviceArt: ServiceArt | null = null;
  /** Whether a client has put its medics at the scene of the call it is hearing. */
  private sceneHeard = false;
  /** Where each resident was last run down (the strike's spot), for a client's medics to kneel at: the call names the resident, the host's alone knows where he lay. */
  private knockX = new Float32Array(0);
  private knockZ = new Float32Array(0);
  /** The floor (m) she was knocked down on: a roof's, an upper storey's or the street's. */
  private knockY = new Float32Array(0);
  private knockKnown = new Uint8Array(0);
  /** Per civilian, the crowd second until which she lies where she was struck (the ambulance may take her sooner). */
  private downUntil = new Float64Array(0);
  /** The driver's doors swung by the clips a client sees (the host's are the sim's: `doors`). */
  private readonly clientDoors = new OpenWorldClientDoors();
  private interiors: InteriorArt | null = null;
  private unhook: (() => void) | null = null;
  private traffic: OpenWorldTraffic | null = null;
  private punches = new Uint8Array(0);
  private punchedAt = new Float64Array(0);
  private walkerBlows = 0;
  private walkerBlowAt = -Infinity;
  private readonly pickedDoll: DollPick = { slot: -1, x: 0, y: 0, z: 0, along: Infinity };
  private readonly pickedCar = blankCarPick();
  private readonly wallMet: Meeting = { index: -1, along: Infinity };
  /** Whom without a body the last `lookAlong` met, and the hook's or a ball's ray. */
  private readonly personMet = new DrawnMet();
  private readonly hookMeets = new DrawnMet();
  /** The look-at panel's cars: the one the ray enters and its words. */
  private readonly carLook: CarLook;
  private readonly carMet: Meeting = { index: -1, along: Infinity };
  /** Shots that have landed on each car's body: at the guards' count its engine dies. */
  private readonly carShots = new Uint8Array(MAX_CARS);
  /** Whoever sits in `seat` of car `carIndex` gets out of it herself (`CarPeople.letOut`); false for one who was shot and has slumped: she falls out of it (`ShotSeats`). */
  private readonly leaves = (carIndex: number, seat: number): boolean => {
    if (this.shotSeats.stateOf(carIndex, seat) === SHOT.slumped) return false;
    this.putOut(carIndex, seat, OUT_HOW.fled);
    return true;
  };
  /** Those shot at in cars: as every machine has them, and what becomes of them, at the authority. */
  readonly seatsShotAt = new SeatsShotAt();
  private readonly tellShot = (car: number, seat: number, state: number): void => void this.crowd?.raiseEvent(EVENT_KIND.shotInCar, SeatsShotAt.subject(car, seat, state));
  private readonly shotSeats = new ShotSeats({
    inSeat: (car, seat) => this.isAboard(car, seat),
    speedOf: (car) => this.streetSpeed(car),
    takeWheel: (car, wheel, x, z) => this.traffic?.takeWheel(car, wheel, x, z) === true,
    thrownOut: (car) => this.ports.cars()[car]?.driverOut != null,
    putOut: (car, seat, how) => {
      const lies = how === "fell" && seat === SEAT_DRIVER && this.ports.cars()[car]?.driverOut != null && this.ports.thrownFrom?.(car, this.liesAt) === true;
      this.putOut(car, seat, OUT_HOW[how], lies ? this.liesAt : undefined);
    },
    tell: this.tellShot,
  });
  /** On a guest: by resident, the car a crash threw her out of, until the host's record of her lying there is heard. */
  private readonly flewFrom = new Map<number, number>();
  /** Where a driver thrown out of his car lies. */
  private readonly liesAt = { x: 0, z: 0 };
  /** Whether one of the city's own sits in `seat` of car `car`; only the authority knows. */
  private readonly isAboard = (car: number, seat: number): boolean => this.traffic !== null && this.traffic.isAboard(car, seat);
  /** How big whoever of the city's own sits there is to a grown-up, for a bullet to meet: 0 for nobody. */
  private readonly sizeInSeat = (car: number, seat: number): number => {
    if (!this.isAboard(car, seat)) return 0;
    const resident = this.traffic!.occupantAt(car, seat);
    return resident < 0 ? 1 : sizeOf(this.crowd!.poses, resident);
  };
  /** How far (m) the last `lookAlong` let its ray go: the wall or the ground nearest it, at most the range. */
  private lookReach = 0;
  /** The ray `wallBetween` casts. */
  private readonly wallRay = new LookRay();
  /** The police station's holding cells, null on a map without any, and the officer who sees to a player held in one. */
  private station: StationCells | null = null;
  private readonly grace = new PlayerGrace();
  private readonly cellOfficer = new CellOfficer();
  private readonly fistRay = new LookRay();
  /** How far (m) off what `touch` found is, and what the solid thing it found sounds of. */
  private touchAlong = Infinity;
  private readonly solidStruck: { of: SoundMat } = { of: "stone" };
  private paneToldAt = -Infinity;
  /** The blow under way with its reach cut at the wall ahead. */
  private readonly blowInReach: { -readonly [Part in keyof Blow]: Blow[Part] } = { ...FIST };
  /** Whom a bat or a club goes past: a child, as a golf ball does. */
  private readonly isChild = (who: number): boolean => this.crowd!.isChild(who);
  private readonly sceneScratch = { x: 0, z: 0 };
  /** The civilians near this machine's eye as physical bodies (`OpenWorldBodies`), null where the engine gives no dummies' world. */
  private bodies: OpenWorldBodies | null = null;
  /** See `OpenWorldBodies.passersHaveBodies`. */
  passersHaveBodies = true;
  /** The host's people as this machine draws them: bodies that follow the frames of `MSG.bodies`, figures laid or stood at the host's places; null where there is no crowd. */
  private shared: OpenWorldShared | null = null;
  /** The pose tables `shared` draws in, by `BODY_KIND`. */
  private tables: (CrowdPoses | null)[] = [];
  /** The players on foot as the host has them (`MSG.foot`, `MSG.bodies`), their pose table and its art; null where there is no crowd. */
  private players: OpenWorldPlayers | null = null;
  /** What the other players on foot do, as this machine draws it. */
  private doings: OpenWorldDoings | null = null;
  /** Whoever lies in the city and could do with a hand or an ambulance; null with no city about. */
  downed: OpenWorldDowned | null = null;
  /** The animal under this machine's own player's hand, -1 for none. */
  private ownPet = -1;
  private playersArt: CrowdArt | null = null;
  /** The frame of people this machine drew from last: the host's fresh one on a guest (null: none), its own on the host. */
  private seenFrame: BodyFrame | null = null;
  private readonly golfMate: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
  private readonly footDoes: FootDoes = { lies: false, strains: false, leaps: false, armed: false };
  /** The golf balls hit off the roofs over the park, and their drawing. */
  private golf: OpenWorldGolf | null = null;
  private golfArt: GolfBallDrawing | null = null;
  private readonly local = makeBodyFrame();
  private readonly ownMotion: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };
  /** Where the drawn crowd looks (`CrowdGaze` inside), made with the crowd: presentation only. */
  gaze: OpenWorldGaze | null = null;
  /** The crowd, the foot cops and the medics' table drawn between their last two steps; null before this machine's first step of them (a guest steps his by the frame). */
  private crowdBetween: CrowdBetween | null = null;
  private copsBetween: CrowdBetween | null = null;
  private medicsBetween: CrowdBetween | null = null;
  /** What the drawn crowd thinks (`CrowdMinds` inside), made with the crowd: presentation only. */
  minds: OpenWorldMinds | null = null;
  /** The Debug views' look into the society, off until its switches are on. */
  readonly thoughts = new OpenWorldThoughts({
    crowd: () => this.crowd,
    minds: () => this.minds?.minds ?? null,
    needleStatus: () => this.minds?.status(this.mindsSetting) ?? "off",
    seen: (x, z) => this.culling.sight.seen(x, z, 1),
    spot: (civilian, out) => this.personSpot(civilian, out),
    foot: (out) => this.ports.foot(out),
    aimed: () => this.aimedPerson(),
    aimedCop: () => this.aimedCop(),
    cops: () => this.law?.copPoses ?? null,
    copFile: (cop) => this.law!.fileOf(cop),
  });
  /** The HUD's Minds setting (null = Auto), written by the engine each frame: whether Needle may refine thoughts. */
  mindsSetting: boolean | null = null;
  /** This player's own Weather pick, written by the engine each frame; a guest's counts for nothing. */
  weatherSetting: WeatherChoice = "auto";
  private readonly weather = new OpenWorldWeather(
    (now) => this.ports.drawWeather?.(now, this.map),
    (stroke) => this.ports.strikeLightning?.(stroke),
  );
  private readonly lookMet: Meeting = { index: -1, along: 0 };
  private readonly lookWall: Meeting = { index: -1, along: 0 };
  /** What Auto means for this crowd: off at its start, on from the first frame `OpenWorldPorts.mindsAuto` says so, for good. */
  private mindsAuto = false;
  /** The cars' doors, swung with the residents getting into and out of them (where they stand is `crowd.driverDoors`). */
  private doors: OpenWorldCarDoors | null = null;
  /** Guest: per car, 1 when the host's newest snapshot says nobody is in it (`hearCarEmpty`). */
  private readonly emptyHeard = new Uint8Array(MAX_CARS);
  private lights: LightsArt | null = null;
  /** The residents' drives and parked cars, written by the society before each traffic step (host and solo). */
  private feed: CommuterFeed | null = null;
  /** Who of the city sits in which seat of its cars, on every machine; `SeatedDrivers` draws them. */
  readonly people: CarPeople;
  private crowdKey = 0;
  /** The crowd was made by this machine as host or solo (a client's follows the host's key and has no traffic of its own). */
  private crowdHosted = false;
  /** The player's own scene seed when the crowd became his: while it stands the crowd's key does too, though a city kept from a room has its host's seed. */
  private ownSeed = 0;
  /** The host's (or solo player's) crowd clock: the sim's seconds since the crowd was made. */
  private seconds = 0;
  private clock = new ClientCrowdClock();
  private heardKey = 0;
  private heardEvents: Float64Array = NO_EVENTS;
  private hasHeard = false;
  /** A guest's way into the host's city, and the crowd second it was packed at: his clock runs a little behind the host's and may have yet to reach it. */
  private readonly awaited = new CityAwaited();
  private cityFrom = 0;
  private readonly ray = new LookRay();
  private text: LookText | null = null;
  private bust: ChaseHud | null = null;
  private readonly bustScratch: ChaseHud = { cops: 0, hold: 0, left: 0 };
  private lookAcc = 0;
  /** The game minute the stage's day was last set for (-1: none, or it was left), so the light follows the crowd's clock once a minute. */
  private dayMinute = -1;
  /** The day's grade at the last game minute, for the signs' glow. */
  private readonly dayGrade = makeDayGrade();
  /** The homes' windows' shares, made with the crowd and stepped each game minute from who is awake at home: drawing only, read off the state this machine's crowd already has. */
  private homeLights: HomeLights | null = null;
  private households: ImaginedHouseholds | null = null;
  private awake = new Uint8Array(0);
  private readonly foot: FootBody = { x: 0, z: 0, velocityX: 0, velocityZ: 0 };
  /** The player on foot as the car panel asks (its own scratch): on foot the seat still follows his car, but the eye is his, not the car's. */
  private readonly lookFoot: FootBody = { x: 0, z: 0, velocityX: 0, velocityZ: 0 };
  private readonly earFoot: FootBody = { x: 0, z: 0, velocityX: 0, velocityZ: 0 };
  /** The spots of the bodies the hook holds, for the interiors to keep their floors (`OpenWorldBodies.hookedSpots`). */
  private readonly pinned = { count: 0, x: new Float32Array(BODY_COUNT.desktop), z: new Float32Array(BODY_COUNT.desktop) };
  private readonly clubNow = { played: false, eyeY: 0 };
  private readonly openers: DoorOpeners = { poses: null, walker: null, others: [], closed: null, club: this.clubNow, pinned: this.pinned };
  /** The map's places shut now (a wreck, or outside their hours), refilled each frame from the crowd's state for the interiors. */
  private closedPlaces: Uint8Array | null = null;
  /** What is on in every home. */
  private tvs: HomeTvs | null = null;
  /** 1 by block and by place for those without power (`frameDark`). */
  private darkBlocks = new Uint8Array(0);
  private darkPlaces = new Uint8Array(0);
  /** 1 for each place whose lights are out: it is shut, or has no power. */
  private unlitPlaces = new Uint8Array(0);
  /** 1 by block for one whose pole is down here, and for one the city was told so of. */
  private polesDown = new Uint8Array(0);
  private polesTold = new Uint8Array(0);
  private readonly walkerStrike = new WalkerStrike();
  /** The fights residents start by themselves, made with the crowd; the host's and the solo player's only. */
  private fights: StreetFights | null = null;
  /** Punches on other players. */
  private readonly blows: PlayerBlows;
  /** What a guest's aim ray met, and where the host finds it now. */
  private readonly named: NamedThings;
  /** The Auto camera: wanted (`setAuto`) across crowd rebuilds, made with each crowd. */
  private autoWanted = false;
  private auto: OpenWorldAuto | null = null;
  private called = false;

  constructor(ports: OpenWorldPorts) {
    this.ports = ports;
    this.culling = new OpenWorldCulling(ports.cull);
    this.people = new CarPeople(() => ports.seatTable(), (carIndex) => this.law?.riderOf(carIndex) ?? -1, (x, z) => this.sight.near(x, z, BAY_ROOM));
    this.carLook = new CarLook({ cars: () => ports.cars(), playerCars: () => ports.cull.playerCars(), own: () => ports.ownCar(), followed: () => (ports.foot(this.lookFoot) ? null : ports.cull.followed()), traffic: () => this.traffic, truck: (index) => {
      const title = CREWED_TITLES[this.serviceCars.wears[index] ?? -1];
      return title === undefined ? null : { title, driver: this.people.occupantAt(index, SEAT_DRIVER) };
    } });
    this.blows = new PlayerBlows(ports);
    this.named = new NamedThings({
      crowd: () => this.crowd?.poses ?? null,
      cops: () => this.law?.copPoses ?? null,
      medics: () => this.medics?.poses ?? null,
      bodies: () => this.bodies,
      shared: () => this.shared,
      ownCar: () => ports.ownCarIndex(),
      ownFoot: (out) => ports.foot(out),
      playerPlace: (actor, out) => this.playerPlace(actor, out),
      cars: () => ports.cars(),
      carEmpty: (id) => this.carIsEmpty(id),
      playerSpeed: (actor) => this.players?.seenSpeedOf(actor) ?? 0,
      doll: this.pickedDoll,
      car: this.pickedCar,
      person: this.personMet,
    });
  }

  /** The map the crowd lives on; the crowd is made from it on the next frame in the open world. */
  startOpenWorld(map: OpenWorldMap): void {
    this.stop();
    this.dropFacades();
    this.map = map;
    this.music = new PlaceMusic(map, [partyMusic(map, (x, z) => this.ports.hasStanding?.(PREFAB.partySpeaker, x, z, 1) === true)]);
    this.station = stationCells(map);
  }

  /** The page API's reset (`CrashEngine.reset`: benches, captures), never the player's: the city is made again from its seed (clock, people and cars as on a fresh page), whatever the run did before. Solo only: a room's guests hold the host's clock, which a restart would send back. */
  restart(): void {
    if (this.map === null || this.crowd === null || this.ports.inRoom()) return;
    this.dayMinute = -1;
    // Drop the crowd first, so the key takes the tier of now (a fresh page), not the one the old crowd kept across an FX switch.
    this.stopCrowd();
    this.start(this.map, this.hostKey(), false);
  }

  /** The crowd's end of the crowd message while the open world is up, else null. */
  link(): CrowdLink | null {
    return this.map !== null && this.ports.inOpenWorld() ? this : null;
  }

  /** What the local eyes see of the open world: everything that draws or streams asks it before it spends anything. */
  get sight(): SightField {
    return this.culling.sight;
  }

  /** The crowd's key (`CROWD_TIER_SCALE`): the population tier above the scene seed. A client has the host's. */
  get seed(): number {
    return this.ports.isClient() ? this.heardKey : this.hostKey();
  }

  crowdTime(): number {
    return this.crowd?.crowdSeconds ?? 0;
  }

  /** The resident at the wheel of engine car `car`; -1 for none. */
  driverOf(car: number): number {
    return this.people.occupantAt(car, SEAT_DRIVER);
  }

  /** The crowd this machine draws, null while there is none. */
  get city(): CivilianCrowd | null {
    return this.crowd;
  }

  /** This machine's own player as the city's people name him. */
  get ownPlayer(): number {
    return playerOwner(this.ports.ownCarIndex());
  }

  /** What a cop has just come up to this machine's player to say, or Rita Repo calls to him, once; null for nothing. */
  takeCopWord(): { name: string; line: string } | null {
    const { law, crowd } = this;
    const rita = this.repoWords?.take() ?? null;
    if (rita !== null) return rita;
    const cop = law?.takeAsker() ?? -1;
    return cop < 0 || law === null || crowd === null ? null : { name: officerText(crowd.state, law.copPoses, cop), line: copLine(crowd.state, this.ownPlayer) };
  }

  /** Whether this machine's own player ran down, shot or knocked out somebody lately: a guest's word is the host's. */
  get didHarm(): boolean {
    return this.players?.didHarm(this.ports.ownCarIndex(), this.crowdTime(), this.ports.isClient(), this.seenFrame) === true;
  }

  /** Where civilian `civilian` is drawn on her feet (her body where she has one) into `out`; false while she is hidden or down. */
  personSpot(civilian: number, out: { x: number; z: number }): boolean {
    const poses = this.crowd?.poses;
    if (poses === undefined || poses.shown[civilian] === 0 || poses.lying[civilian] === 1) return false;
    const hasBody = this.bodies !== null && this.bodies.has(civilian);
    if (hasBody && !(this.bodies!.standing(civilian) && this.bodies!.torsoOf(civilian, _torso))) return false;
    out.x = hasBody ? _torso.x : poses.x[civilian]!;
    out.z = hasBody ? _torso.z : poses.z[civilian]!;
    return true;
  }

  /** The players drawn as figures (this machine's own too), by their car, for a hand's place. */
  readonly playerFigures: Bodies = {
    partPoint: (car, part, rest, out) => this.playersArt?.partPoint?.(car, part, rest, out) === true,
    closeHand: (car, id, axis) => this.playersArt?.closeHand?.(car, id, axis),
    palmRest: (car, out) => this.playersArt?.palmRest?.(car, out),
  };

  /** The crowd's figures, for a hand's place. */
  private readonly figures: Bodies = {
    partPoint: (row, part, rest, out) => this.art?.partPoint?.(row, part, rest, out) === true,
    closeHand: (row, id, axis) => this.art?.closeHand?.(row, id, axis),
    palmRest: (row, out) => this.art?.palmRest?.(row, out),
  };

  private readonly holder: Holder = { yaw: 0, use: 0, left: 1, table: NO_TABLE, atBall: false };

  /** Whether resident `resident` is drawn in her seat at a table; `at` is scratch. */
  drawnAtTable(resident: number, at: THREE.Vector3): boolean {
    return atTable(this.crowd!.poses, resident) && this.figures.partPoint(resident, 0, at, at) !== false;
  }

  /** What resident `resident` holds as she is drawn, by her body in `pool` where she has one, into `out`; false for empty hands or nobody drawn. */
  heldBy(resident: number, pool: Bodies, out: THREE.Matrix4): boolean {
    const poses = this.crowd!.poses;
    const id = poses.held[resident]!;
    if (id === HELD.none || (poses.shown[resident] === 0 && (poses.abed[resident] === 0 || poses.activity[resident] === ACTIVITY.asleep))) return false;
    const slot = this.drawnSlot(resident);
    this.holder.yaw = poses.yaw[resident]!;
    this.holder.use = poses.use[resident]!;
    this.holder.left = poses.left[resident]!;
    this.holder.atBall = poses.activity[resident] === ACTIVITY.teeOff;
    this.holder.table = NO_TABLE;
    if (atTable(poses, resident)) this.holder.table = poses.tableTop[resident]!;
    return slot >= 0 ? poseHeld(pool, slot, id, this.holder, out) : poseHeld(this.figures, resident, id, this.holder, out);
  }

  /** The ball resident `resident` plays catch with, as it is drawn: in her hand, or on its way from it to the hand of whoever she plays with, into `out`; false when it is not hers to show or nobody draws her. `to` is scratch. */
  ballOf(resident: number, pool: Bodies, out: THREE.Matrix4, to: THREE.Matrix4): boolean {
    const poses = this.crowd!.poses;
    const flown = poses.ball[resident]!;
    if (flown < 0 || poses.shown[resident] === 0 || !this.ballInHand(resident, pool, out)) return false;
    const other = poses.partner[resident]!;
    if (flown === 0 || other < 0 || !this.ballInHand(other, pool, to)) return true;
    for (let axis = 12; axis < 15; axis++) out.elements[axis]! += (to.elements[axis]! - out.elements[axis]!) * flown;
    out.elements[13]! += 4 * BALL_RISE * flown * (1 - flown);
    return true;
  }

  private ballInHand(resident: number, pool: Bodies, out: THREE.Matrix4): boolean {
    const slot = this.drawnSlot(resident);
    this.holder.yaw = this.crowd!.poses.yaw[resident]!;
    this.holder.use = 0;
    this.holder.left = 1;
    this.holder.table = NO_TABLE;
    return slot >= 0 ? poseHeld(pool, slot, HELD.baseball, this.holder, out) : poseHeld(this.figures, resident, HELD.baseball, this.holder, out);
  }

  /** The slot of the body in the dummies' pool that resident `resident` is drawn by, -1 for one the crowd's art draws. */
  private drawnSlot(resident: number): number {
    return this.bodies?.drawn[resident] === 1 ? this.bodies.slotOf(resident) : -1;
  }

  /** Where resident `resident` has the leash, and her hips, as she is drawn, by her body in `pool` where she has one; false when nobody draws her near by. */
  leashHand(resident: number, pool: Bodies, palm: THREE.Vector3, hips: THREE.Vector3): boolean {
    const slot = this.drawnSlot(resident);
    return slot >= 0 ? leashHandOf(pool, slot, palm, hips) : leashHandOf(this.figures, resident, palm, hips);
  }

  /** Authority: thing `id` a player let go of lies with its foot at (x, foot, z): it is the city's litter, if it is any. */
  littered(id: number, x: number, foot: number, z: number): void {
    const { litter } = heldItem(id);
    if (litter === null) return;
    const ground = activeGround().heightAt(x, z, foot);
    this.crowd?.raiseLitter(EVENT_KIND.litterDown, litterSubject(LITTER[litter], foot - (ground === NO_FLOOR ? 0 : ground)), x, z);
  }

  /** Where and until when (crowd seconds) a piece the city's rows still have is no longer there: (x, z, until) each. */
  private readonly lifted = new Float64Array(3 * LIFTED_PIECES);
  private nextLifted = 0;

  /** The ice cream truck that plays its jingle: one a player drives off in before the one at work; null while none is out. */
  iceCreamTruck(): DeformableCar | null {
    const cars = this.ports.cars();
    const { wears, carOf } = this.serviceCars;
    const taken = this.ports.cull.playerCars();
    for (let at = 0; at < taken.length; at++) if (wears[cars.indexOf(taken[at] as DeformableCar)] === SERVICE.iceCream) return taken[at] as DeformableCar;
    const car = cars[carOf[SERVICE.iceCream]!];
    return car === undefined || car.stored ? null : car;
  }

  /** The street sweeper as every machine knows it; undefined while none was ever out. */
  private sweeperCar(): DeformableCar | undefined {
    return this.ports.cars()[this.serviceCars.carOf[SERVICE.sweeper]!];
  }

  /** The litter at (x, z) is there no more: not seen on this machine from now on, and the authority tells the city, whose rows follow `CITY_HEARS_S` later at most. */
  unlittered(x: number, z: number): void {
    if (this.crowd === null) return;
    const at = 3 * (this.nextLifted++ % LIFTED_PIECES);
    this.lifted[at] = x;
    this.lifted[at + 1] = z;
    this.lifted[at + 2] = this.crowd.crowdSeconds + CITY_HEARS_S;
    this.serviceArt?.lifted();
    this.crowd.raiseLitter(EVENT_KIND.litterUp, 0, x, z);
  }

  /** Whether the piece the city's rows have at (x, z) has been picked up already: it is not drawn, nor picked up again. */
  isLifted(x: number, z: number): boolean {
    const now = this.crowd?.crowdSeconds ?? 0;
    for (let at = 0; at < this.lifted.length; at += 3) if (this.lifted[at + 2]! > now && hypot2(this.lifted[at]! - x, this.lifted[at + 1]! - z) < LIFTED_NEAR) return true;
    return false;
  }

  /** The city's own piece nearest (x, z) within `reach` m that a hand would pick up, into `out`. */
  litterAt(x: number, z: number, reach: number, out: LyingThing): boolean {
    if (this.crowd === null) return false;
    const { state } = this.crowd;
    const slot = litterNear(state, x, z, reach);
    if (slot < 0) return false;
    const base = state.litter.pieceBase + slot * PIECE_INTS;
    out.id = ITEM_OF_LITTER[litterKindAt(state, slot)]!;
    out.x = state.litter.ints[base + PIECE.x]! / CENTIMETRES_PER_METRE;
    out.z = state.litter.ints[base + PIECE.z]! / CENTIMETRES_PER_METRE;
    const ground = activeGround().heightAt(out.x, out.z);
    out.y = (ground === NO_FLOOR ? 0 : ground) + state.litter.ints[base + PIECE.y]! / CENTIMETRES_PER_METRE;
    return out.id !== HELD.none && !this.isLifted(out.x, out.z);
  }

  /** How far (m) along `ray`, within `range`, a thing `actor` threw gets before a wall, the ground, a car or somebody is in its way. At the authority whoever it hits takes it as a shove. */
  thrownAt(actor: number, ray: LookRay, range: number): number {
    const crowd = this.crowd;
    if (crowd === null || this.map === null) return range;
    const nearest = this.lookAlong(actor, ray, range);
    if (nearest >= this.lookReach || nearest === this.pickedCar.along || this.ports.isClient()) return nearest;
    const people = crowd.poses.bodies;
    const hit = this.pickedDoll.along === nearest ? (this.bodies?.personOfSlot(this.pickedDoll.slot) ?? -1) : this.personMet.person;
    if (hit >= 0 && hit < people) crowd.punched(hit, ray.eyeX, ray.eyeZ, this.seconds);
    if (hit >= 0 && (hit < people || kindOf(hit, people) === BODY_KIND.cop)) this.law?.playerStruck(this.seconds, false, actor);
    return nearest;
  }

  /** The mat of the driving range this machine's player can play from with his feet at (x, feet, z), its ball's place into `ball`; -1 for none, `MAT_TAKEN` while somebody else is on it: of two players whoever was there first has it. */
  teeNear(x: number, feet: number, z: number, ball: THREE.Vector3): number {
    const { crowd, golf } = this;
    if (crowd === null || golf === null) return -1;
    const tee = golf.teeNear(crowd, x, feet, z);
    if (tee < 0) return tee;
    if (tee !== golf.laid && this.isPlayerAt(golf, tee)) return MAT_TAKEN;
    ball.fromArray(golf.tees, 3 * tee);
    return tee;
  }

  /** Whether another player than this machine's stands at the ball of mat `tee`. */
  private isPlayerAt(golf: OpenWorldGolf, tee: number): boolean {
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (actor !== this.ports.ownActor() && this.ports.actorPlace(actor, this.golfMate) && golf.isAtBall(tee, this.golfMate.x, this.golfMate.y - TORSO_ABOVE_FEET, this.golfMate.z)) return true;
    }
    return false;
  }

  /** The ball this machine's player can play with his feet at (x, feet, z): a mat's, or past those a hole's of the mini golf (`TEES.length` and on); -1 for none, `MAT_TAKEN` for one he has to wait for. */
  lieNear(x: number, feet: number, z: number, ball: THREE.Vector3): number {
    const tee = this.teeNear(x, feet, z, ball);
    if (tee !== -1) return tee;
    const hole = this.golf?.mini?.near(x, feet, z) ?? -1;
    return hole < 0 ? -1 : TEES.length + hole;
  }

  /** This machine's player has a ball before him at lie `lie` (`lieNear`; -1: none). */
  layBall(lie: number): void {
    if (this.golf === null) return;
    this.golf.laid = lie;
    if (lie < 0) this.golf.mini?.leave();
  }

  /** What the HUD calls playing from lie `lie`, and what his last hole took while it shows. */
  lieWords(lie: number): string {
    return lie < TEES.length ? "start the swing, then again to hit" : (this.golf?.mini?.words(lie - TEES.length) ?? "");
  }

  get golfScore(): string | null {
    return this.golf?.mini?.score ?? null;
  }

  /** This machine's player putts from lie `lie` along the level unit (dirX, dirZ), `strength` (0 to 1) of the hardest. */
  putt(lie: number, dirX: number, dirZ: number, strength: number): void {
    this.golf?.mini?.putt(lie - TEES.length, dirX, dirZ, strength * PUTT_FASTEST);
  }

  /** Resident `resident` says `line` to this machine's player: heard, where people have voices. */
  saysToHim(resident: number, line: string): void {
    this.ports.says?.(resident, line);
  }

  /** A golf ball has hit child or animal `who`: this machine's player hears it near by, and what `grownUp` (-1: nobody) has to say to it, that also from afar if it was his ball. */
  private hearBonk(who: number, grownUp: number, striker: number): void {
    const { ports, crowd } = this;
    if (crowd === null || ports.golfHeads === undefined) return;
    const { x, z } = crowd.poses;
    const own = ports.ownActor();
    const isNear = ports.actorPlace(own, _onlooker) && hypot2(_onlooker.x - x[who]!, _onlooker.z - z[who]!) <= BONK_EARSHOT;
    if (!isNear && striker !== own) return;
    const isPet = crowd.isAnimal(who);
    const scolding = grownUp < 0 ? null : { name: residentFirstName(crowd.state, grownUp), line: isPet ? BONKED.forPet : BONKED.forChild };
    if (isNear && !isPet) ports.says?.(who, BONKED.child);
    if (scolding !== null) ports.says?.(grownUp, scolding.line, SCOLD_AFTER_S);
    if (isNear) ports.golfHeads.callOut(isPet ? "A pet" : residentFirstName(crowd.state, who), isPet ? BONKED.pet : BONKED.child, scolding);
    else if (scolding !== null) ports.golfHeads.callOut(scolding.name, scolding.line);
  }

  /** What the golfers' shots at a player's head ask, and what becomes of him (`GolfHeads`). */
  private headPorts(crowd: CivilianCrowd): HeadPorts {
    const { ports } = this;
    return {
      actorPlace: (actor, out) => ports.actorPlace(actor, out),
      isClear: (ax, ay, az, bx, by, bz) => ports.golfHeads?.isClear(ax, ay, az, bx, by, bz) !== false,
      chasedFor: (actor) => this.law?.chasedFor(actor) ?? -1,
      isFair: (actor) => {
        if (this.grace.hasHead(actor) || this.law?.isHeld(actor) === true || this.players?.isFree(actor) === false || (actor === ports.ownActor() && ports.golfHeads?.isInMenu() === true)) return false;
        this.footDoes.lies = false;
        ports.law?.actorDoes(actor, this.footDoes);
        return !this.footDoes.lies;
      },
      struck: (victim, golfer, x, y, z, dirX, dirZ, isHelp) => {
        ports.sounds?.cityEffect(EFFECT.smack, 1, x, y, z);
        if (!ports.isClient()) ports.strikeActor(victim, dirX, dirZ, true);
        if (victim !== ports.ownActor()) return;
        const line = isHelp ? HELPS[Math.floor(this.seconds) % HELPS.length]! : FORE;
        ports.golfHeads?.callOut(residentFirstName(crowd.state, golfer), line);
        ports.says?.(golfer, line);
      },
    };
  }

  /** The bag of golf clubs, if it is within `reach` m of (x, z), into `out`: there is always one more in it. */
  clubAt(x: number, z: number, reach: number, out: LyingThing): boolean {
    if (this.golf === null || this.golf.range < 0) return false;
    const { bag } = this.golf;
    if (hypot2(bag.x - x, bag.z - z) > reach) return false;
    out.id = HELD.golfClub;
    out.x = bag.x;
    out.y = bag.y;
    out.z = bag.z;
    return true;
  }

  /** Who runs the driving range while he is up there, -1 for nobody; and whether (x, feet, z) is on it. */
  rangeKeeper(): number {
    return this.crowd === null || this.golf === null ? -1 : this.golf.keeper(this.crowd);
  }

  isOnRange(x: number, feet: number, z: number): boolean {
    return this.golf !== null && this.golf.isOnRange(x, feet, z);
  }

  /** Player `actor` struck a golf ball at `from`, off at `v` m/s. */
  golfBall(actor: number, from: THREE.Vector3, v: THREE.Vector3): void {
    this.golf?.launch(playerOwner(actor), this.seconds, from.x, from.y, from.z, v.x, v.y, v.z);
  }

  /** What the other players on foot do; null where there is no crowd. */
  get playerDoings(): OpenWorldDoings | null {
    return this.doings;
  }

  /** The ways up onto the roofs (`OpenWorldMap.ways`), none with no city. */
  get ways(): readonly WayUp[] {
    return this.map?.ways ?? NO_WAYS;
  }

  /** The city's places, none with no city. */
  get places(): readonly Place[] {
    return this.map?.places ?? NO_PLACES;
  }

  /** Whether seat `seat` (`citySeats`) is another player's, or he is on his way to it, or somebody of the city's is on it: sitting, asleep or dancing. */
  seatTaken(seat: number): boolean {
    if (this.doings?.takes(seat) === true) return true;
    if (this.crowd === null) return false;
    const { shown, activity, x, z, surfaceY, count } = this.crowd.poses;
    const seats = this.ports.seats();
    const row = seat * SEAT.FLOATS;
    const hipX = seats[row + SEAT.hipX]!;
    const hipZ = seats[row + SEAT.hipZ]!;
    const top = seats[row + SEAT.top]!;
    for (let civilian = 0; civilian < count; civilian++) {
      if (shown[civilian] === 0 || activity[civilian] === ACTIVITY.none) continue;
      if (Math.abs(x[civilian]! - hipX) < SITS_ON && Math.abs(z[civilian]! - hipZ) < SITS_ON && Math.abs(surfaceY[civilian]! - top) < SITS_ON) return true;
    }
    return false;
  }

  /** The counter in the street that serves now: the ice cream truck's hatch. */
  streetCounter(): StreetCounter | null {
    return this.serviceCars.hatch(this.ports.cars(), this.people);
  }

  /** Whether there is something to take at (x, z) before the block party's tables: only while the table there stands. */
  hasPartyFood(x: number, z: number): boolean {
    return this.ports.hasStanding?.(PREFAB.partyTable, x, z, PARTY_TABLE_REACH) === true;
  }

  /** Whether place `place` is shut now: a wreck, or outside its hours. */
  isClosed(place: number): boolean {
    return this.closedPlaces?.[place] === 1;
  }

  /** This machine's own player at (x, z) pets animal `civilian` for `seconds` (0: lets it be), and it likes it or not: drawing only. */
  pet(civilian: number, seconds: number, x: number, z: number, liked: boolean): void {
    this.ownPet = seconds > 0 ? civilian : -1;
    this.stroke(civilian, seconds, x, z, liked);
  }

  /** A hand on animal `civilian`, or off it: it is let be once nobody's is. */
  private stroke(civilian: number, seconds: number, x: number, z: number, liked: boolean): void {
    if (seconds > 0 || (this.ownPet !== civilian && this.doings?.handOn(civilian) !== true)) this.animals?.petted(civilian, seconds, x, z, liked);
  }

  /** Player `player` holds out what he has in his hand (`HELD`) to animal `civilian`: a stray remembers whose food it was. Nothing happens on a client: the host hears of it as of his other doings. */
  feedAnimal(civilian: number, held: number, player = this.ports.ownCarIndex()): void {
    const { crowd } = this;
    if (crowd === null || civilian < crowd.poses.count || heldItem(held).use !== "eat") return;
    if (crowd.raiseEvent(EVENT_KIND.handFed, handFedSubject(civilian - crowd.poses.count, player))) this.raiseDeed(crowd, NEWS.fedStray, player, crowd.poses.x[civilian]!, crowd.poses.z[civilian]!);
  }

  /** Animal `civilian` (a resident, or a dog numbered after them), if it is one and is at rest: where, and whether it is a dog. */
  private animalAt(civilian: number, out: { x: number; z: number; dog: boolean }): boolean {
    const { crowd } = this;
    if (crowd === null) return false;
    const poses = animalPoses(crowd, civilian);
    const row = animalRow(crowd, civilian);
    if (row >= poses.count || poses.shown[row] === 0 || poses.speed[row] !== 0) return false;
    const species = poses.look[row]! >>> LOOK.speciesShift;
    out.x = poses.x[row]!;
    out.z = poses.z[row]!;
    out.dog = species === SPECIES.dog;
    return species !== SPECIES.person;
  }

  eventLog(): Float64Array {
    return this.crowd?.eventLog() ?? NO_EVENTS;
  }

  hear(seed: number, hostTime: number, crowdTime: number, events: Float64Array): void {
    // Another host's clock starts elsewhere: read against the last one's, the city would run ahead or behind.
    if (!this.hasHeard || seed !== this.heardKey) this.clock = new ClientCrowdClock();
    this.heardKey = seed;
    this.heardEvents = events;
    this.hasHeard = true;
    this.clock.hear(hostTime, crowdTime, this.ports.now());
    if (this.crowd !== null && this.crowdKey === seed) this.crowd.hear(events);
  }

  /** For a player's report: what the city has car `id` for, as its service's car on every machine, and what the traffic and the police hold it for where they run (solo or the host). */
  holdOf(id: number): { service: string | null; traffic: { lease: string; astray: number; fetched: boolean } | null; police: string | null } {
    const service = this.serviceCars.wears[id] ?? -1;
    return { service: ["bus", "trash truck", "street sweeper", "ice cream truck", "tow truck", "private tow truck"][service] ?? null, traffic: this.traffic?.holdOf(id) ?? null, police: this.law?.patrolModeOf(id) ?? null };
  }

  moment(x: number, z: number): CityMoment | null {
    return this.crowd === null ? null : cityMoment(this.crowd.crowdSeconds, this.crowd.poses, this.law?.copPoses ?? null, this.law?.foot ?? null, x, z);
  }

  packedCity(): Uint8Array<ArrayBuffer> | null {
    if (this.crowd === null || !this.crowdHosted) return null;
    this.serviceCars.tellAgain(this.crowd);
    this.stages.tellAgain(this.crowd);
    this.seatsShotAt.eachNotWell(this.tellShot);
    return this.crowd.packed();
  }

  wantsCity(): boolean {
    return this.ports.isClient() && this.hasHeard && !this.isUp(this.heardKey, true) && this.awaited.ask(this.heardKey);
  }

  forgetCity(): void {
    this.stopCrowd();
    this.awaited.forget();
    // Until he hears of it: a frame before that would start a city from the event log alone, and with one up he asks for none.
    this.hasHeard = false;
  }

  hearCity(city: Uint8Array): void {
    this.awaited.hear(city);
  }

  /** Whether the crowd of key `key` is up, as a guest's of the host's city (`client`) or this machine's own. */
  private isUp(key: number, client: boolean): boolean {
    return this.crowd !== null && this.crowdKey === key && this.crowdHosted !== client;
  }

  /** Car `id` has nobody in it and the player may get into it: host and solo only (the cars are ours). */
  canEnter(id: number): boolean {
    return this.traffic !== null && this.traffic.isEmptyCar(id);
  }

  /**
   * At the authority: whoever sits in `seat` of car `carIndex` (no player) comes out by that seat's door, `how` (`OUT_HOW`): hauled out and up again, gone by herself, or fallen out limp, run down as anyone is (hospital, witnesses, ambulance).
   * She is on the ground there at once, on every machine and for whoever joins (`EVENT_KIND.outOfCar`); from the wheel, her trip is over and the car nobody's. `at`: where she lies already, thrown out by a crash. The resident, -1
   * for nobody or for a driver who is none of the city's (a cop, the bus's): a figure of him is thrown. One who was shot and has slumped falls out limp, whatever was asked.
   */
  putOut(carIndex: number, seat: number, asked: number, at: { x: number; z: number } | null = null): number {
    const how = this.shotSeats.stateOf(carIndex, seat) === SHOT.slumped ? OUT_HOW.fell : asked;
    const { crowd, traffic, ports } = this;
    const car = ports.cars()[carIndex];
    if (crowd === null || traffic === null || car === undefined || (seat === SEAT_DRIVER && ports.driverOf(carIndex) >= 0)) return -1;
    const resident = putOut({ crowd, traffic, bodies: this.bodies, car, occupantAt: (index, at) => this.people.occupantAt(index, at), exitSide: ports.exitSide, driverLook: ports.driverLook, throwFigure: (strike, look) => ports.throwFigure(strike, look, DOWNED_LIFE_SECONDS), eyeX: this.ray.eyeX, eyeZ: this.ray.eyeZ }, carIndex, seat, how, at);
    // Whoever asks in this same step finds the seat free: the rows are read once a step, before anybody is put out.
    if (resident >= 0) this.people.read();
    return resident;
  }

  /** A crash threw the driver of car `carIndex` out of it, from `at`: one of the city's is run down as anyone is, on the host (a guest hears of it), and the dummy that flies is hers on every machine: the ambulance takes it, and no second one is thrown. */
  driverThrown(carIndex: number, at: { x: number; z: number }): void {
    if (this.ports.isClient()) {
      const flying = this.people.lastAtWheel(carIndex);
      if (flying >= 0) this.flewFrom.set(flying, carIndex);
      return;
    }
    const resident = this.people.occupantAt(carIndex, SEAT_DRIVER);
    if (resident < 0) return;
    this.putOut(carIndex, SEAT_DRIVER, OUT_HOW.fell, at);
    this.shared?.threw(resident, this.dummyFrom(carIndex));
  }

  private dummyFrom(carIndex: number): number {
    return this.ports.thrownSlot?.(carIndex, DOWNED_LIFE_SECONDS) ?? -1;
  }

  /** On a guest, the host's record of `resident` lying there: the dummy a crash threw for her out of her car, if one did and it is still about; -1 for none. */
  private flownDummy(resident: number): number {
    const car = this.flewFrom.get(resident);
    this.flewFrom.delete(resident);
    return car === undefined ? -1 : this.dummyFrom(car);
  }

  /** Whether one of the city's sits at the wheel of car `id`, and no player. The host and solo know it; a guest takes a car that stands about for driven unless his host calls it empty. */
  cityDrives(id: number): boolean {
    const car = this.ports.cars()[id];
    if (car === undefined || car.stored || car.driverOut !== null || !this.ports.inOpenWorld() || this.ports.driverOf(id) >= 0) return false;
    return this.traffic === null ? !this.carIsEmpty(id) : this.traffic.owns(id) && !this.carIsEmpty(id);
  }

  /** The seats of car `id` but the driver's that the city's own sit in (bit = seat). */
  cityRiders(id: number): number {
    return this.people.takenMask(id) & ~(1 << SEAT_DRIVER);
  }

  /** What the crew of car `id` says to player `actor` who wants to ride along (`CREW`): the city's vehicles take him, but for an ambulance with somebody in the back and a police car whose cop is after him. */
  crewSays(id: number, actor: number): number {
    const { traffic } = this;
    if (traffic === null || !traffic.isOnDuty(id)) return CREW.none;
    const state = traffic.ambulanceState();
    const hasPatient = traffic.ambulanceBody() === id && (state === AMBULANCE.loading || state === AMBULANCE.leaving);
    const isAfterHim = this.ports.cars()[id]!.style.id === "police" && this.law?.footChaseOf(this.bustScratch, actor) === true;
    return hasPatient || isAfterHim ? CREW.refuses : CREW.takes;
  }

  /** The nerve of the city's driver of car `id`, into `out`: a cop's and a service driver's is a trained one's, and one who was shot and has slumped has none left. */
  driverNerve(id: number, out: Nerve): void {
    const car = this.ports.cars()[id];
    if (this.crowd === null || car === undefined) return;
    if (this.shotSeats.stateOf(id, SEAT_DRIVER) === SHOT.slumped) {
      Object.assign(out, LIMP);
      return;
    }
    nerveOf(this.crowd.state, this.people.occupantAt(id, SEAT_DRIVER), copDriver(car) || this.traffic?.isOnDuty(id) === true, out);
  }

  /** Whether car `id` is one of the city's own out at work, whose crew takes who asks. A guest knows them by what they wear. */
  private isCrewed(id: number): boolean {
    if (this.traffic !== null) return this.traffic.isOnDuty(id);
    return (this.serviceCars.wears[id] ?? -1) >= 0 || id === this.stages.body || this.ports.cars()[id]?.style.id === "police";
  }

  /** What the driver of car `id` says to this machine's player, who has sat down beside him (`threat`: see `companyOf`); null for one the city has no name for. A crew at work goes on with it (`Takeovers.sitsIn`), and says so. */
  companyLine(id: number, threat: boolean): FootHud["said"] {
    const resident = this.people.occupantAt(id, SEAT_DRIVER);
    if (this.crowd === null || resident < 0 || this.shotSeats.stateOf(id, SEAT_DRIVER) === SHOT.slumped) return null;
    const nerve = nerveOf(this.crowd.state, resident, false, { aggression: 0, neuroticism: 0, thrill: 0, strength: 0 });
    const company = !threat && this.isCrewed(id) ? COMPANY.drivesOn : companyOf(nerve, threat);
    return { name: residentFirstName(this.crowd.state, resident), line: COMPANY_LINE[company]! };
  }

  /** The city's driver of car `id` drives in `manner` (`MANNER`) for the next `seconds`. */
  behaveDriver(id: number, manner: number, seconds: number): void {
    this.traffic?.behave(id, manner, seconds);
  }

  /** Whether player `actor` did harm lately, by this machine's own word at the authority. */
  harmedBy(actor: number): boolean {
    return this.players?.didHarm(actor, this.crowdTime(), false, null) === true;
  }

  /** Host: what guest `actor` on foot does that the law asks after, as his machine last sent it, into `out`. */
  playerDoes(actor: number, out: FootDoes): void {
    this.players?.doesOf(actor, out);
    out.armed = gunAt(this.playerHolds(actor)) !== null;
  }

  /** The gun, or whatever else, in player `actor`'s hands by his record (`HELD`). */
  playerHolds(actor: number): number {
    return this.players?.armsWeapon[actor] ?? HELD.none;
  }

  /** Host: resident `resident` goes for whoever stands at (x, z), if she is on her feet within `reach` m of him. */
  goFor(resident: number, x: number, z: number, reach: number): void {
    const { crowd } = this;
    // The city can have been made again since she was hauled out: then her number is somebody else's.
    if (crowd === null || resident < 0 || !isOutOfCar(crowd.state, resident, this.crowdTime()) || crowd.poses.shown[resident] === 0 || hypot2(crowd.poses.x[resident]! - x, crowd.poses.z[resident]! - z) > reach) return;
    crowd.goFor(resident, x, z, this.crowdTime());
  }

  /** What this machine's player was arrested for (`OpenWorldLaw.arrestedFor`). */
  arrestedFor(): string {
    return this.law?.arrestedFor() ?? "";
  }

  /** Whether this machine's player can climb out of the crashed police car he sits in, arrested (`OpenWorldLaw.canBreakOut`). */
  canBreakOut(): boolean {
    return this.law?.canBreakOut() === true;
  }

  /** Host: player `actor` does so. */
  breakOut(actor: number): void {
    this.law?.breakOut(actor);
  }

  /** Host and solo: player `actor` was just set down (seated as he joined, a reset, a new car, out of the station): the police let small things of his pass for a while. */
  giveGrace(actor: number): void {
    this.grace.give(actor);
  }

  /** The graces run while their players move about, not in a cell; the one from golf balls runs by the clock. */
  private spendGrace(dt: number): void {
    this.grace.pass(dt);
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (!this.grace.has(actor) || (actor === this.ports.ownActor() ? (this.station?.own ?? -1) >= 0 : this.players?.doing[actor] === DOING.cell)) continue;
      const afoot = this.ports.actorPlace(actor, _onlooker);
      const car = afoot ? undefined : this.ports.cars()[this.ports.seatTable().carOf(actor)];
      this.grace.spend(actor, afoot ? hypot2(_onlooker.velocityX, _onlooker.velocityZ) : car === undefined ? 0 : hypot2(car.velocity.x, car.velocity.z), dt);
    }
  }

  /** Player `actor` did something at (x, z) that people will talk about (`NEWS`). */
  private raiseDeed(crowd: CivilianCrowd, news: number, actor: number, x: number, z: number): void {
    crowd.raiseNews(news, playerOwner(actor), placeOfDeed(crowd.state, x, z));
  }

  /** Player `actor` hurt somebody at (x, z): people speak of it, and of a spree as one thing. */
  private noteHarm(crowd: CivilianCrowd, actor: number, x: number, z: number): void {
    if (this.players?.harm(actor, crowd.crowdSeconds) === true) this.raiseDeed(crowd, NEWS.hurtSomebody, actor, x, z);
  }

  /** Host: car `car` knocked over the pole at (x, z), and people speak of who was at its wheel. */
  poleFell(car: number, x: number, z: number): void {
    const crowd = this.crowd;
    if (crowd === null) return;
    const actor = this.ports.driverOf(car);
    crowd.raiseNews(NEWS.cutPower, actor >= 0 ? playerOwner(actor) : (this.traffic?.residentOf(car) ?? NOBODY), placeOfDeed(crowd.state, x, z));
  }

  /** Host: the law hears that player `actor` sat down in `seat` of car `car`, which was not his to take: it looks for the car he drives off in, or for him who sat down beside a cop. */
  carCrime(actor: number, car: number, seat: number): void {
    const body = this.ports.cars()[car];
    if (seat === SEAT_DRIVER) {
      this.law?.carTaken(car, this.crowdTime(), actor);
      if (this.crowd !== null && body !== undefined) this.raiseDeed(this.crowd, NEWS.stoleCar, actor, body.group.position.x, body.group.position.z);
    } else this.law?.satByCop(this.crowdTime(), actor);
  }

  copSees(x: number, z: number): boolean {
    return this.law?.sees(x, z) === true;
  }

  /** A car nobody uses, for a player at (x, z) whose own cars others drive (`OpenWorldTraffic.spareCar`; `kept`: one some player last drove); -1 for none. Host and solo only. */
  spareCar(x: number, z: number, kept: (id: number) => boolean): number {
    return this.traffic?.spareCar(x, z, kept) ?? -1;
  }

  /** The player got into car `id` on foot: it leaves the traffic's pool for good. */
  adopt(id: number): void {
    this.traffic?.takeCar(id);
  }

  /** Car `id` has nobody in it, so no driver is drawn: the host and solo know it (`isEmptyCar`); a guest has it from his host's snapshots, and nobody he hears of sits in it. */
  carIsEmpty(id: number): boolean {
    if (this.traffic !== null) return this.traffic.isEmptyCar(id) || this.law?.isLeftByCop(id) === true;
    return this.emptyHeard[id] === 1 && this.ports.traffic?.seated(id) === false;
  }

  /** Guest: the host's newest snapshot says whether nobody is in car `id`. */
  hearCarEmpty(id: number, empty: boolean): void {
    this.emptyHeard[id] = empty ? 1 : 0;
  }

  /** Where the ambulance's call is (`AMBULANCE`): the traffic's on the host and solo, the host's as heard on a client. */
  ambulanceState(): number {
    return this.traffic?.ambulanceState() ?? this.stages.state;
  }

  /** The engine's index of the ambulance's car, -1 while none is out. */
  ambulanceCar(): number {
    return this.traffic?.ambulanceCar() ?? this.stages.car;
  }

  /** The Auto camera is up: it follows the open world's events and its bubble is the followed subject's. */
  get autoOn(): boolean {
    return this.autoWanted;
  }

  /** Auto is up because the player sent the camera off (`callAuto`, `watchPerson`), not as a view of his car: he may stand in the street himself meanwhile. */
  get watching(): boolean {
    return this.autoWanted && this.called;
  }

  /** The car the Auto camera follows, -1 while it follows none. */
  get autoCar(): number {
    const subject = this.auto?.subject;
    return subject?.kind === SUBJECT.driver ? subject.id : -1;
  }

  isSomebodyNear(x: number, z: number, within: number): boolean {
    return this.auto?.isSomebodyNear(x, z, within) ?? false;
  }

  setAuto(on: boolean): void {
    if (on === this.autoWanted) return;
    this.called = false;
    if (on) this.auto?.begin();
    else this.text = null;
    this.autoWanted = on;
  }

  /** The Auto camera frames its subject in `camera`; false where it is off or has none (the regular camera keeps the view). */
  aimAuto(camera: THREE.PerspectiveCamera, sight: Sight, wallDt: number, orbit: AutoOrbit): boolean {
    if (!this.autoWanted || this.auto === null) return false;
    // On whoever it follows as she will be drawn, or a runner judders against the view that follows her.
    const people = this.crowd?.poses ?? null;
    const cops = this.law?.copPoses ?? null;
    const share = this.ports.isClient() ? 1 : this.ports.stepShare();
    if (people !== null) this.showPeople(people, share);
    if (cops !== null) this.copsBetween?.show(cops, share);
    const isAimed = this.auto.aim(camera, sight, wallDt, orbit);
    if (people !== null) this.crowdBetween?.giveBack(people);
    if (cops !== null) this.copsBetween?.giveBack(cops);
    return isAimed;
  }

  /** The camera goes off to what is most worth a look in town, a room's other players among it; it stays with him when nobody is out. */
  callAuto(): void {
    this.setAuto(true);
    this.called = true;
    this.auto?.withPeers();
    this.auto?.step(0);
    if (this.auto === null || this.auto.subject === null) this.setAuto(false);
  }

  /** Q/E with Auto up: the camera goes to the next or the previous person, foot cop or driver (whoever has most of the stat picked in the society panel first) and stays a while. False when there is nobody to go to. */
  cycleAuto(dir: 1 | -1): boolean {
    return this.autoWanted && this.auto !== null && this.auto.cycle(dir, this.ray.eyeX, this.ray.eyeZ, this.thoughts.levelOf);
  }

  /** A name clicked in the panels: the camera goes to resident `resident` and stays with her, making no cuts; false when she is no more. */
  watchPerson(resident: number): boolean {
    if (this.auto === null || this.crowd === null || !hasMind(this.crowd.state, resident)) return false;
    this.setAuto(true);
    this.called = true;
    this.auto.watch(resident);
    return true;
  }

  /** What the look-at panel shows, null when the eye rests on nothing. */
  lookAt(): LookText | null {
    return this.text;
  }

  /**
   * The pursuit strip for the player's car `carIndex` while patrol cars chase it: how many, and the bust hold they have run (the race's own rule). The same object while its figures read the same (the strip's
   * tenth of a second and hundredth of a hold), so the HUD sees no change; null while none chases it.
   */
  bustOf(carIndex: number): ChaseHud | null {
    if (this.law === null || !(this.law.chaseOf(carIndex, this.bustScratch) || this.law.footChaseOf(this.bustScratch))) {
      this.bust = null;
      return null;
    }
    const next = this.bustScratch;
    const kept = this.bust;
    const left = Math.round(next.left * BUST_LEFT_STEPS) / BUST_LEFT_STEPS;
    const hold = Math.round(next.hold * BUST_HOLD_STEPS) / BUST_HOLD_STEPS;
    const hide = Math.ceil(next.hide ?? 0);
    if (kept !== null && kept.cops === next.cops && kept.left === left && kept.hold === hold && kept.step === next.step && kept.hide === hide && kept.why === next.why) return kept;
    this.bust = { cops: next.cops, hold, left, step: next.step, hide, why: next.why };
    return this.bust;
  }

  /** `people` as they are drawn `share` of the way through the last step, until `giveBack`: whoever is drawn for her body stands where it is now, for it moves by the frame. */
  private showPeople(people: CrowdPoses, share: number): void {
    if (this.crowdBetween === null) return;
    this.crowdBetween.show(people, share);
    this.bodies?.standOnBodies(people);
  }

  /** Before a step: where everybody, the foot cops and the medics stand, for the frames drawn between it and the next. */
  private keepBetween(crowd: CivilianCrowd): void {
    this.crowdBetween ??= new CrowdBetween(crowd.poses);
    this.crowdBetween.keep(crowd.poses);
    if (this.medics !== null) {
      this.medicsBetween ??= new CrowdBetween(this.medics.poses);
      this.medicsBetween.keep(this.medics.poses);
    }
    if (this.law === null) return;
    this.copsBetween ??= new CrowdBetween(this.law.copPoses);
    this.copsBetween.keep(this.law.copPoses);
  }

  /** A sim step of `dt` s: the host's and the solo player's crowd takes it. */
  step(dt: number): void {
    // The crowd of a scene just left lives until the next `frame` drops it: a step in between would grow its traffic's cars back into the new scene's field.
    // A city a guest keeps on leaving is not his to step before `frame` has taken it over: its clock is the host's until then.
    if (this.crowd === null || this.ports.isClient() || !this.crowdHosted || !this.ports.inOpenWorld()) return;
    this.seconds += dt;
    this.spendGrace(dt);
    // Between her two honks her truck may be gone: the log takes no car -1.
    const herTruck = this.traffic?.repo?.carIndex ?? -1;
    if (this.playersTows?.honks(dt) === true && herTruck >= 0) this.crowd.raiseEvent(EVENT_KIND.horn, herTruck);
    this.feedWalkers(this.crowd);
    this.keepBetween(this.crowd);
    this.tellPoles(this.crowd);
    this.crowd.step(this.seconds, this.ports.cars(), true);
    this.savedSpot?.settle(this.crowd.poses);
    // The strikes first: a civilian the crowd has just hidden (run down) still has her body, which takes the blow.
    this.throwStruck(this.crowd);
    this.stepBodies(this.crowd, dt);
    if (this.bodies !== null) this.law?.keepOn(this.bodies);
    this.players?.step(this.ports.cars(), this.ports.ownCarIndex(), this.seconds, this.ports.now(), this.bodies);
    this.landWalkerStrike(this.crowd, dt);
    this.fights?.step(this.crowd);
    this.law?.throwTakedowns();
    this.releaseGotUp();
    this.party?.step(tickAt(this.seconds), this.traffic);
    if (this.traffic !== null && this.feed !== null) {
      fillCommuterFeed(this.crowd.state, tickAt(this.seconds), this.feed.legs, this.feed.parked);
      this.people.read();
      this.doors?.step(this.crowd.poses);
      this.serviceCars.disown(this.crowd);
      this.serviceCars.strip(this.crowd, this.ports.cars());
      this.traffic.step(this.seconds, dt);
      this.garageDoor.step(this.ports.cars()[this.serviceCars.carOf[TOW_CAR]!], this.ports.cars(), dt);
      this.sweeper.step(this.sweeperCar(), this.ports.cars(), this.crowd.walkers, dt);
      this.people.note(this.traffic);
      this.shotSeats.step(this.seconds, dt);
      this.people.letOut(this.traffic, this.ports.cars(), dt, this.leaves);
      if (this.traffic.ambulanceScene(this.sceneScratch)) this.ambulanceCrew?.step(this.traffic.ambulanceState(), this.ports.cars(), this.traffic.ambulanceCar(), this.traffic.ambulanceVictim(), this.sceneScratch.x, this.sceneScratch.z, this.knockY[this.traffic.ambulanceVictim()] ?? 0, dt);
      else this.ambulanceCrew?.step(AMBULANCE.idle, this.ports.cars(), -1, -1, 0, 0, 0, dt);
      this.stages.note(this.crowd, this.traffic.ambulanceState(), this.traffic.ambulanceCar(), this.traffic.ambulanceBody());
    }
    this.placeMedics(this.crowd, dt);
  }

  /** The medics, the rubbish truck's man and the officer at the cells, where they are after `dt` s more. */
  private placeMedics(crowd: CivilianCrowd, dt: number): void {
    const { medics } = this;
    if (medics === null) return;
    if (this.traffic?.ambulanceScene(this.sceneScratch) === true) medics.setScene(this.sceneScratch.x, this.sceneScratch.z, this.knockY[this.traffic.ambulanceVictim()] ?? 0);
    medics.isCold = dressesForCold(crowd.state, tickAt(crowd.crowdSeconds));
    medics.crew = this.serviceCars.collector(crowd, this.ports.cars());
    medics.officer = this.cellOfficer.step(this.station?.cells ?? NO_CELLS, this.station?.attended ?? -1, dt);
    medics.place(this.ambulanceState(), dt);
  }

  /** The city is left: its weather goes with it. */
  stopWeather(): void {
    this.weather.stop();
  }

  /**
   * A frame: the crowd is made, rebuilt on a new seed or dropped as the course comes and goes; a client steps it by the host's clock; the crowd is drawn and the look-at text kept up.
   * While time runs fast most frames are not `isDrawn` and leave out what only the picture reads; a drawn one moves that on by `cityDt`, the city's time since the last, and the viewer's own by `eyeDt`.
   */
  frame(wallDt: number, isDrawn = true, cityDt = wallDt, eyeDt = wallDt): void {
    if (this.map === null || !this.ports.inOpenWorld()) {
      this.culling.stop(this.ports.cars());
      this.dropFacades();
      this.dropDay();
      this.weather.stop();
      this.stop();
      this.setAuto(false);
      // Back in the open world he hears of the host's city anew, and asks for it as it stands then.
      this.hasHeard = false;
      this.awaited.forget();
      return;
    }
    this.culling.frame(this.ports.cars(), wallDt);
    this.facades ??= this.ports.makeFacades(this.map);
    if (this.interiors === null && this.ports.makeInteriors !== undefined) this.interiors = this.ports.makeInteriors(this.map);
    this.ports.eye(this.ray);
    if (this.crowd !== null) this.frameDark(this.crowd);
    if (this.crowd !== null && this.closedPlaces !== null) {
      fillClosedPlaces(this.crowd.state, tickAt(this.crowd.crowdSeconds), this.closedPlaces);
      for (let place = 0; place < this.closedPlaces.length; place++) {
        const isDark = this.darkPlaces[place] === 1;
        if (isDark && shutsInTheDark(this.map.places[place]!.kind)) this.closedPlaces[place] = 1;
        this.unlitPlaces[place] = isDark ? 1 : this.closedPlaces[place]!;
      }
    }
    if (this.crowd !== null && this.tvs?.update(this.crowd.state, tickAt(this.crowd.crowdSeconds), this.crowd.poses.atWheel) === true) this.homeLights?.show(this.tvs.channels);
    if (this.interiors !== null) {
      this.openers.sounds = this.ports.sounds;
      this.openers.poses = this.crowd?.poses ?? null;
      this.openers.seconds = this.crowd?.crowdSeconds ?? 0;
      this.openers.closed = this.crowd === null ? null : this.closedPlaces;
      this.clubNow.eyeY = this.ray.eyeY;
      this.clubNow.played = this.crowd !== null && this.music?.isPlaying(this.crowd.state, this.crowd.crowdSeconds) === true;
      this.openers.channels = this.crowd === null ? null : this.tvs?.channels;
      this.openers.unlit = this.crowd === null ? null : this.unlitPlaces;
      const afoot = this.ports.foot(this.foot);
      const up = afoot ? (this.foot.y ?? 0) : 0;
      this.openers.high = up > OFF_THE_STREET || this.players?.anyAbove(OFF_THE_STREET) === true;
      this.openers.walker = afoot && !this.isOverStreet(this.foot.x, up, this.foot.z) ? this.foot : null;
      if (this.station !== null && this.crowd !== null) {
        this.station.frame(this.crowd.state, this.crowd.crowdSeconds, afoot ? this.foot : null, this.players);
        this.openers.cells = this.station.open;
      }
      this.pinned.count = this.bodies?.hookedSpots(this.pinned.x, this.pinned.z) ?? 0;
      if (isDrawn) this.interiors.update(this.ray.eyeX, this.ray.eyeZ, cityDt, this.sight, this.openers);
    }
    const client = this.ports.isClient();
    if (client && !this.hasHeard) return;
    if (!client) {
      this.hasHeard = false;
      this.awaited.forget();
      if (this.crowd !== null && !this.crowdHosted) this.takeOver(this.map, this.crowd);
    }
    const key = client ? this.heardKey : this.hostKey();
    const isUp = this.isUp(key, client);
    if (client && !isUp && this.awaited.isWaiting(wallDt)) {
      // His own city, or the last host's: not a frame of it once he has heard of this one.
      this.stopCrowd();
      return;
    }
    const city = client ? this.awaited.take() : null;
    if (!isUp || city !== null) this.start(this.map, key, client, city);
    const crowd = this.crowd!;
    if (client) {
      const seconds = Math.max(this.cityFrom, this.clock.crowdSeconds(this.ports.now(), INTERP_DELAY));
      // What he would see on the way is the city's past: nobody is placed until he is there.
      if (!crowd.catchUp(seconds)) return;
      this.feedWalkers(crowd);
      crowd.step(seconds, this.ports.cars(), false);
      this.savedSpot?.settle(crowd.poses);
      this.people.read();
      this.players?.clearRows();
      this.seenFrame = this.shared !== null && this.shared.fresh(this.ports.now()) ? this.shared.frame : null;
      this.medics!.heard = this.seenFrame !== null;
      if (this.seenFrame !== null) this.shared!.poseRows(this.seenFrame, BODY_KIND.medic, this.medics!.poses, true, crowd.crowdSeconds, wallDt);
      this.shared?.bodyRecords(this.seenFrame, EVERY_KIND, this.ports.ownCarIndex(), crowd.crowdSeconds, this.ray.eyeX, this.ray.eyeZ);
      this.players?.obey(this.seenFrame, this.ports.ownCarIndex(), crowd.crowdSeconds, this.ports);
      this.throwStruck(crowd);
      this.stepBodies(crowd, wallDt);
      this.law?.throwTakedowns();
      this.hearAmbulance(crowd);
      this.law?.hearRides();
      this.clientDoors.frame(crowd.poses, this.law?.copPoses ?? null, this.ports.cars(), wallDt);
      this.garageDoor.step(this.ports.cars()[this.serviceCars.carOf[TOW_CAR]!], this.ports.cars(), wallDt);
      this.sweeper.step(this.sweeperCar(), this.ports.cars(), crowd.walkers, wallDt);
    }
    if (!client && this.players !== null && this.shared !== null) {
      this.players.clearRows();
      clearBodyFrame(this.local);
      this.local.crowdTime = crowd.crowdSeconds;
      this.players.writeRecords(this.local, this.ports.ownCarIndex(), this.ports.footAnchor(this.ownMotion) ? this.ownMotion : null, crowd.crowdSeconds, this.bodies);
      this.shared.bodyRecords(this.local, 1 << BODY_KIND.player, this.ports.ownCarIndex(), crowd.crowdSeconds, this.ray.eyeX, this.ray.eyeZ);
      this.seenFrame = this.local;
    }
    this.players?.readArms(this.seenFrame, this.ports.ownCarIndex(), crowd.crowdSeconds);
    this.doings?.frame(wallDt);
    this.ports.eye(this.ray);
    if (isDrawn) this.drawPeople(this.map, crowd, client, cityDt, eyeDt);
    this.headstones?.update(crowd.state, tickAt(crowd.crowdSeconds));
    this.serviceCars.hear(crowd.eventLog());
    this.seatsShotAt.hear(crowd.eventLog(), crowd.crowdSeconds);
    this.carHorns.hear(crowd.eventLog(), crowd.crowdSeconds, this.honk);
    this.repoWords?.frame(crowd.eventLog(), crowd.crowdSeconds, crowd.state, ritaOf(crowd.state), this.ports.cars(), this.ray.eyeX, this.ray.eyeZ, this.keeperAt);
    this.serviceCars.watchBus(crowd, this.ports.cars());
    this.serviceCars.watchIceCream(crowd, this.ports.cars());
    this.people.sellsIn = this.serviceCars.carOf[SERVICE.iceCream]!;
    this.people.sellsAt = this.serviceCars.iceCreamDriver;
    this.serviceArt?.update(this.ports.cars(), this.serviceCars.bodies, this.ray.eyeX, this.ray.eyeZ, this.garageDoor.open, crowd.crowdSeconds, this.traffic?.ambulanceBody() ?? this.stages.body, this.ambulanceState() === AMBULANCE.loading);
    this.sweeper.drawLitter(this.sweeperCar(), crowd.state.litter, crowd.walkers, wallDt, this.isGone, this.slideLitter, this.sweepUp);
    this.ports.garageDoor?.(this.garageDoor.open);
    if (client) this.placeMedics(crowd, wallDt);
    if (this.medics !== null && isDrawn) {
      if (!client) this.medicsBetween?.show(this.medics.poses, this.ports.stepShare());
      this.medics.frame(this.ray.eyeX, this.ray.eyeZ, this.sight, cityDt, this.bodies?.heldOf[BODY_KIND.medic] ?? null);
      this.medicsBetween?.giveBack(this.medics.poses);
    }
    this.lights?.update(crowd.crowdSeconds);
    this.frameDay(crowd);
    this.weather.frame(crowd, client ? null : this.weatherSetting, wallDt);
    if (!isDrawn) return;
    this.lookAcc += eyeDt;
    // The Auto camera's shots last as long for the viewer as ever.
    const cut = this.autoWanted && this.auto !== null && this.auto.step(eyeDt);
    if (cut || this.lookAcc >= 1 / LOOK_HZ) {
      this.lookAcc = 0;
      this.text = this.keepIfSame(this.autoWanted && this.auto !== null ? this.auto.text() : this.lookText(crowd));
    }
    this.thoughts.frame(this.ray.eyeX, this.ray.eyeZ, eyeDt);
    this.golf!.frame(crowd);
    this.golfArt?.update(this.golf!, this.ray.eyeX, this.ray.eyeY, this.ray.eyeZ);
  }

  /** The signs, and everybody out of doors but the medics, as drawn after `cityDt` s more. */
  private drawPeople(map: OpenWorldMap, crowd: CivilianCrowd, client: boolean, cityDt: number, eyeDt: number): void {
    this.frameSigns(map);
    if (!client) this.showPeople(crowd.poses, this.ports.stepShare());
    this.gaze?.frame(crowd.poses, this.ray.eyeX, this.ray.eyeZ, cityDt, this.bodies);
    if (!this.mindsAuto && this.mindsSetting === null) this.mindsAuto = this.ports.mindsAuto?.() === true;
    this.minds?.frame(crowd, this.gaze?.gaze ?? null, this.ray, this.mindsSetting ?? this.mindsAuto, !this.ports.isClient(), eyeDt);
    this.art!.update(crowd.poses, this.ray.eyeX, this.ray.eyeZ, this.sight, cityDt, this.bodies?.drawn ?? null);
    if (this.players !== null && this.playersArt !== null) this.standInOwn(this.players, this.playersArt);
    this.players?.refreshLooks(this.ports);
    this.playersArt?.update(this.players!.poses, this.ray.eyeX, this.ray.eyeZ, this.sight, cityDt);
    this.animals?.update(crowd.poses, this.ray.eyeX, this.ray.eyeZ, this.sight, cityDt, crowd.dogs, this.bodies?.drawn ?? null);
    this.life?.update(crowd.poses, this.bodies?.held ?? null, crowd.state, tickAt(crowd.crowdSeconds), this.ray.eyeX, this.ray.eyeZ, cityDt);
    this.crowdBetween?.giveBack(crowd.poses);
    if (this.law === null) return;
    if (!client) this.copsBetween?.show(this.law.copPoses, this.ports.stepShare());
    this.law.frame(this.ray.eyeX, this.ray.eyeZ, this.sight, cityDt, this.bodies?.heldOf[BODY_KIND.cop] ?? null);
    this.copsBetween?.giveBack(this.law.copPoses);
  }

  /** The civilian the Auto camera follows, else the one the look panel is about, else the dog the eye rests on; -1 for none. */
  private aimedPerson(): number {
    const subject = this.autoWanted ? this.auto?.subject : null;
    if (subject) return subject.kind === SUBJECT.civilian ? subject.id : -1;
    const person = this.minds?.shown.index ?? -1;
    const poses = this.crowd?.poses;
    if (person >= 0 || poses === undefined) return person;
    const { index, along } = chestMet(poses, poses.bodies, null, this.ray, LOOK_RADIUS, LOOK_REACH, this.lookMet);
    return index >= poses.count && this.sees(poses.x[index]!, poses.z[index]!, along) ? index : -1;
  }

  /** The foot cop the Auto camera follows, else the one the eye rests on; -1 for none. */
  private aimedCop(): number {
    if (this.law === null) return -1;
    const subject = this.autoWanted ? this.auto?.subject : null;
    if (subject) return subject.kind === SUBJECT.cop ? subject.id : -1;
    const { copPoses } = this.law;
    const { index, along } = this.law.copMet(this.ray, LOOK_RADIUS, LOOK_REACH, this.lookMet);
    return index >= 0 && this.sees(copPoses.x[index]!, copPoses.z[index]!, along) ? index : -1;
  }

  /** Whether no building stands between the eye and somebody at (x, z), `along` m down its ray. */
  private sees(x: number, z: number, along: number): boolean {
    const wall = placeMet(this.map!, this.ray, LOOK_REACH, this.lookWall);
    return along <= wall.along || insidePlace(this.map!, wall.index, x, z);
  }

  private standInOwn(players: OpenWorldPlayers, art: CrowdArt): void {
    const figure = this.ports.ownFigure();
    const own = this.ports.ownCarIndex();
    art.steady = figure === null ? -1 : own;
    if (figure !== null && own >= 0) players.standIn(own, figure);
  }

  /** What the eye rests on: the car its ray enters, unless a civilian or a building is nearer along it; a person's text ends with what she looks at and what she thinks. */
  private lookText(crowd: CivilianCrowd): LookText | null {
    const tick = tickAt(crowd.crowdSeconds);
    const car = this.carLook.met(this.ray, LOOK_REACH, this.carMet);
    const seen = lookAtOf(crowd.state, crowd.poses, tick, this.ray, car.along, this.minds?.shown ?? null);
    if (seen !== null) {
      const gazed = this.gaze === null || this.map === null ? seen : this.gaze.describe(seen, crowd.poses, this.map, this.ray);
      return this.minds === null ? gazed : this.minds.describe(gazed);
    }
    return car.index >= 0 ? this.carLook.text(car.index, crowd.state, tick) : null;
  }

  /** The crowd, its drawing, its worker and the signage are gone, and the interiors with them. */
  stop(): void {
    this.stopCrowd();
    this.signs?.dispose();
    this.signs = null;
    this.feedSigns?.dispose();
    this.feedSigns = null;
    this.interiors?.dispose();
    this.interiors = null;
  }

  private stopCrowd(): void {
    this.dropHomeLights();
    if (this.crowd === null) return;
    if (this.darkBlocks.includes(1)) {
      this.darkBlocks.fill(0);
      this.ports.darken?.(this.isDarkAt);
    }
    this.crowdBetween = null;
    this.copsBetween = null;
    this.medicsBetween = null;
    this.unhook?.();
    this.bodies?.dispose();
    this.bodies = null;
    this.shared = null;
    this.gaze = null;
    this.minds?.dispose();
    this.minds = null;
    this.stopTraffic();
    this.art?.dispose();
    this.playersArt?.dispose();
    this.playersArt = null;
    this.animals?.dispose();
    this.life?.dispose();
    this.golfArt?.dispose();
    this.golfArt = null;
    this.golf = null;
    this.law?.dispose();
    this.medics?.dispose();
    this.serviceArt?.dispose();
    this.serviceArt = null;
    this.clientDoors.release(this.ports.cars());
    this.crowd.dispose();
    this.thoughts.clear();
    this.unhook = null;
    this.art = null;
    this.players = null;
    this.doings = null;
    this.downed = null;
    this.ownPet = -1;
    this.animals = null;
    this.life = null;
    this.headstones = null;
    this.law = null;
    this.works = null;
    this.party = null;
    this.savedSpot = null;
    this.medics = null;
    this.ambulanceCrew = null;
    this.openers.others = [];
    this.auto = null;
    this.fights = null;
    this.crowd = null;
    this.people.stop();
    this.flewFrom.clear();
    this.text = null;
    this.bust = null;
  }

  /** Whether somebody whose torso is at (x, y, z) is up over the street, on a roof, a ladder or a landing (not on the upper floor of a room): nobody down there steps round him or brakes for him. */
  private readonly isOverStreet = (x: number, y: number, z: number): boolean => y > OFF_THE_STREET && !underARoof(this.map?.roofs ?? [], x, y, z);

  /** The player on foot is a body the crowd makes room round and can shove, as the ragdoll world's step has him: the same for every frame rate. */
  private feedWalkers(crowd: CivilianCrowd): void {
    crowd.walkers.clear();
    if (this.ports.foot(this.foot) && !this.isOverStreet(this.foot.x, this.foot.y ?? 0, this.foot.z)) crowd.walkers.add(this.foot.x, this.foot.z, this.foot.velocityX, this.foot.velocityZ, this.ports.ownCarIndex());
    this.law?.feedCops(crowd.walkers);
    this.players?.feed(this.seenFrame, crowd.walkers, this.ports.ownCarIndex(), crowd.crowdSeconds, this.isOverStreet);
    this.medics?.feed(crowd.walkers);
    this.savedSpot?.feed(crowd.walkers);
  }

  /** Host: where each player is, on foot or at the wheel, into `x` and `z`; how many, 0 while the police are after one of them (`StreetFights`). */
  private onlookers(x: Float64Array, z: Float64Array): number {
    const { ports, law } = this;
    let count = 0;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (!ports.actorPlace(actor, _onlooker)) continue;
      if (law?.footChaseOf(this.bustScratch, actor) === true) return 0;
      x[count] = _onlooker.x;
      z[count++] = _onlooker.z;
    }
    const cars = ports.cars();
    for (let index = 0; index < cars.length; index++) {
      const driver = ports.driverOf(index);
      if (driver < 0 || ports.actorPlace(driver, _onlooker)) continue;
      if (law?.chaseOf(index, this.bustScratch) === true) return 0;
      const { position } = cars[index]!.group;
      x[count] = position.x;
      z[count++] = position.z;
    }
    return count;
  }

  /** `civilian` fell at (x, z), felled by whoever ran into her, in pool slot `runner` (-1: nobody): whether that was a player no cop saw at it, for others there to tell the police of. */
  private isForWitnesses(crowd: CivilianCrowd, civilian: number, x: number, z: number, runner: number): boolean {
    const { law, bodies } = this;
    if (runner < 0 || law === null || bodies === null || !crowd.isGrownUp(civilian)) return false;
    const person = bodies.personOfSlot(runner);
    const people = crowd.poses.bodies;
    if (person >= 0 && kindOf(person, people) !== BODY_KIND.player) return false;
    // This machine's own player has no body among them: his walker is the pool's.
    return law.knockedOver(x, z, this.seconds, person < 0 ? this.ports.ownActor() : idOf(person, people));
  }

  /** A civilian the player shoved and who turned on him lands a swing while he is in reach: the walker's knockdown. The host's own walker only: a client's player is in none of the host's fights. */
  private landWalkerStrike(crowd: CivilianCrowd, dt: number): void {
    const { walkers } = crowd;
    // The first of them is this player only while he is in reach of the street: else it is a cop or a medic.
    if (walkers.count === 0 || walkers.shoves[0] === 0 || !findWalkerStrike(crowd.state, this.seconds - dt, this.seconds, walkers.x[0]!, walkers.z[0]!, this.walkerStrike)) return;
    if (this.seconds - this.walkerBlowAt > 4) this.walkerBlows = 0;
    this.walkerBlowAt = this.seconds;
    this.walkerBlows++;
    if (this.walkerBlows >= 3) {
      this.walkerBlows = 0;
      this.ports.strikeWalker(this.walkerStrike.dirX, this.walkerStrike.dirZ);
    } else this.ports.staggerWalker(this.walkerStrike.dirX, this.walkerStrike.dirZ);
  }

  /** Actor `actor`'s blow `struck` lands from (x, z), his feet at `feet` m, going (dirX, dirZ) and up `rise` m a level metre, at the authority: the first of a foot cop, a civilian's body, a drawn civilian, another player, a knockable prop within reach and arc takes it, no farther off than the car, the wall or the post it would land on, which takes it if nobody does. Whether his swing stops at something hard. */
  punch(actor: number, x: number, feet: number, z: number, dirX: number, dirZ: number, struck = FIST, rise = 0): boolean {
    const crowd = this.crowd;
    if (crowd === null || this.map === null || this.ports.isClient()) return false;
    const fist = this.aimFist(x, feet, z, dirX, dirZ, rise);
    const meets = this.touch(actor, fist, struck.reach);
    if (meets === TOUCH.bars) return this.touchAlong <= struck.reach - LEAN && this.strikeThing(actor, meets, fist, struck);
    const blow = this.blowInReach;
    Object.assign(blow, struck);
    const level = this.touchAlong / Math.sqrt(1 + rise * rise);
    const isBarred = meets === TOUCH.car || meets === TOUCH.solid || meets === TOUCH.wall;
    blow.reach = Math.min(struck.reach, isBarred ? level : this.wallMet.along);
    const landsOn = isBarred || meets === TOUCH.ground ? this.touchAlong <= struck.reach - LEAN : false;
    const spared = struck === FIST ? null : this.isChild;
    if (spared !== null) crowd.scareChildren(x, feet, z, dirX, dirZ, blow.reach);
    if (this.law?.punchCop(x, feet, z, dirX, dirZ, this.seconds, actor, blow) === true) {
      this.bodies?.punch(x, feet, z, dirX, dirZ, blow, null, true);
      return false;
    }
    let c = this.bodies?.punch(x, feet, z, dirX, dirZ, blow, spared) ?? -1;
    if (c < 0) {
      c = crowd.punchTarget(x, feet, z, dirX, dirZ, this.bodies?.held ?? null, blow.reach, spared);
      if (c >= 0) this.bodies?.flinch(crowd.poses, c, dirX, dirZ, blow.speed);
    }
    if (c < 0 && this.blows.punch(actor, x, feet, z, dirX, dirZ, this.seconds, blow)) return false;
    if (c < 0) {
      // What stands loose to one side of him is in the blow's way too, but not when it lands on a car.
      if (!(landsOn && meets === TOUCH.car) && this.ports.punchProp(x, feet, z, dirX, dirZ, blow)) return true;
      return landsOn && this.strikeThing(actor, meets, fist, struck);
    }
    crowd.punched(c, x, z, this.seconds);
    if (this.seconds - this.punchedAt[c]! > PLAYER_KO_WINDOW) this.punches[c] = 0;
    this.punchedAt[c] = this.seconds;
    this.punches[c]! += blow.weight;
    const knockedOut = this.punches[c]! >= PLAYER_KO_BLOWS;
    if (knockedOut) {
      this.punches[c] = 0;
      crowd.knockOut(c, this.seconds, dirX, dirZ);
      this.noteHarm(crowd, actor, x, z);
    }
    this.law?.playerStruck(this.seconds, knockedOut, actor);
    return false;
  }

  /** A guest's own blow as `punch` takes it: he hears what he strikes and his swing stops there (true); what becomes of it is the host's word. */
  feelBlow(actor: number, x: number, feet: number, z: number, dirX: number, dirZ: number, struck: Blow, rise: number): boolean {
    if (this.crowd === null || this.map === null) return false;
    const fist = this.aimFist(x, feet, z, dirX, dirZ, rise);
    const meets = this.touch(actor, fist, struck.reach - LEAN);
    return meets >= TOUCH.car && meets !== TOUCH.prop && this.strikeThing(actor, meets, fist, struck);
  }

  /** The ray of a blow from (x, z), feet at `feet` m, along the level unit (dirX, dirZ), going up `rise` m a level metre. */
  private aimFist(x: number, feet: number, z: number, dirX: number, dirZ: number, rise: number): LookRay {
    const fist = this.fistRay;
    const level = 1 / Math.sqrt(1 + rise * rise);
    fist.eyeX = x;
    fist.eyeY = feet + FIST_HEIGHT;
    fist.eyeZ = z;
    fist.dirX = dirX * level;
    fist.dirY = rise * level;
    fist.dirZ = dirZ * level;
    return fist;
  }

  /** What `ray` comes upon first within `reach` m (`TOUCH`), and in `touchAlong` how far (m) off it is. */
  private touch(actor: number, ray: LookRay, reach: number): number {
    const nearest = this.lookAlong(actor, ray, reach);
    const free = this.lookReach;
    const prop = this.ports.propMet(ray, nearest);
    const solid = this.ports.solidMet?.(ray, Math.min(nearest, prop), this.solidStruck) ?? Infinity;
    const wall = this.wallMet.index >= 0 && this.wallMet.along <= free;
    this.touchAlong = Math.min(nearest, prop, solid);
    // A building's own block and its steps stand at its wall: that is the wall.
    if (solid < Math.min(nearest, prop) && !(wall && free - solid < WALL_SKIN)) return TOUCH.solid;
    if (prop < nearest) return TOUCH.prop;
    this.touchAlong = nearest;
    if (nearest < free) return this.pickedCar.car >= 0 && this.pickedCar.along === nearest ? TOUCH.car : TOUCH.person;
    if (free >= reach) return TOUCH.none;
    if (wall) return TOUCH.wall;
    return this.toBars(ray, reach) <= free ? TOUCH.bars : TOUCH.ground;
  }

  /** `blow` of player `actor` lands along `ray` on the hard thing `touch` has found: its sound, and what it does to a car or a window. Always true: his swing stops there. */
  private strikeThing(actor: number, meets: number, ray: LookRay, blow: Blow): boolean {
    const force = forceOf(blow);
    const x = ray.eyeX + this.touchAlong * ray.dirX;
    const y = ray.eyeY + this.touchAlong * ray.dirY;
    const z = ray.eyeZ + this.touchAlong * ray.dirZ;
    if (meets === TOUCH.car) {
      const { car, pane } = this.pickedCar;
      strikeCar(this.ports, this.pickedCar, ray, force);
      if (pane !== null && force.breaks && !this.ports.isClient() && this.ports.cars()[car]?.glassPanes.some((glass) => glass.name === pane && glass.state === "shattered") === true) this.gaze?.noteWallHit(SMASH_LOOK_SPEED, x, z);
      return true;
    }
    if (meets === TOUCH.wall && force.breaks && this.strikePane(actor, this.wallMet.index, x, y, z)) return true;
    const against = meets === TOUCH.solid ? this.solidStruck.of : meets === TOUCH.bars ? "steel" : meets === TOUCH.wall ? "stone" : surfaceSoundMat(activeGround().surfaceAt(x, z, y));
    this.ports.sounds?.cityHit(force.of, against, force.loud, x, y, z);
    return true;
  }

  /** Player `actor` has struck or shot building `place` at (x, y, z): its pane there cracks, everybody hears of it, and who saw it has something to tell. False where there is none. On a guest's machine it is only heard. */
  private strikePane(actor: number, place: number, x: number, y: number, z: number): boolean {
    const panes = this.golf?.panes;
    if (panes === undefined || !panes.isPane(place, x, y, z)) return false;
    this.ports.sounds?.cityHit("glass", "glass", PANE_CRACK_IMPULSE, x, y, z);
    const crowd = this.crowd!;
    if (this.ports.isClient() || !panes.crackAtWall(place, x, y, z, this.seconds)) return true;
    crowd.raisePane(Math.round(y * CENTIMETRES_PER_METRE), x, z);
    this.gaze?.noteWallHit(SMASH_LOOK_SPEED, x, z);
    if (this.seconds - this.paneToldAt > PANE_TOLD_EVERY) crowd.raiseNews(NEWS.smashedPane, playerOwner(actor), placeOfDeed(crowd.state, x, z));
    this.paneToldAt = this.seconds;
    return true;
  }

  /**
   * Where the blow of player `actor`, at (x, z) with his feet at `feet` m and facing the level unit (dirX, dirZ), goes: `out` gets its level way and how far up it goes a level metre. At what he looks at
   * along `look` if that is within `reach` m of his fist and ahead of him; else at the first thing before him, looked for at his fist's height and then lower.
   */
  strikeWay(actor: number, x: number, feet: number, z: number, dirX: number, dirZ: number, look: LookRay | null, reach: number, out: { dirX: number; dirZ: number; rise: number }): void {
    out.dirX = dirX;
    out.dirZ = dirZ;
    out.rise = 0;
    if (this.crowd === null || this.map === null) return;
    if (look !== null) {
      const seen = this.touch(actor, look, LOOKS_AT_REACH);
      const toX = look.eyeX + this.touchAlong * look.dirX - x;
      const toY = look.eyeY + this.touchAlong * look.dirY - feet - FIST_HEIGHT;
      const toZ = look.eyeZ + this.touchAlong * look.dirZ - z;
      const level = hypot2(toX, toZ);
      if (seen !== TOUCH.none && level > 0.1 && hypot3(toX, toY, toZ) < reach && (toX * dirX + toZ * dirZ) / level > STRIKES_AHEAD) {
        out.dirX = toX / level;
        out.dirZ = toZ / level;
        out.rise = Math.max(-STEEPEST_BLOW, Math.min(STEEPEST_BLOW, toY / level));
        return;
      }
    }
    let nearest = Infinity;
    for (let at = 0; at < BLOW_RISES.length; at++) {
      const rise = BLOW_RISES[at]!;
      const meets = this.touch(actor, this.aimFist(x, feet, z, dirX, dirZ, rise), reach);
      if (meets === TOUCH.none || meets === TOUCH.ground || meets === TOUCH.bars || (meets !== TOUCH.person && meets !== TOUCH.prop && this.touchAlong > reach - LEAN)) continue;
      const level = this.touchAlong / Math.sqrt(1 + rise * rise);
      if (level > nearest - CLEARLY_NEARER) continue;
      nearest = level;
      out.rise = rise;
    }
  }

  /** The drawn person with no body whose chest the hook's sight line passes nearest within `reach` m, into `out`: index below the crowd's size a civilian, a cat or a dog (one the hook can stand a body for from the ray's eye: none while every body is roped, pinned or down), then the foot cops, then the medics. On a client (a guest's reticle) the mirror's poses are met and no body is asked for. `remote`: the ray is another actor's: a person behind the first building's footprint the ray enters is passed, one inside it is met (the host's rooms are built for the host's eyes, so windows cannot decide). */
  hookMet(ray: LookRay, reachFree: number, out: Meeting, remote = false): Meeting {
    const crowd = this.crowd;
    const reach = this.toBars(ray, reachFree);
    out.index = -1;
    out.along = reach;
    const client = this.ports.isClient();
    if (crowd === null || (this.bodies === null && !client)) return out;
    const people = crowd.poses.bodies;
    const wall = this.wallMet;
    wall.index = -1;
    wall.along = Infinity;
    if (remote && this.map !== null) placeMet(this.map, ray, reach, wall, true);
    if (!client && !this.bodies!.canStand(ray.eyeX, ray.eyeZ)) return out;
    const met = this.hookMeets;
    for (let at = 0; at < DRAWN_KINDS.length; at++) {
      const kind = DRAWN_KINDS[at]!;
      const poses = this.posesOf(kind);
      if (poses === null) continue;
      const held = this.bodies?.heldOf[kind] ?? null;
      met.aim(ray, out.along);
      this.askKind(met, kind, held, SHOT_BODY_RADIUS);
      if (met.person < 0) continue;
      const id = idOf(met.person, people);
      if (this.behindWall(poses.x[id]!, poses.z[id]!, met.along)) {
        met.aim(ray, Math.min(out.along, wall.along));
        this.askKind(met, kind, held, SHOT_BODY_RADIUS);
      }
      // The officer at the cells is not the hook's.
      if (met.person < 0 || (kind === BODY_KIND.medic && idOf(met.person, people) >= MEDICS.officer)) continue;
      out.index = kind === BODY_KIND.civilian ? met.person : people + met.person - personOf(BODY_KIND.cop, 0, people);
      out.along = met.along;
    }
    return out;
  }

  /** The table of the drawn people of `kind`; null while there is none. */
  private posesOf(kind: number): CrowdPoses | null {
    if (kind === BODY_KIND.civilian) return this.crowd?.poses ?? null;
    return (kind === BODY_KIND.cop ? this.law?.copPoses : this.medics?.poses) ?? null;
  }

  /** `met`'s ray asked of everybody of `kind` but those `skip` marks (`DrawnMet.ask`). */
  private askKind(met: DrawnMet, kind: number, skip: Uint8Array | null, radius: number): void {
    const poses = this.posesOf(kind);
    if (poses === null) return;
    const people = this.crowd!.poses.bodies;
    if (kind === BODY_KIND.civilian) met.ask(0, poses, people, skip, this.art, this.animals, radius);
    else if (kind === BODY_KIND.cop) met.ask(personOf(kind, 0, people), poses, FOOT_COP_COUNT, skip, this.law!.art, null, radius);
    else met.ask(personOf(kind, 0, people), poses, MEDICS.count, skip, this.medics!.art, null, radius);
  }

  /** The pool slots whose people the crowd draws in their place (`OpenWorldBodies.posedSlots`), which a shot passes: `personMet` has whoever is drawn there. */
  posedSlots(): number {
    return this.art?.meets === undefined ? 0 : (this.bodies?.posedSlots() ?? 0);
  }

  /** How far (m) along `ray`, at most `reach`, the bars of a cell let anything pass. */
  private toBars(ray: LookRay, reach: number): number {
    return barsMet(this.station?.cells ?? NO_CELLS, ray, reach);
  }

  /** Whether the room at (x, z), if any, is there to be seen. */
  isRoomBuilt(x: number, z: number): boolean {
    return this.interiors?.isBuiltAt(x, z) ?? true;
  }

  /** The cell a player is held in whom the law sets down at (x, z), its room's floor held for him from now on; null: he is set down free where he stands. */
  heldAt(x: number, z: number): HeldIn | null {
    if (this.station === null || this.crowd === null) return null;
    const held = this.station.admit(this.crowd.state, this.crowd.crowdSeconds, x, z);
    if (held !== null) this.interiors?.holdFloorAt(held.x, held.z);
    return held;
  }

  /** Whether a person at (x, z), `along` m down a remote ray, stands behind the first building's footprint the ray enters and not inside it (`wallMet`, set by `hookMet`). */
  private behindWall(x: number, z: number, along: number): boolean {
    const wall = this.wallMet;
    return along > wall.along && !insidePlace(this.map!, wall.index, x, z);
  }

  /** The hook of actor `actor`, whose eye is at (eyeX, eyeZ), takes the person `hookMet` named: whoever it is gets a body at her drawn spot and goes on with what she was about as far as the rope lets her. A suspect is let out of the law's hands; of a cop the law knows who did it. Its pool slot, -1 when none can be. */
  hookBody(index: number, eyeX = this.ray.eyeX, eyeZ = this.ray.eyeZ, actor = this.ports.ownActor()): number {
    const crowd = this.crowd;
    if (crowd === null || this.bodies === null) return -1;
    const people = crowd.poses.bodies;
    if (index >= people + FOOT_COP_COUNT) return this.bodies.stand(crowd.poses, personOf(BODY_KIND.medic, index - people - FOOT_COP_COUNT, people), eyeX, eyeZ);
    if (index >= people) {
      const cop = index - people;
      const slot = this.bodies.stand(crowd.poses, personOf(BODY_KIND.cop, cop, people), eyeX, eyeZ);
      if (slot >= 0) this.law?.hookCop(cop, this.seconds, actor);
      return slot;
    }
    this.interiors?.holdFloorAt(crowd.poses.x[index]!, crowd.poses.z[index]!);
    const slot = this.bodies.stand(crowd.poses, index, eyeX, eyeZ);
    if (slot >= 0 && index < crowd.poses.count) {
      crowd.befell?.(index, OUT_HOW.work);
      this.law?.releaseSuspect(index);
    }
    return slot;
  }

  /** The dummy thrown for a cop who went down goes (and its rope with it) once he is up and drawn again. Host and solo, once a step. */
  private releaseGotUp(): void {
    const law = this.law;
    const shared = this.shared;
    if (shared === null || this.crowd === null) return;
    const capacity = this.crowd.poses.bodies;
    for (let cop = 0; law !== null && cop < FOOT_COP_COUNT; cop++) {
      if (law.copPoses.shown[cop] !== 0) shared.took(personOf(BODY_KIND.cop, cop, capacity));
    }
  }

  /** Host: `out` is the frame of people its guests are sent (`MSG.bodies`): the players on foot (his own walker first, each marked, with the point, while he holds a first hook end), then the civilians its hook holds. */
  writeBodies(out: BodyFrame): void {
    clearBodyFrame(out);
    if (this.ports.isClient()) return;
    this.players?.writeRecords(out, this.ports.ownCarIndex(), this.ports.footAnchor(this.ownMotion) ? this.ownMotion : null, this.crowdTime(), this.bodies);
    for (let at = 0; at < out.count; at++) {
      if (!this.ports.hookHold(out.id[at]!, _hold)) continue;
      out.state[at] = out.state[at]! | PLAYER_FLAG.holds;
      out.holdAt[3 * at] = _hold.x;
      out.holdAt[3 * at + 1] = _hold.y;
      out.holdAt[3 * at + 2] = _hold.z;
    }
    this.law?.writePoses(out, this.crowd!.poses);
    this.medics?.writePoses(out);
    this.savedSpot?.writePoses(out, this.crowd!.poses);
    if (this.ambulanceCrew !== null) writePoseRows(out, BODY_KIND.civilian, this.crowd!.poses, this.ambulanceCrew.carried, 1);
    this.bodies?.writeHooked(out);
    this.bodies?.writeUnfree(out);
    this.shared?.writeDummies(out);
    writeCables(out, this.ports.tethers(), this.bodies, this.shared, this.peopleCapacity);
  }

  /** Guest: the host's frame of people as this machine last drew from it (the cables are drawn from it); null on the host and while no frame is fresh. */
  cableFrame(): BodyFrame | null {
    return this.ports.isClient() ? this.seenFrame : null;
  }

  /** The host's people as this machine draws them (null where there is no crowd), and the crowd's size: what a cable's person end is resolved with. */
  get peopleShared(): OpenWorldShared | null {
    return this.shared;
  }

  get peopleCapacity(): number {
    return this.crowd?.poses.bodies ?? 0;
  }

  /** Guest: the host's frame of people, heard now. */
  hearBodies(frame: BodyFrame): void {
    if (this.ports.isClient()) this.shared?.hear(frame, this.ports.now());
  }

  /** Host: the walker of the guest in car `car`, as his machine last sent it. */
  hearFoot(car: number, foot: FootRecord): void {
    if (this.doings?.fits(foot.doing, foot.target, foot.x, foot.z) === false) foot.doing = DOING.none;
    this.players?.hearFoot(car, foot, this.ports.now());
  }

  /** Guest: this player on foot into `out` for the host (and, once he is back in a car, that he is). */
  writeFoot(out: FootRecord): boolean {
    const onFoot = this.ports.footAnchor(out);
    return this.players?.footOut(out, onFoot, this.ports.ownCarIndex(), this.crowdTime()) ?? false;
  }

  /** Whether the host's frame has player `car` on foot: his car holds nobody. */
  playerAway(car: number): boolean {
    return this.players?.away(this.seenFrame, car) ?? false;
  }

  /** Where any player on foot is and the way he faces, the same at the host and at a guest, into `out`; false while he is in a car. */
  playerSeen(car: number, out: { x: number; z: number; heading: number }): boolean {
    return this.players?.seenAt(this.seenFrame, car, this.crowdTime(), out) ?? false;
  }

  /** Host: where another player (actor `actor`, a car index) stands on foot and how he moves, as his machine last sent it, moved to the host's clock; false while he is in a car or has not been heard. */
  playerPlace(actor: number, out: ActorPlace): boolean {
    return this.players?.placeOf(actor, this.seconds, out) ?? false;
  }

  /** The pool slot of the host's body for player `actor`, -1 while he has none: his own ray passes it. */
  playerSlot(actor: number): number {
    const crowd = this.crowd;
    return crowd === null || this.bodies === null ? -1 : this.bodies.slotOfPerson(personOf(BODY_KIND.player, actor, crowd.poses.bodies));
  }

  /** Host: a blow lands on player `victim`: one that fells him launches him at (vx, vy, vz) m/s, and his record carries it to his own machine, which knocks his walker. */
  strikePlayer(victim: number, vx: number, vy: number, vz: number): void {
    this.players?.strike(victim, vx, vy, vz, this.crowdTime());
  }

  /** Host: a blow from direction (dirX, dirZ) that does not fell player `victim`: his record carries it, and his own machine staggers his walker. */
  staggerPlayer(victim: number, dirX: number, dirZ: number): void {
    this.players?.stagger(victim, dirX, dirZ, this.crowdTime());
  }

  /** Guest: whether the host has this machine's player holding a first hook end, by the frame last heard, however old: the HUD keeps the host's last word through a stall of the link. */
  hookHeld(): boolean {
    const frame = this.ports.isClient() ? (this.shared?.frame ?? null) : null;
    if (frame === null) return false;
    const own = this.ports.ownCarIndex();
    for (let at = 0; at < frame.count; at++) if (frame.kind[at] === BODY_KIND.player && frame.id[at] === own) return (frame.state[at]! & PLAYER_FLAG.holds) !== 0;
    return false;
  }

  /** Guest: where the host says this machine's player's first hook end is, by the frame last heard, however old (as `hookHeld`); false when he holds none. */
  hookHeldAt(out: { x: number; y: number; z: number }): boolean {
    const frame = this.ports.isClient() ? (this.shared?.frame ?? null) : null;
    return this.players?.holdAt(frame, this.ports.ownCarIndex(), out) ?? false;
  }

  /** This machine's player holds slot `slot` of the arms: his record and his `MSG.foot` carry it. */
  armsHeld(slot: number): void {
    this.players?.setOwnWeapon(slot);
  }

  /** This machine's player does `doing` (`DOING`) at `target`: they carry it too. */
  ownDoes(doing: number, target: number): void {
    const own = this.ports.ownCarIndex();
    if (this.station !== null) this.station.own = doing === DOING.cell ? target : -1;
    if (own >= 0) this.players?.says(own, doing, target);
  }

  /** This machine's player took a sip: his record and his `MSG.foot` carry it. */
  sipMade(): void {
    this.players?.noteSip();
  }

  /** This machine's player put a thing down at (x, y, z), or took one from there: they carry it too. */
  handAt(x: number, y: number, z: number): void {
    this.players?.noteSpot(x, y, z);
  }

  /** This machine's player fired, his tracer ending at (x, y, z): his record and his `MSG.foot` carry one more shot. */
  shotMade(x: number, y: number, z: number): void {
    this.players?.noteShot(x, y, z);
  }

  /** The players on foot as this machine reads them (their arms, from the frame last seen); null where there is no crowd. */
  get playerArms(): OpenWorldPlayers | null {
    return this.players;
  }

  /** Guest: how many of the host's cables are this machine's player's, by the frame last heard, however old. */
  hookCount(): number {
    const frame = this.ports.isClient() ? (this.shared?.frame ?? null) : null;
    if (frame === null) return 0;
    const own = this.ports.ownCarIndex();
    let count = 0;
    for (let cable = 0; cable < frame.cables; cable++) if (frame.cableOwner[cable] === own) count++;
    return count;
  }

  /** The players on foot the host's frame has, but this machine's own, for the sight field: written into `out` from `from`; the index after the last. */
  sightOthers(out: SightPlayer[], from: number): number {
    return this.players?.sightOf(this.seenFrame, this.ports.ownCarIndex(), this.crowdTime(), out, from) ?? from;
  }


  /** The hook holds the dummy in pool slot `slot` as a first end: a civilian's body there is pinned (`OpenWorldBodies.pin`). */
  hookPin(slot: number): void {
    this.bodies?.pin(slot);
  }

  /** One ray of `gun` from actor `actor`, at the authority: the nearest thing along it within the gun's range takes the hit (a prop, a ragdoll, somebody drawn, a car), unless a wall or the ground is nearer. Returns how far (m) the ray went; on a guest's machine it goes its full range and touches nothing. */
  shoot(actor: number, ray: LookRay, gun: Gun, range = gun.range, aimed: Placed | null = null): number {
    const crowd = this.crowd;
    if (crowd === null || this.map === null || this.ports.isClient()) return gun.range;
    const nearest = this.lookAlong(actor, ray, range, aimed);
    const reach = this.lookReach;
    const flat = hypot2(ray.dirX, ray.dirZ);
    const dirX = flat > STRAIGHT_UP ? ray.dirX / flat : 0;
    const dirZ = flat > STRAIGHT_UP ? ray.dirZ / flat : 1;
    // Whoever sits in a car on the ray's way, whatever of the car is before him: through an open window he is the first thing it meets.
    const seated = this.seatsShotAt.met;
    this.seatsShotAt.meet(this.ports.cars(), ray, reach, this.sizeInSeat);
    const open = Math.min(nearest, seated.along);
    const prop = this.ports.shootProp(ray, open, dirX * gun.prop, dirZ * gun.prop);
    if (prop < open) return prop;
    if (seated.car >= 0 && seated.along < nearest) {
      this.shootSeat(actor, ray, gun, BARRIER.glass);
      return seated.along;
    }
    if (nearest >= reach) {
      const { index, along } = this.wallMet;
      if (index >= 0 && along <= reach) this.strikePane(actor, index, ray.eyeX + reach * ray.dirX, ray.eyeY + reach * ray.dirY, ray.eyeZ + reach * ray.dirZ);
      return reach;
    }
    if (nearest < this.pickedCar.along) this.noteHarm(crowd, actor, ray.eyeX + ray.dirX * nearest, ray.eyeZ + ray.dirZ * nearest);
    if (this.pickedDoll.along === nearest) {
      const doll = this.pickedDoll;
      const person = this.bodies?.personOfSlot(doll.slot) ?? -1;
      if (person >= 0) this.shootPerson(person, doll, ray, dirX, dirZ, gun.speed);
      else this.ports.strikeDoll(doll.slot, doll.x, doll.y, doll.z, ray, gun.speed);
    } else if (this.personMet.along === nearest) this.shootPerson(this.personMet.person, this.personMet, ray, dirX, dirZ, gun.speed);
    else {
      const { car, pane } = this.pickedCar;
      this.shootCar(ray, gun);
      const barrier = car === seated.car ? this.seatsShotAt.barrier(this.ports.cars(), ray, nearest, pane !== null) : BARRIER.solid;
      if (barrier !== BARRIER.solid) {
        this.shootSeat(actor, ray, gun, barrier);
        return seated.along;
      }
    }
    return nearest;
  }

  /** A ray going (dirX, dirZ) over the ground lands on person `person` at `at`: her body, if she has one, is struck there, and the crowd, the law or the player's own machine hears of it. */
  private shootPerson(person: number, at: { x: number; y: number; z: number }, ray: LookRay, dirX: number, dirZ: number, speed: number): void {
    const { poses } = this.crowd!;
    const kind = kindOf(person, poses.bodies);
    const id = idOf(person, poses.bodies);
    let slot = this.bodies?.slotOfPerson(person) ?? -1;
    // Nobody's word fells a medic: a body is stood for him, falls, gets up and goes back to his place.
    if (slot < 0 && kind === BODY_KIND.medic) slot = this.bodies?.stand(poses, person, ray.eyeX, ray.eyeZ) ?? -1;
    if (slot >= 0) this.ports.strikeDoll(slot, at.x, at.y, at.z, ray, speed);
    const point: StrikePoint = { x: at.x, y: at.y, z: at.z, dirX: ray.dirX, dirY: ray.dirY, dirZ: ray.dirZ, speed: slot >= 0 ? 0 : speed };
    if (kind === BODY_KIND.civilian) this.crowd!.shoot(id, this.seconds, dirX, dirZ, speed, point);
    else if (kind === BODY_KIND.cop) this.law?.shootCop(id, dirX, dirZ, this.seconds, point);
    else if (kind === BODY_KIND.player) this.players?.strike(id, dirX * speed, 0, dirZ * speed, this.seconds);
  }

  /** A ray of `gun` from `actor` lands behind `barrier` on whoever `seatsShotAt.met` says it met in a car: a wound (`ShotSeats`), and those about see somebody shot. */
  private shootSeat(actor: number, ray: LookRay, gun: Gun, barrier: number): void {
    const { car, seat, head } = this.seatsShotAt.met;
    const crowd = this.crowd!;
    this.noteHarm(crowd, actor, ray.eyeX, ray.eyeZ);
    if (!this.shotSeats.hit(car, seat, woundOf(gun.name, head, barrier), this.temperOf(car), ray.eyeX, ray.eyeZ)) return;
    const { x, z } = this.ports.cars()[car]!.group.position;
    crowd.alarm(x, z);
    this.gaze?.noteKnock(x, z);
  }

  /** What the driver of car `car` does when he is shot at (`TEMPER`): one on duty stays, an anxious one ducks, the others make off. */
  private temperOf(car: number): number {
    if (this.traffic!.isOnDuty(car)) return TEMPER.stays;
    const driver = this.people.occupantAt(car, SEAT_DRIVER);
    return driver >= 0 && traitOf(this.crowd!.state, driver, TRAIT.neuroticism) > ANXIOUS ? TEMPER.ducks : TEMPER.bolts;
  }

  /** The speed (m/s) of car `car`, -1 when it is not on the streets. */
  private streetSpeed(car: number): number {
    const body = this.ports.cars()[car];
    return body === undefined || body.stored ? -1 : hypot2(body.velocity.x, body.velocity.z);
  }

  /** Whether a wall of a place stands between the points a and b (m): the ray from a to b meets a footprint's wall nearer than b is, from outside or from inside it (`placeMet` as a bullet asks); a door's opening is no wall. */
  wallBetween(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    if (this.map === null) return false;
    const length = hypot3(bx - ax, by - ay, bz - az);
    if (length < NO_WALL_QUERY_M) return false;
    const ray = this.wallRay;
    ray.eyeX = ax;
    ray.eyeY = ay;
    ray.eyeZ = az;
    ray.dirX = (bx - ax) / length;
    ray.dirY = (by - ay) / length;
    ray.dirZ = (bz - az) / length;
    return placeMet(this.map, ray, length, this.wallMet, true).along < length || this.toBars(ray, length) < length;
  }

  /** How far (m) along `ray`, within `range`, the nearest wall, the ground, a drawn person, a foot cop, a dummy, a car or a knockable prop is, or `range` when there is none (nothing is struck, so a player's aim can be looked along before he fires). */
  meet(actor: number, ray: LookRay, range: number, name: Named | null = null): number {
    if (name !== null) name.kind = NAMED.nothing;
    if (this.crowd === null || this.map === null) return range;
    const nearest = this.lookAlong(actor, ray, range);
    const prop = this.ports.propMet(ray, nearest);
    if (name !== null) this.named.name(prop < nearest ? this.lookReach : nearest, this.lookReach, name);
    return Math.min(nearest, prop);
  }

  /** The world point of named thing (`kind`, `id`) with its offset, as this machine has it now: into `out`; false when it is not there (`NamedThings.place`). */
  placeNamed(kind: number, id: number, ox: number, oy: number, oz: number, out: Placed): boolean {
    return this.named.place(kind, id, ox, oy, oz, out);
  }

  /** The person the hook's reticle lit, as a guest names her in the fire: person `met` (`hookMet`'s number) or the dummy in pool slot `slot`, hit at (x, y, z) (`NamedThings.nameHook`). */
  nameHook(met: number, slot: number, x: number, y: number, z: number, out: Named): void {
    this.named.nameHook(met, slot, x, y, z, out);
  }

  /**
   * Fills the picks (`pickedDoll`, `pickedCar`, `personMet`) of `ray` within `range` m and `lookReach` (how far a wall or the ground lets it go, at most `range`); how far the nearest of
   * them is, `lookReach` when none. Props are not among them. `aimed`: a guest saw his shot meet her there; her arms may have moved on since, so here it meets her too.
   */
  private lookAlong(actor: number, ray: LookRay, range: number, aimed: Placed | null = null): number {
    // Bays and rear wings stand out of the houses' boxes.
    this.golf?.panes.glazing.meet(ray, range, placeMet(this.map!, ray, range, this.wallMet, true));
    let reach = this.toBars(ray, Math.min(range, this.wallMet.along));
    // The ground under the eye: in the club that is the cellar's, not the garage's floor over it.
    if (ray.dirY < 0) reach = Math.min(reach, (activeGround().heightAt(ray.eyeX, ray.eyeZ, ray.eyeY) - ray.eyeY) / ray.dirY);
    this.lookReach = reach;
    this.ports.pickDoll(actor, ray, reach, this.pickedDoll);
    this.ports.pickCar(ray, reach, this.pickedCar);
    const met = this.personMet;
    met.aim(ray, reach);
    for (let at = 0; at < DRAWN_KINDS.length; at++) this.askKind(met, DRAWN_KINDS[at]!, this.inBodies(DRAWN_KINDS[at]!), SHOT_BODY_RADIUS);
    if (aimed !== null && this.isOnHer(aimed)) met.takeNear(aimed.person, aimed.x, aimed.y, aimed.z, AIMED_WITHIN_M, Math.min(this.pickedDoll.along, this.pickedCar.along));
    return Math.min(reach, this.pickedDoll.along, this.pickedCar.along, met.along);
  }

  /** Those of `kind` whom a ray meets by their body in the ragdoll pool, a 1 each; null for none. */
  private inBodies(kind: number): Uint8Array | null {
    return (kind === BODY_KIND.civilian && this.art?.meets !== undefined ? this.bodies?.drawn : this.bodies?.heldOf[kind]) ?? null;
  }

  /** Whether the point a guest says he hit can be on whom he names: no farther from her middle than a chest reaches, so no made-up point beside her counts. False for somebody met by her body. */
  private isOnHer(aimed: Placed): boolean {
    const { person } = aimed;
    if (person < 0) return false;
    const kind = kindOf(person, this.crowd!.poses.bodies);
    const id = idOf(person, this.crowd!.poses.bodies);
    const poses = this.posesOf(kind);
    if (poses === null || poses.shown[id] === 0 || this.inBodies(kind)?.[id] === 1) return false;
    return hypot2(aimed.x - poses.x[id]!, aimed.z - poses.z[id]!) <= SHOT_BODY_RADIUS * sizeOf(poses, id);
  }

  /** A ray lands on the car in `pickedCar`: it is pushed along the shot; a pane cracks, then shatters; the body sparks, and after the guards' count of hits its engine dies. */
  private shootCar(ray: LookRay, gun: Gun): void {
    const pick = this.pickedCar;
    const car = this.ports.cars()[pick.car];
    if (car === undefined) return;
    const push = gun.kick / car.deform.totalMass;
    car.shove(ray.dirX * push, ray.dirY * push, ray.dirZ * push);
    strikeCar(this.ports, pick, ray, SHOT_FORCE);
    if (pick.pane !== null) return;
    this.carShots[pick.car] = this.carShots[pick.car]! + 1;
    if (this.carShots[pick.car]! < KILL_HITS_MIN + (pick.car % KILL_HITS_SPREAD)) return;
    this.carShots[pick.car] = 0;
    car.disable();
  }

  /** Actor `actor` fired a gun: the law knows of him at once, seen or not. Once a shot, not once a ray. */
  shotFired(actor = this.ports.ownActor()): void {
    this.law?.playerFired(this.seconds, actor);
    this.gaze?.noteShot();
  }

  /** The stage's day follows the crowd's clock: one call a game minute (a crowd second), whatever the frame rate. */
  private frameDay(crowd: CivilianCrowd): void {
    const minute = gameMinuteAt(crowd.crowdSeconds);
    if (minute === this.dayMinute) return;
    this.dayMinute = minute;
    this.lightDay(crowd);
    this.lightHomes(crowd);
  }

  /** The blocks without power, once a frame: where one went dark or has its light back, the lamps, the windows and what is lit in its places follow at once. */
  private frameDark(crowd: CivilianCrowd): void {
    const { power } = crowd.state;
    const tick = tickAt(crowd.crowdSeconds);
    this.readPoles();
    let changed = false;
    for (let block = 0; block < power.blocks; block++) {
      // What the pole does shows at once: the city hears of it seconds later (`tellPoles`).
      const dark = this.polesDown[block] === 1 || (power.isDark(block, tick) && !power.isPoleDown(block)) ? 1 : 0;
      // Whoever takes the room over tells what the city has not heard.
      if (this.ports.isClient()) this.polesTold[block] = power.isPoleDown(block) ? 1 : 0;
      changed ||= this.darkBlocks[block] !== dark;
      this.darkBlocks[block] = dark;
    }
    if (!changed) return;
    const { places } = this.map!;
    for (let place = 0; place < places.length; place++) this.darkPlaces[place] = this.isDarkAt(places[place]!.x, places[place]!.z) ? 1 : 0;
    this.ports.darken?.(this.isDarkAt);
    this.lights?.darken(this.isCrossingDark);
    this.traffic?.darken(this.isCrossingDark);
    this.lightHomes(crowd, true);
  }

  private readPoles(): void {
    this.polesDown.fill(0);
    this.ports.forPoles?.(this.notePole);
  }

  private readonly notePole = (x: number, z: number, isDown: boolean): void => {
    const block = this.crowd?.state.power.blockAt(x, z) ?? -1;
    if (isDown && block >= 0) this.polesDown[block] = 1;
  };

  /** Host: the city hears of every pole that came down or stands again. */
  private tellPoles(crowd: CivilianCrowd): void {
    this.readPoles();
    for (let block = 0; block < this.polesDown.length; block++) {
      const isDown = this.polesDown[block]!;
      if (this.polesTold[block] !== isDown && crowd.raiseEvent(isDown === 1 ? EVENT_KIND.poleDown : EVENT_KIND.poleUp, block)) this.polesTold[block] = isDown;
    }
  }

  private readonly isDarkAt: DarkAt = (x, z) => this.crowd !== null && this.darkBlocks[this.crowd.state.power.blockAt(x, z)] === 1;

  /** Whether the signals at the crossing at (x, z) are out: a block takes those at all its corners with it. */
  private readonly isCrossingDark: DarkAt = (x, z) => this.isDarkAt(x - 1, z - 1) || this.isDarkAt(x + 1, z - 1) || this.isDarkAt(x - 1, z + 1) || this.isDarkAt(x + 1, z + 1);

  /** Who is awake at each home now (the residents there, or the imagined household of a home with none) sets how many of its windows light at night (`HomeLights`); a skipped clock settles them at once, as the stage's light jumps. */
  private lightHomes(crowd: CivilianCrowd, settles = false): void {
    if (this.homeLights === null || this.households === null) {
      const { places } = this.map!;
      const lived = new Set(places.flatMap((place, index) => (place.kind === PLACE_KIND.home ? [place.host ?? index] : [])));
      // What stands on a rowhome's roof has the spot, and so the windows, of the home under it.
      const isBuilding = ({ kind, host, doorNode, onRowhomeRoof }: Place): boolean => kind !== PLACE_KIND.home && host === undefined && doorNode >= 0 && onRowhomeRoof !== true;
      const houses = places.flatMap((place, index) => (lived.has(index) || isBuilding(place) ? [{ place: index, x: place.x, z: place.z, isEmpty: !lived.has(index) }] : []));
      this.homeLights = new HomeLights(houses);
      this.households = new ImaginedHouseholds(crowd.state);
      this.awake = new Uint8Array(crowd.state.index.placeCount);
    }
    const tick = tickAt(crowd.crowdSeconds);
    fillAwakeAtHomes(crowd.state, tick, this.awake);
    this.households.fill(tick, this.awake);
    this.homeLights.step(this.awake, settles, this.darkPlaces);
  }

  private dropHomeLights(): void {
    this.homeLights?.dispose();
    this.homeLights = null;
    this.households = null;
  }

  private lightDay(crowd: CivilianCrowd): void {
    const hour = gameHourAtMinute(this.dayMinute, crowd.state.startHour);
    this.ports.setDayHour(hour, moonTurnAt(crowd.state.seed, (crowd.state.startHour * MINUTES_PER_GAME_HOUR + this.dayMinute) / MINUTES_PER_GAME_DAY));
    this.signs?.setNight(dayGradeAt(hour, this.dayGrade).lamps);
  }

  /** The weather the room's host holds, as this guest's city has it. */
  roomWeather(): WeatherChoice {
    return this.crowd === null ? "auto" : this.weather.roomChoice(this.crowd);
  }

  /** How loud a party's or the club's music is where the player is (0-1), for the background sound. */
  partyMusic(): number {
    if (this.feedSigns === null || this.crowd === null) return 0;
    const { music, clubMusic } = this.feedSigns;
    return clubMusic > music && this.music?.isPlaying(this.crowd.state, this.crowd.crowdSeconds) === true ? clubMusic : music;
  }

  /** The crowd second a player last asked for a party: the city knows of it a little later (`CITY_HEARS_S`), and until then he is not offered another. */
  private partyAskedAt = -Infinity;

  /** Whether `resident` grills at the block party and says yes to another: a player may call one a week, and some evening has to be dry. The city's machine alone; a guest cannot. */
  canCallParty(resident: number): boolean {
    const { crowd } = this;
    return crowd !== null && !this.ports.isClient() && Math.abs(crowd.crowdSeconds - this.partyAskedAt) > CITY_HEARS_S && crowd.poses.activity[resident] === ACTIVITY.grill && crowd.state.parties.ifCalled(tickAt(crowd.crowdSeconds)) !== null;
  }

  /** A player asked cook `cook` for another block party (`canCallParty`): the city hears of it. The party there will be, null for none. */
  callParty(cook: number): BlockParty | null {
    const { crowd } = this;
    if (crowd === null || !this.canCallParty(cook) || !crowd.raiseEvent(EVENT_KIND.partyCalled, cook)) return null;
    this.partyAskedAt = crowd.crowdSeconds;
    return crowd.state.parties.ifCalled(tickAt(crowd.crowdSeconds));
  }

  /** The music of the world the player hears, `dt` s after it was last asked, in car `myCar` (-1: none): that car's radio, else a place's, else on foot the radio of a car beside him; null where there is none. */
  worldSong(dt: number, myCar: number): WorldSong | null {
    if (this.crowd === null || this.music === null) return null;
    const { state, crowdSeconds } = this.crowd;
    const { eyeX, eyeY, eyeZ } = this.ray;
    this.radios.frame(state.seed, crowdSeconds, myCar, eyeX, eyeZ);
    const place = this.music.hear(state, crowdSeconds, eyeX, eyeY, eyeZ, dt);
    const isAfoot = myCar < 0 && this.ports.foot(this.earFoot);
    // So far off that it is not heard yet, it leaves him the radio of the car he stands by.
    const isHeard = place !== null && place.claim > HEARD_FROM;
    const beside = isAfoot && !isHeard ? this.radios.hearBeside(this.earFoot.x, this.earFoot.z, dt) : null;
    return this.radios.hearInside() ?? beside ?? place;
  }

  /** The pirate radio's lamp while it is lit, else null. */
  litWorkLamp(): WorkLamp | null {
    const lamp = this.feedSigns?.workLamp;
    return lamp?.isLit === true ? lamp : null;
  }

  /** The game clock for the HUD, whole minutes since midnight; null until the crowd's first frame. A client reads the host's clock. */
  gameMinute(): number | null {
    const crowd = this.crowd;
    if (crowd === null || this.dayMinute < 0) return null;
    const minutes = Math.round(gameHourAtMinute(this.dayMinute, crowd.state.startHour) * MINUTES_PER_GAME_HOUR);
    return (Math.floor(minutes / CLOCK_STEP_MINUTES) * CLOCK_STEP_MINUTES) % MINUTES_PER_GAME_DAY;
  }

  /**
   * The numpad's plus and minus, for QA to see the city at another hour, in solo only: the crowd's clock skips to the next whole game hour (1), or to the start of this one, or the one before when it stands on a whole hour (-1), and the stage's light
   * follows at once (one call, the stage's one sun hop). The society cannot be run backwards, so minus is the hour before a day on (it lives through the hours between, the weekday moving on with them). In a room (host or client) the clock is the
   * room's and every peer's, and no key moves it: false, and nothing changes.
   */
  skipDay(direction: 1 | -1): boolean {
    const crowd = this.crowd;
    if (crowd === null || this.dayMinute < 0 || this.ports.inRoom()) return false;
    const now = Math.round(gameHourAtMinute(this.dayMinute, crowd.state.startHour) * MINUTES_PER_GAME_HOUR);
    const hour = Math.floor(now / MINUTES_PER_GAME_HOUR);
    const target = (direction > 0 ? hour + 1 : now % MINUTES_PER_GAME_HOUR === 0 ? hour - 1 : hour) * MINUTES_PER_GAME_HOUR;
    return this.skipToMinute(crowd, now, target);
  }

  /** Stills: skips to the next time the game clock reads `hour` (0 minutes ahead when it already does); false in a room or before the first crowd frame. */
  setHour(hour: number): boolean {
    const crowd = this.crowd;
    if (crowd === null || this.dayMinute < 0 || this.ports.inRoom()) return false;
    const now = Math.round(gameHourAtMinute(this.dayMinute, crowd.state.startHour) * MINUTES_PER_GAME_HOUR);
    return this.skipToMinute(crowd, now, Math.round(hour * MINUTES_PER_GAME_HOUR) % MINUTES_PER_GAME_DAY);
  }

  private skipToMinute(crowd: CivilianCrowd, now: number, target: number): boolean {
    const skipTo = this.seconds + secondsOfGameMinutes((target - now + MINUTES_PER_GAME_DAY) % MINUTES_PER_GAME_DAY);
    const from = tickAt(this.seconds);
    if (!crowd.skipThrough(skipTo)) return false;
    // The car parts the sweeper would have come by meanwhile; the litter is the crowd's own.
    for (let tick = from + 1; tick <= tickAt(skipTo); tick++) {
      const way = sweptWay(crowd.state, tick);
      if (way !== null) takeAlong(this.ports.cars(), way, crowd.walkers);
    }
    this.seconds = skipTo;
    this.dayMinute = gameMinuteAt(skipTo);
    this.traffic?.clockJumped();
    this.lightDay(crowd);
    this.lightHomes(crowd, true);
    return true;
  }

  /** The course is left: the stage's time of day lights again. */
  private dropDay(): void {
    this.dropHomeLights();
    if (this.dayMinute < 0) return;
    this.dayMinute = -1;
    this.ports.setDayHour(null);
  }

  private dropFacades(): void {
    this.facades?.dispose();
    this.facades = null;
  }

  /** The crowd's own key while the scene seed it became his at stands: neither an FX tier picked mid-run nor a kept host's seed may rebuild the city (its clock back to 0, its people and cops reset). */
  private hostKey(): number {
    const seed = this.ports.seed() & CROWD_SEED_MASK;
    if (this.crowd !== null && this.crowdHosted && seed === this.ownSeed) return this.crowdKey;
    return (this.ports.tier() * CROWD_TIER_SCALE + seed) >>> 0;
  }

  /** This guest is leaving his room and stays in the city: a crowd of his own from before it goes, since its traffic's cars were the host's meanwhile. */
  leaveRoom(): void {
    if (this.crowdHosted) this.stopCrowd();
  }

  /** The city `followed`, stepped by a host's clock until now, is this machine's own: its people, clock and events as they stand. One of another device tier is made again at this one's, at the same seed and second. */
  private takeOver(map: OpenWorldMap, followed: CivilianCrowd): void {
    this.crowdBetween = null;
    this.copsBetween = null;
    this.medicsBetween = null;
    const { crowdSeconds } = followed;
    const seed = this.crowdKey & CROWD_SEED_MASK;
    const key = (this.ports.tier() * CROWD_TIER_SCALE + seed) >>> 0;
    const ambulance = this.stages.state;
    // An older one he keeps at the size he had it in as a guest: it would have to be lived through again in one go.
    if (key !== this.crowdKey && crowdSeconds <= REBUILD_SECONDS) {
      this.heardEvents = followed.eventLog();
      this.start(map, key, true);
      // As a guest: with authority the crimes the log already has would be raised again.
      this.crowd!.step(crowdSeconds, this.ports.cars(), false);
      this.crowd!.takeStrikes();
    }
    const crowd = this.crowd!;
    this.crowdHosted = true;
    this.ownSeed = this.ports.seed() & CROWD_SEED_MASK;
    this.seconds = crowdSeconds;
    this.clientDoors.release(this.ports.cars());
    this.shared!.bodyRecords(null, EVERY_KIND, this.ports.ownCarIndex(), crowdSeconds, this.ray.eyeX, this.ray.eyeZ);
    this.seenFrame = null;
    this.medics!.heard = false;
    this.serviceCars.takeOver();
    this.startCars(map, crowd);
    this.works = this.makeWorks(map, crowd, seed);
    this.party = this.makeParty(crowd);
    this.savedSpot = this.makeSavedSpot(crowd);
    this.playersTows = this.makePlayersTows();
    // Patrol cars are leased when the law is made.
    this.law?.dispose();
    this.law = this.makeLaw(map, crowd, seed, this.gaze!);
    this.tables[BODY_KIND.cop] = this.law?.copPoses ?? null;
    this.openers.others = this.law === null ? [this.medics!.poses] : [this.law.copPoses, this.medics!.poses];
    this.seatsShotAt.hear(crowd.eventLog(), crowdSeconds);
    this.seatsShotAt.eachNotWell((car, seat, state) => this.shotSeats.adopt(car, seat, state, crowdSeconds));
    // Read from the log, so the host's ambulance is noted as gone (`AmbulanceStages.note`) and this machine sends its own.
    this.stages.hear(crowd.eventLog());
    const victim = newestCalled(crowd.eventLog());
    if ((ambulance === AMBULANCE.coming || ambulance === AMBULANCE.loading) && this.knockKnown[victim] === 1) this.traffic?.callAmbulance(this.knockX[victim]!, this.knockZ[victim]!, crowdSeconds, victim);
    this.crewUp(crowd);
  }

  /** The signage is made on the first frame and shows names while the Track debug button is on. */
  private frameSigns(map: OpenWorldMap): void {
    this.signs ??= this.ports.makeSigns(map.places);
    this.signs.update(this.ray.eyeX, this.ray.eyeZ, this.ports.signsOn(), this.sight, this.crowd === null ? null : this.unlitPlaces);
    this.feedSigns ??= this.ports.makeFeedSigns?.(map.places) ?? null;
    if (this.crowd !== null) this.feedSigns?.update(this.crowd.state, tickAt(this.crowd.crowdSeconds), this.ray.eyeX, this.ray.eyeZ, this.tvs?.channels ?? null);
  }

  /** `city`: the host's as it came over the wire, which a guest's crowd goes on from. */
  private start(map: OpenWorldMap, key: number, client: boolean, city: Uint8Array | null = null): void {
    this.stopCrowd();
    const tier = Math.floor(key / CROWD_TIER_SCALE);
    const remote = CivilianRemote.open((err) => console.error("Crush Stream civilian worker failed", err));
    this.crowd = new CivilianCrowd(map, key & CROWD_SEED_MASK, POPULATION[tier] ?? POPULATION[0], remote, true, city);
    this.cityFrom = this.crowd.crowdSeconds;
    this.crowd.aftermath.onAmbulanceCall = (x, z, seconds, victim, isPlayers) => {
      this.traffic?.callAmbulance(x, z, seconds, victim, isPlayers);
    };
    this.crowdKey = key;
    this.people.start(this.crowd);
    this.crowdHosted = !client;
    if (!client) this.grace.giveAll();
    this.ownSeed = this.ports.seed() & CROWD_SEED_MASK;
    this.seconds = client ? 0 : (this.ports.livedSeconds ?? 0);
    if (this.seconds > 0) {
      this.crowd.step(0, [], true);
      this.crowd.skipThrough(this.seconds);
    }
    this.stages.reset();
    this.seatsShotAt.reset();
    this.shotSeats.reset();
    this.serviceCars.reset();
    this.lifted.fill(0);
    this.serviceArt = this.ports.makeServices?.(this.crowd.state.litter, (x, z) => this.isLifted(x, z)) ?? null;
    this.sceneHeard = false;
    this.knockX = new Float32Array(this.crowd.poses.bodies);
    this.knockZ = new Float32Array(this.crowd.poses.bodies);
    this.knockY = new Float32Array(this.crowd.poses.bodies);
    this.knockKnown = new Uint8Array(this.crowd.poses.bodies);
    this.downUntil = new Float64Array(this.crowd.poses.bodies);
    this.auto = this.makeAuto(this.crowd, key & CROWD_SEED_MASK);
    this.fights = new StreetFights(key & CROWD_SEED_MASK, (x, z) => this.onlookers(x, z));
    this.art = this.ports.makeArt(this.crowd.poses.count);
    this.art.fades = true;
    this.animals = this.ports.makeAnimals?.(this.crowd.poses.count, this.crowd.dogs.poses.count) ?? null;
    this.life = this.ports.makeLife?.(this.crowd.poses.count, map.places) ?? null;
    this.golf = new OpenWorldGolf(map, new GolfHits(this.crowd, this.ports, {
      struck: (actor, fells) => {
        if (!this.ports.isClient()) this.law?.playerStruck(this.seconds, fells, actor);
      },
      actorPlace: (actor, out) => this.ports.actorPlace(actor, out),
      strikeActor: (victim, dirX, dirZ, fells) => this.ports.strikeActor(victim, dirX, dirZ, fells),
      met: (ray, radius, reach, out) => {
        out.aim(ray, reach);
        for (let at = 0; at < DRAWN_KINDS.length; at++) this.askKind(out, DRAWN_KINDS[at]!, null, radius);
      },
      bonked: (who, grownUp, striker) => this.hearBonk(who, grownUp, striker),
    }), new GolfHeads(this.crowd, this.headPorts(this.crowd)), this.ports.sounds);
    this.golfArt = this.ports.makeGolfBalls?.() ?? null;
    if (this.art.drawnInto !== undefined) this.life?.follow?.({ drawnInto: this.art.drawnInto.bind(this.art) });
    this.headstones = new HeadstoneSolids((grave, stands) => this.ports.headstone?.(grave, stands));
    this.punches = new Uint8Array(this.crowd.poses.bodies);
    this.punchedAt = new Float64Array(this.crowd.poses.bodies).fill(-Infinity);
    this.walkerBlows = 0;
    this.walkerBlowAt = -Infinity;
    if (this.ports.bodies !== undefined) this.bodies = new OpenWorldBodies(this.ports.bodies, map.places, this.crowd.poses.bodies, this.ports.tier() === POPULATION_TIER.phone ? BODY_COUNT.phone : BODY_COUNT.desktop);
    const crowd = this.crowd;
    if (this.bodies !== null) this.bodies.fell = (civilian, x, z, runner) => crowd.raiseFall(civilian, x, z, this.isForWitnesses(crowd, civilian, x, z, runner));
    this.gaze = new OpenWorldGaze(crowd.poses.count, map, { cars: () => this.ports.cars(), foot: (out) => this.ports.foot(out), lineOfSight: this.ports.law?.lineOfSight ?? null });
    if (this.art !== null) this.art.gaze = this.gaze.gaze;
    this.minds = new OpenWorldMinds(crowd.poses.count);
    this.mindsAuto = false;
    const gaze = this.gaze;
    this.unhook = this.ports.hookWallHits((closing, x, z) => {
      crowd.noteWallHit(closing, x, z);
      gaze.noteWallHit(closing, x, z);
    });
    this.startTraffic(map, client);
    this.doors = new OpenWorldCarDoors(crowd.state.capacity, crowd.state, () => this.traffic);
    const stooped = map.places.filter((place) => place.doorNode >= 0 && hasStoop(place));
    crowd.stoops = new Stoops([...homeFrontages(stooped), ...backFrontages(stooped)], Array.from(stooped, (place) => place.doorNode));
    if (this.art !== null) this.art.stoops = crowd.stoops;
    if (this.animals !== null) this.animals.stoops = crowd.stoops;
    this.closedPlaces = new Uint8Array(crowd.state.index.placeCount);
    this.tvs = new HomeTvs(crowd.state.index.placeCount);
    this.darkPlaces = new Uint8Array(crowd.state.index.placeCount);
    this.unlitPlaces = new Uint8Array(crowd.state.index.placeCount);
    const { power } = crowd.state;
    this.darkBlocks = new Uint8Array(power.blocks);
    this.polesDown = new Uint8Array(power.blocks);
    this.polesTold = Uint8Array.from({ length: power.blocks }, (_, block) => (power.isPoleDown(block) ? 1 : 0));
    this.works = client ? null : this.makeWorks(map, crowd, key & CROWD_SEED_MASK);
    this.party = client ? null : this.makeParty(crowd);
    this.savedSpot = this.makeSavedSpot(crowd);
    this.playersTows = client ? null : this.makePlayersTows();
    this.repoWords = this.ports.playersCars === undefined ? null : new RepoWords(this.ports.playersCars);
    this.law = this.makeLaw(map, crowd, key & CROWD_SEED_MASK, gaze);
    this.medics = new OpenWorldMedics(gaze.follow(this.ports.makeArt(MEDICS.count), MEDICS.count));
    this.crewUp(crowd);
    this.openers.others = this.law === null ? [this.medics.poses] : [this.law.copPoses, this.medics.poses];
    this.players = new OpenWorldPlayers(crowd.poses.bodies);
    this.doings = new OpenWorldDoings({
      players: this.players,
      seats: () => this.ports.seats(),
      animalAt: (civilian, out) => this.animalAt(civilian, out),
      counterAt: (place) => map.places[place]?.counter,
      ways: () => this.ways,
      crowdSeconds: () => crowd.crowdSeconds,
      slotOf: (car) => this.playerSlot(car),
      host: this.ports.bodies ?? null,
      pet: (civilian, seconds, x, z, liked) => this.stroke(civilian, seconds, x, z, liked),
      feed: (civilian, held, player) => this.feedAnimal(civilian, held, player),
      downedAt: (who, out) => this.downed !== null && this.downed.at(who, out) !== DOWN.no,
      helpUp: (who, player) => this.downed?.helpUp(who, player),
      callFor: (who) => this.downed?.callFor(who),
    });
    this.downed = this.makeDowned(crowd, this.players);
    this.playersArt = this.ports.makeArt(MAX_CARS);
    this.playersArt.gaze = this.players.turns;
    this.playersArt.dressOf = (row, out) => copyLook(this.ports.playerLook(row), out);
    const tables = [crowd.poses, this.players.poses, this.law?.copPoses ?? null, this.medics.poses];
    this.tables = tables;
    if (this.bodies !== null) this.bodies.tables = tables;
    this.shared = new OpenWorldShared(crowd.poses.bodies, {
      bodies: this.bodies,
      host: this.ports.bodies ?? null,
      tables,
      sight: this.culling.sight,
      floors: { holdFloorAt: (x, z) => this.interiors?.holdFloorAt(x, z) },
      ports: {
        lookOf: (kind, id, out) => {
          if (kind === BODY_KIND.player) return copyLook(this.ports.playerLook(id), out);
          dressOfRow(tables[kind]!, id, out);
        },
        throwFigure: (strike, look, life) => {
          const flown = this.flownDummy(strike.guard);
          return flown >= 0 ? flown : this.ports.throwFigure(strike, look, life);
        },
        removeFigure: (slot, spawn) => this.ports.removeFigure(slot, spawn),
        spawnOf: (slot) => this.ports.spawnOf(slot),
      },
    });
    if (client) crowd.hear(this.heardEvents);
  }

  /** The lights are drawn on every peer; the cars are the host's and the solo player's. */
  private startTraffic(map: OpenWorldMap, client: boolean): void {
    const host = this.ports.traffic;
    if (host === undefined) return;
    this.lights = host.makeLights();
    const spots = buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT)));
    this.crowd!.bonnets = makeBonnets(() => this.ports.cars());
    // The traffic builds the same table from the same layout, so its space numbers are these.
    this.crowd!.driverDoors = makeDriverDoors(map.places, this.crowd!.state, spots, groundUnderCars, (owner, pose, door) => {
      // The machine that runs the cars reads the one that stands for her, whose body may not be hers.
      if (this.traffic !== null) return this.traffic.clipSpot(owner, pose.x, pose.z, pose.yaw, this.ray.eyeX, this.ray.eyeZ) >= 0 && this.traffic.carPoseOf(owner, pose);
      const spot = clientCarSpot(this.ports.cars(), spots, owner, door, pose);
      if (spot < 0) return false;
      carPoseAtSpot(spots, spot, owner, groundUnderCars, pose);
      return true;
    });
    if (!client) this.startCars(map, this.crowd!);
  }

  /** The city's cars, which only the machine that runs them has: the traffic, the residents' drives it takes, its patrol cars and its ambulances. */
  private startCars(map: OpenWorldMap, crowd: CivilianCrowd): void {
    const host = this.ports.traffic;
    if (host === undefined) return;
    const phone = this.ports.tier() === POPULATION_TIER.phone;
    const { capacity } = crowd.state;
    this.feed = {
      legs: { count: 0, resident: new Int32Array(capacity), fromPlace: new Int32Array(capacity), toPlace: new Int32Array(capacity), arriveSeconds: new Float64Array(capacity) },
      parked: { count: 0, resident: new Int32Array(capacity), place: new Int32Array(capacity) },
      aboard: this.people,
    };
    const device = phone ? "phone" : "desktop";
    this.traffic = new OpenWorldTraffic(map.places, host, this.sight, { movers: MOVER_CARS[device], kerb: KERB_CARS[device], patrol: PATROL_CARS[device], ambulance: AMBULANCE_CARS[device], service: SERVICE_CARS[device] }, this.feed, this.serviceCars.desk(map, crowd, this.people), this.towDesk(crowd), this.repoDesk(crowd));
    this.traffic.darken(this.isCrossingDark);
    // The dogs' rows come after the people's: one that trots home by itself crosses the road too.
    const { bodies: count, x, z, yaw, speed, shown } = crowd.poses;
    this.traffic.setPeople({ count, x, z, yaw, speed, shown });
    this.traffic.setWalkers(crowd.walkers);
    this.traffic.horns.onHonk = (car) => {
      const at = this.ports.cars()[car]!.group.position;
      this.carHorns.tell(crowd, this.sight, car, at.x, at.z);
    };
    this.traffic.setTempers((resident) => traitOf(crowd.state, resident, TRAIT.aggression));
    this.traffic.setSpareTime(() => this.people.spareTime());
    this.traffic.onAmbulanceLoaded((victim) => this.removeVictim(victim));
    host.setFreeDrivers(this.traffic);
  }

  isTowTruck(id: number): boolean {
    return this.traffic?.isTowTruck(id) === true;
  }

  private towDesk(crowd: CivilianCrowd): TowDesk | null {
    const cable = this.ports.towCable;
    if (cable === undefined) return null;
    return {
      ...cable,
      door: () => this.garageDoor.open,
      isReported: (x, z) => this.law?.reportsStray(x, z) === true || this.ambulancePasses(x, z),
      driver: () => this.people.towDriver(),
      takeOut: (index, driver) => {
        this.serviceCars.tell(crowd, TOW_CAR, index);
        this.people.takeTowTruck(index, driver);
      },
      comeIn: (index) => this.people.leaveTowTruck(index),
      gone: () => this.serviceCars.tell(crowd, TOW_CAR, -1),
    };
  }

  private repoDesk(crowd: CivilianCrowd): RepoDesk | null {
    const cable = this.ports.towCable;
    if (cable === undefined) return null;
    const isInKept = (car: number): boolean => {
      const { x, z } = this.ports.cars()[car]!.group.position;
      return this.keeperAt(x, z) >= 0;
    };
    return {
      ...cable,
      isDue: (seconds) => {
        const hour = hourOfDay(tickAt(seconds), crowd.state.startHour);
        return hour >= REPO_HOURS.from && hour < REPO_HOURS.last;
      },
      driver: () => this.people.repoDriver(),
      takeOut: (index, driver) => {
        this.serviceCars.tell(crowd, REPO_CAR, index);
        this.people.takeTowTruck(index, driver, EVENT_KIND.repoOut);
      },
      comeIn: (index) => this.people.leaveTowTruck(index),
      gone: () => this.serviceCars.tell(crowd, REPO_CAR, -1),
      mayTow: (owner) => isFairGame(crowd.state, owner) && !isTowed(crowd.state, owner),
      hooked: (owner) => crowd.raiseEvent(EVENT_KIND.repoed, owner),
      hasPaid: (owner) => isPayingRita(crowd.state, owner, tickAt(crowd.crowdSeconds)),
      playersCar: (isFit) => this.playersTows?.pick(this.today(crowd), (car) => isFit(car) && this.traffic?.tow?.target !== car, isInKept) ?? -1,
      isKept: (x, z) => this.keeperAt(x, z) >= 0,
      isWatched: (car) => this.playersTows?.isWatched(car) === true,
      isChased: (car) => this.playersTows?.isChased(car) === true,
      isDriven: (car) => this.ports.playersCars?.isDriven(car) === true,
      hookedPlayers: (car) => {
        this.playersTows?.hooked(this.today(crowd));
        crowd.raiseEvent(EVENT_KIND.repoCar, car);
      },
      keepsPlayers: (car) => this.playersTows?.lookOut(car),
      isStopped: (x, z) => this.law?.reportsStray(x, z) === true,
      fined: () => {
        const rita = ritaOf(crowd.state);
        if (rita < 0) return;
        crowd.raiseEvent(EVENT_KIND.repoFined, rita);
        crowd.raiseNews(NEWS.ritaFined, rita, repoLot(crowd.state));
      },
      dropped: (owner) => void crowd.raiseEvent(EVENT_KIND.repoLost, owner),
      isTowed: (owner) => isTowed(crowd.state, owner),
      gotBack: (car, end) => this.carGotBack(crowd, car, end),
    };
  }

  /** Who keeps the parking space at (x, z) for himself, -1 for nobody. */
  private readonly keeperAt = (x: number, z: number): number => this.savedSpot?.ownerAt(x, z) ?? -1;

  private makePlayersTows(): PlayersTows | null {
    const { playersCars, law } = this.ports;
    if (playersCars === undefined) return null;
    const street: StreetView = {
      isChased: (actor, car) => this.law !== null && (this.law.chaseOf(car, this.bustScratch) || this.law.footChaseOf(this.bustScratch, actor)),
      isWallBetween: (x0, z0, x1, z1) => law?.lineOfSight(x0, z0, x1, z1) === false,
    };
    return new PlayersTows(playersCars, street, () => this.ports.cars());
  }

  private today(crowd: CivilianCrowd): number {
    return dayOf(tickAt(crowd.crowdSeconds), crowd.state.startHour);
  }

  /** Host: Rita has a player's car no more, `end` says why (`REPO_ENDS`); the city talks of it if he took it from her. */
  private carGotBack(crowd: CivilianCrowd, car: number, end: number): void {
    const tows = this.playersTows;
    if (tows === null) return;
    const actor = tows.driverOf(car);
    const isThere = isAtHerLot(crowd.state, ritaOf(crowd.state), tickAt(crowd.crowdSeconds));
    const how = end === REPO_ENDS.atLot ? tows.gotBack(car, isThere) : end === REPO_ENDS.offTheHook ? GOT_BACK.offTheHook : GOT_BACK.dropped;
    crowd.raiseEvent(EVENT_KIND.repoBack, backSubject(car, how));
    const { x, z } = this.ports.cars()[car]!.group.position;
    if (how !== GOT_BACK.paid && how !== GOT_BACK.dropped && actor >= 0) this.raiseDeed(crowd, NEWS.tookBack, actor, x, z);
  }

  /** Whether the ambulance, on its way with its crew in it, has (x, z) in plain sight as a cop would. */
  private ambulancePasses(x: number, z: number): boolean {
    const { traffic } = this;
    if (traffic === null || traffic.ambulanceState() === AMBULANCE.loading) return false;
    const car = traffic.snaps[traffic.ambulanceCar()];
    return car !== undefined && car.alive && hypot2(car.x - x, car.z - z) <= COP_SIGHT && this.ports.law?.lineOfSight(car.x, car.z, x, z) !== false;
  }

  private stopTraffic(): void {
    this.ports.traffic?.setFreeDrivers(null);
    this.traffic?.dispose();
    this.traffic = null;
    this.doors = null;
    this.feed = null;
    this.lights?.dispose();
    this.lights = null;
  }

  private makeSavedSpot(crowd: CivilianCrowd): SavedSpot | null {
    const { chair } = this.ports;
    return chair === undefined ? null : new SavedSpot(crowd, chair, buildParkingSpots(buildRoadNetwork(openWorldGeometry(LAYOUT))), {
      isSeen: this.seesSpot,
      saveSpace: (spot, resident) => this.traffic === null || this.traffic.saveSpace(spot, resident),
      holdCar: (resident) => this.traffic?.haltFor(resident),
    });
  }

  /** Whether any player has the spot in view or could turn to it. */
  private readonly seesSpot = (x: number, z: number): boolean => this.sight.seen(x, z, REPAIR_SEEN_M) || this.sight.somePlayerCouldSee(x, z, REPAIR_SEEN_M);

  private makeParty(crowd: CivilianCrowd): StreetParty | null {
    const { repairs } = this.ports;
    return repairs === undefined ? null : new StreetParty(crowd.state, repairs, this.seesSpot);
  }

  /** The crew, with this machine's eyes and wherever a guest could look from; none without a course to mend. */
  private makeWorks(map: OpenWorldMap, crowd: CivilianCrowd, seed: number): CityWorks | null {
    const { repairs, law } = this.ports;
    if (repairs === undefined) return null;
    const eyes = {
      seen: this.seesSpot,
      anyoneNear: (x: number, z: number) => this.culling.anyoneNear(x, z, this.ray.eyeX, this.ray.eyeZ),
    };
    return new CityWorks(crowd, map, repairs, eyes, law?.lineOfSight ?? null, seed);
  }

  /** The police, made after the traffic (they lease its cars); none where the engine gives no law ports. */
  private makeLaw(map: OpenWorldMap, crowd: CivilianCrowd, seed: number, gaze: OpenWorldGaze): OpenWorldLaw | null {
    const extra = this.ports.law;
    if (extra === undefined) return null;
    return new OpenWorldLaw(map, crowd, { sounds: this.ports.sounds, isDark: this.isCrossingDark, crew: () => this.works, savedSpot: () => this.savedSpot, shared: () => this.shared, now: () => this.ports.now(), threw: (person, slot) => this.shared?.threw(person, slot), leaveBody: (person, strike) => this.bodies?.leave(person, strike) ?? -1, makeArt: (capacity) => gaze.follow(this.ports.makeArt(capacity), capacity), throwFigure: (strike, look) => this.ports.throwFigure(strike, look), anyoneNear: (x, z) => this.culling.anyoneNear(x, z, this.ray.eyeX, this.ray.eyeZ), traffic: () => this.traffic, getaway: getawayPorts({ traffic: () => this.traffic, riders: (car) => this.cityRiders(car), putOut: (car, seat, how) => this.putOut(car, seat, how), getawayCarOf: (resident) => this.people.getawayCarOf(resident) }), ownerOf: (carIndex) => this.traffic?.cityOwnerOf(carIndex) ?? -1, solids: () => extra.solids(), hurdles: extra.hurdles, hunters: extra.hunters, driverActor: (carIndex) => this.ports.driverOf(carIndex), driverOut: (carIndex, how) => this.putOut(carIndex, SEAT_DRIVER, how), playerBusted: (carIndex, seconds) => extra.playerBusted(carIndex, seconds), sirens: (carIndex, on) => extra.sirens(carIndex, on), seatTable: () => this.ports.seatTable(), doorBlocked: (carIndex, far) => this.ports.exitSide(carIndex, far ? -DRIVER_SIDE : DRIVER_SIDE, false) === 0, lineOfSight: extra.lineOfSight, actorPlace: (actor, out) => this.ports.seated?.(actor) !== true && this.ports.actorPlace(actor, out), ownActor: () => this.ports.ownActor(), graced: (actor) => this.grace.has(actor), placeCarNear: (actor, x, z, yaw) => this.ports.placeCarNear(actor, x, z, yaw), footArrest: extra.footArrest, actorDoes: (actor, out) => extra.actorDoes(actor, out), fells: (actor, vx, vy, vz) => extra.fells(actor, vx, vy, vz), cars: () => this.ports.cars() }, seed);
  }

  /** Where civilian (or, `cop`, foot cop) `id` really is into `out` when that is not where the crowd (the law) has them: a body that fell or hangs on a cable, a figure thrown and lying, somebody run down whom nothing lies for here. */
  private strayedAt(cop: boolean, id: number, out: { x: number; y: number; z: number }): boolean {
    const crowd = this.crowd;
    if (crowd === null) return false;
    if (this.bodies?.strayed(personOf(cop ? BODY_KIND.cop : BODY_KIND.civilian, id, crowd.poses.bodies), out) === true) return true;
    if (this.shared?.dummyAt(personOf(cop ? BODY_KIND.cop : BODY_KIND.civilian, id, crowd.poses.bodies), out) === true) return true;
    if (cop || crowd.poses.shown[id] === 1 || !(crowd.crowdSeconds < this.downUntil[id]!)) return false;
    out.x = crowd.poses.x[id]!;
    out.y = crowd.poses.feetY[id]!;
    out.z = crowd.poses.z[id]!;
    return true;
  }

  /** The Auto camera over this crowd: its cars (the traffic's drivers), its foot cops and the viewers' own cars left out. */
  private makeAuto(crowd: CivilianCrowd, seed: number): OpenWorldAuto {
    const rooms = new RoomSolids(this.map!);
    const auto = new OpenWorldAuto(
      {
        crowd: () => this.crowd,
        cops: () => this.law?.copPoses ?? null,
        suspectOf: (cop) => this.law?.suspectOf(cop) ?? null,
        residentAt: (carIndex) => this.traffic?.residentOf(carIndex) ?? this.people.getawayDriverOf(carIndex),
        isGetaway: (carIndex) => this.people.getawayDriverOf(carIndex) >= 0,
        cars: () => this.ports.cars(),
        ambulanceCar: () => this.ambulanceCar(),
        ambulanceState: () => this.ambulanceState(),
        ambulanceVictim: () => this.traffic?.ambulanceVictim() ?? -1,
        strayedAt: (cop, id, out) => this.strayedAt(cop, id, out),
        isPlayerCar: (carIndex) => this.ports.cull.playerCars().includes(this.ports.cars()[carIndex]!),
        peerName: (carIndex) => this.ports.peerName(carIndex),
      },
      { residents: crowd.poses.bodies, cops: FOOT_COP_COUNT, cars: MAX_CARS, events: EVENT_LOG_CAPACITY },
      seed,
      (x, y, z) => rooms.at(x, y, z),
    );
    if (this.autoWanted) auto.begin();
    return auto;
  }

  /** Whether this machine is a guest with a fresh frame of the host's people: the host's ragdolls come in its records, and this machine throws none of its own. */
  private hosted(): boolean {
    return this.ports.isClient() && this.shared !== null && this.shared.fresh(this.ports.now());
  }

  /** The bodies' step, and what it leaves of the leashes: one whose dog is down or on a cable, here or on the host's machine, is let go. */
  private stepBodies(crowd: CivilianCrowd, dt: number): void {
    const { poses, dogs } = crowd;
    if (this.bodies !== null) {
      this.bodies.posed = this.savedSpot?.atChair ?? -1;
      this.bodies.passersHaveBodies = this.passersHaveBodies;
    }
    this.bodies?.step(poses, this.ray.eyeX, this.ray.eyeZ, crowd.crowdSeconds, dt, this.sight);
    for (let dog = 0; dog < dogs.loose.length; dog++) dogs.loose[dog] = this.shared!.isAstray(poses.count + dog) ? 1 : 0;
  }

  private throwStruck(crowd: CivilianCrowd): void {
    const strikes = crowd.takeStrikes();
    for (let at = 0; at < strikes.length; at++) {
      const strike = strikes[at]!;
      this.gaze?.noteKnock(strike.x, strike.z);
      this.ports.thrown?.(strike.guard, strike.x, strike.y, strike.z);
      this.art?.cut?.(strike.guard);
      const driver = strike.car < 0 ? -1 : this.ports.driverOf(strike.car);
      if (driver >= 0) this.noteHarm(crowd, driver, strike.x, strike.z);
      this.downUntil[strike.guard] = crowd.crowdSeconds + DOWNED_LIFE_SECONDS;
      this.noteKnockSpot(strike);
      if (this.bodies?.knock(strike) === true) {
        this.law?.noteStrike(strike);
        continue;
      }
      if (!this.hosted() && this.culling.anyoneNear(strike.x, strike.z, this.ray.eyeX, this.ray.eyeZ)) {
        const look: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
        dressOfRow(crowd.poses, strike.guard, look);
        this.shared?.threw(strike.guard, this.ports.throwFigure(strike, look, DOWNED_LIFE_SECONDS));
      }
      this.law?.noteStrike(strike);
    }
  }

  /** One drawn frame of the residents who go in and come out. */
  fadeFrame(dt: number, doors: FadeDoors): void {
    this.art?.fadeFrame?.(dt, doors);
  }

  private makeDowned(crowd: CivilianCrowd, players: OpenWorldPlayers): OpenWorldDowned {
    const downed = new OpenWorldDowned({
      crowd,
      players,
      bodies: () => this.bodies,
      shared: () => this.shared,
      law: () => this.law,
      liesUntil: () => this.downUntil,
      roped: (slot) => this.ports.bodies?.roped(slot) === true,
      ownCar: () => this.ports.ownCarIndex(),
      foot: (out) => this.ports.foot(out),
      peerName: (car) => this.ports.peerName(car),
      harmedBy: (car) => this.harmedBy(car),
      isClient: () => this.ports.isClient(),
      raiseOwn: () => this.ports.raiseWalker(),
    });
    if (this.bodies !== null) this.bodies.handNear = (x, z) => downed.isHandNear(x, z);
    return downed;
  }

  /** What draws the residents; null with no city about. */
  residentsDrawn(): THREE.Object3D | null {
    return this.art?.group ?? null;
  }

  /** The ambulance's crew for the traffic this machine has; it waits for them. */
  private crewUp(crowd: CivilianCrowd): void {
    if (this.traffic === null || this.medics === null) return;
    this.ambulanceCrew = new AmbulanceCrew(crowd, this.medics, this.ports.law?.lineOfSight ?? null, {
      lying: (victim, out) => this.strayedAt(false, victim, out),
      lift: (victim) => this.removeVictim(victim),
      away: (medic, out) => this.bodies?.strayed(personOf(BODY_KIND.medic, medic, crowd.poses.bodies), out) === true,
    });
    this.traffic.setAmbulanceCrew(this.ambulanceCrew.isOut);
  }

  /** How the driver of car `carIndex` looks: one of the city's as she is, the ambulance's in scrubs; null: nobody the city knows. */
  driverLook(carIndex: number): DriverLook | null {
    const isAmbulance = carIndex === this.ambulanceCar() && !this.people.isPlayers(carIndex);
    return isAmbulance && this.medics !== null ? this.medics.driver : this.people.driverLook(carIndex);
  }

  /** The ambulance has loaded this civilian and is leaving: whatever lies for her (her live body, or the dummy thrown for her) goes. */
  private removeVictim(victim: number): void {
    if (victim < 0 || this.crowd === null || this.shared === null || victim >= this.crowd.poses.bodies) return;
    this.downUntil[victim] = 0;
    if (this.bodies?.remove(victim) === true) return;
    this.shared.took(victim);
  }

  private noteKnockSpot(strike: FigureStrike): void {
    const resident = strike.guard;
    if (resident < 0 || resident >= this.knockKnown.length) return;
    this.knockX[resident] = strike.x;
    this.knockY[resident] = strike.y;
    this.knockZ[resident] = strike.z;
    this.knockKnown[resident] = 1;
  }

  /** A client: the ambulance as the host's log has it, and, when a call comes, the medics put where the person down lay (else beside the ambulance's car). */
  private hearAmbulance(crowd: CivilianCrowd): void {
    const log = crowd.eventLog();
    this.stages.hear(log);
    if (this.stages.state === 0) {
      this.sceneHeard = false;
      return;
    }
    if (this.sceneHeard) return;
    this.sceneHeard = true;
    const resident = newestCalled(log);
    if (resident >= 0 && resident < this.knockKnown.length && this.knockKnown[resident] === 1) {
      this.medics?.call(this.knockX[resident]!, this.knockZ[resident]!, true, this.knockY[resident]!);
      return;
    }
    const car = this.ports.cars()[this.stages.car];
    if (car !== undefined) this.medics?.call(car.group.position.x, car.group.position.z, true);
  }

  /** The panel keeps the object it had while the text is the same, so the HUD sees no change. */
  private keepIfSame(next: LookText | null): LookText | null {
    const previous = this.text;
    if (previous === null || next === null) return next;
    return previous.title === next.title && previous.lines.length === next.lines.length && previous.lines.every((line, at) => line === next.lines[at]) ? previous : next;
  }
}
