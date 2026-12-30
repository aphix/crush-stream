import * as THREE from "three";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { restFits } from "./dummy-fit.ts";
import { placeOver, type Seat } from "./dummy-lay.ts";
import { BODY_INDEX } from "./dummy-loft.ts";
import { HEAD, LEFT_ARM, RIGHT_ARM, TORSO, type Fit, type Place } from "./dummy-rig.ts";
import { JOINTS } from "./ragdoll-body.ts";

/** Keeps layers of laid cloth in their order between their corners too: flat triangles over round skin would let it through, most where a neck turns under them. */

/** How far (rad) a head turns and tips, and an arm goes up, in the postures cloth is cleared for. */
const [HEAD_TURN, HEAD_TIP, ARM_UP] = [1, 0.5, 1.9];
/** A point farther (m) out of a triangle than this is no part of what the cloth covers. */
const COVERED = 0.013;
/** Raising one corner tilts its neighbours' triangles: the layer is gone over this many times. */
const PASSES = 4;
/** A corner is raised at most twice what its face lacks. */
const LEAST_FACING = 0.5;
/** What lies farther (m) than this from a piece of cloth at rest never comes under it. */
const NEARBY = 0.05;

/** A posture: each bone that turns in it, about its joint. */
type Turned = ReadonlyMap<number, { by: THREE.Quaternion; joint: THREE.Vector3 }>;

function turned(...turns: readonly (readonly [bone: number, x: number, y: number, z: number])[]): Turned {
  return new Map(turns.map(([bone, x, y, z]) => {
    const [, , jx, jy, jz] = JOINTS.find((joint) => joint[1] === bone)!;
    return [bone, { by: new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)), joint: new THREE.Vector3(jx, jy, jz) }];
  }));
}

const POSTURES: readonly Turned[] = [
  turned(),
  turned([HEAD, 0, HEAD_TURN, 0]),
  turned([HEAD, 0, -HEAD_TURN, 0]),
  turned([HEAD, HEAD_TIP, 0, 0]),
  turned([HEAD, -HEAD_TIP, 0, 0]),
  turned([LEFT_ARM, 0, 0, -ARM_UP], [RIGHT_ARM, 0, 0, ARM_UP]),
];

const _moved = new THREE.Vector3();

/** `places` as `posture` carries them, three floats each. */
function carried(places: readonly Place[], posture: Turned): Float32Array {
  const out = new Float32Array(places.length * 3);
  for (const [i, [x, y, z, bone, share]] of places.entries()) {
    const bend = share > 0 ? posture.get(bone) : undefined;
    _moved.set(x, y, z);
    if (bend !== undefined) _moved.sub(bend.joint).applyQuaternion(bend.by).add(bend.joint);
    out[i * 3] = x + share * (_moved.x - x);
    out[i * 3 + 1] = y + share * (_moved.y - y);
    out[i * 3 + 2] = z + share * (_moved.z - z);
  }
  return out;
}

const _box = new THREE.Box3();
const _around = new THREE.Box3();
const _face = new THREE.Triangle();
const _out = new THREE.Vector3();
const _point = new THREE.Vector3();
const _shares = new THREE.Vector3();

/** How far (m) the triangle at `corners` of `cloth` must rise to stand `margin` over every one of `points` that it covers. */
function lackOver(cloth: Float32Array, corners: readonly number[], points: Float32Array, margin: number): number {
  _face.a.fromArray(cloth, corners[0]! * 3);
  _face.b.fromArray(cloth, corners[1]! * 3);
  _face.c.fromArray(cloth, corners[2]! * 3);
  _box.makeEmpty().expandByPoint(_face.a).expandByPoint(_face.b).expandByPoint(_face.c).expandByScalar(COVERED);
  if (_face.getArea() < 1e-9) return 0;
  _face.getNormal(_out);
  let lack = 0;
  for (let i = 0; i < points.length; i += 3) {
    if (points[i]! < _box.min.x || points[i]! > _box.max.x || points[i + 1]! < _box.min.y || points[i + 1]! > _box.max.y || points[i + 2]! < _box.min.z || points[i + 2]! > _box.max.z) continue;
    _point.fromArray(points, i);
    const off = _point.sub(_face.a).dot(_out);
    if (off + margin <= lack || off > COVERED) continue;
    _face.getBarycoord(_point.add(_face.a), _shares);
    if (_shares.x >= 0 && _shares.y >= 0 && _shares.z >= 0) lack = off + margin;
  }
  return lack;
}

/** What one build wears about the neck, laid from the skin out. */
export class Layers {
  private readonly under: Place[] = [];

  /** `fit`: the body everything is laid on; of its head only the neck counts, for a chin may rest on a collar. */
  constructor(fit: Fit) {
    // Every build's body is skinned by the man's weights (`paintBody`).
    const { neckWeight, hipWeight, shoulderWeight: armWeight } = restFits().man;
    const places: (Place | undefined)[] = [];
    for (let v = 0; v < BODY_VERTICES; v++) {
      const [x, y, z] = [fit.rest[v * 3]!, fit.rest[v * 3 + 1]!, fit.rest[v * 3 + 2]!];
      const [neck, arm] = [neckWeight[v]!, armWeight[v]!];
      if (neck >= 1 || arm >= 1 || hipWeight[v]! > 0) continue;
      const place: Place = arm > 0 ? [x, y, z, x < 0 ? LEFT_ARM : RIGHT_ARM, arm] : [x, y, z, neck > 0 ? HEAD : TORSO, neck];
      places[v] = place;
      this.under.push(place);
    }
    // A triangle's middle stands out between cloth's corners as a vertex does.
    for (let t = 0; t < BODY_INDEX.length; t += 3) {
      const [a, b, c] = [places[BODY_INDEX[t]!], places[BODY_INDEX[t + 1]!], places[BODY_INDEX[t + 2]!]];
      if (a !== undefined && b !== undefined && c !== undefined) this.under.push(middleOf(a, b, c));
    }
  }

  /** Lays `rows` of seats, top row first, `off` m out each, raised where they must be to stand `margin` m over all that was laid before in every posture, but by `most` m at the most (a collar no turned neck comes through stands off a still one like a funnel); from now on they are under what follows. */
  lay(rows: readonly (readonly Seat[])[], off: readonly (readonly number[])[], margin: number, most: number): Place[][] {
    const across = rows[0]!.length;
    const seats = rows.flat();
    const wanted = off.flat();
    const offs = wanted.slice();
    const triangles: number[][] = [];
    // Raised along its own way out, a corner rises less over a face that looks elsewhere.
    const facing: number[][] = [];
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let k = 0; k + 1 < across; k++) {
        const [a, b, d, c] = [r * across + k, r * across + k + 1, (r + 1) * across + k, (r + 1) * across + k + 1];
        for (const corners of [[a, b, d], [b, c, d]]) {
          triangles.push(corners);
          _face.setFromPointsAndIndices(seats.map((seat) => seat.at), corners[0]!, corners[1]!, corners[2]!).getNormal(_out);
          facing.push(corners.map((i) => Math.max(LEAST_FACING, seats[i]!.out.dot(_out))));
        }
      }
    }
    // At rest a point this far off the cloth is under it in no posture.
    _around.setFromPoints(seats.map((seat) => seat.at)).expandByScalar(NEARBY);
    const near = this.under.filter((place) => _around.containsPoint(_point.fromArray(place)));
    const unders = POSTURES.map((posture) => carried(near, posture));
    for (let pass = 0; pass < PASSES; pass++) {
      const places = seats.map((seat, i) => placeOver(seat, offs[i]!));
      const raised = offs.map(() => 0);
      for (const [p, posture] of POSTURES.entries()) {
        const cloth = carried(places, posture);
        for (const [t, corners] of triangles.entries()) {
          const lack = lackOver(cloth, corners, unders[p]!, margin);
          if (lack > 0) for (const [k, i] of corners.entries()) raised[i] = Math.max(raised[i]!, lack / facing[t]![k]!);
        }
      }
      for (const [i, by] of raised.entries()) offs[i] = Math.min(offs[i]! + by, wanted[i]! + most);
    }
    const laid = seats.map((seat, i) => placeOver(seat, offs[i]!));
    this.under.push(...laid);
    for (const [a, b, c] of triangles) this.under.push(middleOf(laid[a!]!, laid[b!]!, laid[c!]!));
    return rows.map((_, r) => laid.slice(r * across, (r + 1) * across));
  }
}

/** The middle of a laid triangle; it goes with the bone its corners share most. */
function middleOf(a: Place, b: Place, c: Place): Place {
  const most = b[4] > a[4] ? b : a;
  const mean = (k: 0 | 1 | 2 | 4): number => (a[k] + b[k] + c[k]) / 3;
  return [mean(0), mean(1), mean(2), (c[4] > most[4] ? c : most)[3], mean(4)];
}
