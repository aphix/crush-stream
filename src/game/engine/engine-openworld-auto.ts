import * as THREE from "three";
import { MANUAL_HOLD_SECONDS, RING_STALE_SECONDS } from "../ai/openworld-auto/auto-constants.ts";
import { AutoCandidates, AutoDirector, SUBJECT, type SubjectKind } from "../ai/openworld-auto/auto-director.ts";
import { type AutoWorld, newAutoPose, OpenWorldScan } from "../ai/openworld-auto/auto-scan.ts";
import type { LookText } from "../ai/civilians/civilian-look.ts";
import type { ChaseCamera } from "../present/engine-camera.ts";
import { CityFilmCam, type RoomsAt } from "../present/city-film-cam.ts";
import type { Sight } from "../present/spectate-cam.ts";

/** What the Auto camera asks of the orbit camera that takes the view while the player turns it: the ride-along's (`ChaseCamera`'s drag and orbit), the one control path every followed thing has. */
export type AutoOrbit = {
  /** A drag is under way, or ended less than the ride pause ago: the player holds the view. */
  held(wallDt: number): boolean;
  /** This frame's aim (the subject's chest): a drag turns the camera round it, and its pose is taken from the camera as it stands. */
  aim(look: THREE.Vector3): void;
  /** The orbit camera's frame: the player's view round the aim. */
  orbit(wallDt: number, sight: Sight): void;
  /** Auto has no subject to frame: the orbit is not the ride's. */
  release(): void;
  /** The lens (deg) the view eases to, the orbit's and the Auto shot's alike. */
  lens(): number;
};

/** The orbit camera as the Auto camera uses it: the ride-along's hold (`rideHeld`), aim (`frameRide`) and orbit, which is also what a drag at a thrown driver's dummy turns. One path for every subject: a person, a foot cop, a car and its driver, the ambulance. */
export function autoOrbitOf(view: ChaseCamera): AutoOrbit {
  return {
    held: (wallDt) => view.rideHeld(true, wallDt),
    aim: (look) => view.frameRide(look),
    orbit: (wallDt, sight) => view.orbit(wallDt, 0, false, sight),
    release: () => view.frameRide(null),
    lens: () => view.lens,
  };
}

const NO_SUBJECT = -1;
/** Kinds Q/E walk: the people and what they drive (a wreck's or a knock's spot is a place, not someone to follow). */
const WALKED: readonly SubjectKind[] = [SUBJECT.civilian, SUBJECT.cop, SUBJECT.driver];

/** With nobody to be seen, this many others are tried within the frame; the next frame tries on. */
const BLIND_TRIES = 3;

const _look = new THREE.Vector3();

/** The seeded side a shot takes, -1 to 1 across the camera's swing: from the cut's own count, so a replayed seed frames the same. */
function sideOf(seed: number, cuts: number): number {
  const h = Math.imul(seed ^ Math.imul(cuts + 1, 0x9e3779b1), 0x85ebca6b) >>> 0;
  return h / 0x80000000 - 1;
}

/**
 * The open world's Auto camera: one subject at a time (a civilian, a foot cop, a driver, a wrecked place), held 5 to 10 seconds, then a cut to the most interesting
 * other thing happening (`AutoDirector`), filmed from spots round them or followed from behind (`CityFilmCam`); its look-at bubble is the followed subject's. Local to the viewer.
 */
export class OpenWorldAuto {
  private readonly director: AutoDirector;
  private readonly scan: OpenWorldScan;
  private readonly cam: CityFilmCam;
  private readonly pose = newAutoPose();
  private readonly seed: number;
  private framedCuts = -1;
  /** The player picked the subject (Q/E, `watch`): the camera stays with it till he picks another or it is no more. */
  private stays = false;
  /** Whether the player held the view last frame (the camera was the orbit's), so this frame's release hands it back where it stands. */
  private wasHeld = false;
  /** Q/E's walk: the subjects as they stood when it began, other players first (`withPeers`), then nearest the start first (or by `levelOf`), and where in it the camera is. */
  private readonly ring: AutoCandidates;
  /** What each is sorted by, least first: the squared distance (m²), or, with a stat picked, minus how much of it a person has. */
  private readonly ringRank: Float32Array;
  /** How much of the stat he sorts by a resident has (0 to 1); null: the walk goes by distance. */
  private levelOf: ((resident: number) => number) | null = null;
  /** Per walk entry, 1 for another player's car: those come before everyone else. */
  private readonly ringPeer: Uint8Array;
  private ringCount = 0;
  private ringAt = NO_SUBJECT;
  private ringAge = Infinity;
  private readonly ringPose = newAutoPose();
  /** The car on screen and who last drove it, -1 for nobody the city knows: whoever gets out of it is followed on. */
  private car = NO_SUBJECT;
  private driver = NO_SUBJECT;

  /** `roomsAt`: what stands in the rooms. `sizes`: how many residents, foot cops, cars and logged events there can be, which is how many subjects a scan can list. */
  constructor(world: AutoWorld, sizes: { residents: number; cops: number; cars: number; events: number }, seed: number, roomsAt?: RoomsAt) {
    this.scan = new OpenWorldScan(world, sizes.residents);
    const capacity = sizes.residents + sizes.cops + sizes.cars + sizes.events;
    this.director = new AutoDirector(capacity, seed);
    this.ring = new AutoCandidates(capacity);
    this.ringRank = new Float32Array(capacity);
    this.ringPeer = new Uint8Array(capacity);
    this.seed = seed;
    this.cam = new CityFilmCam(seed, (x, z, within) => this.scan.isSomebodyNear(x, z, within), roomsAt);
  }

  /** Auto came on: the director forgets who it followed. */
  begin(): void {
    this.director.start(this.seed);
    this.framedCuts = -1;
    this.wasHeld = false;
    this.ringCount = 0;
    this.ringAge = Infinity;
    this.scan.peersWatched = false;
    this.letGo();
  }

  /** Nobody is the player's pick: the cuts are the director's. */
  private letGo(): void {
    this.scan.picked = NO_SUBJECT;
    this.stays = false;
  }

  /** Other players' cars are watched too, and come first in Q/E's walk. */
  withPeers(): void {
    this.scan.peersWatched = true;
  }

  /** The camera goes to resident `resident` and stays with her, wherever she goes (`OpenWorldScan.picked`), until the player picks another. */
  watch(resident: number): void {
    this.withPeers();
    this.pick(SUBJECT.civilian, resident);
  }

  /** The player's pick: the camera stays with it, a resident also where nobody sees her. */
  private pick(kind: SubjectKind, id: number): void {
    this.scan.picked = kind === SUBJECT.civilian ? id : NO_SUBJECT;
    this.stays = true;
    this.director.follow(kind, id, Infinity);
  }

  /** Whether the subject on screen was picked by name (`watch`). */
  get watching(): boolean {
    return this.scan.picked !== NO_SUBJECT;
  }

  /** The subject on screen, null before the first (nothing in the world worth a look yet). */
  get subject(): { kind: SubjectKind; id: number } | null {
    return this.director.kind < 0 ? null : { kind: this.director.kind as SubjectKind, id: this.director.id };
  }

  /** Whether somebody of the city's stands within `within` m of (x, z). */
  isSomebodyNear(x: number, z: number, within: number): boolean {
    return this.scan.isSomebodyNear(x, z, within);
  }

  /** The director's cuts so far. */
  get cuts(): number {
    return this.director.cuts;
  }

  /** One frame of the director; true when it cut to another subject. */
  step(wallDt: number): boolean {
    this.ringAge += wallDt;
    this.followThrough();
    const cut = this.director.step(wallDt, this.scan);
    // Whom the player picked is no more: the cuts go on.
    if (cut) this.letGo();
    return cut;
  }

  /** Whoever leaves the car on screen, or gets into one, stays on screen. */
  private followThrough(): void {
    const { kind, id } = this.director;
    if (kind === SUBJECT.driver) {
      const driver = this.scan.driverOf(id);
      if (id !== this.car || driver >= 0) this.driver = driver;
      else if (this.driver >= 0 && this.scan.watchable(SUBJECT.civilian, this.driver)) {
        this.director.become(SUBJECT.civilian, this.driver);
        if (this.stays) this.scan.picked = this.driver;
      }
      this.car = id;
      return;
    }
    this.car = NO_SUBJECT;
    if (kind !== SUBJECT.civilian || this.watching || this.scan.watchable(SUBJECT.civilian, id)) return;
    const car = this.scan.carOf(id);
    if (car < 0 || !this.scan.watchable(SUBJECT.driver, car)) return;
    this.director.become(SUBJECT.driver, car);
  }

  /** The bubble for the subject on screen; null when there is none. */
  text(): LookText | null {
    return this.director.kind < 0 ? null : this.scan.textOf(this.director.kind as SubjectKind, this.director.id);
  }

  /**
   * Frames the subject in `camera`; false (the regular camera keeps it) while there is none to follow. While the player turns the view (`orbit.held`) the orbit camera has it, round the subject, and the subject is
   * kept; when he lets go the shot picks up from where the camera stands.
   */
  aim(camera: THREE.PerspectiveCamera, sight: Sight, wallDt: number, orbit: AutoOrbit): boolean {
    if (this.director.kind < 0 || !this.scan.poseOf(this.director.kind as SubjectKind, this.director.id, this.pose)) {
      orbit.release();
      return false;
    }
    _look.set(this.pose.x, this.pose.y + this.pose.aimUp, this.pose.z);
    const held = orbit.held(wallDt);
    if (held && !this.wasHeld && this.framedCuts === this.director.cuts) this.cam.yieldTo(camera, this.pose, sight, orbit.lens());
    orbit.aim(_look);
    if (held) {
      this.director.hold(this.stays ? Infinity : MANUAL_HOLD_SECONDS);
      this.wasHeld = true;
      orbit.orbit(wallDt, sight);
      return true;
    }
    if (this.wasHeld) {
      this.wasHeld = false;
      this.framedCuts = this.director.cuts;
      this.cam.adopt(camera, _look);
    } else if (this.framedCuts !== this.director.cuts) {
      this.framedCuts = this.director.cuts;
      this.cam.cut(sideOf(this.seed, this.director.cuts));
    }
    this.cam.update(camera, this.pose, sight, wallDt, orbit.lens(), this.director.left);
    for (let tries = 0; this.cam.blind && tries < BLIND_TRIES && this.director.pass(this.scan); tries++) {
      if (!this.scan.poseOf(this.director.kind as SubjectKind, this.director.id, this.pose)) break;
      this.framedCuts = this.director.cuts;
      this.cam.cut(sideOf(this.seed, this.director.cuts));
      this.cam.update(camera, this.pose, sight, 0, orbit.lens(), this.director.left);
    }
    return true;
  }

  /**
   * Q/E: the next (`dir` 1) or the previous (-1) person, foot cop or driver (other players' cars first, `withPeers`) in the walk of the subjects by distance from where it began (the subject on screen, else (x, z)), which is kept between presses so a
   * press back undoes a press on. `levelOf`: how much of the stat he has picked a resident has; those who have any come first, most first, from the top at the first press. The camera goes there and stays with it (`pick`). False when there is nobody to go to.
   */
  cycle(dir: 1 | -1, x: number, z: number, levelOf: ((resident: number) => number) | null = null): boolean {
    const isNewOrder = levelOf !== this.levelOf;
    this.levelOf = levelOf;
    if (isNewOrder || this.ringAge > RING_STALE_SECONDS || this.ringCount === 0 || !this.ringHolds(this.director.kind, this.director.id)) this.buildRing(x, z);
    if (isNewOrder && levelOf !== null) this.ringAt = NO_SUBJECT;
    const count = this.ringCount;
    for (let tried = 0; tried < count; tried++) {
      this.ringAt = this.ringAt === NO_SUBJECT ? (dir > 0 ? 0 : count - 1) : (((this.ringAt + dir) % count) + count) % count;
      const kind = this.ring.kind[this.ringAt]! as SubjectKind;
      const id = this.ring.id[this.ringAt]!;
      if (kind === this.director.kind && id === this.director.id) continue;
      if (!this.scan.watchable(kind, id)) continue;
      this.pick(kind, id);
      this.ringAge = 0;
      return true;
    }
    return false;
  }

  /** The walk is the subjects now: other players' cars (`withPeers`), then people, foot cops and drivers, each part nearest first by distance from the subject on screen, or from (x, z) with none. */
  private buildRing(x: number, z: number): void {
    const table = this.ring;
    table.clear();
    this.scan.fill(table);
    let aroundX = x;
    let aroundZ = z;
    if (this.director.kind >= 0 && this.scan.poseOf(this.director.kind as SubjectKind, this.director.id, this.ringPose)) {
      aroundX = this.ringPose.x;
      aroundZ = this.ringPose.z;
    }
    let kept = 0;
    for (let at = 0; at < table.count; at++) {
      const kind = table.kind[at]! as SubjectKind;
      const id = table.id[at]!;
      if (!WALKED.includes(kind) || !this.scan.poseOf(kind, id, this.ringPose)) continue;
      const distance = (this.ringPose.x - aroundX) ** 2 + (this.ringPose.z - aroundZ) ** 2;
      const person = this.levelOf === null ? -1 : this.scan.personOf(kind, id);
      const level = person < 0 ? 0 : this.levelOf!(person);
      const rank = level > 0 ? -level : distance;
      const peer = this.levelOf === null && this.scan.isPeer(kind, id) ? 1 : 0;
      let into = kept++;
      while (into > 0 && (this.ringPeer[into - 1]! < peer || (this.ringPeer[into - 1] === peer && this.ringRank[into - 1]! > rank))) {
        table.kind[into] = table.kind[into - 1]!;
        table.id[into] = table.id[into - 1]!;
        this.ringRank[into] = this.ringRank[into - 1]!;
        this.ringPeer[into] = this.ringPeer[into - 1]!;
        into--;
      }
      table.kind[into] = kind;
      table.id[into] = id;
      this.ringRank[into] = rank;
      this.ringPeer[into] = peer;
    }
    table.count = kept;
    this.ringCount = kept;
    this.ringAge = 0;
    this.ringAt = NO_SUBJECT;
    for (let at = 0; at < kept; at++) {
      if (table.kind[at] === this.director.kind && table.id[at] === this.director.id) {
        this.ringAt = at;
        return;
      }
    }
  }

  /** The walk has the subject (kind, id). */
  private ringHolds(kind: number, id: number): boolean {
    for (let at = 0; at < this.ringCount; at++) if (this.ring.kind[at] === kind && this.ring.id[at] === id) return true;
    return false;
  }
}
