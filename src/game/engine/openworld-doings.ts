import { hypot2 } from "../kernel/physics-core.js";
import { BODY_POSTURE, type BodyMotion, DOING, GRASP } from "../net/body-codec.ts";
import { throughUse } from "../present/hand-grips.ts";
import { HOVER } from "../present/walker-rocker.ts";
import { MAX_CARS } from "../scenes/fleet.ts";
import { activeGround } from "../world/ground.ts";
import { heldItem, isTasted } from "../world/openworld/held-items.ts";
import type { WayUp } from "../world/openworld/openworld-ways-up.ts";
import { SEAT } from "../world/openworld/street-seats.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { ActFigure } from "./onfoot-figure.ts";
import type { BodyHost } from "./openworld-bodies.ts";
import type { OpenWorldPlayers } from "./openworld-players.ts";

/** A player claims a seat, an animal or a counter no farther than this (m) from where he stands: its own reach and what he walks in a stalled link's second. */
const CLAIM_M = 4;
/** One time in this many a cat wants none of a hand; it changes its mind this often (s). Tuned by feel. */
const CAT_REFUSES_EVERY = 3;
const CAT_MIND_S = 15;
/** A doing and its target in one number: a target is a u16 on the wire. */
const TARGETS = 65536;
/** A pet lasts this long (s). Tuned by feel. */
export const PET_S = 2.5;

/** What drawing the others' doings needs of the open world. */
type DoingsWorld = {
  players: Pick<OpenWorldPlayers, "armsSeen" | "armsWeapon" | "armsShots" | "armsPlace" | "doing" | "doingAt" | "figured" | "standIn" | "poses">;
  /** The seats' rows (`citySeats`), the same on every machine. */
  seats(): Float64Array;
  /** Where animal `civilian` is, into `out`; false for a person, a hidden one or a row the city does not have. */
  animalAt(civilian: number, out: { x: number; z: number; dog: boolean }): boolean;
  /** The counter of place `place` (x, z, yaw, top), undefined for a place with none. */
  counterAt(place: number): ArrayLike<number> | undefined;
  /** The ways up onto the roofs (`OpenWorldMap.ways`). */
  ways(): readonly WayUp[];
  crowdSeconds(): number;
  /** The pool slot of the body that stands for player `car`, -1 for none, and that body's world. */
  slotOf(car: number): number;
  host: Pick<BodyHost, "torso" | "veil" | "leap"> | null;
  /** A hand is on animal `civilian` for `seconds` (0: it lets go) from (x, z), and it likes it or not. */
  pet(civilian: number, seconds: number, x: number, z: number, liked: boolean): void;
  /** Player `player` holds out what he has in his hand (`HELD`) to animal `civilian`. */
  feed(civilian: number, held: number, player: number): void;
  /** Where `who` (`personOf`) lies, into `out`; false for somebody on her feet. */
  downedAt(who: number, out: { x: number; y: number; z: number }): boolean;
  /** Player `player` gives `who` a hand; a player phones for an ambulance for `who`. */
  helpUp(who: number, player: number): void;
  callFor(who: number): void;
};

const _spot = { x: 0, y: 0, z: 0 };
const _animal = { x: 0, z: 0, dog: false };
const _lies = { x: 0, y: 0, z: 0 };

/** Whether animal `civilian` likes a hand with `held` in it at crowd second `seconds`, the same on every machine: a dog always does, a cat two times in three, and always when there is something to eat. */
export function likesHand(dog: boolean, civilian: number, seconds: number, held: number): boolean {
  return dog || heldItem(held).use === "eat" || (civilian + Math.floor(seconds / CAT_MIND_S)) % CAT_REFUSES_EVERY !== 0;
}

/** His torso this near (m) over the ground: he stands on that, else on what the ground does not know (a room's floor, a stoop, a roof). */
const ON_GROUND = 0.1;

/** The floor (m) he stands on whose record has him at `place`. */
function floorOf(place: BodyMotion): number {
  const own = place.y - TORSO_ABOVE_FEET - HOVER;
  const ground = activeGround().heightAt(place.x, place.z, place.y);
  return Math.abs(own - ground) < ON_GROUND ? ground : own;
}

/** What every other player on foot does, from his record: seated, petting or buying he is drawn as a figure in his body's place, and he sips and bites as his counter says. */
export class OpenWorldDoings {
  private readonly world: DoingsWorld;
  private readonly figures = Array.from({ length: MAX_CARS }, () => new ActFigure());
  /** Per player: whether his record was here last frame, the doing and target his figure last began (-1: none since he did nothing), the animal under his hand (-1: none), the pool slot veiled for him (-1: none), his sips so far and the seconds since the last. */
  private readonly seen = new Uint8Array(MAX_CARS);
  private readonly ran = new Int32Array(MAX_CARS).fill(-1);
  private readonly petted = new Int32Array(MAX_CARS).fill(-1);
  private readonly veiled = new Int16Array(MAX_CARS).fill(-1);
  private readonly sips = new Uint8Array(MAX_CARS);
  private readonly usedFor = new Float32Array(MAX_CARS).fill(Infinity);
  /** The frame's seconds (a double handed across a call is boxed; a field is written in place). */
  private dt = 0;

  constructor(world: DoingsWorld) {
    this.world = world;
  }

  /** Whether `doing` at `target` is there to be done from (x, z): what a peer claims is not believed. */
  fits(doing: number, target: number, x: number, z: number): boolean {
    if (doing === DOING.none || doing === DOING.leap || doing === DOING.cell || doing === DOING.grasped || doing === DOING.dance) return true;
    if (doing === DOING.pet) return this.world.animalAt(target, _animal) && hypot2(_animal.x - x, _animal.z - z) <= CLAIM_M;
    if (doing === DOING.helpUp || doing === DOING.phone) return this.world.downedAt(target, _lies) && hypot2(_lies.x - x, _lies.z - z) <= CLAIM_M;
    if (doing === DOING.buy) {
      const counter = this.world.counterAt(target);
      return counter !== undefined && hypot2(counter[0]! - x, counter[1]! - z) <= CLAIM_M;
    }
    if (doing === DOING.climb) {
      const way = this.world.ways()[target];
      return way !== undefined && hypot2(way.x - x, way.z - z) <= CLAIM_M;
    }
    const seats = this.world.seats();
    const row = target * SEAT.FLOATS;
    return row < seats.length && hypot2(seats[row + SEAT.hipX]! - x, seats[row + SEAT.hipZ]! - z) <= CLAIM_M;
  }

  /** Whether another player has seat `seat`, or is on his way to it, by whichever way in (a row each). */
  takes(seat: number): boolean {
    const { armsSeen, doing, doingAt } = this.world.players;
    const seats = this.world.seats();
    const row = seat * SEAT.FLOATS;
    for (let car = 0; car < MAX_CARS; car++) {
      if (armsSeen[car] !== 1 || (doing[car] !== DOING.claim && doing[car] !== DOING.sit)) continue;
      const his = doingAt[car]! * SEAT.FLOATS;
      if (seats[his + SEAT.hipX] === seats[row + SEAT.hipX] && seats[his + SEAT.hipZ] === seats[row + SEAT.hipZ] && seats[his + SEAT.top] === seats[row + SEAT.top]) return true;
    }
    return false;
  }

  /** Whether another player's hand is on animal `civilian`. */
  handOn(civilian: number): boolean {
    for (let car = 0; car < MAX_CARS; car++) if (this.petted[car] === civilian) return true;
    return false;
  }

  /** The way player `car` faces as he is drawn (rad). */
  yawOf(car: number): number {
    const figure = this.figures[car]!;
    return figure.active ? figure.pose.yaw : this.world.players.armsPlace[car]!.heading;
  }

  /** `yawOf` into `out`, for who asks every frame: handed back by a call it is boxed. */
  facesInto(car: number, out: { yaw: number }): void {
    const figure = this.figures[car]!;
    if (figure.active) out.yaw = figure.pose.yaw;
    else out.yaw = this.world.players.armsPlace[car]!.heading;
  }

  /** Once a frame, after the records are read (`readArms`) and before the players' art is posed. */
  frame(dt: number): void {
    this.dt = dt;
    const { players } = this.world;
    for (let car = 0; car < MAX_CARS; car++) {
      if (players.armsSeen[car] === 0) {
        if (this.seen[car] === 1) this.forget(car);
        continue;
      }
      this.hold(car);
      this.leaps(car);
      this.act(car);
      this.seen[car] = 1;
    }
  }

  /** He is in a car again, or gone: nothing of what he did is left. */
  private forget(car: number): void {
    this.seen[car] = 0;
    this.ran[car] = -1;
    this.world.players.poses.held[car] = 0;
    this.figures[car]!.end();
    this.world.players.figured[car] = 0;
    this.letGo(car);
    this.unveil(car);
  }

  /** What is in his hand, and how far through the sip or bite his counter last showed. */
  private hold(car: number): void {
    const { players } = this.world;
    const { held, use } = players.poses;
    const id = players.armsWeapon[car]!;
    const shots = players.armsShots[car]!;
    if (id !== held[car]) this.usedFor[car] = Infinity;
    else if (shots !== this.sips[car]) this.usedFor[car] = 0;
    else this.usedFor[car] = this.usedFor[car]! + this.dt;
    this.sips[car] = shots;
    held[car] = id;
    use[car] = isTasted(id) ? throughUse(id, this.usedFor[car]!) : 0;
  }

  /** His body goes through the leap his record has him in, and comes down when it has him in none. */
  private leaps(car: number): void {
    const { players, host } = this.world;
    const slot = this.world.slotOf(car);
    if (slot < 0 || host === null) return;
    const place = players.armsPlace[car]!;
    host.leap(slot, place, players.doing[car] === DOING.leap && place.posture === BODY_POSTURE.stand ? players.doingAt[car]! : -1);
  }

  /** His figure begins what his record says he does, carries it on, and gets up once the record says another thing. */
  private act(car: number): void {
    const { players } = this.world;
    const place = players.armsPlace[car]!;
    const doing = place.posture === BODY_POSTURE.stand ? players.doing[car]! : DOING.none;
    const now = doing === DOING.none || doing === DOING.claim || doing === DOING.leap || doing === DOING.cell || doing === DOING.grasped ? -1 : doing * TARGETS + players.doingAt[car]!;
    const figure = this.figures[car]!;
    if (doing === DOING.grasped) {
      this.spotOf(car);
      figure.grasp(players.doingAt[car] === GRASP.cuffed, _spot.x, place.y - TORSO_ABOVE_FEET, _spot.z, place.heading, this.dt);
    }
    if (now < 0) this.ran[car] = -1;
    if (!figure.active && now >= 0 && now !== this.ran[car]) this.begin(car, doing, players.doingAt[car]!, now);
    if (figure.active) {
      if (place.posture !== BODY_POSTURE.stand) figure.end();
      else {
        if (doing !== DOING.grasped && (now < 0 || now !== this.ran[car])) {
          this.letGo(car);
          figure.leave();
        }
        if (figure.phase === "climb") this.hang(car, players.doingAt[car]!);
        else if (figure.phase !== "grasped") this.carryOn(car);
      }
    }
    players.figured[car] = figure.active ? 1 : 0;
    if (!figure.active) {
      this.letGo(car);
      this.unveil(car);
      return;
    }
    figure.holds(players.armsWeapon[car]!, players.poses.use[car]!);
    players.standIn(car, figure.pose);
    this.veil(car);
  }

  private carryOn(car: number): void {
    const figure = this.figures[car]!;
    this.spotOf(car);
    figure.homeX = _spot.x;
    figure.homeZ = _spot.z;
    figure.dt = this.dt;
    figure.step();
  }

  /** On a ladder he is where his record has him: no body of this machine's follows him up it. */
  private hang(car: number, way: number): void {
    const place = this.world.players.armsPlace[car]!;
    this.figures[car]!.hang(this.world.ways()[way]!, place.x, place.y - TORSO_ABOVE_FEET, place.z, place.heading);
  }

  private begin(car: number, doing: number, target: number, now: number): void {
    this.ran[car] = now;
    const place = this.world.players.armsPlace[car]!;
    if (!this.fits(doing, target, place.x, place.z)) return;
    if (doing === DOING.climb) {
      this.hang(car, target);
      return;
    }
    this.spotOf(car);
    const figure = this.figures[car]!;
    figure.stand(_spot.x, _spot.z, place.heading, floorOf(place));
    if (doing === DOING.sit) {
      figure.sit(this.world.seats(), target * SEAT.FLOATS);
      if (this.seen[car] === 0) figure.settle();
    } else if (doing === DOING.pet) {
      figure.kneel(place.heading);
      this.petted[car] = target;
      const held = this.world.players.armsWeapon[car]!;
      this.world.pet(target, PET_S, _spot.x, _spot.z, likesHand(_animal.dog, target, this.world.crowdSeconds(), held));
      this.world.feed(target, held, car);
    } else if (doing === DOING.helpUp) {
      figure.kneel(place.heading);
      this.world.helpUp(target, car);
    } else if (doing === DOING.phone) {
      figure.phone(place.heading);
      this.world.callFor(target);
    } else if (doing === DOING.dance) figure.dance(this.world.crowdSeconds());
    else figure.buy(this.world.counterAt(target)![3]!);
  }

  /** The animal under his hand is let be. */
  private letGo(car: number): void {
    if (this.petted[car]! < 0) return;
    const animal = this.petted[car]!;
    this.petted[car] = -1;
    this.world.pet(animal, 0, 0, 0, false);
  }

  /** Where his body stands on this machine, else where his record has him, into `_spot`. */
  private spotOf(car: number): void {
    const slot = this.world.slotOf(car);
    if (slot >= 0 && this.world.host?.torso(slot, _spot) === true) return;
    const place = this.world.players.armsPlace[car]!;
    _spot.x = place.x;
    _spot.z = place.z;
  }

  /** The body his figure stands in for is not drawn. Asked every frame: a body stood again in the same slot is drawn until it is. */
  private veil(car: number): void {
    const slot = this.world.slotOf(car);
    this.veiled[car] = slot;
    if (slot >= 0) this.world.host?.veil(slot, true);
  }

  private unveil(car: number): void {
    const slot = this.veiled[car]!;
    if (slot < 0) return;
    this.veiled[car] = -1;
    if (this.world.slotOf(car) === slot) this.world.host?.veil(slot, false);
  }
}
