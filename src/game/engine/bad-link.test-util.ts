import * as THREE from "three";
import { cityDifference } from "../ai/civilians/city-compare.test-util.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { POPULATION_TIER } from "../ai/civilians/civilian-crowd-constants.ts";
import { LITTER_CAP, NO_PIECE, PIECE, PIECE_INTS } from "../ai/civilians/litter-table.ts";
import { TetherSet } from "../contact/tether.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { FRAME_HZ, MAX_TETHERS } from "../kernel/constants.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { ACT, HAND, HOOK_CUT } from "../net/act-codec.ts";
import { type BodyMotion, BODY_POSTURE, DOING } from "../net/body-codec.ts";
import { CitiesUnderWay } from "../net/cities-under-way.test-util.ts";
import { FRAME_MS, Hub, type Impairment } from "../net/net-hub.test-util.ts";
import { NetPlay } from "../net/net-play.ts";
import { worldGame } from "../net/net-world-game.test-util.ts";
import { packSeats, SEATS_NOTICE } from "../net/seats-codec.ts";
import { HeldArt } from "../present/held-art.ts";
import { BOXES_MESH_NAME } from "../present/minigame-art.ts";
import { ROPE_FLOATS } from "../present/ragdoll-wire.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { PREFAB } from "../world/constants.ts";
import { activeGround } from "../world/ground.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { openWorldCourse } from "../world/openworld/openworld-course.ts";
import { fixtureLots } from "../world/openworld/openworld-lots.test-util.ts";
import { buildOpenWorldMap } from "../world/openworld/openworld-map.ts";
import { BENCH_TOP } from "../world/openworld/street-seats.ts";
import { frame, makeWorld } from "../world/race-world.test-util.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { OnFootRide } from "./engine-onfoot-ride.ts";
import { OpenWorldActs } from "./engine-openworld-acts.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";
import { OpenWorldSeats } from "./engine-openworld-seats.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { DROPPED_OVER, RemoteHands } from "./engine-remote-hands.ts";
import { TetherDirector } from "./engine-tether.ts";
import { doorSpot } from "./onfoot-doors.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";
import { LET_GO, OpenWorldLoads, throwOf } from "./openworld-loads.ts";
import { OpenWorldThings } from "./openworld-things.ts";
import { FakeCity } from "./openworld-wheel.test-util.ts";

const lots = fixtureLots(8);
const map = buildOpenWorldMap(lots);
/** The course the room is on; a test file puts it on the menu's list for its rows. */
export const course = openWorldCourse(lots);

const HOST = 0;
export const GUEST = 1;
const PARKED = 3;
const SIM_STEP = 1 / FRAME_HZ;
const NET_STEP = FRAME_MS / 1000;
/** One street seat, half a metre behind where they stand. */
const BENCH = 0;
const SEAT_BEHIND = 0.5;
/** Where a hand is from its torso (m), and what a thing lying there or a car's top is told apart by (`engine.ts`). */
const HAND_AHEAD = 0.4;
const SAME_THING = 0.3;
/** The boxes the hook ties together stand this far (m) from him, over the street, either side. */
const BOX_AWAY = 10;
const BOX_ASIDE = 3;
const EYE_UP = 0.5;
/** He waits this long (net frames) at most for the host to give him what he asked for. */
const PATIENCE = 6 * 30;
const PRESS_EVERY_MS = 1000;
/** Bins of both machines fly this long (s) after a throw; the guest's comes down this far (m) from the host's. */
const BIN_FLIGHT_S = 0.6;
const BIN_ASTRAY = 1.2;

type Point = { x: number; y: number; z: number };
type Sender = (kind: number, arg: number, eye: Point, dir: Point) => void;

/** The dummies' world as the bins and the hook see it. A bin let go of flies, and comes down somewhere else on each machine. */
function stagedBins(astray: number) {
  const bodies = new Map<number, { at: THREE.Vector3; still: boolean }>();
  return {
    bodies,
    holdProp: (index: number, { at, share }: { at: THREE.Vector3; share: number }): boolean => {
      const body = bodies.get(index);
      if (body === undefined) bodies.set(index, { at: at.clone(), still: false });
      else {
        body.still = false;
        if (share === 1) body.at.copy(at);
      }
      return true;
    },
    propHalfHeight: () => 0.475,
    letGoProp: (index: number, _slot: number, v: THREE.Vector3): void => {
      const body = bodies.get(index)!;
      body.at.addScaledVector(v, BIN_FLIGHT_S).setY(0.475);
      if (v.x !== 0 || v.z !== 0) body.at.x += astray;
      body.still = true;
    },
    propAt: (index: number, out: THREE.Vector3): boolean => bodies.has(index) && out.copy(bodies.get(index)!.at) === out,
    propRests: (index: number, pose: Float32Array): boolean => {
      const body = bodies.get(index);
      if (body?.still !== true) return false;
      pose.set([body.at.x, body.at.y, body.at.z, 0, 0, 0, 1]);
      return true;
    },
  };
}

/** One player's machine: his net, his city, his cars and props, and what his hands, his feet and his hook do. */
class Machine {
  readonly world = makeWorld();
  readonly net: NetPlay;
  readonly director: OpenWorldDirector;
  readonly tethers = new TetherSet();
  readonly bins: ReturnType<typeof stagedBins>;
  readonly loads: OpenWorldLoads;
  readonly desk: OpenWorldSeats;
  readonly things: OpenWorldThings;
  readonly hands: RemoteHands;
  readonly ride: OnFootRide;
  /** Where his torso is while he is on foot, and the bin in his hands (-1: none). */
  feet: { x: number; z: number } | null = null;
  carried = -1;
  /** He sits on the bench, or is on his way to it. */
  sits = false;
  /** When (ms) he last pressed for the bin he has not got yet; -Infinity: he wants none. */
  private pressedAt = -Infinity;
  readonly own: number;
  private readonly art = new HeldArt();
  private readonly spot = new THREE.Vector3();
  private readonly room: BadRoom;
  private readonly roster = new Set<number>();

  constructor(room: BadRoom, own: number, acts: Parameters<typeof worldGame>[3]) {
    this.room = room;
    this.own = own;
    const now = (): number => room.now;
    const guest = own !== HOST;
    const { world } = this;
    world.guest = guest;
    this.bins = stagedBins(guest ? BIN_ASTRAY : 0);
    const sendAct: Sender = (kind, arg, eye, dir) => this.net.sendAct(kind, arg, eye, dir);
    this.desk = new OpenWorldSeats({
      cars: () => world.live(),
      poles: () => [],
      place: (actor, out) => this.placeOf(actor, out),
      active: () => true,
      peer: (actor) => this.roster.has(actor),
      self: () => own,
      guest: () => guest,
      canTake: (car) => car === PARKED,
      city: new FakeCity().wheel,
      cityMask: () => 0,
      spare: () => -1,
      taken: () => {},
      gas: () => 0,
      now: () => now() / 1000,
      sendAct,
      lastAct: () => this.net.lastAct,
    });
    const { game } = worldGame(world, guest ? "Zed" : "Ann", () => this.director.link(), acts, this.desk.table);
    game.seatsHeard = (notice, act) => this.desk.heardAnswer(notice, act);
    const { setSeats } = game;
    game.setSeats = (seats) => {
      this.roster.clear();
      for (const car of seats.keys()) this.roster.add(car);
      setSeats(seats);
    };
    this.net = new NetPlay(game, { connect: room.hub.connect, now });
    room.cities.watch(this.net);
    this.director = new OpenWorldDirector({
      ...idleOpenWorldPorts(),
      isClient: () => guest,
      inRoom: () => true,
      seed: () => 0x1234,
      tier: () => POPULATION_TIER.phone,
      now: () => now() / 1000,
      livedSeconds: 0,
      ownCarIndex: () => own,
      footAnchor: (out) => this.stands(out),
      foot: (out) => {
        if (this.feet === null) return false;
        Object.assign(out, { x: this.feet.x, z: this.feet.z, velocityX: 0, velocityZ: 0 });
        return true;
      },
      eye: (ray) => {
        ray.eyeX = room.home.x;
        ray.eyeZ = room.home.z;
      },
      seats: () => room.seats,
      tethers: () => this.tethers,
      hookHold: (actor, out) => room.tether.heldPoint(actor, out),
    });
    this.director.startOpenWorld(map);
    this.loads = new OpenWorldLoads({
      ragdolls: this.bins,
      race: world.race,
      guest: () => guest,
      own: () => own,
      ownCarry: () => this.carried,
      actorPlace: (actor, out) => this.placeOf(actor, out),
      upright: (car) => {
        const arms = this.director.playerArms;
        return arms !== null && arms.armsSeen[car] === 1 && arms.armsPlace[car]!.posture === BODY_POSTURE.stand;
      },
      handsOf: (car, { at, turn }) => {
        const { x, y, z } = this.director.playerArms!.armsPlace[car]!;
        at.set(x, y, z + HAND_AHEAD);
        turn.identity();
        return true;
      },
      yawOf: () => 0,
      slotOf: () => -1,
      holdLoad: () => {},
      wallBetween: () => false,
      sendAct: (kind, arg, eye, dir, name) => this.net.sendAct(kind, arg, eye, dir, name),
    });
    this.things = new OpenWorldThings({
      thrownAt: (_actor, _ray, range) => range,
      sightClear: (_x, _y, _z, _dx, _dy, _dz, length) => length,
      lies: (id, x, y, z) => this.director.littered(id, x, y, z),
      gone: (x, z) => this.director.unlittered(x, z),
      cityHas: (x, z) => this.director.litterAt(x, z, SAME_THING, { id: 0, x: 0, y: 0, z: 0 }),
      carUnder: () => -1,
      carAt: () => null,
    });
    this.hands = new RemoteHands({
      pose: (car, _id, out) => {
        const { x, y, z } = this.director.playerArms!.armsPlace[car]!;
        return out.makeTranslation(x, y, z + HAND_AHEAD) === out;
      },
      hold: () => {},
      thrown: (car, id, from, v) => this.things.fly(car, id, from, v),
      stood: (car, id, from, to) => this.things.stand(car, id, from, to),
      taken: (at) => this.takeThing(at),
      golfed: (car, from, v) => this.director.golfBall(car, from, v),
      golfTee: () => false,
      guest: () => guest,
      sendAct,
      now: () => now() / 1000,
    });
    this.ride = new OnFootRide({ seat: world.seat, desk: () => this.desk, adopt: () => {} });
  }

  get city(): CivilianCrowd {
    return this.director.city!;
  }

  private stands(out: BodyMotion): boolean {
    if (this.feet === null) return false;
    const { x, z } = this.feet;
    Object.assign(out, { x, y: activeGround().heightAt(x, z) + TORSO_ABOVE_FEET, z, vx: 0, vy: 0, vz: 0, heading: 0, posture: BODY_POSTURE.stand });
    return true;
  }

  placeOf(actor: number, out: ActorPlace): boolean {
    if (actor !== this.own) return this.director.playerPlace(actor, out);
    const motion: BodyMotion = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, posture: 0 };
    if (!this.stands(motion)) return false;
    Object.assign(out, { x: motion.x, y: motion.y, z: motion.z, heading: 0, velocityX: 0, velocityZ: 0 });
    return true;
  }

  /** He sits down on the bench, or gets up from it. */
  bench(sits: boolean): void {
    this.sits = sits;
    this.director.ownDoes(sits ? DOING.sit : DOING.none, BENCH);
  }

  /** Once a net frame, after the net: what the engine does each drawn frame with bins, hands and seats. */
  frame(): void {
    this.desk.frame(NET_STEP);
    this.settleSeat();
    // Another has the bench (`OnFootInteract`).
    if (this.sits && this.director.seatTaken(BENCH)) this.bench(false);
    // One the host gives him when he no longer waits for it falls (`OnFootInteract`).
    if (this.carried < 0 && this.pressedAt === -Infinity && this.loads.given() >= 0) this.loads.giveBack();
    this.loads.frame(NET_STEP);
    this.art.begin();
    this.hands.frame(this.director.playerArms, this.art);
    this.things.dt = NET_STEP;
    this.things.frame(this.art);
  }

  /** His climb in or out begins once the host has said so, and is over at once. */
  private settleSeat(): void {
    if (this.own === HOST) return;
    const step = this.ride.settle(NET_STEP);
    if (step === "enterStarted") {
      this.feet = null;
      this.ride.atWheel();
    } else if (step === "exitStarted") this.climbOut();
    else if (this.feet !== null) this.ride.shedSeat(NET_STEP);
    else if (this.ride.unseated(NET_STEP)) this.climbOut();
  }

  private climbOut(): void {
    this.standsAtDoor();
    this.ride.gotOut();
  }

  /** He stands at the driver's door of the parked car. */
  standsAtDoor(): void {
    doorSpot(this.world.live()[PARKED]!, this.spot, DRIVER_SIDE);
    this.feet = { x: this.spot.x, z: this.spot.z };
  }

  /** He presses for the parked car's wheel, or to be let out of it, until he is where he wants to be. */
  seatAs(wantsIn: boolean): boolean {
    if ((this.feet === null) === wantsIn) return true;
    if (!this.ride.waiting) this.ride.ask(wantsIn ? "enterStarted" : "exitStarted", PARKED);
    return false;
  }

  /** He reaches for the bin until it is in his hands, pressing once a second: the host refuses one it has not heard on his feet for a second. */
  holdsBin(index: number): boolean {
    if (this.loads.given() === index) {
      this.loads.take(index);
      this.carried = index;
      this.pressedAt = -Infinity;
      return true;
    }
    if (this.room.now - this.pressedAt >= PRESS_EVERY_MS) {
      this.loads.ask(index);
      this.pressedAt = this.room.now;
    }
    return false;
  }

  /** The bin leaves his hands, thrown or stood before him. */
  letsGoOfBin(how: number): void {
    const { x, z } = this.feet!;
    const at = new THREE.Vector3(x, activeGround().heightAt(x, z) + TORSO_ABOVE_FEET, z + HAND_AHEAD);
    const v = how === LET_GO.throw ? throwOf(PREFAB.litterBin, 0, new THREE.Vector3()) : new THREE.Vector3();
    const index = this.carried;
    this.carried = -1;
    this.bins.holdProp(index, { at, share: 1 });
    this.bins.letGoProp(index, -1, v);
    this.loads.left(index, how, at, 0, v);
  }

  /** Where his hand is. */
  palm(): THREE.Vector3 {
    const { x, z } = this.feet!;
    return new THREE.Vector3(x, activeGround().heightAt(x, z) + TORSO_ABOVE_FEET, z + HAND_AHEAD);
  }

  /** What lay at `at` is in a hand now, if anything did (`CrashEngine.takeThing`). */
  private takeThing(at: THREE.Vector3): boolean {
    const litter = this.things.taken(at, SAME_THING) || this.director.litterAt(at.x, at.z, SAME_THING, { id: 0, x: 0, y: 0, z: 0 });
    if (litter) this.director.unlittered(at.x, at.z);
    return litter;
  }

  /** Thing `id` is in his hand, taken from `at` (`CrashEngine`'s `thingTaken`). */
  takesThing(id: number, at: THREE.Vector3): void {
    this.takeThing(at);
    this.hands.tell(HAND.takes, id, at);
    this.director.armsHeld(id);
    this.director.handAt(at.x, at.y, at.z);
  }

  /** Where the thing lies that he threw last, null when none does here. */
  lyingSpot(): THREE.Vector3 | null {
    const { x, z } = this.feet!;
    const slot = this.things.near(x, z, -1, 3, 15);
    return slot < 0 ? null : this.things.spotOf(slot, new THREE.Vector3());
  }

  /** Thing `id` leaves his hand at `v` m/s, or falls from it (`thingThrown`). */
  throwsThing(id: number, v: THREE.Vector3): void {
    const from = this.palm();
    this.things.fly(this.own, id, from, v);
    this.hands.tell(HAND.throws, id, from, v);
    this.director.armsHeld(HELD.none);
    if (v.lengthSq() === 0) {
      this.director.handAt(from.x, from.y + DROPPED_OVER, from.z);
      return;
    }
    this.director.sipMade();
    this.director.handAt(from.x + v.x, from.y + v.y, from.z + v.z);
  }

  /** He aims the hook at one of the two boxes, or past them. */
  firesHook(box: number): void {
    const { x, y, z } = this.palm();
    const eye = { x, y: y + EYE_UP, z: z - HAND_AHEAD };
    const to = this.room.boxAt(box).sub(eye).normalize();
    this.net.sendAct(ACT.hookFire, 0, eye, to);
  }

  cutsHook(): void {
    const eye = this.palm();
    this.net.sendAct(ACT.hookCut, HOOK_CUT.all, eye, { x: 0, y: 0, z: 1 });
  }
}

/** A host and a guest on foot by one litter bin, one seat and one parked car in a room of the open world, on a link of a row's own. */
export class BadRoom {
  readonly hub = new Hub();
  readonly cities = new CitiesUnderWay(this.hub);
  now = 1000;
  readonly host: Machine;
  readonly guest: Machine;
  readonly tether: TetherDirector;
  /** Where the guest stands, the bin beside him, and the one street seat's row (`SEAT`). */
  readonly home: { x: number; z: number };
  readonly bin: number;
  readonly seats: Float64Array;
  private readonly clock = { acc: 0 };

  constructor() {
    this.hub.now = () => this.now;
    const placed = this.placed();
    this.bin = placed.findIndex((prop) => prop.prefab === PREFAB.litterBin);
    const { x, z } = placed[this.bin]!;
    this.home = { x, z: z - 1 };
    this.seats = Float64Array.of(x, z - 1 - SEAT_BEHIND, 0, BENCH_TOP, x, z - 1, x, z, -1, 0);
    const acts = new OpenWorldActs(
      {
        actorPlace: (actor, out) => this.host.placeOf(actor, out),
        holds: () => 0,
        now: () => this.now / 1000,
        self: () => HOST,
        guest: () => false,
        face: () => {},
        layGun: () => false,
        sendAct: () => {},
        seatedCar: (actor) => this.host.desk.table.carOf(actor),
        getIn: (actor, car) => this.host.desk.getIn(actor, car),
        getOut: (actor, door) => this.host.desk.getOut(actor, door),
        breakOut: () => {},
        hookFire: (actor, ray, sawPerson) => void this.tether.fireFor(actor, ray, sawPerson),
        hookCut: (actor, heldOnly) => (heldOnly ? void this.tether.letGoFor(actor) : this.tether.cutFor(actor)),
        hookReel: (actor, on) => this.tether.reelFor(actor, on),
      },
      { punch: () => false, feelBlow: () => false, shoot: () => 0, meet: () => 0, wallBetween: () => false, placeNamed: () => false, shotFired: () => {} },
    );
    this.host = new Machine(this, HOST, (actor, act) => (this.host.loads.hear(actor, act) || this.host.hands.hear(actor, act) ? 0 : acts.hear(actor, act)));
    this.guest = new Machine(this, GUEST, () => 0);
    this.tether = this.makeTether();
    this.host.net.hostRoom({ kind: "openworld", code: "R", tx: "bc", minPlayers: 1, course: "", playlist: [], autoNext: true });
    this.host.world.race["host"].setCarCount(PARKED + 1);
  }

  private placed() {
    const { race } = makeWorld();
    race.enter(false, true);
    race.showLobby(course.id);
    return race.props;
  }

  private makeTether(): TetherDirector {
    const scene = new THREE.Scene();
    const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial(), 2);
    boxes.name = BOXES_MESH_NAME;
    for (let box = 0; box < 2; box++) boxes.setMatrixAt(box, new THREE.Matrix4().setPosition(this.boxAt(box)));
    scene.add(boxes);
    scene.updateMatrixWorld(true);
    let ropes = 0;
    return new TetherDirector({
      tethers: this.host.tethers,
      camera: new THREE.PerspectiveCamera(),
      scene,
      ropes: { ropeAttach: () => ++ropes, ropeCut: () => {}, ropeReel: () => {}, dollOut: () => false, torso: () => false, ropeReport: { command: 0, floats: new Float32Array(MAX_TETHERS * ROPE_FLOATS) } },
      cars: () => [],
      movers: () => [],
      playerCar: () => -1,
      offered: () => false,
      chase: () => false,
      afoot: () => this.host.feet !== null,
      self: () => -1,
      actor: () => HOST,
      actorSlot: () => -1,
      actorAfoot: (actor) => this.host.placeOf(actor, { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 }),
      actorHere: () => true,
      guest: () => false,
      hostHolds: () => false,
      hostHoldAt: () => false,
      hostCables: () => 0,
      sendAct: () => {},
      personMet: (_ray, reach, out) => Object.assign(out, { index: -1, along: reach }),
      standPerson: () => -1,
      holdDoll: () => {},
      propTied: () => {},
      nameHook: () => {},
    });
  }

  boxAt(box: number): THREE.Vector3 {
    return new THREE.Vector3(this.home.x + (box === 0 ? -BOX_ASIDE : BOX_ASIDE), TORSO_ABOVE_FEET, this.home.z - BOX_AWAY);
  }

  /** `count` net frames of 1/30 s. */
  step(count: number): void {
    const { host, guest } = this;
    for (let n = 0; n < count; n++) {
      this.now += FRAME_MS;
      for (let sim = 0; sim < 2; sim++) {
        frame(host.world, this.clock);
        host.director.step(SIM_STEP);
        host.director.frame(SIM_STEP);
      }
      this.tether.frame(NET_STEP);
      host.net.frame(NET_STEP);
      guest.net.frame(NET_STEP);
      this.hub.flush();
      guest.director.frame(NET_STEP);
      host.frame();
      guest.frame();
    }
  }

  /** Steps until `done`, asked before every frame, holds; whether it came to that before he lost patience. */
  until(done: () => boolean): boolean {
    for (let n = 0; n < PATIENCE; n++) {
      if (done()) return true;
      this.step(1);
    }
    return false;
  }

  /** The guest joins over a good link and has the host's city, the parked car stands by the bin, both players get out on foot by it; then the link is as bad as `how`. */
  async start(how: Impairment): Promise<void> {
    const { host, guest, home } = this;
    guest.net.join("R", "bc");
    for (let n = 0; n < 60; n++) {
      this.step(1);
      await this.cities.settle();
    }
    host.world.live()[PARKED]!.spawnFacing(home.x + 6, home.z, 0, 0);
    for (const machine of [host, guest]) machine.feet = { ...home };
    host.feet!.x += 1;
    host.desk.table.leave(HOST);
    host.desk.table.leave(GUEST);
    this.step(30);
    this.hub.impair(host.net["transport"]!.selfId, guest.net["transport"]!.selfId, how);
  }

  silence(ms: number): void {
    this.hub.silence(this.host.net["transport"]!.selfId, this.guest.net["transport"]!.selfId, ms);
  }

  /** What host and guest have different, in words. */
  differences(): string[] {
    const { host, guest, bin } = this;
    const out: string[] = [];
    const seats = [host, guest].map(({ desk }) => Array.from(packSeats(desk.table, SEATS_NOTICE.none)));
    if (firstMismatch(seats[0]!, seats[1]!) !== undefined) out.push(`seats: ${seats.map((table) => table.join()).join(" | ")}`);
    if ((guest.feet === null) !== (host.desk.table.carOf(GUEST) >= 0)) out.push("the guest sits in a car on one machine only");
    const benches = [host, guest].map((machine) => this.benchOf(machine));
    if (benches[0] !== benches[1]) out.push(`the bench is player ${benches.join("'s and player ")}'s`);
    const knocked = [host, guest].map(({ world }) => world.race.props.flatMap((_, index) => (world.race.propKnocked(index) ? [index] : [])).join());
    if (knocked[0] !== knocked[1]) out.push(`off their spots: ${knocked.join(" | ")}`);
    const holders = [host, guest].map(({ world }) => world.race.moved.who[world.race.moved.find(bin)]);
    if (holders[0] !== holders[1]) out.push(`the bin is ${holders.join(" | ")}'s`);
    const lies = [host, guest].map(({ bins }) => bins.bodies.get(bin)?.at ?? new THREE.Vector3());
    const apart = lies[0]!.distanceTo(lies[1]!);
    if (apart > 0.05) out.push(`the bin lies ${apart.toFixed(2)} m apart`);
    if ((guest.carried >= 0) !== (holders[0] === GUEST)) out.push("the guest has the bin on one machine only");
    const cables = this.cablesOf(GUEST);
    if (cables !== guest.director.hookCount()) out.push(`cables: ${cables} and ${guest.director.hookCount()}`);
    const holds = this.tether.heldPoint(GUEST, { x: 0, y: 0, z: 0 });
    if (holds !== guest.director.hookHeld()) out.push(`a hook end held: ${holds} and ${guest.director.hookHeld()}`);
    const city = this.cityDiffers();
    if (city !== null) out.push(`city: ${city}`);
    return out;
  }

  /** Who sits on the bench on `machine`, -1 for nobody. */
  private benchOf(machine: Machine): number {
    if (machine.director.seatTaken(BENCH)) return 1 - machine.own;
    return machine.sits ? machine.own : -1;
  }

  cablesOf(actor: number): number {
    const { tethers } = this.host;
    let count = 0;
    for (let slot = 0; slot < MAX_TETHERS; slot++) if (tethers.isAlive(slot) && tethers.owner(slot) === actor) count++;
    return count;
  }

  /** What the two cities differ in once both are at one tick; null for nothing. */
  private cityDiffers(): string | null {
    for (let n = 0; n < 90; n++) {
      if (this.host.city.state.nextTick === this.guest.city.state.nextTick) return cityDifference(this.host.city.state, this.guest.city.state);
      this.step(1);
    }
    return "never at one tick";
  }

  /** The pieces of litter within `reach` m of where the guest stood, in the host's city. */
  litterNearHome(reach: number): number {
    const { litter } = this.host.city.state;
    let count = 0;
    for (let slot = 0; slot < LITTER_CAP; slot++) {
      const base = litter.pieceBase + slot * PIECE_INTS;
      if (litter.ints[base + PIECE.kind] === NO_PIECE) continue;
      if (hypot2(litter.ints[base + PIECE.x]! / 100 - this.home.x, litter.ints[base + PIECE.z]! / 100 - this.home.z) < reach) count++;
    }
    return count;
  }

  close(): void {
    this.guest.net.leave();
    this.host.net.leave();
  }
}
