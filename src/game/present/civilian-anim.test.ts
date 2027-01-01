import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ACTIVITY, ACTIVITY_OPEN_ENDED, ACTIVITY_SECONDS, ARREST, type ActivityName } from "../ai/civilians/civilian-activity.ts";
import { CAR_DOOR, carDoorOpenness, carDoorSpot } from "../ai/civilians/civilian-car-door.ts";
import { EVERYDAY_BODIES } from "../ai/openworld-traffic/traffic-constants.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { bPillarBand } from "../vehicle/car-lines.ts";
import { makeDoorGeometry } from "../vehicle/car-door-mesh.ts";
import { cantX, cantY, drawnSideX, glassX, roofAt } from "../vehicle/car-mesh.ts";
import { seatHip } from "../vehicle/car-seats.ts";
import { type BodyStyle, CAR_STYLES } from "../vehicle/car-variants.ts";
import { HELD, PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import { FURNISHING } from "../world/openworld/interior-kinds.ts";
import { FOREARM_LENGTH } from "./civilian-anim-rig.ts";
import { PoseSmoothing } from "./civilian-anim-smoothing.ts";
import { ankle, type Capture, clipAt, elbow, facing, FOREARM, gap, handTip, HEAD, hip, leaning, MINUS_X, PLUS_X, pointOn, posed, SHIN, THIGH, TIGHT, TORSO, UPPER_ARM, WALKING } from "./civilian-anim.test-util.ts";
import { HAND_LENGTH } from "./dummy-fit.ts";
import { type Bodies, NO_TABLE, poseHeld } from "./hand-grips.ts";
import { PARTS } from "./ragdoll-body.ts";

const FRAME_SECONDS = 1 / FRAME_HZ;
const wrist = (body: Capture, side: number): THREE.Vector3 => pointOn(body, FOREARM[side]!, new THREE.Vector3(0, -(FOREARM_LENGTH - HAND_LENGTH - PARTS[3].h[1]), 0));
const shoulder = (body: Capture, side: number): THREE.Vector3 => pointOn(body, UPPER_ARM[side]!, new THREE.Vector3(0, PARTS[2].h[1], 0));

describe("given a customer at a counter", () => {
  const COUNTER_TOPS = [0.9, 1.1] as const;
  const HAND_OVER_AT = 1;
  const TAKE_AT = 2.6;
  const REACH = 0.03;

  it.each(COUNTER_TOPS)("when the clip is at its hand-over at a %f m counter, then the hand that holds nothing is over the counter, a hand's breadth above it, half a metre ahead", (counter) => {
    const body = clipAt("buy", HAND_OVER_AT, { surface: counter });
    expect(handTip(body, MINUS_X).distanceTo(new THREE.Vector3(-0.1, counter + 0.08, 0.5))).toBeLessThan(REACH);
    expect(handTip(body, PLUS_X).y, "her other hand hangs").toBeLessThan(counter - 0.15);
  });

  it.each(COUNTER_TOPS)("when the clip is at its take at a %f m counter, then the hand that will hold the goods is out over it for them", (counter) => {
    const body = clipAt("buy", TAKE_AT, { surface: counter });
    expect(handTip(body, PLUS_X).distanceTo(new THREE.Vector3(0.1, counter + 0.14, 0.46))).toBeLessThan(REACH);
    expect(handTip(body, MINUS_X).y, "the hand she paid with is back").toBeLessThan(counter - 0.1);
  });
});

describe("given a walker at a door", () => {
  const PUSH_AT = 0.9;
  const HANDLE = new THREE.Vector3(0.1, 1, 0.62);

  it("when the clip is at its push, then her main hand is on the handle's height ahead of her and she leans into it", () => {
    const body = clipAt("door", PUSH_AT, WALKING);
    expect(handTip(body, PLUS_X).distanceTo(HANDLE)).toBeLessThan(0.03);
    expect(leaning(body, TORSO).z, "her torso leans forward").toBeGreaterThan(0.12);
  });

  it("when the clip is at its push, then her legs go on striding as they would without the door", () => {
    const body = clipAt("door", PUSH_AT, WALKING);
    const walk = posed(WALKING);
    for (const part of [...THIGH, ...SHIN, 10, 11]) expect(body.centres[part]!.distanceTo(walk.centres[part]!), `part ${part}`).toBeLessThan(TIGHT);
  });
});

describe("given a civilian sitting down on seats of each height the interiors publish", () => {
  const SEAT_TOPS = [0.7, 0.46, 0.44, 0.5] as const;
  const SEATED_LEG_Z = [0.26, 0.3] as const;
  /** The hip joint sits one thigh half-thickness over a seat's top. */
  const HIP_OVER_SEAT = 0.075;
  const ANKLE_HEIGHT = 0.08;
  const FIT = 0.005;
  /** A café set's tabletop from a sitter's hips (m): its near edge ahead and its underside. */
  const TABLE = { edge: 0.27, underside: 0.7 } as const;

  it.each(SEAT_TOPS)("when she has sat down on a %f m seat, then her hips rest on it and her feet are on the floor under her", (seat) => {
    const body = clipAt("sitDown", 1.2, { surface: seat });
    for (const side of [MINUS_X, PLUS_X]) {
      expect(hip(body, side).y, `hip ${side}`).toBeCloseTo(seat + HIP_OVER_SEAT, 2);
      expect(Math.abs(ankle(body, side).y - ANKLE_HEIGHT), `ankle ${side} off the floor`).toBeLessThan(FIT);
      expect(Math.abs(ankle(body, side).z - SEATED_LEG_Z[side]!), `ankle ${side} ahead of the hip`).toBeLessThan(0.01);
    }
  });

  it.each(SEAT_TOPS)("when she sits on a %f m seat a while, then her hips and feet are where they were when she sat", (seat) => {
    const sat = clipAt("sitDown", 1.2, { surface: seat });
    const sitting = clipAt("sit", 4, { surface: seat });
    for (const side of [MINUS_X, PLUS_X]) {
      expect(hip(sitting, side).distanceTo(hip(sat, side))).toBeLessThan(FIT);
      expect(ankle(sitting, side).distanceTo(ankle(sat, side))).toBeLessThan(FIT);
    }
  });

  it.each(SEAT_TOPS)("when she sits on a %f m seat, then each hand lies on her own thigh above the knee, palm flat to it, and passes under a café table's top", (seat) => {
    const body = clipAt("sit", 0.5, { surface: seat });
    for (const side of [MINUS_X, PLUS_X]) {
      const from = hip(body, side);
      const along = pointOn(body, THIGH[side]!, new THREE.Vector3(0, -PARTS[6].h[1], 0)).sub(from).normalize();
      const tip = handTip(body, side).sub(from);
      const down = tip.dot(along);
      expect(down, `fingertip ${side} down the thigh (m)`).toBeGreaterThan(seat > 0.6 ? 0.12 : 0.3);
      expect(down, `fingertip ${side} down the thigh (m)`).toBeLessThan(0.4);
      tip.addScaledVector(along, -down);
      expect(Math.sqrt(tip.y * tip.y + tip.z * tip.z), `fingertip ${side} over the bone (m)`).toBeCloseTo(0.143, 2);
      expect(tip.y, `fingertip ${side} on top of the thigh`).toBeGreaterThan(0);
      const palm = new THREE.Vector3(side === PLUS_X ? -1 : 1, 0, 0).applyQuaternion(body.turns[FOREARM[side]!]!);
      // Against the thigh's own top, not the floor: from a bar stool the thigh slopes 60 degrees, and a hand flat on it slopes too.
      expect(-palm.dot(facing(body, THIGH[side]!)), `palm ${side} to the top of the thigh (1: flat on it)`).toBeGreaterThan(0.9);
      const table = clipAt("sit", 0.5, { surface: 0.47 });
      const arm = [elbow(table, side), handTip(table, side)] as const;
      const atEdge = arm[0].lerp(arm[1], (TABLE.edge - arm[0].z) / (arm[1].z - arm[0].z)).y;
      expect(atEdge + PARTS[3].h[0], `forearm ${side} under the tabletop at its edge (m)`).toBeLessThan(TABLE.underside);
    }
  });

  it("when she watches TV on the sofa, then her back is at its back and not in it, and a hand with nothing in it lies on her thigh, whatever she shifts", () => {
    const { seatHeight, seatAhead, depth, height } = FURNISHING.sofa;
    /** The front of the sofa's back, 0.42 m thick, from where she sat down (m). */
    const cushion = -depth / 2 + 0.42 - seatAhead!;
    for (let clock = 0; clock < 45; clock += 1.5) {
      const body = clipAt("watch", clock, { surface: seatHeight });
      const spine = Array.from({ length: 9 }, (_, at) => pointOn(body, TORSO, new THREE.Vector3(0, PARTS[0].h[1] * (at / 4 - 1), -PARTS[0].h[2]))).filter(({ y }) => y < height);
      const nearest = Math.min(...spine.map(({ z }) => z)) - cushion;
      expect(nearest, `${clock} s: from her back to the sofa's (m)`).toBeGreaterThan(-0.03);
      expect(nearest, `${clock} s: from her back to the sofa's (m)`).toBeLessThan(0.1);
      for (const side of [MINUS_X, PLUS_X]) {
        const tip = handTip(body, side).sub(hip(body, side));
        const along = pointOn(body, THIGH[side]!, new THREE.Vector3(0, -PARTS[6].h[1], 0)).sub(hip(body, side)).normalize();
        const over = tip.addScaledVector(along, -tip.dot(along));
        expect(Math.sqrt(over.y * over.y + over.z * over.z), `${clock} s: fingertip ${side} over the bone (m)`).toBeLessThan(0.17);
      }
    }
  });

  it("when he sits at a café table with a cup, then it is held over the tabletop and a sip brings it to his face; petting, it stays in that hand and the other one pets", () => {
    const seat = { surface: 0.47 };
    const held = handTip(clipAt("sit", 0.5, { ...seat, held: HELD.cup }), PLUS_X);
    expect(held.y, "the hand with the cup over the floor (m): the top is at 0.74").toBeGreaterThan(0.8);
    expect(held.z, "and ahead of his hips").toBeGreaterThan(0.25);
    const sipping = handTip(clipAt("sit", 0.5, { ...seat, held: HELD.cup, use: 0.5 }), PLUS_X);
    expect(sipping.y - held.y, "how far a sip lifts the hand (m)").toBeGreaterThan(0.2);
    const petting = clipAt("kneel", 2, { held: HELD.cup });
    expect(handTip(petting, MINUS_X).y, "the petting hand is the lower one").toBeLessThan(handTip(petting, PLUS_X).y - 0.1);
  });

  it("when he sips, standing or at a café table, then the cup's rim is at his lips and his fingers are farther from his eyes than it is", () => {
    const rim = new THREE.Vector3(0, 0.067, -0.042);
    const headAt = (body: Capture, x: number, y: number, z: number): THREE.Vector3 => pointOn(body, HEAD, new THREE.Vector3(x - PARTS[HEAD].c[0], y - PARTS[HEAD].c[1], z - PARTS[HEAD].c[2]));
    for (const [name, body] of [["standing", posed({ held: HELD.cup, use: 0.5 })], ["seated", clipAt("sit", 0.5, { surface: 0.47, held: HELD.cup, use: 0.5 })]] as const) {
      const cup = new THREE.Matrix4();
      const drawn: Bodies = { partPoint: (_row, part, rest, out) => out.copy(pointOn(body, part, rest.clone().sub(new THREE.Vector3(...PARTS[part]!.c)))), closeHand: () => {}, palmRest: (_row, out) => void out.set(PALM_OUT, PALM_UP, 0) };
      expect(poseHeld(drawn, 0, HELD.cup, { yaw: 0, use: 0.5, left: 1, table: NO_TABLE, atBall: false }, cup), "control: it is in his hand").toBe(true);
      const edge = rim.clone().applyMatrix4(cup);
      expect(edge.distanceTo(headAt(body, 0, 1.556, 0.116)), `${name}: the rim from his mouth (m)`).toBeLessThan(0.04);
      for (const side of [-1, 1]) {
        const eye = headAt(body, side * 0.037, 1.61, 0.115);
        expect(handTip(body, PLUS_X).distanceTo(eye), `${name}: his fingertips from the eye at ${side} (m), against the rim's`).toBeGreaterThan(edge.distanceTo(eye));
      }
    }
  });

  it("when she sits down, then the pelvis sinks while the feet stay where they are", () => {
    const standing = clipAt("sitDown", 0.2, { surface: 0.46 });
    const halfway = clipAt("sitDown", 0.6, { surface: 0.46 });
    expect(hip(halfway, PLUS_X).y, "hips are lower halfway").toBeLessThan(hip(standing, PLUS_X).y - 0.08);
    expect(Math.abs(ankle(halfway, PLUS_X).y - ANKLE_HEIGHT), "halfway her feet are on the floor").toBeLessThan(FIT);
  });

  it("when she sits on a stoop's third step, then her hips are on it and her back leans over her knees", () => {
    const body = clipAt("sitSteps", 5, { surface: 0.54 });
    expect(hip(body, PLUS_X).y).toBeCloseTo(0.54 + HIP_OVER_SEAT, 2);
    expect(Math.abs(ankle(body, PLUS_X).y - ANKLE_HEIGHT)).toBeLessThan(FIT);
    expect(leaning(body, TORSO).z, "leaning forward").toBeGreaterThan(0.3);
  });

  it("when she has stood up, then she stands as she would have standing still", () => {
    const stood = clipAt("standUp", ACTIVITY_SECONDS.standUp, { surface: 0.46 });
    const standing = posed({});
    expect(gap(stood, standing).distance).toBeLessThan(TIGHT);
    expect(gap(stood, standing).angle).toBeLessThan(TIGHT);
  });

  it("when she sits down, sits and stands up, then each clip starts in the pose the one before it ended in", () => {
    const seat = { surface: 0.46 };
    const sat = clipAt("sitDown", ACTIVITY_SECONDS.sitDown, seat);
    for (const next of ["sit", "sitSteps", "standUp"] as const) {
      const starting = clipAt(next, 0, seat);
      expect(gap(sat, starting).distance, `${next} start`).toBeLessThan(TIGHT);
      expect(gap(sat, starting).angle, `${next} start`).toBeLessThan(TIGHT);
    }
  });
});

describe("given two civilians bumping", () => {
  const STAGGER_AT = 0.12;

  it("when the stagger is at its deepest with the partner on her +x side, then her chest has turned away from him and her near arm flung forward", () => {
    const body = clipAt("bump", STAGGER_AT, { hasPartner: true, bearing: 1 });
    expect(facing(body, TORSO).x, "chest turned to -x").toBeLessThan(-0.35);
    expect(handTip(body, PLUS_X).z, "near arm flung forward").toBeGreaterThan(0.35);
  });

  it("when the partner is on her -x side, then the same stagger is turned the other way", () => {
    const body = clipAt("bump", STAGGER_AT, { hasPartner: true, bearing: -1 });
    expect(facing(body, TORSO).x, "chest turned to +x").toBeGreaterThan(0.35);
    expect(handTip(body, MINUS_X).z, "near arm flung forward").toBeGreaterThan(0.35);
  });
});

describe("given a fist fight", () => {
  const PARTNER_ON_PLUS_X = { hasPartner: true, bearing: 0.5 } as const;

  it("when the swing is at its strike, then her fist is at a face's height almost an arm's length ahead", () => {
    const body = clipAt("swing", 0.3, PARTNER_ON_PLUS_X);
    expect(handTip(body, PLUS_X).distanceTo(new THREE.Vector3(0.1, 1.47, 0.95))).toBeLessThan(0.03);
  });

  it("when the swing goes from its wind-up to its strike, then the fist travels forward", () => {
    const windUp = handTip(clipAt("swing", 0.18, PARTNER_ON_PLUS_X), PLUS_X);
    const strike = handTip(clipAt("swing", 0.3, PARTNER_ON_PLUS_X), PLUS_X);
    expect(strike.z - windUp.z).toBeGreaterThan(0.4);
  });

  it("when she blocks, then both fists guard her head and her feet are planted in a crouch", () => {
    const body = clipAt("block", 1, PARTNER_ON_PLUS_X);
    for (const side of [MINUS_X, PLUS_X]) {
      expect(handTip(body, side).y, `fist ${side} at her head`).toBeGreaterThan(1.45);
      expect(Math.abs(ankle(body, side).y - 0.08), `ankle ${side}`).toBeLessThan(0.01);
    }
    expect(hip(body, PLUS_X).y, "crouched").toBeLessThan(0.8);
  });

  it("when she is hit from her +x side, then her head snaps to -x, and later her hand is at her cheek", () => {
    const snapped = clipAt("hit", 0.1, PARTNER_ON_PLUS_X);
    expect(facing(snapped, HEAD).x, "head snapped away").toBeLessThan(-0.6);
    const holding = clipAt("hit", 0.5, PARTNER_ON_PLUS_X);
    expect(handTip(holding, PLUS_X).distanceTo(new THREE.Vector3(0.1, 1.52, 0.4))).toBeLessThan(0.04);
  });

  it("when she is hit from her -x side, then her head snaps to +x", () => {
    const snapped = clipAt("hit", 0.1, { hasPartner: true, bearing: -0.5 });
    expect(facing(snapped, HEAD).x).toBeGreaterThan(0.6);
  });
});

describe("given two civilians talking and a loner standing about", () => {
  it("when she talks, then her main hand rises in a gesture her walk would not make", () => {
    const gesturing = clipAt("talk", 2);
    expect(handTip(gesturing, PLUS_X).y - elbow(gesturing, PLUS_X).y, "forearm up").toBeGreaterThan(0.15);
    const resting = clipAt("talk", 0);
    expect(handTip(resting, PLUS_X).y - elbow(resting, PLUS_X).y, "forearm down at the start").toBeLessThan(0);
  });

  it("when a left-handed civilian talks, then the gesture is on her -x side", () => {
    const gesturing = clipAt("talk", 2, { variant: 1 });
    expect(handTip(gesturing, MINUS_X).y - elbow(gesturing, MINUS_X).y).toBeGreaterThan(0.15);
  });

  it("when she looks at her partner on her +x side, then her head has turned to +x", () => {
    const body = clipAt("talk", 2, { hasPartner: true, bearing: 0.8 });
    expect(facing(body, HEAD).x).toBeGreaterThan(0.4);
  });

  it("when her gaze is on something to her -x side while she talks to a partner on her +x side, then her head has turned to -x: what she senses wins over the partner", () => {
    const body = clipAt("talk", 2, { hasPartner: true, bearing: 0.8, gazed: true, gazeYaw: -1 });
    expect(facing(body, HEAD).x).toBeLessThan(-0.4);
  });

  it("when her gaze asks her head to turn 170 degrees, then it turns no farther than 90: she looks over her shoulder, not behind her", () => {
    for (const side of [-1, 1]) {
      const head = facing(clipAt("idle", 0, { gazed: true, gazeYaw: side * ((170 * Math.PI) / 180) }), HEAD);
      expect(head.z, `side ${side}: not facing behind her`).toBeGreaterThan(-0.1);
      expect(head.x * side, `side ${side}: turned that way`).toBeGreaterThan(0.9);
    }
  });

  it("when a loner has stood about a while, then she scratches her head with her main hand", () => {
    const body = clipAt("idle", 10.5);
    expect(handTip(body, PLUS_X).distanceTo(new THREE.Vector3(0.1, 1.66, 0.1))).toBeLessThan(0.04);
  });

  it("when two loners stand about the same moment, then their fidgets are out of step", () => {
    const first = clipAt("idle", 10.5, { variant: 0 });
    const second = clipAt("idle", 10.5, { variant: 0b1010101010 });
    expect(gap(first, second).distance).toBeGreaterThan(0.05);
  });
});

describe("given an arrest: a suspect cuffed, the cop who holds her and walks her off", () => {
  /** The pinned cuffed pose's wrists (m, her body frame). */
  const CUFFED_WRISTS = [new THREE.Vector3(-0.09, 0.93, -0.215), new THREE.Vector3(0.09, 0.93, -0.215)] as const;
  const ON_IT = 0.03;
  /** Walking, her stride's bob and counter-turn move her hands this far (m) about where they stay behind her back. */
  const STRIDE_SWAY = 0.09;
  const LED_AWAY = { ...WALKING, clock: 3 } as const;

  it("when she is cuffed, then her wrists are together behind her back at her hips, as the pinned pose has them", () => {
    const body = clipAt("cuffed", 3);
    for (const side of [MINUS_X, PLUS_X]) {
      expect(wrist(body, side).distanceTo(CUFFED_WRISTS[side]!), `wrist ${side}`).toBeLessThan(ON_IT);
      expect(handTip(body, side).z, `hand ${side} behind her back`).toBeLessThan(-0.15);
    }
  });

  it("when she is led away cuffed, then her hands stay behind her back and her legs stride as her walk does", () => {
    const body = clipAt("cuffed", LED_AWAY.clock, LED_AWAY);
    const walk = posed(WALKING);
    for (const side of [MINUS_X, PLUS_X]) expect(wrist(body, side).distanceTo(CUFFED_WRISTS[side]!), `wrist ${side}`).toBeLessThan(STRIDE_SWAY);
    for (const part of [...THIGH, ...SHIN, 10, 11]) expect(body.centres[part]!.distanceTo(walk.centres[part]!), `part ${part}`).toBeLessThan(TIGHT);
  });

  it("when she is being cuffed, then her main arm goes behind her first, the other after it, and she ends in the cuffed pose", () => {
    const midway = clipAt("cuffing", 0.75);
    expect(wrist(midway, PLUS_X).distanceTo(CUFFED_WRISTS[PLUS_X]), "main wrist cuffed").toBeLessThan(ON_IT);
    expect(wrist(midway, MINUS_X).distanceTo(CUFFED_WRISTS[MINUS_X]), "other wrist still on its way").toBeGreaterThan(0.1);
    const done = clipAt("cuffing", ACTIVITY_SECONDS.cuffing);
    const cuffed = clipAt("cuffed", 0);
    expect(gap(done, cuffed).distance).toBeLessThan(TIGHT);
    expect(gap(done, cuffed).angle).toBeLessThan(TIGHT);
  });

  /** The cop who cuffs her, where the law stands him, `clock` s into it. */
  const cuffer = (clock: number, variant = 0) => clipAt("arresting", clock, { x: ARREST.cuffAside, z: -ARREST.cuffBehind, yaw: Math.atan2(-ARREST.cuffAside, ARREST.cuffBehind), variant });

  // mutation: sed -i 's/cuffBehind: 0.5, cuffAside: 0.32,/cuffBehind: 0.3, cuffAside: 0.1,/' src/game/ai/civilians/civilian-activity.ts
  it.each([0, 1])("when the cop of handedness %i takes hold of her and the cuffs go on, then he stands upright and their heads are never nearer than 0.45 m", (variant) => {
    for (let clock = 0; clock <= 3; clock += 0.05) {
      const cop = cuffer(clock, variant);
      for (const suspect of [clipAt("cuffing", Math.min(clock, ACTIVITY_SECONDS.cuffing)), clipAt("cuffed", clock)]) expect(cop.centres[HEAD]!.distanceTo(suspect.centres[HEAD]!), `head to head at ${clock.toFixed(2)} s (m)`).toBeGreaterThan(0.45);
      expect(leaning(cop, TORSO).y, `his back at ${clock.toFixed(2)} s`).toBeGreaterThan(0.995);
    }
  });

  it("when the cop half behind her works the cuffs, then each of his hands is on her wrist on its side", () => {
    const suspect = clipAt("cuffed", 3);
    const cop = cuffer(0.6);
    for (const side of [MINUS_X, PLUS_X]) expect(handTip(cop, side).distanceTo(wrist(suspect, side)), `hand ${side}`).toBeLessThan(0.04);
  });

  it.each([0, 1])("when the cop of handedness %i walks her off, then his right hand holds her left upper arm and his left swings free", (variant) => {
    const cop = clipAt("escorting", 2, { ...WALKING, variant });
    const suspect = clipAt("cuffed", 2, { ...WALKING, x: -ARREST.escortAcross, z: ARREST.escortAhead });
    const upperArm = new THREE.Line3(shoulder(suspect, PLUS_X), elbow(suspect, PLUS_X));
    const holding = handTip(cop, MINUS_X);
    expect(upperArm.closestPointToPoint(holding, true, new THREE.Vector3()).distanceTo(holding), "his right hand from her arm").toBeLessThan(0.11);
    const free = handTip(cop, PLUS_X);
    expect(upperArm.closestPointToPoint(free, true, new THREE.Vector3()).distanceTo(free), "his left hand from her arm").toBeGreaterThan(0.2);
  });
});

describe("given a civilian getting into and out of a car by its driver's door, she stands on the door spot facing the car", () => {
  /** The H-point's seat top over the ground: a 0.47 m H-point less the hip's 0.075 m. */
  const SEAT_TOP = 0.395;
  const FLOOR = 0.34;
  const CAR = { surface: SEAT_TOP, floor: FLOOR } as const;
  /** Door-spot frame (x left, z toward the car, y up): where the seat's hips are, and the pinned reach points on a sedan's door (whose seat is the nearest in height) at the instants below. */
  const SEAT_HIPS = new THREE.Vector3(0.4, 0.47, 1.05);
  const OUTER_HANDLE_SHUT = new THREE.Vector3(0.22, 0.762, 0.5854);
  const INNER_HANDLE_SHUT = new THREE.Vector3(0.75, 0.66, 0.679);
  const INNER_HANDLE_PULLING = new THREE.Vector3(0.7419, 0.66, 0.6397);
  const INNER_HANDLE_PUSHING = new THREE.Vector3(0.7389, 0.66, 0.6028);
  const OUTER_PANEL_SHOVING = new THREE.Vector3(0.1595, 0.79, 0.16);
  const HAND_ON_IT = 0.04;
  const FIT = 0.03;
  const middleOfHips = (body: Capture): THREE.Vector3 => hip(body, MINUS_X).add(hip(body, PLUS_X)).multiplyScalar(0.5);
  const middleOfAnkles = (body: Capture): THREE.Vector3 => ankle(body, MINUS_X).add(ankle(body, PLUS_X)).multiplyScalar(0.5);

  it("when the door is still shut, then her right hand is on its outer handle", () => {
    expect(handTip(clipAt("carIn", 0.3, CAR), MINUS_X).distanceTo(OUTER_HANDLE_SHUT)).toBeLessThan(HAND_ON_IT);
  });

  it("when she has pulled the door shut behind her, then she sits on the seat: hips on it, facing the car's nose, feet on the cabin floor ahead of her", () => {
    const body = clipAt("carIn", ACTIVITY_SECONDS.carIn, CAR);
    expect(middleOfHips(body).distanceTo(SEAT_HIPS), "hips on the seat").toBeLessThan(FIT);
    const ahead = facing(body, TORSO);
    expect(ahead.x / Math.hypot(ahead.x, ahead.z), "facing the nose, her back leant or not").toBeGreaterThan(0.95);
    const feet = middleOfAnkles(body);
    expect(feet.y, "her ankles over the floor").toBeCloseTo(FLOOR + 0.08, 2);
    expect(feet.x - SEAT_HIPS.x, "feet ahead of the hips").toBeGreaterThan(0.5);
    expect(handTip(body, PLUS_X).distanceTo(INNER_HANDLE_SHUT), "her left hand on the inner handle of the shut door").toBeLessThan(HAND_ON_IT);
  });

  it("when the door swings shut, then her left hand follows the inner handle in", () => {
    expect(handTip(clipAt("carIn", 2.4, CAR), PLUS_X).distanceTo(INNER_HANDLE_PULLING)).toBeLessThan(HAND_ON_IT);
  });

  it("when she starts to step out, then she sits as she ended sitting in", () => {
    const sat = clipAt("carIn", ACTIVITY_SECONDS.carIn, CAR);
    const starting = clipAt("carOut", 0, CAR);
    expect(middleOfHips(starting).distanceTo(middleOfHips(sat)), "hips").toBeLessThan(0.01);
    expect(middleOfAnkles(starting).distanceTo(middleOfAnkles(sat)), "feet").toBeLessThan(0.01);
    expect(gap(starting, sat, [TORSO, HEAD, ...THIGH, ...SHIN, 10, 11]).angle, "her body and legs have not turned (her hands are free to go to the handle)").toBeLessThan(0.3);
  });

  it("when she pushes the door open from her seat, then her left hand is on the inner handle as it swings out", () => {
    expect(handTip(clipAt("carOut", 0.4, CAR), PLUS_X).distanceTo(INNER_HANDLE_PUSHING)).toBeLessThan(HAND_ON_IT);
  });

  it("when she has stepped out and shoves the door shut, then her left hand is on its outer panel as it swings in", () => {
    const body = clipAt("carOut", 1.9, CAR);
    expect(handTip(body, PLUS_X).distanceTo(OUTER_PANEL_SHOVING)).toBeLessThan(HAND_ON_IT);
    expect(hip(body, MINUS_X).y, "standing again").toBeGreaterThan(0.8);
    expect(Math.abs(middleOfHips(body).z), "back on the door spot").toBeLessThan(0.05);
  });

  it("when she is out, then she stands on the door spot as her walk would", () => {
    const out = clipAt("carOut", ACTIVITY_SECONDS.carOut, CAR);
    const walk = posed(CAR);
    expect(gap(out, walk).distance).toBeLessThan(TIGHT);
    expect(gap(out, walk).angle).toBeLessThan(TIGHT);
  });

  /** The bodies residents drive and cops ride in. */
  const BODIES = [...EVERYDAY_BODIES, "police"] as const;
  const EVERY_WAY = BODIES.flatMap((id) => (["carIn", "carOut"] as const).map((name) => [id, name] as const));
  /** The amplitude bits of the look word that make a person move the least, and the pace bits of the quickest and the slowest. */
  const LEAST_AMPLITUDE = 64 << 19;
  const QUICKEST = 63 << 12;
  const SLOWEST = 64 << 12;
  const HEAD_BOX = new THREE.Vector3(...PARTS[HEAD]!.h);

  /** How far a head with its middle at `at` is from what stands round the driver's door of `style`, in heads (1: its box just touches): the roof with its rolled side edge, the door post with the body behind it, the windscreen. */
  function clearOfCar(at: THREE.Vector3, style: BodyStyle): number {
    const [across, , along] = style.seats.front;
    const head = new THREE.Vector3(across + CAR_DOOR.outFromSeat - at.z, at.y, along + at.x - CAR_DOOR.behindSeat);
    const inHeads = head.clone().divide(HEAD_BOX);
    const toEdge = (from: THREE.Vector3, to: THREE.Vector3): number =>
      new THREE.Line3(from.divide(HEAD_BOX), to.divide(HEAD_BOX)).closestPointToPoint(inHeads, true, new THREE.Vector3()).distanceTo(inHeads);
    const z = THREE.MathUtils.clamp(head.z, ...style.roofZ);
    const roof = roofAt(z, style);
    const eave = (): THREE.Vector3 => new THREE.Vector3(roof.x, roof.y, z);
    const side = glassX(head.z, head.y, style);
    const behindDoor = new THREE.Vector3(side, Math.min(head.y, cantY(head.z, style)), Math.min(head.z, bPillarBand(style).top[1]));
    const inside = Math.min(head.x, side);
    return Math.min(
      toEdge(new THREE.Vector3(0, roof.y, z), eave()),
      toEdge(eave(), new THREE.Vector3(cantX(z, style), cantY(z, style), z)),
      behindDoor.divide(HEAD_BOX).distanceTo(inHeads),
      toEdge(new THREE.Vector3(inside, ...style.windshieldTop), new THREE.Vector3(inside, ...style.windshield.base)),
    );
  }

  /** When she sits leant back (s into the clip), and the longest (s) her head may be `DEEP` (in heads, 5 cm) in the car's edge as it passes: between a low roof, the door post and the open door there is no way clear of all three. */
  const SEATED = { carIn: [2.3, ACTIVITY_SECONDS.carIn], carOut: [0, 0.6], carInLed: [1.5, ACTIVITY_SECONDS.carInLed], carOutLed: [0, 0.2] } as const;
  /** As the crowd draws her: with a gaze, here at a sign over a shop. */
  const LOOKING_UP = { gazed: true, gazePitch: -0.45 } as const;
  const DEEP = 0.5;
  const MOST_DEEP_SECONDS = 0.25;

  it.each([...EVERY_WAY, ["police", "carInLed"], ["police", "carOutLed"]] as const)("when anybody gets into or out of a %s (%s), then on its seat the head is clear of the roof, and in passing it is 5 cm into the edge for under a quarter of a second (0.9 s in and out of a sedan)", (id, name) => {
    const style = CAR_STYLES[id];
    const door = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    carDoorSpot(0, 0, 0, 0, style, door);
    const [from, to] = SEATED[name];
    for (const variant of [0, LEAST_AMPLITUDE]) {
      let [nearestSeated, deepFor] = [Infinity, 0];
      for (let clock = 0; clock <= ACTIVITY_SECONDS[name]; clock += FRAME_SECONDS) {
        const clear = clearOfCar(clipAt(name, clock, { surface: door.surfaceY, floor: door.floorY, variant, ...LOOKING_UP }).centres[HEAD]!, style);
        if (clock >= from && clock <= to) nearestSeated = Math.min(nearestSeated, clear);
        if (clear < DEEP) deepFor += FRAME_SECONDS;
      }
      expect(nearestSeated, "seated, how far from the car in heads (1: touching)").toBeGreaterThan(1);
      expect(deepFor, "5 cm or more into the car, in all (s)").toBeLessThan(MOST_DEEP_SECONDS);
    }
  });

  // mutation: sed -i 's/, 1.27, SEAT_ASIDE, 1.78, BENCH_ASIDE)/)/' src/game/present/civilian-anim-clips.ts
  it.each([["carInLed", ACTIVITY_SECONDS.carInLed], ["carOutLed", 0]] as const)("when a suspect is led into a patrol car or begins to be led out of it (%s), then she sits on its far back seat, not beside the cop at the wheel", (name, clock) => {
    const style = CAR_STYLES.police;
    const seat = seatHip(style, 3, { x: 0, y: 0, z: 0 });
    const door = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    carDoorSpot(0, 0, 0, 0, style, door);
    // The clip's frame at the door spot of a car facing +z: she faces the car, so ahead of her is across it, and her left is its front or its tail.
    const body = clipAt(name, clock, { surface: door.surfaceY, floor: door.floorY });
    const pelvis = hip(body, PLUS_X).add(hip(body, MINUS_X)).multiplyScalar(0.5);
    const across = door.x + pelvis.x * Math.cos(door.yaw) + pelvis.z * Math.sin(door.yaw);
    const along = door.z - pelvis.x * Math.sin(door.yaw) + pelvis.z * Math.cos(door.yaw);
    expect(Math.abs(across - seat.x), "across the car from the seat's middle (m)").toBeLessThan(0.15);
    expect(Math.abs(along - seat.z), "along it (m)").toBeLessThan(0.05);
  });

  it.each([["carOut", 0], ["carOut", 0.3], ["carIn", 2.3], ["carIn", ACTIVITY_SECONDS.carIn]] as const)("when she sits with her hand on the inner handle (%s, %f s), then her elbow is beside her chest, not in it (it was 3 cm from its middle)", (name, clock) => {
    const body = clipAt(name, clock, CAR);
    const inChest = elbow(body, PLUS_X).sub(body.centres[TORSO]!).applyQuaternion(body.turns[TORSO]!.clone().invert());
    const [across, , ahead] = PARTS[TORSO]!.h;
    expect(Math.max(Math.abs(inChest.x) / across, Math.abs(inChest.z) / ahead), "from the chest's middle, in half-chests (1: at its side)").toBeGreaterThan(1);
  });

  /** Where point `tip` of a person in clip `name` would be on the car of `style` were its door swung shut with it (m, car space: `x` out, `z` ahead). */
  function onShutDoor(tip: THREE.Vector3, style: BodyStyle, name: "carIn" | "carOut", clock: number): { x: number; z: number } {
    const { door: hung, seats } = style;
    const swing = carDoorOpenness(ACTIVITY[name], clock) * CAR_DOOR.openRad;
    const out = seats.front[0] + CAR_DOOR.outFromSeat - tip.z - hung.hingeX;
    const along = seats.front[2] - CAR_DOOR.behindSeat + tip.x - hung.hingeZ;
    return { x: hung.hingeX + out * Math.cos(swing) + along * Math.sin(swing), z: hung.hingeZ + along * Math.cos(swing) - out * Math.sin(swing) };
  }

  /** While a hand is on the door (s into the clip): which hand, and which of the door's faces it is on. */
  const HOLDS = {
    carIn: [
      { doing: "pulling it open", side: MINUS_X, outer: true, from: 0.25, to: 0.5 },
      { doing: "pulling it shut", side: PLUS_X, outer: false, from: 2.2, to: ACTIVITY_SECONDS.carIn },
    ],
    carOut: [
      { doing: "pushing it open", side: PLUS_X, outer: false, from: 0, to: 0.45 },
      { doing: "shoving it shut", side: PLUS_X, outer: true, from: 1.65, to: 2.08 },
    ],
  } as const;
  const ON_DOOR = 0.06;
  /** A fingertip may brush this far (m) into the door as it comes to it or leaves it. */
  const BRUSH = 0.01;

  /** The hands of a person of look word `variant` through clip `name` at the door of `style`: how far (m) off the door's face the fingertip is during each hold, and the deepest either is in the door at any time. */
  function readHands(style: BodyStyle, name: "carIn" | "carOut", variant: number) {
    const { door: hung } = style;
    const door = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    carDoorSpot(0, 0, 0, 0, style, door);
    const drawn = makeDoorGeometry(1, style).getAttribute("position");
    const innerFace = hung.hingeX + Math.min(...Array.from({ length: drawn.count }, (_, v) => drawn.getX(v)));
    const holds = HOLDS[name].map((hold) => ({ ...hold, nearest: Infinity, furthest: -Infinity }));
    let deepest = 0;
    for (let clock = 0; clock <= ACTIVITY_SECONDS[name]; clock += FRAME_SECONDS) {
      const body = clipAt(name, clock, { surface: door.surfaceY, floor: door.floorY, variant });
      for (const side of [MINUS_X, PLUS_X]) {
        const tip = handTip(body, side);
        const { x, z } = onShutDoor(tip, style, name, clock);
        const offSkin = x - drawnSideX(z, tip.y, style);
        const inFromEdges = Math.min(z - hung.aperture[0], hung.aperture[1] - z, hung.halfHeight - Math.abs(tip.y - hung.hingeY));
        deepest = Math.max(deepest, Math.min(-offSkin, x - innerFace, inFromEdges));
        for (const hold of holds) {
          if (hold.side !== side || clock < hold.from || clock > hold.to) continue;
          // Past the door's edges there is no skin to be on: the distance is to the edge.
          const off = Math.max(hold.outer ? offSkin : innerFace - x, -inFromEdges);
          hold.nearest = Math.min(hold.nearest, off);
          hold.furthest = Math.max(hold.furthest, off);
        }
      }
    }
    return { holds, deepest };
  }

  for (const [id, name] of EVERY_WAY) {
    it(`when somebody works the driver's door of a ${id} (${name}), at anybody's pace, then the fingertip is within 6 cm of the drawn door for as long as the hand is on it, never through it, and leaves it without passing through`, () => {
      for (const [who, variant] of [["no pace of her own", 0], ["the quickest", QUICKEST], ["the slowest", SLOWEST]] as const) {
        const { holds, deepest } = readHands(CAR_STYLES[id], name, variant);
        const read = `${who}, the fingertip off the door's face (mm): ${holds.map((hold) => `${hold.doing} ${(hold.nearest * 1000).toFixed(0)} to ${(hold.furthest * 1000).toFixed(0)}`).join(", ")}`;
        expect(Math.min(...holds.map((hold) => hold.nearest)), read).toBeGreaterThan(0);
        expect(Math.max(...holds.map((hold) => hold.furthest)), read).toBeLessThan(ON_DOOR);
        expect(deepest, `${who}: the deepest either fingertip is in the door at any time (m)`).toBeLessThan(BRUSH);
      }
    });
  }

  it.each(BODIES)("when she pulls the door of a %s open, then her fingertip is on the pull handle drawn on it (it was 10 cm behind the sedan's)", (id) => {
    const style = CAR_STYLES[id];
    const door = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    carDoorSpot(0, 0, 0, 0, style, door);
    const onDoor = (style.details?.patches ?? []).filter(({ view, points }) => view === "side" && points.every(([z]) => z > style.door.aperture[0] && z < style.door.aperture[1]));
    expect(onDoor, "control: the handle's pocket is all that is let into the door").toHaveLength(1);
    const [alongs, heights] = [0, 1].map((axis) => onDoor[0]!.points.map((point) => point[axis]!));
    const tip = handTip(clipAt("carIn", 0.35, { surface: door.surfaceY, floor: door.floorY }), MINUS_X);
    const { z } = onShutDoor(tip, style, "carIn", 0.35);
    const pastEnds = Math.max(Math.min(...alongs!) - z, z - Math.max(...alongs!), 0);
    const offMiddle = Math.abs(tip.y - (Math.min(...heights!) + Math.max(...heights!)) / 2);
    expect(Math.hypot(pastEnds, offMiddle), "the fingertip from the handle, in the door's plane (m)").toBeLessThan(0.03);
  });

  it.each(EVERY_WAY)("when the door of a %s is shut or on its way (%s), then the hand on its inner side does not come out through its skin (2 cm of finger did through a pickup's)", (id, name) => {
    const style = CAR_STYLES[id];
    const door = { x: 0, z: 0, yaw: 0, feetY: 0, surfaceY: 0, floorY: 0 };
    carDoorSpot(0, 0, 0, 0, style, door);
    const [from, to] = name === "carOut" ? [0, 0.75] : [2.2, ACTIVITY_SECONDS.carIn];
    for (let clock = from; clock <= to; clock += FRAME_SECONDS) {
      const tip = handTip(clipAt(name, clock, { surface: door.surfaceY, floor: door.floorY }), PLUS_X);
      const { x, z } = onShutDoor(tip, style, name, clock);
      expect(x - drawnSideX(z, tip.y, style), `${clock.toFixed(2)} s: fingertip past the door's skin (m)`).toBeLessThan(0);
    }
  });

  it("when the clips run, then the door they open stands shut, opens, stands open and shuts again on each clip's own times", () => {
    const opening = (activity: number): number[] => [0.1, 0.65, 1.2, 1.6, 2.2, 2.7].map((clock) => carDoorOpenness(activity, clock));
    expect(opening(ACTIVITY.carIn)[0], "shut at first").toBe(0);
    expect(opening(ACTIVITY.carIn)[1]).toBeCloseTo(0.5, 1);
    expect(opening(ACTIVITY.carIn).slice(2, 4), "open").toEqual([1, 1]);
    expect(opening(ACTIVITY.carIn)[4]).toBeCloseTo(0.5, 1);
    expect(opening(ACTIVITY.carIn)[5], "shut at the end").toBe(0);
    expect(carDoorOpenness(ACTIVITY.carOut, 1), "carOut has the door open at 1 s").toBe(1);
    expect(carDoorOpenness(ACTIVITY.carOut, ACTIVITY_SECONDS.carOut), "and shut at its end").toBe(0);
    expect(carDoorOpenness(ACTIVITY.door, 1), "another activity opens no car door").toBe(0);
  });
});

describe("given a witness to a crash: the phone call, the person on the ground, the flinch", () => {
  /** The fingertips are off the head by the phone that lies between. */
  const EAR = [new THREE.Vector3(-0.2, 1.65, 0.03), new THREE.Vector3(0.2, 1.65, 0.03)] as const;
  const ON_IT = 0.04;
  const PARTNER_ON_PLUS_X = { hasPartner: true, bearing: 0.6 } as const;

  it.each([0, 1])("when she calls an ambulance (handedness %i), then that hand is at her ear and the other arm across her waist", (variant) => {
    const body = clipAt("phoneCall", 2, { variant });
    const [phone, other] = variant === 0 ? [PLUS_X, MINUS_X] : [MINUS_X, PLUS_X];
    expect(handTip(body, phone).distanceTo(EAR[phone]!), "fingertip at the ear").toBeLessThan(ON_IT);
    expect(handTip(body, other).y, "the other hand low").toBeLessThan(1.15);
    expect(handTip(body, other).z, "the other hand in front of her").toBeGreaterThan(0.15);
  });

  it("when she is on the phone, then her feet stay where she stands while her weight goes from one leg to the other", () => {
    const standing = posed({});
    const hips = Array.from({ length: 14 }, (_, second) => {
      const body = clipAt("phoneCall", 1 + second);
      for (const side of [MINUS_X, PLUS_X]) expect(ankle(body, side).distanceTo(ankle(standing, side)), `ankle ${side} at ${1 + second} s (m)`).toBeLessThan(0.005);
      return hip(body, PLUS_X).x;
    });
    expect(Math.max(...hips) - Math.min(...hips), "how far her hips go from side to side (m)").toBeGreaterThan(0.04);
  });

  it("when she looks across to what she is calling about, then her head turns toward it", () => {
    expect(facing(clipAt("phoneCall", 2, PARTNER_ON_PLUS_X), HEAD).x).toBeGreaterThan(0.2);
  });

  it("when she kneels to a person on her +x side, then her hips are low, her near foot flat ahead, her far knee on the ground and her near hand low over them", () => {
    const body = clipAt("kneel", 2, PARTNER_ON_PLUS_X);
    expect(hip(body, PLUS_X).y, "hips").toBeCloseTo(0.84 - 0.4, 1);
    expect(ankle(body, PLUS_X).z, "near foot ahead").toBeCloseTo(0.32, 1);
    expect(ankle(body, PLUS_X).y, "near foot flat").toBeLessThan(0.14);
    const farKnee = pointOn(body, SHIN[MINUS_X]!, new THREE.Vector3(0, PARTS[7].h[1], 0));
    expect(farKnee.y, "far knee on the ground").toBeLessThan(0.14);
    expect(leaning(body, TORSO).z, "leaning over them").toBeGreaterThan(0.25);
    expect(handTip(body, PLUS_X).distanceTo(new THREE.Vector3(0.1, 0.5, 0.4)), "near hand on them").toBeLessThan(ON_IT);
  });

  it("when she holds back a dog that throws itself into the leash, then she is braced: the foot on the leash's side well ahead of the other and both on the ground, her hips lower than as she stands, leaning back, both hands before her", () => {
    const standing = posed({});
    for (const clock of [1, 1.4, 1.8, 2.2]) {
      const body = clipAt("haulDog", clock);
      expect(ankle(body, MINUS_X).z - ankle(body, PLUS_X).z, `at ${clock} s: how far the right foot is ahead (m)`).toBeGreaterThan(0.3);
      for (const side of [MINUS_X, PLUS_X]) {
        expect(ankle(body, side).y, `at ${clock} s: ankle ${side} (m)`).toBeLessThan(0.14);
        expect(handTip(body, side).z, `at ${clock} s: hand ${side} ahead (m)`).toBeGreaterThan(0.2);
      }
      expect(hip(standing, PLUS_X).y - hip(body, PLUS_X).y, `at ${clock} s: how much lower her hips are (m)`).toBeGreaterThan(0.04);
      expect(leaning(body, TORSO).z, `at ${clock} s: leaning`).toBeLessThan(0);
    }
  });

  it("when she kneels to a person on her -x side, then the same kneel is the other way round", () => {
    const body = clipAt("kneel", 2, { hasPartner: true, bearing: -0.6 });
    expect(ankle(body, MINUS_X).z, "near foot ahead").toBeCloseTo(0.32, 1);
    expect(handTip(body, MINUS_X).distanceTo(new THREE.Vector3(-0.1, 0.5, 0.4)), "near hand on them").toBeLessThan(ON_IT);
  });

});

describe("given somebody who sings on the way home", () => {
  it("when the song goes on, then never both arms are held out at once (a street of singers looked like sleepwalkers), one sweeps out now and then, and the hands keep the beat", () => {
    const OUT = 0.35;
    const moments = Array.from({ length: 160 }, (_, tenth) => clipAt("sing", 2 + tenth / 10, WALKING));
    /** How far a hand is out to its side from its shoulder (m). */
    const out = (body: Capture, side: number): number => Math.abs(handTip(body, side).x) - Math.abs(shoulder(body, side).x);
    const both = moments.filter((body) => out(body, MINUS_X) > OUT && out(body, PLUS_X) > OUT).length;
    const one = moments.filter((body) => out(body, MINUS_X) > OUT || out(body, PLUS_X) > OUT).length;
    expect(both, "tenths of a second with both out").toBe(0);
    expect(one, "tenths of a second with one out").toBeGreaterThan(5);
    expect(one, "tenths of a second with one out").toBeLessThan(40);
    for (const side of [MINUS_X, PLUS_X]) {
      const heights = moments.map((body) => handTip(body, side).y);
      expect(Math.max(...heights) - Math.min(...heights), `hand ${side}: how far up and down it goes (m)`).toBeGreaterThan(0.1);
    }
  });
});

describe("given somebody who stands about", () => {
  // mutation: sed -i 's/^  tracks: \[...weightShift(period, \[0, side\], \[period \/ 2, -side\], \[period, side\]), hold(CHANNEL.pelvisDrop, 0.005), ...tracks, ...breath()\],/  tracks: [loop(CHANNEL.pelvisSide, period, 0, side, period \/ 2, -side, period, side), ...tracks, ...breath()],/' src/game/present/civilian-anim-clips-daily.ts
  it.each(["handsInPockets", "stretch", "checkWatch", "shiver", "wipeSweat", "sway"] as const)("when it is %s she does, then neither foot slides on the ground", (name) => {
    const seconds = ACTIVITY_SECONDS[name] > 0 ? ACTIVITY_SECONDS[name] - 0.8 : 10;
    const feet = Array.from({ length: Math.floor((seconds - 0.8) * 10) }, (_, at) => clipAt(name, 0.8 + at / 10));
    for (const side of [MINUS_X, PLUS_X]) {
      const from = ankle(feet[0]!, side);
      const slid = Math.max(...feet.map((body) => Math.hypot(ankle(body, side).x - from.x, ankle(body, side).z - from.z)));
      expect(slid, `the foot on side ${side} (m)`).toBeLessThan(0.02);
    }
  });
});

describe("given an activity that starts or ends while she walks", () => {
  const EASED_IN: readonly ActivityName[] = ["throwBall", "catchBall", "awaitBall", "scold", "hangHead", "idle", "talk", "buy", "door", "sitDown", "bump", "swing", "block", "hit", "cuffing", "arresting", "escorting", "carIn", "phoneCall", "kneel", "recoil", "handsUp", "asleep", "mourn", "leadChild", "ledByHand", "pushPram", "pickUp", "tossLitter", "stagger", "dance", "sweep", "sing", "howl", "hugPost", "wearBin", "feedDog", "leadDog", "handsInPockets", "stretch", "checkWatch", "shiver", "wipeSweat", "sway", "paint", "tackle", "drag", "mend", "hop", "vault", "brush", "teeOff", "mix", "grill", "haulDog"];
  const ACTIVE_CLOCKS: Readonly<Record<ActivityName, number>> = { haulDog: 2, throwBall: 0.4, catchBall: 0.4, awaitBall: 2, scold: 2, hangHead: 2, none: 0, idle: 10.5, talk: 2, buy: 1, door: 0.9, sitDown: 1, sit: 3, standUp: 0.5, bump: 0.12, swing: 0.3, block: 1, hit: 0.1, sitSteps: 5, cuffing: 1.2, cuffed: 3, arresting: 0.6, escorting: 2, carIn: 1.5, carOut: 1, phoneCall: 2, kneel: 2, recoil: 0.25, carInLed: 0.9, carOutLed: 0.9, asleep: 3, mourn: 3, leadChild: 5.5, ledByHand: 4, pushPram: 4, pickUp: 0.8, tossLitter: 0.6, stagger: 2, dance: 3, cheers: 1, sweep: 2, sing: 2, howl: 2, hugPost: 2, wearBin: 2, handsUp: 2, climb: 2, feedDog: 2, leadDog: 6, handsInPockets: 3, stretch: 2, checkWatch: 1.5, shiver: 2, wipeSweat: 1.5, sway: 2, paint: 3, tackle: 0.6, drag: 2, mend: 2, hop: 0.25, vault: 0.25, brush: 0.3, teeOff: 2.8, mix: 3, grill: 1, watch: 3, play: 3 };
  const WITH_PARTNER = { hasPartner: true, bearing: 0.6, surface: 0.9, ...WALKING } as const;

  it.each(EASED_IN)("when %s begins, then she is in her walk's pose at the first instant", (name) => {
    const clip = clipAt(name, 0, WITH_PARTNER);
    const walk = posed(WITH_PARTNER);
    expect(gap(clip, walk).distance).toBeLessThan(TIGHT);
    expect(gap(clip, walk).angle).toBeLessThan(TIGHT);
  });

  it.each([...EASED_IN, "carOut" as const])("when %s runs, then no frame moves a part more than 0.3 m or turns one a quarter turn", (name) => {
    const seconds = Math.max(ACTIVITY_SECONDS[name] + 0.3, 4);
    let worstDistance = 0;
    let worstAngle = 0;
    // As the crowd draws it: a clip that plants a walker's feet does so in one frame, which the smoothing eases.
    const smoothing = new PoseSmoothing(1);
    smoothing.begin(0, FRAME_SECONDS);
    let before = clipAt(name, 0, WITH_PARTNER, smoothing);
    for (let frame = 1; frame * FRAME_SECONDS < seconds; frame++) {
      const clock = frame * FRAME_SECONDS;
      smoothing.begin(frame, FRAME_SECONDS);
      const now = clipAt(name, clock, { ...WITH_PARTNER, stride: WALKING.stride + frame * 0.12 }, smoothing);
      const step = gap(before, now);
      worstDistance = Math.max(worstDistance, step.distance);
      worstAngle = Math.max(worstAngle, step.angle);
      before = now;
    }
    expect(worstDistance, "a part's largest step in a frame (m)").toBeLessThan(0.3);
    expect(worstAngle, "a part's largest turn in a frame (rad)").toBeLessThan(Math.PI / 2);
  });

  // mutation: sed -i 's/side = smoothing.sideBegun(civilian, code, side);/void smoothing;/' src/game/present/civilian-anim.ts
  it.each(["bump", "brush"] as const)("when the one she passes in a %s is on her other side halfway through it, then she ends it on the side she began it, bit for bit", (name) => {
    const [passing, staying] = [new PoseSmoothing(1), new PoseSmoothing(1)];
    let apart = 0;
    for (let frame = 0; frame * FRAME_SECONDS < ACTIVITY_SECONDS[name]; frame++) {
      const clock = frame * FRAME_SECONDS;
      passing.begin(frame, FRAME_SECONDS);
      staying.begin(frame, FRAME_SECONDS);
      const passed = clipAt(name, clock, { ...WITH_PARTNER, bearing: clock < 0.3 ? 0.6 : -2.4 }, passing);
      apart = Math.max(apart, gap(passed, clipAt(name, clock, WITH_PARTNER, staying)).distance);
    }
    expect(apart, "her farthest from the clip kept on one side (m)").toBe(0);
  });

  // mutation: sed -i 's/ || clocks\[at\]! < this.lastClock\[civilian\]!);/);/' src/game/present/civilian-anim-smoothing.ts
  it("when she begins the same thing anew, its clock back at nothing, then no part of her jumps", () => {
    const smoothing = new PoseSmoothing(1);
    smoothing.begin(0, FRAME_SECONDS);
    const before = clipAt("sitSteps", 6, { surface: 0.36 }, smoothing);
    smoothing.begin(1, FRAME_SECONDS);
    expect(gap(clipAt("sitSteps", 6, { surface: 0.36 }), clipAt("sitSteps", 0, { surface: 0.36 })).distance, "control: how far apart the two poses are (m)").toBeGreaterThan(0.1);
    expect(gap(before, clipAt("sitSteps", 0, { surface: 0.36 }, smoothing)).distance, "a part's step in that frame (m)").toBeLessThan(0.05);
  });

  it("when her talk ends, then she eases back to her walk over its last moments and is in it when it is over", () => {
    const talking = clipAt("talk", 2, { ...WITH_PARTNER, left: ACTIVITY_OPEN_ENDED });
    const ending = clipAt("talk", 2, { ...WITH_PARTNER, left: 0.2 });
    const over = clipAt("talk", 2, { ...WITH_PARTNER, left: 0 });
    const walk = posed(WITH_PARTNER);
    expect(gap(over, walk).distance, "over").toBeLessThan(TIGHT);
    expect(gap(ending, walk).distance, "easing back").toBeGreaterThan(0.01);
    expect(gap(ending, talking).distance, "still easing").toBeGreaterThan(0.01);
  });

  it.each(Object.keys(ACTIVITY).filter((name): name is ActivityName => name !== "none"))("when she is in %s, then her pose is not the walk's", (name) => {
    const clip = clipAt(name, ACTIVE_CLOCKS[name], { ...WITH_PARTNER, surface: 0.46 });
    const walk = posed({ ...WITH_PARTNER, surface: 0.46 });
    expect(gap(clip, walk).distance).toBeGreaterThan(0.03);
  });
});
