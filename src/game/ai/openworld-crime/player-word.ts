import { tickAt } from "../civilians/civilian-clock.ts";
import { CASE_KIND } from "./case-table.ts";
import { STAND_OFF } from "./crime-constants.ts";
import type { FootLaw } from "./foot-law.ts";
import type { PlayerLaw } from "./player-law.ts";

/** The cop has his say from this near (m), and stays this long (s) to look him over. Tuned by feel. */
const SAYS_WITHIN = 2.4;
const LOOKS_SECONDS = 6;
/** He does not go after him: not there after this long (s), he lets it be, and tries again no sooner than this (s). */
const COMES_SECONDS = 25;
const AGAIN_SECONDS = 60;

/** Host: a free cop who sees a player on foot the police were told of over a rumor walks up to him, says his piece, looks him over and goes back to his beat. No hold, no chase, no arrest: those are `PlayerLaw`'s, and end this. */
export class PlayerWord {
  private readonly law: FootLaw;
  private readonly player: PlayerLaw;
  private readonly actor: number;
  private caseIndex = -1;
  private beganAt = -Infinity;
  private saidAt = Infinity;

  constructor(law: FootLaw, player: PlayerLaw, actor: number) {
    this.law = law;
    this.player = player;
    this.actor = actor;
  }

  /** The cop who talks to him, -1 for none, and for how long (s) at crowd second `seconds`. */
  get cop(): number {
    return this.caseIndex >= 0 && this.saidAt !== Infinity ? this.law.table.copAt(this.caseIndex, 0) : -1;
  }

  saidFor(seconds: number): number {
    return seconds - this.saidAt;
  }

  poll(seconds: number): void {
    const { law, player, actor } = this;
    const { body } = player;
    if (!law.authority || this.caseIndex >= 0 || seconds - this.beganAt < AGAIN_SECONDS || !this.isOpenToIt() || law.graced(actor) || !law.source.askedPlayer(actor)) return;
    const cop = law.copWhoSees(body.x, body.z);
    const caseIndex = cop < 0 ? -1 : law.beginCase(CASE_KIND.playerWord, tickAt(seconds));
    if (caseIndex < 0) return;
    this.caseIndex = caseIndex;
    this.beganAt = seconds;
    this.saidAt = Infinity;
    law.cops.assign(cop, caseIndex);
    law.table.setCop(caseIndex, 0, cop);
  }

  /** Whether he is on foot in the street and nobody is after him. */
  private isOpenToIt(): boolean {
    return this.player.body.present && !this.player.isUp && !this.player.chasing;
  }

  /** One grid step of case `caseIndex`; false when it is not this player's. */
  step(caseIndex: number, seconds: number): boolean {
    if (caseIndex !== this.caseIndex) return false;
    const { law } = this;
    const { body } = this.player;
    const cop = law.table.copAt(caseIndex, 0);
    const isSaid = this.saidAt !== Infinity;
    if (cop < 0 || !this.isOpenToIt() || (isSaid ? this.saidFor(seconds) > LOOKS_SECONDS : seconds - this.beganAt > COMES_SECONDS)) {
      this.caseIndex = -1;
      law.closeCase(caseIndex);
    } else if (isSaid) {
      law.cops.aimX[cop] = body.x;
      law.cops.aimZ[cop] = body.z;
    } else if (law.cops.gapTo(cop, body.x, body.z) > SAYS_WITHIN) law.spacing.aimRound(caseIndex, 0, cop, body.x, body.z, STAND_OFF);
    else {
      this.saidAt = seconds;
      law.cops.grip(cop);
      law.raisePlayerAsked(this.actor, cop, seconds);
    }
    return true;
  }
}
