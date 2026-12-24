import * as THREE from "three";
import { clamp, renderGroup, select, sqrt, uniform, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial, RenderPipeline } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";

/** three's ACES run backwards: its two colour matrices inverted, and the constants of the curve between them, `v (v + a) - b` over `v (c v + d) + e`. */
const BEFORE_CURVE = new THREE.Matrix3(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777).invert();
const AFTER_CURVE = new THREE.Matrix3(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602).invert();
const CURVE = { a: 0.0245786, b: 0.000090537, c: 0.983729, d: 0.432951, e: 0.238081 } as const;
/** three's ACES divides the exposure by this. */
const EXPOSURE_UNIT = 0.6;
/** The brightest a channel is shown (243 of 255): the curve is so flat above it that white's inverse, 10.6, drowns whatever MSAA, fog or a see-through surface averages it with. */
const BRIGHTEST = 0.9;

/** What brings an inverted colour to the scene's units in a frame the pipeline tone maps whole; 0 in every other. In the render's own group, so every draw reads it with no refresh. */
const untoneScale = uniform(0).setGroup(renderGroup);

function transformed({ elements: m }: THREE.Matrix3, colour: Node<"vec3">): Node<"vec3"> {
  return vec3(m[0], m[1], m[2]).mul(colour.x).add(vec3(m[3], m[4], m[5]).mul(colour.y)).add(vec3(m[6], m[7], m[8]).mul(colour.z));
}

/** The scene colour the pipeline's tone mapping brings to `shown`, no brighter than `BRIGHTEST`. */
function untonedNode(shown: Node<"vec3">): Node<"vec3"> {
  const curved = transformed(AFTER_CURVE, clamp(shown, 0, BRIGHTEST));
  const square = curved.mul(-CURVE.c).add(1);
  const linear = curved.mul(-CURVE.d).add(CURVE.a);
  const constant = curved.mul(CURVE.e).add(CURVE.b);
  const straight = sqrt(linear.mul(linear).add(square.mul(constant).mul(4))).sub(linear).div(square.mul(2));
  return transformed(BEFORE_CURVE, straight).mul(untoneScale);
}

function uncurved(value: number): number {
  const square = 1 - CURVE.c * value;
  const linear = CURVE.a - CURVE.d * value;
  return (Math.sqrt(linear * linear + 4 * square * (CURVE.b + CURVE.e * value)) - linear) / (2 * square);
}

/** A colour of the scene that a frame has written over, and what it was; none between frames, unless one threw. */
type Overwritten = { colour: THREE.Color | null; readonly own: THREE.Color };
const clearColour: Overwritten = { colour: null, own: new THREE.Color() };
const fogColour: Overwritten = { colour: null, own: new THREE.Color() };

/** `untonedNode` for a colour no fragment computes, written over `colour`. */
function untone(colour: THREE.Color, into: Overwritten): void {
  into.colour = colour;
  into.own.copy(colour);
  colour.r = Math.min(colour.r, BRIGHTEST);
  colour.g = Math.min(colour.g, BRIGHTEST);
  colour.b = Math.min(colour.b, BRIGHTEST);
  colour.applyMatrix3(AFTER_CURVE);
  colour.r = uncurved(colour.r);
  colour.g = uncurved(colour.g);
  colour.b = uncurved(colour.b);
  colour.applyMatrix3(BEFORE_CURVE).multiplyScalar(untoneScale.value);
}

/** Gives `node` the meaning of `toneMapped` off, which three's node materials ignore: its colour is shown as it is on the tiers with no post chain, as WebGL's canvas shows it. */
export function skipToneMapping(node: NodeMaterial): void {
  const stock = node.setupOutput.bind(node);
  node.setupOutput = (builder, output) => {
    const drawn = asNode(output, "vec4").toVar();
    return stock(builder, vec4(select(untoneScale.greaterThan(0), untonedNode(drawn.rgb), drawn.rgb), drawn.a));
  };
}

function putBack(overwritten: Overwritten): void {
  overwritten.colour?.copy(overwritten.own);
  overwritten.colour = null;
}

/** Gives the scene its own colours back and the materials theirs. Before every frame too: one that threw never got to it. */
export function endUntoned(): void {
  putBack(clearColour);
  putBack(fogColour);
  untoneScale.value = 0;
}

/** Draws `scene` by `chain`, which tone maps the whole frame, so that what WebGL's plain tiers show untoned comes out as it is: the clear colour, the fog and every `skipToneMapping` material. */
export function renderUntoned(chain: RenderPipeline, scene: THREE.Scene, exposure: number): void {
  untoneScale.value = EXPOSURE_UNIT / exposure;
  if (scene.background instanceof THREE.Color) untone(scene.background, clearColour);
  if (scene.fog !== null) untone(scene.fog.color, fogColour);
  chain.render();
  endUntoned();
}
