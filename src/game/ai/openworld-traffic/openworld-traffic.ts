import { hypot2 } from "../../kernel/physics-core.js";
import { SEAT_DRIVER } from "../../vehicle/car-seats.ts";
import { CAR_STYLES, type CarStyleId } from "../../vehicle/car-variants.ts";
import { carDoorSpot, type DoorSpot } from "../civilians/civilian-car-door.ts";
import { MAX_CARS } from "../../scenes/fleet.ts";
import type { DriveInput } from "../../vehicle/car-drive.ts";
import type { DarkAt } from "../../vehicle/street-lamps.ts";
import { LAYOUT } from "../../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../../world/openworld/openworld-layout.ts";
import { buildParkingSpots, driverDoorPoint, KERB_CANDIDATES, kerbSpotsNear, nearestFreeSpot, residentSpotAt, spotAt, type ParkingSpots } from "../../world/openworld/openworld-parking.ts";
import { spawnSeats } from "../../world/openworld/openworld-spawn.ts";
import { buildRoadNetwork, type RoadNetwork } from "../../world/openworld/openworld-roads.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { blankAiCar, type AiCar } from "../derby-ai.ts";
import { AMBULANCE, AmbulanceService } from "./ambulance.ts";
import { CityServices, type ServiceDesk } from "./city-services.ts";
import type { Horns } from "./horns.ts";
import { KerbCars } from "./kerb-cars.ts";
import { isWreck, LEASE, MoverFleet, type DrivenCar } from "./mover-fleet.ts";
import { carPoseAtSpot, residentBody, type ResidentCarPose } from "./traffic-look.ts";
import { maskSeatSpaces } from "./spawn-mask.ts";
import { RedLightWatch } from "./red-light-watch.ts";
import { EVERYDAY_BODIES, FEED_SECONDS, SERVICE_CARS } from "./traffic-constants.ts";
import { type RepoDesk, RepoTruck } from "./repo-truck.ts";
import { TowTruck, type TowDesk } from "./tow-truck.ts";
import { TrafficDriver } from "./traffic-driver.ts";
import { lightPhase } from "./traffic-lights.ts";
import { CARLESS, heldByHuman, RESIDENT_CAPACITY, spotBlocked, STANDING, type TrafficCar, type TrafficContext, type TrafficPorts } from "./traffic-ports.ts";
import type { CommuterFeed, PeopleField, TrafficSight, WalkerField } from "./traffic-sight.ts";

export type { DrivenCar } from "./mover-fleet.ts";

/** What the free-roam lobby asks of whoever drives its cars: once a slice the cars as they are, then per car what it does (null: nobody drives it). */
export type FreeDrivers = {
  drive(cars: readonly TrafficCar[]): void;
  inputOf(id: number, dt: number): DriveInput | null;
  /** Car `id` is theirs to place and put away: the lobby never stands it on its spawn, nor wakes it. */
  owns(id: number): boolean;
};

/** Called (host and solo only) when car `carIndex` at (x, z) crosses a stop bar against its signal at crowd time `seconds`. */
type RedLightListener = (carIndex: number, x: number, z: number, seconds: number) => void;

/** How many cars of each kind the open world has (`MOVER_CARS`, `KERB_CARS`, `PATROL_CARS`, `AMBULANCE_CARS`, `SERVICE_CARS` by device); the patrol cars are the last of the movers, the ambulances just before them, the services' before those. */
type TrafficSize = { movers: number; kerb: number; patrol: number; ambulance: number; service: number };
/** The body under the bus's and the rubbish truck's own. */
const SERVICE_BODY: CarStyleId = "pickup";

/** Crowd seconds a clip holds the kerb car brought for it: the clip's 2.5 s and the walk off. */
const CLIP_HOLD_SECONDS = 4;
/** Somebody on the run goes for her own car from this far (m), for another's from this far, and it is kept for her this long (s) each time she asks. */
const OWN_CAR_NEAR = 45;
const CAR_NEAR = 25;
const KEPT_SECONDS = 4;
/** A car with another right ahead of it is as good to her as one so much (m) farther off that she can simply drive away in: about what rolling back and swinging round costs her. */
const HEMMED_COST = 10;
/** Somebody running past a car keeps this far (m) from its middle. */
const CAR_ROUND = 2.2;

/**
 * The open world's cars: real cars of the field that drive its streets (ambient traffic, residents' commutes, patrols), stop at the signals and park in the kerb spaces, and real cars that
 * stand at the kerb near the players. Host and solo only: the cars are sim cars, so a client gets them in the host's snapshots like every other. Pool ids follow the seated cars; a peer that takes one
 * of them takes the car.
 */
export class OpenWorldTraffic {
  readonly parkingSpots: ParkingSpots;
  readonly network: RoadNetwork;
  private readonly places: readonly Place[];
  private readonly feed: CommuterFeed | null;
  private readonly context: TrafficContext;
  private readonly movers: MoverFleet;
  private readonly kerb: KerbCars;
  private readonly watch: RedLightWatch;
  private readonly driver: TrafficDriver;
  private readonly ambulance: AmbulanceService;
  /** The bus, the rubbish truck and the street sweeper; null where nobody runs any. */
  readonly services: CityServices | null;
  /** Whether car `id` is a tow truck of the city's at work: it stands on its brakes or drives, whatever hangs on its cable. */
  isTowTruck(id: number): boolean {
    return this.tow?.carIndex === id || this.repo?.carIndex === id;
  }

  /** Which drivers honk. */
  readonly horns: Horns;
  /** The garage's tow truck; null where nobody runs one. */
  readonly tow: TowTruck | null;
  /** Rita Repo's; null where nobody runs one, and on a phone, whose one service car is spoken for. */
  readonly repo: RepoTruck | null;
  private readonly listeners: RedLightListener[] = [];
  private closedLanes: readonly number[] = [];
  /** 1 for a space held only because its street is closed. */
  private readonly keptFree: Uint8Array;
  private readonly legKey = new Float64Array(RESIDENT_CAPACITY).fill(-1);
  private readonly candidates = new Int32Array(KERB_CANDIDATES);
  /** Per resident, the place whose door her claim was made at (`claimFor`, a trip's end), so a fallback is judged by her own door; -1: a clip's space, the brain's own pick for her, never moved for another. */
  private readonly claimPlace = new Int32Array(RESIDENT_CAPACITY).fill(-1);
  /** The one space kept for somebody whose car is out (`saveSpace`; -1: none), and for whom. */
  private savedSpace = -1;
  private savedFor = -1;
  private readonly first: number;
  private readonly total: number;
  /** The ids of the cars that go out on a call, `patrolFrom` up to `patrolEnd`: the ambulances, then the patrol cruisers. */
  private readonly patrolFrom: number;
  /** The ids of the city's service cars, `serviceFrom` up to `patrolFrom`. */
  private readonly serviceFrom: number;
  private readonly patrolEnd: number;
  /** How many of them, the last ones, are the law's. */
  private readonly patrolCount: number;
  private sinceFeed = 0;
  /** How many spaces no car stands in because a start seat's doors or car are beside them (`maskSeatSpaces`). */
  readonly maskedSpaces: number;

  constructor(places: readonly Place[], ports: TrafficPorts, sight: TrafficSight, size: TrafficSize, feed: CommuterFeed | null, desk: ServiceDesk | null = null, tow: TowDesk | null = null, repo: RepoDesk | null = null) {
    const network = buildRoadNetwork(openWorldGeometry(LAYOUT));
    const spots = buildParkingSpots(network);
    this.network = network;
    this.parkingSpots = spots;
    this.keptFree = new Uint8Array(spots.count);
    this.places = places;
    this.feed = feed;
    let first = 1;
    for (let id = 1; id < ports.cars().length; id++) if (ports.seated(id) || ports.ridden(id)) first = id + 1;
    const movers = Math.min(size.movers, MAX_CARS - first);
    const kerb = Math.min(size.kerb, MAX_CARS - first - movers);
    const patrol = Math.min(size.patrol, movers);
    const ambulance = Math.min(size.ambulance, movers - patrol);
    const service = Math.min(size.service, movers - patrol - ambulance);
    this.patrolCount = patrol;
    this.first = first;
    this.total = movers + kerb;
    this.patrolFrom = first + movers - patrol - ambulance;
    this.serviceFrom = this.patrolFrom - service;
    this.patrolEnd = first + movers;
    // New pool cars are built as their slot's everyday body at once: built from the fleet's mix and then worn, about half were built twice.
    ports.ensureCars(first + this.total, this.bodyOf);
    if (patrol > 0) ports.markPolice(this.patrolEnd - patrol, patrol);
    this.wearEverydayBodies(ports);
    for (let id = first; id < first + this.total; id++) ports.putAway(id);
    const sightBase = sight.claim(this.total + 1);
    this.context = {
      network,
      spots,
      taken: new Uint8Array(spots.count),
      standing: new Uint8Array(spots.count),
      residentSpot: new Int32Array(RESIDENT_CAPACITY).fill(-1),
      ports,
      sight,
      humans: new Uint8Array(MAX_CARS),
      movers,
      sightBase,
      probe: sightBase + this.total,
      snaps: Array.from({ length: MAX_CARS }, (_, id) => ({ ...blankAiCar(id), alive: false })),
      first,
      walkers: null,
    };
    // A masked space is held for good: the movers, the residents and the kerb all pass it by as they do a taken one.
    this.maskedSpaces = maskSeatSpaces(spots, spawnSeats(openWorldGeometry(LAYOUT)), this.context.taken);
    this.refreshSnaps(ports.cars());
    this.driver = new TrafficDriver(network);
    this.watch = new RedLightWatch(network, this.driver.unlit);
    this.horns = this.driver.horns;
    this.movers = new MoverFleet(this.context, first, movers, patrol, ambulance, service, this.driver);
    this.ambulance = new AmbulanceService(this.context, this.movers);
    const transit = desk?.city.transit ?? null;
    this.services = desk === null || transit === null ? null : new CityServices(this.context, this.movers, desk, transit, this.driver);
    this.kerb = new KerbCars(this.context, first + movers, kerb);
    this.tow = tow === null || service === 0 ? null : new TowTruck(this.context, this.movers, this.kerb, this.driver, tow, (id) => this.repo?.has(id) === true);
    this.repo = repo === null || service < SERVICE_CARS.desktop ? null : new RepoTruck(this.context, this.movers, this.kerb, this.driver, repo);
  }

  /** The lights where `isDark` have no power: every such junction is a four-way stop. */
  darken(isDark: DarkAt): void {
    const { junctionX, junctionZ } = this.network;
    const { unlit } = this.driver;
    for (let junction = 0; junction < unlit.length; junction++) unlit[junction] = isDark(junctionX[junction]!, junctionZ[junction]!) ? 1 : 0;
  }

  /** The people on the streets (the crowd's poses): every car stops for one on its way, at a crossing or in the lane; null: none are known. */
  setPeople(people: PeopleField | null): void {
    this.driver.people = people;
  }

  /** The bodies on foot the crowd steps round (`CivilianCrowd.walkers`: the players, standing or lying, the foot cops and the medics): every car stops for one in its lane as for a person, and none is put on one; null: none are known. */
  setWalkers(walkers: WalkerField | null): void {
    this.driver.walkers = walkers;
    this.context.walkers = walkers;
  }

  /** How hot-headed resident `resident` is, 0 to 1 (`temperOf`): how soon he turns back where a street is shut. */
  setTempers(temperOf: (resident: number) => number): void {
    this.movers.temperOf = temperOf;
  }

  /** The longest time (s) anybody of the city has for a drive about town now (`spareTime`): a car goes about only on a trip that fits it. */
  setSpareTime(spareTime: () => number): void {
    this.movers.spareTime = spareTime;
  }

  /** How far (m) ahead of (x, z) along `yaw` the way is clear of people within `side` m of that line, `look` at most. */
  clearOfPeople(x: number, z: number, yaw: number, look: number, side: number): number {
    return this.driver.clearOfPeople(x, z, yaw, look, side);
  }

  /** The phase and stage junction `junction` shows at crowd time `seconds` (`lightPhase`). */
  lightPhase(junction: number, seconds: number): number {
    return lightPhase(junction, seconds);
  }

  /** Calls `listener` for every car that runs a red until the returned function is called. */
  onRedLightRun(listener: RedLightListener): () => void {
    this.listeners.push(listener);
    return () => {
      const at = this.listeners.indexOf(listener);
      if (at >= 0) this.listeners.splice(at, 1);
    };
  }

  /** Every car as the drivers read it, index = the engine's car index. */
  get snaps(): readonly AiCar[] {
    return this.context.snaps;
  }

  /** The lease handle of the car on a trip as engine car `carIndex`, else null: an owner may set its `driver` (a patrol stopping a car). */
  drivenCarAt(carIndex: number): DrivenCar | null {
    return this.movers.handleAt(carIndex);
  }

  /** The resident at the wheel of engine car `carIndex`; -1 for none, a kerb car or the player. */
  residentOf(carIndex: number): number {
    return this.movers.residentAt(carIndex);
  }

  isStored(id: number): boolean {
    return this.context.ports.cars()[id]?.stored !== false;
  }

  /** For a player's report: what the traffic holds car `id` for, how long (s) it has stood where it does not belong, and whether the tow truck comes for it; null for a car of no pool. */
  holdOf(id: number): { lease: string; astray: number; fetched: boolean } | null {
    const hold = this.kerb.holds(id) ? { lease: "kerb" } : this.movers.holdOf(id);
    return hold && { ...hold, astray: this.tow?.strayedFor(id) ?? 0, fetched: this.tow?.target === id };
  }

  /** The resident engine car `carIndex` is his: leased to him (parked or on a trip), or a kerb car standing in his claimed space; -1 for none (an anonymous car, a patrol's, the player's). */
  ownerOf(carIndex: number): number {
    if (this.movers.isStolen(carIndex)) return this.movers.stolenOwner(carIndex);
    const leased = this.movers.residentAt(carIndex);
    if (leased >= 0) return leased;
    const spot = this.kerb.spotOf(carIndex);
    return spot >= 0 ? this.holderOf(spot) : -1;
  }

  /**
   * The resident in seat `seat` (`SEAT_DRIVER` the driver's, the rest as `car-seats.ts` numbers them) of engine car `carIndex`: whoever has got in the resident's car it is and not yet out, a housemate at its wheel too, and who drives one about town (`CommuterFeed.aboard`). -1 for nobody the city
   * has a name for: an empty seat, a player, a cop, a driver of whom only the figure is there (`isEmptyCar` false).
   */
  occupantAt(carIndex: number, seat: number): number {
    if (this.movers.isStolen(carIndex)) return seat === SEAT_DRIVER && !heldByHuman(this.context, carIndex) ? this.movers.residentAt(carIndex) : -1;
    const aboard = this.feed?.aboard;
    if (aboard === undefined || (seat === SEAT_DRIVER && heldByHuman(this.context, carIndex))) return -1;
    const owner = this.cityOwnerOf(carIndex);
    return owner >= 0 ? aboard.at(owner, seat) : seat === SEAT_DRIVER ? aboard.about(carIndex) : -1;
  }

  /** The resident whose car engine car `carIndex` is, one she left in the road (`abandon`) too; -1 for none. */
  cityOwnerOf(carIndex: number): number {
    const owner = this.ownerOf(carIndex);
    return owner >= 0 ? owner : this.movers.leftBy(carIndex);
  }

  /** Whether car `carIndex` was left in the road by whoever drove it (`abandon`). */
  isLeftBehind(carIndex: number): boolean {
    return this.movers.leftBy(carIndex) >= 0;
  }

  /** Whether somebody on the run drove off in car `carIndex` (`stealCar`), at its wheel still or not; and whether she has come to a space with it. */
  isStolen(carIndex: number): boolean {
    return this.movers.isStolen(carIndex);
  }

  isStolenParked(carIndex: number): boolean {
    return this.movers.isStolenParked(carIndex);
  }

  /** The car resident `resident`, on the run at (x, z), goes for: her own within `OWN_CAR_NEAR`, else the nearest within `CAR_NEAR` she can take (`canTake`) and drive off in, and that `isClear`, asked with its place and number. -1 for none. */
  carToTake(resident: number, x: number, z: number, bold: boolean, isClear: (x: number, z: number, car: number) => boolean): number {
    const own = this.carIdOf(resident);
    let best = -1;
    let bestCost = Infinity;
    for (let id = this.first; id < this.first + this.total; id++) {
      const car = this.context.ports.cars()[id];
      if (car === undefined) continue;
      const { x: carX, z: carZ } = car.group.position;
      const gap = hypot2(carX - x, carZ - z);
      if (gap >= (id === own ? OWN_CAR_NEAR : Math.min(CAR_NEAR, bestCost)) || !this.canTake(id, bold) || !isClear(carX, carZ, id)) continue;
      // A kerb car drives off only as a car of the pool with its body.
      if (this.kerb.holds(id) && this.movers.standIn(car.style.id) < 0) continue;
      if (id === own) return id;
      const cost = gap + (this.driver.exit.isBoxedAhead(this.snaps[id]!, car.yaw, this.snaps) ? HEMMED_COST : 0);
      if (cost >= bestCost) continue;
      best = id;
      bestCost = cost;
    }
    return best;
  }

  /** Whether no car but `except` stands on the straight way from (x, z) to (toX, toZ). */
  isOpenGround(except: number, x: number, z: number, toX: number, toZ: number): boolean {
    const { snaps } = this.context;
    const length = hypot2(toX - x, toZ - z);
    if (length === 0) return true;
    const dirX = (toX - x) / length;
    const dirZ = (toZ - z) / length;
    for (let index = 0; index < snaps.length; index++) {
      if (index === except) continue;
      const dx = snaps[index]!.x - x;
      const dz = snaps[index]!.z - z;
      const along = dx * dirX + dz * dirZ;
      if (along > 0 && along < length && Math.abs(dx * dirZ - dz * dirX) < CAR_ROUND) return false;
    }
    return true;
  }

  /** Whether somebody on the run can have car `id`: a sound one that stands empty at the kerb or in the road, or (`bold`) waits in the street with its driver in it; none on duty, on the hook, that a player drove, sits in or left, or that somebody on the run had already and gave up. */
  canTake(id: number, bold: boolean): boolean {
    const { ports } = this.context;
    const car = ports.cars()[id];
    if (car === undefined || car.stored || isWreck(car) || heldByHuman(this.context, id) || this.isOnDuty(id) || ports.roped(id) || ports.ridden(id) || this.movers.isStolen(id)) return false;
    if (!this.isEmptyCar(id)) return bold && this.movers.waitsInStreet(id);
    const spot = this.kerb.spotOf(id);
    // A kerb car that is nobody's has a paint of its own, which the car that drives off for it could not wear.
    return spot >= 0 ? !this.kerb.dragged(spot) && this.holderOf(spot) >= 0 : this.movers.standsToTake(id);
  }

  /** Car `id` stays where it stands a little longer, a driver in it on his brakes: somebody makes for it, or is getting in. */
  keepCar(id: number): void {
    this.kerb.keep(id, KEPT_SECONDS);
    this.movers.keep(id, KEPT_SECONDS);
  }

  /** Resident `thief`, in at the wheel of empty car `id`, drives off in it; its owner has none until it is put away. The id it drives as, -1 when it does not go. */
  stealCar(id: number, thief: number): number {
    const { ports, residentSpot, taken } = this.context;
    const owner = this.cityOwnerOf(id);
    const kerbSpot = this.kerb.spotOf(id);
    const spot = kerbSpot >= 0 ? kerbSpot : this.movers.spotOf(id);
    const now = spot >= 0 ? this.movers.stealParked(id, spot, thief, owner, ports.cars()[id]!.style.id) : this.movers.stealLeft(id, thief) ? id : -1;
    if (now < 0) return -1;
    if (now !== id) {
      ports.carBecomes(id, now);
      this.kerb.clearSpot(spot);
      // The police go after it from where it stands now, not from where the pool had it.
      this.refreshSnaps(ports.cars());
    }
    if (owner < 0) return now;
    const claim = residentSpot[owner]!;
    if (claim >= 0 && claim !== spot) taken[claim] = 0;
    residentSpot[owner] = CARLESS;
    return now;
  }

  /** Whether nobody would notice what changes about driven car `carIndex` now (`MoverFleet.isUnwatched`). */
  isUnwatched(carIndex: number): boolean {
    return this.movers.isUnwatched(carIndex);
  }

  /** Whether pool car `carIndex` is out about town with somebody at its wheel, on a trip that is nobody's of the city's rows. */
  goesAbout(carIndex: number): boolean {
    return this.movers.goesAbout(carIndex) && this.context.humans[carIndex] !== 1 && this.context.ports.cars()[carIndex]?.driverOut === null;
  }

  /** For how long (s) car `carIndex`, out about town, is still on its trip (`MoverFleet.secondsLeft`). */
  secondsLeft(carIndex: number): number {
    return this.movers.secondsLeft(carIndex);
  }

  /** Per space, 1 where a car that drives (or is on its way) holds it. */
  get claimedSpots(): Uint8Array {
    return this.context.taken;
  }

  /** Sends the ambulance to the free space nearest (x, z) for `victim` (-1: unknown), or queues the call when one is out, a player's own before the city's (`AmbulanceService`); false when the pool has none, there is no way or the queue is full. */
  callAmbulance(x: number, z: number, seconds: number, victim = -1, isPlayers = false): boolean {
    return this.ambulance.call(x, z, seconds, victim, isPlayers);
  }

  /** Where the call the ambulance is out on was for (x, z: where the one run down lies) into `out`; false while none is out. */
  ambulanceScene(out: { x: number; z: number }): boolean {
    if (this.ambulance.state === AMBULANCE.idle) return false;
    out.x = this.ambulance.sceneX;
    out.z = this.ambulance.sceneZ;
    return true;
  }

  /** For whom the ambulance is out, -1 for nobody known. */
  ambulanceVictim(): number {
    return this.ambulance.victim;
  }

  /** `listener` hears the victim (-1: unknown) of each call when the ambulance has loaded and leaves; one listener (the engine's). */
  onAmbulanceLoaded(listener: ((victim: number) => void) | null): void {
    this.ambulance.onLoaded = listener;
  }

  /** Whether an ambulance is out, and where (`AMBULANCE`): idle, on its way, loading at the scene, driving off. */
  ambulanceState(): number {
    return this.ambulance.state;
  }

  /** The engine's index of the ambulance's car, -1 when none is out. */
  ambulanceCar(): number {
    return this.ambulance.carIndex;
  }

  /** The pool car that is the ambulance, out on a call or not; -1 in a pool with none. */
  ambulanceBody(): number {
    return this.patrolFrom < this.patrolEnd - this.patrolCount ? this.patrolFrom : -1;
  }

  /** `isOut` says whether the ambulance's crew are out of it: it does not leave without them. */
  setAmbulanceCrew(isOut: () => boolean): void {
    this.ambulance.crewIsOut = isOut;
  }

  /** The space the ambulance is at or coming to, -1 when none is out. */
  ambulanceSpot(): number {
    return this.ambulance.scene;
  }

  /** Where resident `resident`'s parked car stands and which way it faces (the space's middle), the ground there and the body of the car that stands there for him, into `out`; false when his car is not at a space. */
  carPoseOf(resident: number, out: ResidentCarPose): boolean {
    const spot = resident >= 0 && resident < RESIDENT_CAPACITY ? this.context.residentSpot[resident]! : -1;
    if (spot < 0) return false;
    const { ports } = this.context;
    carPoseAtSpot(this.parkingSpots, spot, resident, ports.groundAt, out);
    const car = this.carIdOf(resident);
    if (car >= 0) out.bodyStyle = ports.cars()[car]!.style.id;
    return true;
  }

  /** Opens the driver's door of resident `resident`'s parked car, or the `far` one across from it, `radians` (0 shuts and latches it); false when no car of his stands in view of the pool. */
  setCarDoor(resident: number, radians: number, far = false): boolean {
    const id = this.carIdOf(resident);
    if (id < 0) return false;
    this.context.ports.openDoor(id, radians, far);
    return true;
  }

  /**
   * The kerb space resident `resident`'s car stands in for a get-in or get-out clip drawn now, -1 when the clip is not drawn. (x, z, yaw) is the space the brain puts her car in: it is hers when her car stands there, or when nothing
   * visibly moves to make it so and a kerb car can be brought to it unseen (`KerbCars.bring`). Her claim may be another space (her pick was a car's when she parked): the clip is then at her claim (`clipAtClaim`).
   * With a guest in the room, a car that stands for her in another body than hers gets none (`clipFits`).
   */
  clipSpot(resident: number, x: number, z: number, yaw: number, eyeX: number, eyeZ: number): number {
    const { residentSpot, taken } = this.context;
    const spot = spotAt(this.parkingSpots, x, z, yaw);
    if (spot < 0 || resident < 0 || resident >= RESIDENT_CAPACITY) return -1;
    const own = residentSpot[resident]!;
    // The player took her car: no car of hers stands anywhere (and `CARLESS` is no space to move a claim from).
    if (own === CARLESS) return -1;
    if (own === spot && this.carIdOf(resident) >= 0) return this.clipFits(resident) ? spot : -1;
    if (this.movers.hasTripFor(resident)) return -1;
    if (own === spot || (own === -1 ? taken[spot] !== 1 || this.isSavedFor(spot, resident) : this.claimMovable(own, spot))) {
      if (this.kerb.bring(spot, resident, eyeX, eyeZ, CLIP_HOLD_SECONDS)) {
        if (own !== spot && own !== -1) this.moveClaim(own, spot, resident);
        residentSpot[resident] = spot;
        this.claimPlace[resident] = -1;
        taken[spot] = 1;
        this.noLongerSaved(spot);
        return spot;
      }
    }
    return own >= 0 && own !== spot ? this.clipAtClaim(resident, own, spot, eyeX, eyeZ) : -1;
  }

  /** Her claimed space `own` when her pick `spot` is not hers to take: where her car stands, or, with a car standing at her pick (so it cannot be hers), where one is brought. */
  private clipAtClaim(resident: number, own: number, spot: number, eyeX: number, eyeZ: number): number {
    if (this.carIdOf(resident) >= 0) return this.clipFits(resident) ? own : -1;
    if (this.context.standing[spot] === STANDING.none) return -1;
    return this.kerb.bring(own, resident, eyeX, eyeZ, CLIP_HOLD_SECONDS) ? own : -1;
  }

  /** Whether a clip may be drawn beside the car that stands for `resident` (`carIdOf`), which may wear another body than hers: always for a player alone; with a guest in the room only in hers, by which he finds it (`clientCarSpot`). */
  private clipFits(resident: number): boolean {
    const { ports } = this.context;
    return !ports.hasGuest() || ports.cars()[this.carIdOf(resident)]!.style.id === residentBody(resident);
  }

  /** From now on space `spot` is kept for resident `resident` while his car is out, and the one kept before is free again (`spot` -1: none is kept). Another's claim on it with no car there yet moves on. False while a car stands in it or is on its way to it. */
  saveSpace(spot: number, resident: number): boolean {
    const { standing, taken } = this.context;
    if (spot >= 0 && this.isSavedFor(spot, resident)) return true;
    if (this.savedSpace >= 0) taken[this.savedSpace] = 0;
    this.savedSpace = -1;
    if (spot < 0 || standing[spot] !== STANDING.none) return false;
    if (taken[spot] === 1) {
      const holder = this.holderOf(spot);
      // His own claim keeps it already.
      if (holder === resident) return true;
      if (holder < 0 || !this.moveOn(holder, spot)) return false;
    }
    taken[spot] = 1;
    this.savedSpace = spot;
    this.savedFor = resident;
    return true;
  }

  private isSavedFor(spot: number, resident: number): boolean {
    return spot === this.savedSpace && resident === this.savedFor;
  }

  /** Space `spot` is claimed, or a car is on its way to it: if it was kept, it need not be any more. */
  private noLongerSaved(spot: number): void {
    if (spot === this.savedSpace) this.savedSpace = -1;
  }

  /** Resident `holder`'s claim on `spot`, where no car stands, moves to another space by the place he claimed it at; false when there is none. */
  private moveOn(holder: number, spot: number): boolean {
    const elsewhere = this.spotFor(holder, this.claimPlace[holder]!, spot);
    if (elsewhere < 0) return false;
    this.context.residentSpot[holder] = elsewhere;
    this.context.taken[elsewhere] = 1;
    return true;
  }

  /** The resident whose claim holds `spot`, -1 when none does. */
  private holderOf(spot: number): number {
    const { residentSpot } = this.context;
    for (let other = 0; other < RESIDENT_CAPACITY; other++) if (residentSpot[other] === spot) return other;
    return -1;
  }

  /** Whether a claim at `own` may move to `spot`, the space the brain puts her car in: no car stands at either, so nothing visibly moves, and `spot` is free or another resident's claim holds it (not a trip's reservation). */
  private claimMovable(own: number, spot: number): boolean {
    const { standing, taken } = this.context;
    if (standing[own] !== STANDING.none || standing[spot] !== STANDING.none) return false;
    return taken[spot] === 0 || this.holderOf(spot) >= 0;
  }

  /** `resident`'s claim moves from `own` to `spot` (`claimMovable`): a free space is taken and `own` freed, a space another resident's claim holds is swapped for `own` (and the place it was claimed at). */
  private moveClaim(own: number, spot: number, resident: number): void {
    const { residentSpot, taken } = this.context;
    if (taken[spot] === 0) {
      taken[own] = 0;
      return;
    }
    const holder = this.holderOf(spot);
    residentSpot[holder] = own;
    this.claimPlace[holder] = this.claimPlace[resident]!;
  }

  /** The engine id of the pool car standing in resident `resident`'s space (a kerb car, else the mover parked for him), -1 when none does or the hook has it. */
  private carIdOf(resident: number): number {
    const spot = resident >= 0 && resident < RESIDENT_CAPACITY ? this.context.residentSpot[resident]! : -1;
    if (spot < 0) return -1;
    const kerb = this.kerb.carAt(spot);
    if (kerb < 0) return this.movers.carOf(resident);
    return this.kerb.dragged(spot) ? -1 : kerb;
  }

  /** Where resident `resident` gets out of (and in to) the car he parked, into `out`: its driver's door. False when his car is not at a space. */
  driverDoorOf(resident: number, out: { x: number; z: number }): boolean {
    const spot = resident >= 0 && resident < RESIDENT_CAPACITY ? this.context.residentSpot[resident]! : -1;
    if (spot < 0) return false;
    driverDoorPoint(this.parkingSpots, spot, out);
    return true;
  }

  /** Where a person at the driver's door of car `carIndex` stands as it stands now, into `out`; false for a car that is not in the field. */
  driverDoorSpotOf(carIndex: number, out: DoorSpot, far = false): boolean {
    const { ports } = this.context;
    const car = ports.cars()[carIndex];
    if (car === undefined || car.stored) return false;
    carDoorSpot(car.group.position.x, car.group.position.z, car.yaw, ports.groundAt(car.group.position.x, car.group.position.z), CAR_STYLES[car.style.id], out, far);
    out.feetY = ports.groundAt(out.x, out.z);
    return true;
  }

  /** Opens the driver's door of car `carIndex` `radians` (0 shuts it). */
  openDriverDoor(carIndex: number, radians: number, far = false): void {
    this.context.ports.openDoor(carIndex, radians, far);
  }

  /** The nearest kerb space to (x, z) no car holds. -1 when none is. */
  nearestSpot(x: number, z: number): number {
    return nearestFreeSpot(this.parkingSpots, x, z, this.context.taken);
  }

  /** Whether nothing stands in or still pulls out of kerb space `spot` and none holds it (a resident's claim, a trip's end). Once a lease, not per step. */
  spotIsFree(spot: number): boolean {
    return this.context.standing[spot] === STANDING.none && this.context.taken[spot] === 0 && !spotBlocked(this.context, spot);
  }

  /**
   * Leases a car for `resident` (-1: none) to drive from space `fromSpot` to `toSpot`; null when no car is free or there is no way. `urgent`: ignores the signals, drives fast. `dueSeconds`: the crowd second
   * the rider is due at the other end; a car still on its way then, with no eye on it, is stood in its space.
   */
  spawnDrivenCar(resident: number, fromSpot: number, toSpot: number, options?: { urgent?: boolean; ambulance?: boolean; dueSeconds?: number }): DrivenCar | null {
    const count = this.parkingSpots.count;
    if (fromSpot < 0 || fromSpot >= count || toSpot < 0 || toSpot >= count || fromSpot === toSpot) return null;
    if (this.kerb.dragged(fromSpot)) return null;
    const kerbCar = this.kerb.carAt(fromSpot);
    const kind = options?.ambulance === true ? LEASE.ambulance : options?.urgent === true ? LEASE.patrol : LEASE.ambient;
    const trip = this.movers.spawn(resident, fromSpot, toSpot, kind, options?.dueSeconds ?? Infinity, kerbCar);
    // With no car free for the trip the one at the kerb stays, and whoever sits in it.
    const mover = kerbCar < 0 ? -1 : (trip?.index ?? this.movers.parkedIn(fromSpot));
    if (mover < 0) return trip;
    this.context.ports.carBecomes(kerbCar, mover);
    this.kerb.clearSpot(fromSpot);
    return trip;
  }

  despawn(handle: DrivenCar): void {
    this.movers.despawn(handle);
  }

  /** Patrol car `chaserIndex` is after traffic car `carIndex`: the driver runs as a racer evades a cop (`MoverFleet.evade`) once it notices, until `endEvade`. False for a car that is not on a trip of traffic's. */
  evade(carIndex: number, chaserIndex: number): boolean {
    return this.movers.evade(carIndex, chaserIndex);
  }

  /** The chase of traffic car `carIndex` is over: it drives as traffic again. */
  endEvade(carIndex: number): void {
    this.movers.endEvade(carIndex);
  }

  /** Whether traffic car `carIndex` runs from a chaser now. */
  isFleeing(carIndex: number): boolean {
    return this.movers.isFleeing(carIndex);
  }

  /** Sends leased car `handle` on to free space `toSpot` from where it is, keeping its urgency (`MoverFleet.redirect`); false when there is no way or the space is held. */
  redirect(handle: DrivenCar, toSpot: number): boolean {
    return this.movers.redirect(handle, toSpot);
  }

  /**
   * The crowd's clock was moved by hand: the residents' cars leave the hour that was, seen or not, and from the next step on they stand and drive where the society of the new hour has them. What the hook or a
   * player has stays, and its owner's claim with it; the bus and the truck find their place by the clock (`CityServices`), the law's cars by their cases.
   */
  clockJumped(): void {
    const { residentSpot, standing, taken } = this.context;
    this.repo?.clockJumped();
    this.movers.clearStreets();
    this.kerb.clearResidents((id) => this.repo?.has(id) === true);
    for (let resident = 0; resident < RESIDENT_CAPACITY; resident++) {
      const spot = residentSpot[resident]!;
      if (spot < 0 || standing[spot] !== STANDING.none) continue;
      residentSpot[resident] = -1;
      this.claimPlace[resident] = -1;
      taken[spot] = 0;
    }
    this.legKey.fill(-1);
    this.sinceFeed = FEED_SECONDS;
  }

  /** Cars on a trip and kerb cars standing, for the cost probes. */
  counts(): { driving: number; kerb: number } {
    return { driving: this.movers.drivingCount(), kerb: this.kerb.shownCount() };
  }

  /** The cars go away: every pool car no human drives is put away. */
  dispose(): void {
    const { ports, sight, sightBase } = this.context;
    sight.release(sightBase, this.total + 1);
    ports.markPolice(MAX_CARS, 0);
    for (let id = this.first; id < this.first + this.total; id++) {
      if (id >= ports.cars().length || ports.seated(id) || ports.ridden(id)) continue;
      ports.sirens(id, false);
      ports.putAway(id);
      ports.release(id);
    }
  }

  /** A slice's start: every car as the drivers read it. */
  drive(cars: readonly TrafficCar[]): void {
    this.refreshSnaps(cars);
  }

  inputOf(id: number, dt: number): DriveInput | null {
    return this.movers.inputOf(id, dt);
  }

  /** Has car `id` driven as `wheel` (`WHEEL`) says after a shot from (x, z); false when it is on no trip. */
  takeWheel(id: number, wheel: number, x: number, z: number): boolean {
    return this.movers.takeWheel(id, wheel, x, z);
  }

  /** Whether car `id` is out on duty: a cruiser, an ambulance, the bus or the rubbish truck. */
  isOnDuty(id: number): boolean {
    return id >= this.serviceFrom && id < this.patrolEnd;
  }

  /** Whether one of the city's own, and no player, is in `seat` of car `id`: at the wheel of any car that is not empty, or a resident in another seat. */
  isAboard(id: number, seat: number): boolean {
    const car = this.context.ports.cars()[id];
    if (car === undefined || car.stored || heldByHuman(this.context, id)) return false;
    return seat === SEAT_DRIVER ? !this.isEmptyCar(id) : this.occupantAt(id, seat) >= 0;
  }

  owns(id: number): boolean {
    return id >= this.first && id < this.first + this.total && !heldByHuman(this.context, id);
  }

  /** Car `id` has nobody in it: a car nobody sits in that is before the pool or the player took, one whose driver was thrown out, a pool car parked at a space, a kerb car; never one on a trip. */
  isEmptyCar(id: number): boolean {
    const car = this.context.ports.cars()[id];
    if (car === undefined || this.context.ports.seated(id)) return false;
    if (id < this.first || this.context.humans[id] === 1 || car.driverOut !== null) return true;
    if (this.occupantAt(id, SEAT_DRIVER) >= 0) return false;
    return (this.movers.standsEmpty(id) && this.services?.hasDriver(id) !== true && this.tow?.carIndex !== id && this.repo?.carIndex !== id) || this.kerb.holds(id);
  }

  /** How many pool cars the law may lease: its cruisers but the ones a player took or the hook left standing. */
  get patrolPool(): number {
    let left = 0;
    for (let id = this.patrolEnd - this.patrolCount; id < this.patrolEnd; id++) if (!heldByHuman(this.context, id) && !this.movers.isLeft(id)) left++;
    return left;
  }

  /**
   * The player takes car `id` for good (he gets into it from the street): traffic never drives, stores or paints it again, the space it stood in is free, and the resident whose car it was has no car: his trips
   * are walks no more than a hidden drive, and none is claimed for him. Returns that resident, -1 for none.
   */
  takeCar(id: number): number {
    const { humans, residentSpot } = this.context;
    if (id < 0 || id >= MAX_CARS || humans[id] === 1) return -1;
    const spot = this.movers.spotOf(id) >= 0 ? this.movers.spotOf(id) : this.kerb.spotOf(id);
    // One left in the road holds no space: it is known by whose it was.
    let owner = this.movers.leftBy(id);
    if (owner >= 0) residentSpot[owner] = CARLESS;
    humans[id] = 1;
    for (let resident = 0; spot >= 0 && resident < RESIDENT_CAPACITY; resident++) {
      if (residentSpot[resident] !== spot) continue;
      residentSpot[resident] = CARLESS;
      owner = resident;
    }
    if (owner >= 0 && spot >= 0) this.context.taken[spot] = 0;
    return owner;
  }

  /** Resident `resident`'s car stops short of the space it goes to and waits there from now on; -1: nobody's does. */
  haltFor(resident: number): void {
    this.movers.haltsFor = resident;
  }

  /** Whoever sat at the wheel of car `id` is out of it: its trip is over (`MoverFleet.abandon`); one she had only got into stays at its kerb, and its trip is not driven by nobody. */
  abandon(id: number): void {
    if (this.movers.abandon(id) || this.feed === null) return;
    const owner = this.ownerOf(id);
    const { legs } = this.feed;
    for (let at = 0; at < legs.count; at++) if (legs.resident[at] === owner) this.legKey[owner] = legs.arriveSeconds[at]!;
  }

  /** How the driver of car `id` drives (`MANNER`) for the next `seconds` (`MoverFleet.behave`). */
  behave(id: number, manner: number, seconds: number): void {
    this.movers.behave(id, manner, seconds);
  }

  /** A parked car nobody uses, for a player at (x, z) who has none (`KerbCars.spareCar`), else one a player took and left; -1 for none. `takeCar` makes it his. `kept`: a car some player last drove, which stays his. */
  spareCar(x: number, z: number, kept: (id: number) => boolean): number {
    const parked = this.kerb.spareCar(x, z);
    return parked >= 0 ? parked : this.leftCar(x, z, kept);
  }

  /** The pool car farthest from (x, z) that a player took, nobody sits in and is not `kept`; -1 for none. */
  private leftCar(x: number, z: number, kept: (id: number) => boolean): number {
    const { ports, humans } = this.context;
    let farthest = -1;
    let farthestDistance = -1;
    for (let id = this.first; id < this.first + this.total; id++) {
      const car = ports.cars()[id];
      if (car === undefined || humans[id] !== 1 || ports.seated(id) || ports.ridden(id) || kept(id)) continue;
      const distance = hypot2(car.group.position.x - x, car.group.position.z - z);
      if (distance <= farthestDistance) continue;
      farthest = id;
      farthestDistance = distance;
    }
    return farthest;
  }

  /** From now on exactly `lanes` (`RoadNetwork` ones) are closed to all traffic: nobody drives in, parks there or sets out from there; what stands there stays. */
  closeLanes(lanes: readonly number[]): void {
    const { standing, taken } = this.context;
    for (let spot = 0; spot < taken.length; spot++) if (this.keptFree[spot] === 1 && standing[spot] === STANDING.none) taken[spot] = 0;
    this.keptFree.fill(0);
    this.closedLanes = lanes;
    this.driver.streets.close(lanes);
  }

  /** The empty spaces of a closed street are held, so nobody who looks for one is sent there; not those of the cars that stand for good (`stays`): nobody is sent to these, and a held one would stay empty. */
  private holdClosed(): void {
    const { taken } = this.context;
    const { laneStart, stays } = this.parkingSpots;
    for (let at = 0; at < this.closedLanes.length; at++) {
      const lane = this.closedLanes[at]!;
      for (let spot = laneStart[lane]!; spot < laneStart[lane + 1]!; spot++) {
        if (taken[spot] === 1 || stays[spot] === 1) continue;
        taken[spot] = 1;
        this.keptFree[spot] = 1;
      }
    }
  }

  /** A sim step at crowd time `seconds`: the cars' bookkeeping, the society's cars, and every car's crossing of a bar. */
  step(seconds: number, dt: number): void {
    const { ports } = this.context;
    if (ports.cars().length < this.first + this.total) {
      ports.ensureCars(this.first + this.total, this.bodyOf);
      this.wearEverydayBodies(ports);
    }
    this.holdClosed();
    this.movers.step(seconds, dt);
    this.ambulance.step(seconds);
    this.services?.step(seconds, this.tow?.isWaiting === true);
    this.tow?.step(seconds, dt);
    this.repo?.step(seconds, dt);
    this.kerb.step(seconds, dt, this.feed === null ? null : this.feed.parked);
    this.sinceFeed += dt;
    if (this.feed !== null && this.sinceFeed >= FEED_SECONDS) {
      this.sinceFeed = 0;
      this.readFeed();
    }
    this.watchSignals(seconds);
  }

  /** Every pool car but the patrol cruisers (the last `patrol` of the movers) wears its slot's everyday body (`everydayBody`) whatever it wore before (another scene's), so every run starts the same fleet; a car already wearing it is not rebuilt, and none is once traffic runs. `ports` is passed in: the constructor calls this before `context` exists. */
  private wearEverydayBodies(ports: TrafficPorts): void {
    for (let id = this.first; id < this.first + this.total; id++) {
      const body = this.everydayBody(id);
      if (body !== null) ports.setBody(id, body);
    }
  }

  /**
   * Pool car `id`'s everyday body, `EVERYDAY_BODIES` dealt in turn, so four cars in a row have every resident's (`SERVICE_BODY` for the city's own and the ambulance); null for a patrol cruiser or a car outside the pool. By the id alone: a guest who takes the city over starts
   * the traffic again past more seats, and the cars he already has keep their bodies.
   */
  private everydayBody(id: number): CarStyleId | null {
    if (id < this.first || id >= this.first + this.total || (id >= this.patrolEnd - this.patrolCount && id < this.patrolEnd)) return null;
    return id >= this.serviceFrom && id < this.patrolEnd ? SERVICE_BODY : EVERYDAY_BODIES[id % EVERYDAY_BODIES.length]!;
  }

  /** `everydayBody` as the `ensureCars` pick, made once: `step` makes no closure. */
  private readonly bodyOf = (id: number): CarStyleId | null => this.everydayBody(id);

  private refreshSnaps(cars: readonly TrafficCar[]): void {
    const snaps = this.context.snaps;
    for (let id = 0; id < cars.length; id++) {
      const car = cars[id]!;
      const snap = snaps[id]!;
      snap.x = car.group.position.x;
      snap.z = car.group.position.z;
      snap.yaw = car.yaw;
      snap.vx = car.velocity.x;
      snap.vz = car.velocity.z;
      snap.alive = car.deform.drivetrainAlive;
      snap.crashed = car.crashed;
    }
  }

  private watchSignals(seconds: number): void {
    const cars = this.context.ports.cars();
    for (let id = 0; id < cars.length; id++) {
      const car = cars[id]!;
      if (car.stored || !car.group.visible) continue;
      const x = car.group.position.x;
      const z = car.group.position.z;
      if (!this.watch.observe(id, x, z, seconds)) continue;
      for (let at = 0; at < this.listeners.length; at++) this.listeners[at]!(id, x, z, seconds);
    }
  }

  /** The society's residents: those parked get their space, those newly on a drive leg get a car sent from their space to one near where they are going. */
  private readFeed(): void {
    const feed = this.feed!;
    const { residentSpot, standing } = this.context;
    for (let index = 0; index < feed.parked.count; index++) {
      const resident = feed.parked.resident[index]!;
      // One whose car is still under way (on the hook, or late) gets no second one: it takes its space when it parks.
      if (resident >= 0 && resident < RESIDENT_CAPACITY && residentSpot[resident] === -1 && !this.movers.hasTripFor(resident)) residentSpot[resident] = this.claimFor(resident, feed.parked.place[index]!);
    }
    for (let index = 0; index < feed.legs.count; index++) {
      const resident = feed.legs.resident[index]!;
      const due = feed.legs.arriveSeconds[index]!;
      if (resident < 0 || resident >= RESIDENT_CAPACITY || this.legKey[resident] === due || this.movers.hasTripFor(resident)) continue;
      if (residentSpot[resident] === -1) residentSpot[resident] = this.claimFor(resident, feed.legs.fromPlace[index]!);
      const from = residentSpot[resident]!;
      if (from < 0) continue;
      // A car of hers that stands there drives off; a new one is not put in another car.
      if (standing[from] === STANDING.none && spotBlocked(this.context, from)) continue;
      const to = this.spotFor(resident, feed.legs.toPlace[index]!, from);
      if (to < 0 || this.spawnDrivenCar(resident, from, to, { dueSeconds: due }) === null) continue;
      this.noLongerSaved(to);
      this.legKey[resident] = due;
      this.claimPlace[resident] = feed.legs.toPlace[index]!;
    }
  }

  /**
   * The free space resident `resident`'s car takes at place `place` (not `except`): of the four empty spaces nearest its door, the one he is by number, else the next; the nearest free one when all four are held. Pure in the layout while
   * they are free, so a society that wants the same space asks `kerbSpotsNear` and counts the same way. -1 when none is.
   */
  private spotFor(resident: number, place: number, except: number): number {
    const target = this.places[place];
    if (target === undefined) return -1;
    const { taken } = this.context;
    const preferred = residentSpotAt(this.parkingSpots, target.doorX, target.doorZ, resident);
    if (preferred >= 0 && (taken[preferred] === 0 || this.isSavedFor(preferred, resident)) && preferred !== except) return preferred;
    const count = kerbSpotsNear(this.parkingSpots, target.doorX, target.doorZ, this.candidates);
    for (let step = 0; step < count; step++) {
      const spot = this.candidates[(resident + step) % count]!;
      if (taken[spot] === 0 && spot !== except) return spot;
    }
    return nearestFreeSpot(this.parkingSpots, target.doorX, target.doorZ, taken);
  }

  /**
   * Claims the space `spotFor` finds for a resident's car at place `place`; -1 when none is free. The brain draws her at her own pick (`residentSpotAt`), so where another resident's claim holds that space only as
   * his fallback (it is not his pick by the door of the place he claimed it at, `claimPlace`) and no car stands there, his claim moves on (`spotFor` at his place, without it) and hers takes it: nothing visibly moves.
   */
  private claimFor(resident: number, place: number): number {
    const target = this.places[place];
    const { standing, taken } = this.context;
    this.claimPlace[resident] = place;
    const pick = target === undefined ? -1 : residentSpotAt(this.parkingSpots, target.doorX, target.doorZ, resident);
    const holder = pick >= 0 && taken[pick] === 1 && standing[pick] === STANDING.none ? this.holderOf(pick) : -1;
    const holderPlace = holder >= 0 ? this.places[this.claimPlace[holder]!] : undefined;
    if (holderPlace !== undefined && residentSpotAt(this.parkingSpots, holderPlace.doorX, holderPlace.doorZ, holder) !== pick && this.moveOn(holder, pick)) return pick;
    const spot = this.spotFor(resident, place, -1);
    if (spot >= 0) this.context.taken[spot] = 1;
    this.noLongerSaved(spot);
    return spot;
  }
}
