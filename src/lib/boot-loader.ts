import { bootLines } from "./boot-lines.ts";

export const BOOT_LOADER_ID = "boot-loader";
/** The fill of the bar, and the line under it. */
export const BOOT_FILL = "bl-fill";
export const BOOT_LINE = "bl-line";

/** A start of which nothing moved for this long (s of frames) goes on without its cover: the page and what it says of itself are there. */
export const STALL_LIMIT_S = 20;
/** The share shown closes on what is done at this rate (1/s), and at the faster one once all is. */
const GLIDE = 2.6;
const GLIDE_END = 9;
/** While nothing new is known it creeps this fast (a second), and no farther than this past what is done. */
const CREEP = 0.012;
const CREEP_MOST = 0.08;
/** Never full before all is done; and full from here on once it is. */
const NEARLY = 0.985;
/** A frame that took longer (s) counts as this long: the page stood still in it. */
const FRAME_MOST = 0.1;
/** A line stays this long (ms), and up to this much longer. */
const LINE_MS = 1500;
const LINE_MORE_MS = 1000;

/** How far the bar is: `shown` follows the share that is done, creeps while nothing is known, never falls, and is 1 only when all is done. */
export class BootBar {
  shown = 0;
  /** Seconds since the share last changed. */
  stalled = 0;
  private done = 0;
  private last = 0;

  step(dt: number, share: number): void {
    const passed = Math.min(dt, FRAME_MOST);
    this.stalled = share === this.last ? this.stalled + passed : 0;
    this.last = share;
    this.done = Math.max(this.done, share);
    const isDone = this.done >= 1;
    const glide = (this.done - this.shown) * (1 - Math.exp(-passed * (isDone ? GLIDE_END : GLIDE)));
    const creep = Math.min(this.done + CREEP_MOST - this.shown, passed * CREEP);
    this.shown = Math.min(NEARLY, this.shown + Math.max(glide, creep, 0));
    if (isDone && this.shown >= NEARLY) this.shown = 1;
  }

  /** The part of the track that is filled: slow at first, fast at the end. */
  get width(): number {
    return 0.3 * this.shown + 0.7 * this.shown ** 3;
  }
}

/** Fade the cover out, then drop it from the DOM. Idempotent; React never re-touches this static node. */
export function dismissBootLoader() {
  const el = document.getElementById(BOOT_LOADER_ID);
  if (!el || el.classList.contains("boot-done")) return;
  el.classList.add("boot-done");
  window.setTimeout(() => el.remove(), 600);
}

/** The cover over the page's start: its bar follows `share` (0 to 1, asked every frame), and it goes when the bar is full or the start stalls. */
export class BootCover {
  private readonly bar = new BootBar();
  private share: (() => number) | null = null;

  /** From here on `share` says how far the start is; a build that takes another's place goes on where that one's bar stood. */
  follow(share: () => number): void {
    const isRunning = this.share !== null;
    this.share = share;
    if (!isRunning) this.run(share);
  }

  private run(first: () => number): void {
    const el = document.getElementById(BOOT_LOADER_ID);
    const fill = el?.querySelector<HTMLElement>(`.${BOOT_FILL}`);
    const line = el?.querySelector(`.${BOOT_LINE}`);
    if (!el || !fill || !line) return;
    // The page's scripts are in: the style's own limit is for one whose scripts never come.
    el.classList.add("boot-live");
    const lines = bootLines();
    let last = performance.now();
    let nextLine = last + LINE_MS;
    const frame = (now: number): void => {
      this.bar.step(Math.max(0, now - last) / 1000, (this.share ?? first)());
      last = now;
      fill.style.transform = `translateX(${(this.bar.width - 1) * 100}%)`;
      if (now >= nextLine) {
        line.textContent = lines.next().value;
        nextLine = now + LINE_MS + Math.random() * LINE_MORE_MS;
      }
      if (this.bar.shown >= 1 || this.bar.stalled >= STALL_LIMIT_S) dismissBootLoader();
      else if (!el.classList.contains("boot-done")) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}
