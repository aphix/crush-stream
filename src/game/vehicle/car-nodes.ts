import * as THREE from "three";
import { texture, uniform, vec4, abs, acos, clamp, clearcoat, clearcoatNormalView, clearcoatRoughness, cos, dFdx, dFdy, diffuseColor, dot, exp, faceDirection, float, floor, fract, length, materialOpacity, max, min, mix, normalGeometry, normalize, normalView, positionGeometry, positionViewDirection, pow, pow2, roughness, select, sign, sin, smoothstep, sqrt, step, varying, vec2, vec3 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { TAKES_SCRATCH } from "../kernel/material-ids.ts";
import { SPATTER_ROUGHNESS } from "./bare-metal.ts";
import { CANDY_FILM, CANDY_STRENGTH, CANDY_TIER } from "./car-candy.ts";
import { CABIN_TONE, CAP_NODE_PATCH, CRACK_LINE, FITTINGS_NODE_PATCH, GLASS_INSIDE, GLASS_NODE_PATCH, LAMP_FITTINGS, LINING_COLOR, MATTE_GLASS_ROUGHNESS, PAINT_COLOR_TONE, PAINT_ROUGHNESS_TONE, PRIMER_NODE_PATCH, PRIVACY_OPACITY, PRIVACY_SHADE, SMEAR_ATTRIBUTE, SMEAR_TONE, SPEC_AA_KAPPA, SPEC_AA_SIGMA2, TRIM_BLACK, TRIM_CHROME, TRIM_FINISH, TYRE_ATTRIBUTE, TYRE_LOAD_ATTRIBUTE, WHEEL_NODE_PATCH } from "./car-materials.ts";
import type { Tone } from "./car-tones.ts";
import { type CarLook, carLookOf, followed, geometryFloat, geometryVec2, normalBeforeLayers, type Rgb, type Scalar, vertexFloat, vertexVec4 } from "./car-look-stack.ts";
import { FITTED_OVER, FITTING_ATTRIBUTE, FITTING_TONE, GLASS_ATTRIBUTE, PRIMER_ATTRIBUTE, PRIMER_MATERIAL, RAISED_ATTRIBUTE, WHOLLY_DARK } from "./constants.ts";
import { MATERIAL_STRENGTH } from "./material-class.ts";
import { STREET } from "./street-node.ts";

/**
 * The WebGPU graphs of the car materials' patches (`car-materials.ts`): each adds layers to its node material's stack (`car-look-stack.ts`)
 * that compute what its GLSL computes. The figures `bare-metal.ts` and `car-candy.ts` keep to themselves are held here, and `car-nodes.test.ts` holds each against that GLSL.
 */

/** The riveted bare steel a torn panel shows (`BARE_METAL_FRAGMENT.pars`): panel cell (m), seam half width, the rivet rows' inset, pitch and radius, the steel (linear) and its finish, the share an inner panel keeps, a wheel well's colour. */
const BARE = {
  cell: [0.24, 0.16],
  seam: 0.005,
  rivetInset: 0.014,
  rivetPitch: 0.04,
  rivetRadius: 0.0055,
  steel: [0.2, 0.205, 0.215],
  steelRoughness: 0.55,
  steelMetalness: 0.75,
  innerShade: 0.25,
  wellDark: 0.012,
} as const;

/** What a scratch, a dent and a spatter turn the paint to (`BARE_METAL_FRAGMENT`'s wear part), and where around a primer code a fragment still takes scratches. */
const WORN = {
  abraded: [0.78, 0.78, 0.76],
  abradedLift: 0.7,
  primer: [0.52, 0.52, 0.5],
  primerRoughness: 0.85,
  steel: [0.62, 0.63, 0.65],
  fade: 0.3,
  gone: 0.6,
  foldTint: [0.03, 0.03, 0.032],
  foldDark: 0.6,
  dentRoughness: 0.6,
  dentCoatRoughness: 0.35,
} as const;

/** The candy paint (`car-candy.ts`): the strength the slider and the materials strength can ask for at most, the colour deepening, the base finish it moves to, and the thin film in the clear coat's reflection. */
const CANDY = {
  max: 1.5,
  saturationGain: 0.35,
  depthExponent: 0.3,
  roughnessShare: 0.45,
  metalnessTarget: 0.08,
  coatRoughnessTarget: 0.07,
  filmCycles: 1.2,
  filmFaceOn: 0.3,
  filmDeep: 0.8,
  filmBright: 1.5,
  filmStrength: 0.4,
  upFrom: 0.5,
  upTo: 0.95,
  upSaturation: 0.3,
} as const;

/** The soft shoulder on a car's final radiance (`HIGHLIGHT_CAP`): untouched up to the knee, rolling off to the knee plus the shoulder. */
const HIGHLIGHT = { knee: 0.7, shoulder: 0.4 } as const;

/** A car environment share (`CAR_MATERIAL_ENV_GLSL`): a rough dielectric keeps the floor of it, a metal all. */
const CAR_ENV = { roughFrom: 0.45, roughTo: 0.92, floor: 0.25, metalFrom: 0.3, metalTo: 0.7 } as const;

/** The primer codes where each black or cabin trim reads (`GLOSS_BLACK`): over the paint's own smoothsteps of the vertex's negated `primer`. */
const BLACKS = { glossOn: [0.3, 0.6], glossOff: [1.3, 1.6], matteOn: [1.0, 1.25], cabinOn: [1.3, 1.6], liningOn: [2.3, 2.7], innerOn: [1.2, 1.8], bareOn: [0.3, 0.6], wellOn: [2.2, 2.8] } as const;

type Triple = readonly [number, number, number];

function triple(values: Triple): Rgb {
  return vec3(values[0], values[1], values[2]);
}

function toneOf(hex: number): Rgb {
  const colour = new THREE.Color(hex);
  return vec3(colour.r, colour.g, colour.b);
}

const luma = (colour: Rgb): Scalar => dot(colour, vec3(0.2126, 0.7152, 0.0722));

/** `materialSpecular` of the GLSL: a share of 1 stays 1, a cut deepens or fades with the materials strength. */
function specularShare(share: Scalar): Scalar {
  return max(float(1).add(share.sub(1).mul(followed(MATERIAL_STRENGTH))), 0);
}

// --- capHighlights ------------------------------------------------------------------------------------------------------

function highlightShoulder(rgb: Rgb): Rgb {
  const peak = max(rgb.r, max(rgb.g, rgb.b));
  const rolled = float(HIGHLIGHT.knee).add(float(HIGHLIGHT.shoulder).mul(float(1).sub(exp(float(HIGHLIGHT.knee).sub(peak).div(HIGHLIGHT.shoulder)))));
  return select(peak.greaterThan(HIGHLIGHT.knee), rgb.mul(rolled.div(peak)), rgb);
}

/** Tokuyoshi and Kaplanyan's kernel on alpha = roughness squared (`SPECULAR_AA`): the perturbation's own screen-space variance widens the lobe. */
function widenedRoughness(current: Scalar, normal: Rgb, bend: Rgb, variance: Scalar): Scalar {
  const rest = normal.sub(normalBeforeLayers()).sub(bend);
  const alpha = pow2(current);
  const widen = min(dot(dFdx(rest), dFdx(rest)).add(dot(dFdy(rest), dFdy(rest))).add(variance).mul(SPEC_AA_SIGMA2 * 2), SPEC_AA_KAPPA);
  return min(sqrt(sqrt(pow2(alpha).add(widen))), 1);
}

function environmentShare(look: CarLook): Scalar {
  const rough = mix(float(1), float(CAR_ENV.floor), smoothstep(CAR_ENV.roughFrom, CAR_ENV.roughTo, look.roughnessFactor));
  return mix(rough, float(1), smoothstep(CAR_ENV.metalFrom, CAR_ENV.metalTo, look.metalnessFactor));
}

function capNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  look.add(look.outputs, rank, highlightShoulder);
  look.add(look.materials, rank, () => {
    const detail = look.shared.detail?.() ?? null;
    const zero = vec3(0);
    roughness.assign(widenedRoughness(roughness, normalView, detail?.bend ?? zero, detail?.variance ?? float(0)));
    if (look.coated) clearcoatRoughness.assign(widenedRoughness(clearcoatRoughness, clearcoatNormalView, detail?.coatBend ?? zero, detail?.variance ?? float(0)));
  });
  look.add(look.lightsEnds, rank, (builder) => {
    builder.context.reflectedLight.indirectSpecular.mulAssign(specularShare(environmentShare(look)));
  });
}

// --- withPrimer ----------------------------------------------------------------------------------------------------------

const SCRATCH_CODES = PRIMER_MATERIAL.filter(([, id]) => TAKES_SCRATCH.has(id)).map(([code]) => code);

function rivets(along: Scalar, across: Scalar): Scalar {
  const offset = fract(along.div(BARE.rivetPitch)).sub(0.5).mul(BARE.rivetPitch);
  return float(1).sub(smoothstep(BARE.rivetRadius * 0.6, BARE.rivetRadius, length(vec2(offset, across.sub(BARE.rivetInset)))));
}

/** `bareMetal(p, n)` of the GLSL: riveted sheet steel at object-space point `p` with object normal `n`, planes picked by the normal's largest axis. */
function bareMetal(point: Rgb, objectNormal: Rgb): Rgb {
  const m = abs(objectNormal);
  const uv = select(m.x.greaterThan(m.y).and(m.x.greaterThan(m.z)), point.zy, select(m.y.greaterThan(m.z), point.xz, point.xy));
  const cell = vec2(BARE.cell[0], BARE.cell[1]);
  const id = floor(uv.div(cell));
  const local = uv.div(cell).sub(id).mul(cell);
  const edge = min(local, cell.sub(local));
  const seam = float(1).sub(smoothstep(BARE.seam * 0.5, BARE.seam, min(edge.x, edge.y)));
  const rivet = max(rivets(uv.x, edge.y), rivets(uv.y, edge.x));
  const tint = float(0.9).add(fract(sin(dot(id, vec2(12.9898, 78.233))).mul(43758.5453)).mul(0.2));
  const steel = triple(BARE.steel).mul(tint);
  return mix(mix(steel, steel.mul(0.35), seam), steel.mul(1.6), rivet);
}

type Wear = { scratch: Rgb; spatter: Node<"vec4">; spatterA: Scalar; dentW: Scalar; creaseW: Scalar; matte: Scalar };

/** What the paint's vertex `primer` and the car's wear say about this fragment: the shares of bare steel, well liner, gloss and matte black, cabin trim and candy, each built once. */
type PrimerWeights = { primer: Scalar; bareBase: Scalar; bareW: Scalar; wellW: Scalar; glossW: Scalar; matteW: Scalar; cabinW: Scalar; candyW: Scalar; wear: Wear | null };

function scratchWeight(primer: Scalar): Scalar {
  return SCRATCH_CODES.reduce<Scalar>((sum, code) => sum.add(float(1).sub(smoothstep(WORN.fade, WORN.gone, abs(primer.sub(code))))), float(0));
}

function wearOf(look: CarLook, primer: Scalar): Wear | null {
  const terms = look.shared.wear?.() ?? null;
  if (terms === null) return null;
  const on = scratchWeight(primer);
  const scratch = terms.lines.mul(on).toVar();
  return { scratch, spatter: terms.spatter, spatterA: terms.spatter.a.mul(on).toVar(), dentW: terms.dent.mul(on).toVar(), creaseW: terms.crease.mul(on).toVar(), matte: max(scratch.x, scratch.y).mul(float(1).sub(scratch.z)).toVar() };
}

function candyAmount(): Scalar {
  return clamp(followed(CANDY_STRENGTH).mul(followed(MATERIAL_STRENGTH)).mul(followed(CANDY_TIER)), 0, CANDY.max);
}

function primerWeights(look: CarLook): PrimerWeights {
  return look.once("primer-weights", () => {
    const tone = geometryFloat(PRIMER_ATTRIBUTE);
    const primer = tone.sub(geometryFloat(RAISED_ATTRIBUTE).mul(float(1).sub(smoothstep(WHOLLY_DARK[0], WHOLLY_DARK[1], tone)))).toVar();
    const bareBase = smoothstep(BLACKS.bareOn[0], BLACKS.bareOn[1], primer);
    const wear = wearOf(look, primer);
    const worn = wear === null ? float(0) : max(max(wear.scratch.x, max(wear.scratch.y, wear.scratch.z)), wear.spatterA);
    const bareW = max(bareBase, worn).toVar();
    const wellW = smoothstep(BLACKS.wellOn[0], BLACKS.wellOn[1], primer).toVar();
    const glossW = smoothstep(BLACKS.glossOn[0], BLACKS.glossOn[1], primer.negate()).sub(smoothstep(BLACKS.glossOff[0], BLACKS.glossOff[1], primer.negate())).toVar();
    const matteW = smoothstep(BLACKS.matteOn[0], BLACKS.matteOn[1], primer.negate()).mul(glossW).toVar();
    const cabinW = smoothstep(BLACKS.cabinOn[0], BLACKS.cabinOn[1], primer.negate()).toVar();
    const candyW = candyAmount().mul(float(1).sub(bareW)).mul(float(1).sub(glossW)).mul(float(1).sub(cabinW)).mul(float(1).sub(wellW)).toVar();
    return { primer, bareBase, bareW, wellW, glossW, matteW, cabinW, candyW, wear };
  });
}

/** The bare steel, the wear, the gloss and cabin blacks and the candy deepening laid over the colour, in the order the GLSL lays them. */
function primerColour(w: PrimerWeights, candy: { colour: Rgb | null }): (colour: Rgb) => Rgb {
  return (start) => {
    let colour = mix(start, bareMetal(positionGeometry, normalGeometry), w.bareBase);
    colour = colour.mul(mix(float(1), float(BARE.innerShade), smoothstep(BLACKS.innerOn[0], BLACKS.innerOn[1], w.primer)));
    colour = mix(colour, vec3(BARE.wellDark), w.wellW);
    if (w.wear !== null) colour = wornColour(colour, w.wear);
    colour = mix(colour, toneOf(TRIM_BLACK), w.glossW);
    colour = mix(colour, mix(toneOf(CABIN_TONE[0]), toneOf(LINING_COLOR), smoothstep(BLACKS.liningOn[0], BLACKS.liningOn[1], w.primer.negate())), w.cabinW);
    candy.colour = candyColour(colour, w).toVar();
    return candy.colour;
  };
}

function wornColour(start: Rgb, wear: Wear): Rgb {
  let colour = mix(start, triple(WORN.foldTint), wear.creaseW.mul(WORN.foldDark));
  colour = mix(colour, triple(WORN.abraded), wear.scratch.x.mul(WORN.abradedLift));
  colour = mix(colour, triple(WORN.primer), wear.scratch.y);
  colour = mix(colour, triple(WORN.steel), wear.scratch.z);
  return mix(colour, wear.spatter.rgb, wear.spatterA);
}

function candyColour(colour: Rgb, w: PrimerWeights): Rgb {
  const up = smoothstep(CANDY.upFrom, CANDY.upTo, abs(normalize(normalGeometry).y));
  const gain = float(1).add(float(CANDY.saturationGain).add(up.mul(CANDY.upSaturation)).mul(w.candyW));
  const deepened = max(mix(vec3(luma(colour)), colour, gain), 0);
  return pow(deepened, vec3(float(1).add(w.candyW.mul(CANDY.depthExponent))));
}

function primerRoughness(w: PrimerWeights): (value: Scalar) => Scalar {
  return (start) => {
    let value = start.mul(PAINT_ROUGHNESS_TONE);
    value = mix(mix(value, float(BARE.steelRoughness), w.bareW), float(1), w.wellW);
    if (w.wear !== null) {
      value = mix(value, float(WORN.dentRoughness), w.wear.dentW);
      value = mix(value, float(WORN.primerRoughness), w.wear.matte);
      value = mix(value, float(SPATTER_ROUGHNESS), w.wear.spatterA);
    }
    value = mix(mix(mix(value, float(TRIM_FINISH.gloss.roughness), w.glossW), float(TRIM_FINISH.plastic.roughness), w.matteW), float(CABIN_TONE[1]), w.cabinW);
    return value.mul(mix(float(1), float(CANDY.roughnessShare), min(w.candyW, 1)));
  };
}

function primerMetalness(w: PrimerWeights): (value: Scalar) => Scalar {
  return (start) => {
    let value = mix(start, float(BARE.steelMetalness), w.bareW).mul(float(1).sub(w.wellW));
    if (w.wear !== null) value = value.mul(float(1).sub(w.wear.matte)).mul(float(1).sub(w.wear.spatterA));
    value = mix(mix(value, float(TRIM_FINISH.gloss.metalness), w.glossW), float(CABIN_TONE[2]), w.cabinW);
    return mix(value, float(CANDY.metalnessTarget), min(w.candyW, 1));
  };
}

/** The clear coat the bare steel, the cabin and matte blacks and the dents take away from, and the candy gives back (`BARE_METAL_FRAGMENT.clearcoat`, `GLOSS_BLACK.clearcoat`, `CANDY_COAT_GLSL`). */
function primerCoat(w: PrimerWeights): void {
  clearcoat.assign(clearcoat.mul(float(1).sub(w.bareW)));
  if (w.wear !== null) clearcoatRoughness.assign(mix(clearcoatRoughness, float(WORN.dentCoatRoughness), w.wear.dentW));
  clearcoat.assign(clearcoat.mul(float(1).sub(w.cabinW)).mul(float(1).sub(w.matteW)));
  clearcoat.assign(mix(clearcoat, float(1), min(w.candyW, 1)));
  clearcoatRoughness.assign(mix(clearcoatRoughness, float(CANDY.coatRoughnessTarget), min(w.candyW, 1)));
}

/** The clear coat's reflection takes a thin film of the paint's own hue, stronger toward grazing (`CANDY_FILM_GLSL`). */
function candyFilm(w: PrimerWeights, colour: Rgb, coat: { direct: Rgb; indirect: Rgb } | null, reflected: { indirectSpecular: Rgb }): void {
  if (coat === null) return;
  const cosine = clamp(dot(normalView, positionViewDirection), 0, 1);
  const family = colour.div(max(max(colour.r, colour.g), max(colour.b, 1e-4)));
  const wave = float(0.5).add(cos(float(6.28318).mul(float(1).sub(cosine)).mul(CANDY.filmCycles)).mul(0.5));
  const hue = family.mul(mix(float(CANDY.filmDeep), float(CANDY.filmBright), wave));
  const share = min(w.candyW, 1).mul(followed(CANDY_FILM)).mul(CANDY.filmStrength).mul(mix(float(CANDY.filmFaceOn), float(1), pow(float(1).sub(cosine), 2)));
  const tint = mix(vec3(1), hue, share);
  coat.direct.mulAssign(tint);
  coat.indirect.mulAssign(tint);
  reflected.indirectSpecular.mulAssign(mix(vec3(1), tint, 0.5));
}

function primerNodes(node: NodeMaterial): void {
  node.envNode = STREET.onCars;
  const look = carLookOf(node);
  const rank = look.beginPatch();
  look.shared.primer = () => {
    const w = primerWeights(look);
    const whole = float(1).sub(w.bareW).mul(float(1).sub(w.wellW)).mul(float(1).sub(w.cabinW));
    return { candyW: w.candyW, creaseW: w.wear?.creaseW ?? float(0), holds: w.wear === null ? whole : whole.mul(float(1).sub(max(w.wear.dentW, w.wear.creaseW))) };
  };
  const candy: { colour: Rgb | null } = { colour: null };
  look.add(look.mapColours, rank, (colour) => colour.mul(vec3(PAINT_COLOR_TONE.r, PAINT_COLOR_TONE.g, PAINT_COLOR_TONE.b)));
  look.add(look.colours, rank, (colour) => primerColour(primerWeights(look), candy)(colour));
  look.add(look.roughnesses, rank, (value) => primerRoughness(primerWeights(look))(value));
  look.add(look.metalnesses, rank, (value) => primerMetalness(primerWeights(look))(value));
  look.add(look.materials, rank, () => {
    if (look.coated) primerCoat(primerWeights(look));
  });
  look.add(look.lightsEnds, rank, (builder, coat) => {
    if (candy.colour !== null) candyFilm(primerWeights(look), candy.colour, coat, builder.context.reflectedLight);
  });
}

// --- makeWheelMaterial --------------------------------------------------------------------------------------------------

/** The loaded tyre's foot in the hub frame (`LOADED_FOOT`): within the patch's half-angle the crown lies on the flat ground, then eases back to round by twice it; the sidewall bulges near the foot. */
function loadedFoot(position: Rgb): Rgb {
  const tyre = vertexFloat(TYRE_ATTRIBUTE);
  const load = vertexVec4(TYRE_LOAD_ATTRIBUTE);
  const yz = position.yz;
  const c = dot(yz, load.xy).div(max(length(yz), 1e-6));
  const angle = acos(clamp(c, -1, 1));
  const patch = acos(float(1).div(load.z.add(1)));
  const crown = select(angle.lessThan(patch), float(1).div(c), float(1).add(load.z.mul(float(1).sub(smoothstep(patch, patch.mul(2), angle)))));
  const squashed = yz.mul(float(1).add(crown.sub(1).mul(tyre)));
  const bulge = sign(position.x).mul(load.w).mul(4).mul(tyre).mul(float(1).sub(tyre)).mul(float(1).sub(smoothstep(0, patch.mul(3), angle)));
  return select(tyre.greaterThan(0).and(load.z.greaterThan(0)), vec3(position.x.add(bulge), squashed.x, squashed.y), position);
}

function wheelNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const smear = varying(vertexFloat(SMEAR_ATTRIBUTE).mul(vertexFloat("blur")));
  look.add(look.positions, rank, loadedFoot);
  look.add(look.colours, rank, (colour) => mix(colour, vec3(SMEAR_TONE.r, SMEAR_TONE.g, SMEAR_TONE.b), smear));
  look.add(look.roughnesses, rank, (value) => mix(value, float(0.5), smear));
  look.add(look.metalnesses, rank, (value) => mix(value, float(0.6), smear));
}

// --- withFittings ---------------------------------------------------------------------------------------------------------

/** `rest`, or at a vertex of a lamp tone what `pick` takes of that lamp's look (`lampPick` of the GLSL). */
function lampPick<T>(fitting: Scalar, rest: T, pick: (isLamp: Node<"bool">, look: Tone, other: T) => T): T {
  return LAMP_FITTINGS.reduce((other, [tone, look]) => pick(abs(fitting.sub(tone)).lessThan(0.5), look, other), rest);
}

function fittingNodes(node: NodeMaterial): void {
  node.envNode = STREET.onCars;
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const fitting = geometryFloat(FITTING_ATTRIBUTE);
  const fitted = fitting.greaterThan(FITTED_OVER);
  const chrome = fitting.greaterThan(FITTING_TONE.chrome - 0.5);
  const { chrome: shine, plastic } = TRIM_FINISH;
  const colourOf = lampPick<Rgb>(fitting, select(chrome, toneOf(TRIM_CHROME), toneOf(TRIM_BLACK)), (isLamp, [hex], other) => select(isLamp, toneOf(hex), other));
  const roughnessOf = lampPick<Scalar>(fitting, select(chrome, float(shine.roughness), float(plastic.roughness)), (isLamp, [, rough], other) => select(isLamp, float(rough), other));
  const metalnessOf = lampPick<Scalar>(fitting, select(chrome, float(shine.metalness), float(plastic.metalness)), (isLamp, [, , metal], other) => select(isLamp, float(metal), other));
  look.add(look.colours, rank, (colour) => select(fitted, colourOf, colour));
  look.add(look.roughnesses, rank, (value) => select(fitted, roughnessOf, value));
  look.add(look.metalnesses, rank, (value) => select(fitted, metalnessOf, value));
  // A lens is smooth: this layer runs after every later patch's and takes their grain and dents off. A mix, not a select: those read screen derivatives, which have no value in a branch a quad's lanes split.
  look.add(look.normals, rank, (normal) => mix(normal, normalBeforeLayers(), step(FITTING_TONE.chrome + 0.5, fitting)));
}

// --- withGlassTone ----------------------------------------------------------------------------------------------------

function glassNodes(node: NodeMaterial, source: THREE.Material): void {
  node.envNode = STREET.onCars;
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const tone = geometryVec2(GLASS_ATTRIBUTE);
  const privacy = min(tone.y, 1);
  const solidOf = (opacity: Scalar): Scalar => max(opacity, privacy.mul(PRIVACY_OPACITY));
  const inside = mix(float(GLASS_INSIDE.clear), float(GLASS_INSIDE.privacy), privacy);
  // `CRACKS_OVER` of the GLSL: three would multiply the map in, so the pane's colour is given without it.
  const cracks = source instanceof THREE.MeshStandardMaterial ? source.map : null;
  const line = cracks === null ? float(0) : texture(cracks).a;
  if (cracks !== null && source instanceof THREE.MeshStandardMaterial) node.colorNode = vec4(uniform(source.color), 1);
  look.add(look.opacities, rank, (opacity) => mix(select(faceDirection.lessThan(0), mix(inside, solidOf(opacity), tone.x), solidOf(opacity)), float(CRACK_LINE.solid), line));
  look.add(look.lightsEnds, rank, (builder) => {
    const gleam = max(float(1), solidOf(materialOpacity).div(diffuseColor.a));
    builder.context.reflectedLight.directSpecular.mulAssign(gleam);
    builder.context.reflectedLight.indirectSpecular.mulAssign(gleam);
  });
  look.add(look.mapColours, rank, (colour) => mix(colour.mul(float(1).sub(max(tone.x, privacy.mul(1 - PRIVACY_SHADE)))), vec3(...CRACK_LINE.colour), line));
  look.add(look.roughnesses, rank, (value) => mix(value, float(MATTE_GLASS_ROUGHNESS), clamp(tone.y.sub(1), 0, 1)));
}

/** Gives the car materials' patches their node graphs; called when the WebGPU path boots. */
export function provideCarMaterialNodes(): void {
  CAP_NODE_PATCH.provide(capNodes);
  PRIMER_NODE_PATCH.provide(primerNodes);
  WHEEL_NODE_PATCH.provide(wheelNodes);
  FITTINGS_NODE_PATCH.provide(fittingNodes);
  GLASS_NODE_PATCH.provide(glassNodes);
}
