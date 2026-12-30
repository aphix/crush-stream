import { activeGround } from "../world/ground.ts";
import { heldWeather, strokeAt, type Stroke, type Weather, type WeatherChoice } from "../world/openworld/weather.ts";
import { DrawnWeather } from "./engine-drawn-weather.ts";
import { STORM_BREAKS } from "./engine-openworld-weather.ts";

type CourseWeatherPorts = {
  /** The weather over the course moved to `now` (the same object each time); never called while it stands. */
  draw(now: Weather): void;
  /** The sky is clear, or the course is left. */
  clear(): void;
  strike(stroke: Stroke): void;
  /** The course's grip is another from the next step on: `choice` lies on it. */
  turned(choice: WeatherChoice): void;
};

/** The weather over a race course or the derby: the one picked, held while the race lasts, since a course has no clock. Clear, it draws nothing and leaves the ground as it was built. */
export class CourseWeather extends DrawnWeather {
  private readonly ports: CourseWeatherPorts;
  private readonly stroke: Stroke = { at: 0, x: 0, z: 0, hasBolt: false };
  /** What lies on the ground, and what is drawn (a replay's own while one plays). */
  private lies: WeatherChoice = "auto";
  private shown: WeatherChoice = "auto";
  private isReplay = false;
  private isDrawn = false;
  private seconds = 0;

  constructor(ports: CourseWeatherPorts) {
    super();
    this.ports = ports;
  }

  /** Once a frame, before the cars are stepped. `picked`: the player's or his room's; `replayed`: the weather of the clip that plays now, null while none does. */
  frame(picked: WeatherChoice, replayed: WeatherChoice | null, wallDt: number): void {
    const ground = activeGround();
    const isNew = ground !== this.ground;
    if (isNew || picked !== this.lies) {
      this.lies = picked;
      const { ice, snow } = heldWeather(picked);
      this.freeze(ground, ice, snow);
      this.ports.turned(picked);
    }
    const shown = replayed ?? picked;
    const isCut = isNew || (replayed !== null) !== this.isReplay;
    if (isCut || shown !== this.shown) {
      // What is drawn was made for the course before.
      if (isNew) this.clear();
      this.shown = shown;
      this.isReplay = replayed !== null;
      Object.assign(this.due, heldWeather(shown));
      this.turn(false, isCut);
      if (isCut && !this.isClear) this.show();
    }
    this.lighten(wallDt);
    if (!this.move(wallDt)) return;
    if (this.isClear) this.clear();
    else this.show();
  }

  /** The course is left: its weather goes with it. */
  stop(): void {
    if (this.ground === null) return;
    this.clear();
    this.freeze(null, 0, 0);
  }

  /** Nothing of it is in the sky or on the ground. */
  private get isClear(): boolean {
    const { rain, fog, cover, wet, snow } = this.now;
    return Math.max(rain, fog, cover, wet, snow) === 0;
  }

  private show(): void {
    this.isDrawn = true;
    this.ports.draw(this.now);
  }

  private clear(): void {
    if (!this.isDrawn) return;
    this.isDrawn = false;
    this.ports.clear();
  }

  /** A storm's stroke of lightning, if one fell since the last frame. */
  private lighten(wallDt: number): void {
    const before = this.seconds;
    this.seconds += wallDt;
    if (this.now.storm < STORM_BREAKS) return;
    if (strokeAt(0, this.seconds, this.stroke) && this.stroke.at > before && this.stroke.at <= this.seconds) this.ports.strike(this.stroke);
  }
}
