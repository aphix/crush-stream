import * as THREE from "three";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { CM2, columnsOf, rowsOf, scan, type Window } from "./dummy-hair-view.test-util.ts";
import { type Figure, posedOf } from "./dummy-posed.test-util.ts";
import { KINDS_ATTRIBUTE, ROW_TEXELS, TORSO } from "./dummy-rig.ts";

/** What an eye going round a figure sees where hair, a collar or a tie lies over the neck: skin it hides at rest that stands out through it in a pose. */

/** What is looked at, in the torso's own frame (m): the shoulders to over the crown. */
const WINDOW: Window = { half: 0.2, low: 1.36, high: 1.8 };
const CELLS = columnsOf(WINDOW) * rowsOf(WINDOW);
/** The eye stops at this many bearings, evenly round. */
const BEARINGS = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
/** Skin this far (m) in front of the wear it was under is out through it; farther, it is another part passing in front (a jaw over a collar). */
const [OUT_FROM, OUT_TO] = [0.0005, 0.04];
const MM = 1000;

/** `points` carried back into the frame of `figure`'s torso, where it stands at rest. */
export function inTorsoFrame({ mesh, slot }: Figure, points: Float32Array): Float32Array {
  const rows = mesh["rows"];
  const at = (slot * ROW_TEXELS + 2 * TORSO) * 4;
  const back = new THREE.Quaternion(rows[at + 4], rows[at + 5], rows[at + 6], rows[at + 7]).invert();
  const point = new THREE.Vector3();
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    point.set(points[i]! - rows[at]!, points[i + 1]! - rows[at + 1]!, points[i + 2]! - rows[at + 2]!).applyQuaternion(back);
    out[i] = point.x;
    out[i + 1] = point.y;
    out[i + 2] = point.z;
  }
  return out;
}

/** The triangle nearest the eye in each cell from `bearing` (-1: none) and how near it is, of those `take` takes. */
function nearest(points: Float32Array, index: number[], bearing: number, take: (t: number) => boolean): { front: Int32Array; near: Float32Array } {
  const [front, near] = [new Int32Array(CELLS).fill(-1), new Float32Array(CELLS).fill(-Infinity)];
  scan({ points, index }, bearing, WINDOW, (cell, at, t) => {
    if (at > near[cell]! && take(t)) [near[cell], front[cell]] = [at, t];
  });
  return { front, near };
}

/** Every triangle some bearing sees, of those `take` takes. */
function seen(points: Float32Array, index: number[], take: (t: number) => boolean): Set<number> {
  const out = new Set<number>();
  for (const bearing of BEARINGS) for (const t of nearest(points, index, bearing, take).front) if (t >= 0) out.add(t);
  return out;
}

/** One look's wear about the neck and the skin it alone hides at rest: where the triangles of each start in the index of those the look draws. */
export class NeckWear {
  private readonly index: number[] = [];
  private readonly wear: Set<number>;
  private readonly hidden: Set<number>;

  /** The wear of `roles` on `figure`, standing at rest, among the triangles of `body`: the near body's index or the street's. */
  constructor(figure: Figure, body: ArrayLike<number>, roles: readonly number[]) {
    const { position, drawn } = posedOf(figure);
    const { index } = this;
    for (let t = 0; t < body.length; t += 3) if (drawn[body[t]!] === 1 && drawn[body[t + 1]!] === 1 && drawn[body[t + 2]!] === 1) index.push(body[t]!, body[t + 1]!, body[t + 2]!);
    const kinds = figure.mesh.geometry.getAttribute(KINDS_ATTRIBUTE);
    const points = inTorsoFrame(figure, position);
    const isWear = (t: number): boolean => index[t]! >= BODY_VERTICES && roles.includes(kinds.getX(index[t]!));
    const dressed = seen(points, index, () => true);
    const bare = seen(points, index, (t) => !isWear(t));
    this.wear = new Set([...dressed].filter(isWear));
    this.hidden = new Set([...bare].filter((t) => index[t]! < BODY_VERTICES && !dressed.has(t)));
  }

  /** How many triangles of skin it alone hides at rest. */
  get hides(): number {
    return this.hidden.size;
  }

  /** The hidden skin seen out in front of the wear on `figure`, the same look in a pose: the most any one view shows and all eight together (cm²), and the deepest it stands out (mm). */
  skinOut(figure: Figure): { worstCm2: number; allCm2: number; deepestMm: number } {
    const points = inTorsoFrame(figure, posedOf(figure).position);
    const out = { worstCm2: 0, allCm2: 0, deepestMm: 0 };
    for (const bearing of BEARINGS) {
      const all = nearest(points, this.index, bearing, () => true);
      const wear = nearest(points, this.index, bearing, (t) => this.wear.has(t));
      let cells = 0;
      for (let cell = 0; cell < CELLS; cell++) {
        const depth = all.near[cell]! - wear.near[cell]!;
        if (!this.hidden.has(all.front[cell]!) || depth < OUT_FROM || depth > OUT_TO) continue;
        cells++;
        out.deepestMm = Math.max(out.deepestMm, depth * MM);
      }
      out.allCm2 += cells * CM2;
      out.worstCm2 = Math.max(out.worstCm2, cells * CM2);
    }
    return out;
  }
}
