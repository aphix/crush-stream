import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { glslFloat } from "./car-finish.ts";

/** How snow is shaped: 0 flat (a colour alone), 1 by its height (its normal, its shade and what of the ground shows through), 2 with the walls of what is pressed into it hiding its floor near the eye. */
export const SNOW_RELIEF = { value: 0 };

/**
 * What a course says of its roads (whatever is asphalt), as the snow's shaders read it. `lanes`: a grid of streets, one every x and z m with the world's middle midway between two, each with its lanes' middles this far (m) from its own and
 * this wide to either side; x 0: no grid, the wheels' lanes are not known. `worn`: how much of the snow all over a road is packed to slush (0 to 1).
 */
export const SNOW_ROAD = { lanes: { value: new THREE.Vector4() }, worn: { value: 0 } };

/** Snow without relief lies in drifts: two waves of noise (each its features a metre and its share), and the span of them its edge fades over. */
export const SNOW_DRIFTS = { fine: 1.7, fineShare: 0.6, broad: 0.35, broadShare: 0.4, edge: 0.3 } as const;
const DEEP = 0.17;

/**
 * The one height (m) all of the lying snow's look is read from, over the ground it lies on.
 * It falls to `deep` where the drifts are highest, `usual` between them all; under `thin` the ground shows. Pressed, `floor` of it is left between the lugs of a sole or a tyre and none more than `rim` stands up beside.
 */
export const SNOW_HEIGHT = {
  deep: DEEP,
  usual: DEEP * (1 - (1 - SNOW_DRIFTS.edge) / 2),
  thin: 0.012,
  floor: 0.012,
  rim: 0.05,
  /** Its shapes: waves of noise, each so many a metre along its way and across it, by their shares: long swells first. */
  drifts: [
    { way: [0.94, 0.342], rate: [0.085, 0.15], share: 0.41 },
    { way: [0.5, 0.866], rate: [0.31, 0.42], share: 0.36 },
    { way: [-0.71, 0.704], rate: [0.95, 1.2], share: 0.23 },
  ],
  /** The two shorter waves are pushed aside by the swell, up to half as far (m) as this either way along x and z: a lattice they lay straight on would show in rings and corners. */
  bend: [[2.4, -3.1], [-1.9, 1.5]],
  /** Wind ripples: how high (m), and how many a metre along the wind and across it; only where a swell stands into the wind. */
  ripple: { height: 0.009, along: 2.6, across: 0.7, wind: [0.8, 0.6], swells: [0.45, 0.75] },
  /** Grains: how high (m) and how many a metre, coarse and fine, each on its own slant so that no lattice shows, and their share of the colour between hollow and crest: a soft sky shows no slope as small. */
  grain: [
    { height: 0.00026, way: [0.83, 0.558], rate: [21, 27], tone: 0.5 },
    { height: 0.00014, way: [-0.42, 0.9075], rate: [58, 47], tone: 0.45 },
  ],
  /** A wave is gone where a pixel spans this share of it. */
  fade: [0.15, 0.5],
  /**
   * The road: how far wheels lie from their lane's middle (m), how far a track wanders off that, how wide it is, and how much of what lies there is packed to slush in it and on the crown.
   * The slush is `slush` of a full fall high, give or take half of `streaks.rise`, in streaks so many a metre across the lane and along it: at their lowest the road shows. `patches`: those of a road worn all over, their share of that rise, and the least of it that is slush.
   */
  lane: { wheel: 0.76, wander: 0.36, half: 0.44, worn: 0.96, crown: 0.45, slush: 0.18, streaks: { rise: 0.4, across: 7, along: 0.42 }, patches: { way: [0.6, 0.8], rate: [2.1, 2.9], share: 0.22, least: 0.82 } },
} as const;

/** Snow's colour (linear) and roughness; how much of the grain and relief under it it fills; the share of the sky's reflection it takes away. */
export const SNOW_LOOK = { colour: [0.62, 0.66, 0.72], roughness: 0.92, fills: 0.75, dulls: 0.8, /** What a wheel or a foot takes of it. */ trodden: 0.85 } as const;
/** Its colour (linear) by its shapes: light that has gone through snow is blue, so the hollows are, and the crests are warm. */
export const SNOW_TINT = { hollow: [0.51, 0.59, 0.73], crest: [0.71, 0.7, 0.69], /** The share of the drifts' height between them. */ span: [0.3, 0.68] } as const;
/**
 * Grains that catch the light: the size (m) of the cells they lie in (twice as large, and again, where a pixel spans more than `pixels` of one), the share of them that glint from where one stands, how much
 * brighter one is, how fast that changes as the eye moves, and between which distances (m) they are lost.
 */
export const SNOW_GLINT = { cell: 0.007, pixels: 0.6, share: 0.012, gain: 1.9, turn: [23, 11, 17], fade: [4, 16] } as const;
/** What the height does to the light, besides its normal: how dark a pit this deep (m) gets, how dark a slope, packed snow's colour (linear) and roughness, and the colour of the slush in the wheels' lanes, gone where it is as high (m) as `slushUnder`. */
export const SNOW_SHADE = { pit: 0.11, pitDark: 0.5, slopeDark: 0.5, packed: [0.44, 0.5, 0.59], packedRoughness: 0.55, slush: [0.25, 0.255, 0.265], slushUnder: 0.085, /** A soft sky shows little of a gentle slope: the waves lean the normal this many times as far. */ lean: 9, /** How dark the hollows between the drifts get. */ hollowDark: 0.16 } as const;

/** The nearer the eye than `near` (m) the more a print is as deep as it is; past `far` its walls hide nothing. `steps` down from the top of the snow to the ground. */
export const SNOW_PARALLAX = { near: 5, far: 9, steps: 12, lowest: 0.12 } as const;

const { deep, thin, floor, rim, drifts, bend, ripple, grain, fade, lane } = SNOW_HEIGHT;
const f = glslFloat;
const pair = ([x, y]: readonly [number, number]): string => `vec2(${f(x)}, ${f(y)})`;
const linear = (colour: readonly number[]): string => `vec3(${colour.map(f).join(", ")})`;
const within = lane.half * lane.half;

/** `snowLying`, `snowPressedTo`: the height, and `snowColour`. */
export const SNOW_HEIGHT_GLSL = /* glsl */ `
uniform vec4 snowRoad;
uniform float snowRoadWorn;
/** Beside the height, once \`snowLying\` has run: how much of the snow here is slush, how high it lies among its shapes (both 0 to 1); \`snowGlint\`: how much brighter a grain is. */
vec2 snowTone;
float snowGlint;
/** Noise at whole points (0 to 1), by whole numbers: every cell that shares one, and both renderers, read the same. */
vec4 snowHash(vec4 x, vec4 y) {
  uvec4 h = uvec4(ivec4(x)) * 1597334677u ^ uvec4(ivec4(y)) * 3812015801u;
  h = (h ^ (h >> 15)) * 2654435769u;
  return vec4((h ^ (h >> 13)) >> 8) / 16777216.0;
}
/** Noise (0 to 1) of \`rate\` features a metre along \`way\` and across it, and how it climbs along x and z. */
vec3 snowBlown(vec2 at, vec2 way, vec2 rate) {
  vec2 side = vec2(-way.y, way.x);
  vec2 x = vec2(dot(at, way), dot(at, side)) * rate;
  vec2 i = floor(x);
  vec2 t = fract(x);
  vec2 u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  vec4 h = snowHash(i.x + vec4(0.0, 1.0, 0.0, 1.0), i.y + vec4(0.0, 0.0, 1.0, 1.0));
  vec2 near = mix(h.xz, h.yw, u.x);
  vec2 climb = 30.0 * t * t * (1.0 - t) * (1.0 - t) * rate;
  return vec3(mix(near.x, near.y, u.y), way * mix(h.y - h.x, h.w - h.z, u.y) * climb.x + side * (near.y - near.x) * climb.y);
}
/** How much of the snow wheels have packed at \`off\` m from the middle of a street whose lanes' are \`middle\` m off it, and how that climbs. */
vec2 snowWorn(float off, float middle) {
  float side = sign(off);
  float out_ = abs(off);
  float across = abs(out_ - middle) - ${f(lane.wheel)};
  float wheel = max(0.0, 1.0 - across * across / ${f(within)});
  float crown = max(0.0, 1.0 - out_ * out_ / ${f(within)});
  float wheelClimb = wheel > 0.0 ? -4.0 * wheel * across / ${f(within)} * sign(out_ - middle) * side : 0.0;
  float crownClimb = crown > 0.0 ? -4.0 * crown * off / ${f(within)} : 0.0;
  return vec2(${f(lane.worn)} * wheel * wheel + ${f(lane.crown)} * crown * crown, ${f(lane.worn)} * wheelClimb + ${f(lane.crown)} * crownClimb);
}
/** The snow nothing has pressed: its height (m) and its slope along x and z. \`level\`: how much of it lies (0 to 1); \`pixel\`: what a pixel spans of the ground (m). */
vec3 snowLying(vec3 world, float level, float onRoad, float pixel) {
  vec3 swell = snowBlown(world.xz, ${pair(drifts[0].way)}, ${pair(drifts[0].rate)});
  vec3 broad = snowBlown(world.xz + (swell.x - 0.5) * ${pair(bend[0])}, ${pair(drifts[1].way)}, ${pair(drifts[1].rate)});
  vec3 drift = ${f(drifts[0].share)} * swell + ${f(drifts[1].share)} * broad + ${f(drifts[2].share)} * snowBlown(world.xz + (swell.x - 0.5) * ${pair(bend[0])} + (broad.x - 0.5) * ${pair(bend[1])}, ${pair(drifts[2].way)}, ${pair(drifts[2].rate)});
  vec3 lie = vec3(level, 0.0, 0.0) - ${f(1 - SNOW_DRIFTS.edge)} * drift;
  snowTone = vec2(0.0, smoothstep(${f(SNOW_TINT.span[0])}, ${f(SNOW_TINT.span[1])}, 1.0 - drift.x));
  if (onRoad > 0.0) {
    vec2 wornX = vec2(0.0);
    vec2 wornZ = vec2(0.0);
    if (snowRoad.x > 0.0) {
      vec2 off = (fract(world.xz / snowRoad.xy) - 0.5) * snowRoad.xy;
      vec2 on = step(abs(off), vec2(snowRoad.w));
      float wander = (swell.x - 0.5) * ${f(lane.wander)};
      wornX = snowWorn(off.x + wander, snowRoad.z) * on.x;
      wornZ = snowWorn(off.y + wander, snowRoad.z) * on.y;
    }
    float all = snowRoadWorn * mix(${f(lane.patches.least)}, 1.0, smoothstep(0.2, 0.6, broad.x));
    // Where two streets cross, the more worn shows, never their sum.
    snowTone.x = 1.0 - (1.0 - wornX.x) * (1.0 - wornZ.x) * (1.0 - all);
    if (snowTone.x > 0.0) {
      vec3 streak = vec3(0.0);
      if (wornX.x > 0.0) streak += wornX.x * snowBlown(world.xz, vec2(1.0, 0.0), ${pair([lane.streaks.across, lane.streaks.along])});
      if (wornZ.x > 0.0) streak += wornZ.x * snowBlown(world.xz, vec2(0.0, 1.0), ${pair([lane.streaks.across, lane.streaks.along])});
      if (all > 0.0) streak += all * mix(vec3(0.5, 0.0, 0.0), snowBlown(world.xz, ${pair(lane.patches.way)}, ${pair(lane.patches.rate)}), ${f(lane.patches.share)});
      streak = (streak / (wornX.x + wornZ.x + all) - vec3(0.5, 0.0, 0.0)) * ${f(lane.streaks.rise)} * level * (1.0 - smoothstep(${f(fade[0])}, ${f(fade[1])}, pixel * ${f(lane.streaks.across)}));
      vec3 slush = vec3(${f(lane.slush)} * level, 0.0, 0.0) + streak;
      lie = mix(lie, slush, snowTone.x) + vec3(0.0, vec2(wornX.y * (1.0 - wornZ.x), wornZ.y * (1.0 - wornX.x)) * (1.0 - all) * (slush.x - lie.x));
    }
  }
  lie = lie.x > 0.0 ? lie * ${f(deep)} : vec3(0.0);
  float cover = min(1.0, lie.x / ${f(thin)});
  vec3 ripples = snowBlown(world.xz, ${pair(ripple.wind)}, ${pair([ripple.along, ripple.across])}) * ${f(ripple.height)} * smoothstep(${f(ripple.swells[0])}, ${f(ripple.swells[1])}, 1.0 - swell.x) * (1.0 - smoothstep(${f(fade[0])}, ${f(fade[1])}, pixel * ${f(ripple.along)}));
  vec3 grains = vec3(0.0);
${grain.map(({ height, way, rate, tone }) => `  if (pixel < ${f(fade[1] / rate[0])}) {
    vec3 grain = snowBlown(world.xz, ${pair(way)}, ${pair(rate)});
    float kept = 1.0 - smoothstep(${f(fade[0])}, ${f(fade[1])}, pixel * ${f(rate[0])});
    grains += grain * ${f(height)} * kept;
    snowTone.y += (grain.x - 0.5) * ${f(tone)} * kept;
  }`).join("\n")}
  return lie + (ripples + grains) * cover;
}
/** How much brighter the grain at a point is, seen from the camera. */
float snowGlintAt(vec3 world, float pixel) {
  vec3 eye = cameraPosition - world;
  float far = length(eye);
  float near = 1.0 - smoothstep(${f(SNOW_GLINT.fade[0])}, ${f(SNOW_GLINT.fade[1])}, far);
  if (near <= 0.0) return 0.0;
  vec2 cell = world.xz / (${f(SNOW_GLINT.cell)} * exp2(ceil(log2(max(1.0, pixel / ${f(SNOW_GLINT.cell * SNOW_GLINT.pixels)})))));
  vec2 at = floor(cell);
  float turned = fract(snowHash(vec4(at.x), vec4(at.y)).x + dot(eye / far, ${linear(SNOW_GLINT.turn)}));
  return ${f(SNOW_GLINT.gain)} * near * smoothstep(${f(1 - SNOW_GLINT.share)}, 1.0, turned) * (1.0 - smoothstep(0.2, 0.5, length(fract(cell) - 0.5)));
}
/** Its colour, \`packed\` of it pressed. */
vec3 snowColour(float packed) {
  vec3 lying = mix(mix(${linear(SNOW_TINT.hollow)}, ${linear(SNOW_TINT.crest)}, snowTone.y), ${linear(SNOW_SHADE.slush)}, snowTone.x);
  return mix(lying, ${linear(SNOW_SHADE.packed)}, packed) * (1.0 + snowGlint * (1.0 - snowTone.x));
}
/** The height of snow that lay \`lying\` m high where \`tread.x\` of it (0 to 1) is pressed away and \`tread.y\` of a rim is pushed up. */
float snowPressedTo(float lying, vec2 tread) {
  return mix(lying, min(lying, ${f(floor)}), tread.x) + ${f(rim)} * tread.y * (1.0 - tread.x) * min(1.0, lying / ${f(thin)});
}`;


/**
 * `snowSurface`: the snow by that height where `level` of it lies: its slope along x and z, how much of the ground it hides, how much of it is packed; `shade`: how much light its pits, slopes and hollows leave; `snowTone` and `snowGlint` are set beside it.
 * Needs `SNOW_HEIGHT_GLSL`, `snowRelief` and, on a ground that shows tracks (`SNOW_TRACKS`), `snowTread`.
 */
export const SNOW_SURFACE_GLSL = /* glsl */ `
vec4 snowSurface(vec3 world, float level, float onRoad, out float shade) {
  vec2 dx = dFdx(world.xz);
  vec2 dy = dFdy(world.xz);
  float pixel = sqrt(max(dot(dx, dx), dot(dy, dy)));
  vec3 lies = snowLying(world, level, onRoad, pixel);
  snowTone.x *= 1.0 - smoothstep(${f(SNOW_HEIGHT.thin)}, ${f(SNOW_SHADE.slushUnder)}, lies.x);
  float high = lies.x;
  vec2 slope = lies.yz * ${f(SNOW_SHADE.lean)};
  float packed = 0.0;
#ifdef SNOW_TRACKS
  vec2 at = world.xz;
  if (snowRelief > 1.0) {
    vec3 eye = cameraPosition - world;
    float near = 1.0 - smoothstep(${f(SNOW_PARALLAX.near)}, ${f(SNOW_PARALLAX.far)}, length(eye));
    if (near > 0.0 && snowTouched(at)) {
      // Down the eye's own line from the top of the snow to the ground: the first of it that is met hides what is behind.
      float top = lies.x + ${f(SNOW_HEIGHT.rim)};
      vec2 run = eye.xz / max(eye.y, ${f(SNOW_PARALLAX.lowest)} * length(eye)) * near;
      float over = top;
      float under = top - snowPressedTo(lies.x, snowTread(at + run * top, dx, dy));
      for (int i = 1; i <= ${SNOW_PARALLAX.steps}; i++) {
        float z = top * (1.0 - float(i) / ${f(SNOW_PARALLAX.steps)});
        float gap = z - snowPressedTo(lies.x, snowTread(at + run * z, dx, dy));
        if (gap <= 0.0) {
          over = mix(z, over, gap / min(gap - under, -1e-5));
          break;
        }
        over = z;
        under = gap;
      }
      at += run * over;
    }
  }
  vec2 apart = vec2(max(snowTexel, pixel), 0.0);
  vec2 here = snowTread(at, dx, dy);
  high = snowPressedTo(lies.x, here);
  slope = slope * (1.0 - here.x) + (vec2(snowPressedTo(lies.x, snowTread(at + apart.xy, dx, dy)), snowPressedTo(lies.x, snowTread(at + apart.yx, dx, dy))) - high) / apart.x;
  packed = here.x;
#endif
  float steep = 1.0 - inversesqrt(1.0 + dot(slope, slope));
  float pit = 1.0 - ${f(SNOW_SHADE.pitDark)} * smoothstep(0.0, ${f(SNOW_SHADE.pit)}, lies.x - high);
  float hollow = 1.0 - ${f(SNOW_SHADE.hollowDark)} * (1.0 - smoothstep(0.0, ${f(0.75 * SNOW_HEIGHT.deep)}, lies.x));
  snowGlint = snowGlintAt(world, pixel) * (1.0 - 0.7 * packed);
  shade = mix(1.0, pit * (1.0 - ${f(SNOW_SHADE.slopeDark)} * steep) * hollow, step(1e-4, lies.x));
  return vec4(slope, smoothstep(0.0, ${f(SNOW_HEIGHT.thin)}, high), packed);
}`;

/** The ground's color, normal and roughness under it: all come from that one height. */
export const SNOW_RELIEF_FRAGMENT = /* glsl */ `
    float snowShade;
    vec4 snowLies = snowSurface(materialWorld, materialSnowClass == ${MAT.ASPHALT} ? materialLevel / MATERIAL_SNOW[${MAT.ASPHALT}] : materialLevel, materialSnowClass == ${MAT.ASPHALT} ? 1.0 : 0.0, snowShade);
    materialSnowK = snowLies.z;
    vec3 snowNormal = normalize(materialLies - (viewMatrix * vec4(snowLies.x, 0.0, snowLies.y, 0.0)).xyz);
    diffuseColor.rgb = mix(diffuseColor.rgb, snowColour(snowLies.w), materialSnowK) * snowShade;
    roughnessFactor = mix(roughnessFactor, mix(${f(SNOW_LOOK.roughness)}, ${f(SNOW_SHADE.packedRoughness)}, max(snowTone.x, snowLies.w)), materialSnowK);
    metalnessFactor *= 1.0 - materialSnowK;
    normal = normalize(mix(normal, snowNormal, materialSnowK));`;

/** `materialHash`: the hash of a lattice point, 0 to 1. */
export const LATTICE_HASH_GLSL = /* glsl */ `
float materialHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}`;

/** `materialNoise`: that hash between its points, one octave, 0 to 1. */
export const LATTICE_NOISE_GLSL = /* glsl */ `${LATTICE_HASH_GLSL}
float materialNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(materialHash(i), materialHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(materialHash(i + vec3(0.0, 1.0, 0.0)), materialHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(materialHash(i + vec3(0.0, 0.0, 1.0)), materialHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(materialHash(i + vec3(0.0, 1.0, 1.0)), materialHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}`;
