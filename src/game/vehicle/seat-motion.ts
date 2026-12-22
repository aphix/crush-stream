import * as THREE from "three";

/** The frame of a sync whose picture needs no motion: every WebGL frame, and a WebGPU frame drawn without the upscaler. */
export const NO_MOTION = -1;

const MATRIX_FLOATS = 16;

/**
 * Last drawn frame's rows of a `SeatDraw`, for the upscaler's velocity pass. A scene render syncs the draw each time it is entered (the main pass, then the sun's shadow pass inside it), so the rows
 * move on by the drawn frame's number, not by the sync. A seat its row did not hold in the frame before (new, moved to another row, another part, or away for a frame) starts where it stands.
 */
export class SeatMotion {
  /** Last frame's rows, laid out as the draw's own seat texture. */
  readonly texture: THREE.DataTexture;
  private readonly last: Float32Array;
  private readonly now: Float32Array;
  private readonly rowFloats: number;
  /** The rows of `now` the last sync packed: a view made again only when their number changes. */
  private used: Float32Array;
  /** Whether `now` changed since it was last copied: a resting field copies and uploads nothing. */
  private moved = false;
  /** Per row, the world matrix of the seat it holds (the seat's own object, so it tells seats apart). */
  private readonly held: (THREE.Matrix4 | null)[];
  private count = 0;
  private frame = NO_MOTION;

  /** `now`: the draw's seat rows, `rowFloats` floats a seat, filling a texture `width` texels wide. */
  constructor(now: Float32Array, width: number, rowFloats: number) {
    this.now = now;
    this.rowFloats = rowFloats;
    this.last = new Float32Array(now.length);
    this.used = now.subarray(0, 0);
    this.held = new Array<THREE.Matrix4 | null>(Math.floor(now.length / rowFloats)).fill(null);
    this.texture = new THREE.DataTexture(this.last, width, now.length / 4 / width, THREE.RGBAFormat, THREE.FloatType);
    this.texture.needsUpdate = true;
  }

  /** A sync for drawn frame `frame` starts: the first one of a frame keeps the rows as the frame before drew them. */
  begin(frame: number): void {
    if (frame === this.frame) return;
    this.frame = frame;
    if (frame === NO_MOTION) {
      this.held.fill(null, 0, this.count);
      this.count = 0;
      return;
    }
    if (!this.moved) return;
    this.moved = false;
    this.last.set(this.used);
    this.texture.needsUpdate = true;
  }

  /** Row `row` of `now` holds the seat of `matrix` this sync; `otherPart`: it draws another part than the row did. */
  hold(row: number, matrix: THREE.Matrix4, otherPart: boolean): void {
    if (this.frame === NO_MOTION || (!otherPart && this.held[row] === matrix)) return;
    this.held[row] = matrix;
    const at = row * this.rowFloats;
    for (let k = 0; k < MATRIX_FLOATS; k++) this.last[at + k] = this.now[at + k]!;
    this.texture.needsUpdate = true;
  }

  /** The sync packed `count` seats; `changed`: it wrote a row. */
  end(count: number, changed: boolean): void {
    if (this.frame === NO_MOTION) return;
    if (changed) this.moved = true;
    if (count < this.count) this.held.fill(null, count, this.count);
    this.count = count;
    if (this.used.length !== count * this.rowFloats) this.used = this.now.subarray(0, count * this.rowFloats);
  }
}
