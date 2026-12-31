import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { SPECIES, SPECIES_SPEED } from "../ai/civilians/civilian-constants.ts";
import { CAT_COAT, LOOK } from "../ai/civilians/civilian-crowd-constants.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { DogPlacing } from "../ai/civilians/dog-spot.ts";
import { DOING } from "../ai/civilians/dog-temper.ts";
import { AnimalArt } from "./animal-art.ts";
import { ANIMAL_RIG, ANIMAL_TURNS, type AnimalFigures, animalGeometry, PART, ROLE } from "./animal-figure.ts";
import { ANIMAL_SHAPES } from "./animal-shapes.ts";
import { animalPoint, type AnimalPose, drawnAnimal, drawnSoles, drawnVertices, legGap, strideAt } from "./animal-figure.test-util.ts";
import { DOOR, STOOP } from "../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../world/openworld/openworld-stoops.ts";
import { Ground, setGround } from "../world/ground.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { blankStrike, felled } from "../scenes/figure-strike.ts";
import { FEET_Y } from "./civilian-art-constants.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { HIDE_GRACE } from "./openworld-sight.ts";
import { driverLook } from "./driver-look.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";
import { FRAME_SECONDS, IN_SIGHT, sightWhere } from "./civilian-art.test-util.ts";

/** A person, a cat and a dog on the street, each at its own spot and facing. */
const SPOTS = [
  { species: SPECIES.person, x: 4, z: 2, yaw: 0.3 },
  { species: SPECIES.cat, x: -6, z: 3, yaw: 1.1 },
  { species: SPECIES.dog, x: 10, z: -5, yaw: -2 },
] as const;
const CAT = 1;
const DOG = 2;
/** Frames for a posture to settle (its time constant is under half a second). */
const SETTLE_FRAMES = 300;
/** A paw this far (m) off its rest spot is swinging. */
const SWING_REACH = 0.05;
/** The sitting haunch's underside stays this near (m) the ground. */
const HAUNCH_SLACK = 0.02;
const EPSILON = 1e-6;
/** A drawn leg swings fore and aft only and is one piece: its paw is at most this far (m) from its body's, whose legs splay and bend; and no point of it is deeper (m) in the ground. */
const PAW_OFF = 0.12;
const IN_GROUND = 0.05;

function lookWord(species: number, who: number): number {
  return ((species << LOOK.speciesShift) | who) >>> 0;
}

function streetPoses(): CrowdPoses {
  const poses = createCrowdPoses(SPOTS.length);
  for (let resident = 0; resident < SPOTS.length; resident++) {
    const spot = SPOTS[resident]!;
    poses.shown[resident] = 1;
    poses.look[resident] = lookWord(spot.species, CAT_COAT.orange);
    poses.x[resident] = spot.x;
    poses.z[resident] = spot.z;
    poses.yaw[resident] = spot.yaw;
  }
  return poses;
}

function frames(art: AnimalArt, poses: CrowdPoses, count: number): void {
  for (let frame = 0; frame < count; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
}

describe("given two cats, one behind a wall", () => {
  it("when they are drawn, then only the one in view is: each is looked for where it stands", () => {
    const poses = createCrowdPoses(2);
    for (const [cat, x] of [5, 12].entries()) {
      poses.shown[cat] = 1;
      poses.look[cat] = lookWord(SPECIES.cat, CAT_COAT.orange);
      poses.x[cat] = x;
    }
    const art = new AnimalArt(2);
    art.update(poses, 0, 0, sightWhere((x) => x > 10), FRAME_SECONDS);
    expect(art.figuresOf(SPECIES.cat).mesh.count, "cats drawn").toBe(1);
  });
});

describe("given a dog that has long lain at rest", () => {
  function resting() {
    const poses = createCrowdPoses(1);
    poses.shown[0] = 1;
    poses.look[0] = lookWord(SPECIES.dog, 0);
    poses.x[0] = 4;
    poses.activityClock[0] = 1e3;
    return { art: new AnimalArt(1), poses };
  }

  // mutation: sed -i 's/^    const share = comesIntoSight ? 1 : this.ease;/    const share = this.ease;/' src/game/present/animal-art.ts
  it("when it comes into sight while the game is paused, then it lies there in the first frame and in the ones after", () => {
    const { art, poses } = resting();
    FIGURE_TIME.walk = 0;
    for (let frame = 0; frame < 3; frame++) {
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      expect(poseOf(art, SPECIES.dog).lie, `frame ${frame}: how far it lies`).toBeCloseTo(1, 5);
    }
    FIGURE_TIME.walk = 1;
  });

  // mutation: sed -i 's/isBody \&\& poses.shown\[row\] === 1 ? 0 : HIDE_GRACE;/HIDE_GRACE;/' src/game/present/animal-art.ts
  it("when its body, drawn for it till now, is up again, then it goes down from its feet, not at once", () => {
    const { art, poses } = resting();
    for (let frame = 0; frame < 3; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS, null, Uint8Array.of(1));
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS, null, Uint8Array.of(0));
    expect(poseOf(art, SPECIES.dog).lie, "how far it lies in its first frame").toBeLessThan(0.2);
  });
});

describe("given a dog that has just sat down while the game goes slowly", () => {
  // mutation: sed -i 's/^    this.gameSeconds = wallDt \* FIGURE_TIME.walk;/    this.gameSeconds = wallDt;/' src/game/present/animal-art.ts
  // mutation: sed -i 's/^    this.frameSeconds = wallDt;/    this.frameSeconds = wallDt * FIGURE_TIME.walk;/' src/game/present/animal-art.ts
  it("when it goes at a tenth, then the dog is as far down after a second as after a tenth at full pace; paused it stays as it is, and one behind a wall is still put away", () => {
    /** One dog walks, then stands still for `count` frames of `dt` s at `rate`. */
    const sitting = (count: number, dt: number, rate: number) => {
      const poses = createCrowdPoses(1);
      poses.shown[0] = 1;
      poses.look[0] = lookWord(SPECIES.dog, 0);
      poses.x[0] = 4;
      poses.speed[0] = 1.4;
      const art = new AnimalArt(1);
      FIGURE_TIME.walk = rate;
      art.update(poses, 0, 0, IN_SIGHT, dt);
      poses.speed[0] = 0;
      poses.activityClock[0] = 1e3;
      for (let frame = 0; frame < count; frame++) art.update(poses, 0, 0, IN_SIGHT, dt);
      return { art, poses };
    };
    const slowed = sitting(120, FRAME_SECONDS, 0.1);
    const full = sitting(120, FRAME_SECONDS * 0.1, 1);
    const then = JSON.stringify(poseOf(slowed.art, SPECIES.dog));
    expect(poseOf(slowed.art, SPECIES.dog).sit + poseOf(slowed.art, SPECIES.dog).lie, "control: it is on its way down").toBeGreaterThan(0.01);
    expect(then, "slowed").toBe(JSON.stringify(poseOf(full.art, SPECIES.dog)));
    FIGURE_TIME.walk = 0;
    for (let frame = 0; frame < 120; frame++) slowed.art.update(slowed.poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(JSON.stringify(poseOf(slowed.art, SPECIES.dog)), "paused").toBe(then);
    for (let seconds = 0; seconds <= HIDE_GRACE + 0.1; seconds += FRAME_SECONDS) slowed.art.update(slowed.poses, 0, 0, sightWhere(() => false), FRAME_SECONDS);
    expect(slowed.art.figuresOf(SPECIES.dog).mesh.count, "drawn once it has been out of sight for the grace").toBe(0);
    FIGURE_TIME.walk = 1;
  });
});

/** The first instance's pose of species `species` as the shader reads it. */
function poseOf(art: AnimalArt, species: number): AnimalPose {
  const poses = art.figuresOf(species).poses;
  return { phase: poses[0]!, gait: poses[1]!, sit: poses[2]!, lie: poses[3]! };
}

/** Where the cat's lowest vertex of `part` (a paw) is drawn in `pose`. */
function pawOf(part: number, pose: AnimalPose): THREE.Vector3 {
  const geometry = animalGeometry(SPECIES.cat);
  const position = geometry.getAttribute("position");
  const rig = geometry.getAttribute(ANIMAL_RIG);
  let lowest = -1;
  for (let vertex = 0; vertex < position.count; vertex++) if (rig.getX(vertex) === part && (lowest < 0 || position.getY(vertex) < position.getY(lowest))) lowest = vertex;
  return animalPoint(position.getX(lowest), position.getY(lowest), position.getZ(lowest), part, rig.getZ(lowest), rig.getW(lowest), pose, ANIMAL_SHAPES[SPECIES.cat]!, new THREE.Vector3());
}

describe("given the open world's cats and dogs on the street", () => {
  it("when a frame is drawn, then each animal is one instance of its species' one draw, standing at its spot facing its way, and the person is none of them", () => {
    const art = new AnimalArt(SPOTS.length);
    frames(art, streetPoses(), 1);
    expect(art.group.children.filter((mesh) => mesh.visible).length, "a draw per species, and none for leashes with no dog on one").toBe(2);
    for (const [resident, species] of [[CAT, SPECIES.cat], [DOG, SPECIES.dog]] as const) {
      const figures = art.figuresOf(species);
      const spot = SPOTS[resident];
      expect(figures.mesh.count, `${species}: instances`).toBe(1);
      const matrix = new THREE.Matrix4().fromArray(figures.matrices);
      const expected = new THREE.Matrix4().makeRotationY(spot.yaw).setPosition(spot.x, FEET_Y, spot.z);
      for (let at = 0; at < 16; at++) expect(matrix.elements[at], `${species}: matrix ${at}`).toBeCloseTo(expected.elements[at]!, 5);
    }
  });

  it("when a cat's look names its coat, then it is drawn in that coat: the black cat with white socks black with white paws", () => {
    const art = new AnimalArt(SPOTS.length);
    const poses = streetPoses();
    poses.look[CAT] = lookWord(SPECIES.cat, CAT_COAT.socks);
    frames(art, poses, 1);
    const { coats, accents } = art.figuresOf(SPECIES.cat);
    expect(Math.max(coats[0]!, coats[1]!, coats[2]!), "a black coat").toBeLessThan(0.05);
    expect(Math.min(accents[0]!, accents[1]!, accents[2]!), "white socks").toBeGreaterThan(0.8);
  });

  // mutation: sed -i 's/^      this.write(kind, (look \& LOOK.hashMask) % kind.coatCount, _turn);/      this.write(kind, (look \& LOOK.hashMask) % kind.coatCount, null);/' src/game/present/animal-art.ts
  it.each([
    ["cat", SPECIES.cat, 5, 1],
    ["dog", SPECIES.dog, 5, 1],
    ["kitten", SPECIES.cat, 0, 0.55],
  ])("when a %s is flung and then lies, then it is drawn as its body is, as big as it is: its trunk there and each paw at the end of the body's leg, none of it in the ground", async (_, species, age, share) => {
    const system = await flatSystem();
    try {
      const look = { ...driverLook(0, 0), species, age, who: lookWord(species, 1) };
      system.setCapacity(8);
      const slot = system.startWalker(new THREE.Vector3(7, 0, 8), 0.7, { cop: false, look }, 4);
      const art = new AnimalArt(SPOTS.length);
      art.bodies = () => system.pickMesh;
      const figures = art.figuresOf(species);
      const nobody = createCrowdPoses(SPOTS.length);
      const run = (seconds: number): void => {
        for (let frame = 0; frame < seconds * FRAME_HZ; frame++) system.update(FRAME_SECONDS, [], true, true, null);
        frames(art, nobody, 1);
      };
      run(0.5);
      const strike = felled(-1, 7, 0, 8, 0, 1, blankStrike());
      system.knockWalker(strike, slot);
      for (const seconds of [0.25, 3]) {
        run(seconds);
        expect(figures.mesh.count, "one figure").toBe(1);
        expect(new THREE.Vector3().setFromMatrixScale(new THREE.Matrix4().fromArray(figures.matrices, 0)).x, "its size to a grown one's").toBeCloseTo(share, 5);
        const { bodies, rig, size } = system["dolls"][slot]!;
        const endOf = (part: number): THREE.Vector3 => {
          const at = bodies[part]!.translation();
          const q = bodies[part]!.rotation();
          return new THREE.Vector3(0, -rig.parts[part]!.h[1] * size, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).add(new THREE.Vector3(at.x, at.y, at.z));
        };
        const off = drawnSoles(figures, species).map((sole, leg) => sole.distanceTo(endOf([3, 5, 10, 11][leg]!)));
        expect(Math.max(...off), `the farthest paw from its body's (m) after ${seconds} s`).toBeLessThan(PAW_OFF);
        let lowest = Infinity;
        drawnVertices(figures, species, (_part, _role, _vertex, point) => void (lowest = Math.min(lowest, point.y)));
        expect(lowest, `its lowest point (m) after ${seconds} s`).toBeGreaterThan(-IN_GROUND);
      }
      system.stopWalker(slot);
      run(FRAME_SECONDS);
      expect(figures.mesh.count, "gone with its body").toBe(0);
    } finally {
      system.dispose();
    }
  });
});

describe("given a cat's legs", () => {
  it("when it walks, then its diagonal paws swing opposite ways by its stride; when it stands still they rest under it", () => {
    const art = new AnimalArt(SPOTS.length);
    const poses = streetPoses();
    poses.speed[CAT] = SPECIES_SPEED[SPECIES.cat];
    poses.stride[CAT] = Math.PI / 2;
    frames(art, poses, 1);
    const walking = poseOf(art, SPECIES.cat);
    expect(walking.gait, "a full walk").toBeCloseTo(1, 6);
    const rest = { phase: 0, gait: 0, sit: 0, lie: 0 };
    const forward = pawOf(PART.frontLeft, walking).z - pawOf(PART.frontLeft, rest).z;
    expect(Math.abs(forward), "the front left paw swings").toBeGreaterThan(SWING_REACH);
    expect(Math.sign(pawOf(PART.frontRight, walking).z - pawOf(PART.frontRight, rest).z), "its partner the other way").toBe(-Math.sign(forward));
    poses.speed[CAT] = 0;
    frames(art, poses, 1);
    const still = poseOf(art, SPECIES.cat);
    expect(still.gait, "still").toBe(0);
    expect(pawOf(PART.frontLeft, { ...still, sit: 0, lie: 0 }).distanceTo(pawOf(PART.frontLeft, rest)), "the paw at rest").toBeLessThan(EPSILON);
  });

  it("when it stays still, then it sits on its haunch, and after a while of rest it lies down with its belly to the ground", () => {
    const art = new AnimalArt(SPOTS.length);
    const poses = streetPoses();
    frames(art, poses, SETTLE_FRAMES);
    const sitting = poseOf(art, SPECIES.cat);
    expect(sitting.sit, "sitting").toBeGreaterThan(0.99);
    const shape = ANIMAL_SHAPES[SPECIES.cat]!;
    expect(Math.abs(animalPoint(0, shape.leg, -shape.bodyLength / 2, PART.body, 0, 0, sitting, shape, new THREE.Vector3()).y), "the haunch down on the ground").toBeLessThan(HAUNCH_SLACK);
    poses.activityClock[CAT] = 60;
    frames(art, poses, SETTLE_FRAMES);
    const lying = poseOf(art, SPECIES.cat);
    expect(lying.lie, "lying").toBeGreaterThan(0.99);
    const belly = animalPoint(0, shape.leg, 0, PART.body, 0, 0, lying, shape, new THREE.Vector3()).y;
    expect(belly, "the belly on the ground").toBeLessThan(shape.legHalf + 0.01);
  });
});

/** A mm. */
const MM = 1e-3;
/** The two species. */
const SPECIES_BOTH = [SPECIES.cat, SPECIES.dog] as const;
/** Metres out from the door where a cat and where a dog stand with front and hind paws each flat on a tread (a cat's legs are short against a 0.18 m riser). */
const CAT_TREADS = [0.9, 1.1, 1.4];
const DOG_TREADS = [0.9, 1.2, 1.5];
/** A kerb's height (m). */
const KERB = 0.15;

/** The ground: flat at 0 with a raised pavement `KERB` high from x = 0 on; the animal faces +x (yaw a quarter turn) to climb it. */
function kerbGround(): Ground {
  const ground = new Ground();
  ground.addPlane(0, -80, 80, -80, 80, Infinity);
  ground.addPlane(KERB, 0, 80, -80, 80, Infinity);
  return ground;
}

/** Flat ground at 0. */
function flatGround(): Ground {
  const ground = new Ground();
  ground.addPlane(0, -80, 80, -80, 80, Infinity);
  return ground;
}

/** The height (m) of the stoop at (x, z) as its steps are built (a stoop on a house at the origin facing +x): the sill over the landing, each tread `STOOP.rise` lower out to the street; 0 off it. */
function treadAt(x: number, z: number): number {
  if (Math.abs(z - DOOR.across) > STOOP.width / 2 || x < 0 || x >= STOOP.run) return 0;
  return x < STOOP.landing ? STOOP.sill : STOOP.sill - (Math.floor((x - STOOP.landing) / STOOP.tread) + 1) * STOOP.rise;
}

afterEach(() => setGround(null));

describe("given a cat and a dog walking over flat ground", () => {
  it("when they are drawn at eight points of a stride, then each paw's sole is on the ground within a millimetre and each leg ends on its paw within a millimetre: no float as the legs swing, no sink, no gap", () => {
    for (const species of SPECIES_BOTH) {
      for (let at = 0; at < 8; at++) {
        const figures = drawnAnimal(species, 0, 0, 0.7, { share: at / 8, frames: 2 });
        for (const [paw, sole] of drawnSoles(figures, species).entries()) expect(Math.abs(sole.y), `species ${species}, ${at}/8 of a stride, paw ${paw}: sole's height (m)`).toBeLessThan(MM);
        expect(legGap(figures, species), `species ${species}, ${at}/8 of a stride: how far a leg ends over its paw (m)`).toBeLessThan(MM);
      }
    }
  });
});

describe("given a cat and a dog standing, sitting and lying on flat ground", () => {
  it("when each is drawn, then every leg ends on its paw within a millimetre", () => {
    setGround(flatGround());
    for (const species of SPECIES_BOTH) {
      for (const [name, speed, activityClock] of [["standing", 0.06, 0], ["sitting", 0, 0], ["lying", 0, 60]] as const) {
        const art = new AnimalArt(1);
        const poses = streetPoses();
        poses.look[0] = lookWord(species, 0);
        poses.shown.fill(0);
        poses.shown[0] = 1;
        poses.speed[0] = speed;
        poses.activityClock[0] = activityClock;
        for (let frame = 0; frame < SETTLE_FRAMES; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
        expect(legGap(art.figuresOf(species), species), `species ${species} ${name}: how far a leg ends over its paw (m)`).toBeLessThan(MM);
      }
    }
  });
});

describe("given a cat and a dog at a kerb", () => {
  it("when each stands a metre up the kerb and a metre below it, then its paws are on the pavement's height and on the road's within two millimetres", () => {
    setGround(kerbGround());
    for (const species of SPECIES_BOTH) {
      for (const [x, ground] of [[1, KERB], [-1, 0]] as const) {
        const figures = drawnAnimal(species, x, 0, Math.PI / 2, { share: 0.25, frames: 120 });
        for (const [paw, sole] of drawnSoles(figures, species).entries()) expect(Math.abs(sole.y - ground), `species ${species} at x ${x}, paw ${paw}: error (m)`).toBeLessThan(2 * MM);
      }
    }
  });

  // mutation: sed -i 's/^      PAWS\[paw\] = (SPOT\[AT_ANSWER\]! - PLACE\[AT.y\]!) \/ PLACE\[AT.size\]!;/      PAWS[paw] = SPOT[AT_ANSWER]! - PLACE[AT.y]!;/' src/game/present/animal-art.ts
  it("when a kitten and a puppy stand there, then they are 0.55 as tall as a grown one, and their paws too are on the pavement's height and on the road's within two millimetres", () => {
    setGround(kerbGround());
    const top = (figures: AnimalFigures, species: number): number => {
      let highest = -Infinity;
      drawnVertices(figures, species, (_part, _role, _vertex, point) => void (highest = Math.max(highest, point.y)));
      return highest;
    };
    for (const species of SPECIES_BOTH) {
      const grown = top(drawnAnimal(species, -1, 0, Math.PI / 2, { speed: 1, frames: 120 }), species);
      expect(top(drawnAnimal(species, -1, 0, Math.PI / 2, { speed: 1, frames: 120, age: 0 }), species) / grown, `species ${species}: its height to a grown one's`).toBeCloseTo(0.55, 2);
      for (const [x, ground] of [[1, KERB], [-1, 0]] as const) {
        const figures = drawnAnimal(species, x, 0, Math.PI / 2, { share: 0.25, frames: 120, age: 0 });
        for (const [paw, sole] of drawnSoles(figures, species).entries()) expect(Math.abs(sole.y - ground), `species ${species} at x ${x}, paw ${paw}: error (m)`).toBeLessThan(2 * MM);
      }
    }
  });

  it("when each walks up it, then its body rises by the kerb over a stretch of the walk, no more than 50 mm in one frame, and its paws stand on the road then on the pavement", () => {
    setGround(kerbGround());
    for (const species of SPECIES_BOTH) {
      const shape = ANIMAL_SHAPES[species]!;
      const speed = SPECIES_SPEED[species]!;
      const art = new AnimalArt(1);
      const poses = streetPoses();
      poses.look[0] = lookWord(species, 0);
      poses.shown.fill(0);
      poses.shown[0] = 1;
      let was = NaN;
      let from = NaN;
      let step = 0;
      let travelled = -1;
      for (let frame = 0; frame < 240; frame++) {
        travelled += speed * FRAME_SECONDS;
        poses.x[0] = travelled;
        poses.z[0] = 0;
        poses.yaw[0] = Math.PI / 2;
        poses.speed[0] = speed;
        poses.stride[0] = strideAt(shape, 0.25);
        art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
        const now = bodyHeight(art.figuresOf(species), species);
        if (frame > 0) step = Math.max(step, Math.abs(now - was));
        else from = now;
        was = now;
      }
      expect(was - from, `species ${species}: how far its body rose (m)`).toBeCloseTo(KERB, 2);
      expect(step, `species ${species}: the most its body rose in one frame (m)`).toBeLessThan(0.05);
    }
  });
});

describe("given a cat and a dog on a stoop's steps", () => {
  it("when each stands on its treads facing up the steps, then every paw's sole is on the tread under it within three millimetres, the front on one and the hind on another", () => {
    const stoops = new Stoops([{ x: 0, z: 0, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 }]);
    for (const species of SPECIES_BOTH) {
      for (const out of species === SPECIES.cat ? CAT_TREADS : DOG_TREADS) {
        const lift = new Float32Array(1);
        stoops.liftFeet(Float32Array.of(out), Float32Array.of(DOOR.across), lift, 0);
        const figures = drawnAnimal(species, out, DOOR.across, -Math.PI / 2, { speed: 0.06, feetY: lift[0], stoops, frames: 120 });
        for (const [paw, sole] of drawnSoles(figures, species).entries()) {
          expect(Math.abs(sole.y - treadAt(sole.x, sole.z)), `species ${species} ${out} m out, paw ${paw}: its sole is ${sole.y.toFixed(3)} m up, the tread ${treadAt(sole.x, sole.z).toFixed(3)} m (m off)`).toBeLessThan(3 * MM);
        }
      }
    }
  });
});

/** The mean height (m) of the body's vertices as drawn. */
function bodyHeight(figures: ReturnType<typeof drawnAnimal>, species: number): number {
  let sum = 0;
  let count = 0;
  drawnVertices(figures, species, (part, _role, _vertex, point) => {
    if (part !== PART.body) return;
    sum += point.y;
    count++;
  });
  return sum / count;
}

/** How near (m) a paw's middle may be to the edge of a step (a paw is 4 cm long: over the edge it stands on both heights) and be judged against the one ground under it; nearer, it is judged to stand on one of the two heights. */
const EDGE_CLEAR = 0.02;
/** Frame rates a sweep is walked at: a desktop's and a slow phone's. */
const SWEEP_RATES = [60, 30] as const;
/** How short and how long (shares of its length) a leg may be drawn over a sweep: it stretches to keep its paw while the body follows the steps, a riser at a time. */
const STRETCH_SWEEP_LOW = 0.2;
const STRETCH_SWEEP_HIGH = 2.2;

/**
 * An animal of `species` walking from (`fromX`, 0) to (`toX`, 0) over ground whose height is `truth(x, z)` at the species' full walk, a frame of 1 / `hz` s each (so `speed / hz` m of travel): the worst a paw's sole was floating over and sunk into its ground (m), judged at every sample
 * where it was clear of an edge; the most a sole was off both heights either side of an edge it straddled; and the most the body's height moved in one frame; how far a leg ended over its paw at worst; and the range of the legs' stretch. `stoops` and the ground (set by the caller) are what the animal reads.
 */
function sweep(species: number, fromX: number, toX: number, truth: (x: number, z: number) => number, stoops: Stoops | null, hz: number): { float: number; sink: number; step: number; judged: number; between: number; gap: number; stretchLow: number; stretchHigh: number } {
  const art = new AnimalArt(1);
  art.stoops = stoops;
  const poses = streetPoses();
  poses.look[0] = lookWord(species, 0);
  poses.shown.fill(0);
  poses.shown[0] = 1;
  const direction = Math.sign(toX - fromX);
  const shape = ANIMAL_SHAPES[species]!;
  let float = 0;
  let sink = 0;
  let step = 0;
  let judged = 0;
  let between = 0;
  let gap = -Infinity;
  let stretchLow = Infinity;
  let stretchHigh = 0;
  let was = NaN;
  const stride = SPECIES_SPEED[species]! / hz;
  for (let at = 0; at * stride <= Math.abs(toX - fromX); at++) {
    poses.x[0] = fromX + direction * at * stride;
    poses.z[0] = DOOR.across;
    poses.yaw[0] = direction * (Math.PI / 2);
    poses.speed[0] = SPECIES_SPEED[species]!;
    poses.stride[0] = strideAt(shape, (at * stride) / shape.stride);
    art.update(poses, 0, 0, IN_SIGHT, 1 / hz);
    const figures = art.figuresOf(species);
    gap = Math.max(gap, legGap(figures, species));
    for (const stretch of figures.legStretches.subarray(0, 4)) {
      stretchLow = Math.min(stretchLow, stretch);
      stretchHigh = Math.max(stretchHigh, stretch);
    }
    for (const sole of drawnSoles(figures, species)) {
      const ground = truth(sole.x, sole.z);
      const ahead = truth(sole.x + EDGE_CLEAR, sole.z);
      const behind = truth(sole.x - EDGE_CLEAR, sole.z);
      if (Math.abs(ahead - ground) > MM || Math.abs(behind - ground) > MM) {
        between = Math.max(between, Math.min(Math.abs(sole.y - ahead), Math.abs(sole.y - behind)));
        continue;
      }
      judged++;
      float = Math.max(float, sole.y - ground);
      sink = Math.max(sink, ground - sole.y);
    }
    const now = bodyHeight(figures, species);
    if (at > 0) step = Math.max(step, Math.abs(now - was));
    was = now;
  }
  return { float, sink, step, judged, between, gap, stretchLow, stretchHigh };
}

describe("given a cat and a dog walking up and down a stoop's steps and a kerb at their own walking speed, at 60 and at 30 frames a second", () => {
  /** What the body may move in one frame (m): 60 mm, or, where the walk climbs the steps' own slope (a riser over a tread) faster than that allows in a longer frame, 1.3 times what that slope asks of the frame's travel and 25 mm. */
  const stepBound = (species: number, hz: number): number => Math.max(0.06, (1.3 * (STOOP.rise / STOOP.tread) * SPECIES_SPEED[species]!) / hz + 0.025);

  it("when each walks the stoop up and down, then at every sample clear of a riser no paw is more than 10 mm in its tread or 30 mm over it, one astride a riser is on one of the two treads, and the body moves within its bound a frame", () => {
    const stoops = new Stoops([{ x: 0, z: 0, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 }]);
    setGround(flatGround());
    for (const species of SPECIES_BOTH) {
      for (const hz of SWEEP_RATES) {
        for (const [fromX, toX] of [[3, 0.8], [0.8, 3]] as const) {
          const read = sweep(species, fromX, toX, treadAt, stoops, hz);
          const label = `species ${species} at ${hz} Hz from ${fromX} to ${toX}: `;
          expect(read.judged, label + "samples judged").toBeGreaterThan(80);
          expect(read.sink, label + "the deepest a sole was in its tread (m)").toBeLessThan(10 * MM);
          expect(read.float, label + "the highest a sole floated over it (m)").toBeLessThan(30 * MM);
          expect(read.between, label + "how far a sole astride a riser was from both treads (m)").toBeLessThan(10 * MM);
          expect(read.step, label + "the most the body moved in one frame (m)").toBeLessThan(stepBound(species, hz));
          expect(read.gap, label + "the most a leg ended over its paw (m)").toBeLessThan(5 * MM);
          expect(read.stretchLow, label + "the shortest a leg was drawn (share of its length)").toBeGreaterThan(STRETCH_SWEEP_LOW);
          expect(read.stretchHigh, label + "the longest a leg was drawn (share of its length)").toBeLessThan(STRETCH_SWEEP_HIGH);
        }
      }
    }
  });

  it("when each walks up and down the kerb, then at every sample clear of its edge no paw is more than 10 mm in the ground or 30 mm over it, one astride the edge is on the road or the pavement, and the body moves less than 60 mm a frame", () => {
    setGround(kerbGround());
    for (const species of SPECIES_BOTH) {
      for (const hz of SWEEP_RATES) {
        for (const [fromX, toX] of [[-1, 1], [1, -1]] as const) {
          const read = sweep(species, fromX, toX, (x) => (x >= 0 ? KERB : 0), null, hz);
          const label = `species ${species} at ${hz} Hz from ${fromX} to ${toX}: `;
          expect(read.judged, label + "samples judged").toBeGreaterThan(80);
          expect(read.sink, label + "the deepest a sole was in the ground (m)").toBeLessThan(10 * MM);
          expect(read.float, label + "the highest a sole floated over it (m)").toBeLessThan(30 * MM);
          expect(read.between, label + "how far a sole astride the edge was from both heights (m)").toBeLessThan(10 * MM);
          expect(read.step, label + "the most the body moved in one frame (m)").toBeLessThan(0.06);
          expect(read.gap, label + "the most a leg ended over its paw (m)").toBeLessThan(5 * MM);
          expect(read.stretchLow, label + "the shortest a leg was drawn (share of its length)").toBeGreaterThan(STRETCH_SWEEP_LOW);
          expect(read.stretchHigh, label + "the longest a leg was drawn (share of its length)").toBeLessThan(STRETCH_SWEEP_HIGH);
        }
      }
    }
  });
});

describe("given a cat and a dog standing on the street that are drawn, a frame later, on a stoop's second tread", () => {
  it("when the frame is drawn, then each paw is on its tread within 10 mm, each leg ends on its paw within 5 mm and is drawn between 0.05 and 2.5 of its length, and the body stands within 20 cm of the height its paws ask: it has risen with the higher pair, not stayed on the street", () => {
    const stoops = new Stoops([{ x: 0, z: 0, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 }]);
    setGround(flatGround());
    for (const species of SPECIES_BOTH) {
      const art = new AnimalArt(1);
      art.stoops = stoops;
      const poses = streetPoses();
      poses.look[0] = lookWord(species, 0);
      poses.shown.fill(0);
      poses.shown[0] = 1;
      poses.z[0] = DOOR.across;
      poses.yaw[0] = -Math.PI / 2;
      // Just over the speed at which an animal sits: it stands, its legs ready to plant.
      poses.speed[0] = 0.06;
      poses.x[0] = 3;
      for (let frame = 0; frame < 60; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      poses.x[0] = 1.35;
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      const figures = art.figuresOf(species);
      for (const [leg, stretch] of Array.from(figures.legStretches.subarray(0, 4)).entries()) {
        expect(stretch, `species ${species}, leg ${leg}: its stretch`).toBeGreaterThan(0.05);
        expect(stretch, `species ${species}, leg ${leg}: its stretch`).toBeLessThan(2.5);
      }
      for (const [paw, sole] of drawnSoles(figures, species).entries()) expect(Math.abs(sole.y - treadAt(sole.x, sole.z)), `species ${species}, paw ${paw}: off its tread (m)`).toBeLessThan(10 * MM);
      expect(legGap(figures, species), `species ${species}: how far a leg ends over its paw (m)`).toBeLessThan(5 * MM);
      const shape = ANIMAL_SHAPES[species]!;
      const soles = drawnSoles(figures, species);
      const asked = soles.reduce((sum, sole) => sum + sole.y, 0) / soles.length + shape.leg + shape.bodyHalfHeight;
      expect(bodyHeight(figures, species) - asked, `species ${species}: how far its body stands from the height its paws ask (m)`).toBeGreaterThan(-0.2);
    }
  });
});

describe("given a cat and a dog lying at rest that somebody pets", () => {
  /** A hand to the animal's left (its +x) and ahead of it (m). */
  const HAND = { x: 0.5, z: 0.6 } as const;

  /** An animal of `species` at the origin facing +z, lying after a minute's rest. */
  function lying(species: number): { art: AnimalArt; poses: CrowdPoses } {
    const art = new AnimalArt(1);
    const poses = streetPoses();
    poses.shown.fill(0);
    poses.shown[0] = 1;
    poses.look[0] = lookWord(species, 0);
    poses.x[0] = poses.z[0] = poses.yaw[0] = 0;
    poses.activityClock[0] = 60;
    frames(art, poses, SETTLE_FRAMES);
    return { art, poses };
  }

  /** The tail's turns (rad) over the next `count` frames: the least and the most. */
  function tailOver(art: AnimalArt, poses: CrowdPoses, species: number, count: number): { least: number; most: number } {
    let least = Infinity;
    let most = -Infinity;
    for (let frame = 0; frame < count; frame++) {
      frames(art, poses, 1);
      least = Math.min(least, art.figuresOf(species).turns[1]!);
      most = Math.max(most, art.figuresOf(species).turns[1]!);
    }
    return { least, most };
  }

  it("when the hand is liked, then within half a second it is sitting up, looks to the hand's side and its tail swings both ways; left alone it lies down again", () => {
    for (const species of SPECIES_BOTH) {
      const { art, poses } = lying(species);
      expect(poseOf(art, species).lie, `species ${species}, control: lying`).toBeGreaterThan(0.99);
      art.petted(0, 3, HAND.x, HAND.z, true);
      frames(art, poses, Math.round(0.5 / FRAME_SECONDS));
      expect(poseOf(art, species).sit, `species ${species}: sitting half a second on`).toBeGreaterThan(0.85);
      expect(poseOf(art, species).lie, `species ${species}: and no longer lying`).toBeLessThan(0.15);
      const tail = tailOver(art, poses, species, Math.round(1.2 / FRAME_SECONDS));
      expect(tail.most, `species ${species}: the tail to one side (rad)`).toBeGreaterThan(0.2);
      expect(tail.least, `species ${species}: and to the other`).toBeLessThan(-0.2);
      let head = 0;
      let count = 0;
      drawnVertices(art.figuresOf(species), species, (part, role, _vertex, point) => {
        if (part !== PART.head || role !== ROLE.dark) return;
        head += point.x;
        count++;
      });
      expect(head / count, `species ${species}: its nose toward the hand's side (m)`).toBeGreaterThan(0.03);
      frames(art, poses, Math.round(6 / FRAME_SECONDS));
      expect(poseOf(art, species).lie, `species ${species}: lying again`).toBeGreaterThan(0.99);
      expect(Math.abs(art.figuresOf(species).turns[0]!), `species ${species}: looking ahead again (rad)`).toBeLessThan(0.01);
    }
  });

  it("when the second of two cats is the one petted, then the second instance's head and tail turn and the first's stay", () => {
    const poses = createCrowdPoses(2);
    for (const cat of [0, 1]) {
      poses.shown[cat] = 1;
      poses.look[cat] = lookWord(SPECIES.cat, CAT_COAT.orange);
      poses.x[cat] = 5 * cat;
    }
    const art = new AnimalArt(2);
    art.petted(1, 3, 5 + HAND.x, HAND.z, true);
    frames(art, poses, Math.round(1.1 / FRAME_SECONDS));
    const turns = art.figuresOf(SPECIES.cat).mesh.geometry.getAttribute(ANIMAL_TURNS);
    expect(turns.getX(1), "the petted one's head (rad)").toBeGreaterThan(0.3);
    expect(Math.abs(turns.getY(1)), "its tail (rad)").toBeGreaterThan(0.05);
    expect(Math.abs(turns.getX(0)) + Math.abs(turns.getY(0)), "the other's head and tail (rad)").toBe(0);
  });

  it("when a cat does not like it, then it turns its head the other way and its tail is still", () => {
    const { art, poses } = lying(SPECIES.cat);
    art.petted(0, 3, HAND.x, HAND.z, false);
    frames(art, poses, Math.round(1 / FRAME_SECONDS));
    expect(art.figuresOf(SPECIES.cat).turns[0], "its head's turn from the hand (rad)").toBeLessThan(-0.5);
    const tail = tailOver(art, poses, SPECIES.cat, Math.round(1 / FRAME_SECONDS));
    expect(tail.most - tail.least, "how far its tail swings (rad)").toBeLessThan(0.02);
  });
});

describe("given a dog that stands at a post", () => {
  /** How high (m) its nose, its chest and its rump are and how far it has sat down, after two seconds there doing `doing` (`DOING`), its mouth open by `mouth` as it barks. */
  function after2s(doing: number, mouth = 0): { nose: number; chest: number; rump: number; sit: number } {
    const art = new AnimalArt(0, 1);
    const people = createCrowdPoses(0);
    const dogs = new DogPlacing(1);
    dogs.poses.shown[0] = 1;
    dogs.poses.look[0] = lookWord(SPECIES.dog, 0);
    dogs.doing[0] = doing;
    dogs.mouths[0] = mouth;
    for (let frame = 0; frame < Math.round(2 / FRAME_SECONDS); frame++) {
      dogs.poses.activityClock[0] = frame * FRAME_SECONDS;
      art.update(people, 0, 0, IN_SIGHT, FRAME_SECONDS, dogs);
    }
    const heights: Record<"nose" | "chest" | "rump", number[]> = { nose: [], chest: [], rump: [] };
    drawnVertices(art.figuresOf(SPECIES.dog), SPECIES.dog, (part, role, _vertex, point) => {
      if (part === PART.head && role === ROLE.dark) heights.nose.push(point.y);
      if (part === PART.body) heights[point.z > 0 ? "chest" : "rump"].push(point.y);
    });
    const mean = (of: number[]): number => of.reduce((sum, y) => sum + y, 0) / of.length;
    return { nose: mean(heights.nose), chest: mean(heights.chest), rump: mean(heights.rump), sit: poseOf(art, SPECIES.dog).sit };
  }

  // mutation: sed -i 's/^    TURNS\[2\] = this.noseDown/    TURNS[2] = 0 * this.noseDown/' src/game/present/animal-art.ts
  it("when it sniffs, then it is on its four feet with its nose a hand lower than it holds it; else it sits", () => {
    const sniffing = after2s(DOING.sniffs);
    const waiting = after2s(DOING.nothing);
    expect(sniffing.sit, "how far it sits while it sniffs").toBeLessThan(0.01);
    expect(waiting.sit, "how far it sits else").toBeGreaterThan(0.95);
    expect(waiting.nose - sniffing.nose, "how much lower its nose is (m)").toBeGreaterThan(0.1);
  });

  it("when it barks, then it stands and throws its nose up by a hand each time; when it bows for a game, then its chest is a hand under its rump, which stays up", () => {
    const [quiet, barking, bowed] = [after2s(DOING.barks), after2s(DOING.barks, 1), after2s(DOING.bows)];
    for (const dog of [quiet, barking, bowed]) expect(dog.sit, "how far it sits").toBeLessThan(0.01);
    expect(barking.nose - quiet.nose, "its nose with its mouth open, over where it was (m)").toBeGreaterThan(0.08);
    expect(bowed.rump - bowed.chest, "its rump over its chest, bowed (m)").toBeGreaterThan(0.1);
    expect(bowed.rump, "its rump, bowed, to where it was (m)").toBeGreaterThan(quiet.rump);
  });
});

describe("given somebody with a dog on the leash a step ahead of her", () => {
  const AHEAD = 0.9;
  /** The cord's middles and its far end as drawn, once the dog has stood or sat for three seconds. */
  function cordOf(speed: number): { middles: THREE.Vector3[]; end: THREE.Vector3 } {
    const art = new AnimalArt(0, 1);
    const people = createCrowdPoses(1);
    people.shown[0] = 1;
    people.age[0] = 40;
    const dogs = new DogPlacing(1);
    dogs.poses.shown[0] = 1;
    dogs.poses.look[0] = lookWord(SPECIES.dog, 0);
    dogs.poses.z[0] = AHEAD;
    dogs.poses.x[0] = -0.3;
    dogs.poses.speed[0] = speed;
    dogs.holder[0] = 0;
    for (let frame = 0; frame < Math.round(3 / FRAME_SECONDS); frame++) art.update(people, 0, 0, IN_SIGHT, FRAME_SECONDS, dogs);
    const cord = art.group.getObjectByName("openworld-leashes") as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    const middles = Array.from({ length: cord.count }, (_, segment) => {
      cord.getMatrixAt(segment, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    });
    return { middles, end: new THREE.Vector3(0, 0, 0.5).applyMatrix4(matrix) };
  }

  // mutation: sed -i 's/^    if (under <= 0 || within/    if (under <= 9 || within/' src/game/present/leash-art.ts
  it("when it is drawn, then it runs over the dog's back to the top of its neck, and to where the neck is when it sits", () => {
    const shape = ANIMAL_SHAPES[SPECIES.dog]!;
    const back = shape.leg + 2 * shape.bodyHalfHeight;
    const standing = cordOf(1);
    const overDog = standing.middles.filter((point) => point.z > AHEAD - shape.bodyLength / 2);
    expect(overDog.length, "segments over the dog").toBeGreaterThan(1);
    for (const point of overDog) expect(point.y, "over its back (m)").toBeGreaterThan(back);
    expect(standing.end.z - AHEAD, "ends at the neck, ahead of its middle (m)").toBeGreaterThan(0.2);
    expect(standing.end.y, "on top of it").toBeLessThan(back + 0.05);
    const neck = new THREE.Vector3();
    animalPoint(0, back, shape.bodyLength / 2, PART.body, 0, 0, { phase: 0, gait: 0, sit: 1, lie: 0 }, shape, neck);
    expect(Math.hypot(cordOf(0).end.z - AHEAD - neck.z, cordOf(0).end.y - neck.y), "from a sitting dog's neck (m)").toBeLessThan(0.06);
  });
});

describe("given the meshes of a cat and a dog", () => {
  /** The extent of the vertices of `part` of the figure as drawn: [min, max] on each axis. */
  function extent(figures: ReturnType<typeof drawnAnimal>, species: number, part: number): number[][] {
    const box = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
    drawnVertices(figures, species, (vertexPart, _role, _vertex, point) => {
      if (vertexPart !== part) return;
      for (const [axis, value] of [point.x, point.y, point.z].entries()) {
        box[axis]![0] = Math.min(box[axis]![0]!, value);
        box[axis]![1] = Math.max(box[axis]![1]!, value);
      }
    });
    return box;
  }

  it("when each is drawn standing, sitting and lying, then its tail meets its body: no gap between the two", () => {
    for (const species of SPECIES_BOTH) {
      for (const [name, rest] of [["standing", {}], ["sitting", { speed: 0 }]] as const) {
        const figures = drawnAnimal(species, 0, 0, 0, { ...rest, frames: name === "sitting" ? 300 : 2 });
        const tail = extent(figures, species, PART.tail);
        const body = extent(figures, species, PART.body);
        const gap = Math.max(...[0, 1, 2].map((axis) => Math.max(tail[axis]![0]! - body[axis]![1]!, body[axis]![0]! - tail[axis]![1]!)));
        expect(gap, `species ${species} ${name}: the gap (m) between its tail and its body`).toBeLessThanOrEqual(0);
      }
    }
  });

  it("when each sits, or lies after a long rest, then no part of it goes below the ground by more than a flared leg's overhang (4 mm)", () => {
    for (const species of SPECIES_BOTH) {
      for (const [name, activityClock] of [["sits", 0], ["lies", 60]] as const) {
        const art = new AnimalArt(1);
        const poses = streetPoses();
        poses.look[0] = lookWord(species, 0);
        poses.shown.fill(0);
        poses.shown[0] = 1;
        poses.speed[0] = 0;
        poses.activityClock[0] = activityClock;
        for (let frame = 0; frame < SETTLE_FRAMES; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
        let lowest = Infinity;
        drawnVertices(art.figuresOf(species), species, (_part, _role, _vertex, point) => void (lowest = Math.min(lowest, point.y)));
        expect(lowest, `species ${species} ${name}: its lowest point (m)`).toBeGreaterThan(-4 * MM);
      }
    }
  });
});
