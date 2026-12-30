import type { CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { SUBJECT_MODE } from "../ai/openworld-crime/case-table.ts";
import { SUBJECTS_PER_CASE } from "../ai/openworld-crime/crime-constants.ts";
import type { FootLaw } from "../ai/openworld-crime/foot-law.ts";
import { hypot2 } from "../kernel/physics-core.js";

/** How often (s) the open world's people and police are written down, and for how long back. */
const EVERY_S = 0.25;
const KEPT_S = 10;
/** People within this far (m) of the lens are written down. */
const NEAR_M = 60;
const ERRORS = 20;

const cm = (metres: number): number => Math.round(metres * 100) / 100;

/** Somebody at a moment: who (resident or foot cop number), where, the way she faces (rad) and her `ACTIVITY`. */
type Standing = [who: number, x: number, z: number, yaw: number, activity: number];

/** The city round the lens at one crowd second: its people, every cop out, and everybody the law is after. */
export type CityMoment = {
  second: number;
  people: Standing[];
  cops: Standing[];
  suspects: { case: number; resident: number; actor: number; mode: string; holder: number }[];
};

function standing(poses: CrowdPoses, who: number): Standing {
  return [who, cm(poses.x[who]!), cm(poses.z[who]!), cm(poses.yaw[who]!), poses.activity[who]!];
}

export function cityMoment(second: number, people: CrowdPoses, cops: CrowdPoses | null, law: FootLaw | null, x: number, z: number): CityMoment {
  const near: Standing[] = [];
  for (let who = 0; who < people.count; who++) if (people.shown[who] === 1 && hypot2(people.x[who]! - x, people.z[who]! - z) <= NEAR_M) near.push(standing(people, who));
  const out: Standing[] = [];
  for (let cop = 0; cops !== null && cop < cops.count; cop++) if (cops.shown[cop] === 1) out.push(standing(cops, cop));
  const suspects: CityMoment["suspects"] = [];
  const modes = Object.keys(SUBJECT_MODE);
  for (let slot = 0; law !== null && slot < law.table.mode.length; slot++) {
    const mode = law.table.mode[slot]!;
    if (mode !== SUBJECT_MODE.free) suspects.push({ case: Math.floor(slot / SUBJECTS_PER_CASE), resident: law.table.resident[slot]!, actor: law.table.actorOfSlot(slot), mode: modes[mode]!, holder: law.table.holder[slot]! });
  }
  return { second: cm(second), people: near, cops: out, suspects };
}

/** What starts the same city again. */
export function cityStart(state: CityState): { seed: number; startHour: number; weather: number } {
  return { seed: state.seed, startHour: state.startHour, weather: state.weather };
}

/** The last ten seconds of what no clip holds: where the player and the city round him were, four times a second, and the page's errors. Written only while the capture tool is on. */
export class MomentLog {
  readonly rows: { at: number; self: readonly number[] | null; city: CityMoment | null }[] = [];
  readonly errors: string[] = [];
  private lastAt = -Infinity;

  /** `read` is asked only when a row is due. */
  note(at: number, read: () => { self: readonly number[] | null; city: CityMoment | null }): void {
    if (at < this.lastAt) this.startAgain();
    if (at - this.lastAt < EVERY_S) return;
    this.lastAt = at;
    if (this.rows.length > KEPT_S / EVERY_S) this.rows.shift();
    const { self, city } = read();
    this.rows.push({ at: cm(at), self: self?.map(cm) ?? null, city });
  }

  /** The clock starts again with every scene: what was written down is another scene's. */
  private startAgain(): void {
    this.rows.length = 0;
    this.lastAt = -Infinity;
  }

  fail(error: unknown): void {
    if (this.errors.length === ERRORS) this.errors.shift();
    this.errors.push(error instanceof Error ? (error.stack ?? error.message) : String(error));
  }
}
