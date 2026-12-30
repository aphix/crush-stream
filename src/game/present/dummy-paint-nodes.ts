import { abs, atan, clamp, cos, dot, exp, float, floor, fract, int, length, log2, max, min, mix, pow, select, sin, smoothstep, sqrt, step, texture, vec2, vec3 } from "three/tsl";
import { asNode, type Rgb, type Scalar } from "../vehicle/car-look-stack.ts";
import { flag, type Int, marked, type RowReader, squared, struckSideOf, type Vec2, type Vec4 } from "./dummy-body-nodes.ts";
import { FABRIC_MAP } from "./dummy-cloth.ts";
import { PAINT_LOOK, WRAP_LOOK } from "./dummy-face-paint.ts";
import { hairEdges } from "./dummy-hair.ts";
import { MARK, PERSON_LOOK } from "./dummy-person.ts";
import { BUILD, FACE_AT, FLAGS_AT, LIDS_AT, ORBS_AT, PERSON_AT } from "./dummy-rig.ts";

/**
 * The node graph of the paint on a face, of the painted hairline, of a wrapped forearm (`dummy-face-paint.ts`) and of an artist's clothes: the same shapes in metres, term for term, and `dummy-nodes.test.ts` works both out side by side.
 * Every texture read here names its mip level, so the paint may stand in a branch.
 */

type Num = Scalar | number;

/** `length` millimetres in m: for the lengths that written in metres read as a frame's time. */
const mm = (length: number): number => length / 1000;

/** A bell of height 1 at 0. */
const bell = (x: Scalar): Scalar => exp(squared(x).negate());
/** `faceSpot`: a soft spot of half widths `r` at `at`. */
function spot(p: Vec2, at: readonly [Num, Num], r: readonly [Num, Num]): Scalar {
  const q = p.sub(vec2(at[0], at[1])).div(vec2(r[0], r[1]));
  return exp(dot(q, q).negate());
}
/** `faceLine`: a line `w` wide seen by pixels `t` wide. */
function line(d: Scalar, w: Num, t: Scalar): Scalar {
  const s = max(w, t);
  return float(1).mul(w).div(s).mul(bell(d.div(s)));
}
/** `faceIn`. */
const within = (d: Scalar, soft: Num): Scalar => smoothstep(float(0).sub(soft), soft, d);
/** `faceBand`. */
const band = (v: Scalar, from: Num, to: Num, soft: Num): Scalar => smoothstep(float(0).add(from).sub(soft), float(0).add(from).add(soft), v).mul(float(1).sub(smoothstep(float(0).add(to).sub(soft), float(0).add(to).add(soft), v)));
/** What `share` leaves of 1. */
const rest = (share: Scalar): Scalar => float(1).sub(share);
/** 1 less `share` of `amount`. */
const less = (share: Num, amount: Scalar): Scalar => float(1).sub(amount.mul(share));

/** `faceNear`: how far the paint has taken over from the picture where a pixel spans `pixel` m. */
export const faceNear = (pixel: Scalar): Scalar => float(1).sub(smoothstep(PAINT_LOOK.whole, PAINT_LOOK.gone, pixel));

/** `faceStrand`: hair strands (0 to 1) running along `at`'s y. */
function strandAt(at: Vec2, t: Scalar): Scalar {
  const { strandScale, tileTexels, hairFabric } = PAINT_LOOK;
  const level = log2(max(t.mul(strandScale * tileTexels), 1));
  const texel = texture(FABRIC_MAP)
    .sample(at.mul(strandScale))
    .depth(int(hairFabric >> 2))
    .level(level);
  return [texel.r, texel.g, texel.b, texel.a][hairFabric & 3]!;
}

/** Three numbers (0 to 1) drawn for the grid cell `cell`. */
const cellDraws = (cell: Vec2): Rgb => fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))).mul(43758.5453));

/** `PAINT_FRAGMENT`: splashes of paint over an artist's clothes of `colour` at rest point `p`, of which `skin` is bare. */
export function splashed(colour: Rgb, p: Rgb, skin: Scalar, word: Int): Rgb {
  const at = vec2(p.x.add(p.z.mul(0.4)), p.y).mul(16);
  const draw = cellDraws(asNode(floor(at), "vec2"));
  const edge = draw.z.mul(0.3);
  const blot = rest(smoothstep(edge, edge.add(0.06), length(fract(at).sub(0.3).sub(draw.xy.mul(0.4)))));
  const hue = cos(vec3(0, 0.33, 0.67).add(draw.x).mul(6.2832)).mul(0.5).add(0.5);
  const isClothes = marked(word, MARK.paint).and(skin.lessThan(0.5)).and(p.y.lessThan(1.4));
  return asNode(select(isClothes, mix(colour, hue.mul(hue), blot.mul(step(0.45, draw.z))), colour), "vec3");
}

/** `faceSpots`: spots in this share of the cells of a slanted grid. */
function spotsAt(p: Vec2, cell: number, share: number, t: Scalar): Scalar {
  const slanted = vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).div(cell);
  const k = floor(slanted);
  const h = cellDraws(asNode(k, "vec2"));
  const size = squared(h.z).mul(0.12).add(0.08);
  const soft = max(0.07, t.div(cell));
  return step(h.z, share).mul(rest(smoothstep(size.sub(soft), size.add(soft), length(slanted.sub(k).sub(0.2).sub(h.xy.mul(0.6))))));
}

/** `bruiseFace`: the bruise round a struck eye over `colour`, on a face of bare skin colour `skin`. */
function bruised(colour: Rgb, skin: Rgb, p: Vec2, word: Int): Rgb {
  const bruise = spot(vec2(p.x.mul(struckSideOf(word)), p.y.sub(PAINT_LOOK.eyeY)), [0.0385, -0.0015], [0.0225, 0.0165]).mul(flag(marked(word, MARK.blackEye)));
  const yellow = mix(colour, colour.mul(vec3(0.8, 0.72, 0.34)), smoothstep(0.08, 0.35, bruise).mul(0.8));
  return mix(yellow, skin.mul(vec3(0.2, 0.09, 0.19)), smoothstep(0.22, 0.75, bruise).mul(0.88));
}

/** `plasterFace`: the sticking plaster over the brow that goes with a bandage. */
function plastered(colour: Rgb, p: Vec2, t: Scalar, word: Int): Rgb {
  const on = flag(marked(word, MARK.bandage));
  const from = vec2(p.x.mul(struckSideOf(word)), p.y.sub(PAINT_LOOK.browY)).sub(vec2(0.036, 0.0112));
  const q = vec2(from.x.mul(0.94).sub(from.y.mul(0.34)), from.x.mul(0.34).add(from.y.mul(0.94)));
  const edge = length(max(abs(q).sub(vec2(0.012, 0.0024)), 0)).sub(0.0038);
  const shaded = colour.mul(less(0.35, within(float(0.0012).sub(edge), t.add(0.0012)).mul(on)));
  return mix(shaded, vec3(0.7, 0.5, 0.36).mul(select(abs(q.x).lessThan(0.0062), 1.12, 1)), within(edge.negate(), t).mul(on));
}

/** A point of a face and whose it is: `p` in metres from the bridge of the nose, `q` the same with both halves on one, `atEyes` and `atBrows` that from their lines, `t` what a pixel spans there (m), her row's face texels and what `paintFace` makes of them. */
type FacePoint = {
  p: Vec2;
  q: Vec2;
  atEyes: Vec2;
  atBrows: Vec2;
  t: Scalar;
  made: Vec4;
  iris: Vec4;
  lips: Vec4;
  hair: Rgb;
  /** 1 for a woman. */
  hers: Scalar;
  old: Scalar;
  child: Scalar;
  drunk: Scalar;
  spirits: Scalar;
  heavy: Scalar;
  side: Scalar;
  struck: Scalar;
  /** How far her irises are turned (m). */
  turn: Vec2;
  /** How far shut her lids are. */
  shut: Scalar;
};

function facePoint(row: RowReader, slot: Int, word: Int, p: Vec2, t: Scalar): FacePoint {
  const person = row(PERSON_AT, slot);
  const made = row(FACE_AT, slot);
  const lids = row(LIDS_AT, slot);
  const locks = lids.rgb;
  const hers = flag(marked(int(row(FLAGS_AT, slot).x.add(0.5)), BUILD.WOMAN));
  const child = float(1).sub(smoothstep(8, 17, person.z));
  const side = select(p.x.lessThan(0), -1, 1);
  const bit = (at: number): Scalar => flag(marked(word, 1 << at));
  return {
    p,
    q: vec2(abs(p.x), p.y),
    atEyes: vec2(abs(p.x), p.y.sub(PAINT_LOOK.eyeY)),
    atBrows: vec2(abs(p.x), p.y.sub(PAINT_LOOK.browY)),
    t,
    made,
    iris: row(FACE_AT + 1, slot),
    lips: row(FACE_AT + 2, slot),
    // Dyed hair (more blue than green) grows out brown on a face.
    hair: asNode(select(locks.b.greaterThan(locks.g.mul(1.1)), vec3(0.045, 0.026, 0.016), locks), "vec3"),
    hers,
    old: smoothstep(34, 78, person.z),
    child,
    drunk: float(word.shiftRight(PERSON_LOOK.drunkShift).bitAnd(PERSON_LOOK.drunkMost)).div(PERSON_LOOK.drunkMost),
    spirits: bit(PERSON_LOOK.spiritsShift + 1).sub(bit(PERSON_LOOK.spiritsShift)),
    heavy: max(0, person.x.sub(0.5)),
    side,
    struck: flag(marked(word, MARK.blackEye).and(side.equal(struckSideOf(word)))),
    turn: vec2(side.mul(row(ORBS_AT, slot).w), row(ORBS_AT + 1, slot).w.negate()).mul(PAINT_LOOK.eyeball),
    shut: lids.w,
  };
}

/** Light and shade: sockets, the nose's sides, its tip and wings, the hollow over the chin. */
function shadeOf({ q, atEyes, t, hers }: FacePoint): Scalar {
  const { mouthY, tipY } = PAINT_LOOK;
  const wing = length(q.sub(vec2(0.0112, -0.045)).mul(vec2(1, 0.9))).sub(0.0078);
  const terms: Scalar[] = [
    less(float(0.2).sub(hers.mul(0.08)), spot(atEyes, [0.031, 0.007], [0.021, 0.0095])),
    less(0.17, spot(atEyes, [0.0145, 0.004], [0.0065, 0.015])),
    less(0.09, bell(q.x.sub(mm(12.5)).div(0.0055)).mul(band(q.y, -0.04, -0.004, 0.008))),
    less(-0.07, bell(q.x.div(0.0042)).mul(band(q.y, -0.042, 0.004, 0.008))),
    less(-0.08, spot(q, [0, tipY], [0.0075, 0.0065])),
    less(0.2, spot(q, [0, -0.052], [0.013, 0.0048])),
    less(0.09, bell(q.x.div(0.0024)).mul(band(q.y, -0.068, -0.055, 0.002))),
    less(0.2, spot(q, [0, mouthY - 0.0175], [0.015, 0.0042])),
    less(-0.05, spot(q, [0, mouthY - 0.03], [0.012, 0.008])),
    less(-0.05, spot(q, [0.046, -0.035], [0.015, 0.009])),
    less(0.1, spot(q, [0.056, -0.05], [0.014, 0.02])),
    less(0.1, spot(q, [0.066, 0.022], [0.013, 0.022])),
    less(0.28, line(wing, 0.002, t).mul(smoothstep(mm(12.5), mm(16.5), q.x))),
  ];
  return terms.reduce((shade, term) => shade.mul(term));
}

/** Lines the years draw: across the brow, between the brows, from the eyes' corners, from the nose to the mouth and under it, and the bags. */
function yearsOf({ p, q, atEyes, atBrows, t, old, child, drunk, heavy }: FacePoint): Scalar {
  const { mouthY } = PAINT_LOOK;
  const brow = [0, 1, 2].map((k) => line(atBrows.y.sub(0.0187 + 0.0085 * k).sub(sin(p.x.mul(95).add(1.7 * k)).mul(0.0011)), 0.0008, t).mul(old).mul(0.3).mul(rest(smoothstep(0.022, 0.044, q.x))));
  const corner = [-1, 0, 1].map((k) => line(atEyes.y.sub(0.001).sub(q.x.sub(0.052).mul(0.55 * k)), 0.0007, t).mul(old).mul(0.32).mul(band(q.x, 0.057, 0.069, 0.003)));
  const down = clamp(float(-0.044).sub(q.y).div(0.036), 0, 1);
  const fold = q.x.sub(mm(16.5)).sub(pow(down, 0.7).mul(0.015));
  const folds = line(fold, 0.0032, t).add(line(fold, 0.001, t).mul(old).mul(0.6));
  const terms = [
    ...brow,
    ...corner,
    old.mul(0.24).add(0.05).mul(line(q.x.sub(0.0062).sub(atBrows.y.add(0.0018).mul(0.09)), 0.0009, t)).mul(band(atBrows.y, -0.0088, 0.0052, 0.003)),
    old.mul(0.15).add(0.05).add(heavy.mul(0.2)).mul(float(1).sub(child)).mul(folds).mul(band(q.y, -0.07, -0.047, 0.007)),
    old.mul(0.11).mul(line(q.x.sub(0.029).sub(float(mouthY).sub(q.y).mul(0.12)), 0.0022, t)).mul(band(q.y, mouthY - 0.02, mouthY - 0.006, 0.006)),
    old.mul(0.24).add(0.05).add(drunk.mul(0.12)).mul(line(atEyes.y.add(mm(12.5)).sub(squared(q.x.sub(0.036)).mul(7)), 0.0011, t)).mul(band(q.x, 0.024, 0.048, 0.004)),
  ];
  return terms.reduce((lines, term) => lines.add(term));
}

/** Her skin with its shade and lines, the blood under it, freckles and age spots, a bruise and the nostrils. */
function skinPainted(face: FacePoint, shade: Scalar, skin: Rgb, word: Int): Rgb {
  const { p, q, atEyes, t, iris, lips, hers, old, child, drunk } = face;
  const tinted = (colour: Rgb, tint: readonly [number, number, number], share: Scalar): Rgb => colour.mul(mix(vec3(1), vec3(...tint), share));
  let colour: Rgb = skin.mul(shade.mul(float(1).sub(min(yearsOf(face), 0.75))));
  colour = tinted(colour, [0.74, 0.62, 0.74], spot(atEyes, [0.0345, -0.0095], [0.012, 0.0034]).mul(old.mul(0.22).add(drunk.mul(0.2)).add(0.06)));
  const cheeks = spot(q, [0.044, -0.042], [0.019, 0.013]).mul(child.mul(0.3).add(lips.w.mul(0.42)).add(drunk.mul(0.9)).add(0.28));
  const nose = spot(q, [0, -0.04], [0.01, 0.008]).mul(drunk.mul(0.9).add(0.22));
  const chin = spot(q, [0, PAINT_LOOK.mouthY - 0.03], [0.015, 0.01]).mul(0.24);
  colour = tinted(colour, [1.1, 0.76, 0.74], min(cheeks.add(nose).add(chin), 1));
  const freckled = iris.w.mul(spot(q, [0.024, -0.034], [0.034, 0.018]));
  const freckles = min(1, freckled.mul(1.4)).mul(max(spotsAt(p, 0.0029, 0.75, t), spotsAt(asNode(p.yx.add(0.0171), "vec2"), 0.0043, 0.8, t)));
  colour = tinted(colour, [0.72, 0.56, 0.47], select(freckled.greaterThan(0.02), freckles, 0));
  const aged = old.mul(band(q.y, -0.085, 0.055, 0.02)).mul(smoothstep(0.025, 0.05, q.x)).mul(spotsAt(asNode(p.add(0.0071), "vec2"), 0.0095, 0.45, t));
  colour = tinted(colour, [0.8, 0.68, 0.58], select(old.greaterThan(0.3), aged, 0));
  colour = bruised(colour, skin, p, word);
  const { his, hers: her } = PAINT_LOOK.nostril;
  const out = q.x.sub(mix(his.out, her.out, hers));
  const hole = vec2(out, q.y.sub(PAINT_LOOK.nostrilY).add(out.mul(0.2))).div(mix(vec2(his.wide, his.high), vec2(her.wide, her.high), hers));
  return mix(colour, skin.mul(vec3(0.3, 0.19, 0.17)), rest(smoothstep(float(0.45).sub(t.div(0.002)), t.div(0.002).add(1.45), length(hole))).mul(0.85));
}

/** Beard or stubble (over the lip, round the mouth and along the jaw, thinning out on the cheek and under the jaw), then the brows: an arch, its hairs leaning outward. */
function hairPainted({ p, q, atBrows, t, made, hair, hers, old, child }: FacePoint, colour: Rgb): Rgb {
  const cheek = band(q.x, 0.029, 0.04, 0.005).mul(-0.0075).add(max(0, q.x.sub(0.038)).mul(0.35)).sub(0.0555);
  const edge = select(q.x.lessThan(0.026), -0.0555, cheek);
  const soft = smoothstep(0.03, 0.05, q.x).mul(1.2).add(1);
  const ragged = strandAt(p, t).sub(0.5).mul(0.009);
  const jaw = max(0, q.x.sub(0.02)).mul(0.42).sub(0.118);
  const grown = rest(smoothstep(soft.mul(-0.007), soft.mul(0.006), q.y.sub(edge).add(ragged))).mul(smoothstep(jaw.sub(0.012), jaw.add(0.004), q.y.add(ragged)));
  const thin = strandAt(asNode(p.mul(vec2(1.3, 1)), "vec2"), t).mul(0.45).add(0.55);
  const cover = grown.mul(made.w).mul(mix(thin, 1, smoothstep(0.7, 1, made.w).mul(0.5)));
  const bearded = mix(colour, hair.mul(vec3(1.04, 0.95, 0.86)).mul(strandAt(asNode(p.add(0.011), "vec2"), t).mul(0.75).add(0.45)), cover.mul(0.9));
  const chin = asNode(select(made.w.greaterThan(0), bearded, colour), "vec3");
  const arch = hers.mul(0.0008).add(0.001).sub(squared(q.x.sub(0.042)).mul(select(q.x.lessThan(0.042), 2.5, 7))).sub(max(0, q.x.sub(0.0505)).mul(0.42)).add(made.y.sub(0.5).mul(0.0012));
  const taper = smoothstep(0.0085, 0.017, q.x).mul(less(0.8, smoothstep(0.04, 0.064, q.x)));
  const thick = mix(0.0022, 0.0048, made.x).mul(less(0.42, hers)).mul(taper.mul(0.65).add(0.35)).mul(old.mul(float(1).sub(hers)).mul(0.2).add(1)).mul(less(PAINT_LOOK.youngFace.brows, child));
  const lean = mix(0.9, 0.18, smoothstep(0.012, 0.045, q.x));
  const along = vec2(q.x.mul(lean).sub(q.y), q.x.add(q.y.mul(lean))).div(sqrt(squared(lean).add(1)));
  const strand = strandAt(asNode(along.mul(vec2(1.7, 1.2)), "vec2"), t);
  const brow = rest(smoothstep(0.35, 1.3, abs(atBrows.y.sub(arch)).div(max(thick, t.mul(0.7))).add(float(0.5).sub(strand)))).mul(1.12).mul(band(q.x, 0.0105, 0.063, 0.003));
  return mix(chin, min(hair, vec3(0.4)).mul(vec3(1.04, 0.84, 0.72)).mul(strand.mul(0.6).add(0.34)), min(brow, 1).mul(made.x.mul(0.16).add(0.76)).mul(less(PAINT_LOOK.youngFace.paler, child)));
}

/** The opening between an eye's two lids at a point `e` from its middle: where the lids are (the upper one also `lifted`, as it is when open), how open it is there, and how far along the eye it reaches. */
type Eye = { e: Vec2; lifted: Scalar; upper: Scalar; lower: Scalar; reach: Scalar; opening: Scalar };

function eyeOf({ atEyes, t, hers, child, old, drunk, struck, shut }: FacePoint): Eye {
  const larger = child.mul(PAINT_LOOK.youngFace.eyes).add(1);
  const x = atEyes.x.sub(PAINT_LOOK.eyeX).div(larger);
  const e = vec2(x, atEyes.y.div(larger).sub(hers.mul(0.06).add(0.03).mul(x)));
  const open = hers.mul(0.18).add(child.mul(0.24)).sub(old.mul(0.12)).sub(drunk.mul(0.34)).add(0.9).mul(less(0.55, struck));
  const reach = rest(squared(e.x.div(0.0152)));
  const lifted = open.mul(reach).mul(0.006).mul(less(9, e.x));
  const lower = open.mul(reach).mul(mm(-3.7));
  const upper = mix(lifted, lower, shut);
  return { e, lifted, upper, lower, reach, opening: within(upper.sub(e.y), t).mul(within(e.y.sub(lower), t)).mul(step(abs(e.x), 0.0152)) };
}

/** White, iris, pupil and a glint; then over the face the lids' shade, the eye in its opening, the crease and the lashes. */
function eyePainted({ p, t, iris, lips, hers, old, drunk, side, turn, shut }: FacePoint, { e, lifted, upper, lower, reach, opening }: Eye, skin: Rgb, under: Rgb): Rgb {
  const ball = e.sub(vec2(0, 0.001)).sub(turn);
  const r = length(ball);
  const white = mix(vec3(0.54, 0.49, 0.45), vec3(0.52, 0.34, 0.29), drunk.mul(0.7).add(old.mul(0.2))).mul(less(0.45, squared(e.x.div(0.0152))));
  const fibres = strandAt(vec2(atan(ball.y, ball.x).mul(0.004), r), t).mul(0.3).add(0.85);
  let eye: Rgb = mix(white, iris.rgb.mul(mix(1.15, 0.28, smoothstep(0.0026, 0.006, r))).mul(fibres), within(float(0.006).sub(r), max(t, 0.0004)));
  eye = eye.mul(less(0.96, within(float(0.0023).sub(r), max(t, 0.0003)))).mul(less(0.55, exp(max(upper.sub(e.y), 0).div(-0.0016))));
  eye = mix(eye, skin.mul(vec3(1, 0.62, 0.6)), spot(e, [-0.0136, -0.0004], [0.0019, 0.0016]).mul(0.8));
  const glint = vec2(p.x.sub(side.mul(PAINT_LOOK.eyeX)).sub(side.mul(turn.x)).add(0.0021), ball.y.sub(0.0021));
  eye = eye.add(exp(dot(glint, glint).negate().div(squared(max(0.001, t.mul(0.6))))).mul(min(1, float(0.0016).div(t))).mul(0.85));
  // From farther off the lashes' shade fills more of a pixel than their line does.
  eye = eye.mul(less(0.35, smoothstep(0.0008, 0.0026, t)));
  const shadow = lips.w.mul(band(e.y, upper, lifted.add(0.007), 0.0016)).mul(smoothstep(-0.1, 0.5, reach));
  const corners = within(float(0.0162).sub(abs(e.x)), 0.001);
  const crease = line(e.y.sub(lifted).sub(0.003).sub(hers.mul(0.0008)), 0.001, t).mul(smoothstep(-0.05, 0.35, reach));
  const lash = line(e.y.sub(mix(max(lifted, -0.0004), min(lower, 0.0004), shut)), hers.mul(0.0005).add(lips.w.mul(0.0007)).add(0.001), t).mul(corners);
  const wingtip = hers.mul(line(e.y.sub(0.001).sub(e.x.sub(0.0135).mul(0.55)), lips.w.mul(0.0005).add(0.0008), t)).mul(band(e.x, 0.0135, lips.w.mul(0.0025).add(0.0168), 0.001));
  let colour: Rgb = mix(under, skin.mul(vec3(0.52, 0.34, 0.36)), shadow.mul(0.75));
  colour = mix(colour, eye, opening).mul(less(old.mul(0.14).add(0.34), crease));
  colour = mix(colour, vec3(0.014, 0.009, 0.007), min(1, lash.mul(0.92).add(wingtip.mul(0.8))));
  return colour.mul(less(lips.w.mul(0.2).add(0.34), line(e.y.sub(min(lower, 0.0004)), 0.0007, t).mul(corners)));
}

/** The mouth at a point `m` over its parting line: its corners, how thick its lips are there (the upper without its bow), and its share of the point. */
type Mouth = { corner: Scalar; m: Scalar; fullTop: Scalar; under: Scalar; mouth: Scalar };

function mouthOf({ q, t, made, lips, hers, old, child, spirits }: FacePoint): Mouth {
  const { mouthY } = PAINT_LOOK;
  const corner = float(0.025).sub(hers.mul(0.002)).sub(child.mul(0.003)).mul(fract(made.z.mul(7)).mul(0.14).add(0.93));
  const aside = squared(clamp(q.x.div(corner), 0, 1));
  const m = q.y.sub(mouthY).add(spot(q, [0, mouthY], [0.005, 0.1]).mul(0.0009)).sub(spirits.mul(0.0018).add(0.0018).add(child.mul(PAINT_LOOK.youngFace.corners)).mul(aside));
  const full = made.y.mul(0.7).add(0.6).mul(hers.mul(0.26).add(0.9)).mul(less(0.38, old));
  const bow = less(0.26, bell(q.x.div(0.0028))).add(bell(q.x.sub(0.0058).div(0.003)).mul(0.1));
  const fullTop = full.mul(pow(float(1).sub(aside), 0.75)).mul(0.0062);
  const under = full.mul(pow(float(1).sub(aside), 0.6)).mul(0.0078);
  return { corner, m, fullTop, under, mouth: within(min(fullTop.mul(bow).sub(m), m.add(under)), max(t, float(0.0011).sub(lips.w.mul(0.0006)))).mul(within(corner.sub(q.x), 0.0008)) };
}

/** A bowed upper lip, a fuller lower one, the parting line between them and its corners. */
function mouthPainted({ p, q, t, lips, hers }: FacePoint, { corner, m, under, mouth }: Mouth, shade: Scalar, skin: Rgb, colour: Rgb): Rgb {
  const at = vec2(q.x, m);
  const lit = shade.mul(select(m.greaterThan(0), 0.8, 1)).mul(strandAt(p, t).mul(0.2).add(0.9)).mul(less(-0.3, spot(at, [0, under.mul(-0.45)], [0.011, 0.0018])));
  const lip = mix(lips.rgb, skin.mul(0.85), float(1).sub(hers).mul(0.35)).mul(lit);
  const parted = mix(mix(colour, lip, mouth), skin.mul(vec3(0.2, 0.1, 0.1)), line(m, 0.001, t).mul(within(corner.add(0.0008).sub(q.x), 0.0012)).mul(0.85));
  return parted.mul(less(0.35, spot(vec2(q.x.sub(corner), m), [0.0006, 0], [0.0028, 0.002])));
}

/** `paintFace` at `p` of slot `slot`'s face: its colour over bare skin, how much of it is wet (eyes, lips), and the relief its features add (m). */
type FacePaint = { colourOver: (skin: Rgb) => Rgb; wet: Scalar; relief: Scalar };

export function paintedFace(row: RowReader, slot: Int, word: Int, p: Vec2, t: Scalar): FacePaint {
  const face = facePoint(row, slot, word, p, t);
  const [eye, mouth, shade] = [eyeOf(face), mouthOf(face), shadeOf(face)];
  const lips = vec2(face.q.x, mouth.m);
  const [topLip, underLip] = [spot(lips, [0, mouth.fullTop.mul(0.5)], [mouth.corner.mul(0.7), mouth.fullTop.mul(0.8).add(0.0005)]), spot(lips, [0, mouth.under.mul(-0.5)], [mouth.corner.mul(0.65), mouth.under.mul(0.7).add(0.0005)])];
  return {
    colourOver: (skin) => mouthPainted(face, mouth, shade, skin, eyePainted(face, eye, skin, hairPainted(face, skinPainted(face, shade, skin, word)))),
    wet: max(eye.opening, face.lips.w.mul(0.35).add(0.35).mul(mouth.mouth)),
    relief: spot(eye.e, [0, 0], [mm(12.5), 0.007]).mul(0.0012).sub(spot(face.q, [0, PAINT_LOOK.philtrumY], [0.0032, 0.0065]).mul(0.0008)).add(topLip.add(underLip.mul(1.2)).mul(0.0014)),
  };
}

/** `FACE_FRAGMENT`'s colour over skin: the face's picture `ink` (its share of the point `weight`), the bruise, near the eye the paint in its place, and a sticking plaster. */
export function facedColour(skin: Rgb, ink: Rgb, weight: Scalar, p: Vec2, t: Scalar, word: Int, painted: (skin: Rgb) => Rgb, share: { near: Scalar; print: Scalar }): Rgb {
  const seen = bruised(skin.mul(mix(vec3(1), ink.mul(PAINT_LOOK.overSkin), weight)), skin, p, word);
  return plastered(mix(seen, mix(skin, painted(skin), share.print), share.near), p, t, word);
}

/** `hisHairEdge` and `herHairEdge`: how far (m) a head's rest point is into the painted hair, `ragged` (m) moving the edge. */
function hisHairEdge(p: Rgb, ragged: Scalar): Scalar {
  const { chin, tall, knots, line: heights } = hairEdges().his;
  const away = atan(abs(p.x), p.z);
  let edge: Scalar = float(heights[0]!);
  for (let k = 1; k < knots.length; k++) edge = mix(edge, heights[k]!, smoothstep(knots[k - 1]!, knots[k]!, away));
  return p.y.add(ragged).sub(chin).sub(edge.mul(tall));
}

function herHairEdge(p: Rgb, ragged: Scalar): Scalar {
  const { top, part, arc, side, eyes, back, backMost, corner, round, under } = hairEdges().hers;
  const edge = clamp(float(eyes).sub(p.y).mul(back), -backMost, backMost).add(side);
  const off = atan(p.x, p.z).mul(round).sub(max(0, p.z.div(length(p.xz))).mul(part));
  const over = p.y.add(ragged).sub(top).add(off.mul(off).mul(arc));
  const beside = atan(abs(p.x), p.z).sub(edge).mul(round).add(ragged.mul(0.3));
  return over.add(beside).add(length(vec2(over.sub(beside), corner))).mul(0.5).add(under);
}

/** `herParting`: how much of a point of her lofted hair is the scalp in her parting. */
export function partingAt(p: Rgb, pixel: Scalar): Scalar {
  const { top, part, partHalf, partBack } = hairEdges().hers;
  const half = max(pixel.mul(0.5), partHalf);
  const line = rest(smoothstep(half.mul(0.5), half.mul(1.5), abs(p.x.sub(part))));
  return faceNear(pixel).mul(line).mul(min(float(partHalf).div(half), 1)).mul(smoothstep(-partBack, -partBack + 0.02, p.z)).mul(step(top, p.y));
}

/** `HAIRLINE_FRAGMENT`'s two numbers at rest point `p` (`own`: the same point of her own build): how much of it is painted hair, and the strand there. */
export function hairlineAt(p: Rgb, own: Rgb, woman: Scalar, pixel: Scalar): { on: Scalar; strand: Scalar } {
  const lies = vec2(atan(p.x, p.z).mul(0.085), p.y);
  const strand = strandAt(lies, pixel);
  const ragged = strand.mul(0.45).add(strandAt(asNode(lies.mul(0.31).add(0.013), "vec2"), pixel).mul(0.55)).sub(0.5).mul(PAINT_LOOK.hair.ragged);
  const { hisFade, herFade } = PAINT_LOOK.hair;
  const grown = select(woman.greaterThan(0), smoothstep(herFade[0], herFade[1], herHairEdge(own, ragged)), smoothstep(hisFade[0], hisFade[1], hisHairEdge(p, ragged)));
  return { on: faceNear(pixel).mul(grown), strand };
}

/** How far along a bandage's turns rest point `p` is: `WRAP_FRAGMENT`'s `wrapTurn`. */
export const wrapTurnAt = (p: Rgb): Scalar => p.y.add(p.z.mul(0.22)).div(WRAP_LOOK.pitch);

/** `WRAP_FRAGMENT` on bare skin `wrapped` of which is a wrapped forearm: how much of the point is wrapped, the wrap's colour, and how far (m) its seams sink. */
export function wrapAt(p: Rgb, wrapped: Scalar, word: Int, pixel: Scalar, turn: Scalar, turnSpan: Scalar, rise: Scalar): { on: Scalar; colour: Rgb; sunk: Scalar } {
  const cast = marked(word, MARK.plaster);
  const [from, to] = [0, 1].map((end) => select(cast, WRAP_LOOK.cast[end]!, WRAP_LOOK.bandage[end]!));
  const on = smoothstep(0.3, 0.7, wrapped).mul(band(p.y, from!, to!, max(pixel, 0.0008)));
  const seam = rest(smoothstep(0, 0.16, abs(fract(turn).sub(0.5)))).mul(rest(smoothstep(0.2, 0.7, turnSpan)));
  const [plaster, linen] = [vec3(0.8, 0.79, 0.75).mul(rise.mul(0.1).add(0.92)), vec3(0.74, 0.68, 0.57).mul(less(0.3, seam))];
  return { on, colour: asNode(select(cast, plaster, linen), "vec3"), sunk: select(cast, 0, seam.mul(on).mul(0.0006)) };
}
