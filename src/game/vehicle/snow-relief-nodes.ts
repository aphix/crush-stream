import { abs, Break, cameraPosition, cameraViewMatrix, dFdx, dFdy, dot, float, floor, Fn, fract, If, inverseSqrt, length, Loop, max, min, mix, normalize, property, sign, smoothstep, sqrt, step, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { latticeHash } from "./node-parts.ts";
import { SNOW_DRIFTS, SNOW_HEIGHT, SNOW_PARALLAX, SNOW_SHADE } from "./snow-relief.ts";

/** The snow's height in node form, function for function that of `snow-relief.ts`: `scripts/snow-draw.test.mjs` draws both and holds them to one picture. */

const { deep, thin, floor: pressedFloor, rim, ripple, grain, fade, lane } = SNOW_HEIGHT;

/** What is pressed into the snow of a ground, by the node material of whoever keeps its tracks. */
export type SnowTracks = {
  /** The share taken (0 to 1) of flat snow, by the wide map alone. */
  trodden: () => Node<"float">;
  /** `snowTread`: what is pressed (x) and pushed up (y) at a point; `dx` and `dy` are a pixel's steps over the ground. */
  tread: (world: Node<"vec2">, dx: Node<"vec2">, dy: Node<"vec2">) => Node<"vec2">;
  /** `snowTouched`: whether the fine map has anything within a few steps. */
  touched: (world: Node<"vec2">) => Node<"bool">;
  /** The fine map's texel (m). */
  texel: Node<"float">;
};

/** Besides the surface `snowSurface` gives: how much light its pits, slopes and hollows leave, once that has run. 1 where none lies. */
export const snowShade = property("float", "snowShade");

const snowWave = Fn(([x]: [Node<"vec3">]) => {
  const i = floor(x).toVar();
  const t = fract(x).toVar();
  const u = t.mul(t).mul(float(3).sub(t.mul(2))).toVar();
  const climb = t.xz.mul(float(1).sub(t.xz)).mul(6);
  const corner = (dx: number, dy: number, dz: number) => latticeHash(i.add(vec3(dx, dy, dz)));
  const low = vec4(corner(0, 0, 0), corner(1, 0, 0), corner(0, 0, 1), corner(1, 0, 1));
  const high = vec4(corner(0, 1, 0), corner(1, 1, 0), corner(0, 1, 1), corner(1, 1, 1));
  const at = mix(low, high, u.y).toVar();
  const near = mix(at.xz, at.yw, u.x).toVar();
  return vec3(mix(near.x, near.y, u.z), mix(at.y.sub(at.x), at.w.sub(at.z), u.z).mul(climb.x), near.y.sub(near.x).mul(climb.y));
});

const snowRipple = Fn(([x]: [Node<"vec2">]) => {
  const i = floor(x).toVar();
  const t = fract(x).toVar();
  const u = t.mul(t).mul(float(3).sub(t.mul(2))).toVar();
  const corner = (dx: number, dy: number) => latticeHash(vec3(i.add(vec2(dx, dy)), 1));
  const at = vec4(corner(0, 0), corner(1, 0), corner(0, 1), latticeHash(vec3(i.add(1), 1))).toVar();
  const near = mix(at.xz, at.yw, u.x).toVar();
  const climb = t.mul(float(1).sub(t)).mul(6);
  return vec3(mix(near.x, near.y, u.y), mix(at.y.sub(at.x), at.w.sub(at.z), u.y).mul(climb.x), near.y.sub(near.x).mul(climb.y));
});

const snowWorn = Fn(([off]: [Node<"float">]) => {
  const out = abs(off).toVar();
  const across = abs(out.sub(lane.middle)).sub(lane.wheel).toVar();
  const within = lane.half * lane.half;
  const wheel = max(0, float(1).sub(across.mul(across).div(within))).toVar();
  const crown = max(0, float(1).sub(out.mul(out).div(within))).toVar();
  const wheelClimb = wheel.mul(across).mul(-4 / within).mul(sign(out.sub(lane.middle))).mul(sign(off));
  const crownClimb = crown.mul(off).mul(-4 / within);
  return vec2(wheel.mul(wheel).mul(lane.worn).add(crown.mul(crown).mul(lane.crown)), wheelClimb.mul(lane.worn).add(crownClimb.mul(lane.crown)));
});

/** `snowLying` of the GLSL: the height (m) of snow nothing has pressed, and its slope along x and z. */
const snowLying = Fn(([world, level, onRoad, pixel]: [Node<"vec3">, Node<"float">, Node<"bool">, Node<"float">]) => {
  const wave = (each: number, share: number) => snowWave(world.mul(each)).mul(vec3(1, each, each)).mul(share);
  const lie = vec3(level, 0, 0).sub(wave(SNOW_DRIFTS.fine, SNOW_DRIFTS.fineShare).add(wave(SNOW_DRIFTS.broad, SNOW_DRIFTS.broadShare)).mul(1 - SNOW_DRIFTS.edge)).toVar();
  If(onRoad, () => {
    const pitch = vec2(...lane.pitch);
    const off = fract(world.xz.div(pitch)).sub(0.5).mul(pitch).toVar();
    const on = step(abs(off), vec2(lane.edge)).mul(level).toVar();
    const wornX = snowWorn(off.x).mul(on.x).toVar();
    const wornZ = snowWorn(off.y).mul(on.y).toVar();
    lie.subAssign(vec3(wornX.x.add(wornZ.x), wornX.y, wornZ.y));
  });
  lie.mulAssign(step(0, lie.x).mul(deep));
  const cover = min(1, lie.x.div(thin)).toVar();
  const kept = (each: number) => float(1).sub(smoothstep(fade[0], fade[1], pixel.mul(each)));
  const [windX, windZ] = ripple.wind;
  const downwind = vec2(world.x.mul(windX).add(world.z.mul(windZ)), world.z.mul(windX).sub(world.x.mul(windZ)));
  const blown = snowRipple(downwind.mul(vec2(ripple.along, ripple.across))).mul(cover).mul(ripple.height).mul(kept(ripple.along)).mul(vec3(1, ripple.along, ripple.across)).toVar();
  const grains = snowRipple(world.xz.mul(grain.each)).mul(cover).mul(grain.height).mul(kept(grain.each)).mul(vec3(1, grain.each, grain.each));
  return lie.add(vec3(blown.x, blown.y.mul(windX).sub(blown.z.mul(windZ)), blown.y.mul(windZ).add(blown.z.mul(windX)))).add(grains);
});

const snowPressedTo = (lying: Node<"float">, tread: Node<"vec2">) =>
  mix(lying, min(lying, pressedFloor), tread.x).add(tread.y.mul(rim).mul(float(1).sub(tread.x)).mul(min(1, lying.div(thin))));

/** Where the eye's line down to `at` first meets the snow, near the eye: a track's wall hides its floor. */
function seenThrough(at: Node<"vec2">, world: Node<"vec3">, lying: Node<"float">, height: (at: Node<"vec2">) => Node<"float">, touched: Node<"bool">): void {
  const eye = cameraPosition.sub(world).toVar();
  const far = length(eye).toVar();
  const near = float(1).sub(smoothstep(SNOW_PARALLAX.near, SNOW_PARALLAX.far, far)).toVar();
  If(near.greaterThan(0).and(touched), () => {
    const top = lying.add(rim).toVar();
    const run = eye.xz.div(max(eye.y, far.mul(SNOW_PARALLAX.lowest))).mul(near).toVar();
    const from = at.toVar();
    const over = top.toVar();
    const under = top.sub(height(from.add(run.mul(top)))).toVar();
    Loop({ start: 1, end: SNOW_PARALLAX.steps, type: "int", condition: "<=" }, ({ i }) => {
      const z = top.mul(float(1).sub(float(i).div(SNOW_PARALLAX.steps))).toVar();
      const gap = z.sub(height(from.add(run.mul(z)))).toVar();
      If(gap.lessThanEqual(0), () => {
        over.assign(mix(z, over, gap.div(min(gap.sub(under), -1e-5))));
        Break();
      });
      over.assign(z);
      under.assign(gap);
    });
    at.assign(from.add(run.mul(over)));
  });
}

/**
 * The snow by its height where it lies and has relief: its slope along x and z, how much of the ground it hides, how much of it is packed; all 0 elsewhere. `snowShade` is set beside it.
 * `level`: how much of it lies here (0 to 1); `relief`: `SNOW_RELIEF`.
 */
export function snowSurface(world: Node<"vec3">, level: Node<"float">, onRoad: Node<"bool">, snow: Node<"float">, relief: Node<"float">, tracks: SnowTracks | undefined): Node<"vec4"> {
  return Fn(() => {
    const surface = vec4(0).toVar();
    snowShade.assign(1);
    // A screen step is asked outside any branch.
    const dx = dFdx(world.xz).toVar();
    const dy = dFdy(world.xz).toVar();
    If(snow.greaterThan(0).and(relief.greaterThan(0)), () => {
      const pixel = sqrt(max(dot(dx, dx), dot(dy, dy))).toVar();
      const lies = snowLying(world, level, onRoad, pixel).toVar();
      const slope = lies.yz.mul(SNOW_SHADE.lean).toVar();
      const high = lies.x.toVar();
      const packed = float(0).toVar();
      if (tracks !== undefined) {
        const at = world.xz.toVar();
        const height = (there: Node<"vec2">) => snowPressedTo(lies.x, tracks.tread(there, dx, dy));
        If(relief.greaterThan(1), () => seenThrough(at, world, lies.x, height, tracks.touched(world.xz)));
        const apart = max(tracks.texel, pixel).toVar();
        const here = tracks.tread(at, dx, dy).toVar();
        high.assign(snowPressedTo(lies.x, here));
        slope.assign(slope.mul(float(1).sub(here.x)).add(vec2(height(at.add(vec2(apart, 0))), height(at.add(vec2(0, apart)))).sub(high).div(apart)));
        packed.assign(here.x);
      }
      const steep = float(1).sub(inverseSqrt(dot(slope, slope).add(1)));
      const pit = float(1).sub(smoothstep(0, SNOW_SHADE.pit, lies.x.sub(high)).mul(SNOW_SHADE.pitDark));
      const hollow = float(1).sub(float(1).sub(smoothstep(0, 0.75 * deep, lies.x)).mul(SNOW_SHADE.hollowDark));
      snowShade.assign(mix(float(1), pit.mul(float(1).sub(steep.mul(SNOW_SHADE.slopeDark))).mul(hollow), step(1e-4, lies.x)));
      surface.assign(vec4(slope, smoothstep(0, thin, high), packed));
    });
    return surface;
  })();
}

/** `normal` (view space) leaned by the snow's slope along x and z. */
export function snowNormal(normal: Node<"vec3">, slope: Node<"vec2">): Node<"vec3"> {
  return normalize(normal.sub(cameraViewMatrix.mul(vec4(slope.x, 0, slope.y, 0)).xyz));
}
