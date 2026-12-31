import { MAX_CARS } from "../../scenes/fleet.ts";

/** Seconds a driver waits before he honks: the most hot-headed and the most careful, this many times as long behind somebody on foot, and in the queue behind one who is held up; and how long he leaves it at that. */
const HONK = { hothead: 3, careful: 10, person: 2, queue: 1.5, again: 9 } as const;
/** Somebody of the city has a car in hand if that was said this lately (s). */
const DRIVEN_SECONDS = 1;
/** Under this speed (m/s) a car stands. */
const STANDING_SPEED = 0.5;

/** Which driver of the city honks, and when: one held up by a car nobody of the city drives (a player's, a wreck, one left in the road) or by somebody on foot, and whoever queues behind him. Nobody honks at a red light or at a car that waits for one. */
export class Horns {
  /** Told of each honk: the car. */
  onHonk: ((car: number) => void) | null = null;
  /** Per car, in crowd seconds: since when it is held up (Infinity: it is not), until when it has honked enough, and when somebody of the city last had it in hand. */
  private readonly heldFrom = new Float64Array(MAX_CARS).fill(Infinity);
  private readonly quietUntil = new Float64Array(MAX_CARS).fill(-Infinity);
  private readonly drivenAt = new Float64Array(MAX_CARS).fill(-Infinity);

  /** Somebody of the city has car `id` in hand, driving or at a stop: it moves on by itself. */
  inHand(id: number, seconds: number): void {
    this.drivenAt[id] = seconds;
  }

  /** One step of car `id`, going `speed` m/s behind car `lead` (-1: none) or somebody on foot (`person`); `waits`: it stands for a reason, its light or a call it is on. `temper`: how hot-headed its driver is, 0 to 1. */
  tend(id: number, speed: number, lead: number, person: boolean, waits: boolean, temper: number, seconds: number): void {
    const isDriven = lead >= 0 && seconds - this.drivenAt[lead]! <= DRIVEN_SECONDS;
    const isInTheWay = person || (lead >= 0 && (!isDriven || this.heldFrom[lead]! <= seconds));
    if (waits || speed > STANDING_SPEED || !isInTheWay) {
      this.heldFrom[id] = Infinity;
      return;
    }
    if (this.heldFrom[id]! > seconds) this.heldFrom[id] = seconds;
    const patience = (HONK.careful + (HONK.hothead - HONK.careful) * temper) * (person ? HONK.person : isDriven ? HONK.queue : 1);
    if (seconds - this.heldFrom[id]! < patience || seconds < this.quietUntil[id]!) return;
    this.quietUntil[id] = seconds + HONK.again;
    this.onHonk?.(id);
  }
}
