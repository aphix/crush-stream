import { afterEach, describe, expect, it } from "vitest";
import { EVENT_KIND, EVENT_LEAD_TICKS, DECISION_HZ } from "../ai/civilians/civilian-constants.ts";
import { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { CROWD_RESIDENTS, CROWD_SEED, newCrowd } from "../ai/civilians/civilian-crowd.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { CivilianRemote } from "../ai/civilians/civilian-remote.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { DISC_GROUND, FLAT_GROUND, setGround } from "../world/ground.ts";
import { newWeather, weatherAt, type Stroke, type Weather, type WeatherChoice } from "../world/openworld/weather.ts";
import { OpenWorldWeather } from "./engine-openworld-weather.ts";

const FRAME = 1 / FRAME_HZ;
const map = buildFixtureMap();

/** One machine's city and weather, and every frame's weather it was told to draw. */
class Machine {
  readonly crowd: CivilianCrowd;
  readonly drawn: (Weather | null)[] = [];
  /** Every stroke of lightning it was told of, and the crowd second it was told at. */
  readonly strokes: (Stroke & { seen: number })[] = [];
  readonly weather = new OpenWorldWeather(
    (now) => void this.drawn.push(now === null ? null : { ...now }),
    (stroke) => void this.strokes.push({ ...stroke, seen: this.seconds }),
  );
  seconds = 1;
  private readonly isHost: boolean;

  constructor(isHost: boolean, crowd = newCrowd(map)) {
    this.isHost = isHost;
    this.crowd = crowd;
    this.seconds = Math.max(1, crowd.crowdSeconds);
  }

  run(seconds: number, picked: WeatherChoice | null): void {
    for (let frame = 0; frame < Math.round(seconds / FRAME); frame++) {
      this.seconds += FRAME;
      this.crowd.step(this.seconds, [], this.isHost);
      this.weather.frame(this.crowd, picked, FRAME);
    }
  }
}

const LEAD_S = EVENT_LEAD_TICKS / DECISION_HZ;

describe("given a player alone in the open world on a clear first morning", () => {
  // mutation: sed -i 's/^      this.isMoving = this.left() > 0 || isNew;/      this.isMoving = true;/' src/game/engine/engine-openworld-weather.ts
  it("when half a game hour passes, then the weather is drawn on the first frame and never again, with no rain, fog or water", () => {
    const solo = new Machine(true);
    solo.run(30, "auto");
    expect(solo.drawn.length, "frames that drew the weather, of 1800").toBe(1);
    for (const kind of ["rain", "storm", "fog", "cover", "wet"] as const) expect(solo.weather.now[kind], kind).toBe(0);
  });

  // mutation: sed -i 's/^      if (hasJumped) this.ease(1);/      this.ease(1);/' src/game/engine/engine-openworld-weather.ts
  it("when he picks a storm, then it comes on over seconds, not in a frame, and is all there within twelve", () => {
    const solo = new Machine(true);
    solo.run(2, "auto");
    solo.run(2 * FRAME, "storm");
    expect(solo.weather.now.rain, "rain two frames after the pick").toBeGreaterThan(0);
    expect(solo.weather.now.rain, "rain two frames after the pick").toBeLessThan(0.1);
    solo.run(12, "storm");
    expect(solo.weather.now.rain, "rain twelve seconds after").toBe(1);
    expect(solo.weather.now.storm, "storm twelve seconds after").toBe(1);
  });

  // mutation: sed -i 's/^    this.draw(null);/    void 0;/' src/game/engine/engine-openworld-weather.ts
  it("when he leaves the city, then its weather is taken down once", () => {
    const solo = new Machine(true);
    solo.run(1, "rain");
    solo.weather.stop();
    solo.weather.stop();
    expect(solo.drawn.filter((now) => now === null).length, "times it was taken down").toBe(1);
    expect(solo.drawn.at(-1), "the last word").toBe(null);
  });
});

describe("given a steady rain on a night that grows cold enough to freeze it", () => {
  // mutation: sed -i 's/ Math.abs(due.ice - now.ice),//' src/game/engine/engine-openworld-weather.ts
  it("when a game minute brings more ice and nothing else, then it is drawn", () => {
    const before = newWeather();
    const after = newWeather();
    let found = { seed: 0, minute: -1 };
    for (let seed = 1; seed < 400 && found.minute < 0; seed++) {
      for (let minute = 2160; minute < 7200; minute += 7) {
        weatherAt(seed, minute, "auto", before);
        weatherAt(seed, minute + 1, "auto", after);
        const others = Math.max(Math.abs(after.rain - before.rain), Math.abs(after.wet - before.wet), Math.abs(after.cover - before.cover), Math.abs(after.flakes - before.flakes), Math.abs(after.wind - before.wind), Math.abs(after.storm - before.storm));
        if (before.rain > 0 && others === 0 && after.ice - before.ice > 0.005) {
          found = { seed, minute };
          break;
        }
      }
    }
    expect(found.minute, "such a minute was found").toBeGreaterThan(0);
    const solo = new Machine(true);
    Object.assign(solo.crowd.state, { seed: found.seed, startHour: (found.minute - 1) / 60 });
    solo.run(0.9, "auto");
    const drawn = solo.drawn.length;
    const { ice } = solo.weather.now;
    solo.run(0.9, "auto");
    expect(solo.drawn.length, "drawn again").toBeGreaterThan(drawn);
    expect(solo.weather.now.ice, "the ice drawn").toBeGreaterThan(ice);
  });
});

describe("given a street a host has iced over", () => {
  afterEach(() => {
    setGround(null);
    FLAT_GROUND.setFrost(0, 0);
    DISC_GROUND.setFrost(0, 0);
  });

  // mutation: sed -i '/^      this.freeze(activeGround(), this.due.ice, this.due.snow);/d' src/game/engine/engine-openworld-weather.ts
  // mutation: sed -i 's/^    this.freeze(null, 0, 0);/    void 0;/' src/game/engine/engine-openworld-weather.ts
  it("when he and a guest drive on it, then both have the ice's grip, by the weather and not by what is eased for the eye; once the city is left the ground is dry", () => {
    const host = new Machine(true);
    host.run(2, "auto");
    expect(FLAT_GROUND.frictionAt(0, 0), "on a clear morning").toBe(1);
    host.run(2 * FRAME, "ice");
    expect(host.weather.now.ice, "control: the ice drawn two frames after the pick").toBeLessThan(0.1);
    expect(FLAT_GROUND.frictionAt(0, 0), "the host's grip").toBe(0.25);
    host.weather.stop();
    expect(FLAT_GROUND.frictionAt(0, 0), "after he left").toBe(1);
    const guest = new Machine(false);
    guest.crowd.hear(host.crowd.eventLog());
    guest.run(LEAD_S + 4, null);
    expect(FLAT_GROUND.frictionAt(0, 0), "the guest's grip").toBe(0.25);
  });

  // mutation: sed -i 's/this.due.ice, this.due.snow);/this.due.ice, 0);/' src/game/engine/engine-openworld-weather.ts
  it("when snow lies in the street, then it grips a little better than ice and far worse than the dry road", () => {
    const host = new Machine(true);
    host.run(2, "snow");
    expect(FLAT_GROUND.frictionAt(0, 0), "the grip on snow").toBeCloseTo(0.35, 6);
  });

  // mutation: sed -i 's/^    if (this.ground !== ground) this.ground?.setFrost(0, 0);/    void 0;/' src/game/engine/engine-openworld-weather.ts
  it("when the course is built anew, then the new ground is iced within a second or so and the old one is dry", () => {
    const host = new Machine(true);
    host.run(2, "ice");
    setGround(DISC_GROUND);
    host.run(1.5, "ice");
    expect(DISC_GROUND.frictionAt(0, 0), "the new ground").toBe(0.25);
    expect(FLAT_GROUND.frictionAt(0, 0), "the old one").toBe(1);
  });
});

describe("given a thunderstorm a host picked and a guest of his", () => {
  const MINUTES = 3;

  // mutation: sed -i 's/this.stroke.at > before \&\& this.stroke.at <= this.seconds/this.stroke.at <= this.seconds/' src/game/engine/engine-openworld-weather.ts
  it("when it goes on for three minutes, then both see the same strokes at the same crowd seconds, each once as it falls, none within five seconds of another", () => {
    const host = new Machine(true);
    const guest = new Machine(false);
    host.run(2, "storm");
    guest.crowd.hear(host.crowd.eventLog());
    guest.run(2, null);
    host.run(MINUTES * 60, "storm");
    guest.run(MINUTES * 60, null);
    const { strokes } = host;
    expect(strokes.length, "strokes in three minutes").toBeGreaterThan(MINUTES * 3);
    // The guest hears of the storm two seconds late, so his first stroke may be the host's second.
    const from = guest.strokes[0]!.at;
    expect(firstMismatch(guest.strokes.map((stroke) => [stroke.at, stroke.x, stroke.z]).flat(), strokes.filter((stroke) => stroke.at >= from).map((stroke) => [stroke.at, stroke.x, stroke.z]).flat()), "the guest's strokes against the host's").toBeUndefined();
    for (const [index, stroke] of strokes.entries()) {
      expect(stroke.seen - stroke.at, `stroke ${index}: seconds late`).toBeLessThan(2 * FRAME);
      if (index > 0) expect(stroke.at - strokes[index - 1]!.at, `stroke ${index}: seconds after the one before`).toBeGreaterThan(5 - 1e-6);
    }
  });

  // mutation: sed -i 's/this.now.storm < STORM_BREAKS || this.seconds - before > JUMP_S/this.seconds - before > JUMP_S/' src/game/engine/engine-openworld-weather.ts
  it("when it only rains, or is foggy or clear, then there is no lightning", () => {
    for (const choice of ["rain", "fog", "clear", "auto"] as const) {
      const solo = new Machine(true);
      solo.run(40, choice);
      expect(solo.strokes, `strokes under ${choice}`).toHaveLength(0);
    }
  });
});

describe("given a host who picks a weather and a guest in his room", () => {
  // mutation: sed -i 's/ \&\& crowd\.raiseEvent(EVENT_KIND\.weather, WEATHER_CHOICES\.indexOf(picked))) this\.told = picked;/ \&\& false) this.told = picked;/' src/game/engine/engine-openworld-weather.ts
  it("when the host picks fog, then one event goes out for it, and the guest's sky has it once the city's lead is over", () => {
    const host = new Machine(true);
    const guest = new Machine(false);
    host.run(2, "auto");
    guest.run(2, null);
    host.run(1, "fog");
    guest.crowd.hear(host.crowd.eventLog());
    guest.run(1, null);
    expect(guest.weather.now.fog, "the guest's fog a second later").toBe(0);
    host.run(LEAD_S + 12, "fog");
    guest.run(LEAD_S + 12, null);
    const log = Array.from(host.crowd.eventLog());
    expect(log.filter((kind, at) => at % 3 === 0 && kind === EVENT_KIND.weather).length, "weather events in the host's log").toBe(1);
    expect(guest.weather.now.fog, "the guest's fog").toBe(1);
    expect(host.weather.now.fog, "the host's fog").toBe(1);
  });

  // mutation: sed -i '/^  weather: single((state) => state.weather/s/value) => void (state.weather = value)/value) => void value/' src/game/ai/civilians/city-fields.ts
  it("when another guest joins an hour later, with the host's city as it stands and no older log, then he has the host's weather from his first frame", () => {
    const host = new Machine(true);
    host.run(LEAD_S + 2, "storm");
    const city = host.crowd.packed();
    const late = new Machine(false, new CivilianCrowd(map, CROWD_SEED, CROWD_RESIDENTS, CivilianRemote.open((err) => { throw err; }), false, city));
    late.run(2 * FRAME, null);
    expect(late.weather.roomChoice(late.crowd), "the room's weather").toBe("storm");
    expect(late.weather.now.rain, "his rain on his first frames").toBe(1);
  });

  // mutation: sed -i '/^    now.ice += /d' src/game/engine/engine-openworld-weather.ts
  // mutation: sed -i 's/^    now.flakes += .*/    now.flakes = 0;/' src/game/engine/engine-openworld-weather.ts
  // mutation: sed -i '/^    now.snow += /d' src/game/engine/engine-openworld-weather.ts
  it("when the host picks sleet, then he, a guest who heard of it and one who joins an hour later all have as much snow in the air and lying, and ice on the street", () => {
    const host = new Machine(true);
    const guest = new Machine(false);
    host.run(2, "sleet");
    guest.crowd.hear(host.crowd.eventLog());
    guest.run(LEAD_S + 14, null);
    host.run(LEAD_S + 12, "sleet");
    const late = new Machine(false, new CivilianCrowd(map, CROWD_SEED, CROWD_RESIDENTS, CivilianRemote.open((err) => { throw err; }), false, host.crowd.packed()));
    late.run(2 * FRAME, null);
    for (const [who, { weather }] of Object.entries({ host, guest, late })) {
      expect(weather.now.flakes, `${who}: snow in what falls`).toBeCloseTo(0.5, 2);
      expect(weather.now.ice, `${who}: ice on the street`).toBeCloseTo(0.5, 2);
      expect(weather.now.snow, `${who}: snow that lies`).toBeCloseTo(0.3, 2);
    }
  });

  // mutation: sed -i 's/^    const choice = picked ?? this.roomChoice(crowd);/    const choice = picked ?? "auto";/' src/game/engine/engine-openworld-weather.ts
  it("when the guest takes the room over with a pick of his own, then his is the room's from then on", () => {
    const host = new Machine(true);
    host.run(LEAD_S + 2, "storm");
    const heir = new Machine(true, host.crowd);
    heir.run(1, null);
    expect(heir.weather.now.storm, "the old host's storm while he is a guest").toBe(1);
    heir.run(LEAD_S + 12, "clear");
    expect(heir.weather.roomChoice(heir.crowd), "the room's weather").toBe("clear");
    expect(heir.weather.now.storm, "the storm is over").toBe(0);
  });

  // mutation: sed -i 's/ \&\& crowd.raiseEvent(EVENT_KIND.weather, WEATHER_CHOICES.indexOf(picked))) this.told = picked;/) { crowd.raiseEvent(EVENT_KIND.weather, WEATHER_CHOICES.indexOf(picked)); this.told = picked; }/' src/game/engine/engine-openworld-weather.ts
  it("when he has left the stormy room and his own pick is read a frame before the city takes his word, then the storm still leaves his city", () => {
    const host = new Machine(true);
    host.run(LEAD_S + 2, "storm");
    const left = new Machine(false, new CivilianCrowd(map, CROWD_SEED, CROWD_RESIDENTS, CivilianRemote.open((err) => { throw err; }), false, host.crowd.packed()));
    left.run(1, null);
    expect(left.weather.roomChoice(left.crowd), "the room's weather").toBe("storm");
    left.weather.frame(left.crowd, "auto", FRAME);
    const own = new Machine(true, left.crowd);
    for (let frame = 0; frame < (LEAD_S + 12) / FRAME; frame++) {
      own.seconds += FRAME;
      own.crowd.step(own.seconds, [], true);
      left.weather.frame(own.crowd, "auto", FRAME);
    }
    expect(left.weather.roomChoice(left.crowd), "his city's weather").toBe("auto");
  });
});
