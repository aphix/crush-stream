import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { NOBODY, ownerPlayer } from "../ai/civilians/dog-table.ts";
import { chestMet, type LookRay, type Meeting } from "../ai/civilians/civilian-look.ts";
import { MINUTES_PER_GAME_DAY, NEWS, PLAYER_ACTORS } from "../ai/civilians/civilian-constants.ts";
import { placeOfDeed } from "../ai/civilians/society-rumors.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { EFFECT } from "../present/effect-synth.ts";
import type { CitySounds } from "./engine-audio-effects.ts";
import type { CarPick } from "./engine-openworld.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";

/** What the hits need of the engine: the cars, a ray against them, the sparks where a ball lands on one, the ear, and whether this machine is a guest. */
type GolfHitPorts = { cars(): readonly DeformableCar[]; pickCar(ray: LookRay, range: number, out: CarPick): void; shotSparks(x: number, y: number, z: number, ray: LookRay): void; sounds?: CitySounds; isClient(): boolean };
/** Those a ball meets who are no residents, and what it does to them. */
export type GolfPeople = {
  /** Player `actor`'s ball has met a resident or a cop: the law hears of a shove, or (`fells`) of a fight. */
  struck(actor: number, fells: boolean): void;
  /** Where player `actor`'s torso is, into `out`; false while he is not on foot. */
  actorPlace(actor: number, out: ActorPlace): boolean;
  /** Host: a blow going (dirX, dirZ) lands on player `victim`, and fells him or not. */
  strikeActor(victim: number, dirX: number, dirZ: number, fells: boolean): void;
  /** A child or an animal, `who`, has been hit by a ball of player `striker`'s (-1: a resident's); the grown-up beside it who speaks up for it (-1: none). */
  bonked(who: number, grownUp: number, striker: number): void;
  /** The foot cop whose chest the ray passes within `radius` m nearer than `reach` m, into `out`. */
  copMet(ray: LookRay, radius: number, reach: number, out: Meeting): void;
};

/** A ball takes a person whose chest it passes within this (m), and is tried against the cars' own shapes this near (m) to the middle of one. */
const CHEST_RADIUS = 0.3;
const BY_CAR = 3.4;
/** Whom and what a bad shot goes for: in the park, whose half sides these are (m), and on the streets round it. */
const PARK = { x: 54, z: 24 } as const;
const STREETS = { x: 68, z: 41 } as const;
/** A chest's and a car window's height (m). */
const CHEST = 1.2;
const CAR_WINDOW = 1.1;
/** A grown-up this near (m) a child or a pet speaks up for it. */
const BESIDE = 8;
/** The first so many children and pets a player's balls hit in a game day are bad luck; from the next on the police hear of a shove. */
const BAD_LUCK = 2;
/** Under this speed (m/s) a car stands. */
const STANDS = 0.2;
/** A ball on a car's metal sounds as a hit of this speed (m/s) between plastic and steel: a tick, however fast it came. */
const ON_METAL = 2.2;

/** Whom and what the golf balls over the city hit. Every machine sees a ball come off them; only the host's word counts for what becomes of them. Nobody aims at a child or an animal, but a stray ball or a bounce may meet one: it hurts for a moment and does no harm. */
export class GolfHits {
  private readonly crowd: CivilianCrowd;
  private readonly ports: GolfHitPorts;
  private readonly met: Meeting = { index: -1, along: Infinity };
  private readonly car: CarPick = { car: -1, x: 0, y: 0, z: 0, along: Infinity, pane: null };
  /** How many children and animals each player's balls have hit in game day `bonkDay`. */
  private readonly bonks = new Uint8Array(PLAYER_ACTORS);
  private bonkDay = -1;
  private readonly people: GolfPeople;
  private readonly place: ActorPlace = { x: 0, y: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0 };
  /** The game day somebody last went down by one. */
  private felledDay = -1;

  constructor(crowd: CivilianCrowd, ports: GolfHitPorts, people: GolfPeople) {
    this.crowd = crowd;
    this.ports = ports;
    this.people = people;
  }

  /** The place of a grown-up who stands or sits in the park, `share` (0 to 1) of the way through them, into `out`; false where there is none. */
  person(share: number, out: Float64Array): boolean {
    const { count, shown, age, speed, x, z, feetY } = this.crowd.poses;
    const isThere = (who: number): boolean => shown[who] === 1 && age[who]! >= ADULT_AGE && speed[who] === 0 && feetY[who]! < 1 && Math.abs(x[who]!) < PARK.x && Math.abs(z[who]!) < PARK.z;
    let there = 0;
    for (let who = 0; who < count; who++) if (isThere(who)) there++;
    let skip = Math.floor(share * there);
    for (let who = 0; who < count; who++) {
      if (!isThere(who) || skip-- > 0) continue;
      out[0] = x[who]!;
      out[1] = feetY[who]! + CHEST;
      out[2] = z[who]!;
      return true;
    }
    return false;
  }

  /** The place of a car that stands on a street round the park, `share` of the way through them, into `out`; false where there is none. */
  standingCar(share: number, out: Float64Array): boolean {
    const cars = this.ports.cars();
    const isThere = ({ stored, group: { position }, velocity }: DeformableCar): boolean => !stored && Math.abs(position.x) < STREETS.x && Math.abs(position.z) < STREETS.z && hypot2(velocity.x, velocity.z) < STANDS;
    let there = 0;
    for (let at = 0; at < cars.length; at++) if (isThere(cars[at]!)) there++;
    let skip = Math.floor(share * there);
    for (let at = 0; at < cars.length; at++) {
      if (!isThere(cars[at]!) || skip-- > 0) continue;
      const { position } = cars[at]!.group;
      out[0] = position.x;
      out[1] = position.y + CAR_WINDOW;
      out[2] = position.z;
      return true;
    }
    return false;
  }

  cracked(x: number, z: number, golfer: number): void {
    this.tell(NEWS.golfPane, golfer, x, z);
  }

  /** Whoever saw it at (x, z) has something to tell about `golfer` (the host's word: `raiseNews`). */
  private tell(news: number, golfer: number, x: number, z: number): void {
    if (golfer !== NOBODY) this.crowd.raiseNews(news, golfer, placeOfDeed(this.crowd.state, x, z));
  }

  meet(ray: LookRay, reach: number, golfer: number): number {
    const along = this.meetSomebody(ray, reach, golfer);
    if (along === Infinity) return this.meetCar(ray, reach);
    this.ports.sounds?.cityEffect(EFFECT.smack, 1, ray.eyeX + along * ray.dirX, ray.eyeY + along * ray.dirY, ray.eyeZ + along * ray.dirZ);
    return along;
  }

  /** How far (m) along `ray` a player, a resident or a cop is hit; Infinity for nobody. */
  private meetSomebody(ray: LookRay, reach: number, golfer: number): number {
    const { poses, crowdSeconds } = this.crowd;
    const player = ownerPlayer(golfer);
    const toPlayer = this.meetPlayer(player, golfer, ray, reach);
    if (toPlayer < Infinity) return toPlayer;
    const { index, along } = chestMet(poses, poses.bodies, null, ray, CHEST_RADIUS, reach, this.met);
    if (index >= 0) {
      const level = hypot2(ray.dirX, ray.dirZ);
      const dirX = level > STRAIGHT_UP ? ray.dirX / level : 0;
      const dirZ = level > STRAIGHT_UP ? ray.dirZ / level : 1;
      if (this.crowd.isAnimal(index) || this.crowd.isChild(index)) {
        this.bonk(index, golfer, player, dirX, dirZ);
        return along;
      }
      const fells = this.isFelled();
      if (fells && !this.ports.isClient()) this.crowd.knockOut(index, crowdSeconds, ray.dirX, ray.dirZ);
      else this.crowd.stung(index, crowdSeconds, dirX, dirZ);
      if (player >= 0) this.people.struck(player, fells);
      this.tell(NEWS.golfHit, golfer, ray.eyeX, ray.eyeZ);
      return along;
    }
    this.met.index = -1;
    this.people.copMet(ray, CHEST_RADIUS, reach, this.met);
    if (this.met.index < 0) return Infinity;
    if (player >= 0) this.people.struck(player, false);
    return this.met.along;
  }

  /** Golfer `golfer`'s ball, player `striker`'s own if he is one, has hit child or animal `who` on its level way (dirX, dirZ). */
  private bonk(who: number, golfer: number, striker: number, dirX: number, dirZ: number): void {
    const { poses, crowdSeconds } = this.crowd;
    this.crowd.stung(who, crowdSeconds, dirX, dirZ);
    this.people.bonked(who, this.grownUpBeside(who), striker);
    this.tell(this.crowd.isAnimal(who) ? NEWS.golfPet : NEWS.golfChild, golfer, poses.x[who]!, poses.z[who]!);
    if (striker < 0) return;
    const day = Math.floor(crowdSeconds / MINUTES_PER_GAME_DAY);
    if (day !== this.bonkDay) this.bonks.fill(0);
    this.bonkDay = day;
    if (this.bonks[striker]! < BAD_LUCK) this.bonks[striker] = this.bonks[striker]! + 1;
    else this.people.struck(striker, false);
  }

  /** The grown-up nearest `who`, no farther than `BESIDE`; -1 for none. */
  private grownUpBeside(who: number): number {
    const { count, shown, age, x, z } = this.crowd.poses;
    let nearest = BESIDE;
    let found = -1;
    for (let other = 0; other < count; other++) {
      if (other === who || shown[other] === 0 || age[other]! < ADULT_AGE || this.crowd.isAnimal(other)) continue;
      const far = hypot2(x[other]! - x[who]!, z[other]! - z[who]!);
      if (far > nearest) continue;
      nearest = far;
      found = other;
    }
    return found;
  }

  /** Whether whoever is hit now goes down: the first of a game day, player or resident. */
  private isFelled(): boolean {
    const day = Math.floor(this.crowd.crowdSeconds / MINUTES_PER_GAME_DAY);
    const isFirst = day !== this.felledDay;
    this.felledDay = day;
    return isFirst;
  }

  /** How far (m) along `ray` a player on foot is hit, not the one who struck the ball; Infinity for none. */
  private meetPlayer(striker: number, golfer: number, ray: LookRay, reach: number): number {
    const { place } = this;
    for (let actor = 0; actor < PLAYER_ACTORS; actor++) {
      if (actor === striker || !this.people.actorPlace(actor, place)) continue;
      const x = place.x - ray.eyeX;
      const y = place.y - ray.eyeY;
      const z = place.z - ray.eyeZ;
      const along = x * ray.dirX + y * ray.dirY + z * ray.dirZ;
      if (along <= 0 || along >= reach || x * x + y * y + z * z - along * along > CHEST_RADIUS * CHEST_RADIUS) continue;
      const level = hypot2(ray.dirX, ray.dirZ);
      if (!this.ports.isClient()) this.people.strikeActor(actor, level > STRAIGHT_UP ? ray.dirX / level : 0, level > STRAIGHT_UP ? ray.dirZ / level : 1, this.isFelled());
      this.tell(NEWS.golfHit, golfer, ray.eyeX, ray.eyeZ);
      return along;
    }
    return Infinity;
  }

  private meetCar(ray: LookRay, reach: number): number {
    const cars = this.ports.cars();
    let isNear = false;
    for (let at = 0; at < cars.length && !isNear; at++) {
      const { position } = cars[at]!.group;
      isNear = !cars[at]!.stored && hypot2(position.x - ray.eyeX, position.z - ray.eyeZ) < BY_CAR;
    }
    if (!isNear) return Infinity;
    const hit = this.car;
    this.ports.pickCar(ray, reach, hit);
    if (hit.car < 0) return Infinity;
    this.ports.shotSparks(hit.x, hit.y, hit.z, ray);
    // A pane that breaks is heard as every car's is (`AudioFeed`).
    if (hit.pane === null) this.ports.sounds?.cityHit("plastic", "steel", ON_METAL, hit.x, hit.y, hit.z);
    else if (!this.ports.isClient()) cars[hit.car]?.shootGlass(hit.pane);
    return hit.along;
  }
}
