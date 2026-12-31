import { abs, atan, cos, exp, float, fract, int, ivec2, length, max, min, mix, normalize, select, sin, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import { type Node, VarNode } from "three/webgpu";
import { asNode, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { MARK, PERSON_LOOK } from "./dummy-person.ts";
import { LEFT_ARM, HEAD, RIGHT_ARM, LEFT_LEG, RIGHT_FOOT, ROLE } from "./dummy-rig.ts";
import { HEAD_KEPT, UNDER_AGE, YOUNG_AGES, YOUNG_TEXELS, YOUNG_WIDTH, YOUNG_WIDTH_BITS, youngTexture } from "./dummy-young-shape.ts";
import { HAND_LOOK } from "./hand-close.ts";

/** The node graphs of what makes a body at rest this person's (`closeHandGlsl`, `PERSON_SHAPE`): the hand closed round what it holds, then her weight, strength, years and marks. */

export type Int = Node<"int">;
export type Vec2 = Node<"vec2">;
export type Vec4 = Node<"vec4">;
/** The texel `x` of slot `slot`'s row of the pose texture. */
export type RowReader = (x: Int | number, slot: Int) => Vec4;

/**
 * The values a graph reads in more than one branch, each worked out once, in the order held, where `run` stands. A `select` is a branch in WGSL, and what three first meets inside one it works out again in the next:
 * unheld, the dummies' vertex stage was five times as long. A screen derivative or a picture must be held too: neither has a value in a branch a quad's lanes split.
 */
export class HeldValues {
  private readonly values: Node[] = [];

  hold<T extends string>(value: Node<T>): Node<T> {
    const held = new VarNode<T, Node<T>>(value);
    this.values.push(held);
    return held;
  }

  /** `row` with every texel named by number held: the fragment reads the same dozen in most of its branches. */
  texels(row: RowReader): RowReader {
    const known = new Map<number, Vec4>();
    return (x, slot) => {
      if (typeof x !== "number") return row(x, slot);
      const texel = known.get(x) ?? this.hold(row(x, slot));
      known.set(x, texel);
      return texel;
    };
  }

  /** Called in the setup of the stage that reads them, before its first branch. */
  run(): void {
    for (const value of this.values) value.toStack();
  }
}

/** 1 where `condition` holds, else 0. */
export const flag = (condition: Node<"bool">): Scalar => select(condition, 1, 0);
/** `x` times itself: `pow` of a value under 0 is undefined. */
export const squared = (x: Scalar): Scalar => x.mul(x);
/** Whether the marks word `word` holds `bit` (`MARK`). */
export const marked = (word: Int, bit: number): Node<"bool"> => word.bitAnd(bit).notEqual(0);
/** -1 where her struck eye and wrapped arm are the -x ones, else 1 (`STRUCK_SIDE_GLSL`). */
export const struckSideOf = (word: Int): Scalar => select(marked(word, PERSON_LOOK.struckLeft), -1, 1);

type Placed = { position: Rgb; normal: Rgb };
type Build = { woman: Node<"bool">; portly: Node<"bool"> };

/** `dollCloseFinger`: a finger straightened from its loose curl and bent round the thing. */
function closedFinger(p: Rgb, n: Rgb, knuckle: Vec2, palm: Vec2, grip: Scalar, lean: Vec2): Placed {
  const { restBend, halfFinger, fingersOut, followsBy } = HAND_LOOK;
  const curls = p.y.lessThan(knuckle.y);
  const from = p.x.sub(knuckle.x);
  const across = vec2(from.add(restBend), knuckle.y.sub(p.y));
  const curled = select(curls, atan(across.y, across.x), 0);
  const y = select(curls, knuckle.y.sub(curled.mul(restBend)), p.y);
  const away = select(curls, length(across).sub(restBend).sub(knuckle.y.sub(y).mul(fingersOut)), from);
  const middle = palm.y.add(lean.y.mul(p.z));
  const angle = max(0, middle.sub(y).div(grip.add(halfFinger)));
  const out = grip.add(away);
  const x = knuckle.x
    .sub(grip)
    .add(out.mul(cos(angle)))
    .add(lean.x.mul(p.z).mul(min(1, angle.div(followsBy))));
  const turned = angle.sub(curled);
  return {
    position: vec3(x, max(y, middle).sub(out.mul(sin(angle))), p.z),
    normal: vec3(n.x.mul(cos(turned)).add(n.y.mul(sin(turned))), n.y.mul(cos(turned)).sub(n.x.mul(sin(turned))), n.z),
  };
}

/** `dollPinchThumb`: the thumb come down to a stem, turned about its root; `share` of the vertex is thumb. */
function pinchedThumb(p: Rgb, n: Rgb, knuckle: Vec2, share: Scalar): Placed {
  const { pinch } = HAND_LOOK;
  const turn = pinch.turn.elements;
  const turned = (v: Rgb): Rgb => vec3(v.dot(vec3(turn[0], turn[3], turn[6])), v.dot(vec3(turn[1], turn[4], turn[7])), v.dot(vec3(turn[2], turn[5], turn[8])));
  const from = p.sub(vec3(knuckle, 0)).sub(vec3(pinch.root.x, pinch.root.y, pinch.root.z));
  return { position: p.add(turned(from).mul(pinch.reach).sub(from).mul(share)), normal: normalize(mix(n, turned(n), share)) };
}

/** `dollCloseThumb`: the thumb turned across the hand and round the thing on the wrist's side; it leaves the hand at `base` from the palm. */
function closedThumb(p: Rgb, n: Rgb, palm: Vec2, begins: Vec2, grip: Scalar, lean: Vec2): Placed {
  const { thumb, halfThumb } = HAND_LOOK;
  const along = p.z.sub(thumb.from);
  const aside = p.x.sub(palm.x.add(begins.x).sub(along.mul(thumb.slantsIn)));
  const over = p.y.sub(palm.y.add(begins.y).sub(along.mul(thumb.slantsDown)));
  const turn = min(thumb.turn, along.div(thumb.bend));
  const straight = along.sub(turn.mul(thumb.bend));
  const z = sin(turn).mul(thumb.bend).add(thumb.from).add(straight.mul(cos(turn))).add(aside.mul(sin(turn)));
  const around = float(1).sub(cos(turn)).mul(thumb.bend).add(straight.mul(sin(turn))).sub(aside.mul(cos(turn)));
  const base = vec2(grip.add(begins.x), begins.y).sub(lean.mul(thumb.from));
  const lies = grip.add(halfThumb);
  const away = mix(length(base), lies, turn.div(thumb.turn)).add(over);
  const angle = atan(base.y, base.x).add(around.div(lies));
  const share = smoothstep(0, thumb.ease, along);
  const outward = vec2(cos(angle), sin(angle));
  const onward = vec2(outward.y.negate(), outward.x);
  const placed = vec2(palm.x.sub(grip), palm.y).add(lean.mul(z)).add(outward.mul(away));
  const turned = outward.mul(n.y).add(onward.mul(n.z.mul(sin(turn)).sub(n.x.mul(cos(turn)))));
  return {
    position: mix(p, vec3(placed, z), share),
    normal: normalize(mix(n, vec3(turned, n.z.mul(cos(turn)).add(n.x.mul(sin(turn)))), share)),
  };
}

/** `dollCloseHand`: a vertex of the holding hand closed round a thing `radius` m in radius whose axis leans by `lean`; skin that would be inside it lies on it. */
export function closedHand(held: HeldValues, p: Rgb, n: Rgb, { woman, portly }: Build, radius: Scalar, lean: Vec2): Placed {
  const { hands, thumb, leastFist, thin, pinch, pinchDown } = HAND_LOOK;
  const pointOf = (of: "knuckle" | "palm" | "thumb"): Vec2 => held.hold(asNode(select(woman, vec2(...hands.woman[of]), select(portly, vec2(...hands.portly[of]), vec2(...hands.man[of]))), "vec2"));
  const isThin = radius.lessThan(thin);
  const [knuckle, open, begins] = [pointOf("knuckle"), pointOf("palm"), pointOf("thumb")];
  const palm = held.hold(open.sub(vec2(0, select(isThin, pinchDown, 0))));
  const grip = held.hold(asNode(select(isThin, radius, max(radius, leastFist)), "float"));
  const share = held.hold(asNode(select(isThin.and(p.y.greaterThan(knuckle.y.add(pinch.low))), smoothstep(...pinch.apart, p.z.sub(p.x.sub(knuckle.x))).mul(float(1).sub(smoothstep(...pinch.top, p.y.sub(knuckle.y)))), 0), "float"));
  const [isPinched, isThumb] = [share.greaterThan(0), isThin.not().and(p.z.greaterThan(thumb.from))];
  const [finger, turned, pinched] = [closedFinger(p, n, knuckle, palm, grip, lean), closedThumb(p, n, palm, begins, grip, lean), pinchedThumb(p, n, knuckle, share)];
  const position = held.hold(asNode(select(isPinched, pinched.position, select(isThumb, turned.position, finger.position)), "vec3"));
  const from = held.hold(asNode(position.xy.sub(vec2(palm.x.sub(grip), palm.y).add(lean.mul(position.z))), "vec2"));
  const gap = held.hold(length(from));
  const inside = gap.lessThan(radius).and(gap.greaterThan(0));
  const pushed = select(inside, position.xy.add(from.mul(radius.div(gap).sub(1))), position.xy);
  return { position: vec3(pushed, position.z), normal: select(isPinched, pinched.normal, select(isThumb, turned.normal, finger.normal)) };
}

const bell = (d: Scalar, r: number): Scalar => exp(squared(d).negate().div(r * r));
/** 1 between `from` and `to`, easing in over the first pair and out over the second. */
const between = (y: Scalar, [from, full]: readonly [number, number], [last, gone]: readonly [number, number]): Scalar => smoothstep(from, full, y).mul(float(1).sub(smoothstep(last, gone, y)));

/** A vertex of a body at rest: the bones it rides (weight `w` on `b`), its role, how much of it a cast or a bandage is on (null: a pass that draws none). */
type Vertex = { p: Rgb; n: Rgb; role: Int; a: Int; b: Int; w: Scalar; wrapped: Scalar | null };
/** Whose body it is, as `personOf` reads her row: weight and strength about the usual build, childhood and old age (0 to 1), her marks and her nose's draw. */
type Person = { dw: Scalar; ds: Scalar; child: Scalar; elder: Scalar; word: Int; woman: Node<"bool">; nose: Scalar };
/** Where a vertex is on the body: how much of it the arms and the legs carry, clear of the armpit, its side and how far out it is. */
type Spot = { armShare: Scalar; legShare: Scalar; fromArm: Scalar; fromPit: Scalar; side: Scalar; ax: Scalar };

/** The torso thickened about its middle and each leg about its own, the shoulders and chest by strength, the belly and the back's folds by weight. */
function trunkShaped(p: Rgb, { dw, ds, elder, word, woman }: Person, { legShare, fromArm, fromPit, side, ax }: Spot): Rgb {
  const { y } = p;
  const waist = between(y, [0.98, 1.05], [1.1, 1.18]);
  const girth = p.xz.mul(dw.mul(0.3).mul(float(1).sub(smoothstep(1.36, 1.48, y))).sub(ds.mul(0.08).mul(waist)).mul(fromPit).mul(fromArm));
  const thigh = vec2(p.x.sub(side.mul(0.09)), p.z).mul(dw.mul(0.46).mul(smoothstep(0.08, 0.6, y)));
  const level = mix(girth, thigh, legShare);
  const shoulder = between(y, [1.32, 1.4], [1.46, 1.5]);
  const chest = between(y, [1.12, 1.22], [1.3, 1.4]);
  const strong = ds.mul(fromArm);
  const expecting = select(woman.and(marked(word, MARK.expecting)), 0.035, 0);
  const heavy = max(0, dw);
  const belly = heavy.mul(0.06).add(expecting).mul(between(y, [1, 1.12], [1.2, 1.3])).mul(fromArm).mul(float(1).sub(legShare));
  const folds = heavy.mul(0.02).mul(bell(y.sub(0.84), 0.035).add(bell(y.sub(1), 0.035)).sub(bell(y.sub(0.92), 0.03).mul(1.6)));
  return vec3(
    p.x.add(level.x).add(p.x.mul(strong).mul(shoulder.mul(0.12).add(chest.mul(0.24)))),
    y.sub(elder.mul(0.012).mul(shoulder).mul(smoothstep(0.08, 0.16, ax))),
    p.z.add(level.y).add(p.z.mul(strong).mul(chest).mul(0.24)).add(select(p.z.greaterThan(0), belly, 0)).add(select(p.z.lessThan(-0.02), folds, 0)),
  );
}

/** The arm thickened about its own middle, thinned by age. */
function armShaped(p: Rgb, { dw, ds, elder }: Person, { fromArm, fromPit, side }: Spot): Rgb {
  const gain = ds.mul(0.24).add(dw.mul(0.22)).mul(fromArm).mul(fromPit).sub(elder.mul(0.08)).mul(between(p.y, [0.8, 0.9], [1.3, 1.36]));
  return vec3(p.x.add(p.x.sub(side.mul(0.24)).mul(gain)), p.y, p.z.add(p.z.mul(gain)));
}

/** How far a head's skin at `p` moves: the sockets, brow ridges, cheeks and jaw of her sex and years. */
function featuresMoved(p: Rgb, { dw, child, elder, woman }: Person, { side, ax }: Spot): Rgb {
  const { y } = p;
  const eye = bell(ax.sub(0.037), 0.02).mul(bell(y.sub(1.62), 0.02));
  const brow = bell(ax.sub(0.037), 0.03).mul(bell(y.sub(1.64), 0.016));
  const cheek = bell(ax.sub(0.055), 0.022).mul(bell(y.sub(1.58), 0.02));
  const jaw = bell(ax.sub(0.055), 0.03).mul(bell(y.sub(1.52), 0.018));
  const ridge = select(woman, 0.55, 1).mul(elder.mul(0.45).add(1)).mul(brow).mul(0.005);
  const full = dw.sub(elder.mul(0.8)).mul(cheek).mul(0.004);
  const wide = select(woman, -0.002, 0.003).mul(float(1).sub(elder.mul(0.4))).mul(float(1).sub(child)).mul(jaw);
  const { wide: widest, out, round, y: at, tall } = PERSON_LOOK.fullFace;
  const fuller = max(dw, 0).mul(bell(ax.sub(out), round)).mul(bell(y.sub(at), tall)).mul(widest);
  return vec3(side.mul(wide.add(fuller)), elder.mul(bell(p.x, 0.025)).mul(bell(y.sub(1.51), 0.012)).mul(-0.004), eye.mul(-0.008).add(ridge).add(full));
}

/** How far her own nose is moved from the build's. */
function noseMoved(p: Rgb, { elder, woman, nose }: Person): Rgb {
  const { his, hers, out, up, breadth, digit, proud, hang, elderDown } = PERSON_LOOK.nose;
  const share = bell(p.x, out).mul(bell(p.y.sub(select(woman, hers, his)), up));
  const longer = fract(nose.mul(digit)).mul(2).sub(1);
  return vec3(p.x.mul(nose.mul(2).sub(1).mul(breadth)), longer.mul(hang).add(elder.mul(elderDown)).negate(), longer.mul(proud)).mul(share);
}

/** `dollYoung`: where rest point `p` and normal `n` of the man's mesh are on the body of whoever is under age (`years`, a `girl` or a boy); a grown-up reads none of it. `size`: how large the head is to the man's. */
export function youngMoved(held: HeldValues, { p, n, vertex }: { p: Rgb; n: Rgb; vertex: Scalar }, girl: Node<"bool">, years: Scalar, headShare: Scalar): Placed & { size: Scalar } {
  const map = texture(youngTexture());
  const [low, middle, high] = YOUNG_AGES;
  const older = held.hold(years.greaterThan(middle));
  const first = held.hold(asNode(int(vertex.add(0.5)).mul(YOUNG_TEXELS).add(select(girl, int(YOUNG_TEXELS / 2), int(0))).add(select(older, int(2), int(0))), "int"));
  const grown = held.hold(asNode(select(older, min(years.sub(middle).div(high - middle), 1), max(years.sub(low).div(middle - low), 0)), "float"));
  const texelAt = (lane: number): Vec4 => {
    const at = asNode(first.add(lane), "int");
    return asNode(map.load(ivec2(at.bitAnd(YOUNG_WIDTH - 1), at.shiftRight(YOUNG_WIDTH_BITS))), "vec4");
  };
  const isYoung = held.hold(years.lessThan(UNDER_AGE));
  const moved = held.hold(asNode(select(isYoung, mix(texelAt(0), texelAt(2), grown), vec4(0, 0, 0, 1)), "vec4"));
  const { from, tall, yearly, crown: [cx, cy, cz] } = HEAD_KEPT;
  const crown = vec3(cx, cy, cz);
  const kept = held.hold(asNode(select(isYoung, mix(float(1), float(tall).div(max(years.sub(from), 0).mul(yearly).add(tall)), headShare), 1), "float"));
  return { position: crown.add(p.add(moved.xyz).sub(crown).mul(kept)), normal: asNode(select(isYoung, normalize(mix(texelAt(1), texelAt(3), grown).xyz), n), "vec3"), size: moved.w.mul(kept) };
}

/** `personOf`: where a rest vertex stands on the body of whoever her row's person texel (`person`) and her nose's draw say she is. */
export function personShaped(held: HeldValues, { p, n, role, a, b, w, wrapped }: Vertex, person: Vec4, nose: Scalar, word: Int, woman: Node<"bool">): Rgb {
  const who: Person = { dw: held.hold(person.x.sub(0.5)), ds: held.hold(person.y.sub(0.5)), child: held.hold(float(1).sub(smoothstep(...PERSON_LOOK.childFaced, person.z))), elder: held.hold(smoothstep(65, 85, person.z)), word, woman, nose };
  const shareOf = (first: number, last: number): Scalar => {
    const on = (bone: Int): Scalar => flag(bone.greaterThanEqual(first).and(bone.lessThanEqual(last)));
    return held.hold(mix(on(a), on(b), w));
  };
  const ax = held.hold(abs(p.x));
  const armShare = shareOf(LEFT_ARM, RIGHT_ARM + 1);
  const headShare = shareOf(HEAD, HEAD);
  const spot: Spot = {
    armShare,
    legShare: shareOf(LEFT_LEG, RIGHT_FOOT),
    fromArm: held.hold(abs(armShare.sub(0.5)).mul(2)),
    fromPit: held.hold(smoothstep(0.02, 0.08, length(vec2(ax.sub(0.17), p.y.sub(1.22))))),
    side: held.hold(select(p.x.lessThan(0), -1, 1)),
    ax,
  };
  const onArm = p.y.greaterThan(0.8).and(length(vec2(ax.sub(0.24), p.z)).lessThan(0.14));
  let out = held.hold(asNode(select(armShare.lessThan(0.5), trunkShaped(p, who, spot), select(onArm, armShaped(p, who, spot), p)), "vec3"));
  if (wrapped !== null) out = out.add(n.mul(flag(marked(word, MARK.plaster)).mul(PERSON_LOOK.castThick).mul(wrapped).mul(between(p.y, [0.735, 0.765], [1, 1.03]))));
  const neck = smoothstep(0.15, 0.6, headShare).mul(float(1).sub(smoothstep(1.49, 1.53, p.y))).mul(float(1).sub(smoothstep(0.07, 0.13, ax)));
  const thick = who.ds.mul(0.22).add(who.dw.mul(0.16)).sub(who.elder.mul(0.16)).mul(neck).add(1);
  out = held.hold(vec3(out.x.mul(thick), out.y, out.z.mul(thick)));
  return asNode(select(headShare.greaterThan(0.99).and(role.equal(ROLE.SKIN)), out.add(featuresMoved(p, who, spot)).add(noseMoved(p, who)), out), "vec3");
}
