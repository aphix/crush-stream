import * as THREE from "three";
import { SPECIES, SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { ANIMAL_STILL_SPEED, CAT_COAT, DOG_COAT, LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { type AnimalPoses, animalScale, type CrowdPoses, SIZE_OF_SPECIES } from "../ai/civilians/crowd-poses.ts";
import type { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { DOING } from "../ai/civilians/dog-temper.ts";
import { activeGround, NO_FLOOR } from "../world/ground.ts";
import { type CrowdSteps, DRAWN, DRAWN_AT, POSTURE } from "./snow-steps.ts";
import { heightInto, PQ_SIZE, PQ_X, PQ_Y, PQ_Z } from "../world/surfaces.ts";
import type { Stoops } from "../world/openworld/openworld-stoops.ts";
import { animalFigures, animalBody, animalLegs, animalPlant, type AnimalFigures, COLOUR_FLOATS, GROUND_FLOATS, INSTANCE_FLOATS, LEG_SWING, LIE_FRONT_FOLD, LIE_HIND_FOLD, LIFT_FLOATS, MATRIX_FLOATS, NECK_FLOATS, neckTop, PAW_HEIGHT, sitPitchOf, STRETCH_LEAST, STRETCH_MOST, STANCE, STANCE_FLOATS, TURN_FLOATS, turnAboutX } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import type { DummyMesh, MeshHit } from "./ragdoll-mesh.ts";
import { RIGS } from "./ragdoll-rigs.ts";
import { FAR_DRAW, FEET_Y, SIGHT_RADIUS } from "./civilian-art-constants.ts";
import type { CrowdSight } from "./civilian-art.ts";
import type { DrawnFloor } from "./civilian-pose.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { LeashArt } from "./leash-art.ts";
import { HIDE_GRACE } from "./openworld-sight.ts";

const FAR_DRAW_SQUARED = FAR_DRAW * FAR_DRAW;
/** Seconds a still animal sits before it lies down: a cat settles quicker than a dog (tuned by feel). */
const LIE_AFTER_SECONDS: Readonly<Record<number, number>> = { [SPECIES.cat]: 8, [SPECIES.dog]: 20 };
/** The time constant (s) a pose eases into sitting, lying or standing with: tuned by feel. */
const POSTURE_TAU = 0.4;
/** A petted animal turns its head at most this far (rad), and its tail swings this far (rad) this often (Hz): a dog wags, a cat swishes. Tuned by feel. */
const HEAD_TURN = 1;
/** Sniffing at something, its nose is down by this much (rad), and goes up and down by this much this often (Hz). */
const NOD = 0.95;
const SNIFF_NOD = 0.09;
const SNIFF_HZ = 2.2;
/** Barking it throws its head up and its chest with it, bowed down to play its chest is low and its rump up, behind its person's legs it holds its head low (rad). Tuned by feel. */
const BARK_HEAD = 0.5;
const BARK_CHEST = 0.1;
const BOW = 0.42;
const COWER = 0.35;
/** In the leash its chest goes up by as much as this (rad) so often (Hz). */
const REAR = 0.34;
const REAR_HZ = 1.2;
/** A chest this near (rad) to level is. */
const LEVEL = 1e-3;
const TAIL_SWING: Readonly<Record<number, number>> = { [SPECIES.cat]: 0.35, [SPECIES.dog]: 0.7 };
const TAIL_HZ: Readonly<Record<number, number>> = { [SPECIES.cat]: 1, [SPECIES.dog]: 3 };
/** Figures per species at once: a city of 300 has some thirty dogs, most of them indoors. */
const ANIMAL_SLOTS = 24;
/** Bodies of animals down or in the air at once, beside them. */
const DOWNED_SLOTS = 8;
/** A body's parts (`Rig`) at the paws' ends (front left, front right, hind left, hind right), and how far (m) under that part's middle its leg ends: a front leg's lower half has a quarter of the leg under it. */
const LEG_ENDS = [3, 5, 10, 11] as const;
const HEAD = 1;
const _trunk = new THREE.Vector3();
const _end = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _back = new THREE.Quaternion();
const _partTurn = new THREE.Quaternion();
const _size = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _placed = new THREE.Matrix4();
const _trunkDown = new THREE.Vector3();

/** Where the legs begin among a body's parts (`Rig`), and the hind ones among them; and how far (0 to 1) down one sits or lies when they are folded under it. */
const FRONT_LEGS_FROM = 2;
const HIND_LEGS_FROM = 6;
const HALF_DOWN = 0.5;
const UP = new THREE.Vector3(0, 1, 0);
/** `meets`' ray in the figure's frame, and in that of its turned and lowered body; the part asked, where it is met, and the feet's height. */
const _meet = new THREE.Ray();
const _body = new THREE.Ray();
const _partBox = new THREE.Box3();
const _metAt = new THREE.Vector3();
const MEET_FEET = new Float32Array(1);
/** The instance `write` places next: x, y, z, yaw, stride phase, gait, sit, lie, speed (m/s), how far its chest is down (rad), size to a grown one (its shape's own numbers, and the heights its paws and body are given, are a grown one's). Scratch the call reads, so no double is boxed to cross it (eight arguments boxed about 3 KB a frame for 32 animals). */
const PLACE = new Float64Array(11);
const AT = { x: 0, y: 1, z: 2, yaw: 3, phase: 4, gait: 5, sit: 6, lie: 7, speed: 8, size: 9, tilt: 10 } as const;
/** The paws' contact heights over the instance's origin (front left, front right, hind left, hind right), and the stoop's lift under a spot: scratch the ground reads write, so no double is boxed to cross a call. */
const PAWS = new Float64Array(GROUND_FLOATS);
/** The ground query (the people's and the cameras' own: `heightInto`), and the spot being read: its answer, x, z, and the unit direction the ground is eased along. */
const QUERY = new Float64Array(PQ_SIZE);
const SPOT = new Float64Array(3);
const AT_ANSWER = 0;
const AT_X = 1;
const AT_Z = 2;
/** The head's and the tail's turn of the instance `write` places next. */
const TURNS = new Float64Array(TURN_FLOATS);
/** The body's pitch and lift the instance being written is given. */
const LIFT = new Float64Array(LIFT_FLOATS);
const STANCED = new Float64Array(STANCE_FLOATS);
/** The paws' spots are found again this many times: the ground under a paw sets how far its leg stretches, which sets where the paw stands. */
const STANCE_PASSES = 2;
/** A paw further than this (m) from where it was to stand has been held short by its leg's limits. */
const PAW_MOVED = 0.002;
/** The time constant (s) the body follows its paws' ground with while it stands, beside `GROUND_REACH` while it walks: it rises with the higher pair and pitches over a few frames, while each paw stands exactly on its own tread. */
const GROUND_TAU = 0.25;
/** The body follows its paws' ground over this long a stretch of the walk (m), whatever the frame time: a slow frame covers more ground and so closes more of the gap. */
const GROUND_REACH = 0.12;
/** The body follows the paws' ground no further behind than this pitch (rad). */
const PITCH_CAP = 0.2;
/** In lift it follows no further behind than this share of what its legs can bridge between their stretch limits; past that a leg stretches to its paw, never leaving it. */
const LIFT_CAP = 0.9;
/** A paw asks the stoops for the tread under it: a riser's ease of a hair (m), so the paw stands on one tread or the other and never between. */
const PAW_RISER_EASE = 1e-4;
/** The body aims at the ground read at this many spots over this much (m) of the way ahead of and behind each paw: a riser is climbed over that stretch, not in a frame, while each paw stands on its own tread exactly. */
const BODY_LOOK = 0.3;
const BODY_LOOK_STEPS = 5;
/** While the ground ahead of a walking animal has been level, it is looked at again after this many metres (less than `BODY_LOOK`, so a step is seen before a paw reaches it). */
const LOOK_RECHECK = 0.15;
/** Two grounds closer than this (m) are the same ground. */
const SAME_GROUND = 1e-6;
/** What an animal's drawing reads, to know whether it would come out as last frame: x, z, yaw, phase, gait, sit, lie, speed, size, tilt. And what it comes out as: the paws' ground, the body's pitch and lift, each leg's angle and stretch. */
const KEY_FLOATS = 10;
const OUT_FLOATS = 14;
const KEY = new Float64Array(KEY_FLOATS);
/** The ground the body aims at under each paw (over the origin), beside `PAWS`, the ground exactly under them. */
const BODY_GROUND = new Float64Array(GROUND_FLOATS);
const LIFT_X = new Float32Array(1);
const LIFT_Z = new Float32Array(1);
const LIFT_Y = new Float32Array(1);

/** Coat and accent (paws, muzzle) of each coat (sRGB), in `CAT_COAT` and `DOG_COAT` order: picked to read as the cast's descriptions (an orange cat, a black cat with white socks, a tabby, a tan dog). */
const CAT_COATS: readonly (readonly [number, number])[] = [
  [0xd9822b, 0xf3e3c8],
  [0x1c1c1f, 0x2a2a2e],
  [0x1c1c1f, 0xf2f2f0],
  [0x8a7656, 0xd8cdb6],
  [0x7d8088, 0xc9cbd0],
  [0xe8d8b8, 0xf6efe2],
];
const DOG_COATS: readonly (readonly [number, number])[] = [
  [0xb98a52, 0xe8d6b8],
  [0x202024, 0x8a6a48],
  [0x6b4428, 0xc9a27a],
  [0xeceae4, 0xd8c8b0],
];

/** A species' coats as linear floats, coat then accent per entry. */
function linearCoats(coats: readonly (readonly [number, number])[]): Float32Array {
  const out = new Float32Array(coats.length * 2 * COLOUR_FLOATS);
  const colour = new THREE.Color();
  for (let at = 0; at < coats.length; at++) {
    colour.set(coats[at]![0]).toArray(out, at * 2 * COLOUR_FLOATS);
    colour.set(coats[at]![1]).toArray(out, (at * 2 + 1) * COLOUR_FLOATS);
  }
  return out;
}

/** One species' figures, its coats and the instances written this frame. */
type Kind = { species: number; figures: AnimalFigures; coats: Float32Array; coatCount: number; drawn: number };

/**
 * The open world's cats and dogs (the crowd's residents of another species, `CrowdPoses`): one instanced draw per species, every shown animal within `FAR_DRAW` that the sight field has seen within
 * `HIDE_GRACE`, standing at the crowd's spot, its legs swung by its stride, sitting and then lying down while still; one that is down or flung is drawn as its body in the dummies' world is (`bodies`). Allocates nothing a frame.
 */
export class AnimalArt {
  readonly group = new THREE.Group();
  private readonly kinds: readonly Kind[];
  readonly leashes: LeashArt;
  private readonly unseenSeconds: Float32Array;
  private readonly sit: Float32Array;
  private readonly lie: Float32Array;
  /** The bodies of the dummies' world: an animal that is down or flung is drawn as its body there lies; null: none. */
  bodies: (() => DummyMesh) | null = null;
  /** Per resident, until when (this drawing's clock) a hand is on it, whose spot, and whether it likes it; its head's turn (rad) and its tail's share of the full swing as drawn. */
  private readonly petUntil: Float64Array;
  private readonly petX: Float32Array;
  private readonly petZ: Float32Array;
  private readonly petLiked: Uint8Array;
  private readonly headTurn: Float32Array;
  private readonly tailShare: Float32Array;
  private readonly noseDown: Float32Array;
  private readonly tilt: Float32Array;
  /** The dogs of the last `update`. */
  private lastDogs: DogPlacing | null = null;
  /** The dogs whose rows are being drawn, null while the residents' are: none of those does anything (`DogPlacing.doing`). */
  private dogs: DogPlacing | null = null;
  private drawnByBody: Uint8Array | null = null;
  private clock = 0;
  /** How many of the per-animal rows are residents'; the dogs' come after them. */
  private readonly residents: number;
  /** Where this frame is seen from: fields, so `drawRows` is passed no boxed number. */
  private eyeX = 0;
  private eyeZ = 0;
  /** This frame's share of the way a posture eases (`POSTURE_TAU`): a field, so `easePosture` is passed no boxed number. */
  private ease = 0;
  /** How long this frame is (s) by the wall's clock, and by the game's, which slow motion slows and a pause stops. */
  private frameSeconds = 0;
  private gameSeconds = 0;
  /** This animal's share of the way the body follows its paws' ground this frame, from the distance it walked (`GROUND_REACH`) and the time (`GROUND_TAU`): set by `standOn`. */
  private groundEase = 0;
  /** Per resident, the body's pitch and lift as last drawn (`LIFT_FLOATS`, less the stride's bob); NaN until it is first drawn, and while it is hidden. */
  private readonly bodyState: Float32Array;
  /** Per resident, the metres of walk left before the level ground ahead is looked at again (`LOOK_RECHECK`); 0: look now. */
  private readonly lookLeft: Float32Array;
  /** Per resident, whether `cacheKey` and `cacheOut` hold her last frame's drawing, which an unchanged frame reuses (the body had settled and the ground and stoops are what they were). */
  private readonly cacheOn: Uint8Array;
  private readonly cacheKey: Float64Array;
  private readonly cacheOut: Float64Array;
  private cacheGround: unknown = null;
  private cacheStoops: unknown = null;
  /** The resident whose paws are being found. */
  private resident = 0;
  /** The stoops the animals' paws stand on beside the ground (`Stoops.liftFeet`, as the people's feet read them); null where the map has none. */
  stoops: Stoops | null = null;
  /** How high the street is drawn, set by whoever draws one: no paw is in the sidewalk. */
  floor: DrawnFloor | null = null;
  /** The paws' prints in lying snow, set by whoever has a map for them. */
  steps: CrowdSteps | null = null;

  /** For a crowd of `residents` and `dogs` that are none. */
  constructor(residents: number, dogs = 0) {
    const capacity = residents + dogs;
    this.residents = residents;
    this.group.name = "openworld-animals";
    this.kinds = [
      { species: SPECIES.cat, figures: animalFigures(SPECIES.cat, ANIMAL_SLOTS + DOWNED_SLOTS), coats: linearCoats(CAT_COATS), coatCount: Object.keys(CAT_COAT).length, drawn: 0 },
      { species: SPECIES.dog, figures: animalFigures(SPECIES.dog, ANIMAL_SLOTS + DOWNED_SLOTS), coats: linearCoats(DOG_COATS), coatCount: Object.keys(DOG_COAT).length, drawn: 0 },
    ];
    for (const kind of this.kinds) this.group.add(kind.figures.mesh);
    this.leashes = new LeashArt(dogs);
    this.group.add(this.leashes.mesh);
    this.unseenSeconds = new Float32Array(capacity).fill(HIDE_GRACE);
    this.bodyState = new Float32Array(capacity * LIFT_FLOATS).fill(NaN);
    this.lookLeft = new Float32Array(capacity);
    this.cacheOn = new Uint8Array(capacity);
    this.cacheKey = new Float64Array(capacity * KEY_FLOATS);
    this.cacheOut = new Float64Array(capacity * OUT_FLOATS);
    this.noseDown = new Float32Array(capacity);
    this.tilt = new Float32Array(capacity);
    this.sit = new Float32Array(capacity);
    this.lie = new Float32Array(capacity);
    this.petUntil = new Float64Array(capacity).fill(-Infinity);
    this.petX = new Float32Array(capacity);
    this.petZ = new Float32Array(capacity);
    this.petLiked = new Uint8Array(capacity);
    this.headTurn = new Float32Array(capacity);
    this.tailShare = new Float32Array(capacity);
  }

  /** The figures of species `species` (`SPECIES.cat` or `dog`). */
  figuresOf(species: number): AnimalFigures {
    return this.kinds[species === SPECIES.cat ? 0 : 1]!.figures;
  }

  /** Somebody at (x, z) pets animal `resident` for `seconds` (0: lets it be): it sits up; `liked`: it looks at them and its tail goes, else it turns its head away. */
  petted(resident: number, seconds: number, x: number, z: number, liked: boolean): void {
    this.petUntil[resident] = this.clock + seconds;
    this.petX[resident] = x;
    this.petZ[resident] = z;
    this.petLiked[resident] = liked ? 1 : 0;
  }

  /** A frame: the animals of `poses` and the `dogs` drawn as seen from (`eyeX`, `eyeZ`) by the players `sight` stands for, `wallDt` s after the last; whoever `drawn` marks (the residents, then the dogs) is drawn as her body. */
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, dogs: DogPlacing | null = null, drawn: Uint8Array | null = null): void {
    this.eyeX = eyeX;
    this.eyeZ = eyeZ;
    // By the game's time, as the crowd walks: a dog sits down, sniffs and wags as slowly as it goes. Only how long it has been out of sight is the wall's.
    this.frameSeconds = wallDt;
    this.gameSeconds = wallDt * FIGURE_TIME.walk;
    this.clock += this.gameSeconds;
    this.ease = 1 - Math.exp(-this.gameSeconds / POSTURE_TAU);
    if (this.cacheGround !== activeGround() || this.cacheStoops !== this.stoops) {
      this.cacheOn.fill(0);
      this.cacheGround = activeGround();
      this.cacheStoops = this.stoops;
    }
    for (let at = 0; at < this.kinds.length; at++) this.kinds[at]!.drawn = 0;
    sight.probe.radius = SIGHT_RADIUS;
    this.dogs = null;
    this.lastDogs = dogs;
    this.drawnByBody = drawn;
    this.drawRows(poses, 0, Math.min(poses.count, this.residents), sight);
    if (dogs !== null) {
      this.dogs = dogs;
      this.drawRows(dogs.poses, this.residents, Math.min(dogs.poses.count, this.unseenSeconds.length - this.residents), sight);
      this.placeNecks(dogs.poses, Math.min(dogs.poses.count, this.unseenSeconds.length - this.residents));
      this.leashes.update(poses, dogs, wallDt);
    }
    this.drawBodies();
    for (let at = 0; at < this.kinds.length; at++) this.finish(this.kinds[at]!);
    if (this.steps === null || !this.steps.begin()) return;
    this.dogs = null;
    this.treadSnow(this.steps, poses, 0, Math.min(poses.count, this.residents), drawn);
    if (dogs === null) return;
    this.dogs = dogs;
    this.treadSnow(this.steps, dogs.poses, this.residents, Math.min(dogs.poses.count, this.unseenSeconds.length - this.residents), drawn);
  }

  /**
   * Where `ray` (world, its direction a unit) first meets animal `row` of `poses` (the crowd's: the residents, then the dogs) within `reach` m, into `out`; false when it passes it. Its body's boxes (`RIGS`), turned
   * and let down as it sits and lies (`animalPoint`), its legs stretched out along the ground when it lies; the hind ones of one that sits are left to its trunk, and ears and tail let the ray by.
   */
  meets(poses: CrowdPoses, row: number, ray: THREE.Ray, reach: number, out: MeshHit): boolean {
    const species = poses.look[row]! >>> LOOK.speciesShift;
    const shape = ANIMAL_SHAPES[species]!;
    const scale = animalScale(species, poses.look[row]!, poses.age[row]!);
    let sit = this.sit[row]!;
    let lie = this.lie[row]!;
    if (this.unseenSeconds[row]! >= HIDE_GRACE) {
      const doing = row < this.residents || this.lastDogs === null ? DOING.nothing : this.lastDogs.doing[row - this.residents]!;
      const posture = this.postureOf(poses, row, row, species, doing);
      sit = posture === POSTURE.sits ? 1 : 0;
      lie = posture === POSTURE.lies ? 1 : 0;
    }
    const yaw = poses.yaw[row]!;
    MEET_FEET[0] = poses.feetY[row]!;
    this.floor?.raise(poses.x, poses.z, row, MEET_FEET, 0);
    // The ray in the figure's own frame and size.
    _meet.origin.set(ray.origin.x - poses.x[row]!, ray.origin.y - MEET_FEET[0]!, ray.origin.z - poses.z[row]!).applyAxisAngle(UP, -yaw).divideScalar(scale);
    _meet.direction.copy(ray.direction).applyAxisAngle(UP, -yaw).divideScalar(scale);
    _body.copy(_meet);
    _body.origin.y += lie * (shape.leg - shape.legHalf);
    turnAboutX(_body.origin, sit * sitPitchOf(shape), shape.leg, shape.legZ);
    turnAboutX(_body.direction, sit * sitPitchOf(shape), 0, 0);
    const size = SIZE_OF_SPECIES[species]!;
    const { parts } = RIGS[species]!;
    out.slot = -1;
    out.along = Infinity;
    for (let k = 0; k < parts.length; k++) {
      const isLeg = k >= FRONT_LEGS_FROM;
      if (k >= HIND_LEGS_FROM && sit > HALF_DOWN) continue;
      const { c, h } = parts[k]!;
      _partBox.min.set(c[0] - h[0], c[1] - h[1], c[2] - h[2]).multiplyScalar(size);
      _partBox.max.set(c[0] + h[0], c[1] + h[1], c[2] + h[2]).multiplyScalar(size);
      if (isLeg && lie > HALF_DOWN) {
        // What hung down from the hip lies out from it, forward or back.
        const { min, max } = _partBox;
        const nearHip = shape.leg - max.y;
        const farFromHip = shape.leg - min.y;
        const way = c[2] > 0 ? 1 : -1;
        min.y = 0;
        max.y = 2 * shape.legHalf;
        min.z = way > 0 ? shape.legZ + nearHip : -shape.legZ - farFromHip;
        max.z = way > 0 ? shape.legZ + farFromHip : -shape.legZ - nearHip;
      }
      const inFrame = isLeg ? _meet : _body;
      if (inFrame.intersectBox(_partBox, _metAt) === null) continue;
      const along = _metAt.distanceTo(inFrame.origin) * scale;
      if (along > reach || along >= out.along) continue;
      out.slot = row;
      out.along = along;
    }
    if (out.slot < 0) return false;
    ray.at(out.along, _metAt);
    out.x = _metAt.x;
    out.y = _metAt.y;
    out.z = _metAt.z;
    return true;
  }

  /** The paws of the first `count` rows of `poses`, whose state starts at `first`, seen or not. */
  private treadSnow(steps: CrowdSteps, poses: AnimalPoses, first: number, count: number, drawn: Uint8Array | null): void {
    for (let row = 0; row < count; row++) {
      if (poses.shown[row] === 0 || (drawn !== null && drawn[first + row] === 1)) {
        steps.stop(first + row);
        continue;
      }
      DRAWN[DRAWN_AT.x] = poses.x[row]!;
      DRAWN[DRAWN_AT.z] = poses.z[row]!;
      DRAWN[DRAWN_AT.yaw] = poses.yaw[row]!;
      DRAWN[DRAWN_AT.stride] = poses.stride[row]!;
      DRAWN[DRAWN_AT.speed] = poses.speed[row]!;
      steps.animal(poses, row, first, this.postureOf(poses, row, first + row, poses.look[row]! >>> LOOK.speciesShift));
    }
  }

  /** Where the leashes of the first `count` dogs end: on their necks as they were just drawn. */
  private placeNecks(poses: AnimalPoses, count: number): void {
    const { necks } = this.leashes;
    for (let dog = 0; dog < count; dog++) {
      const row = this.residents + dog;
      const shape = ANIMAL_SHAPES[SPECIES.dog]!;
      const size = animalScale(SPECIES.dog, poses.look[dog]!, poses.age[dog]!);
      neckTop(shape, this.sit[row]!, this.lie[row]!, necks, dog * NECK_FLOATS);
      const lift = this.bodyState[row * LIFT_FLOATS + 1]!;
      // Bowed down the neck is lower, by its distance ahead of the middle.
      necks[dog * NECK_FLOATS + 1] = (necks[dog * NECK_FLOATS + 1]! + (Number.isNaN(lift) ? 0 : lift) - (Math.sin(this.tilt[row]!) * shape.bodyLength) / 2) * size;
      necks[dog * NECK_FLOATS] = necks[dog * NECK_FLOATS]! * size;
    }
  }

  /** The first `count` rows of `poses`, whose per-animal state starts at `first`. */
  private drawRows(poses: AnimalPoses, first: number, count: number, sight: CrowdSight): void {
    const { probe } = sight;
    for (let row = 0; row < count; row++) {
      const resident = first + row;
      const species = poses.look[row]! >>> LOOK.speciesShift;
      const dx = poses.x[row]! - this.eyeX;
      const dz = poses.z[row]! - this.eyeZ;
      const isBody = this.drawnByBody !== null && this.drawnByBody[resident] === 1;
      if (poses.shown[row] === 0 || isBody || (species !== SPECIES.cat && species !== SPECIES.dog) || dx * dx + dz * dz > FAR_DRAW_SQUARED) {
        // One its body was drawn for was in sight all along.
        this.unseenSeconds[resident] = isBody && poses.shown[row] === 1 ? 0 : HIDE_GRACE;
        this.bodyState.fill(NaN, resident * LIFT_FLOATS, (resident + 1) * LIFT_FLOATS);
        this.lookLeft[resident] = 0;
        this.cacheOn[resident] = 0;
        continue;
      }
      probe.x = poses.x[row]!;
      probe.z = poses.z[row]!;
      const comesIntoSight = this.unseenSeconds[resident]! >= HIDE_GRACE;
      const unseen = sight.seenAtProbe() ? 0 : Math.min(HIDE_GRACE, this.unseenSeconds[resident]! + this.frameSeconds);
      this.unseenSeconds[resident] = unseen;
      if (unseen >= HIDE_GRACE) continue;
      this.easePosture(poses, row, resident, species, comesIntoSight);
      this.easeTurns(poses, row, resident, species, comesIntoSight);
      const kind = this.kindOf(species);
      if (kind.drawn >= ANIMAL_SLOTS) continue;
      const shape = ANIMAL_SHAPES[species]!;
      PLACE[AT.x] = poses.x[row]!;
      // The origin stays at the street: the stoop and the ground are read under each paw (`standOn`), so the body follows them over a stride, not over a riser's ease (`Stoops`, for people).
      PLACE[AT.y] = FEET_Y;
      PLACE[AT.z] = poses.z[row]!;
      PLACE[AT.yaw] = poses.yaw[row]!;
      PLACE[AT.size] = animalScale(species, poses.look[row]!, poses.age[row]!);
      PLACE[AT.tilt] = this.tilt[resident]!;
      PLACE[AT.phase] = (poses.stride[row]! / STRIDE_RADIANS_PER_METRE) * ((2 * Math.PI) / (shape.stride * PLACE[AT.size]!));
      PLACE[AT.gait] = Math.min(1, poses.speed[row]! / SPECIES_SPEED[species]!);
      PLACE[AT.speed] = poses.speed[row]!;
      PLACE[AT.sit] = this.sit[resident]!;
      PLACE[AT.lie] = this.lie[resident]!;
      this.drawStance(shape, resident);
      this.write(kind, (poses.look[row]! & LOOK.hashMask) % kind.coatCount, null);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.leashes.dispose();
    for (const kind of this.kinds) {
      kind.figures.mesh.geometry.dispose();
      kind.figures.mesh.material.dispose();
      kind.figures.mesh.dispose();
    }
  }

  private kindOf(species: number): Kind {
    return this.kinds[species === SPECIES.cat ? 0 : 1]!;
  }

  /** `TURNS` for resident `resident`: its head toward whoever pets it (away, when it does not like it) and its tail's swing, and its nose down where it sniffs, eased in and out. */
  private easeTurns(poses: AnimalPoses, row: number, resident: number, species: number, comesIntoSight: boolean): void {
    const ease = comesIntoSight ? 1 : this.ease;
    const petted = this.clock < this.petUntil[resident]!;
    const liked = this.petLiked[resident] === 1;
    let turn = 0;
    if (petted) {
      const sin = Math.sin(poses.yaw[row]!);
      const cos = Math.cos(poses.yaw[row]!);
      const dx = this.petX[resident]! - poses.x[row]!;
      const dz = this.petZ[resident]! - poses.z[row]!;
      const across = dx * cos - dz * sin;
      turn = liked ? Math.max(-HEAD_TURN, Math.min(HEAD_TURN, Math.atan2(across, dx * sin + dz * cos))) : across > 0 ? -HEAD_TURN : HEAD_TURN;
    }
    this.headTurn[resident] = this.headTurn[resident]! + (turn - this.headTurn[resident]!) * ease;
    this.tailShare[resident] = this.tailShare[resident]! + ((petted && liked ? 1 : 0) - this.tailShare[resident]!) * ease;
    TURNS[0] = this.headTurn[resident]!;
    TURNS[1] = this.tailShare[resident]! * TAIL_SWING[species]! * Math.sin(2 * Math.PI * TAIL_HZ[species]! * this.clock);
    const doing = this.doingOf(row);
    const mouth = this.dogs === null ? 0 : this.dogs.mouths[row]!;
    this.noseDown[resident] = this.noseDown[resident]! + ((doing === DOING.sniffs ? 1 : doing === DOING.hides ? COWER : 0) - this.noseDown[resident]!) * ease;
    // Bowed down it still looks at the other.
    const rears = doing === DOING.lunges ? REAR * (0.6 + 0.4 * Math.sin(2 * Math.PI * REAR_HZ * this.clock)) : 0;
    const chest = (doing === DOING.bows ? BOW : 0) - rears - mouth * BARK_CHEST;
    this.tilt[resident] = this.tilt[resident]! + (chest - this.tilt[resident]!) * (mouth > 0 ? 1 : ease);
    if (Math.abs(this.tilt[resident]!) < LEVEL) this.tilt[resident] = 0;
    TURNS[2] = this.noseDown[resident]! * (NOD + SNIFF_NOD * Math.sin(2 * Math.PI * SNIFF_HZ * this.clock)) - mouth * BARK_HEAD - Math.max(0, this.tilt[resident]!);
  }

  /** What the animal of row `row` being drawn does (`DOING`). */
  private doingOf(row: number): number {
    return this.dogs === null ? DOING.nothing : this.dogs.doing[row]!;
  }

  /** How animal `resident`, row `row` of `poses`, holds itself (`POSTURE`). Still: sitting, then after `LIE_AFTER_SECONDS` of rest (the crowd's `activityClock`) lying, unless a hand is on it, which it sits up for; moving, or at something (`DOING`): standing. */
  private postureOf(poses: AnimalPoses, row: number, resident: number, species: number, doing = this.doingOf(row)): number {
    if (poses.lying[row] === 1) return POSTURE.lies;
    if (poses.speed[row]! >= ANIMAL_STILL_SPEED || doing !== DOING.nothing) return POSTURE.stands;
    return this.clock >= this.petUntil[resident]! && poses.activityClock[row]! >= LIE_AFTER_SECONDS[species]! ? POSTURE.lies : POSTURE.sits;
  }

  /** Its posture eased into, twice as fast with a hand on it. Nobody saw one that comes into sight lie down: it lies there already, in a pause too. */
  private easePosture(poses: AnimalPoses, row: number, resident: number, species: number, comesIntoSight: boolean): void {
    const share = comesIntoSight ? 1 : this.ease;
    const petted = this.clock < this.petUntil[resident]!;
    const ease = petted ? share * (2 - share) : share;
    const posture = this.postureOf(poses, row, resident, species);
    this.sit[resident] = this.sit[resident]! + ((posture === POSTURE.sits ? 1 : 0) - this.sit[resident]!) * ease;
    this.lie[resident] = this.lie[resident]! + ((posture === POSTURE.lies ? 1 : 0) - this.lie[resident]!) * ease;
  }

  /** The animals whose bodies are down or in the air, after this frame's others: the figure is held by its trunk, each leg points from its hip to where the body's ends, and the head is turned as the body's is. */
  private drawBodies(): void {
    if (this.bodies === null) return;
    const bodies = this.bodies();
    PAWS.fill(0);
    PLACE.fill(0);
    // Lying takes the paws off the ground; the drop and the folds it brings are taken back out below.
    PLACE[AT.lie] = 1;
    LIFT[0] = 0;
    for (let slot = 0; slot < bodies.end; slot++) {
      const look = bodies.animalIn(slot);
      const kind = this.kindOf(look >>> LOOK.speciesShift);
      if (look === 0 || kind.drawn >= ANIMAL_SLOTS + DOWNED_SLOTS) continue;
      const shape = ANIMAL_SHAPES[kind.species]!;
      LIFT[1] = shape.leg - shape.legHalf;
      const size = bodies.statureIn(slot) / SIZE_OF_SPECIES[kind.species]!;
      PLACE[AT.size] = size;
      bodies.partPose(slot, 0, _trunk, _turn);
      _back.copy(_turn).conjugate();
      _origin.set(0, (-shape.leg - shape.bodyHalfHeight) * size, 0).applyQuaternion(_turn).add(_trunk);
      for (let leg = 0; leg < GROUND_FLOATS; leg++) {
        const isFront = leg < 2;
        bodies.partPose(slot, LEG_ENDS[leg]!, _end, _partTurn);
        if (isFront) _end.add(_trunkDown.set(0, (-shape.leg / 4) * size, 0).applyQuaternion(_partTurn));
        _end.sub(_trunk).applyQuaternion(_back).divideScalar(size);
        const down = _end.y + shape.bodyHalfHeight;
        const ahead = _end.z - (isFront ? shape.legZ : -shape.legZ);
        STANCED[STANCE.angle + leg] = Math.atan2(-ahead, -down) - (isFront ? LIE_FRONT_FOLD : LIE_HIND_FOLD);
        STANCED[STANCE.stretch + leg] = Math.max(STRETCH_LEAST, Math.min(1, Math.sqrt(down * down + ahead * ahead) / (isFront ? shape.leg : shape.leg - PAW_HEIGHT / 2)));
      }
      bodies.partPose(slot, HEAD, _end, _partTurn);
      _end.set(0, 0, 1).applyQuaternion(_partTurn).applyQuaternion(_back);
      TURNS[0] = Math.atan2(_end.x, _end.z);
      TURNS[1] = 0;
      TURNS[2] = Math.atan2(-_end.y, Math.sqrt(_end.x * _end.x + _end.z * _end.z));
      this.write(kind, (look & LOOK.hashMask) % kind.coatCount, _turn);
    }
  }

  /** The next instance of `kind` at `PLACE`'s (x, y, z) facing its yaw (or, `tumbled`, at `_origin` with that turn), in coat number `coatAt` (the caller reads it from the look word: a cat's or dog's word has its species bits set, past a small integer, so passing it boxed a number a call), in its pose. */
  private write(kind: Kind, coatAt: number, tumbled: THREE.Quaternion | null): void {
    const instance = kind.drawn++;
    const { matrices, poses, coats, accents } = kind.figures;
    const m = instance * MATRIX_FLOATS;
    _size.setScalar(PLACE[AT.size]!);
    if (tumbled !== null) _placed.compose(_origin, tumbled, _size);
    else _placed.makeRotationY(PLACE[AT.yaw]!).scale(_size).setPosition(PLACE[AT.x]!, PLACE[AT.y]!, PLACE[AT.z]!);
    for (let at = 0; at < MATRIX_FLOATS; at++) matrices[m + at] = _placed.elements[at]!;
    const p = instance * INSTANCE_FLOATS;
    poses[p] = PLACE[AT.phase]!;
    poses[p + 1] = PLACE[AT.gait]!;
    poses[p + 2] = PLACE[AT.sit]!;
    poses[p + 3] = PLACE[AT.lie]!;
    for (let paw = 0; paw < GROUND_FLOATS; paw++) kind.figures.grounds[p + paw] = PAWS[paw]!;
    for (let at = 0; at < LIFT_FLOATS; at++) kind.figures.lifts[p + at] = LIFT[at]!;
    for (let paw = 0; paw < GROUND_FLOATS; paw++) {
      kind.figures.legAngles[p + paw] = STANCED[STANCE.angle + paw]!;
      kind.figures.legStretches[p + paw] = STANCED[STANCE.stretch + paw]!;
    }
    for (let at = 0; at < TURN_FLOATS; at++) kind.figures.turns[p + at] = TURNS[at]!;
    const coat = coatAt * 2 * COLOUR_FLOATS;
    for (let channel = 0; channel < COLOUR_FLOATS; channel++) {
      coats[p + channel] = kind.coats[coat + channel]!;
      accents[p + channel] = kind.coats[coat + COLOUR_FLOATS + channel]!;
    }
  }

  /** The ground (m) under the spot `SPOT` has (`AT_X`, `AT_Z`) into `SPOT`[`AT_ANSWER`]: the higher of the active ground's there and the stoop's tread there, both exactly (the body, not the paw, is eased). */
  private groundUnder(ease: number): void {
    QUERY[PQ_X] = SPOT[AT_X]!;
    QUERY[PQ_Z] = SPOT[AT_Z]!;
    QUERY[PQ_Y] = Infinity;
    heightInto(activeGround(), QUERY);
    // Past a fleet disc's rim there is no floor (-Infinity): the figure stands on the street's height there, not in NaN.
    SPOT[AT_ANSWER] = QUERY[PQ_Y]! > NO_FLOOR ? QUERY[PQ_Y]! : 0;
    LIFT_X[0] = SPOT[AT_X]!;
    LIFT_Z[0] = SPOT[AT_Z]!;
    if (this.floor !== null) {
      LIFT_Y[0] = SPOT[AT_ANSWER]!;
      this.floor.raise(LIFT_X, LIFT_Z, 0, LIFT_Y, 0);
      SPOT[AT_ANSWER] = LIFT_Y[0]!;
    }
    if (this.stoops === null) return;
    this.stoops.liftFeet(LIFT_X, LIFT_Z, LIFT_Y, 0, ease);
    if (LIFT_Y[0]! > SPOT[AT_ANSWER]!) SPOT[AT_ANSWER] = LIFT_Y[0]!;
  }

  /** `PAWS`, `LIFT` and `STANCED` for resident `resident` as `PLACE` has her: last frame's, when nothing she is drawn from has changed and her body had settled; found (`standOn`) otherwise. */
  private drawStance(shape: (typeof ANIMAL_SHAPES)[number], resident: number): void {
    KEY[0] = PLACE[AT.x]!;
    KEY[1] = PLACE[AT.z]!;
    KEY[2] = PLACE[AT.yaw]!;
    KEY[3] = PLACE[AT.phase]!;
    KEY[4] = PLACE[AT.gait]!;
    KEY[5] = PLACE[AT.sit]!;
    KEY[6] = PLACE[AT.lie]!;
    KEY[7] = PLACE[AT.speed]!;
    KEY[8] = PLACE[AT.size]!;
    KEY[9] = PLACE[AT.tilt]!;
    const key = resident * KEY_FLOATS;
    const out = resident * OUT_FLOATS;
    let same = this.cacheOn[resident] === 1;
    for (let at = 0; same && at < KEY_FLOATS; at++) same = this.cacheKey[key + at] === KEY[at];
    if (same) {
      for (let paw = 0; paw < GROUND_FLOATS; paw++) {
        PAWS[paw] = this.cacheOut[out + paw]!;
        STANCED[STANCE.angle + paw] = this.cacheOut[out + 6 + paw]!;
        STANCED[STANCE.stretch + paw] = this.cacheOut[out + 10 + paw]!;
      }
      LIFT[0] = this.cacheOut[out + 4]!;
      LIFT[1] = this.cacheOut[out + 5]!;
      return;
    }
    const settled = this.standOn(shape, resident);
    this.cacheOn[resident] = settled ? 1 : 0;
    if (!settled) return;
    for (let at = 0; at < KEY_FLOATS; at++) this.cacheKey[key + at] = KEY[at]!;
    for (let paw = 0; paw < GROUND_FLOATS; paw++) {
      this.cacheOut[out + paw] = PAWS[paw]!;
      this.cacheOut[out + 6 + paw] = STANCED[STANCE.angle + paw]!;
      this.cacheOut[out + 10 + paw] = STANCED[STANCE.stretch + paw]!;
    }
    this.cacheOut[out + 4] = LIFT[0]!;
    this.cacheOut[out + 5] = LIFT[1]!;
  }

  /** `PAWS` = the ground under each of the four paws of an animal of `shape` as `PLACE` has it, over its origin height: the same ground the people's feet read, so a stoop's steps and a kerb are stood on, not walked through. Each paw is planted where its stride puts it on level ground (`animalPlant`), whatever stands under it, and stands on the ground exactly there; the body follows what the paws stand on, eased, and the legs reach from it (`animalLegs`). */
  private standOn(shape: (typeof ANIMAL_SHAPES)[number], resident: number): boolean {
    this.resident = resident;
    STANCED[STANCE.walk] = 1 - Math.max(PLACE[AT.sit]!, PLACE[AT.lie]!);
    STANCED[STANCE.swing] = PLACE[AT.gait]! * LEG_SWING * Math.sin(PLACE[AT.phase]!) * STANCED[STANCE.walk]!;
    this.groundEase = 1 - Math.exp(-(PLACE[AT.speed]! / GROUND_REACH + 1 / GROUND_TAU) * this.gameSeconds);
    const at = resident * LIFT_FLOATS;
    const was = this.bodyState[at]!;
    // First read: the body as it was drawn last (level when new), to find where the paws plant and so what they stand on.
    STANCED[STANCE.pitch] = was === was ? was : 0;
    animalPlant(shape, STANCED);
    this.plantAt(shape, STANCE.reach);
    const level = this.lookAhead();
    animalBody(shape, PAWS, STANCED);
    const exactPitch = STANCED[STANCE.pitch]!;
    const exactLift = STANCED[STANCE.shift]!;
    animalBody(shape, BODY_GROUND, STANCED);
    // The body follows what the paws stand on: eased (the stride's bob is not), and never so far behind that a leg is held past its limit.
    const bob = shape.leg * (Math.cos(STANCED[STANCE.swing]!) - 1) * STANCED[STANCE.walk]!;
    const wantPitch = STANCED[STANCE.pitch]!;
    const wantLift = STANCED[STANCE.shift]! - bob;
    const exactWantLift = exactLift - bob;
    const pitch = was === was ? was + (wantPitch - was) * this.groundEase : wantPitch;
    const lift = was === was ? this.bodyState[at + 1]! + (wantLift - this.bodyState[at + 1]!) * this.groundEase : wantLift;
    this.bodyState[at] = Math.max(exactPitch - PITCH_CAP, Math.min(exactPitch + PITCH_CAP, pitch));
    this.bodyState[at + 1] = Math.max(exactWantLift - LIFT_CAP * (1 - STRETCH_LEAST) * (shape.leg - PAW_HEIGHT), Math.min(exactWantLift + LIFT_CAP * (STRETCH_MOST - 1) * (shape.leg - PAW_HEIGHT), lift));
    LIFT[0] = this.bodyState[at]! + PLACE[AT.tilt]! * STANCED[STANCE.walk]!;
    LIFT[1] = this.bodyState[at + 1]! + bob;
    // The paws stand where the drawn body plants them, on the ground exactly there.
    STANCED[STANCE.pitch] = LIFT[0]!;
    STANCED[STANCE.shift] = LIFT[1]!;
    animalPlant(shape, STANCED);
    // On level ground that has stayed level ahead, the paws stand where they did: nothing to read again.
    if (!level) this.plantAt(shape, STANCE.reach);
    animalLegs(shape, PAWS, STANCED);
    // A leg held to its limits does not reach where it was to plant its paw: the paw stands on the ground where it really is.
    for (let pass = 0; pass < STANCE_PASSES; pass++) {
      let moved = false;
      for (let paw = 0; paw < GROUND_FLOATS; paw++) moved ||= Math.abs(STANCED[STANCE.actual + paw]! - STANCED[STANCE.reach + paw]!) > PAW_MOVED;
      if (!moved) break;
      this.plantAt(shape, STANCE.actual);
      animalLegs(shape, PAWS, STANCED);
    }
    return Math.abs(this.bodyState[at]! - wantPitch) < SAME_GROUND && Math.abs(this.bodyState[at + 1]! - wantLift) < SAME_GROUND;
  }

  /** `PAWS` = the ground under each paw at the spots `STANCED` has from index `from` on (planned or actual). */
  private plantAt(shape: (typeof ANIMAL_SHAPES)[number], from: number): void {
    const sin = Math.sin(PLACE[AT.yaw]!);
    const cos = Math.cos(PLACE[AT.yaw]!);
    for (let paw = 0; paw < GROUND_FLOATS; paw++) {
      const across = ((paw & 1) === 0 ? -shape.legX : shape.legX) * PLACE[AT.size]!;
      const along = STANCED[from + paw]! * PLACE[AT.size]!;
      SPOT[AT_X] = PLACE[AT.x]! + cos * across + sin * along;
      SPOT[AT_Z] = PLACE[AT.z]! - sin * across + cos * along;
      this.groundUnder(PAW_RISER_EASE);
      PAWS[paw] = (SPOT[AT_ANSWER]! - PLACE[AT.y]!) / PLACE[AT.size]!;
    }
  }

  /**
   * `BODY_GROUND` = the ground the body aims at under each pair of paws: the mean over `BODY_LOOK_STEPS` spots across `BODY_LOOK` either side along the walk, at the pair's middle (a pair's two paws see the same treads
   * along the walk). Whether the ground is level (the four paws on one height and the look found it so) is kept for `LOOK_RECHECK` m of the walk, in which nothing is read; returns whether it is.
   */
  private lookAhead(): boolean {
    const resident = this.resident;
    let level = true;
    for (let paw = 1; paw < GROUND_FLOATS; paw++) level &&= Math.abs(PAWS[paw]! - PAWS[0]!) < SAME_GROUND;
    if (level && this.lookLeft[resident]! > 0) {
      this.lookLeft[resident] = this.lookLeft[resident]! - PLACE[AT.speed]! * this.gameSeconds;
      for (let paw = 0; paw < GROUND_FLOATS; paw++) BODY_GROUND[paw] = PAWS[paw]!;
      return true;
    }
    const sin = Math.sin(PLACE[AT.yaw]!);
    const cos = Math.cos(PLACE[AT.yaw]!);
    for (let pair = 0; pair < 2; pair++) {
      const middle = (STANCED[STANCE.reach + 2 * pair]! + STANCED[STANCE.reach + 2 * pair + 1]!) / 2;
      let sum = 0;
      for (let step = 0; step < BODY_LOOK_STEPS; step++) {
        const along = (middle + ((step / (BODY_LOOK_STEPS - 1)) * 2 - 1) * BODY_LOOK) * PLACE[AT.size]!;
        SPOT[AT_X] = PLACE[AT.x]! + sin * along;
        SPOT[AT_Z] = PLACE[AT.z]! + cos * along;
        this.groundUnder(PAW_RISER_EASE);
        level &&= Math.abs((SPOT[AT_ANSWER]! - PLACE[AT.y]!) / PLACE[AT.size]! - PAWS[0]!) < SAME_GROUND;
        sum += SPOT[AT_ANSWER]!;
      }
      BODY_GROUND[2 * pair] = (sum / BODY_LOOK_STEPS - PLACE[AT.y]!) / PLACE[AT.size]!;
      BODY_GROUND[2 * pair + 1] = BODY_GROUND[2 * pair]!;
    }
    this.lookLeft[resident] = level ? LOOK_RECHECK : 0;
    return level;
  }

  private finish(kind: Kind): void {
    const { mesh, uploads } = kind.figures;
    mesh.count = kind.drawn;
    mesh.visible = kind.drawn > 0;
    if (kind.drawn === 0) return;
    for (let at = 0; at < uploads.length; at++) uploads[at]!.needsUpdate = true;
  }
}
