import { EVENT_KIND, MINUTES_PER_GAME_HOUR } from "../ai/civilians/civilian-constants.ts";
import { gameMinuteAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { activeGround, type Ground } from "../world/ground.ts";
import { newWeather, strokeAt, WEATHER_CHOICES, weatherAt, type Stroke, type Weather, type WeatherChoice } from "../world/openworld/weather.ts";

/** Real seconds a picked weather takes to come on by 63 %; the clock's own is far slower than this. */
const EASE_S = 1.5;
/** Nearer than this to where it is going, the drawn weather is there and nothing is drawn anew. */
const THERE = 1e-3;

/** Lightning falls once the storm is this far on (0 to 1). */
const STORM_BREAKS = 0.4;
/** Crowd seconds: a clock that moves more than this in a frame was moved, and what fell between is not seen. */
const JUMP_S = 1;

/** The weather over the city as this machine draws it: read off the crowd's seed and clock once a game minute, eased between. The host's pick goes to everybody as an event of the crowd's log. */
export class OpenWorldWeather {
  readonly now = newWeather();
  private readonly due = newWeather();
  private readonly draw: (now: Weather | null) => void;
  private readonly strike: (stroke: Stroke) => void;
  private readonly stroke: Stroke = { at: 0, x: 0, z: 0, hasBolt: false };
  private seconds = 0;
  private crowd: CivilianCrowd | null = null;
  private minute = -1;
  private choice: WeatherChoice = "auto";
  /** The pick the city has or has been told of. */
  private told: WeatherChoice = "auto";
  private isMoving = false;
  /** The ground its ice lies on, dried again as the city is left. */
  private ground: Ground | null = null;

  constructor(draw: (now: Weather | null) => void, strike: (stroke: Stroke) => void) {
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
      this.isMoving = this.left() > 0 || isNew;
      if (hasJumped) this.ease(1);
      this.freeze(activeGround(), this.due.ice, this.due.snow);
    }
    this.lighten(crowd);
    if (!this.isMoving) return;
    this.ease(1 - Math.exp(-wallDt / EASE_S));
    if (this.left() <= THERE) {
      Object.assign(this.now, this.due);
      this.isMoving = false;
    }
    this.draw(this.now);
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

  /** `ground` is glazed by `ice` and lies under `snow`, by the weather itself and not by what is eased for the eye, so every machine drives on the same; the ground before it is dry again. */
  private freeze(ground: Ground | null, ice: number, snow: number): void {
    if (this.ground !== ground) this.ground?.setFrost(0, 0);
    this.ground = ground;
    ground?.setFrost(ice, snow);
  }

  /** What the host picked, as the city has it. */
  roomChoice(crowd: CivilianCrowd): WeatherChoice {
    return WEATHER_CHOICES[crowd.state.weather] ?? "auto";
  }

  /** How far the drawn weather is from where it is going; the wind counts only under clouds and the flakes only while something falls, since nothing in a clear city shows them. */
  private left(): number {
    const { now, due } = this;
    return Math.max(Math.abs(due.rain - now.rain), Math.abs(due.storm - now.storm), Math.abs(due.fog - now.fog), Math.abs(due.cover - now.cover), Math.abs(due.wind - now.wind) * due.cover, Math.abs(due.wet - now.wet), Math.abs(due.ice - now.ice), Math.abs(due.snow - now.snow), Math.abs(due.flakes - now.flakes) * due.rain);
  }

  private ease(share: number): void {
    const { now, due } = this;
    now.rain += (due.rain - now.rain) * share;
    now.flakes += (due.flakes - now.flakes) * share;
    now.storm += (due.storm - now.storm) * share;
    now.fog += (due.fog - now.fog) * share;
    now.cover += (due.cover - now.cover) * share;
    now.wind += (due.wind - now.wind) * share;
    now.wet += (due.wet - now.wet) * share;
    now.ice += (due.ice - now.ice) * share;
    now.snow += (due.snow - now.snow) * share;
    now.cold += (due.cold - now.cold) * share;
  }
}
