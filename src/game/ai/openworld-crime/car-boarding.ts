import { DRIVER_SIDE } from "../../vehicle/constants.ts";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS } from "../civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness } from "../civilians/civilian-car-door.ts";
import { BESIDE_COP } from "./crime-constants.ts";

/**
 * A cop and his suspect getting into his car and out of it by its one open door, one at a time. In: he pulls it open and steps back from the car, she goes in past him and between the front seats to the far back one, he gets in after her
 * and pulls it shut. Out: he opens it, gets out and steps back, she comes out past him and aside, he shoves it shut. Pure in the seconds since they began, so the law, the drawing and the door read one plan.
 */

/** Where one of the two is and what he or she acts: `rear` toward the car's tail and `back` away from the car (m) from the door spot, `turn` (rad) to the left of facing the car. */
export type AtDoor = { activity: number; clock: number; left: number; rear: number; back: number; turn: number };

export const blankAtDoor = (): AtDoor => ({ activity: ACTIVITY.none, clock: 0, left: ACTIVITY_OPEN_ENDED, rear: 0, back: 0, turn: 0 });

/** He stands this far (m) back from the door spot while she passes between him and the car. */
const STEPS_BACK = 0.75;

/** Seconds into the boarding: he has let go of the handle, his clip gives way to his feet and he steps back (a clip holds his feet still: he glid), she sets off from beside him, she is at the door and gets in, he has stepped back, comes forward again, and gets in, his clip taken up at `copResumes`. */
const IN = { copStands: 0.55, sheGoes: 0.65, sheIn: 1.1, copIsBack: 1.1, copComes: 1.5, copActs: 2.05, copResumes: 0.8 } as const;
/** A player on foot, who has no clip, is gone from the street through the door this long (s) into the boarding: at the door since `IN.sheIn`, and before his cop is on it. */
export const PLAYER_IN_SECONDS = 1.4;
/** Seconds into the getting out: she comes forward from the back seat as he leaves the near front one, he is on his feet and steps back, she is out and goes aside, he comes to the door and shoves it shut, his clip taken up at `copResumes`. */
const OUT = { sheMoves: 0.9, copStands: 1.5, copIsBack: 2.05, sheIsOut: 2.5, copComes: 2.5, sheIsAside: 2.95, copActs: 3, copResumes: 1.5 } as const;

/** How long each takes the two of them (s). */
export const PAIR_SECONDS = {
  boarding: IN.copActs + ACTIVITY_SECONDS.carIn - IN.copResumes,
  alighting: OUT.copActs + ACTIVITY_SECONDS.carOut - OUT.copResumes,
} as const;

/** From 0 at `from` to 1 at `to`, eased at both ends. */
function eased(clock: number, from: number, to: number): number {
  const share = Math.min(1, Math.max(0, (clock - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

function act(out: AtDoor, name: "carIn" | "carOut" | "carInLed" | "carOutLed", clock: number): void {
  out.activity = ACTIVITY[name];
  out.clock = clock;
  out.left = Math.max(0, ACTIVITY_SECONDS[name] - clock);
}

/** On his or her feet by the door, acting `activity` (cuffed, or nothing) as a loop. */
function stand(out: AtDoor, activity: number, clock: number, rear: number): void {
  out.activity = activity;
  out.clock = clock;
  out.left = ACTIVITY_OPEN_ENDED;
  out.rear = rear;
}

/** The cop, `clock` seconds in. He stands where his clip has him aside of the door (`CAR_DOOR.behindDoor`) as it gives way and takes over again. */
export function copAtDoor(boarding: boolean, clock: number, out: AtDoor): void {
  const { copStands, copIsBack, copComes, copActs, copResumes } = boarding ? IN : OUT;
  out.rear = 0;
  out.turn = 0;
  out.back = STEPS_BACK * (eased(clock, copStands, copIsBack) - eased(clock, copComes, copActs));
  if (clock >= copStands && clock < copActs) stand(out, ACTIVITY.none, clock, CAR_DOOR.behindDoor);
  else act(out, boarding ? "carIn" : "carOut", clock < copStands ? clock : copResumes + clock - copActs);
}

/** His suspect, `clock` seconds in: cuffed on her feet, she faces the way she goes along the car, and the car while she waits. */
export function suspectAtDoor(boarding: boolean, clock: number, out: AtDoor): void {
  out.rear = 0;
  out.back = 0;
  out.turn = 0;
  const aside = BESIDE_COP - CAR_DOOR.behindDoor;
  if (boarding) {
    if (clock >= IN.sheIn) act(out, "carInLed", clock - IN.sheIn);
    else {
      stand(out, ACTIVITY.cuffed, clock, BESIDE_COP - aside * eased(clock, IN.sheGoes, IN.sheIn));
      if (clock >= IN.sheGoes) out.turn = DRIVER_SIDE * (Math.PI / 2);
    }
  } else if (clock < OUT.sheIsOut) act(out, "carOutLed", Math.max(0, clock - OUT.sheMoves));
  else {
    stand(out, ACTIVITY.cuffed, clock, CAR_DOOR.behindDoor + aside * eased(clock, OUT.sheIsOut, OUT.sheIsAside));
    if (clock < OUT.sheIsAside) out.turn = -DRIVER_SIDE * (Math.PI / 2);
  }
}

/** Seconds into either of the cop's clips at which the door stands wide open: he is done opening it and has not begun to shut it. */
const HELD_WIDE = 1.5;

/**
 * How far the driver's door of the car a cop is at stands open (0 to 1, `carDoorOpenness`), by what he acts and for how long: a guest has no more than his pose to go by. The door is his alone: he opens it and shuts
 * it, and from the one to the other it stands wide open, while he is on his feet by it (his clock then runs from the start) and as he takes up his clip again.
 */
export function copDoorOpenness(activity: number, clock: number): number {
  if (activity === ACTIVITY.none) return clock > 0 ? carDoorOpenness(ACTIVITY.carIn, Math.min(clock, HELD_WIDE)) : 0;
  return carDoorOpenness(activity, activity === ACTIVITY.carIn && clock >= IN.copResumes ? Math.max(clock, HELD_WIDE) : clock);
}

const asked = blankAtDoor();

/** How far the door stands open (0 to 1) `clock` seconds in. */
export function pairDoorOpenness(boarding: boolean, clock: number): number {
  copAtDoor(boarding, clock, asked);
  return copDoorOpenness(asked.activity, asked.clock);
}
