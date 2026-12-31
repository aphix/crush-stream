import { detAtan2 } from "../../kernel/physics-core.js";
import { tickAt } from "../civilians/civilian-clock.ts";
import { DECISION_HZ, NEVER_TICK } from "../civilians/civilian-constants.ts";
import { CASE_KIND, SUBJECT_MODE } from "./case-table.ts";
import { CAR_COP, COPS_PER_CASE, FACE_GAP, FOOT_COPS_PER_CASE, FOOT_HOLD_SPEED, HOLD_HEIGHT, STAND_OFF } from "./crime-constants.ts";
import { CHASE_STEP, DEED, RUNG, WHY } from "./chase-ladder.ts";
import { RoofCustody } from "./roof-custody.ts";
import { COP_MODE } from "./foot-cops.ts";
import type { FootLaw } from "./foot-law.ts";
import type { FootArrestPorts, FootBody, FootDoes, Spot } from "./offence-source.ts";
import { HOLD, PlayerHold } from "./player-hold.ts";

/** Out of a wrecked police car he stands in the street once his machine has said so, within this long (s): a guest's word is a round trip away. */
const STANDS_WITHIN_SECONDS = 4;
/** Nobody walks up to a drawn gun: they stop this far (m) from it, inside the hold's reach. */
const GUN_OFF = 2.7;
/** The cop who strikes him down does so from this far (m) behind him; so long (s) after it he is at the station: his own screen is black by then, and everybody else has seen the cop bend over him. */
const KNOCK_FROM = 0.75;
const OUT_SECONDS = 1.7;
/** Somebody who fights him is a fight of his as well if he has struck anybody in so many seconds before the police hear of it; else they come for her alone. */
const BLOW_COUNTS_SECONDS = 60;
/** Whoever saw him run somebody over on foot is on the phone within this many ticks of it (the city hears of it 6 s after), or nobody calls. */
const CALLED_WITHIN_TICKS = 15 * DECISION_HZ;

/**
 * One player on foot (actor `actor`, a car index) under the law, like a resident but with no row or drawing of the law's (his walker is where he is). An offence a cop sees sets the foot cops on him (never a walk across against the signal: a resident gets a word for that, and cops running at a player for it only confuse him), and a cop beside him while he stands
 * (or creeps, under `FOOT_HOLD_SPEED`) runs the bust hold. Only the host judges and raises the events; every peer's copy opens and leads the same chase and arrest from them, and the engine hears it on his own machine only.
 */
export class PlayerLaw {
  readonly body: FootBody = { present: false, x: 0, z: 0, feet: 0, dirX: 0, dirZ: 1, speed: 0, lies: false, strains: false, leaps: false, armed: false };
  /** The cops' hold of him. */
  readonly hold: PlayerHold;
  /** Up there: the roof he was last on (-1: none known), and the way down of an arrest there. */
  private roof = -1;
  private readonly custody: RoofCustody;
  /** Where the police in the street go for him: to him, or to where he has to come down. */
  readonly street: Spot = { x: 0, z: 0 };
  private readonly law: FootLaw;
  private readonly bustSeconds: number;
  private readonly actor: number;
  private readonly door: Spot = { x: 0, z: 0 };
  private caseIndex = -1;
  /** Whether a cop has him in custody (his case's first subject slot runs `Arrests`), and whether the engine has been told a patrol car has him aboard. */
  private arrested = false;

  get isArrested(): boolean {
    return this.arrested;
  }

  private taken = false;
  /** The crowd second he climbed out of a wrecked police car. */
  private outAt = -Infinity;
  /** The crowd second he last struck somebody or fired. */
  private struckAt = -Infinity;
  /** The crowd second his cop struck him down (`knockOut`), Infinity while none has. */
  private knockedAt = Infinity;

  constructor(law: FootLaw, bustSeconds: number, actor: number) {
    this.law = law;
    this.actor = actor;
    this.bustSeconds = bustSeconds;
    this.hold = new PlayerHold(law, this.body, bustSeconds, actor);
    this.custody = new RoofCustody(law, this.body);
  }

  /** Where the player on foot stands now, from the engine; `present` false while he is in a car or is not this peer's. */
  set(present: boolean, x: number, z: number, dirX: number, dirZ: number, speed: number, feet: number, does: FootDoes): void {
    const { body } = this;
    body.present = present;
    body.x = x;
    body.z = z;
    body.dirX = dirX;
    body.dirZ = dirZ;
    body.speed = speed;
    body.feet = feet;
    body.lies = does.lies;
    body.strains = does.strains;
    body.leaps = does.leaps;
    body.armed = does.armed;
    this.findStreet();
  }

  private findStreet(): void {
    const { body, street } = this;
    if (this.isUp && this.law.wayDownFrom(body.x, body.z, street)) return;
    street.x = body.x;
    street.z = body.z;
  }

  /** Whether he is higher than a cop in the street can lay hands on him. */
  get isUp(): boolean {
    return this.body.present && this.body.feet > HOLD_HEIGHT;
  }

  /** Up there: whether a cop sees him, or is on his way up after him. */
  isSeenUp(): boolean {
    const { table, cops, climbs } = this.law;
    for (let index = 0; index < COPS_PER_CASE && this.caseIndex >= 0; index++) {
      const cop = table.copAt(this.caseIndex, index);
      if (cop >= 0 && climbs.isUp(cop) && !cops.isAfter(cop)) return true;
    }
    return this.law.copSeesPlayer(this.body);
  }

  /** The engine's calls for his arrest: his own machine's only. */
  private get engine(): FootArrestPorts | null {
    return this.law.engineOf(this.actor);
  }

  /** The case of him on foot, -1 for none. */
  get openCase(): number {
    return this.caseIndex;
  }

  /** Whether cops on foot are after him, or have him. */
  get chasing(): boolean {
    return this.caseIndex >= 0;
  }

  /** The police are after him still (`ChaseLadder`) and he is on foot: out of the car he fled in, or the cops who were on it have gone. */
  goOn(seconds: number): void {
    if (this.body.present && this.caseIndex < 0) this.open(seconds, this.law.cops.nearestFree(this.body.x, this.body.z), CHASE_STEP.alone);
  }

  /** He is out of the car the police boxed in, at (x, z) by its driver's door: the case of him on foot, for the cop who gets out of his own car (`carCopArrived`) to take him. Its index, -1 with no room or in custody already. */
  pulledOut(x: number, z: number, seconds: number): number {
    if (this.arrested) return -1;
    this.body.x = x;
    this.body.z = z;
    this.body.feet = 0;
    this.findStreet();
    return this.caseIndex >= 0 || this.open(seconds, -1, CHASE_STEP.alone) ? this.caseIndex : -1;
  }

  /** The cop of the car that stopped him, out on the street by now, has him in custody. */
  heldByCarCop(seconds: number): void {
    if (this.caseIndex >= 0) this.arrest(this.caseIndex, this.law.table.slotOf(this.caseIndex, 0), CAR_COP, seconds);
  }

  /** Where and when whoever he ran into last went down with no cop to see it (`NEVER_TICK`: dealt with), and when a call about it ends. */
  private fellX = 0;
  private fellZ = 0;
  private fellTick = NEVER_TICK;
  private callDue = NEVER_TICK;

  /** He struck someone at crowd second `seconds`, by hand or with what he threw: a cop who sees it comes for him. */
  struck(seconds: number): void {
    this.struckAt = seconds;
    this.seenDoing(WHY.struck, seconds);
  }

  /** He ran into somebody, who went down at (x, z): a cop who sees her there comes for him. Whether none does, and it is for others to tell of (`hearCall`). */
  knockedOver(x: number, z: number, seconds: number): boolean {
    if (!this.law.authority || this.arrested) return false;
    if (this.law.copSeesSpot(x, z)) {
      this.comeOverThat(WHY.knockedOver, seconds);
      return false;
    }
    this.fellX = x;
    this.fellZ = z;
    this.fellTick = tickAt(seconds);
    this.callDue = NEVER_TICK;
    return true;
  }

  /** Once a poll: somebody who saw her fall has told the police of it by crowd second `seconds`, as they do of any crime (`FootLaw.callDoneTick`), and they come for him. */
  hearCall(seconds: number): void {
    if (this.fellTick === NEVER_TICK) return;
    const tick = tickAt(seconds);
    if (this.callDue === NEVER_TICK) {
      this.callDue = this.law.callDoneTick(this.fellX, this.fellZ, this.fellTick);
      if (this.callDue === NEVER_TICK && tick > this.fellTick + CALLED_WITHIN_TICKS) this.fellTick = NEVER_TICK;
    }
    if (this.callDue === NEVER_TICK || tick < this.callDue) return;
    this.fellTick = NEVER_TICK;
    if (this.law.authority && !this.arrested) this.comeOverThat(WHY.knockedOver, seconds);
  }

  /** A cop saw him do `why`: he comes for him, and after him already he wants him for that too. */
  private seenDoing(why: number, seconds: number): void {
    if (this.body.present && this.law.authority && !this.arrested && this.law.copSeesPlayer(this.body)) this.comeOverThat(why, seconds);
  }

  /** The police know he did `why`: one cop comes for him, or those after him want him for that too. */
  private comeOverThat(why: number, seconds: number): void {
    const { body } = this;
    if (!body.present) return;
    this.law.ladder.blame(RUNG.player + this.actor, why);
    if (this.caseIndex < 0) this.open(seconds, this.law.cops.nearestFree(body.x, body.z), CHASE_STEP.alone);
  }

  /** He put somebody down or attacked cop `cop` (-1: no cop), or he has fired (`why`): the cops come for him, that one first, whatever he was about. */
  fightKnown(seconds: number, why: number, cop = -1): void {
    this.struckAt = seconds;
    this.comeForHim(seconds, why, cop);
  }

  /** A fight somebody turned on him for has been seen or reported: his too only if he has struck. Whoever is walked into and lets fly has nobody but herself to blame. */
  attackKnown(seconds: number): void {
    if (seconds - this.struckAt <= BLOW_COUNTS_SECONDS) this.comeForHim(seconds, WHY.struck);
  }

  /** The cops come for him, two and a car; after him already, they come on harder (`DEED`). */
  private comeForHim(seconds: number, why: number, cop = -1): void {
    const { body } = this;
    const { cops } = this.law;
    if (!this.law.authority || this.arrested) return;
    this.law.ladder.blame(RUNG.player + this.actor, why);
    this.law.ladder.add(RUNG.player + this.actor, DEED.blow);
    if (this.caseIndex >= 0) this.enlist(cop);
    else if (body.present) this.open(seconds, cops.canTurn(cop) ? cop : cops.nearestFree(body.x, body.z), CHASE_STEP.backup);
  }

  /** One grid step of his chase `caseIndex`: the cops aim where he is and the hold runs while one stands beside him and he is slow; it ends in his arrest, his escape or his getting into a car (the cars are after him then). In custody: the cop's lead of him. */
  step(caseIndex: number, seconds: number): void {
    const { body } = this;
    const { table } = this.law;
    if (this.arrested) {
      if (this.isOut) this.stepOut(table.slotOf(caseIndex, 0), seconds);
      else if (this.custody.active) this.stepRoofCustody(caseIndex, seconds);
      else this.stepCustody(table.slotOf(caseIndex, 0));
      return;
    }
    // Just out of the wreck he stands in the street only once his machine has said so.
    if (!body.present && seconds - this.outAt < STANDS_WITHIN_SECONDS) return;
    if (!body.present || this.law.ladder.step[RUNG.player + this.actor] === CHASE_STEP.none) {
      this.close();
      return;
    }
    const { street } = this;
    const slot = table.slotOf(caseIndex, 0);
    if (this.isUp) this.aimUp(caseIndex, seconds);
    else {
      this.roof = -1;
      for (let index = 0; index < COPS_PER_CASE; index++) this.aimCop(caseIndex, index, body.x, body.z);
    }
    table.spotX[slot] = street.x;
    table.spotZ[slot] = street.z;
    const holder = this.hold.step(caseIndex, seconds);
    if (holder >= 0) this.arrest(caseIndex, slot, holder, seconds);
  }

  /** Cop number `index` of the case, in the street or on the roofs, comes up to him at (x, z), and stops short of him; one on the roofs comes down when he is not up there. */
  private aimCop(caseIndex: number, index: number, x: number, z: number): void {
    const { body } = this;
    const { cops, table, climbs, spacing } = this.law;
    const cop = table.copAt(caseIndex, index);
    if (cop < 0) return;
    climbs.goFor(cop, this.roof);
    if (cops.isAfter(cop)) spacing.aimRound(caseIndex, index, cop, x, z, body.armed ? GUN_OFF : body.speed > FOOT_HOLD_SPEED ? 0 : STAND_OFF);
  }

  /** He is up on a roof: one cop goes up after him by the way that is nearest that cop, the others wait where he may come down, each at another way while there are ways. With none, all wait below him. */
  private aimUp(caseIndex: number, seconds: number): void {
    const { body, street } = this;
    const { table, cops, climbs, spacing } = this.law;
    const on = climbs.routes.roofOf(body.x, body.feet, body.z);
    if (on >= 0) this.roof = on;
    const climber = this.climberOf(caseIndex);
    const taken = climber < 0 ? -1 : climbs.isUp(climber) ? climbs.way[climber]! : climbs.wayFor(this.roof, cops.x(climber), cops.z(climber));
    let rank = 0;
    street.x = body.x;
    street.z = body.z;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop < 0) continue;
      if (climbs.isUp(cop)) this.aimCop(caseIndex, index, body.x, body.z);
      else if (cop === climber) climbs.send(cop, taken, this.roof, seconds);
      else if (cops.isAfter(cop)) {
        let way = climbs.wayFor(this.roof, body.x, body.z, rank++);
        if (way === taken && way >= 0) way = climbs.wayFor(this.roof, body.x, body.z, rank++);
        if (way < 0) way = taken;
        if (way >= 0) climbs.footOf(way, street);
        spacing.aimRound(caseIndex, index, cop, street.x, street.z, STAND_OFF);
      }
    }
    if (taken >= 0) climbs.footOf(taken, street);
  }

  /** The cop who is up after him or goes up next: the one nearest a way to his roof; -1 when nothing leads there. */
  private climberOf(caseIndex: number): number {
    const { table, cops, climbs } = this.law;
    let best = -1;
    let bestGap = Infinity;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(caseIndex, index);
      if (cop < 0) continue;
      if (climbs.isUp(cop)) return cop;
      if (!cops.isAfter(cop)) continue;
      const way = climbs.wayFor(this.roof, cops.x(cop), cops.z(cop));
      if (way < 0) continue;
      climbs.footOf(way, this.street);
      const gap = cops.gapTo(cop, this.street.x, this.street.z);
      if (gap >= bestGap) continue;
      bestGap = gap;
      best = cop;
    }
    return best;
  }

  /** His cop has struck him down (`knockOut`). */
  get isOut(): boolean {
    return this.knockedAt !== Infinity;
  }

  /** How long (s) ago that was at crowd second `seconds`, and who did it. */
  outFor(seconds: number): number {
    return seconds - this.knockedAt;
  }

  get outBy(): number {
    return this.isOut && this.caseIndex >= 0 ? this.law.table.holder[this.law.table.slotOf(this.caseIndex, 0)]! : -1;
  }

  /** His arrest cannot be finished as it goes (a stage over its time, no way down, no car): at the authority his cop strikes him down, and he comes to where a finished one leaves him. False on any other machine, which waits for the host's word, and with nobody arrested. */
  knockOut(seconds: number): boolean {
    if (!this.law.authority || !this.arrested || this.caseIndex < 0) return false;
    if (this.isOut) return true;
    this.goUnder(seconds);
    this.law.raiseGrip(this.actor, this.outBy, seconds);
    return true;
  }

  private goUnder(seconds: number): void {
    const { body } = this;
    const { table, cops, walkers, climbs } = this.law;
    this.knockedAt = seconds;
    this.engine?.knockedOut();
    const cop = table.holder[table.slotOf(this.caseIndex, 0)]!;
    if (cop < 0 || !body.present || cops.mode[cop] === COP_MODE.riding || cops.mode[cop] === COP_MODE.down) return;
    // Whoever is stuck elsewhere is at his side for it.
    const floor = this.isUp ? body.feet : 0;
    if (climbs.isUp(cop) !== this.isUp || cops.gapTo(cop, body.x, body.z) > FACE_GAP || Math.abs(walkers.y[cop]! - floor) > HOLD_HEIGHT) walkers.place(cop, body.x - body.dirX * KNOCK_FROM, body.z - body.dirZ * KNOCK_FROM, floor);
    cops.grip(cop);
    cops.aimX[cop] = body.x;
    cops.aimZ[cop] = body.z;
  }

  private stepOut(slot: number, seconds: number): void {
    if (this.outFor(seconds) < OUT_SECONDS) return;
    this.knockedAt = Infinity;
    this.custody.end();
    this.law.arrests.cutShort(slot, seconds);
  }

  /** Cuffed on a roof: once he and his cop are in the street he is led off as anybody. */
  private stepRoofCustody(caseIndex: number, seconds: number): void {
    const { table, walkers, arrests } = this.law;
    const slot = table.slotOf(caseIndex, 0);
    if (table.mode[slot] === SUBJECT_MODE.free) {
      this.custody.end();
      this.close();
      return;
    }
    const isDown = this.custody.step(this.engine);
    if (this.custody.isStuck) {
      if (this.knockOut(seconds)) return;
      this.custody.cutDown(this.engine);
    } else if (!isDown) return;
    walkers.place(this.law.walkerOf(slot), this.custody.street.x, this.custody.street.z);
    arrests.escort(caseIndex, slot, seconds);
  }

  /** At the authority: he strikes out while a cop has hold of him, and is loose: the cop he had in his neck, -1 for none. */
  strikesOut(seconds: number): number {
    const cop = this.law.authority ? this.hold.hands[0]! : -1;
    if (cop >= 0) this.hold.breakLoose(seconds);
    return cop;
  }

  /** The host's word that cop `cop` has hold of him, or that he is loose (-1): here too. */
  hearGrip(cop: number, seconds: number): void {
    if (this.caseIndex < 0) return;
    // Of one in custody already it says that his cop has struck him down.
    if (this.arrested) {
      if (cop >= 0 && !this.isOut) this.goUnder(seconds);
      return;
    }
    // On a peer without the host's cars nobody saw the car's cop get out.
    if (cop === CAR_COP && this.law.wantsCarCop(this.caseIndex)) this.law.carCopArrived(this.caseIndex, this.body.x - this.body.dirX * FACE_GAP, this.body.z - this.body.dirZ * FACE_GAP);
    if (cop < 0) this.hold.breakLoose(seconds);
    else if (this.enlist(cop)) this.hold.take(cop, seconds);
  }

  /** The host's word that the cops are after him, cop `cop` first (-1: none yet, which this peer's own calling fills as the host's does): the same chase opens here, from where he stands on this machine. */
  hearChase(cop: number, seconds: number): void {
    if (!this.body.present || this.caseIndex >= 0) return;
    this.open(seconds, this.law.cops.canTurn(cop) ? cop : -1, CHASE_STEP.alone);
  }

  /** The host's word that cop `cop` has him in custody: the same arrest starts here, the chase opened first when this peer has none. */
  hearArrest(cop: number, seconds: number): void {
    const { body } = this;
    const { table, cops } = this.law;
    if (cop === CAR_COP && !cops.onStreet(cop)) {
      // He was taken at the wheel: this peer has not seen the car's cop get out.
      const caseIndex = this.law.driverSpot(this.actor, this.door) ? this.pulledOut(this.door.x, this.door.z, seconds) : this.caseIndex;
      if (caseIndex >= 0) {
        this.law.carCopArrived(caseIndex, body.x, body.z);
        this.heldByCarCop(seconds);
      }
      return;
    }
    if (this.arrested || (this.caseIndex < 0 && (!body.present || !this.open(seconds, cop, CHASE_STEP.alone)))) return;
    const holder = this.enlist(cop) ? cop : cops.nearestOfCase(table, this.caseIndex, body.x, body.z);
    if (holder >= 0) this.arrest(this.caseIndex, table.slotOf(this.caseIndex, 0), holder, seconds);
  }

  /** Whether cop `cop` is, or has just been made, one of the cops of his chase: he leaves the case he was on for it. */
  private enlist(cop: number): boolean {
    const { cops } = this.law;
    if (cop < 0 || !cops.onStreet(cop)) return false;
    if (cops.caseOf[cop] === this.caseIndex) return true;
    const index = cops.canTurn(cop) ? this.placeFor(cop) : -1;
    if (index < 0) return false;
    this.law.sendTo(cop, this.caseIndex, index);
    return true;
  }

  /** The place on his chase cop `cop` can have: a free one, else that of the cop farthest from him with free hands; -1 for none. */
  private placeFor(cop: number): number {
    if (cop === CAR_COP) return COPS_PER_CASE - 1;
    const { table, cops } = this.law;
    const { body, hold } = this;
    let farthest = -1;
    let farthestGap = -1;
    for (let index = 0; index < FOOT_COPS_PER_CASE; index++) {
      const other = table.copAt(this.caseIndex, index);
      if (other < 0) return index;
      const gap = cops.gapTo(other, body.x, body.z);
      if (gap <= farthestGap || !cops.canTurn(other) || other === hold.hands[0] || other === hold.hands[1]) continue;
      farthestGap = gap;
      farthest = index;
    }
    return farthest;
  }

  /** Held the whole hold by cop `cop`: he leads the player to a patrol car and the station as he leads a suspect, and the engine hears it. */
  private arrest(caseIndex: number, slot: number, cop: number, seconds: number): void {
    const { table, stats, arrests } = this.law;
    stats.busts++;
    this.law.raiseFootArrested(this.actor, cop, seconds);
    this.engine?.busted(seconds);
    this.law.ladder.close(RUNG.player + this.actor);
    this.arrested = true;
    this.hold.end();
    this.hold.heldFor = 0;
    table.holder[slot] = cop;
    table.carOf[slot] = -1;
    table.tookDown[slot] = 0;
    this.law.walkers.yaw[this.law.walkerOf(slot)] = detAtan2(this.body.dirX, this.body.dirZ);
    if (!this.isUp) {
      arrests.escort(caseIndex, slot, seconds);
      return;
    }
    if (!this.custody.begin(cop, this.roof)) {
      if (!this.knockOut(seconds)) arrests.escort(caseIndex, slot, seconds);
      else {
        table.mode[slot] = SUBJECT_MODE.gripped;
        this.law.walkers.place(this.law.walkerOf(slot), this.body.x, this.body.z);
      }
      return;
    }
    table.mode[slot] = SUBJECT_MODE.gripped;
    this.law.walkers.place(this.law.walkerOf(slot), this.custody.street.x, this.custody.street.z);
  }

  /** Once a grid step in custody: the engine is told where his cop leads him, then that a patrol car has him aboard; the case ends once the law has set him down. */
  private stepCustody(slot: number): void {
    const { table, walkers } = this.law;
    const mode = table.mode[slot]!;
    if (mode === SUBJECT_MODE.free) {
      this.close();
      return;
    }
    // The car that had him found no way and let him out: he is led on foot again.
    if (mode === SUBJECT_MODE.escorted) this.taken = false;
    if (!this.taken && !this.law.arrests.isAboard(slot, this.law.seconds)) {
      const walker = this.law.walkerOf(slot);
      this.engine?.led(walkers.x[walker]!, walkers.z[walker]!);
      return;
    }
    if (this.taken) return;
    this.taken = true;
    this.engine?.taken(this.law.carIndexOf(table.carOf[slot]!));
  }

  /** The cop who leads him off along the street while he lies: he drags him; -1 for none. */
  get draggedBy(): number {
    if (!this.arrested || !this.body.lies || this.caseIndex < 0) return -1;
    const { table } = this.law;
    const slot = table.slotOf(this.caseIndex, 0);
    return table.mode[slot] === SUBJECT_MODE.escorted ? table.holder[slot]! : -1;
  }

  /** Whether he sits, arrested, in a police car that has come to stand after a crash: he can climb out. */
  canBreakOut(): boolean {
    return this.arrested && !this.isOut && this.caseIndex >= 0 && this.law.arrests.isInWreck(this.law.table.slotOf(this.caseIndex, 0));
  }

  /** At the authority: he climbs out of it, if he can. */
  breakOut(seconds: number): void {
    if (this.law.authority && this.canBreakOut()) this.law.arrests.climbOut(this.law.table.slotOf(this.caseIndex, 0), seconds);
  }

  /** He is out of the wrecked police car: his own again, on his feet at its far door, and the police are after him. */
  brokeOut(slot: number, seconds: number): void {
    const { table, walkers } = this.law;
    const walker = this.law.walkerOf(slot);
    this.arrested = false;
    this.taken = false;
    this.outAt = seconds;
    table.mode[slot] = SUBJECT_MODE.free;
    this.law.ladder.blame(RUNG.player + this.actor, WHY.brokeOut);
    this.law.ladder.open(RUNG.player + this.actor, CHASE_STEP.backup);
    this.engine?.freed(walkers.x[walker]!, walkers.z[walker]!, walkers.yaw[walker]!);
  }

  /** His custody is over (the patrol car brought him to the station, the cop walked him to its door, or a car ran the cop down): his machine's engine sets him down where his cop stood with him, and on the host the car of a player who is not its own is put there too. */
  deliver(slot: number, letGo = false): void {
    this.knockedAt = Infinity;
    // Up on a roof, or on its ladder, he is free where he is.
    if (this.custody.active) {
      this.engine?.letGo();
      return;
    }
    const { walkers } = this.law;
    const walker = this.law.walkerOf(slot);
    const { x, z, yaw } = { x: walkers.x[walker]!, z: walkers.z[walker]!, yaw: walkers.yaw[walker]! };
    this.engine?.delivered(x, z, yaw, letGo);
    this.law.placeCarOf(this.actor, x, z, yaw);
  }

  /** The chase as the pursuit strip shows it: the cops after him and the hold run so far; false with no chase open. */
  chaseOf(out: { cops: number; hold: number; left: number }): boolean {
    if (this.caseIndex < 0 || this.arrested) return false;
    const { table, cops } = this.law;
    let count = 0;
    for (let index = 0; index < COPS_PER_CASE; index++) {
      const cop = table.copAt(this.caseIndex, index);
      if (cop >= 0 && cops.onStreet(cop)) count++;
    }
    out.cops = Math.max(1, count);
    const { heldFor } = this.hold;
    out.hold = Math.min(1, heldFor / this.bustSeconds);
    out.left = Math.max(0, this.bustSeconds - heldFor);
    return true;
  }

  /** Opens his chase on foot, on step `step` at least, with cop `cop` (-1: the nearest free one comes with the call): false with no room for the case. */
  private open(seconds: number, cop: number, step: number): boolean {
    const caseIndex = this.law.beginCase(CASE_KIND.player, tickAt(seconds));
    if (caseIndex < 0) return false;
    const { table } = this.law;
    const slot = table.slotOf(caseIndex, 0);
    table.setActor(caseIndex, this.actor);
    table.spotX[slot] = this.street.x;
    table.spotZ[slot] = this.street.z;
    this.caseIndex = caseIndex;
    this.law.ladder.open(RUNG.player + this.actor, step);
    if (cop >= 0) this.law.sendTo(cop, caseIndex, cop === CAR_COP ? COPS_PER_CASE - 1 : 0);
    this.law.raiseFootChased(this.actor, cop, seconds);
    return true;
  }

  private close(): void {
    const caseIndex = this.caseIndex;
    this.caseIndex = -1;
    if (this.hold.kind !== HOLD.none) this.engine?.held(false);
    this.hold.end();
    this.hold.heldFor = 0;
    this.arrested = false;
    this.taken = false;
    this.law.closeCase(caseIndex);
  }
}
