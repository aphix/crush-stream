import * as THREE from "three";
import { abs, attribute, cos, float, instanceColor, length, max, positionGeometry, positionLocal, positionPrevious, select, sin, step, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { asNode, carLookOf, geometryVec3, type Rgb, type Scalar, vertexFloat } from "../vehicle/car-look-stack.ts";
import { ANIMAL_ACCENT, ANIMAL_COAT, ANIMAL_NODE_PATCH, ANIMAL_POSE, ANIMAL_RIG, animalShapeOf, LEG_SWING, LIE_FRONT_FOLD, LIE_HIND_FOLD, NOSE_COLOUR, PART, ROLE, SIT_HIND_FOLD } from "./animal-figure.ts";
import { FIGURE_ATTRIBUTE, FIGURE_ROLE } from "./civilian-art-constants.ts";
import { CIVILIAN_FIGURE_NODE_PATCH, FIGURE_DARK_LINEAR, HEAD_PIVOT_ABOVE, STILL_SWING } from "./civilian-figure.ts";
import { provideDummyNodes } from "./dummy-nodes.ts";
import { provideMarkNodes } from "./marks-nodes.ts";
import { PURSE_DEPTH_NODE_PATCH, PURSE_INSTANCE_SHAPE_ATTRIBUTE, PURSE_NODE_PATCH, PURSE_SHADOW, PURSE_SHAPE_ATTRIBUTE } from "./ragdoll-purse.ts";

/**
 * The WebGPU graphs of the figures' patches: the far civilians' limb swing and role colours, the cats' and dogs' pose, the purses' shape pick; with the dummies' skinning (`dummy-nodes.ts`) and the skid-mark map (`marks-nodes.ts`).
 * Each adds layers to its node material's stack (`carLookOf`), which run before the instance matrix is applied, as the GLSL's `begin_vertex` splice does.
 */

const FLAT = THREE.InterpolationSamplingType.FLAT;

/** `v` nodded by the pitch, then turned by the yaw: `turn` is (cos yaw, sin yaw, cos pitch, sin pitch). */
function turnFigureHead(v: Rgb, turn: Node<"vec4">): Rgb {
  const nodded = vec3(v.x, v.y.mul(turn.z).sub(v.z.mul(turn.w)), v.y.mul(turn.w).add(v.z.mul(turn.z)));
  return asNode(vec3(nodded.x.mul(turn.x).add(nodded.z.mul(turn.y)), nodded.y, nodded.z.mul(turn.x).sub(nodded.x.mul(turn.y))), "vec3");
}

/** The limb's swing about its pivot height, then the head's turn about the neck. */
function swungFigure(point: Rgb, pivot: Scalar, neck: Rgb | null, swing: Node<"vec2">, turn: Node<"vec4">): Rgb {
  const fromPivot = point.y.sub(pivot);
  const swung = vec3(point.x, pivot.add(fromPivot.mul(swing.x)).sub(point.z.mul(swing.y)), point.z.mul(swing.x).add(fromPivot.mul(swing.y)));
  return neck === null ? turnFigureHead(asNode(swung, "vec3"), turn) : turnFigureHead(asNode(swung.sub(neck), "vec3"), turn).add(neck);
}

/** The far figure: each limb swung about its pivot by the instance's walk phase, the head turned about the neck, and each vertex coloured by its role from the instance's shirt, trousers and skin. */
function civilianNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const rig = attribute(FIGURE_ATTRIBUTE.RIG, "vec3");
  const gait = attribute(FIGURE_ATTRIBUTE.GAIT, "vec4");
  const angle = rig.y.mul(gait.y).mul(sin(gait.x));
  const swing = vec2(cos(angle), sin(angle));
  const head = step(HEAD_PIVOT_ABOVE, rig.z).mul(float(1).sub(step(STILL_SWING, abs(rig.y))));
  const turn = vec4(cos(gait.z.mul(head)), sin(gait.z.mul(head)), cos(gait.w.mul(head)), sin(gait.w.mul(head)));
  const neck = vec3(0, rig.z.mul(head), 0);
  const posed = swungFigure(positionGeometry, rig.z, neck, asNode(swing, "vec2"), asNode(turn, "vec4"));
  // The previous position is the posed one: the velocity pass sees the camera's motion alone on a far figure.
  look.add(look.positions, rank, () => {
    positionPrevious.assign(posed);
    return posed;
  });
  look.add(look.normalLocals, rank, (normal) => swungFigure(normal, float(0), null, asNode(swing, "vec2"), asNode(turn, "vec4")));
  const role = varying(rig.x).setInterpolation(FLAT);
  const dark = vec3(FIGURE_DARK_LINEAR[0]!, FIGURE_DARK_LINEAR[1]!, FIGURE_DARK_LINEAR[2]!);
  const own = select(role.lessThan(FIGURE_ROLE.SKIN + 0.5), geometryVec3(FIGURE_ATTRIBUTE.SKIN), select(role.lessThan(FIGURE_ROLE.SHIRT + 0.5), instanceColor, select(role.lessThan(FIGURE_ROLE.TROUSERS + 0.5), geometryVec3(FIGURE_ATTRIBUTE.TROUSERS), dark)));
  look.add(look.colours, rank, (colour) => colour.mul(own));
}

/** `yz` turned by `angle` about `pivot` in the y-z plane. */
function turnAboutX(yz: Node<"vec2">, angle: Scalar, pivot: Node<"vec2">): Node<"vec2"> {
  const d = yz.sub(pivot);
  return asNode(pivot.add(vec2(d.x.mul(cos(angle)).sub(d.y.mul(sin(angle))), d.x.mul(sin(angle)).add(d.y.mul(cos(angle))))), "vec2");
}

/** A cat or dog: each leg swung and folded, the body sat up or laid down by the instance's pose, the colour by role from its coat and accent. */
function animalNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  // Both species share this shader (their build differs by a uniform), so the shape is read for the material being drawn.
  const shape = uniform(new THREE.Vector4());
  shape.onObjectUpdate(({ material }) => {
    const held = material === null ? undefined : animalShapeOf(material);
    if (held !== undefined) shape.value.copy(held);
  });
  const rig = attribute(ANIMAL_RIG, "vec4");
  const pose = attribute(ANIMAL_POSE, "vec4");
  const part = rig.x;
  const rest = max(pose.z, pose.w);
  const near = (id: number): Node<"bool"> => abs(part.sub(id)).lessThan(0.5);
  const diagonal = select(near(PART.frontLeft).or(near(PART.hindRight)), float(1), float(-1));
  const front = step(part, PART.frontRight + 0.5);
  const swung = diagonal.mul(pose.y).mul(LEG_SWING).mul(sin(pose.x)).mul(float(1).sub(rest));
  const folded = front.mul(pose.w).mul(LIE_FRONT_FOLD).add(float(1).sub(front).mul(pose.z.mul(SIT_HIND_FOLD).add(pose.w.mul(LIE_HIND_FOLD))));
  const leg = asNode(step(PART.frontLeft - 0.5, part).mul(swung.add(folded)), "float");
  const body = asNode(select(near(PART.frontLeft).or(near(PART.frontRight)), float(0), pose.z.negate().mul(shape.x)), "float");
  const zero = asNode(vec2(0), "vec2");
  look.add(look.normalLocals, rank, (normal) => {
    const yz = turnAboutX(turnAboutX(asNode(normal.yz, "vec2"), leg, zero), body, zero);
    return vec3(normal.x, yz.x, yz.y);
  });
  look.add(look.positions, rank, (position) => {
    const yz = turnAboutX(turnAboutX(asNode(position.yz, "vec2"), leg, asNode(rig.zw, "vec2")), body, asNode(shape.zw, "vec2"));
    return vec3(position.x, yz.x.sub(pose.w.mul(shape.y)), yz.y);
  });
  const nose = new THREE.Color(NOSE_COLOUR);
  const role = varying(rig.y).setInterpolation(FLAT);
  const own = select(role.lessThan(ROLE.coat + 0.5), geometryVec3(ANIMAL_COAT), select(role.lessThan(ROLE.accent + 0.5), geometryVec3(ANIMAL_ACCENT), vec3(nose.r, nose.g, nose.b)));
  look.add(look.colours, rank, (colour) => colour.mul(own));
}

/** Whether a vertex is of another shape than the one its slot draws. */
function wrongShape(): Node<"bool"> {
  return abs(vertexFloat(PURSE_SHAPE_ATTRIBUTE).sub(vertexFloat(PURSE_INSTANCE_SHAPE_ATTRIBUTE))).greaterThan(0.5);
}

/** The purses' one draw holds every shape for every slot: a piece of another shape collapses to a point. */
function purseNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  look.add(look.positions, look.beginPatch(), (position) => select(wrongShape(), vec3(0), position));
}

/** The same collapse for a pass that applies no instance matrix after it (the shadow pass), read off the position the instance matrix has already moved. */
function purseShadowPosition(): Node<"vec3"> {
  return asNode(select(wrongShape(), vec3(0), positionLocal), "vec3");
}

/** Gives the figures' patches (the dummies, far civilians, animals, purses, and the mark map and its stamps) their node graphs; called when the WebGPU path boots. */
export function provideFigureNodes(): void {
  provideDummyNodes();
  provideMarkNodes();
  CIVILIAN_FIGURE_NODE_PATCH.provide(civilianNodes);
  ANIMAL_NODE_PATCH.provide(animalNodes);
  PURSE_NODE_PATCH.provide(purseNodes);
  PURSE_DEPTH_NODE_PATCH.provide((node) => {
    node.positionNode = purseShadowPosition();
  });
  PURSE_SHADOW.provide(purseShadowPosition);
}
