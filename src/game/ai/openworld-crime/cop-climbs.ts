import { detAtan2, detCos, detSin, hypot2, hypot3 } from "../../kernel/physics-core.js";
import { LADDER } from "../../world/openworld/openworld-roofs.ts";
import { OFF_BELOW_TOP, wayPoint } from "../../world/openworld/openworld-ways-up.ts";
import { WAY } from "../../world/openworld/walk-graph.ts";
import { CRIME_STEP_SECONDS, FOOT_COP_COUNT } from "./crime-constants.ts";
import { COP_MODE, type FootCops } from "./foot-cops.ts";
import type { FootWalkers } from "./foot-walkers.ts";
import type { FootBody, Spot } from "./offence-source.ts";
import type { RoofRoutes } from "./roof-routes.ts";

/** Up and down the rungs, and over a roof (m/s): brisk, as he runs in the street. */
const COP_CLIMB_SPEED = 1.7;
const ROOF_SPEED = 4;
/** In at a house's door and up its stairs to the hatch he takes this long (s), and so many a metre. */
const DOOR_SECONDS = 2;
const STAIRS_SECONDS_PER_METRE = 0.7;
/** He takes hold of a ladder from this near (m) its foot or its top. */
const AT_WAY = 0.6;
/** He goes up or down to the next roof at most so far (m) in a step. */
const RISE = 0.3;
/** What he tries (rad off his way) with something in it. */
const TURNS = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8] as const;
/** He stops with somebody's feet less than this (m) over his on the same ladder, and is kicked off it by one who comes down to this (m). */
const UNDER = 1.9;
const KICKED = 1.5;
const SAME_LADDER = 0.6;

/** The points of a climb: the foot, the top rung, over the edge, the roof. */
const POINTS = 4;

/** The cops who go up after somebody on a roof: the ladder or the house's stairs, over the roofs, and down again when he has come down, got away or is caught. */
export class CopClimbs {
  readonly routes: RoofRoutes;
  /** Per cop: the way he is on or takes next, and the roof he makes for (-1: down to the street). */
  readonly way = new Int16Array(FOOT_COP_COUNT).fill(-1);
  private readonly wants = new Int16Array(FOOT_COP_COUNT).fill(-1);
  /** Per cop: whether he goes up, the points (x, y, z) of the climb and the next of them, and the crowd second he is out of the house. */
  private readonly rises = new Uint8Array(FOOT_COP_COUNT);
  private readonly path = new Float64Array(3 * POINTS * FOOT_COP_COUNT);
  private readonly next = new Uint8Array(FOOT_COP_COUNT);
  private readonly outAt = new Float64Array(FOOT_COP_COUNT);
  private readonly cops: FootCops;
  private readonly walkers: FootWalkers;
  private readonly players: readonly { readonly body: FootBody }[];
  private readonly kicked: (cop: number, body: FootBody) => void;
  private readonly spot: Spot = { x: 0, z: 0 };

  /** `kicked`: a cop on a ladder is kicked off it by the player of `body`, who comes down it. */
  constructor(cops: FootCops, walkers: FootWalkers, routes: RoofRoutes, players: readonly { readonly body: FootBody }[], kicked: (cop: number, body: FootBody) => void) {
    this.cops = cops;
    this.walkers = walkers;
    this.routes = routes;
    this.players = players;
    this.kicked = kicked;
  }

  /** Whether cop `cop` is off the street: on a ladder, in the house or on the roofs. */
  isUp(cop: number): boolean {
    const mode = this.cops.mode[cop];
    return mode === COP_MODE.climb || mode === COP_MODE.inside || this.walkers.y[cop]! > 0;
  }

  /** Cop `cop`, on the roofs or on his way up, goes on for roof `roof`; -1: he comes down. */
  goFor(cop: number, roof: number): void {
    this.wants[cop] = roof;
  }

  /** How fast (m/s, up positive) cop `cop` goes on the rungs, 0 off them: what carries him between two of the host's records. */
  paceOf(cop: number): number {
    return this.cops.mode[cop] !== COP_MODE.climb || this.playerOver(cop) >= 0 ? 0 : this.rises[cop] === 1 ? COP_CLIMB_SPEED : -COP_CLIMB_SPEED;
  }

  /** The way `rank` ways from the nearest of (x, z) that serves roof `roof`, -1 when there are not so many. */
  wayFor(roof: number, x: number, z: number, rank = 0): number {
    let after = -1;
    let best = -1;
    for (let taken = 0; taken <= rank; taken++) {
      best = -1;
      let bestGap = Infinity;
      for (let at = 0; at < this.routes.ways.length; at++) {
        if (!this.routes.serves(this.routes.ways[at]!, roof)) continue;
        this.routes.footOf(at, this.spot);
        // Two ways as far as each other are told apart by a hair of their number.
        const gap = hypot2(this.spot.x - x, this.spot.z - z) + at * 1e-6;
        if (gap <= after || gap >= bestGap) continue;
        bestGap = gap;
        best = at;
      }
      after = bestGap;
    }
    return best;
  }

  /** Where way `way` is taken in the street, into `out`. */
  footOf(way: number, out: Spot): void {
    this.routes.footOf(way, out);
  }

  /** Cop `cop` in the street makes for way `way` to get to roof `roof`, and goes up it once he is there. */
  send(cop: number, way: number, roof: number, seconds: number): void {
    const { cops, spot } = this;
    this.footOf(way, spot);
    cops.aimX[cop] = spot.x;
    cops.aimZ[cop] = spot.z;
    if (cops.gapTo(cop, spot.x, spot.z) > AT_WAY) return;
    this.wants[cop] = roof;
    this.begin(cop, way, true, seconds);
  }

  private begin(cop: number, way: number, up: boolean, seconds: number): void {
    const { walkers, cops } = this;
    this.way[cop] = way;
    this.rises[cop] = up ? 1 : 0;
    this.next[cop] = 0;
    walkers.halt(cop);
    this.lay(cop, way, up);
    if (up && this.routes.ways[way]!.kind === WAY.hatch) this.goIn(cop, way, seconds);
    else cops.mode[cop] = COP_MODE.climb;
  }

  /** Into the house, by its door or down through its hatch. */
  private goIn(cop: number, way: number, seconds: number): void {
    this.cops.mode[cop] = COP_MODE.inside;
    this.outAt[cop] = seconds + DOOR_SECONDS + STAIRS_SECONDS_PER_METRE * this.routes.ways[way]!.foot;
  }

  /** The points of the climb by way `at`: on, along the rungs, over the edge and onto the roof; the other way round going down. */
  private lay(cop: number, at: number, up: boolean): void {
    const way = this.routes.ways[at]!;
    const line = wayPoint(way, 0, LADDER.climber);
    const low = way.skip?.to ?? 0;
    for (let k = 0; k < POINTS; k++) {
      const step = up ? k : POINTS - 1 - k;
      const o = 3 * (cop * POINTS + k);
      const onRoof = step === 3;
      this.path[o] = onRoof ? way.topX : step === 2 ? (line.x + way.topX) / 2 : line.x;
      this.path[o + 1] = onRoof ? way.top : step === 2 ? way.top + (way.skip === undefined ? 0 : 0.4) : step === 1 ? way.top - OFF_BELOW_TOP : low;
      this.path[o + 2] = onRoof ? way.topZ : step === 2 ? (line.z + way.topZ) / 2 : line.z;
    }
  }

  /** One grid step of cop `cop`, if he is off the street. */
  step(cop: number, seconds: number): void {
    const mode = this.cops.mode[cop];
    if (mode === COP_MODE.climb) this.climb(cop, seconds);
    else if (mode === COP_MODE.inside && seconds >= this.outAt[cop]!) this.comeOut(cop);
    else if (this.walkers.y[cop]! > 0) {
      if (mode === COP_MODE.roof) this.overRoofs(cop, seconds);
      this.settle(cop);
    }
  }

  /** Out of the house: through its hatch, or by its door into the street. */
  private comeOut(cop: number): void {
    const way = this.routes.ways[this.way[cop]!]!;
    if (this.rises[cop] === 1) {
      const line = wayPoint(way, 0, LADDER.climber);
      this.walkers.place(cop, line.x, line.z, way.skip!.to);
      this.cops.mode[cop] = COP_MODE.climb;
      return;
    }
    this.footOf(this.way[cop]!, this.spot);
    this.walkers.place(cop, this.spot.x, this.spot.z);
    this.onStreetAgain(cop);
  }

  /** Cop `cop` stands at the foot of way `way`, wherever up there he was. */
  bringDown(cop: number, way: number): void {
    this.footOf(way, this.spot);
    this.walkers.halt(cop);
    this.walkers.place(cop, this.spot.x, this.spot.z);
    this.onStreetAgain(cop);
  }

  /** Cop `cop` has come off his ladder or his roof: he is in the street at (x, z). */
  comeOff(cop: number, x: number, z: number): void {
    this.walkers.place(cop, x, z);
    this.onStreetAgain(cop);
  }

  private onStreetAgain(cop: number): void {
    this.way[cop] = -1;
    this.cops.backOnStreet(cop);
  }

  private climb(cop: number, seconds: number): void {
    const { walkers, path } = this;
    const over = this.playerOver(cop);
    if (over >= 0) {
      walkers.speed[cop] = 0;
      // One who comes down on him kicks him off.
      const { body } = this.players[over]!;
      if (body.feet - walkers.y[cop]! < KICKED) this.kicked(cop, body);
      return;
    }
    const way = this.routes.ways[this.way[cop]!]!;
    let left = COP_CLIMB_SPEED * CRIME_STEP_SECONDS;
    while (left > 0 && this.next[cop]! < POINTS) {
      const o = 3 * (cop * POINTS + this.next[cop]!);
      const dx = path[o]! - walkers.x[cop]!;
      const dy = path[o + 1]! - walkers.y[cop]!;
      const dz = path[o + 2]! - walkers.z[cop]!;
      const gap = hypot3(dx, dy, dz);
      const share = gap <= left ? 1 : left / gap;
      walkers.x[cop]! += dx * share;
      walkers.y[cop]! += dy * share;
      walkers.z[cop]! += dz * share;
      left -= gap;
      if (share === 1) this.next[cop]!++;
    }
    walkers.speed[cop] = 0;
    walkers.yaw[cop] = detAtan2(-way.outX, -way.outZ);
    if (this.next[cop]! < POINTS) return;
    if (this.rises[cop] === 1) this.cops.mode[cop] = COP_MODE.roof;
    else if (way.kind === WAY.hatch) {
      walkers.y[cop] = 0;
      this.goIn(cop, this.way[cop]!, seconds);
    } else {
      walkers.y[cop] = 0;
      this.onStreetAgain(cop);
    }
  }

  /** The player who hangs on the ladder over cop `cop`, -1 for none: he waits under him. */
  private playerOver(cop: number): number {
    const { walkers } = this;
    for (let actor = 0; actor < this.players.length; actor++) {
      const { body } = this.players[actor]!;
      const over = body.feet - walkers.y[cop]!;
      if (!body.present || over <= 0 || over > UNDER || this.rises[cop] === 0 || this.cops.gapTo(cop, body.x, body.z) > SAME_LADDER) continue;
      return actor;
    }
    return -1;
  }

  /** On the roofs: to where he aims on the roof he makes for, by the crossings between; or to the nearest way down. */
  private overRoofs(cop: number, seconds: number): void {
    const { walkers, cops, routes, spot } = this;
    const on = routes.under(walkers.x[cop]!, walkers.y[cop]!, walkers.z[cop]!);
    const wanted = cops.caseOf[cop]! < 0 ? -1 : this.wants[cop]!;
    if (on >= 0 && (wanted < 0 || !routes.leads(on, wanted))) {
      this.headDown(cop, on, seconds);
      return;
    }
    spot.x = cops.aimX[cop]!;
    spot.z = cops.aimZ[cop]!;
    if (on >= 0 && on !== wanted) routes.crossing(on, wanted, spot);
    this.walkOver(cop, spot.x, spot.z, wanted);
  }

  private headDown(cop: number, on: number, seconds: number): void {
    const { walkers, routes, spot } = this;
    const at = this.wayDown(on, walkers.x[cop]!, walkers.z[cop]!);
    if (at < 0) return;
    const way = routes.ways[at]!;
    if (way.roof !== on) routes.crossing(on, way.roof, spot);
    else {
      spot.x = way.topX;
      spot.z = way.topZ;
      if (hypot2(walkers.x[cop]! - spot.x, walkers.z[cop]! - spot.z) <= AT_WAY) {
        this.begin(cop, at, false, seconds);
        return;
      }
    }
    this.walkOver(cop, spot.x, spot.z, way.roof);
  }

  /** The nearest way down that roof `on` leads to, by where one steps onto it; -1 for none. */
  wayDown(on: number, x: number, z: number): number {
    let best = -1;
    let bestGap = Infinity;
    for (let at = 0; at < this.routes.ways.length; at++) {
      const way = this.routes.ways[at]!;
      const gap = hypot2(way.topX - x, way.topZ - z);
      if (gap >= bestGap || !this.routes.leads(on, way.roof)) continue;
      bestGap = gap;
      best = at;
    }
    return best;
  }

  /** A step toward (x, z) over the roofs, round what stands on them, and onto none that takes him farther from roof `goal` (`RoofRoutes.isOnward`). */
  private walkOver(cop: number, x: number, z: number, goal: number): void {
    const { walkers } = this;
    const gap = this.cops.gapTo(cop, x, z);
    walkers.speed[cop] = 0;
    const on = this.routes.under(walkers.x[cop]!, walkers.y[cop]!, walkers.z[cop]!);
    const pace = Math.min(gap, ROOF_SPEED * CRIME_STEP_SECONDS);
    const heading = detAtan2(x - walkers.x[cop]!, z - walkers.z[cop]!);
    for (let turn = 0; turn < TURNS.length && gap > 0.05; turn++) {
      const nextX = walkers.x[cop]! + detSin(heading + TURNS[turn]!) * pace;
      const nextZ = walkers.z[cop]! + detCos(heading + TURNS[turn]!) * pace;
      if (!this.routes.holds(nextX, nextZ, walkers.y[cop]!)) continue;
      const over = this.routes.under(nextX, walkers.y[cop]!, nextZ);
      if (over >= 0 && goal >= 0 && !this.routes.isOnward(on, over, goal)) continue;
      walkers.shift(cop, nextX, nextZ, CRIME_STEP_SECONDS);
      walkers.yaw[cop] = heading + TURNS[turn]!;
      break;
    }
  }

  /** His feet come to the roof he is over. */
  private settle(cop: number): void {
    const { walkers } = this;
    const on = this.routes.under(walkers.x[cop]!, walkers.y[cop]!, walkers.z[cop]!);
    if (on >= 0) walkers.y[cop]! += Math.max(-RISE, Math.min(RISE, this.routes.topOf(on) - walkers.y[cop]!));
  }
}
