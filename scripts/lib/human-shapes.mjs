// The dummy's three bodies as MakeHuman shapes: which targets each is mixed from, the skin made plain where clothes and faces are painted, and how each stands on the ragdoll's joints.
import * as THREE from "three";
import { blended, readBase, readTarget, readWeights } from "./makehuman.mjs";
import { capped, grown, neighboursOf, partsOf, relax, roundOver, stretchOver } from "./mesh-patch.mjs";
import { FACE_BONES, posed } from "./human-pose.mjs";
import { formFace } from "./face-form.mjs";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const TALL = 1.74;
/** The base's middle line is within this (dm) of x = 0; its face is what of the head is this far (dm) ahead. */
const MIDDLE = 1e-6;
const FACE_FRONT = 0.6;
/** How much of the shoulder's cap goes with the arm, and the faint tails of a share. */
const CAP_SHARE = 0.5;
const TAIL = 0.04;
/** The ball of the foot: the toes' skin is all of the foot ahead of a line this far (dm) behind their joints. */
const BALL_BACK = 0.12;

const MACRO = "macrodetails/";
/** A target there is for the left and the right each. */
const both = (name, weight) => ({ [name.replace("*", "l")]: weight, [name.replace("*", "r")]: weight });

/** The base's lips (dm): the front of the face between these heights, this far out; the nose's tip and the middle of its bridge on its middle line. */
const LIPS = { low: 6.47, high: 6.8, half: 0.3, front: 1.2 };
const [NOSE_TIP, BRIDGE_MIDDLE] = [6.96, 7.24];
/** A socket is all the skin within this many times the eyeball's radius of its middle, the pocket behind the lids with it. */
const SOCKET = 1.2;

/** Every body stands this far (m) farther back than MakeHuman's, whose middle is ahead of its feet: the rig's boxes are about z = 0. */
const BACK = 0.045;
/** Hips, knees and ankles on the rig's leg line, the feet's middles under the rig's feet; a shoe's toe ends `up` (m) over its sole, as blunt as a superellipse of power `blunt`, `reach` as far ahead as the toes were. */
const LEGS = { hip: vec(0.103, 0.9, -0.035), knee: vec(0.1, 0.435, 0.004), ankle: vec(0.099, 0.075, 0.016), toesOut: 0.18, toe: { up: 0.045, blunt: 1.7, reach: 1.55 } };
/** Heads a little wider than life, to be read from ten metres; hers the least: on her slim neck and shoulders more is a round face. */
const HIS_HEAD = [1.08, 1, 1.02];
const STOUT_HEAD = [1.1, 1, 1.02];
const HER_HEAD = [1.06, 1, 1.01];

/** What each body is mixed from (MakeHuman's targets and their weights) and where its shoulder, elbow, wrist and hand go (m). */
export const SHAPES = {
  slenderMan: {
    mix: {
      [`${MACRO}caucasian-male-young`]: 1,
      [`${MACRO}universal-male-young-averagemuscle-averageweight`]: 0.2,
      [`${MACRO}universal-male-young-maxmuscle-averageweight`]: 0.85,
      [`${MACRO}proportions/male-young-averagemuscle-averageweight-idealproportions`]: 0.7,
      "torso/torso-vshape-incr": 0.45,
      "measure/measure-waist-circ-incr": 0.05,
      "torso/torso-scale-horiz-incr": 0.7,
      "nose/nose-scale-horiz-incr": 0.2,
      "torso/torso-scale-depth-incr": 0.4,
      "torso/torso-muscle-pectoral-incr": 0.4,
      ...both("armslegs/*-upperleg-scale-horiz-decr", 1),
      ...both("armslegs/*-lowerleg-muscle-incr", 0.3),
      ...both("armslegs/*-lowerleg-fat-incr", 0.8),
      ...both("armslegs/*-upperleg-fat-decr", 0.1),
      "torso/torso-muscle-dorsi-incr": 0.4,
      "neck/neck-scale-horiz-incr": 0.2,
      "neck/neck-scale-depth-incr": 0.5,
      "head/head-fat-decr": 0.2,
    },
    stand: { ...LEGS, shoulder: vec(0.216, 1.319, -0.008), elbow: vec(0.226, 1.08, -0.004), wrist: vec(0.247, 0.803, 0), palmDown: vec(0.06, -1, 0).normalize(), fan: 0.02, head: HIS_HEAD },
  },
  slenderWoman: {
    mix: {
      [`${MACRO}caucasian-female-young`]: 1,
      [`${MACRO}universal-female-young-averagemuscle-averageweight`]: 1,
      [`${MACRO}proportions/female-young-averagemuscle-averageweight-idealproportions`]: 0.7,
      "breast/female-young-averagemuscle-averageweight-mincup-maxfirmness": 1,
      "neck/neck-scale-horiz-decr": 0.6,
      "neck/neck-scale-depth-decr": 0.3,
      "head/head-fat-decr": 0.4,
      "head/head-oval": 0.4,
      "head/head-invertedtriangular": 0.25,
      ...both("cheek/*-cheek-volume-decr", 0.15),
      ...both("cheek/*-cheek-bones-incr", 0.15),
      "nose/nose-point-width-decr": 0.5,
      "nose/nose-width1-decr": 0.4,
      "nose/nose-width2-decr": 0.4,
      "nose/nose-width3-decr": 0.25,
      "nose/nose-flaring-decr": 0.2,
      "chin/chin-width-decr": 0.6,
      "chin/chin-triangle": 0.5,
      ...both("armslegs/*-upperarm-shoulder-muscle-decr", 1),
    },
    // `reach`: from sole to crown (dm) with a rounder head: the form of this one's must not stretch the rest of her.
    stand: { ...LEGS, reach: 16.1389, hip: vec(0.1, 0.9, -0.035), ankle: vec(0.098, 0.075, 0.03), shoulder: vec(0.216, 1.342, -0.002), elbow: vec(0.224, 1.075, -0.004), wrist: vec(0.224, 0.83, 0), palmDown: vec(0.06, -1, 0).normalize(), hand: 0.172, fan: 0.02, head: HER_HEAD },
    face: { deep: 0.95 },
  },
  obeseMan: {
    mix: {
      [`${MACRO}caucasian-male-young`]: 1,
      [`${MACRO}universal-male-young-averagemuscle-maxweight`]: 1.9,
      "stomach/stomach-tone-decr": 1,
      "stomach/stomach-pregnant-incr": 0.6,
      "torso/torso-scale-horiz-incr": 1,
      "torso/torso-scale-depth-incr": 1.4,
      "hip/hip-scale-horiz-incr": 1,
      "hip/hip-scale-depth-incr": 0.2,
      "measure/measure-waist-circ-incr": 0.5,
      "measure/measure-bust-circ-incr": 0.4,
      "head/head-fat-incr": 1,
      "neck/neck-double-incr": 0.8,
      "neck/neck-scale-horiz-incr": 1,
      "neck/neck-scale-depth-incr": 0.8,
      ...both("armslegs/*-upperarm-fat-incr", 0),
      ...both("armslegs/*-lowerarm-fat-incr", 0.5),
      ...both("armslegs/*-upperleg-fat-incr", 0),
      ...both("armslegs/*-lowerleg-fat-incr", 0.5),
      ...both("cheek/*-cheek-volume-incr", 0.6),
    },
    stand: { ...LEGS, hip: vec(0.1, 0.9, -0.028), shoulder: vec(0.2205, 1.342, 0.008), elbow: vec(0.23, 1.075, 0.002), wrist: vec(0.255, 0.803, 0.01), palmDown: vec(0.04, -1, 0).normalize(), fan: 0.02, head: STOUT_HEAD },
  },
};

/** The macro targets of somebody of `sex` at `age` (MakeHuman's baby is 1, its child 10, its young 25), `weight` of them. */
const ofAge = (weight, sex, age) => ({ [`${MACRO}caucasian-${sex}-${age}`]: weight, [`${MACRO}universal-${sex}-${age}-averagemuscle-averageweight`]: weight });
const YOUNG_LEGS = { ...LEGS, toe: { ...LEGS.toe, reach: 1.45 } };
/** Their palms are where the man's is, so that a hand closes round what it holds and is held as his does. */
const YOUNG_STAND = { ...YOUNG_LEGS, shoulder: vec(0.194, 1.312, -0.006), elbow: vec(0.217, 1.077, -0.004), wrist: vec(0.2475, 0.8045, 0), palmDown: vec(0.06, -1, 0).normalize(), hand: 0.18, fan: 0.02 };
const FLAT_CHEST = { "torso/torso-muscle-pectoral-decr": 1 };
/** The body of 8 and of 14 years: half a boy's and half a girl's, and of a grown-up's share the man's thin one alone, so nobody under age has muscles or a bust. */
const CHILD_BODY = { ...FLAT_CHEST, ...ofAge(1 / 9, "male", "baby"), ...ofAge(1 / 9, "female", "baby"), ...ofAge(7 / 18, "male", "child"), ...ofAge(7 / 18, "female", "child"), ...both("armslegs/*-upperarm-shoulder-muscle-decr", 1) };
const TEEN_BODY = { ...FLAT_CHEST, "torso/torso-scale-horiz-decr": 0.5, ...ofAge(11 / 30, "male", "child"), ...ofAge(11 / 30, "female", "child"), [`${MACRO}caucasian-male-young`]: 4 / 15, [`${MACRO}universal-male-young-minmuscle-averageweight`]: 4 / 15, ...both("armslegs/*-upperarm-shoulder-muscle-decr", 1) };
/** At 3: a baby's and a child's; its legs are short, so its hips and the fork are lower on it by `drop` (m) than a man's. */
const TODDLER_BODY = { ...FLAT_CHEST, ...ofAge(7 / 18, "male", "baby"), ...ofAge(7 / 18, "female", "baby"), ...ofAge(1 / 9, "male", "child"), ...ofAge(1 / 9, "female", "child"), ...both("armslegs/*-upperarm-shoulder-muscle-decr", 1) };
const TODDLER_STAND = { ...YOUNG_STAND, hip: vec(0.103, 0.84, -0.035), drop: 0.06, shoulder: vec(0.178, 1.268, -0.006), head: [1.1, 1.04, 1.05] };
/** A man's mouth and chin are this far (m) under his nose's tip, on the front of his face, ahead of this z (m): the same skin is a child's. */
const HIS_PLACES = [0.035, 0.068];
const FACE_AHEAD = 0.07;
/** The ends of a nostril (m): out from the nose's middle and behind its tip; both at most `UNDER_NOSE` under it. */
const NOSTRIL_ENDS = [{ out: 0.0061, back: 0.0056 }, { out: 0.004, back: 0.012 }];
const UNDER_NOSE = 0.012;
/** Their noses' tips are this far (m) ahead, a grown man's 0.131: MakeHuman's boys poke their heads out. */
const YOUNG_TIP = 0.142;
/** As wide as lies between a man's head and a woman's at 17, so that nobody's narrows overnight at 18. */
const TEEN_HEAD = [1.06, 1.046, 1.07];
const CHEEKS = (weight) => ({ ...both("cheek/*-cheek-volume-incr", weight) });
/** People under age, drawn on the man's topology: one body for a boy and a girl of an age, and each their own head. */
export const YOUNG = {
  boy3: { mix: TODDLER_BODY, head: { ...ofAge(7 / 9, "male", "baby"), ...ofAge(2 / 9, "male", "child"), ...CHEEKS(0.4) }, stand: TODDLER_STAND, face: { deep: 1.2, wide: 1.6, snub: 0.0014, sockets: 1.7 } },
  girl3: { mix: TODDLER_BODY, head: { ...ofAge(7 / 9, "female", "baby"), ...ofAge(2 / 9, "female", "child"), ...CHEEKS(0.4) }, stand: TODDLER_STAND, face: { deep: 1.2, wide: 1.6, snub: 0.0014, sockets: 1.7 } },
  boy8: { mix: CHILD_BODY, head: { ...ofAge(2 / 9, "male", "baby"), ...ofAge(7 / 9, "male", "child"), ...CHEEKS(0.7) }, stand: { ...YOUNG_STAND, head: [1.2, 1.08, 1.1] }, face: { deep: 1.1, wide: 1.33, snub: 0.0014, sockets: 1.35 } },
  girl8: { mix: CHILD_BODY, head: { ...ofAge(2 / 9, "female", "baby"), ...ofAge(7 / 9, "female", "child"), ...CHEEKS(0.7) }, stand: { ...YOUNG_STAND, head: [1.2, 1.08, 1.1] }, face: { deep: 1.1, wide: 1.33, snub: 0.0014, sockets: 1.35 } },
  boy14: { mix: TEEN_BODY, head: { ...ofAge(11 / 15, "male", "child"), ...ofAge(4 / 15, "male", "young"), ...CHEEKS(0.4) }, stand: { ...YOUNG_STAND, shoulder: vec(0.194, 1.314, -0.006), elbow: vec(0.217, 1.078, -0.004), wrist: vec(0.2475, 0.8035, 0), head: TEEN_HEAD }, face: { deep: 1.05, wide: 1.15, snub: 0.0005, sockets: 1.33 } },
  girl14: { mix: TEEN_BODY, head: { ...ofAge(11 / 15, "female", "child"), ...ofAge(4 / 15, "female", "young"), ...CHEEKS(0.4) }, stand: { ...YOUNG_STAND, shoulder: vec(0.194, 1.314, -0.006), elbow: vec(0.217, 1.078, -0.004), wrist: vec(0.2475, 0.8035, 0), head: TEEN_HEAD }, face: { deep: 1.05, wide: 1.15, snub: 0.0005, sockets: 1.33 } },
};

/** The fork of the legs on the base mesh (dm): the skin within `half` of the middle from `low` up to `front`, and to `back` behind, which cloth spans. */
const FORK = { half: 0.32, low: -0.55, front: 0.2, back: 1.5 };

const centreOf = (positions, vertices) => vertices.reduce((sum, v) => sum.add(vec().fromArray(positions, v * 3)), vec()).multiplyScalar(1 / vertices.length);

/** The vertices of `from` that few straight lines from outside the body reach: the mouth's inside and the nostrils. */
function hidden(positions, quads, from) {
  const corners = [];
  const wanted = new Set(from);
  for (const quad of quads) if (quad.some((v) => wanted.has(v))) for (const t of [[0, 1, 2], [0, 2, 3]]) corners.push(t.map((k) => vec().fromArray(positions, quad[k] * 3)));
  const ways = [];
  for (let up = -3; up <= 2; up++) for (let across = -4; across <= 4; across++) ways.push(vec(across * 0.3, up * 0.3, 1).normalize());
  const ray = new THREE.Ray();
  const hit = vec();
  return from.filter((v) => {
    let free = 0;
    for (const way of ways) {
      ray.origin.fromArray(positions, v * 3).addScaledVector(way, 2e-4);
      ray.direction.copy(way);
      if (!corners.some(([a, b, c]) => ray.intersectTriangle(a, b, c, false, hit) !== null)) free++;
    }
    return free <= 3;
  });
}

/** The foot's own way forward: level, from its ankle over its second toe. */
const footWay = (ankle, toe) => toe.clone().sub(ankle).setY(0).normalize();

/** A shoe's toe in place of the toes (`patch`; its new skin's vertices are `used`, from its `rim`, the ball of the foot, to its middle): the rim drawn forward along the foot, narrowing and sinking to a blunt round end. */
function toeBox(positions, { patch, rim, used, at }, ankle, toe, { up, blunt, reach }) {
  const way = footWay(ankle, toe);
  const aside = vec(way.z, 0, -way.x);
  const inFoot = (v) => {
    const p = vec().fromArray(positions, v * 3).sub(ankle);
    return vec(p.dot(aside), p.y, p.dot(way));
  };
  const spots = rim.map((v) => ({ turn: Math.atan2(at(v)[1], at(v)[0]), p: inFoot(v) })).sort((a, b) => a.turn - b.turn);
  const rimZ = spots.reduce((sum, { p }) => sum + p.z, 0) / spots.length;
  const ahead = rimZ + reach * (Math.max(...patch.map((v) => inFoot(v).z)) - rimZ);
  const floor = Math.min(...spots.map(({ p }) => p.y));
  const [left, right] = [Math.min(...spots.map(({ p }) => p.x)), Math.max(...spots.map(({ p }) => p.x))];
  const tip = vec((left + right) / 2, floor + up, ahead);
  const onRim = (turn) => {
    const next = spots.findIndex((spot) => spot.turn > turn);
    const [a, b] = [spots.at(next <= 0 ? -1 : next - 1), spots[next < 0 ? 0 : next]];
    const round = (to) => (to + 4 * Math.PI) % (2 * Math.PI);
    return a.p.clone().lerp(b.p, round(turn - a.turn) / (round(b.turn - a.turn) || 1));
  };
  for (const v of used) {
    const [x, y] = at(v);
    const along = ((1 - Math.hypot(x, y)) * Math.PI) / 2;
    const [forward, wide] = [Math.sin(along) ** (2 / blunt), Math.cos(along) ** (2 / blunt)];
    const p = onRim(Math.atan2(y, x));
    const start = p.z;
    p.lerp(tip, 1 - wide);
    p.z = start + (ahead - start) * forward;
    vec().copy(ankle).addScaledVector(aside, p.x).addScaledVector(way, p.z).setY(ankle.y + p.y).toArray(positions, v * 3);
  }
}

/** Hidden skin that reaches under this height (dm) is the mouth's inside, the rest the nostrils'. */
const MOUTH_UNDER = 6.8;
/** Skin of the head behind this (dm) that the mouth's inside runs on into is its inside too: the two meet only over the lips. */
const BEHIND_LIPS = 1.35;
function cavity(near, positions, seeds) {
  const all = new Set(seeds);
  for (const v of all) for (const u of near[v]) if (positions[u * 3 + 2] < BEHIND_LIPS && positions[v * 3 + 2] < BEHIND_LIPS) all.add(u);
  return all;
}
/** Of `patch`, the vertex ahead of `centre` nearest its way straight ahead. */
const frontOf = (positions, centre, patch) => patch.filter((v) => positions[v * 3 + 2] > centre.z).reduce((best, v) => (awayFrom(positions, centre, v) < awayFrom(positions, centre, best) ? v : best));
const awayFrom = (positions, centre, v) => Math.hypot(positions[v * 3] - centre.x, positions[v * 3 + 1] - centre.y);
/** The vertex on the front of the face's middle line nearest `height` (dm). */
const lipsLine = (positions, count, height) => Array.from({ length: count }, (_, v) => v).filter((v) => Math.abs(positions[v * 3]) < MIDDLE && positions[v * 3 + 2] > 1.4).reduce((best, v) => (Math.abs(positions[v * 3 + 1] - height) < Math.abs(positions[best * 3 + 1] - height) ? v : best));

/** What of the base mesh is made plain, as lists of vertices: found once, on the base itself. The toes' quads are replaced in it. */
async function plainParts(base, near, count) {
  const { positions, quads, verticesOf } = base;
  const ofTarget = async (name) => (await readTarget(name)).vertices.filter((v) => v < count);
  const eyes = ["helper-l-eye", "helper-r-eye"].map((name) => {
    const ball = verticesOf(name);
    const centre = centreOf(positions, ball);
    const radius = Math.max(...ball.map((v) => centre.distanceTo(vec().fromArray(positions, v * 3))));
    const socket = Array.from({ length: count }, (_, v) => v).filter((v) => centre.distanceTo(vec().fromArray(positions, v * 3)) < radius * SOCKET);
    return { ball, centre, socket: grown(near, socket, 3) };
  });
  const lips = Array.from({ length: count }, (_, v) => v).filter((v) => positions[v * 3 + 1] > 6 && positions[v * 3 + 1] < 7.15 && Math.abs(positions[v * 3]) < 0.4 && positions[v * 3 + 2] > 0.2);
  const inside = partsOf(near, hidden(positions, quads, lips));
  const isMouth = (part) => part.some((v) => positions[v * 3 + 1] < MOUTH_UNDER);
  const isLip = (v) => Math.abs(positions[v * 3]) < LIPS.half && positions[v * 3 + 1] > LIPS.low && positions[v * 3 + 1] < LIPS.high && positions[v * 3 + 2] > LIPS.front;
  const onMiddle = (height) => lipsLine(positions, count, height);
  return {
    eyes,
    mouth: { patch: [...new Set([...cavity(near, positions, inside.filter(isMouth).flat()), ...Array.from({ length: count }, (_, v) => v).filter(isLip)])], tip: onMiddle(NOSE_TIP), bridge: onMiddle(BRIDGE_MIDDLE) },
    eye: frontOf(positions, eyes[0].centre, eyes[0].socket),
    nostrils: inside.filter((part) => !isMouth(part)),
    ears: await Promise.all(["ears/l-ear-wing-incr", "ears/r-ear-wing-incr"].map(async (name) => grown(near, await ofTarget(name), 1))),
    nipples: partsOf(near, grown(near, await ofTarget("breast/nipple-size-incr"), 3)),
    navel: partsOf(near, grown(near, await ofTarget("stomach/stomach-navel-in"), 3)),
    fork: Array.from({ length: count }, (_, v) => v).filter((v) => Math.abs(positions[v * 3]) < FORK.half && positions[v * 3 + 1] > FORK.low && positions[v * 3 + 1] < (positions[v * 3 + 2] < 0.3 ? FORK.back : FORK.front)),
    toes: ["l", "r"].map((side) => {
      const [ankle, big, little] = ["ankle", "toe-1-1", "toe-5-1"].map((name) => centreOf(positions, verticesOf(`joint-${side}-${name}`)));
      // Square to the line of the toes' joints, which runs back to the little one.
      const across = little.clone().sub(big).setY(0).normalize();
      const way = vec(-across.z, 0, across.x).multiplyScalar(side === "l" ? 1 : -1);
      const ball = big.clone().sub(ankle).dot(way) - BALL_BACK;
      const patch = Array.from({ length: count }, (_, v) => v).filter((v) => {
        const p = vec().fromArray(positions, v * 3).sub(ankle);
        return Math.sign(p.x + ankle.x) === Math.sign(ankle.x) && p.y < 1 && p.dot(way) > ball;
      });
      const cap = capped(positions, base.quads, patch);
      base.quads = cap.quads;
      return { side, patch, ...cap };
    }),
  };
}

/** The bodies on the base's topology, the three grown ones (`shapes`) and those under age (`young`): each one's x >= 0 half (m) stood on the rig. */
export async function humanShapes() {
  const base = await readBase();
  const count = Math.max(...base.quads.flat()) + 1;
  const weights = await readWeights();
  const parts = await plainParts(base, neighboursOf(count, base.quads), count);
  const near = neighboursOf(count, base.quads);
  /** The body mixed from `mix`, stood as `stand` says. */
  const stood = async (mix, stand) => {
    const positions = await blended(base.positions, mix);
    let [low, high] = [Infinity, -Infinity];
    for (let v = 0; v < count; v++) [low, high] = [Math.min(low, positions[v * 3 + 1]), Math.max(high, positions[v * 3 + 1])];
    const metres = TALL / (stand.reach ?? high - low);
    for (let i = 0; i < positions.length; i++) positions[i] = (positions[i] - (i % 3 === 1 ? low : 0)) * metres - (i % 3 === 2 ? BACK : 0);
    for (const part of parts.nostrils) stretchOver(positions, near, part);
    roundOver(positions, near, base.quads, parts.mouth.patch);
    for (const part of parts.ears) roundOver(positions, near, base.quads, part);
    for (const part of [...parts.nipples, ...parts.navel, parts.fork]) roundOver(positions, near, base.quads, part);
    for (const toes of parts.toes) toeBox(positions, toes, centreOf(positions, base.verticesOf(`joint-${toes.side}-ankle`)), centreOf(positions, base.verticesOf(`joint-${toes.side}-toe-2-1`)), stand.toe);
    for (const { ball, socket } of parts.eyes) {
      roundOver(positions, near, base.quads, socket);
      const centre = centreOf(positions, ball);
      const radius = Math.max(...ball.map((v) => centre.distanceTo(vec().fromArray(positions, v * 3))));
      for (const v of socket) {
        const out = vec().fromArray(positions, v * 3).sub(centre);
        if (out.length() < radius) out.setLength(radius).add(centre).toArray(positions, v * 3);
      }
    }
    const P = posed(positions, count, weights, (joint) => centreOf(positions, base.verticesOf(joint)).toArray(), stand);
    for (let v = 0; v < count; v++) if (Math.abs(base.positions[v * 3]) < 1e-6) P[v * 3] = 0;
    return P;
  };
  const head = shareOf(weights, count, FACE_BONES);
  const [shapes, young] = [{}, {}];
  for (const [name, { mix, stand }] of Object.entries(SHAPES)) shapes[name] = await stood(mix, stand);
  for (const [name, { mix, head: headMix, stand }] of Object.entries(YOUNG)) {
    const own = await stood(headMix, stand);
    const back = [0, 0, YOUNG_TIP - own[parts.mouth.tip * 3 + 2]];
    young[name] = (await stood(mix, stand)).map((at, i) => at + Math.min(1, head[Math.floor(i / 3)]) * (own[i] + back[i % 3] - at));
  }
  const every = [...Object.values(shapes), ...Object.values(young)];
  const human = { base, count, weights, shapes, young };
  const { arm } = sharesOf(human);
  const { triangles } = halfOf(human);
  // The same share for all: a cut in the cloth is placed on his skin and must run as evenly on hers.
  const armpit = armpitOf(shapes.slenderMan, near, arm);
  for (const P of every) relax(P, near, triangles, armpit, ARMPIT);
  alignHeights(human);
  const his = shapes.slenderMan;
  const underTip = (P, v) => P[parts.mouth.tip * 3 + 1] - P[v * 3 + 1];
  const front = Array.from({ length: count }, (_, v) => v).filter((v) => his[v * 3] === 0 && head[v] > 0.99 && his[v * 3 + 2] > FACE_AHEAD);
  const places = [parts.mouth.tip, ...HIS_PLACES.map((under) => front.reduce((best, v) => (Math.abs(underTip(his, v) - under) < Math.abs(underTip(his, best) - under) ? v : best)))];
  const faceOf = new Map([...Object.entries(young), ["slenderWoman", shapes.slenderWoman]].map(([name, P]) => [P, { ...(YOUNG[name] ?? SHAPES[name]).face, under: places.map((v) => [underTip(his, v), underTip(P, v)]) }]));
  for (const P of every) formFace(P, head, { ...faceOf.get(P), tip: vec().fromArray(P, parts.mouth.tip * 3), bridgeY: P[parts.mouth.bridge * 3 + 1], eye: vec().fromArray(P, parts.eye * 3), isHers: P === shapes.slenderWoman, isGrown: Object.values(shapes).includes(P), triangles });
  // A thigh's skin past the middle would go with the other leg.
  for (const P of every) for (let v = 0; v < count; v++) if (base.positions[v * 3] > 1e-6) P[v * 3] = Math.max(P[v * 3], OWN_SIDE);
  // Under the nose, where a nostril is painted: without a vertex at each end of it the underside is one level step, and the paint slips along it.
  const [, tipY, tipZ] = [0, 1, 2].map((k) => shapes.slenderMan[parts.mouth.tip * 3 + k]);
  const underNose = Array.from({ length: count }, (_, v) => v).filter((v) => { const y = shapes.slenderMan[v * 3 + 1]; return head[v] > 0.99 && y < tipY && y > tipY - UNDER_NOSE; });
  const nostrils = NOSTRIL_ENDS.map(({ out, back }) => {
    const off = (v) => Math.hypot(shapes.slenderMan[v * 3] - out, shapes.slenderMan[v * 3 + 2] - tipZ + back);
    return underNose.reduce((best, v) => (off(v) < off(best) ? v : best));
  });
  human.landmarks = new Set([parts.eye, parts.mouth.tip, ...nostrils]);
  return human;
}

/** The armpit: the skin shared by arm and trunk under `top` (m), with `rings` of its neighbours, eased out up to `high`; an arm brought down crams it. */
const ARMPIT = { top: 1.29, high: 1.35, low: 1.08, rings: 5, passes: 120, sinks: 0.15 };
function armpitOf(P, near, arm) {
  const shared = Array.from(arm.keys()).filter((v) => arm[v] > 0.02 && arm[v] < 0.98 && P[v * 3 + 1] > ARMPIT.low && P[v * 3 + 1] < ARMPIT.top);
  const out = new Float64Array(arm.length);
  let ring = new Set(shared);
  for (let k = 0; k <= ARMPIT.rings; k++) {
    for (const v of ring) out[v] = Math.max(out[v], (1 - k / (ARMPIT.rings + 1)) * Math.min(1, Math.max(0, (ARMPIT.high - P[v * 3 + 1]) / (ARMPIT.high - ARMPIT.top))));
    ring = new Set([...ring].flatMap((v) => near[v]));
  }
  return out;
}

/** One half's skin keeps this far (m) from the middle. */
const OWN_SIDE = 0.0003;
/** Heights are evened over this much (m) of a limb at a time. */
const ALIGN_BAND = 0.03;

/** Where a short sleeve ends (m) the armpit's eased skin is not evenly high round the arm: there each vertex goes to his height itself, whole over the middle two of these. */
const SLEEVE_ENDS = [1.12, 1.15, 1.27, 1.31];
function sleeved(y) {
  const [from, whole, still, to] = SLEEVE_ENDS;
  return Math.min(1, Math.max(0, Math.min((y - from) / (whole - from), (to - y) / (to - still))));
}

/**
 * Clothes are cut at the man's heights (a sleeve's end, a trouser's), vertex for vertex: along each limb the other bodies' vertices are moved up or down, evenly round it, until the same skin is as high as his.
 * Below the elbow only up to where the build's own wrist is.
 */
function alignHeights({ count, weights, shapes, young }) {
  const [name] = Object.keys(shapes);
  const his = shapes[name];
  for (const [other, own] of Object.entries({ ...shapes, ...young })) {
    if (other === name) continue;
    const [elbow, wrist] = [SHAPES[name].stand.elbow.y, SHAPES[name].stand.wrist.y];
    const lift = (SHAPES[other] ?? YOUNG[other]).stand.wrist.y - wrist;
    const wanted = { arm: (y) => lift * Math.min(1, Math.max(0, (elbow - y) / (elbow - wrist))), leg: (y) => -(YOUNG[other]?.stand.drop ?? 0) * Math.min(1, Math.max(0, (y - LEGS.knee.y) / (LEGS.hip.y - LEGS.knee.y))) };
    for (const [limb, bones] of [["arm", /^(upperarm|lowerarm|wrist|metacarpal|finger).*\.L$/], ["leg", /^(upperleg|lowerleg|foot|toe).*\.L$/]]) {
      const share = shareOf(weights, count, bones);
      const whole = [];
      for (let v = 0; v < count; v++) if (share[v] > 0.98) whole.push(v);
      const offAt = (y) => {
        let [sum, all] = [0, 0];
        for (const v of whole) {
          const near = 1 - Math.abs(his[v * 3 + 1] - y) / ALIGN_BAND;
          if (near > 0) [sum, all] = [sum + near * (own[v * 3 + 1] - his[v * 3 + 1]), all + near];
        }
        return all === 0 ? null : sum / all;
      };
      const [low, high] = whole.reduce(([a, b], v) => [Math.min(a, his[v * 3 + 1]), Math.max(b, his[v * 3 + 1])], [Infinity, -Infinity]);
      // Sampled down the limb once; the blend over it takes its end's.
      const steps = Math.ceil((high - low) / (ALIGN_BAND / 3));
      const moves = Array.from({ length: steps + 1 }, (_, k) => {
        const y = low + (k * (high - low)) / steps;
        return wanted[limb](y) - offAt(y);
      });
      for (let v = 0; v < count; v++) {
        if (share[v] === 0) continue;
        const at = Math.min(steps, Math.max(0, ((his[v * 3 + 1] - low) / (high - low)) * steps));
        const k = Math.min(steps - 1, Math.floor(at));
        own[v * 3 + 1] += share[v] * (moves[k] + (at - k) * (moves[k + 1] - moves[k]));
        if (limb === "arm") own[v * 3 + 1] += share[v] * sleeved(his[v * 3 + 1]) * (his[v * 3 + 1] - own[v * 3 + 1]);
      }
    }
  }
}

/** How much of each vertex goes with the bones whose names match `bones`. */
function shareOf(weights, count, bones) {
  const out = new Float64Array(count);
  for (const [bone, pairs] of weights) if (bones.test(bone)) for (const [v, w] of pairs) if (v < count) out[v] = Math.min(1, out[v] + w);
  return out;
}

/** The mesh's x >= 0 half as triangles (every shape is a mirror image of itself), and whether a vertex is on the line it is cut along. */
export function halfOf({ base }) {
  const { positions, quads } = base;
  const triangles = quads.filter((quad) => quad.every((v) => positions[v * 3] > -MIDDLE)).flatMap(([a, b, c, d]) => (d === undefined ? [[a, b, c]] : [[a, b, c], [a, c, d]]));
  return { triangles, isMiddle: (v) => Math.abs(positions[v * 3]) < MIDDLE };
}

/** By vertex of the x >= 0 half: how much of it is hand, head, face and breast, and the shares its skin is drawn by: the arm's, the forearm's of the arm and the shin's of the leg. */
export function sharesOf({ base, count, weights }) {
  const sum = (bones) => shareOf(weights, count, bones);
  const hand = sum(/^(wrist|metacarpal|finger).*\.L$/);
  const head = sum(FACE_BONES);
  const forearm = sum(/^(lowerarm|wrist|metacarpal|finger).*\.L$/);
  const [upperArm, cap] = [sum(/^upperarm.*\.L$/), sum(/^shoulder01\.L$/)];
  const shin = sum(/^(lowerleg|foot|toe).*\.L$/);
  const thigh = sum(/^upperleg.*\.L$/);
  // A share near none or all is none or all, and what is between fills the span: garments ask who is wholly the arm's.
  const spanned = (share) => Math.min(1, Math.max(0, (share - TAIL) / (1 - 2 * TAIL)));
  const of = (part, rest) => part.map((p, v) => (p === 0 ? 0 : spanned(p / (p + rest[v]))));
  return {
    hand,
    head,
    face: head.map((share, v) => (base.positions[v * 3 + 2] > FACE_FRONT ? share : 0)),
    breast: sum(/^breast\.L$/),
    arm: upperArm.map((p, v) => spanned(p + forearm[v] + CAP_SHARE * cap[v])),
    elbow: of(forearm, upperArm),
    knee: of(shin, thigh),
  };
}
