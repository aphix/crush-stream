import * as THREE from "three";
import { abs, Break, cameraPosition, cameraViewMatrix, ceil, dFdx, dFdy, dot, exp2, float, floor, Fn, fract, If, int, inverseSqrt, length, log2, Loop, max, min, mix, normalize, property, sign, smoothstep, sqrt, step, uint, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { once } from "../kernel/scalar.ts";
import { SNOW_DRIFTS, SNOW_GLINT, SNOW_HEIGHT, SNOW_PARALLAX, SNOW_ROAD, SNOW_SHADE, SNOW_TINT } from "./snow-relief.ts";

/** The snow's height in node form, function for function that of `snow-relief.ts`: `scripts/snow-draw.test.mjs` draws both and holds them to one picture. */

const { deep, thin, floor: pressedFloor, rim, drifts, bend, ripple, grain, fade, lane } = SNOW_HEIGHT;
const within = lane.half * lane.half;

/** What the course says of its roads (`SNOW_ROAD`). */
const road = once(() => {
  const lanes = uniform(new THREE.Vector4());
  const worn = uniform(0);
  worn.onFrameUpdate(() => {
    lanes.value.copy(SNOW_ROAD.lanes.value);
    worn.value = SNOW_ROAD.worn.value;
  });
  return { lanes, worn };
});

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
/** `snowTone` and `snowGlint` of the GLSL: how much of the snow is slush and how high it lies among its shapes, and how much brighter a grain is, once `snowSurface` has run. */
export const snowTone = property("vec2", "snowTone");
export const snowGlint = property("float", "snowGlint");

/** `snowHash` of the GLSL, for one point. */
const snowHash = Fn(([x, y]: [Node<"float">, Node<"float">]) => {
  const mixed = uint(int(x)).mul(uint(1597334677)).bitXor(uint(int(y)).mul(uint(3812015801))).toVar();
  const h = mixed.bitXor(mixed.shiftRight(uint(15))).mul(uint(2654435769)).toVar();
  return float(h.bitXor(h.shiftRight(uint(13))).shiftRight(uint(8))).div(16777216);
});

const snowBlown = Fn(([at, way, rate]: [Node<"vec2">, Node<"vec2">, Node<"vec2">]) => {
  const side = vec2(way.y.negate(), way.x).toVar();
  const x = vec2(dot(at, way), dot(at, side)).mul(rate).toVar();
  const i = floor(x).toVar();
  const t = fract(x).toVar();
  const u = t.mul(t).mul(t).mul(t.mul(t.mul(6).sub(15)).add(10)).toVar();
  const h = vec4(snowHash(i.x, i.y), snowHash(i.x.add(1), i.y), snowHash(i.x, i.y.add(1)), snowHash(i.x.add(1), i.y.add(1))).toVar();
  const near = mix(h.xz, h.yw, u.x).toVar();
  const left = float(1).sub(t);
  const climb = t.mul(t).mul(left).mul(left).mul(30).mul(rate).toVar();
  const slope = way.mul(mix(h.y.sub(h.x), h.w.sub(h.z), u.y).mul(climb.x)).add(side.mul(near.y.sub(near.x).mul(climb.y)));
  return vec3(mix(near.x, near.y, u.y), slope);
});

const snowWorn = Fn(([off, middle]: [Node<"float">, Node<"float">]) => {
  const out = abs(off).toVar();
  const across = abs(out.sub(middle)).sub(lane.wheel).toVar();
  const wheel = max(0, float(1).sub(across.mul(across).div(within))).toVar();
  const crown = max(0, float(1).sub(out.mul(out).div(within))).toVar();
  const wheelClimb = wheel.mul(across).mul(-4 / within).mul(sign(out.sub(middle))).mul(sign(off));
  const crownClimb = crown.mul(off).mul(-4 / within);
  return vec2(wheel.mul(wheel).mul(lane.worn).add(crown.mul(crown).mul(lane.crown)), wheelClimb.mul(lane.worn).add(crownClimb.mul(lane.crown)));
});

/** `snowLying` of the GLSL: the height (m) of snow nothing has pressed, and its slope along x and z. */
const snowLying = Fn(([world, level, onRoad, pixel]: [Node<"vec3">, Node<"float">, Node<"bool">, Node<"float">]) => {
  const blown = ({ way, rate }: { way: readonly [number, number]; rate: readonly [number, number] }, at: Node<"vec2"> = world.xz) => snowBlown(at, vec2(...way), vec2(...rate));
  const kept = (each: number) => float(1).sub(smoothstep(fade[0], fade[1], pixel.mul(each)));
  const swell = blown(drifts[0]).toVar();
  const bent = world.xz.add(vec2(...bend[0]).mul(swell.x.sub(0.5))).toVar();
  const broad = blown(drifts[1], bent).toVar();
  const drift = swell.mul(drifts[0].share).add(broad.mul(drifts[1].share)).add(blown(drifts[2], bent.add(vec2(...bend[1]).mul(broad.x.sub(0.5)))).mul(drifts[2].share)).toVar();
  const lie = vec3(level, 0, 0).sub(drift.mul(1 - SNOW_DRIFTS.edge)).toVar();
  snowTone.assign(vec2(0, smoothstep(SNOW_TINT.span[0], SNOW_TINT.span[1], float(1).sub(drift.x))));
  If(onRoad, () => {
    const { lanes, worn } = road();
    const wornX = vec2(0).toVar();
    const wornZ = vec2(0).toVar();
    If(lanes.x.greaterThan(0), () => {
      const off = fract(world.xz.div(lanes.xy)).sub(0.5).mul(lanes.xy).toVar();
      const on = step(abs(off), vec2(lanes.w)).toVar();
      const wander = swell.x.sub(0.5).mul(lane.wander).toVar();
      wornX.assign(snowWorn(off.x.add(wander), lanes.z).mul(on.x));
      wornZ.assign(snowWorn(off.y.add(wander), lanes.z).mul(on.y));
    });
    const all = worn.mul(mix(float(lane.patches.least), float(1), smoothstep(0.2, 0.6, broad.x))).toVar();
    const left = (of: Node<"float">) => float(1).sub(of);
    snowTone.x.assign(left(left(wornX.x).mul(left(wornZ.x)).mul(left(all))));
    If(snowTone.x.greaterThan(0), () => {
      const { rise, across, along } = lane.streaks;
      const streak = vec3(0).toVar();
      const lay = (weight: Node<"float">, way: readonly [number, number], rate: readonly [number, number]) => If(weight.greaterThan(0), () => void streak.addAssign(blown({ way, rate }).mul(weight)));
      lay(wornX.x, [1, 0], [across, along]);
      lay(wornZ.x, [0, 1], [across, along]);
      If(all.greaterThan(0), () => void streak.addAssign(mix(vec3(0.5, 0, 0), blown(lane.patches), lane.patches.share).mul(all)));
      const slush = streak.div(wornX.x.add(wornZ.x).add(all)).sub(vec3(0.5, 0, 0)).mul(rise).mul(level).mul(kept(across)).add(vec3(level.mul(lane.slush), 0, 0)).toVar();
      const climb = vec2(wornX.y.mul(left(wornZ.x)), wornZ.y.mul(left(wornX.x))).mul(left(all));
      lie.assign(mix(lie, slush, snowTone.x).add(vec3(0, climb.mul(slush.x.sub(lie.x)))));
    });
  });
  lie.mulAssign(step(0, lie.x).mul(deep));
  const cover = min(1, lie.x.div(thin));
  const ripples = blown({ way: ripple.wind, rate: [ripple.along, ripple.across] }).mul(ripple.height).mul(smoothstep(ripple.swells[0], ripple.swells[1], float(1).sub(swell.x))).mul(kept(ripple.along));
  const grains = vec3(0).toVar();
  for (const { height, way, rate, tone } of grain) {
    If(pixel.lessThan(fade[1] / rate[0]), () => {
      const one = blown({ way, rate }).toVar();
      const share = kept(rate[0]).toVar();
      grains.addAssign(one.mul(height).mul(share));
      snowTone.y.addAssign(one.x.sub(0.5).mul(tone).mul(share));
    });
  }
  return lie.add(ripples.add(grains).mul(cover));
});

/** `snowGlintAt` of the GLSL. */
const snowGlintAt = Fn(([world, pixel]: [Node<"vec3">, Node<"float">]) => {
  const eye = cameraPosition.sub(world).toVar();
  const far = length(eye).toVar();
  const near = float(1).sub(smoothstep(SNOW_GLINT.fade[0], SNOW_GLINT.fade[1], far)).toVar();
  const glint = float(0).toVar();
  If(near.greaterThan(0), () => {
    const cell = world.xz.div(exp2(ceil(log2(max(1, pixel.div(SNOW_GLINT.cell * SNOW_GLINT.pixels))))).mul(SNOW_GLINT.cell)).toVar();
    const at = floor(cell).toVar();
    const turned = fract(snowHash(at.x, at.y).add(dot(eye.div(far), vec3(...SNOW_GLINT.turn))));
    glint.assign(near.mul(SNOW_GLINT.gain).mul(smoothstep(1 - SNOW_GLINT.share, 1, turned)).mul(float(1).sub(smoothstep(0.2, 0.5, length(fract(cell).sub(0.5))))));
  });
  return glint;
});

/** `snowColour` of the GLSL. */
export function snowColour(packed: Node<"float">): Node<"vec3"> {
  const lying = mix(mix(vec3(...SNOW_TINT.hollow), vec3(...SNOW_TINT.crest), snowTone.y), vec3(...SNOW_SHADE.slush), snowTone.x);
  return mix(lying, vec3(...SNOW_SHADE.packed), packed).mul(snowGlint.mul(float(1).sub(snowTone.x)).add(1));
}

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
 * The snow by its height where it lies and has relief: its slope along x and z, how much of the ground it hides, how much of it is packed; all 0 elsewhere. `snowShade` and `snowTone` are set beside it.
 * `level`: how much of it lies here (0 to 1); `relief`: `SNOW_RELIEF`.
 */
export function snowSurface(world: Node<"vec3">, level: Node<"float">, onRoad: Node<"bool">, snow: Node<"float">, relief: Node<"float">, tracks: SnowTracks | undefined): Node<"vec4"> {
  return Fn(() => {
    const surface = vec4(0).toVar();
    snowShade.assign(1);
    snowTone.assign(vec2(0));
    snowGlint.assign(0);
    // A screen step is asked outside any branch.
    const dx = dFdx(world.xz).toVar();
    const dy = dFdy(world.xz).toVar();
    If(snow.greaterThan(0).and(relief.greaterThan(0)), () => {
      const pixel = sqrt(max(dot(dx, dx), dot(dy, dy))).toVar();
      const lies = snowLying(world, level, onRoad, pixel).toVar();
      snowTone.x.mulAssign(float(1).sub(smoothstep(thin, SNOW_SHADE.slushUnder, lies.x)));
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
      snowGlint.assign(snowGlintAt(world, pixel).mul(float(1).sub(packed.mul(0.7))));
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
