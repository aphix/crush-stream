import { type Material, Vector2, Vector3, Vector4 } from "three";
import { MaterialReferenceNode, NodeFrame, type Node } from "three/webgpu";
import { must } from "../kernel/must.test-util.ts";

/** Every node reachable from `root`, once each. */
export function nodesUnder(root: Node | null): Node[] {
  const seen = new Set<Node>();
  const visit = (node: Node): void => {
    if (seen.has(node)) return;
    seen.add(node);
    for (const child of node.getChildren()) visit(child);
  };
  if (root !== null) visit(root);
  return [...seen];
}

/** What a node works out to: a scalar, a condition, or a vector's lanes. */
export type NodeValue = number | boolean | readonly number[];

const OPERATORS: Readonly<Record<string, (a: number, b: number) => number | boolean>> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "%": (a, b) => a % b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
  "&&": (a, b) => a !== 0 && b !== 0,
  "||": (a, b) => a !== 0 || b !== 0,
  "&": (a, b) => a & b,
  ">>": (a, b) => a >> b,
};

const shareOf = (from: number, to: number, value: number): number => Math.max(0, Math.min(1, (value - from) / (to - from)));

/** The shader's per-lane maths, by three's method names. */
const METHODS: Readonly<Record<string, (a: number, b: number, c: number) => number>> = {
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  sqrt: Math.sqrt,
  exp: Math.exp,
  floor: Math.floor,
  negate: (a) => -a,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
  step: (edge, value) => (value < edge ? 0 : 1),
  mix: (from, to, share) => from + (to - from) * share,
  clamp: (value, low, high) => Math.min(Math.max(value, low), high),
  smoothstep: (from, to, value) => shareOf(from, to, value) ** 2 * (3 - 2 * shareOf(from, to, value)),
};

const lanesOf = (value: NodeValue): readonly number[] => (typeof value === "object" ? value : [Number(value)]);

/** `work` over the lanes of `values`, a scalar standing for every lane. */
function laneByLane(values: readonly NodeValue[], work: (...lanes: number[]) => number | boolean): NodeValue {
  const width = Math.max(...values.map((value) => lanesOf(value).length));
  const at = (lane: number): number[] => values.map((value) => (typeof value === "object" ? value[lane]! : Number(value)));
  return width === 1 ? work(...at(0)) : Array.from({ length: width }, (_, lane) => Number(work(...at(lane))));
}

/** The node `node` holds under `key`. */
function childOf(node: Node, key: string): Node {
  const held: unknown = Reflect.get(node, key);
  must(typeof held === "object" && held !== null && "isNode" in held, `${node.type} holds no ${key}`);
  return held as Node;
}

function constantOf(node: Node): NodeValue {
  const held: unknown = Reflect.get(node, "value");
  if (typeof held === "number" || typeof held === "boolean") return held;
  must(held instanceof Vector2 || held instanceof Vector3 || held instanceof Vector4, `${node.type} holds a number or a vector`);
  return held.toArray();
}

function convertedTo(type: unknown, value: NodeValue): NodeValue {
  if (type === "int") return Math.trunc(Number(value));
  if (type === "float") return Number(value);
  const width = Number(String(type).slice(-1));
  return typeof value === "object" ? value.slice(0, width) : Array.from({ length: width }, () => Number(value));
}

function workedOut(node: Node, valueOf: (node: Node) => NodeValue): NodeValue {
  const { type } = node;
  if (type === "ConstNode" || type === "UniformNode") return constantOf(node);
  if (type === "VaryingNode" || type === "VarNode" || type === "SubBuild") return valueOf(childOf(node, "node"));
  if (type === "ConvertNode") return convertedTo(Reflect.get(node, "convertTo"), valueOf(childOf(node, "node")));
  if (type === "ConditionalNode") return valueOf(childOf(node, valueOf(childOf(node, "condNode")) === true ? "ifNode" : "elseNode"));
  if (type === "JoinNode") return (Reflect.get(node, "nodes") as Node[]).flatMap((part) => lanesOf(valueOf(part)));
  if (type === "SplitNode") {
    const lanes = lanesOf(valueOf(childOf(node, "node")));
    const picked = Array.from(String(Reflect.get(node, "components")), (name) => lanes[Math.max("xyzw".indexOf(name), "rgba".indexOf(name))]!);
    return picked.length === 1 ? picked[0]! : picked;
  }
  if (type === "OperatorNode") {
    const work = OPERATORS[String(Reflect.get(node, "op"))];
    must(work, `the operator ${String(Reflect.get(node, "op"))}`);
    return laneByLane([valueOf(childOf(node, "aNode")), valueOf(childOf(node, "bNode"))], work);
  }
  must(type === "MathNode", `a ${type} is worked out here or given`);
  const method = String(Reflect.get(node, "method"));
  const inputs = ["aNode", "bNode", "cNode"].filter((key) => Reflect.get(node, key) !== null).map((key) => valueOf(childOf(node, key)));
  if (method === "normalize") {
    const long = Math.hypot(...lanesOf(inputs[0]!));
    return lanesOf(inputs[0]!).map((lane) => lane / long);
  }
  const work = METHODS[method];
  must(work, `the method ${method}`);
  return laneByLane(inputs, work);
}

/** What `root`'s graph works out to on the CPU. `given` is asked for each node first (an attribute, a texture's texel, a screen derivative); undefined: it is worked out from its inputs. */
export function valueOf(root: Node, given: (node: Node, valueOf: (node: Node) => NodeValue) => NodeValue | undefined): NodeValue {
  const known = new Map<Node, NodeValue>();
  const read = (node: Node): NodeValue => {
    let value = known.get(node);
    if (value === undefined) known.set(node, (value = given(node, read) ?? workedOut(node, read)));
    return value;
  };
  return read(root);
}

/** The reference to `property` of the material being drawn that `root`'s graph reads. */
export function materialReferenceTo(root: Node | null, property: string): MaterialReferenceNode {
  const found = nodesUnder(root).find((node) => node instanceof MaterialReferenceNode && node.property === property);
  must(found instanceof MaterialReferenceNode, `the graph reads ${property} through a material reference`);
  return found;
}

/** The value `reference` holds once three has updated it for a render object that wears `material`. */
export function readFor(reference: MaterialReferenceNode, material: Material): unknown {
  const frame = new NodeFrame();
  frame.material = material;
  reference.updateReference(frame);
  reference.update(frame);
  return reference.node !== null && "value" in reference.node ? reference.node.value : undefined;
}
