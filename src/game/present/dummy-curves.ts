import { smooth } from "./dummy-rig.ts";

/** Her heel rises this far (m) per metre behind the ball of her foot: its back about 7 cm off the floor. */
const HEEL_PITCH = 0.4;
/** The ball of her foot, as a share of the sole's length from heel to toe. */
const BALL_AT = 0.62;
/** The sole is what lies under this height (m); the lift is whole up to `SOLE_TOP` and gone by the ankle. */
const SOLE_TOP = 0.05;
const LIFT_WHOLE_UNDER = 0.02;
const ANKLE_Y = 0.17;
/** A pointed toe: the toe narrows to this share of its spread at the tip, flattens by `TOE_FLATTEN` of its height there, and reaches `TOE_REACH` m further. */
const TOE_SPREAD = 0.4;
const TOE_FLATTEN = 0.35;
const TOE_REACH = 0.025;

/** Her feet in `rest` arched in place onto high heels: the heel lifted behind the ball, the toe drawn out to a point; the ankle stays. */
export function archFeet(rest: Float32Array): void {
  let [heel, toe] = [Infinity, -Infinity];
  for (let i = 1; i < rest.length; i += 3) {
    if (rest[i]! > SOLE_TOP) continue;
    heel = Math.min(heel, rest[i + 1]!);
    toe = Math.max(toe, rest[i + 1]!);
  }
  const ball = heel + BALL_AT * (toe - heel);
  let [across, n] = [0, 0];
  for (let i = 0; i < rest.length; i += 3) {
    if (rest[i + 1]! > SOLE_TOP || rest[i + 2]! < ball) continue;
    across += Math.abs(rest[i]!);
    n++;
  }
  const axis = across / n;
  for (let i = 0; i < rest.length; i += 3) {
    const [x, y, z] = [rest[i]!, rest[i + 1]!, rest[i + 2]!];
    if (y > ANKLE_Y) continue;
    const toward = Math.max(0, (z - ball) / (toe - ball)) ** 2;
    const side = Math.sign(x);
    rest[i] = side * (axis + (Math.abs(x) - axis) * (1 - (1 - TOE_SPREAD) * toward));
    rest[i + 1] = y * (1 - TOE_FLATTEN * toward) + Math.max(0, ball - z) * HEEL_PITCH * (1 - smooth(LIFT_WHOLE_UNDER, ANKLE_Y, y));
    rest[i + 2] = z + TOE_REACH * toward;
  }
  groundFeet(rest, ANKLE_Y);
}

/** The feet in `rest` lifted until their lowest point is y = 0 (a pointed toe is drawn down); the lift is whole under the sole and gone by `until` (m), above which nothing moves. */
function groundFeet(rest: Float32Array, until: number): void {
  let low = Infinity;
  for (let i = 0; i < rest.length; i += 3) if (rest[i + 1]! <= until) low = Math.min(low, rest[i + 1]!);
  if (low >= 0) return;
  for (let i = 0; i < rest.length; i += 3) if (rest[i + 1]! <= until) rest[i + 1] = rest[i + 1]! - low * (1 - smooth(LIFT_WHOLE_UNDER, until, rest[i + 1]!));
}
