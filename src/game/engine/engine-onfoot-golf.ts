import * as THREE from "three";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import type { FootHud } from "../hud/hud-store.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";
import { STRAIGHT_UP } from "../kernel/scalar.ts";
import type { RagdollSystem } from "../present/engine-ragdoll.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { isTee } from "../world/openworld/roof-range.ts";
import { TORSO_ABOVE_FEET } from "./body-follow.ts";
import { DRIVE_FASTEST, MAT_TAKEN } from "./openworld-golf.ts";

/** What his golf needs of the engine. A lie is where a ball is played from: a mat of the driving range (`isTee`), or a hole of the mini golf. */
export type GolfHost = {
  readonly ragdolls: Pick<RagdollSystem, "walkerTorso" | "walker">;
  /** The lie somebody with his feet at (x, feet, z) can play, a mat's ball's place into `ball`; -1 for none, `MAT_TAKEN` for a mat somebody else is on. A ball is laid out for him there (-1: no longer). */
  lieNear(x: number, feet: number, z: number, ball: THREE.Vector3): number;
  layBall(lie: number): void;
  /** What the HUD calls playing from lie `lie`; and what his last hole took, while it shows. */
  lieWords(lie: number): string;
  golfScore(): string | null;
  /** The ray he aims along, into `out` (`OnFootHost.aimRay`). */
  aimRay(centre: boolean, out: LookRay): void;
  /** His ball leaves `from` at `v` m/s: everybody in a room sees it. */
  driven(from: THREE.Vector3, v: THREE.Vector3): void;
  /** He putts from lie `lie` along the level unit (dirX, dirZ), `strength` (0 to 1) of the hardest. */
  putted(lie: number, dirX: number, dirZ: number, strength: number): void;
  /** What he swings in his hand is heard to go through the air, whether it meets something or not. */
  swings(): void;
  /** Whether somebody with his feet at (x, feet, z) is up on the range. */
  isOnRange(x: number, feet: number, z: number): boolean;
  /** What the HUD says of it changed. */
  changed(): void;
};

/** The swing's strength goes from nothing to all of it in this long (s), and back, as long as he holds it. */
const FULL_SECONDS = 1.1;
/** A press this short (s) is a click: the strength runs on, and the next click strikes. */
const CLICK_SECONDS = 0.2;
/** The least a ball is driven (m/s), and the least of the hardest putt, however weak the swing. */
const DRIVE_SLOWEST = 9;
const PUTT_LEAST = 0.08;
/** A ball goes up this steeply (rad) when he looks level, more as he looks up, between these two. */
const LOFT = { level: 0.5, least: 0.12, most: 1 } as const;
/** The club meets the ball this long (s) after he lets go, and for a putt it goes back only this share of the way. */
const LANDS_SECONDS = 0.07;
const PUTT_BACK = 0.3;
/** The next ball lies there this long (s) after one is struck. */
const NEXT_BALL_SECONDS = 1.4;
/** The HUD shows the strength in steps of this much (%). */
const SHOWN_STEP = 10;

const _torso = new THREE.Vector3();
const _v = new THREE.Vector3();
const _aim = new LookRay();

/** A player with a golf club up at the range: at a ball a press winds him up and letting go strikes it, the harder the nearer the strength was to full. Anywhere else the club is swung as a bat is (`blowOf`). */
export class OnFootGolf {
  private readonly host: GolfHost;
  private lie = -1;
  private readonly ball = new THREE.Vector3();
  /** How long (s) he has been winding up (-1: he is not), and whether the control has been down since. */
  private woundFor = -1;
  private isDown = false;
  /** The seconds until his club meets the ball (-1: no swing is under way), and until the next ball lies there. */
  private strikeIn = -1;
  private nextIn = 0;
  private strength = 0;
  private shown = 0;
  private score: string | null = null;
  /** He has been up on the range with the club in his hand; and he has just gone off with it (`takeStray`). */
  private wasUp = false;
  private strayed = false;

  constructor(host: GolfHost) {
    this.host = host;
  }

  /** He is not on foot any more, or his hands are the police's. */
  leave(): void {
    this.stand(HELD.none);
  }

  /** Whether he has just gone off the range with one of its clubs: told once. */
  takeStray(): boolean {
    const { strayed } = this;
    this.strayed = false;
    return strayed;
  }

  /** Whether fire is his golf's: at a ball, or at a mat somebody else is on, where a click must not be a blow at her. */
  get hasFire(): boolean {
    return this.lie >= 0 || this.lie === MAT_TAKEN;
  }

  /** The control goes down with the club in his hand: true when his golf has it. */
  press(): boolean {
    if (this.lie < 0) return this.hasFire;
    if (this.strikeIn >= 0 || this.nextIn > 0) return true;
    if (this.woundFor >= 0) {
      this.swing();
      return true;
    }
    this.woundFor = 0;
    this.isDown = true;
    return true;
  }

  /** The control comes up. */
  release(): void {
    if (this.woundFor < 0 || !this.isDown) return;
    this.isDown = false;
    if (this.woundFor >= CLICK_SECONDS) this.swing();
  }

  /** Once a frame on foot, with thing `held` in his hand. */
  frame(dt: number, held: number): void {
    this.stand(held);
    if (this.nextIn > 0) {
      this.nextIn -= dt;
      if (this.nextIn <= 0) this.host.layBall(this.lie);
    }
    if (this.woundFor >= 0) this.windUp(dt);
    if (this.strikeIn >= 0) {
      this.strikeIn -= dt;
      if (this.strikeIn < 0) this.strike();
    }
    const shown = this.woundFor < 0 ? 0 : SHOWN_STEP * Math.round((100 * this.wound()) / SHOWN_STEP);
    const score = this.host.golfScore();
    if (shown === this.shown && score === this.score) return;
    this.shown = shown;
    this.score = score;
    this.host.changed();
  }

  /** What the HUD shows of `name`, what is swung in his hand: at a golf ball, what playing it is and how far he has wound up. */
  hud(name: string, aiming: boolean): NonNullable<FootHud["thing"]> {
    if (this.score !== null) return { name, use: "Swing", aiming, note: ["Mini golf", this.score] };
    if (this.lie === MAT_TAKEN) return { name, use: "Swing", aiming, note: ["Driving range", "wait for a free mat"] };
    if (this.lie < 0) return { name, use: "Swing", aiming };
    return { name, use: isTee(this.lie) ? "Tee off" : "Putt", aiming, ball: this.woundFor >= 0 ? `hit at ${this.shown} %` : this.host.lieWords(this.lie) };
  }

  /** Finds the ball he is at; stepping away from one, or without the club, whatever he was at is over. */
  private stand(held: number): void {
    const { ragdolls } = this.host;
    const stands = held === HELD.golfClub && ragdolls.walker.state === "stand" && ragdolls.walkerTorso(_torso);
    const feet = _torso.y - TORSO_ABOVE_FEET;
    const isUp = stands && this.host.isOnRange(_torso.x, feet, _torso.z);
    if (stands && this.wasUp && !isUp) this.strayed = true;
    if (stands || held !== HELD.golfClub) this.wasUp = isUp;
    const lie = isUp ? this.host.lieNear(_torso.x, feet, _torso.z, this.ball) : -1;
    if (lie === this.lie) return;
    this.lie = lie;
    ragdolls.walker.wound = lie < 0 ? -1 : 0;
    this.woundFor = -1;
    this.strikeIn = -1;
    this.nextIn = 0;
    this.host.layBall(lie);
    this.host.changed();
  }

  /** He winds up, and turns to where he looks. */
  private windUp(dt: number): void {
    const { walker } = this.host.ragdolls;
    this.woundFor += dt;
    walker.wound = this.wound() * (isTee(this.lie) ? 1 : PUTT_BACK);
    this.host.aimRay(true, _aim);
    walker.heading = detAtan2(_aim.dirX, _aim.dirZ);
  }

  /** The strength (0 to 1) he has wound up to: up and down as long as he waits. */
  private wound(): number {
    const way = (this.woundFor / FULL_SECONDS) % 2;
    return way < 1 ? way : 2 - way;
  }

  private swing(): void {
    this.strength = this.wound();
    this.woundFor = -1;
    this.isDown = false;
    const { walker } = this.host.ragdolls;
    if (walker.punch(!isTee(this.lie))) {
      this.strikeIn = LANDS_SECONDS;
      if (isTee(this.lie)) this.host.swings();
    }
    walker.wound = 0;
  }

  /** The club meets the ball: off it goes where he looks. */
  private strike(): void {
    this.host.aimRay(true, _aim);
    const level = hypot2(_aim.dirX, _aim.dirZ);
    if (level < STRAIGHT_UP) return;
    if (!isTee(this.lie)) {
      this.host.putted(this.lie, _aim.dirX / level, _aim.dirZ / level, Math.max(PUTT_LEAST, this.strength));
      return;
    }
    const loft = Math.max(LOFT.least, Math.min(LOFT.most, LOFT.level + _aim.dirY));
    const speed = DRIVE_SLOWEST + (DRIVE_FASTEST - DRIVE_SLOWEST) * this.strength;
    const ahead = (speed * detCos(loft)) / level;
    this.nextIn = NEXT_BALL_SECONDS;
    this.host.layBall(-1);
    this.host.driven(this.ball, _v.set(ahead * _aim.dirX, speed * detSin(loft), ahead * _aim.dirZ));
  }
}
