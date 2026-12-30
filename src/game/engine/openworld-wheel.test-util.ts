import type { Nerve } from "../ai/civilians/driver-nerve.ts";
import { OUT_HOW } from "../ai/civilians/out-of-car.ts";
import { MANNER } from "../ai/openworld-traffic/traffic-constants.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";
import { type CityWheel, CREW } from "./engine-openworld-takeover.ts";

/** Drivers whose one trait decides. */
export const TIMID: Nerve = { aggression: 0.3, neuroticism: 0.9, thrill: 0.4, strength: 0.3 };
export const CALM: Nerve = { aggression: 0.5, neuroticism: 0.35, thrill: 0.4, strength: 0.5 };
export const ANGRY: Nerve = { aggression: 0.9, neuroticism: 0.2, thrill: 0.4, strength: 0.7 };
export const DARING: Nerve = { aggression: 0.5, neuroticism: 0.35, thrill: 0.9, strength: 0.5 };

const wordFor = (table: Readonly<Record<string, number>>, code: number): string => Object.keys(table).find((word) => table[word] === code)!;

/** The city as the seats see it: the cars its people drive, set by the row, and everything the seats had it do, in words. The resident at the wheel of car n is n + 100. */
export class FakeCity {
  readonly drivers = new Map<number, Nerve>();
  /** By car, what its crew says (`CREW`); a private driver's has no entry. */
  readonly crews = new Map<number, number>();
  readonly threats = new Set<number>();
  readonly outs: string[] = [];
  readonly manners: string[] = [];
  readonly shoved: number[] = [];
  readonly crimes: string[] = [];
  readonly wentFor: number[] = [];
  copNear = false;
  readonly wheel: CityWheel = {
    driven: (car) => this.drivers.has(car),
    riders: () => 0,
    nerve: (car, out) => void Object.assign(out, this.drivers.get(car)),
    crew: (car) => this.crews.get(car) ?? CREW.none,
    threat: (actor) => this.threats.has(actor),
    putOut: (car, seat, how) => {
      this.outs.push(`car ${car} seat ${seat} ${wordFor(OUT_HOW, how)}`);
      if (seat === SEAT_DRIVER) this.drivers.delete(car);
      return car + 100;
    },
    behave: (car, manner) => void this.manners.push(`car ${car} ${wordFor(MANNER, manner)}`),
    shove: (actor) => void this.shoved.push(actor),
    crime: (actor, car, seat) => void this.crimes.push(`player ${actor} car ${car} seat ${seat}`),
    copSees: () => this.copNear,
    goFor: (resident) => void this.wentFor.push(resident),
  };
}
