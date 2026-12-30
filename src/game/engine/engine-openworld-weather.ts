import { EVENT_KIND, MINUTES_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { gameMinuteAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { activeGround } from "../world/ground.ts";
import { strokeAt, WEATHER_CHOICES, weatherAt, type Stroke, type Weather, type WeatherChoice } from "../world/openworld/weather.ts";
import { DrawnWeather } from "./engine-drawn-weather.ts";

/** Lightning falls once the storm is this far on (0 to 1). */
export const STORM_BREAKS = 0.4;
/** Crowd seconds: a clock that moves more than this in a frame was moved, and what fell between is not seen. */
const JUMP_S = 1;

/** The weather over the city as this machine draws it: read off the crowd's seed and clock once a game minute, eased between. The host's pick goes to everybody as an event of the crowd's log. */
export class OpenWorldWeather extends DrawnWeather {
  private readonly draw: (now: Weather | null) => void;
  private readonly strike: (stroke: Stroke) => void;
  private readonly stroke: Stroke = { at: 0, x: 0, z: 0, hasBolt: false };
  private seconds = 0;
  private crowd: CivilianCrowd | null = null;
  private minute = -1;
  private choice: WeatherChoice = "auto";
  /** The pick the city has or has been told of. */
  private told: WeatherChoice = "auto";

  constructor(draw: (now: Weather | null) => void, strike: (stroke: Stroke) => void) {
    super();
    this.draw = draw;
    this.strike = strike;
  }

  /** Once a frame. `picked`: this player's own pick, null for a guest, who has the room's. */
  frame(crowd: CivilianCrowd, picked: WeatherChoice | null, wallDt: number): void {
    const minute = gameMinuteAt(crowd.crowdSeconds);
    const choice = picked ?? this.roomChoice(crowd);
    const isNew = crowd !== this.crowd;
    if (picked === null || isNew) this.told = this.roomChoice(crowd);
    // Who takes a room over is its host a step later: told again each frame until the city's log has it.
    if (picked !== null && picked !== this.told && crowd.raiseEvent(EVENT_KIND.weather, WEATHER_CHOICES.indexOf(picked))) this.told = picked;
    if (isNew || minute !== this.minute || choice !== this.choice) {
      const hasJumped = isNew || Math.abs(minute - this.minute) > 1;
      this.crowd = crowd;
      this.minute = minute;
      this.choice = choice;
      weatherAt(crowd.state.seed, crowd.state.startHour * MINUTES_PER_GAME_HOUR + minute, choice, this.due);
      this.turn(isNew, hasJumped);
      this.freeze(activeGround(), this.due.ice, this.due.snow);
    }
    this.lighten(crowd);
    if (this.move(wallDt)) this.draw(this.now);
  }

  /** A storm's stroke of lightning, if one fell since the last frame. */
  private lighten(crowd: CivilianCrowd): void {
    const before = this.seconds;
    this.seconds = crowd.crowdSeconds;
    if (this.now.storm < STORM_BREAKS || this.seconds - before > JUMP_S) return;
    if (strokeAt(crowd.state.seed, this.seconds, this.stroke) && this.stroke.at > before && this.stroke.at <= this.seconds) this.strike(this.stroke);
  }

  /** The city is left: its weather goes with it. */
  stop(): void {
    if (this.crowd === null) return;
    this.crowd = null;
    this.draw(null);
    this.freeze(null, 0, 0);
  }

  /** What the host picked, as the city has it. */
  roomChoice(crowd: CivilianCrowd): WeatherChoice {
    return WEATHER_CHOICES[crowd.state.weather] ?? "auto";
  }
}
