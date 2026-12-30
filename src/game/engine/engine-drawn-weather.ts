import type { Ground } from "../world/ground.ts";
import { newWeather } from "../world/openworld/weather.ts";

/** Real seconds a picked weather takes to come on by 63 %; the city clock's own is far slower than this. */
const EASE_S = 1.5;
/** Nearer than this to where it is going, the drawn weather is there and nothing is drawn anew. */
const THERE = 1e-3;

/** A weather as this machine draws it, eased to what is due, and the ground it lies on. */
export abstract class DrawnWeather {
  readonly now = newWeather();
  protected readonly due = newWeather();
  /** The ground its ice lies on, dried again as the place is left. */
  protected ground: Ground | null = null;
  private isMoving = false;

  /** `due` was written anew. `isNew`: it is the first of a place and is drawn even where nothing moved; `isCut`: it is there at once. */
  protected turn(isNew: boolean, isCut: boolean): void {
    this.isMoving = this.left() > 0 || isNew;
    if (isCut) this.ease(1);
  }

  /** Once a frame: a step nearer to what is due; whether `now` is to be drawn anew. */
  protected move(wallDt: number): boolean {
    if (!this.isMoving) return false;
    this.ease(1 - Math.exp(-wallDt / EASE_S));
    if (this.left() <= THERE) {
      Object.assign(this.now, this.due);
      this.isMoving = false;
    }
    return true;
  }

  /** `ground` is glazed by `ice` and lies under `snow`, by the weather itself and not by what is eased for the eye, so every machine drives on the same; the ground before it is dry again. */
  protected freeze(ground: Ground | null, ice: number, snow: number): void {
    if (this.ground !== ground) this.ground?.setFrost(0, 0);
    this.ground = ground;
    ground?.setFrost(ice, snow);
  }

  /** How far the drawn weather is from where it is going; the wind counts only under clouds and the flakes only while something falls, since nothing under a clear sky shows them. */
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
