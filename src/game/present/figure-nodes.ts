import * as THREE from "three";
import { abs, attribute, cos, float, max, mix, positionGeometry, positionLocal, select, sin, step, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { asNode, carLookOf, geometryVec3, type Rgb, type Scalar, vertexFloat } from "../vehicle/car-look-stack.ts";
import { ANIMAL_ACCENT, ANIMAL_COAT, ANIMAL_GROUND, ANIMAL_LEG_ANGLE, ANIMAL_LEG_STRETCH, ANIMAL_LIFT, ANIMAL_NODE_PATCH, ANIMAL_POSE, ANIMAL_RIG, ANIMAL_TURNS, animalFootOf, animalShapeOf, LIE_FRONT_FOLD, LIE_HIND_FOLD, NOSE_COLOUR, PAW_FORWARD, PAW_HEIGHT, PART, ROLE, SIT_HIND_FOLD } from "./animal-figure.ts";
import { FIGURE_ATTRIBUTE, FIGURE_ROLE } from "./civilian-art-constants.ts";
import { CIVILIAN_FIGURE_NODE_PATCH, FIGURE_DARK_LINEAR, HEAD_PIVOT_ABOVE, STILL_SWING } from "./civilian-figure.ts";
import { provideDummyNodes, rimLit } from "./dummy-nodes.ts";
import { provideMarkNodes } from "./marks-nodes.ts";
import { roomLit } from "./room-people-nodes.ts";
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

/** The far figure: each limb swung about its pivot by the instance's walk phase, the head turned about the neck, each vertex coloured by its role from the instance's shirt, trousers and skin, and the people's rim. */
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
  look.add(look.positions, rank, () => posed);
  look.add(look.normalLocals, rank, (normal) => swungFigure(normal, float(0), null, asNode(swing, "vec2"), asNode(turn, "vec4")));
  const role = varying(rig.x).setInterpolation(FLAT);
  const dark = vec3(FIGURE_DARK_LINEAR[0]!, FIGURE_DARK_LINEAR[1]!, FIGURE_DARK_LINEAR[2]!);
  const skin = attribute(FIGURE_ATTRIBUTE.SKIN, "vec4");
  const worn = (name: string): Rgb => asNode(varying(attribute(name, "vec3")), "vec3");
  const own = select(role.lessThan(FIGURE_ROLE.SKIN + 0.5), asNode(varying(skin.xyz), "vec3"), select(role.lessThan(FIGURE_ROLE.SHIRT + 0.5), worn(FIGURE_ATTRIBUTE.SHIRT), select(role.lessThan(FIGURE_ROLE.TROUSERS + 0.5), worn(FIGURE_ATTRIBUTE.TROUSERS), dark)));
  look.add(look.colours, rank, (colour) => colour.mul(own));
  look.add(look.lightsEnds, rank, (builder) => builder.context.reflectedLight.directSpecular.addAssign(rimLit()));
  look.add(look.outputs, rank, (rgb) => roomLit(rgb, asNode(varying(skin.w).setInterpolation(FLAT), "float")));
}

/** `v` turned by `angle` about `pivot` in its plane (`animalTurn`). */
function turned(v: Node<"vec2">, angle: Scalar, pivot: Node<"vec2">): Node<"vec2"> {
  const d = v.sub(pivot);
  return asNode(pivot.add(vec2(d.x.mul(cos(angle)).sub(d.y.mul(sin(angle))), d.x.mul(sin(angle)).add(d.y.mul(cos(angle))))), "vec2");
}

/** A cat or dog: its head nodded, its head and tail turned at their roots, each leg swung and folded, the body sat up or laid down by the instance's pose, the colour by role from its coat and accent. */
function animalNodes(node: NodeMaterial): void {
  const look = carLookOf(node);
  const rank = look.beginPatch();
  // Both species share this shader (their build differs by a uniform), so the shape is read for the material being drawn.
  const shape = uniform(new THREE.Vector4());
  shape.onObjectUpdate(({ material }) => {
    const held = material === null ? undefined : animalShapeOf(material);
    if (held !== undefined) shape.value.copy(held);
  });
  const foot = uniform(new THREE.Vector4());
  foot.onObjectUpdate(({ material }) => {
    const held = material === null ? undefined : animalFootOf(material);
    if (held !== undefined) foot.value.copy(held);
  });
  const rig = attribute(ANIMAL_RIG, "vec4");
  const pose = attribute(ANIMAL_POSE, "vec4");
  const lift = attribute(ANIMAL_LIFT, "vec2");
  const turns = attribute(ANIMAL_TURNS, "vec3");
  const part = rig.x;
  // animalByLeg: the instance's four per-leg values, the one for this vertex's leg.
  const byLeg = (name: string): Node<"float"> => {
    const v = attribute(name, "vec4");
    return asNode(select(part.lessThan(3.5), v.x, select(part.lessThan(4.5), v.y, select(part.lessThan(5.5), v.z, v.w))), "float");
  };
  const rest = max(pose.z, pose.w);
  const near = (id: number): Node<"bool"> => abs(part.sub(id)).lessThan(0.5);
  const isHead = near(PART.head);
  const yaw = asNode(select(isHead, turns.x, select(near(PART.tail), turns.y, float(0))), "float");
  const nod = asNode(select(isHead, turns.z, float(0)), "float");
  const root = asNode(vec2(0, select(isHead, foot.y, foot.y.negate())), "vec2");
  const front = step(part, PART.frontRight + 0.5);
  const isLeg = step(PART.frontLeft - 0.5, part);
  const folded = front.mul(pose.w).mul(LIE_FRONT_FOLD).add(float(1).sub(front).mul(pose.z.mul(SIT_HIND_FOLD).add(pose.w.mul(LIE_HIND_FOLD))));
  const leg = asNode(isLeg.mul(byLeg(ANIMAL_LEG_ANGLE).add(folded)), "float");
  const body = asNode(select(near(PART.frontLeft).or(near(PART.frontRight)), float(0), pose.z.negate().mul(shape.x)), "float");
  const walk = float(1).sub(rest);
  const pitch = lift.x;
  const shift = lift.y;
  const paw = isLeg.mul(step(ROLE.accent - 0.5, rig.y)).mul(step(rig.y, ROLE.accent + 0.5));
  const stretch = mix(float(1), byLeg(ANIMAL_LEG_STRETCH), isLeg);
  const zero = asNode(vec2(0), "vec2");
  const keep = float(1).sub(paw);
  look.add(look.normalLocals, rank, (normal) => {
    const nodded = turned(asNode(normal.yz, "vec2"), nod, zero);
    const xz = turned(asNode(vec2(normal.x, nodded.y), "vec2"), yaw.negate(), zero);
    const yz = turned(turned(turned(asNode(vec2(nodded.x, xz.y), "vec2"), leg.mul(keep), zero), body.mul(keep), zero), pitch.mul(keep), zero);
    return vec3(xz.x, yz.x, yz.y);
  });
  // animalPlace: the leg's stretch, swing and fold, the sitting turn, the lying drop, then the pitch and lift.
  const place = (yz: Node<"vec2">, pivot: Node<"vec2">): Node<"vec2"> => {
    const stretched = vec2(pivot.x.add(yz.x.sub(pivot.x).mul(stretch)), yz.y);
    const bent = turned(turned(asNode(stretched, "vec2"), leg, pivot), body, asNode(shape.zw, "vec2"));
    const dropped = vec2(bent.x.sub(pose.w.mul(shape.y)), bent.y);
    const pitched = turned(asNode(dropped, "vec2"), pitch, asNode(vec2(shape.z, 0), "vec2"));
    return asNode(vec2(pitched.x.add(shift), pitched.y), "vec2");
  };
  look.add(look.positions, rank, (position) => {
    const nodded = turned(asNode(position.yz, "vec2"), nod, asNode(foot.zy, "vec2"));
    const xz = turned(asNode(vec2(position.x, nodded.y), "vec2"), yaw.negate(), root);
    const yz = asNode(vec2(nodded.x, xz.y), "vec2");
    const rigPivot = asNode(rig.zw, "vec2");
    const spot = place(yz, rigPivot);
    const toe = vec2(PAW_HEIGHT * 0.5, rig.w.add(foot.x.mul(PAW_FORWARD)));
    const end = place(asNode(vec2(PAW_HEIGHT, rig.w), "vec2"), rigPivot);
    const flat = vec2(byLeg(ANIMAL_GROUND).add(PAW_HEIGHT * 0.5).add(yz.x.sub(toe.x)), end.y.add(foot.x.mul(PAW_FORWARD)).add(yz.y.sub(toe.y)));
    const placed = mix(spot, flat, paw.mul(walk));
    return vec3(xz.x, placed.x, placed.y);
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
