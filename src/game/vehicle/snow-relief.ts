import { LAYOUT } from "../world/openworld/openworld-constants.ts";
import { openWorldGeometry } from "../world/openworld/openworld-layout.ts";
import { MAT } from "../kernel/material-ids.ts";
import { glslFloat } from "./car-finish.ts";

/** How snow is shaped: 0 flat (a colour alone), 1 by its height (its normal, its shade and what of the ground shows through), 2 with the walls of what is pressed into it hiding its floor near the eye. */
export const SNOW_RELIEF = { value: 0 };

/** Snow lies in drifts: two waves of noise (each its features a metre and its share), and the span of them its edge fades over. */
export const SNOW_DRIFTS = { fine: 1.7, fineShare: 0.6, broad: 0.35, broadShare: 0.4, edge: 0.3 } as const;
const DEEP = 0.17;

const { pitchX, pitchZ, travelLane, carriageway } = openWorldGeometry(LAYOUT);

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
  /** Wind ripples: how high (m), and how many a metre along the wind and across it. */
  ripple: { height: 0.016, along: 3.1, across: 1.25, wind: [0.8, 0.6] },
  /** Grains: how high (m) and how many a metre. */
  grain: { height: 0.0009, each: 46 },
  /** A wave is gone where a pixel spans this share of it. */
  fade: [0.15, 0.5],
  /** The road: how far wheels lie from their lane's middle (m), how wide a worn track is, and how much of a full fall is gone there and on the crown: the drifts between stay, so the road shows in patches. */
  lane: { pitch: [pitchX, pitchZ], middle: travelLane / 2, wheel: 0.76, half: 0.4, worn: 0.62, crown: 0.3, edge: carriageway / 2 },
} as const;

/** Snow's colour (linear) and roughness; how much of the grain and relief under it it fills; the share of the sky's reflection it takes away. */
export const SNOW_LOOK = { colour: [0.62, 0.66, 0.72], roughness: 0.92, fills: 0.75, dulls: 0.6, /** What a wheel or a foot takes of it. */ trodden: 0.85 } as const;
/** What the height does to the light, besides its normal: how dark a pit this deep (m) gets, how dark a slope, and packed snow's colour (linear) and roughness. */
export const SNOW_SHADE = { pit: 0.11, pitDark: 0.5, slopeDark: 0.55, packed: [0.44, 0.5, 0.59], packedRoughness: 0.55, /** A soft sky shows little of a gentle slope: the waves lean the normal this many times as far. */ lean: 8, /** How dark the hollows between the drifts get. */ hollowDark: 0.16 } as const;

/** The nearer the eye than `near` (m) the more a print is as deep as it is; past `far` its walls hide nothing. `steps` down from the top of the snow to the ground. */
export const SNOW_PARALLAX = { near: 5, far: 9, steps: 12, lowest: 0.12 } as const;

const { deep, thin, floor, rim, ripple, grain, fade, lane } = SNOW_HEIGHT;
const f = glslFloat;

/** `snowLying`, `snowPressedTo`: the height; needs `materialHash`. */
export const SNOW_HEIGHT_GLSL = /* glsl */ `
/** \`materialNoise\` and how it climbs along x and z. */
vec3 snowWave(vec3 x) {
  vec3 i = floor(x);
  vec3 t = fract(x);
  vec3 u = t * t * (3.0 - 2.0 * t);
  vec2 climb = 6.0 * t.xz * (1.0 - t.xz);
  vec4 low = vec4(materialHash(i), materialHash(i + vec3(1.0, 0.0, 0.0)), materialHash(i + vec3(0.0, 0.0, 1.0)), materialHash(i + vec3(1.0, 0.0, 1.0)));
  vec4 high = vec4(materialHash(i + vec3(0.0, 1.0, 0.0)), materialHash(i + vec3(1.0, 1.0, 0.0)), materialHash(i + vec3(0.0, 1.0, 1.0)), materialHash(i + vec3(1.0)));
  vec4 at = mix(low, high, u.y);
  vec2 near = mix(at.xz, at.yw, u.x);
  return vec3(mix(near.x, near.y, u.z), mix(at.y - at.x, at.w - at.z, u.z) * climb.x, (near.y - near.x) * climb.y);
}
vec3 snowRipple(vec2 x) {
  vec2 i = floor(x);
  vec2 t = fract(x);
  vec2 u = t * t * (3.0 - 2.0 * t);
  vec4 at = vec4(materialHash(vec3(i, 1.0)), materialHash(vec3(i + vec2(1.0, 0.0), 1.0)), materialHash(vec3(i + vec2(0.0, 1.0), 1.0)), materialHash(vec3(i + 1.0, 1.0)));
  vec2 near = mix(at.xz, at.yw, u.x);
  vec2 climb = 6.0 * t * (1.0 - t);
  return vec3(mix(near.x, near.y, u.y), mix(at.y - at.x, at.w - at.z, u.y) * climb.x, (near.y - near.x) * climb.y);
}
/** What wheels take of a full fall at \`off\` m from a street's middle, and how that climbs. */
vec2 snowWorn(float off) {
  float side = sign(off);
  float out_ = abs(off);
  float across = abs(out_ - ${f(lane.middle)}) - ${f(lane.wheel)};
  float wheel = max(0.0, 1.0 - across * across / ${f(lane.half * lane.half)});
  float crown = max(0.0, 1.0 - out_ * out_ / ${f(lane.half * lane.half)});
  float wheelClimb = wheel > 0.0 ? -4.0 * wheel * across / ${f(lane.half * lane.half)} * sign(out_ - ${f(lane.middle)}) * side : 0.0;
  float crownClimb = crown > 0.0 ? -4.0 * crown * off / ${f(lane.half * lane.half)} : 0.0;
  return vec2(${f(lane.worn)} * wheel * wheel + ${f(lane.crown)} * crown * crown, ${f(lane.worn)} * wheelClimb + ${f(lane.crown)} * crownClimb);
}
/** The snow nothing has pressed: its height (m) and its slope along x and z. \`level\`: how much of it lies (0 to 1); \`pixel\`: what a pixel spans of the ground (m). */
vec3 snowLying(vec3 world, float level, float onRoad, float pixel) {
  vec3 fine = snowWave(world * ${f(SNOW_DRIFTS.fine)});
  vec3 broad = snowWave(world * ${f(SNOW_DRIFTS.broad)});
  vec3 lie = vec3(level, 0.0, 0.0) - ${f(1 - SNOW_DRIFTS.edge)} * (${f(SNOW_DRIFTS.fineShare)} * fine * vec3(1.0, vec2(${f(SNOW_DRIFTS.fine)})) + ${f(SNOW_DRIFTS.broadShare)} * broad * vec3(1.0, vec2(${f(SNOW_DRIFTS.broad)})));
  if (onRoad > 0.0) {
    vec2 off = (fract(world.xz / vec2(${f(lane.pitch[0])}, ${f(lane.pitch[1])})) - 0.5) * vec2(${f(lane.pitch[0])}, ${f(lane.pitch[1])});
    vec2 on = step(abs(off), vec2(${f(lane.edge)})) * level;
    vec2 wornX = snowWorn(off.x) * on.x;
    vec2 wornZ = snowWorn(off.y) * on.y;
    lie -= vec3(wornX.x + wornZ.x, wornX.y, wornZ.y);
  }
  lie = lie.x > 0.0 ? lie * ${f(deep)} : vec3(0.0);
  float cover = min(1.0, lie.x / ${f(thin)});
  vec2 wind = vec2(${f(ripple.wind[0])}, ${f(ripple.wind[1])});
  vec2 rate = vec2(${f(ripple.along)}, ${f(ripple.across)});
  vec3 blown = snowRipple(vec2(dot(world.xz, wind), dot(world.xz, vec2(-wind.y, wind.x))) * rate) * cover * ${f(ripple.height)} * (1.0 - smoothstep(${f(fade[0])}, ${f(fade[1])}, pixel * rate.x));
  blown.yz *= rate;
  vec3 grains = snowRipple(world.xz * ${f(grain.each)}) * cover * ${f(grain.height)} * (1.0 - smoothstep(${f(fade[0])}, ${f(fade[1])}, pixel * ${f(grain.each)}));
  return lie + vec3(blown.x, blown.y * wind.x - blown.z * wind.y, blown.y * wind.y + blown.z * wind.x) + vec3(grains.x, grains.yz * ${f(grain.each)});
}
/** The height of snow that lay \`lying\` m high where \`tread.x\` of it (0 to 1) is pressed away and \`tread.y\` of a rim is pushed up. */
float snowPressedTo(float lying, vec2 tread) {
  return mix(lying, min(lying, ${f(floor)}), tread.x) + ${f(rim)} * tread.y * (1.0 - tread.x) * min(1.0, lying / ${f(thin)});
}`;


/**
 * `snowSurface`: the snow by that height where `level` of it lies: its slope along x and z, how much of the ground it hides, how much of it is packed; `shade`: how much light its pits, slopes and hollows leave.
 * Needs `SNOW_HEIGHT_GLSL`, `snowRelief` and, on a ground that shows tracks (`SNOW_TRACKS`), `snowTread`.
 */
export const SNOW_SURFACE_GLSL = /* glsl */ `
vec4 snowSurface(vec3 world, float level, float onRoad, out float shade) {
  vec2 dx = dFdx(world.xz);
  vec2 dy = dFdy(world.xz);
  float pixel = sqrt(max(dot(dx, dx), dot(dy, dy)));
  vec3 lies = snowLying(world, level, onRoad, pixel);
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
  shade = mix(1.0, pit * (1.0 - ${f(SNOW_SHADE.slopeDark)} * steep) * hollow, step(1e-4, lies.x));
  return vec4(slope, smoothstep(0.0, ${f(SNOW_HEIGHT.thin)}, high), packed);
}`;

const linear = (colour: readonly number[]): string => `vec3(${colour.map(f).join(", ")})`;

/** The ground's color, normal and roughness under it: all come from that one height. */
export const SNOW_RELIEF_FRAGMENT = /* glsl */ `
    float snowShade;
    vec4 snowLies = snowSurface(materialWorld, materialSnowClass == ${MAT.ASPHALT} ? materialLevel / MATERIAL_SNOW[${MAT.ASPHALT}] : materialLevel, materialSnowClass == ${MAT.ASPHALT} ? 1.0 : 0.0, snowShade);
    materialSnowK = snowLies.z;
    vec3 snowNormal = normalize(nonPerturbedNormal - (viewMatrix * vec4(snowLies.x, 0.0, snowLies.y, 0.0)).xyz);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(${linear(SNOW_LOOK.colour)}, ${linear(SNOW_SHADE.packed)}, snowLies.w), materialSnowK) * snowShade;
    roughnessFactor = mix(roughnessFactor, mix(${f(SNOW_LOOK.roughness)}, ${f(SNOW_SHADE.packedRoughness)}, snowLies.w), materialSnowK);
    metalnessFactor *= 1.0 - materialSnowK;
    normal = normalize(mix(normal, snowNormal, materialSnowK));`;

/** `materialHash`: the hash of a lattice point, 0 to 1. */
export const LATTICE_HASH_GLSL = /* glsl */ `
float materialHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}`;
