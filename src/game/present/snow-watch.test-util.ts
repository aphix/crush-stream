import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { type CrowdPoses, isPerson } from "../ai/civilians/crowd-poses.ts";
import { activeGround } from "../world/ground.ts";
import { FOOTPRINT, FP } from "./snow-tracks.ts";

/** Whoever goes this far (m; at a run this many seconds' way) from the nearest of her prints, or stands this long (s) with fewer than `soles` prints this near (m; `seated` and `lying` it is further from her middle), has left none. */
const WALKED = { metres: 1.3, seconds: 0.9 } as const;
const STOOD = { seconds: 2, soles: 2, metres: 0.35, seated: 0.75, lying: 1.3 } as const;
/** On a seat this far (m) over her feet. */
const SEATED = 0.2;
/** Feet this far (m) over the ground are on a stoop or a floor. */
const ON_THE_GROUND = 0.1;
/** Further than this (m) in a frame she was put there. */
const JUMPED = 1;

const NAMES = Object.fromEntries(Object.entries(ACTIVITY).map(([name, code]) => [code, name]));

/** What prints: any crowd's steps, whose rows are told by the call a print is made in. */
type Steps = { person(poses: CrowdPoses, row: number, ...rest: never[]): void; posed?(poses: CrowdPoses, row: number, ...rest: never[]): void };

/**
 * A crowd out in the snow, watched for whoever leaves no print: by where each is drawn on the ground and where her own last print lies, whatever she is about. Those with a body of their own
 * (`held`) are the walkers' and not watched.
 */
export class SnowWatch {
  /** Seconds people were on the ground, and how many of them have failed, each by the activity they were at. */
  readonly seconds = new Map<string, number>();
  readonly missed = new Map<string, Set<number>>();
  prints = 0;
  private readonly poses: CrowdPoses;
  private owner = -1;
  private readonly x: Float64Array;
  private readonly z: Float64Array;
  private readonly wasX: Float64Array;
  private readonly wasZ: Float64Array;
  /** How long (s) each has stood, sat or lain on her spot, and which of them (the print's reach): whoever gets up has not stood there while she sat. */
  private readonly still: Float64Array;
  private readonly reach: Float64Array;
  /** Every print of hers since she last came a step on. */
  private readonly near: { x: number; z: number }[][];

  constructor(poses: CrowdPoses) {
    this.poses = poses;
    const rows = poses.count;
    this.x = new Float64Array(rows).fill(NaN);
    this.z = new Float64Array(rows).fill(NaN);
    this.wasX = new Float64Array(rows).fill(NaN);
    this.wasZ = new Float64Array(rows).fill(NaN);
    this.still = new Float64Array(rows);
    this.reach = new Float64Array(rows);
    this.near = Array.from({ length: rows }, () => []);
  }

  /** Every print `steps` makes from now on is known by whose it is; `marks` is what it prints into. */
  follow(steps: Steps, marks: { print(kind: number): void }): void {
    for (const name of ["person", "posed"] as const) {
      const call = steps[name]?.bind(steps) as ((poses: CrowdPoses, row: number, ...rest: never[]) => void) | undefined;
      if (call === undefined) continue;
      steps[name] = (poses, row, ...rest) => {
        this.owner = poses === this.poses ? row : -1;
        call(poses, row, ...rest);
        this.owner = -1;
      };
    }
    const print = marks.print.bind(marks);
    marks.print = (kind) => {
      if (this.owner >= 0) {
        this.prints++;
        this.x[this.owner] = FOOTPRINT[FP.x]!;
        this.z[this.owner] = FOOTPRINT[FP.z]!;
        const near = this.near[this.owner]!;
        near.push({ x: FOOTPRINT[FP.x]!, z: FOOTPRINT[FP.z]! });
        if (near.length > 8) near.shift();
      }
      print(kind);
    };
  }

  /** After a drawn frame of `dt` s. */
  look(dt: number, held: Uint8Array | null): void {
    for (let row = 0; row < this.poses.count; row++) this.lookAt(row, dt, held !== null && held[row] === 1);
  }

  private lookAt(row: number, dt: number, isHeld: boolean): void {
    const { poses } = this;
    const x = poses.x[row]!;
    const z = poses.z[row]!;
    const went = Math.hypot(x - this.wasX[row]!, z - this.wasZ[row]!);
    this.wasX[row] = x;
    this.wasZ[row] = z;
    const isOut = poses.shown[row] === 1 && !isHeld && isPerson(poses, row) && poses.feetY[row]! - activeGround().heightAt(x, z) <= ON_THE_GROUND;
    if (!isOut || !(went < JUMPED)) {
      // As though she had just printed: she is given her way from here.
      this.x[row] = x;
      this.z[row] = z;
      this.still[row] = 0;
      return;
    }
    const name = NAMES[poses.activity[row]!] ?? "?";
    this.seconds.set(name, (this.seconds.get(name) ?? 0) + dt);
    const reach = this.reachOf(row);
    this.still[row] = went < 1e-4 && reach === this.reach[row] ? this.still[row]! + dt : 0;
    this.reach[row] = reach;
    const off = Math.min(Math.hypot(x - this.x[row]!, z - this.z[row]!), ...this.near[row]!.map((print) => Math.hypot(x - print.x, z - print.z)));
    if (!(this.still[row]! >= STOOD.seconds && !this.standsInHers(row)) && off <= Math.max(WALKED.metres, WALKED.seconds * poses.speed[row]!)) return;
    if (!this.missed.has(name)) this.missed.set(name, new Set());
    this.missed.get(name)!.add(row);
  }

  /** How far (m) from her middle the prints of row `row` may be, as she stands, sits or lies. */
  private reachOf(row: number): number {
    const { lying, surfaceY, feetY } = this.poses;
    if (lying[row] === 1) return STOOD.lying;
    return surfaceY[row]! - feetY[row]! > SEATED ? STOOD.seated : STOOD.metres;
  }

  /** Whether row `row`, who stands, sits or lies still, has pressed the snow where she is. */
  private standsInHers(row: number): boolean {
    const { poses } = this;
    const reach = this.reach[row]!;
    const under = this.near[row]!.filter((print) => Math.hypot(print.x - poses.x[row]!, print.z - poses.z[row]!) <= reach).length;
    return under >= (reach === STOOD.lying ? 1 : STOOD.soles);
  }

  /** The activities at which somebody failed, and how many did. */
  report(): string {
    return [...this.missed].map(([name, rows]) => `${name}: ${rows.size}`).join(", ");
  }
}
