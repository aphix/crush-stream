/** The rim's falloff exponent: a thin edge (tuned from shots: 3 washed a lying body's upward face grey under a high eye). */
const RIM_POWER = "5.0";
/** The rim's colour (linear): a warm back light under 1.0 so it never blooms; starting value, tuned from shots. */
const RIM_COLOUR = "vec3(0.85, 0.82, 0.74)";

/** The rim at full night over what the slider asks: enough to tell a figure from a dark house front, tuned from shots. */
const RIM_AT_NIGHT = 0.12;

/** The people's rim light (0 off, 1 full), one uniform object every dummy's and far figure's material shares: the slider's strength and the night's own (`setRimStrength`, `setRimNight`). */
export const RIM_LIGHT = { value: 0 };
const rimParts = { strength: 0, night: 0 };
const mixRim = (): void => void (RIM_LIGHT.value = rimParts.strength + RIM_AT_NIGHT * rimParts.night);

/** The HUD's slider: 0 (off) to 1. */
export function setRimStrength(strength: number): void {
  rimParts.strength = strength;
  mixRim();
}

/** How far into the night the scene is: 0 by day, 1 at full night. */
export function setRimNight(night: number): void {
  rimParts.night = night;
  mixRim();
}

/** Rim after shader-skills' rimLight (MIT): pow(1 - n·v, RIM_POWER); in view space `normal` and `geometryViewDir` are three's own, so it follows the skinned, bumped normal. */
export const RIM_FRAGMENT = /* glsl */ `
// after shader-skills (MIT)
float dollRim = uRim * pow(clamp(1.0 - dot(normal, geometryViewDir), 0.0, 1.0), ${RIM_POWER});
reflectedLight.directSpecular += dollRim * ${RIM_COLOUR};`;
