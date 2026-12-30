import { SURFACE_IDS, type SurfaceId } from "./catalog.ts";
import { activate, C_GRIP, C_NX, C_NY, C_NZ, C_SURF, contactIn, DRY_GRIPS, heightIn, HIT_SIZE, PQ_SIZE, PQ_X, PQ_Y, PQ_Z, staticTop, Surface } from "./surfaces.ts";

/** A surface this far (m) above a body still counts as under it (kerbs, ramp lips, a wreck's dropped hub). */
export const STEP_UP = 1.2;

/**
 * `heightAt` past the fleet disc's rim: no floor, the body falls. Every clamp of the form
 * `clamp(y, floor, floor + k)` or `y < floor + k` must test for it first (`floor + k` stays -Infinity).
 */
export const NO_FLOOR = -Infinity;

/** Radius (m) of the fleet scene's asphalt disc (`WorldStage`'s ground mesh, sandbox marks). */
export const DISC_RADIUS = 48;
/** A body whose lowest point is this far (m) under the fleet disc's top, over no floor, has fallen off its rim. */
const RIM_DROP = 0.01;

/** What anything grips a full glaze of ice, and deep snow, with (dry asphalt: 1). */
const ICE_GRIP = 0.25;
const SNOW_GRIP = 0.35;

const _out = new Float64Array(HIT_SIZE);
const _q = new Float64Array(PQ_SIZE);

/** `contactIn` of `g` at (x, z) asked from y, into `_out` (the point goes in a typed array: no boxed doubles cross the call). */
function ask(g: Ground, x: number, z: number, y: number): void {
  _q[PQ_X] = x;
  _q[PQ_Z] = z;
  _q[PQ_Y] = y;
  contactIn(g, _q, _out);
}

/**
 * The world's ground: a scene's static set of solid surfaces (what `setGround` loads), asked by height, up-normal, grip and
 * surface at a ground point (x, z). Physics, wheels and FX read the active ground through `activeGround()`; a race track swaps
 * in its baked heightfield with `setGround` and restores `FLAT_GROUND` (y = 0 asphalt, grip 1) when it leaves. The fleet scene
 * sets `DISC_GROUND`: that plane ends at the disc's rim.
 *
 * Where roads cross (a bridge over a road) there are two surfaces at one (x, z). Every query takes the asking body's current
 * height `y`: the answer is the highest surface at most its patch's reach above it (`STEP_UP` for a deck or a kerb), so a car
 * under a bridge sees the road and a car on it sees the deck. Omitting `y` answers for the top surface. The four queries are
 * one-line readings of `contactIn` (`world/surfaces.ts`): the one answer every body gets.
 */
export class Ground extends Surface {
  /** The ground ends at a rim (the fleet disc's, with or without its ramps): `fellOffRim` judges a body past it. */
  rimmed = false;
  /** The most anything of it grips with now: 1 in the dry, `ICE_GRIP` under a full glaze, `SNOW_GRIP` under snow. */
  slick = 1;
  /** The glaze and the snow on it (`setFrost`). */
  ice = 0;
  snow = 0;

  /** Whether a roof keeps rain and snow off the ground at (x, z). */
  isUnderRoof(_x: number, _z: number): boolean {
    return false;
  }

  /** It is glazed and snowed over by this much (0 to 1; both 0: dry again, to the bit), the worse of the two: the best grip goes first, and mud under ice is no worse than ice. */
  setFrost(ice: number, snow: number): void {
    this.setSlick(1 - Math.max((1 - ICE_GRIP) * ice, (1 - SNOW_GRIP) * snow));
  }

  /** The most anything of it grips with from now on (`slick`). */
  setSlick(slick: number): void {
    this.slick = slick;
    if (slick === 1) {
      this.grips = DRY_GRIPS;
      return;
    }
    if (this.grips === DRY_GRIPS) this.grips = new Float64Array(DRY_GRIPS.length);
    for (let surface = 0; surface < DRY_GRIPS.length; surface++) this.grips[surface] = Math.min(DRY_GRIPS[surface]!, this.slick);
  }

  /** Surface height (m) at world (x, z); `NO_FLOOR` where nothing is under the body. */
  heightAt(x: number, z: number, y = Infinity): number {
    _q[PQ_X] = x;
    _q[PQ_Z] = z;
    _q[PQ_Y] = y;
    return heightIn(this, _q);
  }

  /** Writes the unit up-normal at (x, z) into `out` and returns it. */
  normalAt<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T, y = Infinity): T {
    ask(this, x, z, y);
    out.x = _out[C_NX]!;
    out.y = _out[C_NY]!;
    out.z = _out[C_NZ]!;
    return out;
  }

  /** Grip multiplier at (x, z): 1 = dry asphalt (today's μ), gravel ≈ 0.6, grass ≈ 0.5, 0 over `NO_FLOOR`. */
  frictionAt(x: number, z: number, y = Infinity): number {
    ask(this, x, z, y);
    return _out[C_GRIP]!;
  }

  /** Index into `SURFACE_IDS` of the surface at (x, z). */
  surfaceIndex(x: number, z: number, y = Infinity): number {
    ask(this, x, z, y);
    return _out[C_SURF]!;
  }

  /** Surface material at (x, z) (`SURFACES` in world/catalog.ts has its grip, speed and colour). */
  surfaceAt(x: number, z: number, y = Infinity): SurfaceId {
    return SURFACE_IDS[this.surfaceIndex(x, z, y)]!;
  }

  /** `surfaceAt` the point of `p` (its x, z, asked from its y): the point is read from the object, so a caller whose frame does not inline this boxes no double. */
  surfaceAtPoint(p: { x: number; y: number; z: number }): SurfaceId {
    _q[PQ_X] = p.x;
    _q[PQ_Z] = p.z;
    _q[PQ_Y] = p.y;
    contactIn(this, _q, _out);
    return SURFACE_IDS[_out[C_SURF]!]!;
  }
}

/** y = 0 asphalt, grip 1, under everything. */
class FlatGround extends Ground {
  constructor() {
    super();
    this.addPlane(0, -1e7, 1e7, -1e7, 1e7, Infinity);
  }
}

/** The fleet scene: `FLAT_GROUND` inside the disc's rim, `NO_FLOOR` (grip 0) past it; a body sunk past `STEP_UP` below its top is beside it. */
class DiscGround extends Ground {
  constructor() {
    super();
    this.addPlane(0, -DISC_RADIUS, DISC_RADIUS, -DISC_RADIUS, DISC_RADIUS, STEP_UP, DISC_RADIUS);
    this.rimmed = true;
  }
}

export const FLAT_GROUND: Ground = new FlatGround();
export const DISC_GROUND: Ground = new DiscGround();

const world: { ground: Ground } = { ground: FLAT_GROUND };
activate(world.ground);

export function activeGround(): Ground {
  return world.ground;
}

/** A plan box grows by this (m) before the ground's bound is read over it: a vertex sits in its box to the rounding of a transform, not past it. */
const PLAN_PAD = 1e-6;

/** The highest the active ground stands (m) over the plan box [xMin, xMax] × [zMin, zMax]: no point of it reads a higher height; `NO_FLOOR` where there is none. */
export function groundTopOver(xMin: number, xMax: number, zMin: number, zMax: number): number {
  return staticTop(activeGround(), xMin - PLAN_PAD, xMax + PLAN_PAD, zMin - PLAN_PAD, zMax + PLAN_PAD);
}

/** `null` restores the flat plane. */
export function setGround(g: Ground | null): void {
  world.ground = g ?? FLAT_GROUND;
  activate(world.ground);
}

/** Whether a point (x, y, z) of a body has fallen off the active ground's rim: 10 mm under its top where there is no floor. Never on a ground without a rim. */
export function fellOffRim(x: number, y: number, z: number): boolean {
  return world.ground.rimmed && y < -RIM_DROP && world.ground.heightAt(x, z) === NO_FLOOR;
}
