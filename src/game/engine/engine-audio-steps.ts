import { STEP_BANKS, STEP_HEARD_M, SURFACE_STEP_BANK } from "../present/step-synth.ts";
import { SURFACE_IDS } from "../world/catalog.ts";
import { activeGround } from "../world/ground.ts";

/** What the feed reads of a walker (a `Walker` has all of it): whether he stands up, his gait's touchdown counts and heel points (x, y, z a foot), his root speed, and whether a foot is on a room's floor. */
export interface SteppingWalker {
  readonly active: boolean;
  readonly gait: { readonly touchdowns: Uint32Array; readonly plant: Float64Array };
  readonly loco: { readonly speed: number };
  readonly floor: { indoors(x: number, y: number, z: number): boolean };
}

/** What the feed plays into: `GameAudio`. */
export interface StepSink {
  footstep(bank: number, speed: number, x: number, y: number, z: number): void;
}

/** The step bank (an index of `STEP_BANKS`) of each ground surface (an index of `SURFACE_IDS`), and the one a room's floor has. */
const GROUND_BANK = Uint8Array.from(SURFACE_IDS, (id) => STEP_BANKS.indexOf(SURFACE_STEP_BANK[id] ?? "dirt"));
const ROOM_BANK = STEP_BANKS.indexOf("carpet");
/** The ground under a planted heel is read from this far (m) above it, as a walker's own floor reads are. */
const SURFACE_LIFT = 0.3;

/**
 * Footsteps from the walkers' gaits: a foot's touchdown (`Gait.touchdowns` moving) is a step, at that heel's place, on the surface under it (a streamed room's floor is carpet, else the
 * ground's own surface), at its walker's speed. The player's walker and every civilian a physical body is stood for are read alike; a step past `STEP_HEARD_M` of the eye is not looked
 * up. No timer: nothing sounds between touchdowns. A walker not stood up, or the first frame a feed sees one, only has its count taken.
 */
export class FootstepFeed {
  private readonly seen: Int32Array;

  constructor(slots: number) {
    this.seen = new Int32Array(slots * 2).fill(-1);
  }

  /** Once a frame with audio on: `audio` hears each foot that touched down since the last, from the eye (a camera's `matrixWorld.elements`: x at 12, z at 14). */
  frame(walkers: readonly SteppingWalker[], audio: StepSink, eye: ArrayLike<number>): void {
    for (let slot = 0, walking = Math.min(walkers.length, this.seen.length >> 1); slot < walking; slot++) {
      const walker = walkers[slot]!;
      for (let foot = 0; foot < 2; foot++) {
        const at = slot * 2 + foot;
        if (!walker.active) {
          this.seen[at] = -1;
          continue;
        }
        const count = walker.gait.touchdowns[foot]!;
        const before = this.seen[at]!;
        this.seen[at] = count;
        if (before >= 0 && before !== count) this.touched(walker, foot, audio, eye);
      }
    }
  }

  /** Audio is off: the counts are forgotten, so the first frame back plays nothing for the feet that landed meanwhile. */
  clear(): void {
    this.seen.fill(-1);
  }

  private touched(walker: SteppingWalker, foot: number, audio: StepSink, eye: ArrayLike<number>): void {
    const plant = walker.gait.plant;
    const x = plant[foot * 3]!;
    const y = plant[foot * 3 + 1]!;
    const z = plant[foot * 3 + 2]!;
    if (Math.abs(x - eye[12]!) > STEP_HEARD_M || Math.abs(z - eye[14]!) > STEP_HEARD_M) return;
    const bank = walker.floor.indoors(x, y, z) ? ROOM_BANK : GROUND_BANK[activeGround().surfaceIndex(x, z, y + SURFACE_LIFT)]!;
    audio.footstep(bank, walker.loco.speed, x, y, z);
  }
}
