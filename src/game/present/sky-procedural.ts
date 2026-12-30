import { TIME_OF_DAY, type TimeOfDay } from "../match/types.ts";

/** A sky gradient's three stops (sRGB hex), where it reaches the zenith colour (rad) and how high it rises out of the haze (rad). */
export type SkyStops = { horizon: string; mid: string; zenith: string; zenithElevation: number; hazeTop: number };

/** What the procedural sky draws over a gradient: its clouds lit and in their own shade (sRGB hex), the disc's tint (linear RGB) and stars or none. */
export type ProceduralLook = { cloudLit: string; cloudShade: string; discTint: readonly [number, number, number]; stars: boolean };

/** The sun's tint: times `SUN_DISC` it stays under the post tiers' 1.6 bloom threshold. */
const SUN_TINT = [1.0, 0.86, 0.6] as const;
/** The moon's tint, cooler and dimmer than the sun's: starting value, tuned from shots. */
const MOON_TINT = [0.55, 0.6, 0.72] as const;

const NIGHT_LOOK: ProceduralLook = { cloudLit: "#2a3140", cloudShade: "#11151e", discTint: MOON_TINT, stars: true };

/** A race's procedural sky over its strip's stops (`SKY_LOOKS`): starting values, tuned from shots. */
export const PROCEDURAL_LOOKS: Record<TimeOfDay, ProceduralLook> = {
  [TIME_OF_DAY.day]: { cloudLit: "#f7f8fa", cloudShade: "#a9b4c2", discTint: SUN_TINT, stars: false },
  [TIME_OF_DAY.sunset]: { cloudLit: "#ffc9a0", cloudShade: "#7a5a6a", discTint: SUN_TINT, stars: false },
  [TIME_OF_DAY.night]: NIGHT_LOOK,
};

/** The sandbox's sky (no time of day), whose day horizon is the studio hemisphere light's colour so the sky and the lights agree: starting values, tuned from shots. */
export const SANDBOX_SKY: Record<"day" | "night", SkyStops & ProceduralLook> = {
  day: { horizon: "#b7c4d8", mid: "#7ba3cb", zenith: "#2f6299", zenithElevation: 1.0, hazeTop: 0.25, cloudLit: "#f4f6f8", cloudShade: "#9aa6b4", discTint: SUN_TINT, stars: false },
  night: { horizon: "#0b0d14", mid: "#06080f", zenith: "#03040a", zenithElevation: 1.2, hazeTop: 0.25, ...NIGHT_LOOK },
};

/** The disc's angular radius (rad): 6x the real sun's, about the size of the strip's disc. */
export const SUN_RADIUS = 0.03;
/** The disc's brightness over its tint, drawn over the sky under it: under the 1.6 bloom threshold at the post tiers (the dome writes linear into the HDR target). */
export const SUN_DISC = 1.4;
/** The glow round the disc over its tint: starting value, tuned from shots. */
export const SUN_GLOW = 0.35;
/** Cloud-plane units per unit of a view ray's run over its rise: starting value, tuned from shots. */
export const CLOUD_SCALE = 1.3;
/** The clouds' drift (cloud-plane units/s): slow enough to read as weather, not wind. */
export const CLOUD_DRIFT = [0.004, 0.0015] as const;
/** Star cells per unit of direction: about 0.6° each. */
export const STAR_CELLS = 90;
/** The overcast's gray between the clouds' shade (0) and their lit colour (1), and how much of the clouds in it still shows, so it is not one flat gray: tuned from shots. */
export const DECK = { light: 0.3, mottle: 0.3 } as const;
/** A lightning flash's light (linear RGB) in the clouds, and the share of it in clear air: under the 1.6 bloom threshold, tuned from shots. */
export const FLASH = { light: [0.45, 0.5, 0.62], clearAir: 0.35 } as const;

/** The moon's angular radius (rad): 7.5x the real one's, a little over the sun's here. */
export const MOON_RADIUS = 0.034;
/** A race's night hangs a big moon, all but full (its angular radius, rad, and its place in the month): one a driver sees over the trees. */
export const RACE_MOON_RADIUS = 0.13;
export const RACE_MOON_TURN = 0.48;
/** Its map's linear reflectance (about 0.08 in the maria, 0.4 on the highlands) times this: the highlands just under white, a crescent's limb under the 1.6 bloom threshold. */
export const MOON_GAIN = 2;
/** Softens the reflection law at the limb, where a thin crescent would else be a hard ring a pixel wide: tuned from shots. */
export const MOON_LIMB = 0.06;
/** The moonlight's tint (linear RGB) low in the sky and high, and the sines of elevation it changes between: the open world's light stands at 0.21 to 0.58. */
export const MOON_TINTS = { low: [1.0, 0.62, 0.38], high: [1.0, 0.96, 0.9], from: 0.12, to: 0.5 } as const;
/** The light the earth throws on the moon's dark side at new moon (linear RGB): its maria just legible. */
export const EARTHSHINE = [0.08, 0.095, 0.14] as const;
/** The halo hugging a full moon (linear RGB at its middle) and how far it reaches (moon radii); the disc tint's glow lobes are the wide one. */
export const MOON_HALO = { light: [0.12, 0.13, 0.16], reach: 1.1 } as const;
/** The stars a full moon drowns: 1 / e of its effect left this far out (rad), whatever its size. */
export const MOON_DROWNS = 0.34;

const glslVec3 = (channels: readonly [number, number, number]): string => `vec3(${channels.join(", ")})`;

/** The procedural sky's uniforms and `proceduralSky(d, el)`, spliced into the dome's fragment shader before `main` (it reads the gradient's uniforms). */
export const PROCEDURAL_SKY_GLSL = /* glsl */ `
uniform float uProcedural;
uniform float uCover;
uniform vec3 uSunDir;
uniform float uTime;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec3 uDiscTint;
uniform float uStars;
uniform float uOvercast;
uniform float uFlash;
uniform float uMoon;
uniform vec3 uMoonLight;
uniform float uMoonRadius;
uniform sampler2D uMoonMap;
const float SUN_RADIUS = ${SUN_RADIUS};
const float SUN_DISC = ${SUN_DISC};
const float SUN_GLOW = ${SUN_GLOW};
const float CLOUD_SCALE = ${CLOUD_SCALE};
const vec2 CLOUD_DRIFT = vec2(${CLOUD_DRIFT[0]}, ${CLOUD_DRIFT[1]});
const float STAR_CELLS = ${STAR_CELLS.toFixed(1)};
// Hash, value noise and fbm after shader-skills (MIT): integer PCG, the same bits on every GPU.
uint pcgHash(uint v) { v = v * 747796405u + 2891336453u; uint w = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u; return (w >> 22u) ^ w; }
float hash12(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 32768); return float(pcgHash(q.x + pcgHash(q.y)) >> 8u) * (1.0 / 16777216.0); }
float valueNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm4(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * valueNoise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
// Sun disc with limb darkening (Neckel 1996 exponents) after shader-skills sunDisk; AA by fwidth, legal here: the branch is uniform.
vec3 sunDisc(vec3 d, vec3 sunDir, float radius) {
  float ang = acos(clamp(dot(d, sunDir), -1.0, 1.0));
  float px = max(fwidth(ang), 1e-5);
  float edge = 1.0 - smoothstep(radius - px, radius + px, ang);
  float r = clamp(ang / radius, 0.0, 1.0);
  return edge * pow(vec3(sqrt(max(1.0 - r * r, 0.0))), vec3(0.397, 0.503, 0.652));
}
// Lommel-Seeliger, the moon's own law: no darkening toward a full moon's limb. p: the disc's plane, 1 at the limb.
vec3 moonSurface(vec2 p, vec2 across, vec2 down) {
  vec3 n = vec3(p, sqrt(max(1.0 - dot(p, p), 0.0)));
  float mu0 = dot(n, uMoonLight);
  float lit = smoothstep(-0.03, 0.06, mu0) * 2.0 * max(mu0, 0.0) / (max(mu0, 0.0) + n.z + ${MOON_LIMB});
  vec3 tint = mix(${glslVec3(MOON_TINTS.low)}, ${glslVec3(MOON_TINTS.high)}, smoothstep(${MOON_TINTS.from}, ${MOON_TINTS.to}, uSunDir.y));
  vec3 earthshine = ${glslVec3(EARTHSHINE)} * (0.5 - 0.5 * uMoonLight.z);
  return textureGrad(uMoonMap, p * 0.5 + 0.5, across, down).rgb * (lit * ${MOON_GAIN.toFixed(1)} * tint + earthshine);
}
// The moon added to c (the air before it still glows); returns the share of the stars left beside it.
float moonOver(vec3 d, float seen, inout vec3 c) {
  vec3 right = vec3(-uSunDir.z, 0.0, uSunDir.x) / max(length(uSunDir.xz), 0.001);
  vec2 p = vec2(dot(d, right), dot(d, cross(right, uSunDir))) / uMoonRadius;
  float rim = length(p);
  float px = max(fwidth(rim), 0.0001);
  vec2 across = dFdx(p) * 0.5, down = dFdy(p) * 0.5;
  float ahead = step(0.0, dot(d, uSunDir));
  float disc = ahead * (1.0 - smoothstep(1.0 - px, 1.0 + px, rim));
  float full = 0.5 + 0.5 * uMoonLight.z;
  if (disc > 0.0) c += moonSurface(p, across, down) * disc * seen;
  c += ${glslVec3(MOON_HALO.light)} * full * ahead * exp(-rim / ${MOON_HALO.reach}) * (1.0 - disc) * seen;
  return 1.0 - uMoon * max(disc, ahead * full * exp(-rim * uMoonRadius / ${MOON_DROWNS.toFixed(2)}));
}
// Gradient, glow lobes and clouds after shader-skills simpleSky and coastSky (MIT); stars after its per-cell hash star field.
vec3 proceduralSky(vec3 d, float el) {
  vec3 c = mix(mix(horizonColor, midColor, smoothstep(0.0, MID_EL, el)), zenith, smoothstep(MID_EL, zenithEl, el));
  float mu = max(dot(d, uSunDir), 0.0);
  c += uDiscTint * (0.25 * pow(mu, 8.0) + 0.6 * pow(mu, 64.0)) * SUN_GLOW;
  // Clouds: a plane over the eye, fbm in its (x, z); the cover sets the threshold, thick cores shade darker. None under the horizon,
  // where the mask is 0 anyway, so the fbm is skipped there (no derivatives inside: the branch may diverge).
  float cloud = 0.0;
  if (d.y > 0.0) {
    vec2 cp = d.xz / (d.y + 0.08) * CLOUD_SCALE + uTime * CLOUD_DRIFT;
    float n = fbm4(cp);
    float t0 = mix(0.78, 0.38, uCover);
    cloud = smoothstep(t0, t0 + 0.22, n) * smoothstep(0.0, 0.12, d.y);
    vec3 cloudCol = mix(uCloudLit, uCloudShade, smoothstep(t0 + 0.12, t0 + 0.5, n)) + uDiscTint * pow(mu, 8.0) * 0.25;
    if (uOvercast > 0.0) {
      cloudCol = mix(cloudCol, mix(uCloudShade, uCloudLit, ${DECK.light}), uOvercast * (1.0 - ${DECK.mottle} * cloud));
      cloud = max(cloud, uOvercast);
    }
    c = mix(c, cloudCol, cloud);
  }
  if (uMoon < 1.0) c = mix(c, uDiscTint * SUN_DISC, sunDisc(d, uSunDir, SUN_RADIUS) * (1.0 - cloud) * (1.0 - uMoon));
  float starry = 1.0;
  if (uMoon > 0.0) starry = moonOver(d, uMoon * (1.0 - cloud), c);
  if (uStars > 0.0) {
    // One cell in 200 holds a star.
    vec3 cell = floor(d * STAR_CELLS);
    vec3 f = fract(d * STAR_CELLS) - 0.5;
    float r = hash12(cell.xy + cell.z * 131.0);
    float star = step(0.995, r) * (1.0 - smoothstep(0.0, 0.25, length(f))) * (0.6 + 0.4 * sin(uTime * (2.0 + 4.0 * fract(r * 97.0))));
    c += vec3(star) * smoothstep(0.02, 0.2, d.y) * (1.0 - cloud) * starry * uStars;
  }
  if (uFlash > 0.0) c += ${glslVec3(FLASH.light)} * uFlash * mix(${FLASH.clearAir}, 1.0, cloud);
  return c;
}`;
