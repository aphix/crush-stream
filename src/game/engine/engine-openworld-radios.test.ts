import { describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { must } from "../kernel/must.test-util.ts";
import type { WorldSong } from "../present/world-music.ts";
import { bootEngine, pressKey, stubBrowser } from "./engine-headless.test-util.ts";
import { CarRadios } from "./engine-openworld-radios.ts";

const SEED = 7;
const FRAME = 0.1;

/** A car somebody of the city has, at (x, 0). */
type Car = { group: { position: { x: number; z: number } }; speed: number; velocity: { length(): number }; person: number; driven: boolean };
function carAt(x: number, person: number, driven = true): Car {
  const car: Car = { group: { position: { x, z: 0 } }, speed: 0, velocity: { length: () => car.speed }, person, driven };
  return car;
}

function radiosOf(cars: Car[]): CarRadios {
  return new CarRadios({ cars: () => cars, personOf: (car) => cars[car]!.person, isDriven: (car) => cars[car]!.driven });
}

/** Whether `person` has the radio on, as whoever sits in the car hears it. */
function hasRadio(person: number): boolean {
  const radios = radiosOf([carAt(0, person)]);
  radios.frame(SEED, 0, 0, 0, 0);
  return radios.state() === "on";
}
const people = Array.from({ length: 60 }, (_, at) => at + 1);
const [listener, other] = people.filter(hasRadio);
const silent = people.find((person) => !hasRadio(person));
must(listener, "somebody has the radio on");
must(other, "somebody else too");
must(silent, "somebody has not");

/** What somebody on foot at `x` hears after `seconds` beside `cars`. */
function besideAfter(radios: CarRadios, x: number, seconds: number, clock = 0): WorldSong | null {
  let song: WorldSong | null = null;
  for (let at = 0; at < seconds; at += FRAME) {
    radios.frame(SEED, clock + at, -1, x, 0);
    song = radios.hearBeside(x, 0, FRAME);
  }
  return song === null ? null : { ...song };
}

describe("given the real engine in the open world, its player in a car whose owner has the radio on", () => {
  it("when the sound or the music is switched off, then the HUD shows no radio and its keys leave it as it was; with both on they turn it off and on", async () => {
    stubBrowser();
    globalThis.location.hash = "#scene=openworld&seed=5";
    const engine = await bootEngine({ pacer: true });
    const { radios } = engine["openWorld"];
    radios["person"][3] = listener!;
    radios.frame(SEED, 0, 3, 0, 0);
    const states = (): (string | null)[] => {
      const seen: (string | null)[] = [];
      for (const [sound, music] of [[true, 0.5], [false, 0.5], [true, 0]] as const) {
        engine["audioOn"] = sound;
        engine["musicVolume"] = music;
        seen.push(engine["carRadio"]?.state() ?? null);
      }
      return seen;
    };
    expect(states().join(), "with both on, without sound, without music").toBe("on,,");
    engine["audioOn"] = true;
    engine["musicVolume"] = 0.5;
    pressKey(engine, "Comma");
    expect(radios.state(), "the comma with both on").toBe("off");
    pressKey(engine, "KeyN");
    expect(radios.state(), "N with both on").toBe("on");
    engine["audioOn"] = false;
    pressKey(engine, "Comma");
    expect(radios.state(), "the comma without sound").toBe("on");
    engine.dispose();
  }, 60_000);
});

describe("given the cars of the city and somebody on foot", () => {
  it("when he has stood by one whose driver has the radio on for two seconds, then he hears it, duller than in the car; not at once, not from ten metres off, and not from an empty car or a fast one", () => {
    expect(besideAfter(radiosOf([carAt(3, listener)]), 0, 1), "after a second").toBeNull();
    const heard = besideAfter(radiosOf([carAt(3, listener)]), 0, 2);
    must(heard, "after two");
    expect(heard.cutoff).toBeLessThan(1200);
    expect(besideAfter(radiosOf([carAt(10, listener)]), 0, 5), "ten metres off").toBeNull();
    expect(besideAfter(radiosOf([carAt(3, listener, false)]), 0, 5), "nobody in it").toBeNull();
    const fast = carAt(3, listener);
    fast.speed = 9;
    expect(besideAfter(radiosOf([fast]), 0, 5), "going by").toBeNull();
    expect(besideAfter(radiosOf([carAt(3, silent)]), 0, 5), "no radio on").toBeNull();
  });

  it("when a second car with its radio on comes nearer than the one he hears, then he goes on hearing the first until it is gone", () => {
    const cars = [carAt(4, listener), carAt(30, other)];
    const radios = radiosOf(cars);
    const first = besideAfter(radios, 0, 2);
    cars[1]!.group.position.x = 1;
    expect(besideAfter(radios, 0, 2)?.place, "with both there").toBe(first?.place);
    cars[0]!.group.position.x = 12;
    expect(besideAfter(radios, 0, 3)?.place, "with the first gone").not.toBe(first?.place);
  });
});

describe("given a car whose owner has the radio on, taken by the player", () => {
  /** The player hears it from the kerb, gets in, and it is nobody's of the city any more. */
  function taken() {
    const cars = [carAt(2, listener!)];
    const radios = radiosOf(cars);
    const kerb = besideAfter(radios, 0, 2);
    cars[0]!.person = -1;
    cars[0]!.driven = false;
    const hear = (clock: number): WorldSong | null => {
      radios.frame(SEED, clock, 0, 2, 0);
      const song = radios.hearInside();
      return song === null ? null : { ...song };
    };
    return { radios, kerb, hear };
  }

  it("when he drives off in it, then the same song plays on from where it was, whole", () => {
    const { kerb, hear } = taken();
    const song = hear(2);
    must(song, "it plays");
    expect(song.place, "whose songs").toBe(kerb?.place);
    expect(song.clock - (kerb?.clock ?? 0), "how far on").toBeLessThan(0.3);
    expect(song.gain).toBe(1);
  });

  it("when he asks for the next song, then the next begins; when he switches it off, then it is silent until he switches it on or asks for a song", () => {
    const { radios, hear } = taken();
    const turnOf = (clock: number): number => Math.floor((hear(clock)?.clock ?? NaN) / 105 + 1e-6);
    const before = turnOf(2);
    radios.next();
    expect(turnOf(2), "after one step").toBe(before + 1);
    radios.toggle();
    expect(hear(3), "switched off").toBeNull();
    expect(radios.state()).toBe("off");
    radios.next();
    expect(turnOf(3), "asked for a song").toBe(before + 1);
  });

  it("when he sits in a car that was nobody's of the city, his own, then it has no radio", () => {
    const radios = radiosOf([carAt(0, -1, false)]);
    radios.frame(SEED, 0, 0, 0, 0);
    expect(radios.state()).toBeNull();
    expect(radios.hearInside()).toBeNull();
  });
});
