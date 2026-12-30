import { hypot2 } from "../kernel/physics-core.js";
import { MIN_SCORE, QUIET_GAP } from "./highlights.ts";
import { BUST } from "../ai/constants.ts";
import { SpeedLoss } from "./city-crash.ts";

/**
 * Auto spectating: the "Auto" entry of the driver list lets the director pick which car the camera rides. Pure and
 * deterministic (race clock in, car id out); `RaceDirector.autoStep` feeds it from the live cars, the rules records
 * and the highlight ledger. A car's interest is the MAX of a few cheap signals, never a sum, so a pile of mild things
 * never outranks one big thing. Every hold below is race time: a pile comes to rest in its own time, and where the race
 * runs slow a hold lasts longer on screen, never shorter.
 */
export const WATCH = {
  /** Seconds on a car before the view may move to another (the ask: "over 4 seconds"). */
  floor: 4,
  /** Interest under this is "nothing is happening to this car". */
  idle: 0.25,
  /** A car at or over this has something worth leaving an idle car for... */
  might: 0.4,
  /** ...and by at least this much more than the car being watched. */
  margin: 0.15,
  /** A car at or over this is not left for a crash yet to come, nor rotated away from: it is mid-crash, mid-bust or in a close fight. */
  hot: 0.7,
  /**
   * Shots a car gets before the director moves on. A clip in the highlight reel is three shots (opener, run-in,
   * aftermath), so a car gets one such sequence and then the camera follows a new subject.
   */
  rotate: 3,
  /** Seconds a shot lasts on a camera that makes no cuts: the trackside cam's `CINE.maxShot`, the longest any cut-making cam holds. */
  shotS: 7,
  /** Imminent big crash: another pair's contact in under `crashTtc` s at `crashClosing` m/s (43 km/h, a hit, not a tap) or more... */
  crashTtc: 1,
  crashClosing: 12,
  /** A car that lost this much speed (m/s) faster than it can brake was struck: a car, a wall or a prop. */
  blow: 3,
  /** A crash goes on for this long (s) after the last blow to any car in it. */
  rest: 3,
  /** A struck car counts as one of a crash for `rest` s, for `lie` s while it stands (under `stand` m/s): then it is an old wreck, or waits. */
  stand: 4,
  lie: 10,
  /** Such cars within this far (m) of each other are one pile... */
  pileR: 15,
  /** ...worth leaving a car for off a cut from this many cars on, and a crash on screen for with twice its cars and `more` more. */
  pile: 4,
  more: 3,
  /** A pile of this many cars that goes on scores 1. */
  pileRef: 8,
  /** A car on its side, up a wall or short of a wheel that drives on: `hot`, for its first `limpS` seconds on screen. */
  limp: 0.7,
  limpS: 12,
  /** The leader is filmed from this many seconds before the line on, unless a crash on screen is younger than `young` s. */
  finishS: 4,
  young: 2,
  /**
   * The watched car finished, is out, respawning or put away: nothing left to see on it. Leaving it is a necessity, not
   * a taste, so the 4 s floor does not apply; 1 s only keeps a one-frame status blip from flipping the view.
   */
  invalidFloor: 1,
  /** Pairs further apart than this (m) are not tested for contact or a battle. */
  range: 60,
  /** Contact is predicted when the closest approach comes within `horizon` s... */
  horizon: 2.5,
  /** ...closer than `hitR` m (a hit, full score) or `missR` m (a near miss, half). */
  hitR: 3,
  missR: 5,
  /** Closing speed (m/s) that scores 1 at 0.5 s from contact. */
  closeRef: 15,
  /** Adjacent places this close (s) are a battle: `battleW` at 0 s, falling to 0 at `battle`. */
  battle: 1,
  battleW: 0.8,
  /** An airborne car (a jump or a crest). Modest: alone never enough to leave a car for (under `might`). */
  air: 0.35,
  /** A car that changed place in the last `passS` s: an overtake. */
  passS: 3,
  pass: 0.5,
  /** A speed `jolt` m/s off the car's own `smooth`-second average is a hit or a hard brake; `joltRef` m/s scores 1. */
  jolt: 5,
  joltRef: 15,
  smooth: 1,
  /** `BUST.time` s held slow beside a police car scores `bust`: a bust ends that racer's race. */
  bust: 1.1,
  /** A cluster of this score is a full 1.0: twice the reel's `MIN_SCORE`, so a lone tap stays under `might`. */
  wreckRef: 2 * MIN_SCORE,
  /** A car unseen this long (s) starts its history afresh (it respawned, or was not racing). */
  gap: 0.5,
};

/** One car as the scorer sees it: plain numbers, metres and seconds. */
export type Cand = {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Live position, 1 = leading. */
  place: number;
  /** Seconds behind the first car through the last gate this car crossed (`CarRecord.split`), null before the line. */
  split: number | null;
  /** Unbroken seconds held slow beside a police car (`CarRecord.stopped`; `BUST.time` busts it). */
  stopped: number;
  air: boolean;
  /** On the course and in the race. False for finished, out, dnf, respawning, police, traffic and our own car: never a candidate. */
  racing: boolean;
  /** Wrecked, and still lying where it crashed: the view may stay on it, never go to it. */
  down: boolean;
  /** Drives on in trouble: tilted, or on three wheels or fewer. */
  limp: boolean;
  /** Leads, and wins within `WATCH.finishS` s at its speed. */
  winning: boolean;
};

/** An open highlight-ledger cluster: its cars (bit i = car i), seconds since its last impact, and its score (`CrashCluster.score`). */
export type Wreck = { cars: number; age: number; score: number };

/** What a switch was for: the dominant signal of the car it went to, or `rotate` / `crash` / `invalid`. */
type Why = "contact" | "wreck" | "bust" | "battle" | "air" | "pass" | "jolt" | "pile" | "limp" | "finish" | "rotate" | "crash" | "invalid";

type Switch = { t: number; from: number; to: number; why: Why };

/** Closest approach of two cars at constant velocity. */
type Approach = { ttc: number; closing: number; miss: number };

/** Where `a` and `b` are headed: false unless they close in within `WATCH.horizon` s. */
function approach(a: Cand, b: Cand, out: Approach): boolean {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const vx = b.vx - a.vx;
  const vz = b.vz - a.vz;
  const vv = vx * vx + vz * vz;
  if (vv < 1e-6) return false;
  const t = -(rx * vx + rz * vz) / vv;
  if (t <= 0 || t > WATCH.horizon) return false;
  out.ttc = t;
  out.closing = Math.sqrt(vv);
  out.miss = hypot2(rx + vx * t, rz + vz * t);
  return true;
}

/** `a` and `b` stand near enough for one pile, and for one picture. */
function near(a: Cand, b: Cand): boolean {
  return (b.x - a.x) ** 2 + (b.z - a.z) ** 2 <= WATCH.pileR * WATCH.pileR;
}

/** Interest of a predicted contact: closing speed, sooner is hotter, a near miss counts half. */
function contactScore(p: Approach): number {
  const w = p.miss < WATCH.hitR ? 1 : p.miss < WATCH.missR ? 0.5 : 0;
  return Math.min(1.2, (w * (p.closing / WATCH.closeRef)) / (p.ttc + 0.5));
}

type Hist = { seen: number; speed: number; place: number; placeAt: number; loss: SpeedLoss; blowAt: number; down: boolean };

const LOG_DEPTH = 32;
/** Place differences wrap at this (cars past `cur` in place order). */
const PLACES = 64;

/**
 * Picks the car to watch. `step` is called every frame with the race clock; the car it returns changes at most once per
 * `WATCH.floor` s (rules 1 to 3 below aside) and only ever to a `racing` candidate.
 */
export class AutoWatch {
  /** The car being watched (-1: none). */
  current = -1;
  /** The cars of the crash that goes on round the watched car, 0 for none. */
  crash = 0;
  /** Seconds since the last blow in it. */
  blowAge = Infinity;
  private crashSince = 0;
  /** When the leader was last on screen on his way to the line. */
  private winnerAt = -Infinity;
  /** The last 32 switches, oldest first. */
  readonly log: Switch[] = [];
  private since = -Infinity;
  private cutsAt = -1;
  private readonly hist: (Hist | undefined)[] = [];
  /** Per candidate (the index into `cands` of the last step): interest, its dominant signal, in an imminent big crash. */
  private readonly val: number[] = [];
  private readonly tag: Why[] = [];
  private readonly big: boolean[] = [];
  /** Per candidate: standing or just struck, and how many such cars its pile has (0: it is in no crash that goes on). */
  private readonly busy: boolean[] = [];
  private readonly pile: number[] = [];
  /** Per candidate: when its pile was last struck. */
  private readonly struckAt: number[] = [];
  /** The watched car was put back on the course elsewhere this step. */
  private putBack = false;
  /** When and where the watched car was last in a pile. */
  private pileAt = -Infinity;
  private pileX = 0;
  private pileZ = 0;
  private readonly ap: Approach = { ttc: 0, closing: 0, miss: 0 };

  reset(): void {
    this.current = -1;
    this.since = -Infinity;
    this.cutsAt = -1;
    this.crash = 0;
    this.blowAge = Infinity;
    this.pileAt = -Infinity;
    this.winnerAt = -Infinity;
    this.hist.length = 0;
    this.log.length = 0;
  }

  /** The camera is on `id` already (the viewer picked it, or Auto just came on): its time on screen counts from `t`; `cuts` is the cut counter now. */
  follow(id: number, t: number, cuts: number): void {
    this.current = id;
    this.since = t;
    this.cutsAt = cuts;
  }

  /**
   * The car to watch at race time `t` (s). `cuts` is the camera director's monotone cut counter, -1 when the camera
   * makes no cuts (chase, far, hood, trackside, wheel, orbit); `atCut` is whether it cuts right now, or never cuts so
   * that a switch is itself the cut. A switch happens when:
   *  1. the leader is about to win, after `invalidFloor` s: to him, from a car that does not drive beside him; he is kept to `invalidFloor` s past the line;
   *  2. the car is gone (neither `racing` nor lying in a crash that goes on), after `invalidFloor` s, or put back
   *     elsewhere: to the best car;
   *  3. it drove out of a pile, or was put back out of it, that goes on without it: to a car of that pile, after `invalidFloor` s;
   *  4. after `floor` s on this one, even between cuts: a pile clearly bigger than the crash it is in goes on elsewhere, or
   *     it is in no crash and not hot, and a big one is about to happen between two others;
   *  5. at a cut, after `floor` s on this one, with no crash going on round it: nothing is happening to it and another car
   *     has something worth it; or it has had `rotate` shots and is not hot: on to the best car, or the next by place when
   *     nothing stands out.
   */
  step(t: number, cands: readonly Cand[], wrecks: readonly Wreck[], cuts: number, atCut: boolean): number {
    this.score(t, cands, wrecks);
    let cur = -1;
    for (let k = 0; k < cands.length; k++) if (cands[k]!.id === this.current) cur = k;
    const wasCrash = this.crash;
    const crash = cur < 0 ? this.noCrash() : this.crashRound(t, cands, cur);
    if (wasCrash === 0) this.crashSince = t;
    if (cur >= 0 && !cands[cur]!.racing && crash === 0) cur = -1;
    const held = t - this.since;
    const winner = this.winner(cands);
    if (winner >= 0 && (crash === 0 || t - this.crashSince >= WATCH.young)) {
      if (cur >= 0 && near(cands[winner]!, cands[cur]!)) {
        this.winnerAt = t;
        return this.current;
      }
      return held < WATCH.invalidFloor ? this.current : this.go(t, cands[winner]!.id, "finish", cuts);
    }
    if (cur < 0 && t - this.winnerAt < WATCH.invalidFloor) return this.current;
    if (crash >= WATCH.pile && !this.putBack) {
      this.pileAt = t;
      this.pileX = cands[cur]!.x;
      this.pileZ = cands[cur]!.z;
    } else if (held >= WATCH.invalidFloor && t - this.pileAt < WATCH.rest) {
      const k = this.stillInPile(cands, cur);
      if (k >= 0) return this.go(t, cands[k]!.id, "pile", cuts);
    }
    if (cur < 0 || this.putBack) {
      if (held < WATCH.invalidFloor) return this.current;
      const k = this.pick(cands, cur);
      return k < 0 ? this.current : this.go(t, cands[k]!.id, "invalid", cuts);
    }
    if (held < WATCH.floor) return this.current;
    const here = this.val[cur]!;
    const pile = this.pick(cands, cur, Math.max(WATCH.pile, 2 * crash, crash + WATCH.more));
    if (pile >= 0) return this.go(t, cands[pile]!.id, "pile", cuts);
    if (crash > 0) return this.current;
    if (here < WATCH.hot) {
      const k = this.pick(cands, cur, 0, true);
      if (k >= 0) return this.go(t, cands[k]!.id, "crash", cuts);
    }
    if (!atCut) return this.current;
    const k = this.pick(cands, cur);
    if (k < 0) return this.current;
    if (here < WATCH.idle && this.val[k]! >= WATCH.might && this.val[k]! >= here + WATCH.margin) return this.go(t, cands[k]!.id, this.tag[k]!, cuts);
    const byCuts = cuts >= 0 && this.cutsAt >= 0 ? cuts - this.cutsAt : 0;
    // A camera that cuts is counted by its cuts, one that does not by the clock; the larger rules where both are known.
    if (Math.max(byCuts, Math.floor(held / WATCH.shotS)) >= WATCH.rotate && here < WATCH.hot) return this.go(t, cands[k]!.id, "rotate", cuts);
    return this.current;
  }

  private go(t: number, to: number, why: Why, cuts: number): number {
    this.log.push({ t, from: this.current, to, why });
    if (this.log.length > LOG_DEPTH) this.log.shift();
    this.follow(to, t, cuts);
    this.pileAt = -Infinity;
    return to;
  }

  /**
   * The candidate (index; -1: none) other than `cur` with the highest interest; a tie goes to the next car by place after
   * `cur`'s, wrapping (with no `cur`: the leader). `least`: only cars in a pile of that many; `bigOnly`: only cars in an imminent big crash.
   */
  private pick(cands: readonly Cand[], cur: number, least = 0, bigOnly = false): number {
    let best = -1;
    let bv = -1;
    let bf = 0;
    for (let k = 0; k < cands.length; k++) {
      const c = cands[k]!;
      if (!c.racing || k === cur || this.pile[k]! < least || (bigOnly && !this.big[k])) continue;
      const f = cur < 0 ? c.place : (((c.place - cands[cur]!.place) % PLACES) + PLACES) % PLACES || PLACES;
      const v = this.val[k]!;
      if (v > bv || (v === bv && f < bf)) {
        best = k;
        bv = v;
        bf = f;
      }
    }
    return best;
  }

  /** Every racing candidate's interest and dominant signal, which cars are in an imminent big crash, and the piles. */
  private score(t: number, cands: readonly Cand[], wrecks: readonly Wreck[]): void {
    const n = cands.length;
    while (this.val.length < n) {
      this.val.push(0);
      this.tag.push("contact");
      this.big.push(false);
      this.busy.push(false);
      this.pile.push(0);
      this.struckAt.push(-Infinity);
    }
    this.putBack = false;
    for (let k = 0; k < n; k++) {
      const c = cands[k]!;
      this.val[k] = 0;
      this.big[k] = false;
      this.busy[k] = false;
      if (!c.racing && !c.down) continue;
      // The car's own history: a place change (an overtake), a speed far off its smoothed speed (a hit, a hard brake), and its last blow.
      const speed = hypot2(c.vx, c.vz);
      const h = (this.hist[c.id] ??= { seen: -Infinity, speed, place: c.place, placeAt: -Infinity, loss: new SpeedLoss(), blowAt: -Infinity, down: c.down });
      const isPutBack = h.down && !c.down;
      const isWrecked = !h.down && c.down;
      h.down = c.down;
      if (isPutBack && c.id === this.current) this.putBack = true;
      if (isPutBack || t - h.seen > WATCH.gap || t < h.seen) {
        h.speed = speed;
        h.place = c.place;
        h.placeAt = -Infinity;
        h.loss.begin(speed);
        h.blowAt = -Infinity;
      } else {
        if (h.loss.step(speed, t - h.seen) >= WATCH.blow || isWrecked) h.blowAt = t;
        const off = Math.abs(speed - h.speed);
        if (off >= WATCH.jolt) this.add(k, Math.min(1, off / WATCH.joltRef), "jolt");
        // A second step at the same instant (an `advance` probe) adds no time: the average stays.
        h.speed += (speed - h.speed) * Math.min(1, (t - h.seen) / WATCH.smooth);
        if (c.place !== h.place) h.placeAt = t;
        h.place = c.place;
      }
      h.seen = t;
      this.busy[k] = t - h.blowAt < (speed < WATCH.stand ? WATCH.lie : WATCH.rest);
      if (!c.racing) continue;
      if (c.limp && !(c.id === this.current && t - this.since > WATCH.limpS)) this.add(k, WATCH.limp, "limp");
      if (t - h.placeAt < WATCH.passS) this.add(k, WATCH.pass, "pass");
      if (c.air) this.add(k, WATCH.air, "air");
      if (c.stopped > 0) this.add(k, Math.min(1, c.stopped / BUST.time) * WATCH.bust, "bust");
    }
    for (const w of wrecks) {
      if (w.age >= QUIET_GAP) continue;
      const s = Math.min(1.2, w.score / WATCH.wreckRef);
      for (let k = 0; k < n; k++) {
        const c = cands[k]!;
        if (((w.cars >>> c.id) & 1) === 0 || (!c.racing && !c.down)) continue;
        this.busy[k] = true;
        this.hist[c.id]!.blowAt = Math.max(this.hist[c.id]!.blowAt, t - w.age);
        if (c.racing) this.add(k, s, "wreck");
      }
    }
    this.countPiles(t, cands);
    const r2 = WATCH.range * WATCH.range;
    for (let i = 0; i < n; i++) {
      const a = cands[i]!;
      if (!a.racing) continue;
      for (let j = i + 1; j < n; j++) {
        const b = cands[j]!;
        if (!b.racing || (b.x - a.x) ** 2 + (b.z - a.z) ** 2 > r2) continue;
        if (approach(a, b, this.ap)) {
          const s = contactScore(this.ap);
          this.add(i, s, "contact");
          this.add(j, s, "contact");
          // A crash the watched car is in is not "another" crash.
          if (this.ap.ttc < WATCH.crashTtc && this.ap.closing >= WATCH.crashClosing && this.ap.miss < WATCH.hitR && a.id !== this.current && b.id !== this.current) {
            this.big[i] = true;
            this.big[j] = true;
          }
        }
        // Adjacent places inside a second of each other: a battle, both cars in it.
        if (Math.abs(a.place - b.place) === 1 && a.split !== null && b.split !== null) {
          const gap = Math.max(0, a.place < b.place ? b.split - a.split : a.split - b.split);
          if (gap < WATCH.battle) {
            const s = WATCH.battleW * (1 - gap / WATCH.battle);
            this.add(i, s, "battle");
            this.add(j, s, "battle");
          }
        }
      }
    }
  }

  /** Each car's pile: how many cars of a crash (`busy`) are within `pileR` m of it, itself one of them; none for a car that is not one, or once no car of it was struck for `rest` s. */
  private countPiles(t: number, cands: readonly Cand[]): void {
    for (let i = 0; i < cands.length; i++) {
      this.pile[i] = 0;
      if (!this.busy[i]) continue;
      const a = cands[i]!;
      let count = 0;
      let blowAt = -Infinity;
      for (let j = 0; j < cands.length; j++) {
        const b = cands[j]!;
        if (!this.busy[j] || !near(a, b)) continue;
        count++;
        blowAt = Math.max(blowAt, this.hist[b.id]!.blowAt);
      }
      this.struckAt[i] = blowAt;
      if (t - blowAt >= WATCH.rest) continue;
      this.pile[i] = count;
      if (a.racing && count >= WATCH.pile) this.add(i, Math.min(1.2, count / WATCH.pileRef), "pile");
    }
  }

  /** The cars of the crash that car `cur` is in: the largest pile that has a car within `pileR` m of it. 0: none, or it drives on past them (over twice `stand`, and not just struck). */
  private crashRound(t: number, cands: readonly Cand[], cur: number): number {
    const a = cands[cur]!;
    this.noCrash();
    if (!this.busy[cur] && hypot2(a.vx, a.vz) > 2 * WATCH.stand) return 0;
    for (let k = 0; k < cands.length; k++) {
      if (this.pile[k]! <= this.crash || !near(a, cands[k]!)) continue;
      this.crash = this.pile[k]!;
      this.blowAge = t - this.struckAt[k]!;
    }
    return this.crash;
  }

  private noCrash(): number {
    this.crash = 0;
    this.blowAge = Infinity;
    return 0;
  }

  /** The car about to win (index; -1: none). */
  private winner(cands: readonly Cand[]): number {
    for (let k = 0; k < cands.length; k++) if (cands[k]!.winning && cands[k]!.racing) return k;
    return -1;
  }

  /** The slowest racing car (index; -1: none), `cur` aside, of a pile that goes on within `pileR` m of where the watched car was last in one. */
  private stillInPile(cands: readonly Cand[], cur: number): number {
    let best = -1;
    let slowest = Infinity;
    for (let k = 0; k < cands.length; k++) {
      const c = cands[k]!;
      if (k === cur || !c.racing || this.pile[k]! < WATCH.pile || (c.x - this.pileX) ** 2 + (c.z - this.pileZ) ** 2 > WATCH.pileR * WATCH.pileR) continue;
      const speed = hypot2(c.vx, c.vz);
      if (speed >= slowest) continue;
      slowest = speed;
      best = k;
    }
    return best;
  }

  private add(k: number, v: number, why: Why): void {
    if (v <= this.val[k]!) return;
    this.val[k] = v;
    this.tag[k] = why;
  }
}
