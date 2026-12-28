import type { Nerve } from "../ai/civilians/driver-nerve.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import type { CityWheel } from "./engine-openworld-takeover.ts";

/** Drivers whose one trait decides. */
export const TIMID: Nerve = { aggression: 0.3, neuroticism: 0.9, thrill: 0.4, strength: 0.3 };
export const CALM: Nerve = { aggression: 0.5, neuroticism: 0.35, thrill: 0.4, strength: 0.5 };
export const ANGRY: Nerve = { aggression: 0.9, neuroticism: 0.2, thrill: 0.4, strength: 0.7 };
export const DARING: Nerve = { aggression: 0.5, neuroticism: 0.35, thrill: 0.9, strength: 0.5 };

/** The city as the seats see it: the cars its people drive, set by the row, and everything the seats had it do. The resident at the wheel of car n is n + 100. */
export class FakeCity {
  readonly drivers = new Map<number, Nerve>();
  readonly threats = new Set<number>();
  readonly outs: { car: number; seat: number; how: number }[] = [];
  readonly manners: { car: number; manner: number }[] = [];
  readonly shoved: number[] = [];
  readonly crimes: { actor: number; car: number }[] = [];
  readonly wentFor: number[] = [];
  copNear = false;
  readonly wheel: CityWheel = {
    driven: (car) => this.drivers.has(car),
    riders: () => 0,
    nerve: (car, out) => void Object.assign(out, this.drivers.get(car)),
    threat: (actor) => this.threats.has(actor),
    putOut: (car, seat, how) => {
      this.outs.push({ car, seat, how });
      if (seat === SEAT_DRIVER) this.drivers.delete(car);
      return car + 100;
    },
    behave: (car, manner) => void this.manners.push({ car, manner }),
    shove: (actor) => void this.shoved.push(actor),
    crime: (actor, car) => void this.crimes.push({ actor, car }),
    copSees: () => this.copNear,
    goFor: (resident) => void this.wentFor.push(resident),
  };
}
