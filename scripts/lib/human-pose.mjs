// A MakeHuman body cleaned for paint and stood on the ragdoll's joints: arms and legs straight down, fingers straight, palms to the thighs, feet flat.
import * as THREE from "three";

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

/** The crown's height and a hand's length from the wrist's crease (m), but for a build that has its own. */
const HEAD_TOP = 1.74;
const HAND = 0.19;

/** One bone's move: a point `p` is scaled by `stretch` along `axis` from `from`, turned and carried to `to`. */
function carry(from, to, turn = new THREE.Quaternion(), axis = null, stretch = 1, size = 1) {
  return (p, out) => {
    out.copy(p).sub(from);
    if (axis !== null) out.addScaledVector(axis, (stretch - 1) * out.dot(axis));
    return out.multiplyScalar(size).applyQuaternion(turn).add(to);
  };
}

const between = (a, b) => new THREE.Quaternion().setFromUnitVectors(a, b);
/** `turn` as its swing of `axis` alone, and the rest: the twist about `axis` that comes first. */
function swingAndTwist(turn, axis) {
  const swing = between(axis, axis.clone().applyQuaternion(turn));
  return { swing, twist: swing.clone().invert().multiply(turn) };
}

/** The rotation that takes the frame (`along`, `ahead`) onto (`alongTo`, `aheadTo`). */
function frameTurn(along, ahead, alongTo, aheadTo) {
  const basis = (a, b) => {
    const x = a.clone().normalize();
    const y = b.clone().addScaledVector(x, -b.dot(x)).normalize();
    return new THREE.Matrix4().makeBasis(x, y, vec().crossVectors(x, y));
  };
  return new THREE.Quaternion().setFromRotationMatrix(basis(alongTo, aheadTo).multiply(basis(along, ahead).transpose()));
}

/**
 * The bones' moves that stand a body on the rig, for its x > 0 side. `joint(name)`: a joint's place on the body (m). `stand`: where this build's shoulder, elbow, wrist and fingertips, hip, knee and ankle go, and how big its head is drawn.
 */
function movesOf(joint, stand) {
  const moves = new Map();
  // The head grows about its crown; the neck's bones share that.
  const crown = vec(0, HEAD_TOP, joint("joint-head").z);
  const size = vec(...stand.head);
  const headMove = (p, out) => out.copy(p).sub(crown).multiply(size).add(crown);
  moves.set("head", headMove);
  for (const [bone, share] of [["neck01", 0.2], ["neck02", 0.5], ["neck03", 0.8]]) {
    const whole = vec();
    moves.set(bone, (p, out) => {
      headMove(p, whole);
      return out.copy(p).lerp(whole, share);
    });
  }
  const [shoulder, elbow, wrist] = [joint("joint-l-shoulder"), joint("joint-l-elbow"), joint("joint-l-hand")];
  const shift = stand.shoulder.clone().sub(shoulder);
  moves.set("clavicle.L", (p, out) => out.copy(p).addScaledVector(shift, 0.35));
  moves.set("shoulder01.L", (p, out) => out.copy(p).addScaledVector(shift, 0.8));
  const [upper, upperTo] = [elbow.clone().sub(shoulder), stand.elbow.clone().sub(stand.shoulder)];
  const [fore, foreTo] = [wrist.clone().sub(elbow), stand.wrist.clone().sub(stand.elbow)];
  const [upperAxis, foreAxis] = [upper.clone().normalize(), fore.clone().normalize()];
  const [index, little] = [joint("joint-l-finger-2-1"), joint("joint-l-finger-5-1")];
  const knuckles = index.clone().add(little).multiplyScalar(0.5);
  const tip = joint("joint-l-finger-3-4");
  const long = wrist.distanceTo(joint("joint-l-finger-3-1")) + joint("joint-l-finger-3-1").distanceTo(joint("joint-l-finger-3-2")) + joint("joint-l-finger-3-2").distanceTo(joint("joint-l-finger-3-3")) + joint("joint-l-finger-3-3").distanceTo(tip);
  const handSize = (stand.hand ?? HAND) / (long + 0.008);
  const handTurn = frameTurn(knuckles.clone().sub(wrist), index.clone().sub(little), stand.palmDown, vec(0, 0, 1));
  // The forearm swings straight to its line, and turns about it as far as the hand must: evenly from the elbow to the wrist.
  const foreSwing = between(foreAxis, foreTo.clone().normalize());
  const { twist } = swingAndTwist(handTurn.clone().multiply(foreSwing.clone().invert()), foreTo.clone().normalize());
  const upperTurn = between(upperAxis, upperTo.clone().normalize());
  const upperMove = carry(shoulder, stand.shoulder, upperTurn, upperAxis, upperTo.length() / upper.length());
  moves.set("upperarm01.L", upperMove).set("upperarm02.L", upperMove);
  const foreMove = (share) => carry(elbow, stand.elbow, new THREE.Quaternion().slerp(twist, share).multiply(foreSwing), foreAxis, foreTo.length() / fore.length());
  moves.set("lowerarm01.L", foreMove(0.25)).set("lowerarm02.L", foreMove(0.7));
  const handMove = carry(wrist, stand.wrist, handTurn, null, 1, handSize);
  moves.set("wrist.L", handMove);
  for (let k = 1; k <= 4; k++) moves.set(`metacarpal${k}.L`, handMove);
  // The thumb keeps its way with the hand; each finger is laid straight down from its own knuckle.
  for (let k = 1; k <= 3; k++) moves.set(`finger1-${k}.L`, handMove);
  for (let finger = 2; finger <= 5; finger++) {
    const chain = [1, 2, 3, 4].map((k) => joint(`joint-l-finger-${finger}-${k}`));
    const at = handMove(chain[0], vec());
    // The fingers' middles draw together from the knuckles down.
    const down = stand.palmDown.clone().add(vec(0, 0, (finger - 3.5) * stand.fan)).normalize();
    for (let k = 0; k < 3; k++) {
      const along = chain[k + 1].clone().sub(chain[k]);
      const turn = between(along.clone().normalize().applyQuaternion(handTurn), down).multiply(handTurn);
      moves.set(`finger${finger}-${k + 1}.L`, carry(chain[k], at.clone(), turn, null, 1, handSize));
      at.addScaledVector(down, along.length() * handSize);
    }
  }
  const [hip, knee, ankle] = [joint("joint-l-upper-leg"), joint("joint-l-knee"), joint("joint-l-ankle")];
  const limb = (from, end, fromTo, endTo) => {
    const [is, goes] = [end.clone().sub(from), endTo.clone().sub(fromTo)];
    return carry(from, fromTo, between(is.clone().normalize(), goes.clone().normalize()), is.clone().normalize(), goes.length() / is.length());
  };
  const thigh = limb(hip, knee, stand.hip, stand.knee);
  const shin = limb(knee, ankle, stand.knee, stand.ankle);
  moves.set("upperleg01.L", thigh).set("upperleg02.L", thigh).set("lowerleg01.L", shin).set("lowerleg02.L", shin);
  // The foot stays flat: it only turns about the upright and stands on the floor.
  const ahead = joint("joint-l-toe-2-1").sub(ankle).setY(0).normalize();
  moves.set("foot.L", carry(ankle, vec(stand.ankle.x, ankle.y, stand.ankle.z), between(ahead, vec(Math.sin(stand.toesOut), 0, Math.cos(stand.toesOut)))));
  return moves;
}

/** The head's bones: the skull's, the jaw's and the face's muscles. */
export const FACE_BONES = /^(head|eye|jaw|levator|oculi|orbicularis|oris|risorius|special|temporalis|tongue)/;

/** Bones whose skin goes with another's: all the face's with the head, the toes with the foot, the hips' with the trunk. */
function leaderOf(bone, moves) {
  if (moves.has(bone)) return bone;
  if (bone.startsWith("toe")) return "foot.L";
  if (FACE_BONES.test(bone)) return "head";
  return null;
}

/** `positions` (m) stood as `stand` says: the x >= 0 half alone, by its bones' moves. */
export function posed(positions, count, weights, jointAt, stand) {
  const still = (p, out) => out.copy(p);
  const moves = movesOf((name) => vec(...jointAt(name)), stand);
  const out = new Float64Array(count * 3);
  const whole = new Float64Array(count);
  const [p, q] = [vec(), vec()];
  for (const [bone, pairs] of weights) {
    if (bone.endsWith(".R")) continue;
    const leader = leaderOf(bone, moves);
    const move = leader === null ? still : moves.get(leader);
    for (const [v, w] of pairs) {
      if (v >= count || positions[v * 3] < -1e-6) continue;
      move(p.fromArray(positions, v * 3), q);
      for (let k = 0; k < 3; k++) out[v * 3 + k] += w * q.getComponent(k);
      whole[v] += w;
    }
  }
  for (let v = 0; v < count; v++) if (whole[v] > 0) for (let k = 0; k < 3; k++) out[v * 3 + k] /= whole[v];
  return out;
}
