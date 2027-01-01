import type { ActivityName } from "../ai/civilians/civilian-activity.ts";
import { STRIKE_SECONDS } from "../ai/civilians/society-golf.ts";
import { CHANNEL, MAIN, OTHER } from "./civilian-anim-channels.ts";
import { armPart, armHeld, type ArmPose, armThrough, BLEND, bothArms, breath, type ClipSpec, HANGING, hold, IN_LAP, legPart, loop, only, PLANTED_THROUGHOUT, seated, SEATED_PITCH, track, type TrackSpec, weightShift } from "./civilian-anim-tracks.ts";

/** What people do with themselves all day: stand about, talk, sing, dance, sleep. Tuned by eye on pose sheets. */

/** Arms folded over the chest, the main one on top. */
const FOLDED_OVER: ArmPose = [-0.4, -0.1, -1.36, -1.68];
const FOLDED_UNDER: ArmPose = [-0.36, -0.05, -1.47, -1.58];
const ON_HIP: ArmPose = [0.37, 0.88, -1.19, -1.9];
/** Hands joined low in front of her. */
const JOINED: ArmPose = [-0.2, 0.02, -0.82, -0.72];

/** The free foot is set a little ahead on its toes once she stands about, and brought back at the loop's end. */
const freeFoot = (period: number): TrackSpec[] => {
  const back = period - 1.2;
  return [
    loop(legPart(OTHER, "footZ"), period, 0, 0, 0.8, 0, 1.3, 0.07, back, 0.07, back + 0.5, 0, period, 0),
    loop(legPart(OTHER, "raise"), period, 0, 0, 0.8, 0, 1.05, 0.03, 1.3, 0, back, 0, back + 0.25, 0.03, back + 0.5, 0, period, 0),
  ];
};

const IDLE_ROUND = 44;
/** Standing about: her weight on one leg, a scratch of the head, over to the other with a hand on the hip, arms folded a while, hands joined, and round again. Everybody is somewhere else in the round (`LOOP_OFFSET_SECONDS`). */
const IDLE: ClipSpec = {
  blendIn: BLEND.usual,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...weightShift(IDLE_ROUND, [0, 0], [1.6, 0.042], [12.6, 0.042], [14, -0.045], [22.4, -0.045], [23.8, 0], [31.6, 0.01], [33, 0.036], [42, 0.036], [IDLE_ROUND, 0]),
    ...freeFoot(IDLE_ROUND),
    loop(legPart(OTHER, "turnedOver"), IDLE_ROUND, 0, 0, 1.6, 0.1, 12.6, 0.1, 13.6, 0, 32, 0, 33.4, 0.1, 42, 0.1, 42.8, 0, IDLE_ROUND, 0),
    loop(CHANNEL.pelvisDrop, IDLE_ROUND, 0, 0, 1.6, 0.006, 42, 0.006, IDLE_ROUND, 0),
    loop(CHANNEL.torsoPitch, IDLE_ROUND, 0, 0, 23.5, 0, 24.8, -0.05, 30.8, -0.05, 32, 0, IDLE_ROUND, 0),
    loop(CHANNEL.torsoTwist, IDLE_ROUND, 0, 0, 3, 0.06, 7, 0.06, 9, 0, 15, -0.12, 21, -0.12, 23, 0, 36, 0.08, 40, 0.08, IDLE_ROUND, 0),
    loop(CHANNEL.headYaw, 8.9, 0, 0, 2, 0, 2.7, 0.5, 4.2, 0.45, 4.9, -0.35, 6.2, -0.3, 6.9, 0, 8.9, 0),
    loop(CHANNEL.headPitch, 6.1, 0, 0, 3, 0.07, 6.1, 0),
    loop(armPart(MAIN, "hand"), IDLE_ROUND, 0, 0, 9, 0, 10, 1, 11.5, 1, 12.5, 0, IDLE_ROUND, 0),
    hold(armPart(MAIN, "handZ"), 0.1),
    loop(armPart(MAIN, "handY"), IDLE_ROUND, 0, 1.66, 10.4, 1.66, 10.65, 1.63, 10.9, 1.67, 11.15, 1.63, 11.4, 1.66, IDLE_ROUND, 1.66),
    ...armThrough(MAIN, IDLE_ROUND, [0, HANGING], [14.4, HANGING], [15.6, ON_HIP], [21.4, ON_HIP], [22.6, HANGING], [23.4, HANGING], [24.8, FOLDED_OVER], [30.8, FOLDED_OVER], [32, HANGING], [33.6, HANGING], [34.8, JOINED], [41, JOINED], [42.2, HANGING], [IDLE_ROUND, HANGING]),
    ...armThrough(OTHER, IDLE_ROUND, [0, HANGING], [23.2, HANGING], [24.5, FOLDED_UNDER], [31, FOLDED_UNDER], [32.2, HANGING], [33.6, HANGING], [34.8, JOINED], [41, JOINED], [42.2, HANGING], [IDLE_ROUND, HANGING]),
    ...breath(),
  ],
};

/** What people do for a moment while they stand about (`PASTIMES`), each on planted feet as `IDLE` is. */
const stood = (period: number, side: number, ...tracks: TrackSpec[]): ClipSpec => ({
  blendIn: BLEND.settling,
  blendOut: BLEND.settling,
  stands: true,
  tracks: [...weightShift(period, [0, side], [period / 2, -side], [period, side]), hold(CHANNEL.pelvisDrop, 0.005), ...tracks, ...breath()],
});

/** The hand down in the trouser leg to the wrist, the elbow out behind. */
const IN_POCKET: ArmPose = [0.42, 0.22, -0.83, -1.05];
const HANDS_IN_POCKETS = stood(
  15, 0.03,
  ...armHeld(MAIN, IN_POCKET),
  ...armHeld(OTHER, IN_POCKET),
  hold(CHANNEL.torsoPitch, -0.03),
  loop(CHANNEL.headYaw, 11, 0, 0, 3, 0, 3.8, 0.55, 5.6, 0.5, 6.6, -0.4, 8.6, -0.4, 9.6, 0, 11, 0),
  loop(CHANNEL.headPitch, 7.3, 0, 0, 3.4, 0.12, 5, 0.12, 7.3, 0),
);

const HANDS_UP: ArmPose = [-1.5, 0.3, -0.4, -1.9];
const OVERHEAD: ArmPose = [-2.85, 0.16, -0.2, -0.3];
/** Both arms up and back over the head, the chest out, a roll of the neck as they come down. */
const STRETCH = stood(
  9, 0.01,
  ...[MAIN, OTHER].flatMap((group) => armThrough(group, null, [0.3, HANGING], [1, HANDS_UP], [1.7, OVERHEAD], [2.9, OVERHEAD], [3.5, [-1.6, 0.75, 0, -0.8]], [4.1, HANGING])),
  track(CHANNEL.torsoPitch, 0.3, 0, 1.7, -0.14, 2.9, -0.16, 3.9, 0),
  track(CHANNEL.torsoRoll, 1.7, 0, 2.2, 0.08, 2.8, -0.08, 3.4, 0),
  track(CHANNEL.headPitch, 0.3, 0, 1.7, -0.3, 2.9, -0.3, 3.7, 0.1, 4.2, 0),
);

/** The wrist up before the chest, a look at it, and a look up again. */
const WRIST_UP: ArmPose = [-0.62, 0.3, -1.05, -1.72];
const CHECK_WATCH: ClipSpec = {
  ...stood(
    9, 0.02,
    ...armThrough(MAIN, null, [0, HANGING], [0.8, WRIST_UP], [2.3, WRIST_UP], [3.1, HANGING]),
    track(CHANNEL.headPitch, 0.3, 0, 0.9, 0.42, 2.1, 0.42, 2.6, 0),
    track(CHANNEL.headYaw, 0.3, 0, 0.9, 0.2, 2.1, 0.2, 2.7, -0.4, 3.3, 0),
  ),
  blendIn: BLEND.usual,
  side: "left",
};

const SHIVER_S = 0.17;
/** Arms wrapped round herself, a hand on each upper arm, hunched, the head drawn in, shaking and shifting from foot to foot. */
const SHIVER = stood(
  2.4, 0.03,
  ...armHeld(MAIN, [-0.43, -0.11, -1.39, -1.63]),
  ...armHeld(OTHER, [-0.41, -0.07, -1.5, -1.56]),
  hold(CHANNEL.torsoPitch, 0.17),
  hold(CHANNEL.headPitch, 0.26),
  loop(CHANNEL.torsoTwist, SHIVER_S, 0, 0.012, SHIVER_S / 2, -0.012, SHIVER_S, 0.012),
);

/** The back of the hand over the brow, once each way, and a breath blown out. */
const WIPE_SWEAT = stood(
  9, 0.02,
  track(armPart(MAIN, "hand"), 0, 0, 0.7, 1, 2.6, 1, 3.4, 0),
  hold(armPart(MAIN, "handZ"), 0.15),
  hold(armPart(MAIN, "handY"), 1.63),
  track(armPart(MAIN, "handOut"), 0.7, 0.12, 1.5, -0.05, 2.5, 0.13),
  track(CHANNEL.headPitch, 0.2, 0, 0.8, 0.14, 2.5, 0.14, 3, -0.16, 3.7, 0),
);

/** Drunk on her feet: the hips go one way and the back the other, round and round, and the head hangs. */
const SWAY: ClipSpec = {
  ...stood(
    4.6, 0.075,
    loop(CHANNEL.torsoPitch, 3.4, 0, 0.05, 1.7, 0.2, 3.4, 0.05),
    loop(CHANNEL.torsoTwist, 7.1, 0, -0.1, 3.5, 0.12, 7.1, -0.1),
    loop(CHANNEL.headPitch, 5.3, 0, 0.12, 2.4, 0.38, 3.2, 0.36, 5.3, 0.12),
    ...armThrough(MAIN, 4.6, [0, [-0.15, 0.2, -0.1, -0.3]], [2.3, [0.1, 0.36, -0.1, -0.2]], [4.6, [-0.15, 0.2, -0.1, -0.3]]),
    ...armThrough(OTHER, 4.6, [0, [0.08, 0.34, -0.1, -0.2]], [2.3, [-0.12, 0.18, -0.1, -0.35]], [4.6, [0.08, 0.34, -0.1, -0.2]]),
  ),
  blendIn: 1.2,
  blendOut: 1,
};

/** The hands of somebody telling something: up before the chest, down on a word, open to both sides, a finger at the point of it, and loosely ahead in between. */
const WORD_UP: ArmPose = [-0.5, 0.28, -0.35, -1.62];
const WORD_DOWN: ArmPose = [-0.55, 0.26, -0.25, -1.18];
const OPEN: ArmPose = [-0.3, 0.42, 0.35, -1.4];
const WIDE_OPEN: ArmPose = [-0.4, 0.62, 0.5, -1.2];
const POINT_UP: ArmPose = [-0.8, 0.16, -0.3, -1.42];
const POINT_DOWN: ArmPose = [-0.9, 0.14, -0.25, -1.02];
const LOOSE: ArmPose = [-0.12, 0.1, -0.55, -0.95];

/** The hand on its way from her lap to over a table's top: drawn back past the edge first. */
const CLEAR_OF_TABLE: ArmPose = [0.22, 0.24, -0.1, -1.95];
const TABLE_TALK_ROUND = 13;
/** Sitting with somebody, she tells it with one hand over the table for a while of every round; the hands go back to her lap as she listens. */
export const tableTalk = (): TrackSpec[] =>
  only("partner", [
    loop(armPart(MAIN, "lap"), TABLE_TALK_ROUND, 0, 1, 1.6, 1, 2.1, 0, 8.6, 0, 9.2, 1, TABLE_TALK_ROUND, 1),
    ...armThrough(MAIN, TABLE_TALK_ROUND, [0, IN_LAP], [1.7, IN_LAP], [2.2, CLEAR_OF_TABLE], [2.8, WORD_UP], [3.2, WORD_DOWN], [3.6, WORD_UP], [4.3, OPEN], [5.2, WIDE_OPEN], [5.9, OPEN], [6.5, POINT_UP], [6.85, POINT_DOWN], [7.2, POINT_UP], [7.9, CLEAR_OF_TABLE], [8.5, IN_LAP], [TABLE_TALK_ROUND, IN_LAP]),
    loop(CHANNEL.torsoTwist, TABLE_TALK_ROUND, 0, 0, 2.8, -0.08, 5.2, 0.06, 7, -0.1, 8.5, 0, TABLE_TALK_ROUND, 0),
    loop(CHANNEL.headPitch, TABLE_TALK_ROUND, 0, 0, 3.2, 0.1, 3.6, 0, 5.2, -0.07, 6.85, 0.1, 7.4, 0, 10, 0, 10.25, 0.15, 10.5, 0, 10.75, 0.12, 11, 0, TABLE_TALK_ROUND, 0),
  ]);

const TALK_ROUND = 17;
/** Talking: she tells it with her hands for ten seconds, then listens, a hand on the hip and a nod now and then. */
const TALK: ClipSpec = {
  blendIn: BLEND.usual,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...weightShift(TALK_ROUND, [0, 0], [1.4, 0.03], [6.6, 0.03], [8, -0.03], [10.6, -0.03], [12, 0.04], [15.6, 0.04], [TALK_ROUND, 0]),
    ...freeFoot(TALK_ROUND),
    hold(CHANNEL.pelvisDrop, 0.005),
    ...armThrough(
      MAIN, TALK_ROUND, [0, HANGING], [0.6, HANGING], [1.1, WORD_UP], [1.45, WORD_DOWN], [1.8, WORD_UP], [2.2, WORD_UP], [2.5, WORD_DOWN], [3.1, LOOSE], [4.1, LOOSE], [4.6, OPEN], [5.3, WIDE_OPEN], [6.1, OPEN], [6.9, LOOSE], [7.8, LOOSE],
      [8.3, POINT_UP], [8.6, POINT_DOWN], [8.95, POINT_UP], [9.25, POINT_DOWN], [9.7, POINT_UP], [10.6, HANGING], [TALK_ROUND, HANGING],
    ),
    ...armThrough(OTHER, TALK_ROUND, [0, HANGING], [2.8, HANGING], [3.5, LOOSE], [4.1, LOOSE], [4.65, OPEN], [5.35, WIDE_OPEN], [6.1, OPEN], [7, HANGING], [10.8, HANGING], [11.8, ON_HIP], [15.2, ON_HIP], [16.2, HANGING], [TALK_ROUND, HANGING]),
    ...[MAIN, OTHER].map((group) => loop(armPart(group, "roll"), TALK_ROUND, 0, 0, 4.1, 0, 4.65, 0.9, 6.1, 0.9, 7, 0, TALK_ROUND, 0)),
    loop(CHANNEL.torsoTwist, TALK_ROUND, 0, 0, 1.1, -0.08, 2.5, -0.06, 4.1, 0, 8.3, -0.1, 9.7, -0.08, 11, 0.05, 15, 0.05, TALK_ROUND, 0),
    loop(CHANNEL.torsoPitch, TALK_ROUND, 0, 0, 1.45, 0.05, 3.1, 0.02, 5.3, -0.06, 7, 0, 8.6, 0.07, 10, 0.02, TALK_ROUND, 0),
    loop(CHANNEL.headPitch, TALK_ROUND, 0, 0, 1.45, 0.1, 1.8, 0, 2.5, 0.1, 3.4, 0, 5.3, -0.08, 6.4, 0, 8.6, 0.12, 8.95, 0, 9.25, 0.12, 10, 0, 12, 0, 12.25, 0.16, 12.5, 0, 12.75, 0.13, 13, 0, 14.6, 0, 14.9, 0.15, 15.2, 0, TALK_ROUND, 0),
    hold(CHANNEL.lookAtPartner, 0.9),
    ...breath(),
  ],
};

/** Standing at a grave: head bowed, hands joined, hardly a move. */
const MOURN: ClipSpec = {
  blendIn: 1.2,
  blendOut: 0.9,
  stands: true,
  tracks: [
    ...weightShift(19, [0, 0], [4, 0.02], [9, 0.02], [13, -0.02], [16, -0.02], [19, 0]),
    ...armHeld(MAIN, [-0.2, 0.02, -0.9, -0.72]),
    ...armHeld(OTHER, JOINED),
    hold(CHANNEL.torsoPitch, 0.07),
    loop(CHANNEL.headPitch, 23, 0, 0.5, 9, 0.56, 14, 0.56, 16, 0.4, 18, 0.4, 20, 0.52, 23, 0.5),
    ...breath(1.2),
  ],
};

/** Lying on her back every part is turned back a quarter turn (rad) from standing: the back from the hips one way, the legs the other. The toes stay up, a little fallen forward. */
const LYING = Math.PI / 2;
const TOES_UP = -0.72;
const HAND_ON_BELLY: ArmPose = [0.12, 0.4, -1.14, -1.77];
const BESIDE_HER: ArmPose = [0.04, 0.24, -0.3, -0.35];
const BY_HER_HEAD: ArmPose = [-0.1, 1.9, 1.35, -1.5];
const SLEEP_ROUND = 58;
/** Asleep on her back on a bed `surface` high, her head the way her back is: a hand on her belly that goes up beside her head now and then, the head rolling over, one knee drawn up a while, slow breaths. */
const ASLEEP: ClipSpec = {
  blendIn: 1.4,
  blendOut: 1.1,
  tracks: [
    hold(CHANNEL.seat, 1),
    hold(CHANNEL.torsoPitch, -LYING),
    ...[MAIN, OTHER].map((group) => hold(legPart(group, "rolled"), TOES_UP)),
    loop(legPart(MAIN, "swing"), SLEEP_ROUND, 0, -LYING, 20, -LYING, 22.5, -LYING - 0.5, 41, -LYING - 0.5, 44, -LYING, SLEEP_ROUND, -LYING),
    loop(legPart(MAIN, "knee"), SLEEP_ROUND, 0, 0.03, 20, 0.03, 22.5, 1.02, 41, 1.02, 44, 0.03, SLEEP_ROUND, 0.03),
    loop(legPart(MAIN, "out"), SLEEP_ROUND, 0, 0.1, 20, 0.1, 22.5, 0.3, 41, 0.3, 44, 0.1, SLEEP_ROUND, 0.1),
    hold(legPart(OTHER, "swing"), -LYING),
    hold(legPart(OTHER, "knee"), 0.03),
    hold(legPart(OTHER, "out"), 0.13),
    ...armThrough(MAIN, SLEEP_ROUND, [0, HAND_ON_BELLY], [26, HAND_ON_BELLY], [28.5, BY_HER_HEAD], [49, BY_HER_HEAD], [51.5, HAND_ON_BELLY], [SLEEP_ROUND, HAND_ON_BELLY]),
    ...armHeld(OTHER, BESIDE_HER),
    loop(CHANNEL.headYaw, SLEEP_ROUND, 0, 0.35, 15, 0.35, 17, -0.5, 37, -0.5, 39.5, 0.35, SLEEP_ROUND, 0.35),
    hold(CHANNEL.headPitch, 0.12),
    ...bothArms("out", (channel) => ({ ...loop(channel, 5.2, 0, 0, 2, 0.035, 2.6, 0.035, 5.2, 0), onTop: true as const })),
    ...bothArms("swing", (channel) => ({ ...loop(channel, 5.2, 0, 0, 2, -0.05, 2.6, -0.05, 5.2, 0), onTop: true as const })),
  ],
};

/** Two who go hand in hand are 0.62 m apart. A grown-up with a child by the hand: that arm low and a little out (`ActivityPose.grip` moves the hand toward the child), leaning to her now and then. */
const LEAD_CHILD: ClipSpec = {
  blendIn: 0.5,
  blendOut: BLEND.gentle,
  side: "partner",
  stands: true,
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    hold(armPart(MAIN, "handOut"), 0.25),
    hold(armPart(MAIN, "handY"), 0.72),
    hold(armPart(MAIN, "handZ"), 0.08),
    loop(CHANNEL.torsoRoll, 11, 0, 0.02, 4, 0.02, 5, 0.07, 7, 0.07, 8, 0.02, 11, 0.02),
    loop(CHANNEL.lookAtPartner, 11, 0, 0, 4, 0, 5, 0.7, 7, 0.7, 8, 0, 11, 0),
    ...breath(),
  ],
};
/** Where the hand with the leash is (m, her frame: x out to her right, y up, z ahead): the leash hangs from there (`LeashArt`). Things are held in the other. */
export const LEASH_HAND = { x: 0.24, y: 0.9, z: 0.26 } as const;
/** Out with the dog: the leash hand low before her, a look down at the dog now and then. */
const LEAD_DOG: ClipSpec = {
  blendIn: 0.5,
  blendOut: BLEND.gentle,
  side: "right",
  stands: true,
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    hold(armPart(MAIN, "handOut"), LEASH_HAND.x),
    hold(armPart(MAIN, "handY"), LEASH_HAND.y),
    hold(armPart(MAIN, "handZ"), LEASH_HAND.z),
    loop(CHANNEL.headPitch, 9, 0, 0, 5, 0, 5.8, 0.28, 7.4, 0.28, 8.2, 0, 9, 0),
    loop(CHANNEL.headYaw, 9, 0, 0, 5, 0, 5.8, 0.3, 7.4, 0.3, 8.2, 0, 9, 0),
    ...breath(),
  ],
};
/** The dog pulls once in so long. */
const TUG_S = 0.85;
/** Holding back a dog that goes for somebody: both hands on the leash before her, feet apart, one ahead, sat back against the pull, and hauled forward a little at every tug. */
const HAUL_DOG: ClipSpec = {
  blendIn: 0.3,
  blendOut: BLEND.gentle,
  side: "right",
  stands: true,
  tracks: [
    ...[MAIN, OTHER].map((group) => hold(armPart(group, "hand"), 1)),
    hold(armPart(MAIN, "handOut"), 0.1),
    hold(armPart(OTHER, "handOut"), -0.02),
    ...[MAIN, OTHER].map((group, at) => loop(armPart(group, "handZ"), TUG_S, 0, 0.36 + 0.1 * at, 0.25, 0.46 + 0.1 * at, TUG_S, 0.36 + 0.1 * at)),
    ...[MAIN, OTHER].map((group) => hold(armPart(group, "handY"), 1.02)),
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    hold(legPart(MAIN, "footZ"), 0.2),
    hold(legPart(OTHER, "footZ"), -0.16),
    hold(CHANNEL.pelvisDrop, 0.07),
    loop(CHANNEL.pelvisForward, TUG_S, 0, -0.08, 0.25, -0.02, TUG_S, -0.08),
    loop(CHANNEL.torsoPitch, TUG_S, 0, -0.24, 0.25, -0.1, TUG_S, -0.24),
    hold(CHANNEL.headPitch, 0.2),
  ],
};
/** The child: that hand out to the grown-up's (`ActivityPose.grip`), and here to about where it is when nobody has posed that. The figures are a child's 0.66 of a grown-up tall. */
const LED_BY_HAND: ClipSpec = {
  blendIn: 0.5,
  blendOut: BLEND.gentle,
  side: "partner",
  stands: true,
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    hold(armPart(MAIN, "handOut"), 0.52),
    hold(armPart(MAIN, "handY"), 1.12),
    hold(armPart(MAIN, "handZ"), 0.12),
    hold(CHANNEL.torsoRoll, 0.05),
    loop(CHANNEL.lookAtPartner, 9, 0, 0, 3, 0, 3.7, 0.7, 5.6, 0.7, 6.4, 0, 9, 0),
    ...breath(),
  ],
};

/** Behind a pram: both palms down on its handle, 0.95 m up and 0.35 m ahead, a look down into it now and then. */
const PUSH_PRAM: ClipSpec = {
  blendIn: 0.5,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...bothArms("hand", (channel) => hold(channel, 1)),
    ...bothArms("handOut", (channel) => hold(channel, 0.19)),
    ...bothArms("handY", (channel) => hold(channel, 0.97)),
    ...bothArms("handZ", (channel) => hold(channel, 0.35)),
    ...bothArms("roll", (channel) => hold(channel, -1.1)),
    hold(CHANNEL.torsoPitch, 0.06),
    loop(CHANNEL.headPitch, 8.3, 0, 0, 3, 0, 3.8, 0.35, 5.6, 0.35, 6.4, 0, 8.3, 0),
    ...breath(),
  ],
};

/** Ready for the ball: a little down in the knees, both hands before her, her eyes on whoever has it. */
const AWAIT_BALL: ClipSpec = {
  blendIn: 0.3,
  blendOut: 0.12,
  side: "left",
  tracks: [
    ...bothArms("hand", (channel) => hold(channel, 1)),
    ...bothArms("handZ", (channel) => hold(channel, 0.3)),
    ...bothArms("handY", (channel) => hold(channel, 1.05)),
    ...bothArms("handOut", (channel) => hold(channel, 0.12)),
    hold(CHANNEL.pelvisDrop, 0.05),
    hold(CHANNEL.torsoPitch, 0.12),
    hold(CHANNEL.lookAtPartner, 1),
    ...breath(),
  ],
};

/** The arm is drawn back past the ear, the other foot goes ahead, and the ball leaves the hand at 0.42 s (`society-catch.ts`), the body after it. */
const THROW_BALL: ClipSpec = {
  blendIn: 0.12,
  blendOut: 0.25,
  side: "left",
  tracks: [
    track(armPart(MAIN, "hand"), 0, 1, 0.65, 1, 0.9, 0),
    track(armPart(MAIN, "handZ"), 0, 0.25, 0.28, -0.25, 0.42, 0.5, 0.6, 0.42, 0.9, 0.2),
    track(armPart(MAIN, "handY"), 0, 1.05, 0.28, 1.5, 0.42, 1.56, 0.62, 1, 0.9, 0.9),
    track(armPart(MAIN, "handOut"), 0, 0.12, 0.28, 0.36, 0.42, 0.18, 0.62, 0.02, 0.9, 0.12),
    track(armPart(OTHER, "swing"), 0, -0.5, 0.28, -1.15, 0.45, -0.2, 0.9, 0),
    track(armPart(OTHER, "elbow"), 0, -1, 0.28, -0.35, 0.45, -0.9, 0.9, -0.2),
    track(CHANNEL.torsoTwist, 0, 0, 0.28, 0.45, 0.42, -0.35, 0.9, 0),
    track(CHANNEL.torsoPitch, 0, 0.1, 0.28, -0.05, 0.45, 0.22, 0.9, 0),
    track(CHANNEL.pelvisForward, 0, 0, 0.28, -0.05, 0.45, 0.12, 0.9, 0),
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    track(legPart(OTHER, "footZ"), 0, 0, 0.12, 0, 0.34, 0.24, 0.7, 0.24, 0.9, 0),
    track(legPart(OTHER, "raise"), 0, 0, 0.12, 0, 0.23, 0.07, 0.34, 0, 0.7, 0, 0.8, 0.03, 0.9, 0),
    hold(CHANNEL.lookAtPartner, 1),
  ],
};

/** Both hands go out to the ball, close on it at 0.4 s and take it to the chest. */
const CATCH_BALL: ClipSpec = {
  blendIn: 0.12,
  blendOut: 0.25,
  side: "left",
  tracks: [
    ...bothArms("hand", (channel) => hold(channel, 1)),
    ...bothArms("handZ", (channel) => track(channel, 0, 0.3, 0.3, 0.48, 0.4, 0.44, 0.55, 0.26, 0.9, 0.28)),
    ...bothArms("handY", (channel) => track(channel, 0, 1.05, 0.3, 1.34, 0.4, 1.3, 0.55, 1.14, 0.9, 1.05)),
    ...bothArms("handOut", (channel) => track(channel, 0, 0.12, 0.3, 0.07, 0.4, 0.045, 0.9, 0.08)),
    track(CHANNEL.torsoPitch, 0, 0.12, 0.35, 0.02, 0.55, 0.14, 0.9, 0.12),
    track(CHANNEL.pelvisDrop, 0, 0.05, 0.4, 0.02, 0.55, 0.08, 0.9, 0.05),
    hold(CHANNEL.lookAtPartner, 1),
  ],
};

/** One hand on the hip, the other up and shaken at whoever stands there, her back bent to him. */
const SCOLD: ClipSpec = {
  blendIn: BLEND.usual,
  blendOut: BLEND.usual,
  side: "left",
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    hold(armPart(MAIN, "handZ"), 0.4),
    loop(armPart(MAIN, "handY"), 2.4, 0, 1.36, 0.3, 1.46, 0.6, 1.36, 0.9, 1.46, 1.2, 1.36, 2.4, 1.36),
    loop(armPart(MAIN, "handOut"), 2.4, 0, 0.14, 0.3, 0.2, 0.6, 0.12, 0.9, 0.2, 1.2, 0.14, 2.4, 0.14),
    ...armHeld(OTHER, ON_HIP),
    loop(CHANNEL.torsoPitch, 4.8, 0, 0.1, 1.2, 0.17, 2.4, 0.1, 3.6, 0.13, 4.8, 0.1),
    loop(CHANNEL.headPitch, 2.4, 0, 0.05, 0.45, 0.16, 0.9, 0.05, 2.4, 0.05),
    hold(CHANNEL.lookAtPartner, 1),
    ...breath(),
  ],
};

/** Arms down, the head hung, looking at her own feet, now and then a look up. */
const HANG_HEAD: ClipSpec = {
  blendIn: BLEND.settling,
  blendOut: BLEND.usual,
  tracks: [
    ...armHeld(MAIN, HANGING),
    ...armHeld(OTHER, HANGING),
    loop(CHANNEL.headPitch, 7.5, 0, 0.6, 4, 0.62, 4.6, 0.25, 5.4, 0.25, 6.1, 0.6, 7.5, 0.6),
    hold(CHANNEL.torsoPitch, 0.12),
    loop(CHANNEL.torsoTwist, 5.2, 0, 0, 1.3, 0.09, 2.6, 0, 3.9, -0.09, 5.2, 0),
    ...breath(),
  ],
};

/** Down to something at her feet and up again, the hand that holds things at the ground from 0.7 to 0.95 s: picking up or setting down. */
const PICK_UP: ClipSpec = {
  blendIn: 0.12,
  blendOut: BLEND.usual,
  side: "left",
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    track(CHANNEL.pelvisDrop, 0, 0, 0.75, 0.4, 0.95, 0.4, 1.6, 0),
    track(CHANNEL.pelvisForward, 0, 0, 0.75, -0.1, 0.95, -0.1, 1.6, 0),
    track(CHANNEL.torsoPitch, 0, 0, 0.7, 1.06, 0.95, 1.06, 1.6, 0),
    track(CHANNEL.torsoTwist, 0, 0, 0.7, -0.22, 0.95, -0.22, 1.5, 0),
    track(CHANNEL.headPitch, 0, 0, 0.3, 0.3, 0.8, -0.2, 1.3, 0.05, 1.6, 0),
    track(legPart(OTHER, "footZ"), 0, 0, 0.3, 0.16, 1.2, 0.16, 1.5, 0),
    track(legPart(OTHER, "raise"), 0, 0, 0.15, 0.04, 0.3, 0, 1.2, 0, 1.35, 0.04, 1.5, 0),
    track(legPart(MAIN, "footZ"), 0, 0, 0.6, -0.1, 0.95, -0.1, 1.5, 0),
    track(legPart(MAIN, "turnedOver"), 0, 0, 0.6, 0.55, 0.95, 0.55, 1.5, 0),
    track(armPart(MAIN, "hand"), 0, 0, 0.15, 0, 0.7, 1, 0.95, 1, 1.5, 0),
    hold(armPart(MAIN, "handOut"), 0.12),
    hold(armPart(MAIN, "handY"), 0.03),
    hold(armPart(MAIN, "handZ"), 0.36),
    ...armThrough(MAIN, null, [0, HANGING], [0.6, [-0.6, 0.1, 0, -0.2]], [1.6, HANGING]),
    ...armThrough(OTHER, null, [0, HANGING], [0.7, [-0.75, 0.12, -0.4, -1.15]], [1, [-0.75, 0.12, -0.4, -1.15]], [1.6, HANGING]),
  ],
};

const REEL_ROUND = 7.4;
const FLAILING: ArmPose = [-0.35, 0.85, 0.2, -0.55];
const FLUNG: ArmPose = [0.3, 0.6, 0, -0.35];
const LIMP: ArmPose = [-0.1, 0.18, 0, -0.2];
/** Reeling drunk: the body goes over to one side and past its feet, a foot steps out to catch it, over to the other; the head hangs, the arms come up for balance. As much of it as she has drunk (`fillPersonal`). */
const STAGGER: ClipSpec = {
  blendIn: 0.6,
  blendOut: 0.5,
  stands: true,
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    loop(CHANNEL.pelvisSide, REEL_ROUND, 0, 0, 1.1, 0.09, 1.9, 0.12, 2.9, 0.01, 4, -0.1, 4.7, -0.13, 5.8, -0.02, 6.6, 0.02, REEL_ROUND, 0),
    loop(CHANNEL.pelvisForward, REEL_ROUND, 0, 0, 1.5, 0.05, 3.1, -0.05, 4.7, 0.06, 6.2, -0.03, REEL_ROUND, 0),
    loop(CHANNEL.pelvisDrop, REEL_ROUND, 0, 0.02, 1.9, 0.06, 2.9, 0.025, 4.7, 0.07, 5.8, 0.02, REEL_ROUND, 0.02),
    loop(CHANNEL.torsoRoll, REEL_ROUND, 0, 0, 1.4, 0.16, 2.1, 0.24, 3.1, -0.05, 4.2, -0.2, 4.9, -0.24, 6, 0.04, REEL_ROUND, 0),
    loop(CHANNEL.torsoPitch, REEL_ROUND, 0, 0.1, 1.6, 0.26, 3.1, -0.06, 4.8, 0.3, 6.2, 0, REEL_ROUND, 0.1),
    loop(CHANNEL.torsoTwist, REEL_ROUND, 0, 0, 2, -0.22, 3.4, 0.05, 4.9, 0.25, 6.4, 0, REEL_ROUND, 0),
    loop(CHANNEL.headPitch, REEL_ROUND, 0, 0.3, 1.7, 0.36, 3.1, -0.06, 4.9, 0.4, 6.2, 0.1, REEL_ROUND, 0.3),
    loop(CHANNEL.headYaw, REEL_ROUND, 0, 0, 2.2, 0.25, 4, -0.1, 5.1, -0.3, REEL_ROUND, 0),
    loop(legPart(MAIN, "out"), REEL_ROUND, 0, 0.04, 1.6, 0.04, 2.05, 0.24, 5, 0.24, 5.5, 0.04, REEL_ROUND, 0.04),
    loop(legPart(MAIN, "raise"), REEL_ROUND, 0, 0, 1.6, 0, 1.82, 0.07, 2.05, 0, 5, 0, 5.25, 0.05, 5.5, 0, REEL_ROUND, 0),
    loop(legPart(OTHER, "out"), REEL_ROUND, 0, 0.04, 4.4, 0.04, 4.8, 0.22, 6.4, 0.22, 6.9, 0.04, REEL_ROUND, 0.04),
    loop(legPart(OTHER, "raise"), REEL_ROUND, 0, 0, 4.4, 0, 4.6, 0.07, 4.8, 0, 6.4, 0, 6.65, 0.05, 6.9, 0, REEL_ROUND, 0),
    loop(legPart(OTHER, "footZ"), REEL_ROUND, 0, 0, 4.4, 0, 4.8, 0.12, 6.4, 0.12, 6.9, 0, REEL_ROUND, 0),
    ...armThrough(MAIN, REEL_ROUND, [0, LIMP], [1.2, LIMP], [2, FLAILING], [2.9, LIMP], [4.1, LIMP], [4.8, FLUNG], [5.8, LIMP], [REEL_ROUND, LIMP]),
    ...armThrough(OTHER, REEL_ROUND, [0, LIMP], [1.3, LIMP], [2, FLUNG], [3, LIMP], [4.2, LIMP], [4.9, FLAILING], [6, LIMP], [REEL_ROUND, LIMP]),
  ],
};

/** A beat (s) of the music: two to a decision tick, so people who begin on one dance together. */
const BEAT = 0.5;
const DANCE_BEATS = 32;
const DANCE_ROUND = DANCE_BEATS * BEAT;
/** A track that comes round every `beats` beats, its values a beat apart, the first again at the end. */
const onBeats = (channel: number, ...values: number[]): TrackSpec => loop(channel, values.length * BEAT, ...values.flatMap((value, at) => [at * BEAT, value]), values.length * BEAT, values[0]!);
/** Arm `group` through the round, one pose a beat. */
const dancingArm = (group: number, poseAt: (beat: number) => ArmPose): TrackSpec[] => armThrough(group, DANCE_ROUND, ...Array.from({ length: DANCE_BEATS + 1 }, (_, beat) => [beat * BEAT, poseAt(beat % DANCE_BEATS)] as const));
const PUMP_UP: ArmPose = [-0.75, 0.3, -0.35, -1.95];
const PUMP_DOWN: ArmPose = [-0.1, 0.32, -0.35, -1.5];
const RAISED: ArmPose = [-2.55, 0.28, 0, -0.75];
const RAISED_BENT: ArmPose = [-2.3, 0.36, 0, -1.35];
const SWAY_OPEN: ArmPose = [-0.35, 0.75, 0.2, -1.35];
const SWAY_IN: ArmPose = [-0.55, 0.35, -0.4, -1.6];
/** Dancing on the spot: down on every beat, the hips from side to side with a step aside and a touch, the fists pumping; half way round one hand goes up, then both arms sway open. */
const DANCE: ClipSpec = {
  blendIn: 0.5,
  blendOut: 0.5,
  stands: true,
  beat: BEAT,
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    loop(CHANNEL.pelvisDrop, BEAT, 0, 0.055, 0.25, 0.018, BEAT, 0.055),
    onBeats(CHANNEL.pelvisSide, 0.075, 0.055, -0.075, -0.055),
    onBeats(CHANNEL.torsoRoll, -0.12, -0.05, 0.12, 0.05),
    onBeats(CHANNEL.torsoTwist, 0.2, -0.06, -0.2, 0.06),
    loop(CHANNEL.torsoPitch, BEAT, 0, 0.09, 0.25, 0.03, BEAT, 0.09),
    loop(CHANNEL.headPitch, BEAT, 0, 0.13, 0.25, -0.04, BEAT, 0.13),
    loop(CHANNEL.headYaw, DANCE_ROUND, 0, 0, 3, 0.25, 6, -0.2, 9, 0.3, 12, -0.3, DANCE_ROUND, 0),
    // The foot the weight has left steps to the other and out again.
    loop(legPart(MAIN, "out"), 4 * BEAT, 0, 0.1, 0.55, 0.1, 0.9, -0.02, 1.55, -0.02, 1.9, 0.1, 2, 0.1),
    loop(legPart(MAIN, "raise"), 4 * BEAT, 0, 0, 0.55, 0, 0.72, 0.05, 0.9, 0, 1.55, 0, 1.72, 0.05, 1.9, 0, 2, 0),
    loop(legPart(OTHER, "out"), 4 * BEAT, 0, -0.02, 0.05, -0.02, 0.45, 0.1, 1.55, 0.1, 1.95, -0.02, 2, -0.02),
    loop(legPart(OTHER, "raise"), 4 * BEAT, 0, 0, 0.05, 0, 0.25, 0.05, 0.45, 0, 1.55, 0, 1.75, 0.05, 1.95, 0, 2, 0),
    ...dancingArm(MAIN, (beat) => (beat < 12 ? (beat % 2 === 0 ? PUMP_UP : PUMP_DOWN) : beat < 22 ? (beat % 2 === 0 ? RAISED : RAISED_BENT) : beat % 4 < 2 ? SWAY_OPEN : SWAY_IN)),
    ...dancingArm(OTHER, (beat) => (beat < 22 ? (beat % 2 === 0 ? PUMP_DOWN : PUMP_UP) : beat % 4 < 2 ? SWAY_IN : SWAY_OPEN)),
  ],
};

/** The grill as its cook has it (m, his frame): the tongs reach from his hand to the grate before him, lifted clear of it as they go from one thing to the next. */
const COOK = { over: 1.02, lifted: 1.12, near: 0.36, far: 0.42, right: 0.26, left: 0.06 } as const;
const TURN_OVER = 6.4;
/** At the grill: one patty turned, then the next, a look round at the others, the free hand on the hip. */
const GRILL: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  side: "right",
  stands: true,
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    loop(armPart(MAIN, "handOut"), TURN_OVER, 0, COOK.right, 1.6, COOK.right, 2.2, COOK.left, 3.8, COOK.left, 4.6, COOK.right, TURN_OVER, COOK.right),
    loop(armPart(MAIN, "handZ"), TURN_OVER, 0, COOK.near, 0.5, COOK.far, 1.2, COOK.far, 1.6, COOK.near, 2.4, COOK.far, 3.2, COOK.far, 3.8, COOK.near, TURN_OVER, COOK.near),
    loop(armPart(MAIN, "handY"), TURN_OVER, 0, COOK.lifted, 0.5, COOK.over, 0.9, COOK.over, 1.6, COOK.lifted, 2.4, COOK.over, 2.9, COOK.over, 3.8, COOK.lifted, TURN_OVER, COOK.lifted),
    ...weightShift(TURN_OVER, [0, 0.03], [2.2, -0.02], [4.6, 0.03], [TURN_OVER, 0.03]),
    loop(CHANNEL.torsoTwist, TURN_OVER, 0, 0.05, 1.6, 0.05, 2.4, -0.08, 3.8, -0.08, 5, 0.05, TURN_OVER, 0.05),
    hold(CHANNEL.torsoPitch, 0.13),
    loop(CHANNEL.headPitch, TURN_OVER, 0, 0.32, 3.8, 0.32, 4.6, 0, 5.6, 0, TURN_OVER, 0.32),
    loop(CHANNEL.headYaw, TURN_OVER, 0, 0, 3.8, 0, 4.6, 0.45, 5.4, 0.45, TURN_OVER, 0),
  ],
};

/** The decks as whoever plays has them (m, his frame): a desk before him, a record to each hand, the mixer between them. */
const DECKS = { up: 1.17, ahead: 0.56, record: 0.5, mixer: 0.1 } as const;
/** Playing at the decks: a hand on the record, the other from its own to the mixer and back, the head nodding on every beat; for a few beats of each round one hand goes up. */
const MIX: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  stands: true,
  beat: BEAT,
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    loop(CHANNEL.pelvisDrop, BEAT, 0, 0.03, 0.25, 0.008, BEAT, 0.03),
    loop(CHANNEL.pelvisSide, 4 * BEAT, 0, 0.03, 2 * BEAT, -0.03, 4 * BEAT, 0.03),
    hold(CHANNEL.torsoPitch, 0.2),
    loop(CHANNEL.torsoTwist, DANCE_ROUND, 0, 0, 3, 0.08, 6, 0.08, 7, -0.06, 11, -0.06, DANCE_ROUND, 0),
    loop(CHANNEL.headPitch, BEAT, 0, 0.32, 0.25, 0.16, BEAT, 0.32),
    loop(CHANNEL.headYaw, DANCE_ROUND, 0, 0, 3, 0.3, 5, 0.3, 7, -0.25, 10, -0.25, 11, 0, DANCE_ROUND, 0),
    ...bothArms("handY", (channel) => hold(channel, DECKS.up)),
    ...bothArms("handZ", (channel) => hold(channel, DECKS.ahead)),
    hold(armPart(MAIN, "hand"), 1),
    loop(armPart(MAIN, "handOut"), DANCE_ROUND, 0, DECKS.record, 2, DECKS.record, 2.6, DECKS.mixer, 5, DECKS.mixer, 5.6, DECKS.record, 9, DECKS.record, 9.6, DECKS.mixer, 14, DECKS.mixer, 14.6, DECKS.record, DANCE_ROUND, DECKS.record),
    loop(armPart(OTHER, "hand"), DANCE_ROUND, 0, 1, 10.5, 1, 11, 0, 14.5, 0, 15, 1, DANCE_ROUND, 1),
    hold(armPart(OTHER, "handOut"), DECKS.record),
    ...dancingArm(OTHER, (beat) => (beat % 2 === 0 ? RAISED : RAISED_BENT)),
  ],
};

/** A toast: the glass in the hand that holds things goes up and forward, meets the others' and comes back to where it is carried. */
const CHEERS: ClipSpec = {
  blendIn: 0.25,
  blendOut: BLEND.usual,
  side: "left",
  stands: true,
  tracks: [
    hold(armPart(MAIN, "hand"), 1),
    track(armPart(MAIN, "handY"), 0, 1.1, 0.7, 1.58, 1, 1.5, 1.7, 1.55, 2.6, 1.115),
    track(armPart(MAIN, "handZ"), 0, 0.38, 0.7, 0.5, 1, 0.62, 1.3, 0.5, 2.6, 0.38),
    track(armPart(MAIN, "handOut"), 0, 0.2, 0.7, 0.12, 1, 0.02, 1.4, 0.12, 2.6, 0.2),
    track(CHANNEL.torsoPitch, 0, 0, 1, 0.1, 1.5, -0.05, 2.6, 0),
    track(CHANNEL.torsoTwist, 0, 0, 1, -0.16, 2.4, 0),
    track(CHANNEL.headPitch, 0, 0, 0.8, -0.14, 1.8, -0.1, 2.6, 0),
    track(CHANNEL.lookAtPartner, 0, 0, 0.5, 0.8, 1.9, 0.8, 2.6, 0),
    ...armThrough(OTHER, null, [0, HANGING], [0.8, [-0.35, 0.4, 0.1, -1.2]], [1.7, [-0.3, 0.36, 0.1, -1.1]], [2.7, HANGING]),
    // At a table she keeps her seat, and the free hand her lap.
    ...only("seated", [...seated(), hold(armPart(OTHER, "lap"), 1), ...armHeld(OTHER, IN_LAP), track(CHANNEL.torsoPitch, 0, SEATED_PITCH, 1, 0.17, 1.6, 0, 2.6, SEATED_PITCH)]),
  ],
};

/** Something small dropped into a bin at her waist's height before her: the hand out over it, let go at 0.65 s, and back. */
const TOSS_LITTER: ClipSpec = {
  blendIn: 0.12,
  blendOut: BLEND.usual,
  side: "left",
  stands: true,
  tracks: [
    track(armPart(MAIN, "hand"), 0, 1, 0.75, 1, 1.25, 0),
    track(armPart(MAIN, "handY"), 0, 1.1, 0.35, 1.2, 0.6, 1.06, 0.8, 1.08),
    track(armPart(MAIN, "handZ"), 0, 0.38, 0.6, 0.66, 0.8, 0.66),
    track(armPart(MAIN, "handOut"), 0, 0.2, 0.6, 0.1),
    track(CHANNEL.torsoPitch, 0, 0, 0.6, 0.2, 0.8, 0.2, 1.3, 0),
    track(CHANNEL.torsoTwist, 0, 0, 0.6, -0.18, 0.8, -0.18, 1.3, 0),
    track(CHANNEL.headPitch, 0, 0, 0.5, 0.35, 0.85, 0.35, 1.3, 0),
  ],
};

/** A broom's shaft through both hands (m, her frame, the fingertips): the lower one is the hand that holds things. */
const SHAFT = { lowUp: 0.905, lowAhead: 0.44, highUp: 1.24, highAhead: 0.35 } as const;
const STROKE = 1.7;
/** Sweeping: short strokes across her front, both hands on the shaft, which is carried from side to side and lifted on the way back, the body turning with it. */
const SWEEP: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  side: "left",
  stands: true,
  tracks: [
    ...bothArms("hand", (channel) => hold(channel, 1)),
    loop(armPart(MAIN, "handOut"), STROKE, 0, 0.18, 0.6, -0.06, 0.8, -0.07, 1.5, 0.18, STROKE, 0.18),
    loop(armPart(MAIN, "handZ"), STROKE, 0, SHAFT.lowAhead, 0.4, SHAFT.lowAhead + 0.06, 0.8, SHAFT.lowAhead, STROKE, SHAFT.lowAhead),
    loop(armPart(MAIN, "handY"), STROKE, 0, SHAFT.lowUp, 0.8, SHAFT.lowUp, 1.15, SHAFT.lowUp + 0.05, STROKE, SHAFT.lowUp),
    loop(armPart(OTHER, "handOut"), STROKE, 0, -0.25, 0.6, -0.03, 0.8, 0, 1.5, -0.25, STROKE, -0.25),
    loop(armPart(OTHER, "handZ"), STROKE, 0, SHAFT.highAhead, 0.4, SHAFT.highAhead + 0.06, 0.8, SHAFT.highAhead, STROKE, SHAFT.highAhead),
    loop(armPart(OTHER, "handY"), STROKE, 0, SHAFT.highUp, 0.8, SHAFT.highUp, 1.15, SHAFT.highUp + 0.05, STROKE, SHAFT.highUp),
    ...weightShift(STROKE, [0, 0.03], [0.7, -0.03], [1.5, 0.03], [STROKE, 0.03]),
    loop(CHANNEL.torsoTwist, STROKE, 0, 0.1, 0.7, -0.16, 1.5, 0.1, STROKE, 0.1),
    hold(CHANNEL.torsoPitch, 0.17),
    hold(CHANNEL.headPitch, 0.32),
  ],
};

/** The hand that holds the palette, before the waist. */
const PALETTE: ArmPose = [-0.35, 0.12, -0.7, -1.35];
const PAINTING = 11;
/** Painting at an easel: strokes across a canvas an arm's length ahead, down to the palette for more, and a look at it with the head on one side. */
const PAINT: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...weightShift(PAINTING, [0, 0.025], [4.5, -0.02], [9, 0.025], [PAINTING, 0.025]),
    hold(armPart(MAIN, "hand"), 1),
    loop(armPart(MAIN, "handZ"), PAINTING, 0, 0.49, 0.7, 0.45, 1.4, 0.49, 3.2, 0.49, 4.2, 0.3, 5.2, 0.3, 6.2, 0.49, 8, 0.49, 9, 0.36, 10.2, 0.36, PAINTING, 0.49),
    loop(armPart(MAIN, "handY"), PAINTING, 0, 1.4, 1.4, 1.34, 2.3, 1.28, 3.2, 1.42, 4.2, 1.04, 5.2, 1.04, 6.2, 1.24, 8, 1.18, 9, 1.12, 10.2, 1.12, PAINTING, 1.4),
    loop(armPart(MAIN, "handOut"), PAINTING, 0, 0.04, 0.7, -0.05, 1.4, 0.06, 2.3, -0.1, 3.2, 0.12, 4.2, -0.1, 5.2, -0.06, 6.2, 0.1, 8, -0.08, PAINTING, 0.04),
    ...armHeld(OTHER, PALETTE),
    loop(CHANNEL.torsoTwist, PAINTING, 0, 0, 2.3, -0.05, 4.2, 0.06, 6.2, 0, PAINTING, 0),
    loop(CHANNEL.torsoPitch, PAINTING, 0, 0.05, 3.2, 0.05, 8, 0.07, 9.2, -0.05, 10.2, -0.05, PAINTING, 0.05),
    loop(CHANNEL.headPitch, PAINTING, 0, 0.05, 3.2, 0.05, 4.2, 0.42, 5, 0.42, 6, 0.08, 9.2, 0, PAINTING, 0.05),
  ],
};

/** Before the TV, back in the cushions: hands in the lap, a slow shift of the weight, one foot set out, a word to whoever has the other seat. */
const WATCH: ClipSpec = {
  blendIn: 0,
  blendOut: 0,
  tracks: [
    ...seated(),
    // Farther in than she sat down: her back is at the sofa's.
    hold(CHANNEL.pelvisForward, -0.08),
    ...bothArms("lap", (channel) => hold(channel, 1)),
    ...armHeld(MAIN, IN_LAP),
    ...armHeld(OTHER, IN_LAP),
    loop(legPart(MAIN, "footZ"), 41, 0, 0.42, 16, 0.42, 17.5, 0.3, 30, 0.3, 31.5, 0.42, 41, 0.42),
    loop(CHANNEL.torsoPitch, 33, 0, -0.2, 13, -0.2, 14.6, -0.12, 24, -0.12, 25.6, -0.2, 33, -0.2),
    loop(CHANNEL.torsoRoll, 27, 0, 0.05, 11, 0.05, 12.8, -0.05, 24, -0.05, 25.8, 0.05, 27, 0.05),
    loop(CHANNEL.headPitch, 19, 0, 0.12, 9, 0.12, 10, 0.18, 14, 0.18, 15, 0.12, 19, 0.12),
    loop(CHANNEL.headYaw, 23, 0, 0, 15, 0, 15.8, 0.6, 17.6, 0.6, 18.4, 0, 23, 0),
    ...breath(),
  ],
};

/** At a video game: bent over the controller on the edge of the seat, eyes up on the TV, leaning into the bends and jerking up at a jump. */
const PLAY: ClipSpec = {
  blendIn: 0,
  blendOut: 0,
  tracks: [
    ...seated(),
    loop(CHANNEL.torsoPitch, 11, 0, 0.3, 4, 0.3, 4.25, 0.18, 4.9, 0.3, 8, 0.34, 11, 0.3),
    loop(CHANNEL.torsoRoll, 7, 0, 0, 1, 0.13, 2.1, 0.02, 3.2, -0.14, 4.4, 0, 5.4, 0.06, 7, 0),
    loop(CHANNEL.torsoTwist, 7, 0, 0, 1, -0.06, 3.2, 0.06, 4.4, 0, 7, 0),
    loop(CHANNEL.headPitch, 11, 0, -0.2, 4, -0.2, 4.25, -0.1, 4.9, -0.2, 8, -0.24, 11, -0.2),
    ...breath(),
  ],
};

/** A golf swing (s): the club goes back, stops at the top, is through the ball, and is held high while he looks after it. */
const SWING = { back: 1.6, top: 2.45, down: 2.7, strike: STRIKE_SECONDS, finish: 3.35, held: 4.9, over: 6 } as const;
/** Both hands on the grip over the ball (m). */
const GRIP = { ahead: 0.4, up: 0.8 } as const;
/** One of the hands through the swing: `out` says how far aside (m) it is at the top and at the finish, `low` how much lower on the grip it is. */
const swingHand = (group: number, top: number, finish: number, low: number): TrackSpec[] => {
  const { back, top: up, down, strike, finish: end, held, over } = SWING;
  return [
    hold(armPart(group, "hand"), 1),
    track(armPart(group, "handOut"), 0, 0, back, 0, up, top, down, top, strike, 0, end, finish, held, finish, over, 0),
    track(armPart(group, "handZ"), 0, GRIP.ahead, back, GRIP.ahead, up, 0.16, down, 0.18, strike, GRIP.ahead, end, 0.16, held, 0.16, over, GRIP.ahead),
    track(armPart(group, "handY"), 0, GRIP.up - low, 0.7, GRIP.up - low + 0.05, back, GRIP.up - low, up, 1.42, down, 1.38, strike, GRIP.up - low, end, 1.46, held, 1.46, over, GRIP.up - low),
  ];
};
/** Teeing off, the ball before his feet and the street on his left: a look down the club, back round his right shoulder, through the ball, and the ball followed with his eyes. */
const TEE_OFF: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  side: "left",
  stands: true,
  tracks: [
    ...swingHand(MAIN, -0.34, 0.3, 0),
    ...swingHand(OTHER, 0.3, -0.34, 0.08),
    track(CHANNEL.torsoTwist, 0, 0, SWING.back, 0, SWING.top, -0.85, SWING.down, -0.8, SWING.strike, 0.15, SWING.finish, 0.95, SWING.held, 0.95, SWING.over, 0),
    track(CHANNEL.torsoPitch, 0, 0.3, SWING.strike, 0.28, SWING.finish, 0.02, SWING.held, 0, SWING.over, 0.15),
    track(CHANNEL.headPitch, 0, 0.4, SWING.strike, 0.42, SWING.finish, -0.1, SWING.held, -0.15, SWING.over, 0.1),
    track(CHANNEL.headYaw, 0, 0, SWING.top, 0.45, SWING.strike, 0, SWING.finish, 0.55, SWING.held, 0.6, SWING.over, 0),
    track(CHANNEL.pelvisSide, 0, 0, SWING.top, -0.04, SWING.finish, 0.06, SWING.held, 0.06, SWING.over, 0),
  ],
};

const ARM_LOOSE: ArmPose = [-0.1, 0.16, 0, -0.45];
/** The hand of somebody beating time in front of him. */
const BEAT_UP: ArmPose = [-0.75, 0.22, 0, -1.25];
const BEAT_DOWN: ArmPose = [-0.3, 0.2, 0, -0.95];
const ARM_SWEEPS: ArmPose = [-0.5, 1, 0.3, -0.55];
const HAND_TO_HEART: ArmPose = [-0.35, 0.15, -0.95, -2.05];
/** Singing out loud: head back, swaying, one hand beating time, for a line at the heart, once a verse swept out; the other hangs and swings along. */
const SING: ClipSpec = {
  blendIn: 0.5,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...weightShift(4, [0, 0.06], [2, -0.06], [4, 0.06]),
    loop(CHANNEL.torsoPitch, 6, 0, -0.1, 2, -0.18, 3.6, -0.06, 6, -0.1),
    loop(CHANNEL.headPitch, 6, 0, -0.3, 2, -0.45, 3.6, -0.2, 6, -0.3),
    ...armThrough(MAIN, 16, [0, BEAT_DOWN], [1, BEAT_UP], [2, BEAT_DOWN], [3, BEAT_UP], [4, BEAT_DOWN], [5, ARM_SWEEPS], [6.2, ARM_SWEEPS], [7.2, HAND_TO_HEART], [11, HAND_TO_HEART], [12, BEAT_DOWN], [13, BEAT_UP], [14, BEAT_DOWN], [15, BEAT_UP], [16, BEAT_DOWN]),
    ...armThrough(OTHER, 4, [0, ARM_LOOSE], [2, [-0.5, 0.2, 0, -0.75]], [4, ARM_LOOSE]),
  ],
};

const CUPPED_AT_MOUTH: ArmPose = [-1.14, 0.39, -0.21, -2.33];
/** Howling at the moon: bent for breath, then the head right back and the hands cupped at the mouth. */
const HOWL: ClipSpec = {
  blendIn: BLEND.gentle,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    hold(CHANNEL.plant, PLANTED_THROUGHOUT),
    loop(CHANNEL.pelvisDrop, 5.5, 0, 0.05, 0.9, 0.005, 4.4, 0.005, 5.5, 0.05),
    loop(CHANNEL.torsoPitch, 5.5, 0, 0.2, 0.9, -0.24, 4, -0.28, 5.5, 0.2),
    loop(CHANNEL.headPitch, 5.5, 0, 0.1, 0.9, -0.62, 4, -0.66, 5.5, 0.1),
    ...armHeld(MAIN, CUPPED_AT_MOUTH),
    ...armHeld(OTHER, CUPPED_AT_MOUTH),
  ],
};

/** Both arms round a post 0.3 m ahead, a cheek on it, rocking a little. */
const HUG_POST: ClipSpec = {
  blendIn: 0.6,
  blendOut: BLEND.gentle,
  stands: true,
  tracks: [
    ...weightShift(6.4, [0, 0.03], [3.2, -0.03], [6.4, 0.03]),
    hold(CHANNEL.pelvisForward, 0.05),
    hold(CHANNEL.torsoPitch, 0.18),
    ...armHeld(MAIN, [-1.4, 0.97, -0.51, -1.53]),
    ...armHeld(OTHER, [-1.12, 0.97, -0.51, -1.53]),
    hold(CHANNEL.headYaw, 0.95),
    loop(CHANNEL.headPitch, 6.4, 0, 0, 3.2, 0.06, 6.4, 0),
    ...breath(),
  ],
};

const HOLDING_BIN: ArmPose = [-1.02, 1.55, 1.32, -2.1];
/** A bin over the head, held up on both sides, feeling the way with short steps. */
const WEAR_BIN: ClipSpec = {
  blendIn: 0.6,
  blendOut: 0.5,
  stands: true,
  tracks: [
    ...weightShift(1.8, [0, 0.05], [0.9, -0.05], [1.8, 0.05]),
    loop(legPart(MAIN, "raise"), 1.8, 0, 0, 0.7, 0, 1, 0.05, 1.3, 0, 1.8, 0),
    loop(legPart(OTHER, "raise"), 1.8, 0, 0.03, 0.2, 0, 1.5, 0, 1.8, 0.03),
    ...armHeld(MAIN, HOLDING_BIN),
    ...armHeld(OTHER, HOLDING_BIN),
    loop(CHANNEL.torsoTwist, 5.2, 0, 0, 1.4, 0.35, 3.6, -0.35, 5.2, 0),
    loop(CHANNEL.torsoPitch, 3.1, 0, 0.02, 1.5, 0.1, 3.1, 0.02),
  ],
};

export const DAILY_CLIPS = {
  idle: IDLE,
  talk: TALK,
  mourn: MOURN,
  asleep: ASLEEP,
  leadChild: LEAD_CHILD,
  ledByHand: LED_BY_HAND,
  pushPram: PUSH_PRAM,
  pickUp: PICK_UP,
  throwBall: THROW_BALL,
  catchBall: CATCH_BALL,
  awaitBall: AWAIT_BALL,
  scold: SCOLD,
  hangHead: HANG_HEAD,
  stagger: STAGGER,
  dance: DANCE,
  mix: MIX,
  grill: GRILL,
  cheers: CHEERS,
  tossLitter: TOSS_LITTER,
  sweep: SWEEP,
  sing: SING,
  howl: HOWL,
  hugPost: HUG_POST,
  wearBin: WEAR_BIN,
  leadDog: LEAD_DOG,
  haulDog: HAUL_DOG,
  handsInPockets: HANDS_IN_POCKETS,
  stretch: STRETCH,
  checkWatch: CHECK_WATCH,
  shiver: SHIVER,
  wipeSweat: WIPE_SWEAT,
  sway: SWAY,
  paint: PAINT,
  teeOff: TEE_OFF,
  watch: WATCH,
  play: PLAY,
} as const satisfies Readonly<Partial<Record<ActivityName, ClipSpec>>>;
