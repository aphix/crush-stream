import * as THREE from "three";
import { SPECIES } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, DOG_COAT, LOOK, POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import type { PrefabId } from "../world/catalog.ts";
import { DOOR_FACE, interiorDoors } from "../world/openworld/interior-plan.ts";
import { homeFrontages } from "../world/openworld/openworld-facade-solids.ts";
import { AnimalArt } from "./animal-art.ts";
import { ATTIRE_DRAWS } from "./civilian-art-constants.ts";
import { CivilianArt } from "./civilian-art.ts";
import { dressOfLook } from "./civilian-dress.ts";
import type { DriverLook } from "./driver-look.ts";
import { FacadeBays } from "./facade-bays.ts";
import { setDarkFacades, setOpenFacades } from "./facades.ts";
import { InteriorSet } from "./interiors/interior-art.ts";
import type { DoorOpeners } from "./interiors/interior-doors.ts";
import { SIGHT_ID_CAPACITY, SightField } from "./openworld-sight.ts";
import { OpenWorldSigns } from "./openworld-signs.ts";
import { blankStance, guardDress, People, walkStance } from "./people.ts";
import type { PrefabMaterials, Skin } from "./prefab-pieces.ts";
import { PropTumble } from "./prop-tumble.ts";
import { showcaseFar, signalNetwork } from "./showcase-far.ts";
import { galleryStyleOf } from "./showcase-gallery-rows.ts";
import { StreetNameBlades } from "./street-name-blades.ts";
import { TrafficLightArt } from "./traffic-lights.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";
import { GUN_MODEL_IDS, gunMaterial, gunModel } from "./weapon-models.ts";

/** Metres between neighbours in a row of people, of animals and of guns. */
const PERSON_SPACING = 1.5;
const ANIMAL_SPACING = 1.2;
const GUN_SPACING = 1.4;
/** A figure of the far block faces the eye, which looks down +z at it (a civilian's yaw is atan2(dirX, dirZ)). */
const FACING_EYE = Math.PI;
/** The stride the far figures are caught at (rad): their limbs swung, as the people's mid-stride row is. */
const FIGURE_STRIDE = 1.1;
/** A lone gun hangs at this height (m), a hand's, its side to the eye. */
const GUN_HEIGHT = 1.2;
/** The pace (m/s) the walking cats and dogs are caught at: a walk for both. */
const ANIMAL_PACE = 1;
/** Seconds a cat or a dog has been still: past both species' wait to lie down. */
const LONG_STILL = 60;
/** The one update the animals get runs this long (s): many times the posture's ease, so each is fully sat or lain. */
const SETTLE_SECONDS = 10;

/**
 * House variants (`Frontage.variant`, which a house in the city takes from its spot) for the lone rowhomes, in turn: each puts a condenser and a deck on the roof, the even ones an air-conditioner in a window
 * and the odd ones window boxes (a house has one or the other on a storey), so every piece of the kit stands wherever the row is laid. The terrace keeps the variants of its spots.
 */
const FITTED_VARIANTS = [400, 164800, 401, 164801, 402, 164802, 403, 164803] as const;

/** A sight field no eye has been read into: everything is seen. */
const EVERYTHING_SEEN = new SightField([], 0);
const NO_FACADES = new Float32Array(0);

/** A gun's own frame (barrel down -y, top +z) turned so the barrel points along +x and the top is up: its side to an eye looking down +z. */
const GUN_SIDE_ON = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0));

/** The first who-hash whose look dresses a civilian in `attire`. */
function hashWearing(attire: number, woman: number, scratch: DriverLook): number {
  for (let hash = 1; hash < POLICE_HASH; hash++) if (dressOfLook(((woman << LOOK.womanShift) | hash) >>> 0, scratch) === attire) return hash;
  throw new Error(`no look wears attire ${attire}`);
}

/** A look word for each thing a resident wears, a man's and a woman's, then the foot cops': what the crowd's rows stand in. */
function crowdLooks(): number[] {
  const scratch: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
  const looks: number[] = [];
  for (const woman of [0, 1]) {
    for (const attire of new Set(ATTIRE_DRAWS)) looks.push(((woman << LOOK.womanShift) | hashWearing(attire, woman, scratch)) >>> 0);
    looks.push(((woman << LOOK.womanShift) | POLICE_HASH) >>> 0);
  }
  return looks;
}

/** `looks` standing in a row at `z`, `spacing` m apart, facing the eye, each walking at `speed` (m/s) caught at `stride` (rad). */
function rowOf(looks: readonly number[], z: number, spacing: number, speed = 0, stride = 0): CrowdPoses {
  const poses = createCrowdPoses(looks.length);
  for (const [at, look] of looks.entries()) {
    poses.x[at] = (at - (looks.length - 1) / 2) * spacing;
    poses.z[at] = z;
    poses.yaw[at] = FACING_EYE;
    poses.look[at] = look;
    poses.shown[at] = 1;
    poses.speed[at] = speed;
    poses.stride[at] = stride;
  }
  return poses;
}

/** A look word for every coat of `species`, then two more of its first coats: the one that sits and the one that lies. */
function animalLooks(species: number, coats: number): number[] {
  const word = (coat: number): number => ((species << LOOK.speciesShift) | coat) >>> 0;
  return [...Array.from({ length: coats }, (_, coat) => word(coat)), word(0), word(1)];
}

/**
 * The showcase's far block drawn (`showcaseFar`): its placements as the gallery draws its own, the rowhomes' kit, the enterable buildings' rooms, doors and shop signs, the street sign's names, a block's traffic
 * lights, the open world's crowd as its near body, its street body and its far figure, its cats and dogs, two armed guards and each gun a player holds. Drawn only: nothing here is in the dummies' world.
 */
export class ShowcaseFarArt {
  readonly group = new THREE.Group();
  /** The far block's placements, standing where they were put: none is in the dummies' world, so none is ever knocked. */
  readonly props: PropTumble;
  private readonly kit: FacadeBays;
  private readonly interiors: InteriorSet;
  private readonly signs: OpenWorldSigns;
  private readonly streetNames: StreetNameBlades | null;
  private readonly signals: TrafficLightArt;
  private readonly crowds: CivilianArt[];
  private readonly animals: AnimalArt;
  private readonly armed = new People(2);
  private readonly guns: THREE.Mesh[];
  private readonly gunSteel = gunMaterial();
  /** No eye is ever read into it, so everything is seen: the rooms stream by the eye's distance and the doors alone. */
  private readonly sight = new SightField([], SIGHT_ID_CAPACITY);
  /** Who opens the doors: the free eye as the walker, and someone standing in each street door the far block holds open. */
  private readonly walker = { x: 0, z: 0 };
  private readonly openers: DoorOpeners;
  private seconds = 0;

  /** `mats`, `add` and `tint` are the gallery's own (`ShowcaseArt`): the far block's props are drawn exactly as its are. */
  constructor(mats: PrefabMaterials, add: (mesh: THREE.InstancedMesh, id: PrefabId, shared: THREE.Material | null, cast: boolean) => void, tint: (id: PrefabId, i: number, out: THREE.Color, style: Skin) => boolean) {
    const far = showcaseFar();
    this.group.name = "showcase-far";
    this.props = new PropTumble(far.placed, mats, add, tint, galleryStyleOf);
    this.kit = new FacadeBays(homeFrontages(far.places).map((frontage, at) => (at < FITTED_VARIANTS.length ? { ...frontage, variant: FITTED_VARIANTS[at]! } : frontage)));
    this.interiors = new InteriorSet({ places: far.places });
    this.signs = new OpenWorldSigns(far.places);
    this.streetNames = StreetNameBlades.of(far.placed);
    this.signals = new TrafficLightArt(signalNetwork());
    this.signals.group.position.z = far.rowZ.signals;
    this.signals.update(0);
    const doors = far.heldOpen.flatMap((place) => interiorDoors(place).filter((leaf) => leaf.face === DOOR_FACE.street));
    this.openers = { poses: null, walker: this.walker, others: [{ count: doors.length, x: Float32Array.from(doors, (leaf) => leaf.x), z: Float32Array.from(doors, (leaf) => leaf.z), shown: new Uint8Array(doors.length).fill(1), look: new Uint32Array(doors.length) }], closed: null };
    const looks = crowdLooks();
    const rows = [
      { art: new CivilianArt(looks.length, looks.length), poses: rowOf(looks, far.rowZ.civilians, PERSON_SPACING) },
      { art: new CivilianArt(looks.length, looks.length, 0), poses: rowOf(looks, far.rowZ.streetBodies, PERSON_SPACING) },
      { art: new CivilianArt(0, looks.length), poses: rowOf(looks, far.rowZ.farFigures, PERSON_SPACING, WALK_SPEED, FIGURE_STRIDE) },
    ];
    // The eye is put on each row's own middle for its one update: the crowd's art picks the body by the eye's distance.
    for (const { art, poses } of rows) art.update(poses, 0, poses.z[0]!, EVERYTHING_SEEN, 0);
    this.crowds = rows.map((row) => row.art);
    this.animals = this.standAnimals(far.rowZ.animals);
    this.guns = this.standArms(far.rowZ.armed);
    this.group.add(this.kit.group, this.interiors.group, this.signs.group, this.signs.spillGroup, this.signals.group, ...this.crowds.map((art) => art.group), this.animals.group, this.armed.group, ...this.guns);
    if (this.streetNames !== null) this.group.add(this.streetNames.mesh);
    this.signs.update(0, 0, false, null, null);
  }

  /** Every coat of cat and dog walking, and one of each sitting and one lying, in one row. */
  private standAnimals(z: number): AnimalArt {
    const looks = [...animalLooks(SPECIES.cat, Object.keys(CAT_COAT).length), ...animalLooks(SPECIES.dog, Object.keys(DOG_COAT).length)];
    const poses = rowOf(looks, z, ANIMAL_SPACING, ANIMAL_PACE);
    const sitting = [Object.keys(CAT_COAT).length, looks.length - 2];
    for (const at of sitting) {
      poses.speed[at] = 0;
      poses.speed[at + 1] = 0;
      poses.activityClock[at + 1] = LONG_STILL;
    }
    const animals = new AnimalArt(looks.length);
    animals.update(poses, 0, z, EVERYTHING_SEEN, SETTLE_SECONDS);
    return animals;
  }

  /** Two guards aiming their pistols, a uniformed one and a plain-clothes one, and beside them each gun a player holds, side on. */
  private standArms(z: number): THREE.Mesh[] {
    const aiming = walkStance(0, true, blankStance());
    for (let guard = 0; guard < 2; guard++) {
      const { cop, look } = guardDress(guard);
      this.armed.dress(guard, cop, look);
      this.armed.stand(guard, -(guard + 1) * PERSON_SPACING, 0, z, FACING_EYE, aiming, true);
    }
    this.armed.update(0);
    return GUN_MODEL_IDS.map((id, at) => {
      const gun = new THREE.Mesh(gunModel(id).geometry, this.gunSteel);
      gun.name = `gun-${id}`;
      gun.matrixAutoUpdate = false;
      gun.matrix.copy(GUN_SIDE_ON).setPosition((at + 1) * GUN_SPACING, GUN_HEIGHT, z);
      return gun;
    });
  }

  /** A frame with the free eye at (`eyeX`, `eyeZ`): the rooms near it are built and its doors swing for it, and the traffic lights run their phases. */
  frame(eyeX: number, eyeZ: number, wallDt: number): void {
    this.walker.x = eyeX;
    this.walker.z = eyeZ;
    this.interiors.update(eyeX, eyeZ, wallDt, this.sight, this.openers);
    this.seconds += wallDt;
    this.signals.update(this.seconds);
  }

  /** The shop signs lit for the night, or as by day. */
  setNight(on: boolean): void {
    this.signs.setNight(on ? 1 : 0);
    this.signs.update(0, 0, false, null, null);
  }

  /** Another scene is entered: the facades' lists of opened and shut buildings are every scene's, so the far block's are taken off them. */
  leave(): void {
    setOpenFacades(NO_FACADES, 0);
    setDarkFacades(NO_FACADES, 0);
  }

  dispose(): void {
    this.kit.dispose();
    this.interiors.dispose();
    this.signs.dispose();
    this.streetNames?.dispose();
    this.signals.dispose();
    for (const art of this.crowds) art.dispose();
    this.animals.dispose();
    this.armed.dispose();
    this.gunSteel.dispose();
  }
}
