import * as THREE from "three";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { mulberry32 } from "../world/placements.ts";
import { makeDotTexture } from "./engine-fx.ts";

/** A spout's numbers in `WaterSpray.spouts`: its foot (m), how high its column stands (0 none, 1 full), how long it has run (s), and how many numbers that is. */
export const SPOUT = { x: 0, y: 1, z: 2, flow: 3, age: 4, size: 5 } as const;

/** A full column's height (m), and the share of it that it breathes up and down. */
const COLUMN = { height: 7, breath: 0.06 } as const;
/** How far (m) a full column's head sways. */
const HEAD_SWAY = 0.45;
/** What a spout's quads are, each kind living `life` s over and over: the water going up, the drops falling back, the mist off the head, the splash round the foot. */
const PARTS = [
  { quads: 34, life: 1.2, place: rise },
  { quads: 84, life: 2.4, place: fall },
  { quads: 16, life: 2.6, place: drift },
  { quads: 34, life: 0.55, place: splash },
] as const;
const SPOUT_QUADS = PARTS.reduce((sum, part) => sum + part.quads, 0);
/** A quad's way out of the column turns by this (rad, the golden angle) each life, so no drop repeats itself. */
const TURN = 2.4;
/** A spout's water lies inside a sphere of this radius (m) round the middle of its column. */
const REACH = 5.5;
/** Water's white (linear), before the hour's light. */
const WHITE = [0.86, 0.93, 1] as const;

/** The spout being written: its column's height and where its head has swayed to (m), and its opacity. */
const _spout = new Float64Array(4);
const HEIGHT = 0;
const SWAY_X = 1;
const SWAY_Z = 2;
const FADE = 3;
/** The quad being written: how much of its life it has lived (0 to 1), two draws of its own (0 to 1) and its way round the column (rad). */
const _part = new Float64Array(4);
const LIVED = 0;
const DRAW_A = 1;
const DRAW_B = 2;
const ANGLE = 3;
/** What it comes to: its middle's way out from the column's axis and up from the foot, half its length along each, half its width (m), and its opacity. */
const _quad = new Float64Array(6);
const OUT = 0;
const UP = 1;
const ALONG_OUT = 2;
const ALONG_UP = 3;
const WIDTH = 4;
const ALPHA = 5;
const _one = new THREE.Sphere(new THREE.Vector3(), REACH);

function rise(): void {
  const left = 1 - _part[LIVED]!;
  _quad[OUT] = (0.06 + 0.24 * _part[LIVED]!) * _part[DRAW_A]!;
  _quad[UP] = _spout[HEIGHT]! * (1 - left * left);
  _quad[ALONG_OUT] = 0;
  _quad[ALONG_UP] = 0.35 + 0.5 * left;
  _quad[WIDTH] = 0.5 - 0.28 * left;
  _quad[ALPHA] = 0.55 * Math.min(1, 4 * left);
}

/** The length of a falling drop's streak, as a share of how far out it lands and how high it rises. */
const STREAK = { ofReach: 0.03, ofPeak: 0.05 } as const;

function fall(): void {
  const lived = _part[LIVED]!;
  const peak = _spout[HEIGHT]! * (0.7 + 0.3 * _part[DRAW_B]!);
  const wide = (0.4 + 1.5 * _part[DRAW_A]!) * (_spout[HEIGHT]! / COLUMN.height);
  _quad[OUT] = 0.08 + wide * lived;
  _quad[UP] = peak * 4 * lived * (1 - lived);
  _quad[ALONG_OUT] = STREAK.ofReach * wide;
  _quad[ALONG_UP] = STREAK.ofPeak * peak * (1 - 2 * lived) + (lived < 0.5 ? 0.05 : -0.05);
  _quad[WIDTH] = 0.08 + 0.08 * _part[DRAW_B]!;
  _quad[ALPHA] = 0.75 * Math.min(1, 6 * (1 - lived));
}

function drift(): void {
  const lived = _part[LIVED]!;
  const size = 0.45 + 0.7 * lived;
  _quad[OUT] = 0.2 + 1.2 * lived * (0.5 + _part[DRAW_A]!);
  _quad[UP] = _spout[HEIGHT]! * (0.95 - 0.6 * lived * (0.4 + 0.6 * _part[DRAW_B]!));
  _quad[ALONG_OUT] = 0;
  _quad[ALONG_UP] = size;
  _quad[WIDTH] = size;
  _quad[ALPHA] = 0.8 * lived * (1 - lived);
}

function splash(): void {
  const lived = _part[LIVED]!;
  const foam = _part[DRAW_B]! < 0.3;
  _quad[OUT] = 0.35 + 1.25 * _part[DRAW_A]! + 0.35 * lived;
  _quad[UP] = 4 * lived * (1 - lived) * (0.12 + 0.4 * _part[DRAW_B]!);
  _quad[ALONG_OUT] = 0.03;
  _quad[ALONG_UP] = foam ? 0.12 : 0.06;
  _quad[WIDTH] = foam ? 0.3 : 0.06;
  _quad[ALPHA] = foam ? 0.22 : 0.65;
}

/**
 * Columns of water standing on the ground, up to `spouts.length / SPOUT.size` at once, in one draw. Where every drop is follows from how long its
 * spout has run and nothing else, so nothing is kept or made from frame to frame.
 */
export class WaterSpray {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** `SPOUT.size` numbers a spout; one whose flow is 0 is not drawn. Its owner writes them, then `draw`. */
  readonly spouts: Float64Array;
  private readonly corners: THREE.BufferAttribute;
  private readonly tints: THREE.BufferAttribute;
  /** Four draws (0 to 1) a quad: when its first life began, the way it goes, and two for its kind. */
  private readonly draws: Float32Array;

  constructor(most: number) {
    this.spouts = new Float64Array(most * SPOUT.size);
    const quads = most * SPOUT_QUADS;
    const random = mulberry32(quads);
    this.draws = Float32Array.from({ length: SPOUT_QUADS * 4 }, random);
    // The column's own go up evenly spaced: bunched, they leave gaps in it.
    for (let quad = 0; quad < PARTS[0].quads; quad++) this.draws[quad * 4] = quad / PARTS[0].quads;
    this.corners = new THREE.BufferAttribute(new Float32Array(quads * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.tints = new THREE.BufferAttribute(new Float32Array(quads * 16), 4).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(quads * 8);
    const index = new Uint16Array(quads * 6);
    for (let quad = 0; quad < quads; quad++) {
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], quad * 8);
      index.set([quad * 4, quad * 4 + 1, quad * 4 + 2, quad * 4, quad * 4 + 2, quad * 4 + 3], quad * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.corners);
    geometry.setAttribute("color", this.tints);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setDrawRange(0, 0);
    geometry.boundingSphere = new THREE.Sphere();
    const map = makeDotTexture("rgba(255,255,255,1)", "rgba(255,255,255,0.6)");
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
    this.mesh.visible = false;
    // Hidden it has no bounds, and a warm-up passes over what the camera culls: it is culled only while it runs.
    this.mesh.frustumCulled = false;
  }

  /** Once a frame while a spout runs, for the eye whose world matrix is `eye`: `share` (0 to 1) of the drops, mist and splash (0: no water at all), lit by `shade` (1 by day). */
  draw(eye: ArrayLike<number>, share: number, shade: number): void {
    const { spouts } = this;
    const { geometry } = this.mesh;
    const bounds = geometry.boundingSphere!.makeEmpty();
    let quads = 0;
    for (let at = 0; share > 0 && at < spouts.length; at += SPOUT.size) {
      const flow = spouts[at + SPOUT.flow]!;
      if (flow <= 0) continue;
      const age = spouts[at + SPOUT.age]!;
      _spout[HEIGHT] = COLUMN.height * flow * (1 + COLUMN.breath * Math.sin(2.3 * age + at));
      _spout[SWAY_X] = HEAD_SWAY * flow * Math.sin(1.1 * age + at);
      _spout[SWAY_Z] = HEAD_SWAY * flow * Math.cos(0.83 * age + at);
      _spout[FADE] = Math.min(1, 4 * flow);
      quads = this.fill(at, quads, eye, share);
      _one.center.set(spouts[at + SPOUT.x]!, spouts[at + SPOUT.y]! + COLUMN.height / 2, spouts[at + SPOUT.z]!);
      bounds.union(_one);
    }
    this.mesh.visible = quads > 0;
    this.mesh.frustumCulled = quads > 0;
    if (quads === 0) return;
    this.mesh.material.color.setRGB(WHITE[0] * shade, WHITE[1] * shade, WHITE[2] * shade);
    geometry.setDrawRange(0, quads * 6);
    uploadRange(this.corners, 0, quads * 12);
    uploadRange(this.tints, 0, quads * 16);
  }

  /** The quads of the spout at `at` from number `quads` on; the number after its last. */
  private fill(at: number, quads: number, eye: ArrayLike<number>, share: number): number {
    const { draws } = this;
    const age = this.spouts[at + SPOUT.age]!;
    let next = quads;
    let first = 0;
    for (let p = 0; p < PARTS.length; p++) {
      const part = PARTS[p]!;
      // The column itself is whole at every share: a thin one is no column.
      const count = p === 0 ? part.quads : Math.ceil(part.quads * Math.min(1, share));
      for (let quad = first; quad < first + count; quad++) {
        const lives = age / part.life + draws[quad * 4]!;
        const life = Math.floor(lives);
        // Its first life began before the water did.
        if (life < 1 && age < (lives - life) * part.life) continue;
        _part[LIVED] = lives - life;
        _part[DRAW_A] = draws[quad * 4 + 2]!;
        _part[DRAW_B] = draws[quad * 4 + 3]!;
        _part[ANGLE] = 2 * Math.PI * draws[quad * 4 + 1]! + TURN * life;
        part.place();
        this.write(next++, at, eye);
      }
      first += part.quads;
    }
    return next;
  }

  /** Quad `quad` as `_quad` has it, of the spout at `at`, turned about its own length to face the eye. */
  private write(quad: number, at: number, eye: ArrayLike<number>): void {
    const corners = this.corners.array;
    const tints = this.tints.array;
    const cos = Math.cos(_part[ANGLE]!);
    const sin = Math.sin(_part[ANGLE]!);
    const bend = _quad[UP]! / Math.max(_spout[HEIGHT]!, 0.01);
    const x = this.spouts[at + SPOUT.x]! + cos * _quad[OUT]! + _spout[SWAY_X]! * bend * bend;
    const y = this.spouts[at + SPOUT.y]! + _quad[UP]!;
    const z = this.spouts[at + SPOUT.z]! + sin * _quad[OUT]! + _spout[SWAY_Z]! * bend * bend;
    const alongX = cos * _quad[ALONG_OUT]!;
    const alongY = _quad[ALONG_UP]!;
    const alongZ = sin * _quad[ALONG_OUT]!;
    const toX = eye[12]! - x;
    const toY = eye[13]! - y;
    const toZ = eye[14]! - z;
    let sideX = alongY * toZ - alongZ * toY;
    let sideY = alongZ * toX - alongX * toZ;
    let sideZ = alongX * toY - alongY * toX;
    const scale = _quad[WIDTH]! / Math.max(Math.sqrt(sideX * sideX + sideY * sideY + sideZ * sideZ), 1e-6);
    sideX *= scale;
    sideY *= scale;
    sideZ *= scale;
    for (let corner = 0; corner < 4; corner++) {
      const long = corner < 2 ? -1 : 1;
      const wide = corner === 0 || corner === 3 ? -1 : 1;
      const o = (quad * 4 + corner) * 3;
      corners[o] = x + long * alongX + wide * sideX;
      corners[o + 1] = y + long * alongY + wide * sideY;
      corners[o + 2] = z + long * alongZ + wide * sideZ;
      const c = (quad * 4 + corner) * 4;
      tints[c] = 1;
      tints[c + 1] = 1;
      tints[c + 2] = 1;
      tints[c + 3] = _quad[ALPHA]! * _spout[FADE]!;
    }
  }

  /** What the scene's own walk over meshes does not free. */
  dispose(): void {
    this.mesh.material.map?.dispose();
  }
}
