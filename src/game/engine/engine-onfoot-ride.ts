import type * as THREE from "three";
import type { DriverSeat } from "../vehicle/car-drive.ts";
import { MAX_SEATS, SEAT_DRIVER, seatDoorSide } from "../vehicle/car-seats.ts";
import { DRIVER_SIDE } from "../vehicle/constants.ts";
import { SEATS_NOTICE } from "../net/seats-codec.ts";
import type { OnFootRefusal, OnFootStep } from "../present/onfoot-flow.ts";
import { ASK, type DoorPick, ENTRY } from "./engine-openworld-seats.ts";

/** What the director asks of the open world's seats (`OpenWorldSeats`). */
export interface OnFootDesk {
  /** This player's seat (row x 2 + side) and car, -1 when he sits in none. */
  mySeat(): number;
  myCar(): number;
  /** The door (x sign) he would leave his seat by, 0 when no door has room. */
  myExitSide(): number;
  /** The car and door he may get in at from `torso`, into `out`. */
  pick(torso: THREE.Vector3, out: DoorPick): boolean;
  askIn(car: number): number;
  /** A guest takes back his last ask to get in: whatever seat the host gave him for it is free again. */
  cancelIn(): void;
  /** A guest on foot gives back a seat he never climbed into; the host's answer (`takeNotice`) follows. */
  giveBack(): void;
  askOut(): number;
  /** The host's answer to the last ask (`SEATS_NOTICE`), 0 for none yet; read once. */
  takeNotice(): number;
  /** His reset (R) seats him at the wheel of his car again, or (`spare`) of one nobody uses while others drive his; the car, -1 for none. */
  respawnMine(spare?: boolean): number;
  /** How much of a wheel (0 to 1) he has of somebody who holds on to it, 0 while he fights for none. */
  grip(): number;
  /** Whether he rides beside one of the city's drivers. */
  ridesAlong(): boolean;
  /** Whether another player is at the wheel of car `car`. */
  drivenByOther(car: number): boolean;
  /** The car a guest's host will seat him in when he resets, `last` being the one he last drove; -1 for none. */
  wheelFor(last: number): number;
  /** He is seated at the wheel of his own car, the one he picks; the car he drives, -1 for none. */
  takeOwn(): number;
  /** His trip ended (a reset, a failed climb): the door he swung is let go. */
  tripEnded(): void;
}

/** What the ride needs of the director's host. */
type RideHost = {
  seat: DriverSeat;
  desk(): OnFootDesk | null;
  adopt(index: number): void;
};

/** A guest waits this long (s) for the host's answer to what he asked, then gives up. */
const ASK_WAIT_SECONDS = 3;
/** A guest on foot whom the table has in a seat for this long (s) did not climb into it. Longer than a table takes to follow the news of a driver thrown out. */
const STRAY_SECONDS = 1;
const NOT_SET = -2;
const NO_SEAT = -1;
const REFUSAL_OF: Record<number, OnFootRefusal> = {
  [SEATS_NOTICE.noCar]: "noCarInReach",
  [SEATS_NOTICE.tooFast]: "tooFast",
  [SEATS_NOTICE.doorBlocked]: "doorBlocked",
  [SEATS_NOTICE.locked]: "locked",
  [SEATS_NOTICE.holdsOn]: "holdsOn",
  [SEATS_NOTICE.stopping]: "stopping",
};

const _pick: DoorPick = { car: -1, side: DRIVER_SIDE, speed: 0, entry: ENTRY.free };

/**
 * The seats side of the player's trip: asking the seat table for a seat or to leave one (a guest waits for the host's answer), the door the trip goes through, and the seat the
 * camera and wheel take once the table changes under him (a passenger who takes the wheel). Outside the open world there is no table and every ask is granted at once.
 */
export class OnFootRide {
  /** The door of the trip in hand, as its x sign. */
  side = DRIVER_SIDE;
  /** What getting in at the door in reach means (`ENTRY`). */
  entry: number = ENTRY.free;
  /** The climb in hand is a passenger's: not the driver's seat. Over once he is out (`gotOut`) or seated. */
  passenger = false;
  /** He is on foot out of a car he rode in as a passenger: that car is another player's, not the one he left as its driver. */
  rode = false;
  /** Why the last ask was refused. */
  refusal: OnFootRefusal | null = null;
  private readonly host: RideHost;
  private asked: OnFootStep = "none";
  /** The car the step in hand was asked for. */
  car = -1;
  private askedFor = 0;
  /** He gave up waiting to be let out, and the host may yet let him. */
  private outLate = false;
  /** A guest on foot whose cars others drive has asked his host for one: the wheel the table next has him at is his. */
  private wheelDue = false;
  /** How long (s) he has been on foot with a seat in the table, and whether he has given it back and waits for the answer. */
  private strayFor = 0;
  private givingBack = false;
  /** He has had a seat in the table, or his own machine put him at a wheel, and how long (s) the table has had him in none since. */
  private hadSeat = false;
  private unseatedFor = 0;
  private key = NOT_SET;

  constructor(host: RideHost) {
    this.host = host;
  }

  /** The car he may get in at from `torso` and its speed (`speed[0]`), -1 for none: the door is kept in `side`. */
  reach(torso: THREE.Vector3, speed: Float64Array): number {
    const desk = this.host.desk();
    if (desk === null || !desk.pick(torso, _pick)) return -1;
    this.side = _pick.side;
    this.entry = _pick.entry;
    speed[0] = _pick.speed;
    return _pick.car;
  }

  /** The player pressed the control: asks for what `step` (`exitStarted` or `enterStarted`) wants of car `car`. `begin` to go on at once, `wait` for the host's answer, `refused` (see `refusal`). */
  ask(step: OnFootStep, car: number): "begin" | "wait" | "refused" {
    const desk = this.host.desk();
    if (desk === null) {
      this.side = DRIVER_SIDE;
      this.passenger = false;
      return "begin";
    }
    // The answer to a get-out he gave up on, not read yet, is not this one's.
    desk.takeNotice();
    this.outLate = false;
    let result: number;
    if (step === "exitStarted") {
      const seat = desk.mySeat();
      this.side = desk.myExitSide() || seatDoorSide(Math.max(SEAT_DRIVER, seat));
      this.passenger = seat > SEAT_DRIVER;
      result = desk.askOut();
    } else result = desk.askIn(car);
    if (result === ASK.refused) {
      this.refusal = REFUSAL_OF[desk.takeNotice()] ?? "noCarInReach";
      return "refused";
    }
    this.asked = step;
    this.car = car;
    this.askedFor = 0;
    if (result !== ASK.done || !this.answered(desk)) return "wait";
    this.asked = "none";
    return "begin";
  }

  /** Once a frame: the step to begin once the host has granted what he asked, `refused` when it says no (or says nothing for `ASK_WAIT_SECONDS`), else `none`. */
  settle(wallDt: number): OnFootStep {
    const desk = this.host.desk();
    if (desk === null) return "none";
    if (this.asked === "none") return this.lateOut(desk);
    const notice = desk.takeNotice();
    this.askedFor += wallDt;
    const step = this.asked;
    if (notice === SEATS_NOTICE.granted && this.answered(desk)) {
      this.asked = "none";
      this.wheelDue = false;
      return step;
    }
    if (notice === SEATS_NOTICE.none) {
      if (this.askedFor <= ASK_WAIT_SECONDS) return "none";
      // The host may still seat him for it, so it is taken back (acts reach the host in the order sent); let out late, he climbs out then.
      if (step === "enterStarted") desk.cancelIn();
      else this.outLate = true;
    }
    this.refusal = REFUSAL_OF[notice] ?? "noCarInReach";
    this.asked = "none";
    return "refused";
  }

  /** The host's late answer to the get-out he gave up on: once it has let him out his seat is gone, so he climbs out after all. */
  private lateOut(desk: OnFootDesk): OnFootStep {
    if (!this.outLate) return "none";
    const notice = desk.takeNotice();
    if (notice !== SEATS_NOTICE.none) this.outLate = false;
    return notice === SEATS_NOTICE.granted && desk.myCar() < 0 ? "exitStarted" : "none";
  }

  private answered(desk: OnFootDesk): boolean {
    return this.asked === "exitStarted" ? desk.myCar() < 0 : desk.myCar() === this.car;
  }

  /** Whether he waits for the host. */
  get waiting(): boolean {
    return this.asked !== "none" || this.givingBack;
  }

  /**
   * Once a frame while a guest stands on foot: a seat the table keeps him in (`STRAY_SECONDS`) is one he never climbed into. His reset crossed the end of his climb out or the news that he was thrown out, or the host met him anew after
   * a blackout. He gives it back; the wheel a reset gave him the host does not take back (`OpenWorldSeats.getOut`), and he takes it.
   */
  shedSeat(wallDt: number): void {
    const desk = this.host.desk();
    if (desk === null || this.asked !== "none" || this.wheelDue) return;
    this.strayFor = desk.myCar() < 0 ? 0 : this.strayFor + wallDt;
    if (this.givingBack) {
      const answered = desk.takeNotice() !== SEATS_NOTICE.none;
      if (!answered && this.strayFor > 0 && this.strayFor <= ASK_WAIT_SECONDS) return;
      this.givingBack = false;
      this.wheelDue = answered && desk.mySeat() === SEAT_DRIVER;
      this.strayFor = 0;
    } else if (this.strayFor >= STRAY_SECONDS) {
      this.strayFor = 0;
      this.givingBack = true;
      desk.giveBack();
    }
  }

  /** A get-out he still waits on is over: he has asked for a reset, and would climb out of the wheel the host then gives him, or he has been thrown out. */
  dropOut(): void {
    if (this.asked === "exitStarted") this.asked = "none";
    this.outLate = false;
  }

  /** His own machine has put him at a wheel: the first seat the table then gives him he takes, also when it is another car's. */
  atWheel(): void {
    this.key = NO_SEAT;
    this.hadSeat = true;
  }

  /**
   * Once a frame while a guest sits in a car: true when the host has him in no seat of any for as long as an answer may take. The driver was thrown out as he sat down, or another took the wheel his reset asked for: the car obeys him no more,
   * and he is to climb out. Not one who has just joined, whom the table has yet to seat.
   */
  unseated(wallDt: number): boolean {
    const desk = this.host.desk();
    this.unseatedFor = desk === null || !this.hadSeat || this.waiting || desk.myCar() >= 0 ? 0 : this.unseatedFor + wallDt;
    if (this.unseatedFor < ASK_WAIT_SECONDS) return false;
    this.unseatedFor = 0;
    this.side = DRIVER_SIDE;
    this.passenger = this.host.seat.mode !== "drive";
    return true;
  }

  /** A guest on foot asked his host for a car: he keeps his feet until the table has him at its wheel (`wheelGiven`). */
  awaitWheel(): void {
    this.wheelDue = true;
  }

  /** The host has given him the car he asked for: true once. A wheel the table has him at that he did not ask for (he was thrown out, and the host has not heard) is none. */
  wheelGiven(): boolean {
    if (!this.wheelDue || this.waiting || this.host.desk()?.mySeat() !== SEAT_DRIVER) return false;
    this.wheelDue = false;
    return true;
  }

  /** Whether the seat he gets in at is a passenger's: read once the table has seated him. */
  seatedAsPassenger(): boolean {
    const desk = this.host.desk();
    return desk !== null && desk.mySeat() > SEAT_DRIVER;
  }

  /** His climb out is over, or the law cut it short: a passenger is one no more, and the car he rode in stays another's. */
  gotOut(): void {
    if (!this.passenger) return;
    this.passenger = false;
    this.rode = true;
  }

  /** The trip is over or begun anew: nothing waits and the seat is read afresh. */
  reset(): void {
    this.asked = "none";
    this.outLate = false;
    this.wheelDue = false;
    this.strayFor = 0;
    this.givingBack = false;
    this.hadSeat = false;
    this.unseatedFor = 0;
    this.passenger = false;
    this.rode = false;
    this.key = NOT_SET;
  }

  /**
   * Once a frame while he sits at a seat: when the table moved him (a passenger took the wheel) the seat follows: the wheel is his at the driver's seat, the camera follows the car at any.
   * The first look only learns where he sits.
   */
  follow(): void {
    const desk = this.host.desk();
    if (desk === null) return;
    const car = desk.myCar();
    const key = car < 0 ? NO_SEAT : car * MAX_SEATS + desk.mySeat();
    if (this.key !== NOT_SET && key !== this.key && key >= 0) this.take(car, desk.mySeat());
    this.key = key;
    this.hadSeat ||= key >= 0;
  }

  /** The seat follows car `car`, his place in it `seat`: at the driver's he drives it. */
  take(car: number, seat: number): void {
    const { seat: view } = this.host;
    if (seat === SEAT_DRIVER) this.host.adopt(car);
    view.focus(car);
    if (seat === SEAT_DRIVER) view.mode = "drive";
  }
}
