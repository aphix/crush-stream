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
/** A frame that took longer (s) moves the bar by this much: the page stood still in it. */
const FRAME_MOST = 0.1;
/** Toward the stall it counts for more, or a dead start at two frames a second would keep him five times the limit; a minute in another tab is one frame. */
const STALL_FRAME_MOST = 0.5;
/** A line stays this long (ms), and up to this much longer. */
const LINE_MS = 1500;
const LINE_MORE_MS = 1000;
/** A scene that loads in play gets the cover after this long (ms): most switches are over before it. */
export const LATE_MS = 1500;
/** The cover's fade (`boot-loader.tsx`) is over by then (ms). */
const FADED_MS = 600;

/** How far the bar is: `shown` follows the share that is done, creeps while nothing is known, never falls, and is 1 only when all is done. */
export class BootBar {
  shown = 0;
  /** Seconds since the share last changed. */
  stalled = 0;
  private done = 0;
  private last = 0;

  step(dt: number, share: number): void {
    const passed = Math.min(dt, FRAME_MOST);
    this.stalled = share === this.last ? this.stalled + Math.min(dt, STALL_FRAME_MOST) : 0;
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

/**
 * The cover over a load: its bar follows a share (0 to 1, asked every frame), and it goes when the bar is full or the load stalls. The first is the page's own, in its HTML; a later one is a copy of it.
 * React never touches either.
 */
export class BootCover {
  private el: HTMLElement | null = null;
  /** A copy of the page's own cover as it was before anything moved on it. */
  private blank: Node | null = null;
  private bar = new BootBar();
  private share: () => number = () => 0;
  private readonly lines = bootLines();
  /** Counts the loads, so one that another took over from does not end that one's cover. */
  private loads = 0;

  /** Whether nothing of the load has moved for `STALL_LIMIT_S`. */
  get isStalled(): boolean {
    return this.bar.stalled >= STALL_LIMIT_S;
  }

  /** The page's start, or the renderer built again: covered at once. `share` says how far it is; a build that takes another's place goes on where that one's bar stood. */
  follow(share: () => number): void {
    this.loads++;
    this.share = share;
    if (this.el === null) this.raise("boot-live");
    else this.el.classList.add("boot-live");
  }

  /** A scene that loads in play: covered only when it takes longer than `LATE_MS`, which the style waits by itself, for the page stands still meanwhile. `opened`: it is about to be seen; `settled`: it runs evenly. */
  async over(share: () => number, { opened, settled }: { opened: Promise<void>; settled: Promise<void> }): Promise<void> {
    const load = ++this.loads;
    this.share = share;
    if (this.el === null) this.raise("boot-late");
    const began = performance.now();
    await opened;
    if (load !== this.loads) return;
    if (performance.now() - began < LATE_MS) {
      this.el?.remove();
      this.el = null;
      return;
    }
    await settled;
    if (load === this.loads) this.share = () => 1;
  }

  /** The cover fades out, and is dropped from the page. */
  dismiss(): void {
    const { el } = this;
    if (el === null) return;
    this.el = null;
    el.classList.remove("boot-late");
    el.classList.add("boot-done");
    window.setTimeout(() => el.remove(), FADED_MS);
  }

  private raise(look: "boot-live" | "boot-late"): void {
    const own = this.blank === null ? document.getElementById(BOOT_LOADER_ID) : null;
    this.blank ??= own?.cloneNode(true) ?? null;
    const el = own ?? this.blank?.cloneNode(true);
    if (!(el instanceof HTMLElement)) return;
    const fill = el.querySelector<HTMLElement>(`.${BOOT_FILL}`);
    const line = el.querySelector(`.${BOOT_LINE}`);
    if (!fill || !line) return;
    el.classList.add(look);
    if (own === null) {
      line.textContent = this.lines.next().value;
      document.body.append(el);
    }
    this.el = el;
    this.bar = new BootBar();
    this.run(el, fill, line);
  }

  private run(el: HTMLElement, fill: HTMLElement, line: Element): void {
    let last = performance.now();
    let nextLine = last + LINE_MS;
    const frame = (now: number): void => {
      if (this.el !== el) return;
      this.bar.step(Math.max(0, now - last) / 1000, this.share());
      last = now;
      fill.style.transform = `translateX(${(this.bar.width - 1) * 100}%)`;
      if (now >= nextLine) {
        line.textContent = this.lines.next().value;
        nextLine = now + LINE_MS + Math.random() * LINE_MORE_MS;
      }
      if (this.bar.shown >= 1 || this.isStalled) this.dismiss();
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}
