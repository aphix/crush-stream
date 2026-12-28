import type { CrashHudState } from "./hud-store.ts";

/** A row this often (s), and as many of them as are kept. */
const EVERY_SECONDS = 1;
const ROWS = 90;

/** A moment of play as the player had it: where the camera was, and what the HUD said. */
type StateRow = Pick<CrashHudState, "seat" | "cam" | "gameMinute" | "phase" | "timeScale" | "fps" | "carCount" | "fleetView" | "bust" | "lookAt"> & {
  /** Seconds on the page's clock. */
  at: number;
  eye: readonly [number, number, number];
  onFoot: boolean;
  prompt: string | null;
};

const toCentimetre = (metres: number): number => Math.round(metres * 100) / 100;

/** The last minute and a half of play, a row a second: what a quick report tells of how it came to this. */
export class StateLog {
  private readonly kept: StateRow[] = [];
  private lastAt = -Infinity;

  get rows(): readonly StateRow[] {
    return this.kept;
  }

  /** The HUD's newest state at `at` seconds, the camera at `eye`: kept when the last row is a second old. */
  note(at: number, eye: { x: number; y: number; z: number }, hud: CrashHudState): void {
    if (at - this.lastAt < EVERY_SECONDS) return;
    this.lastAt = at;
    const { seat, cam, gameMinute, phase, timeScale, fps, carCount, fleetView, bust, lookAt, foot } = hud;
    if (this.kept.length === ROWS) this.kept.shift();
    this.kept.push({
      at: toCentimetre(at),
      eye: [toCentimetre(eye.x), toCentimetre(eye.y), toCentimetre(eye.z)],
      onFoot: foot?.out ?? false,
      prompt: foot?.prompt ?? null,
      seat, cam, gameMinute, phase, timeScale, fps, carCount, fleetView, bust, lookAt,
    });
  }
}
