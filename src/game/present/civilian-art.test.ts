import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { STATURE_OF_AGE } from "../ai/civilians/civilian-ages.ts";
import { BACKGROUND } from "../ai/civilians/civilian-backgrounds.ts";
import { POLICE_HASH } from "../ai/civilians/civilian-crowd-constants.ts";
import { WEAR } from "../ai/civilians/civilian-marks.ts";
import { WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { colouringOf, descentOf } from "../ai/civilians/civilian-descent.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { CivilianArt } from "./civilian-art.ts";
import { DETAIL_KEEP_M, DETAIL_NEAR_M, DETAIL_SLOTS, FAR_DRAW, FIGURE_FLOATS, NEAR_DRAW, NEAR_SLOTS, SLOTS_PER_DUMMY_MESH } from "./civilian-art-constants.ts";
import { dressOfLook, dressOfPerson, skinOfLook } from "./civilian-dress.ts";
import { drawCalls, emptyPoses, FRAME_SECONDS, IN_SIGHT, posesAlongStreet, posesScattered } from "./civilian-art.test-util.ts";
import { GREY_HAIRS, type DriverLook } from "./driver-look.ts";
import { FIGURE_TIME } from "./dummy-jiggle.ts";
import { KINDS_ATTRIBUTE, ORBS_AT, ROLE, ROW_TEXELS, SITES, SUITED } from "./dummy-rig.ts";
import { box, loft, type Lofted } from "./dummy-loft.ts";
import { dummyGeometry, streetGeometry } from "./dummy-skin.ts";
import { blankStance, People, walkStance } from "./people.ts";
import { PARTS } from "./ragdoll-body.ts";
import { DummyMesh } from "./ragdoll-mesh.ts";
import { must } from "../kernel/must.test-util.ts";
import { DOOR, stoopStepRange } from "../world/openworld/openworld-facade-solids.ts";
import { Stoops } from "../world/openworld/openworld-stoops.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";

const SCRATCH_LOOK: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
const shirtOf = (look: number): number => {
  dressOfLook(look, SCRATCH_LOOK);
  return SCRATCH_LOOK.shirt;
};
/** Inside the near line, so a crowd of any size here fills every dummy slot and has figures over. */
const CROWD_RADIUS = NEAR_DRAW * 0.75;
/** The street body's triangle budget (a full body is about 20,890). */
const STREET_TRIANGLES = 6000;
const NEAR_STREET = Array.from({ length: 30 }, (_, civilian) => civilian + 1);
/** x of the figure in instance `instance`. */
const figureX = (art: CivilianArt, instance: number): number => art.figures.instanceMatrix.array[instance * FIGURE_FLOATS.MATRIX + 12]!;

describe("given a street of civilians and a tier of twelve dummies, the eye at one end", () => {
  const distances = [3.5, 300, FAR_DRAW + 5, 119, 100, 60, ...[...NEAR_STREET].reverse()];
  const hiddenCivilian = 0;
  const poses = posesAlongStreet(distances);
  poses.shown[hiddenCivilian] = 0;
  const art = new CivilianArt(NEAR_SLOTS.phone, distances.length);
  art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);

  it("when it is drawn, then the twelve nearest civilians are dummies and no other is", () => {
    const hasDummy = distances.map((_, civilian) => (art.slotOfCivilian(civilian) >= 0 ? 1 : 0));
    const expected = distances.map((distance, civilian) => (civilian !== hiddenCivilian && distance <= NEAR_STREET[NEAR_SLOTS.phone - 1]! ? 1 : 0));
    expect(firstMismatch(hasDummy, expected), "civilians with a dummy").toBeUndefined();
    expect(art.nearDrawn, "dummies drawn").toBe(NEAR_SLOTS.phone);
  });

  it("when it is drawn, then every other civilian in view is a figure, and none past 120 m or hidden is drawn at all", () => {
    const expectedFigureXs = [...NEAR_STREET.slice(NEAR_SLOTS.phone), 60, 100, 119];
    const drawnFigureXs = Array.from({ length: art.farDrawn }, (_, instance) => figureX(art, instance)).sort((a, b) => a - b);
    expect(firstMismatch(drawnFigureXs, expectedFigureXs), "figure positions").toBeUndefined();
  });
});

describe("given one person of 3, 8, 14 or 34 years alone in the street", () => {
  // mutation: sed -i 's/^      if (dx \* dx + dz \* dz > FAR_DRAW_SQUARED) continue;/      if (poses.age[civilian]! < 18) continue;/' src/game/present/civilian-art.ts
  it("when she stands anywhere from 3 to 118 m off, then she is drawn once: a dummy to 58 m, a figure of her own height from 62 m", () => {
    for (const age of [3, 8, 14, 34]) {
      for (const away of [3, 11, 15, 25, 40, 58, 62, 90, 118]) {
        const poses = posesAlongStreet([away]);
        poses.age[0] = age;
        const art = new CivilianArt(12, 1, 6);
        for (let frame = 0; frame < 2; frame++) art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
        expect(art.nearDrawn, `${age} years, ${away} m off: as a dummy`).toBe(away < NEAR_DRAW ? 1 : 0);
        expect(art.farDrawn, `${age} years, ${away} m off: as a figure`).toBe(away < NEAR_DRAW ? 0 : 1);
        if (away > NEAR_DRAW) expect(art["instances"].matrices[5], `${age} years, ${away} m off: her figure's height to a man's`).toBeCloseTo(STATURE_OF_AGE[age]!, 5);
        art.dispose();
      }
    }
  });
});

describe("given a dummy's civilian who is then hidden", () => {
  it("when the crowd hides her, then her dummy goes and nothing of her is drawn", () => {
    const art = new CivilianArt(2, 2);
    const poses = posesAlongStreet([5, 10]);
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.dummies[0]!.count, "dummies out before").toBe(2);
    poses.shown[1] = 0;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.dummies[0]!.count, "dummies out after").toBe(1);
    expect(art.slotOfCivilian(1), "her slot").toBe(-1);
    expect(art.farDrawn, "figures drawn").toBe(0);
  });
});

describe("given civilians a physical body stands for", () => {
  it("when the caller names one held, then she is drawn neither as a dummy nor as a figure, and the others are", () => {
    const art = new CivilianArt(1, 3);
    const poses = posesAlongStreet([5, 10, 60]);
    const held = Uint8Array.of(0, 1, 0);
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS, held);
    expect(art.slotOfCivilian(1), "the held one's dummy slot").toBe(-1);
    expect(art.slotOfCivilian(0), "the near one's slot").toBeGreaterThanOrEqual(0);
    expect(art.farDrawn, "figures drawn: the far one alone (the one dummy is the near one's)").toBe(1);
    held[1] = 0;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS, held);
    expect(art.farDrawn, "let go: drawn again, as a figure (the one dummy is still the near one's)").toBe(2);
  });
});

describe("given the one dummy of a tier held by a civilian 10 m away", () => {
  const poses = posesAlongStreet([10, 20]);
  const art = new CivilianArt(1, 2);
  art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);

  it("when another civilian comes to 9.5 m, then the holder keeps the dummy", () => {
    poses.x[1] = 9.5;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.slotOfCivilian(0), "holder's slot").toBe(0);
    expect(art.slotOfCivilian(1), "newcomer's slot").toBe(-1);
  });

  it("when the other comes to 8 m, then she takes the dummy and the first becomes a figure", () => {
    poses.x[1] = 8;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.slotOfCivilian(1), "newcomer's slot").toBe(0);
    expect(art.slotOfCivilian(0), "former holder's slot").toBe(-1);
    expect(art.farDrawn, "figures drawn").toBe(1);
  });
});

describe("given a civilian near enough for a dummy", () => {
  const poses = emptyPoses(1);
  poses.x[0] = 5;
  const art = new CivilianArt(1, 1);
  art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  const slotShirt = (): number => art.dummies[0]!.colourOf(0, ROLE.SHIRT, new THREE.Color()).getHex();

  it("when she is drawn, then her dummy wears the shirt her look dresses her in", () => {
    expect(slotShirt(), "dummy's shirt").toBe(new THREE.Color().setHex(shirtOf(poses.look[0]!)).getHex());
  });

  it("when her look changes, then her dummy is dressed again", () => {
    let other = poses.look[0]! + 1;
    while (shirtOf(other) === shirtOf(poses.look[0]!)) other++;
    poses.look[0] = other;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(slotShirt(), "dummy's shirt").toBe(new THREE.Color().setHex(shirtOf(other)).getHex());
  });
});

describe("given a boy whose look has a moustache and somebody of twenty whose look is grey, near enough for a dummy", () => {
  // mutation: sed -i 's/^  if (young) out.mustache = false;$//' src/game/present/civilian-dress.ts
  it("when each is drawn, then he has none and she is not grey, though the same looks have both at seventy", () => {
    const poses = emptyPoses(1);
    poses.x[0] = 5;
    const art = new CivilianArt(1, 1);
    const drawnAs = (look: number, age: number): DriverLook => {
      poses.look[0] = look;
      poses.age[0] = age;
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      return art["dress"];
    };
    const lookWith = (has: (look: DriverLook) => boolean): number => {
      let look = 1;
      for (dressOfLook(look, SCRATCH_LOOK); !has(SCRATCH_LOOK); dressOfLook(look, SCRATCH_LOOK)) look++;
      return look;
    };
    const whiskered = lookWith(({ mustache }) => mustache);
    const grey = lookWith(({ hair }) => GREY_HAIRS.includes(hair));
    expect(drawnAs(whiskered, 70).mustache, "control: a moustache at seventy").toBe(true);
    expect(drawnAs(whiskered, 10).mustache, "a moustache at ten").toBe(false);
    expect(GREY_HAIRS.includes(drawnAs(grey, 70).hair), "control: grey at seventy").toBe(true);
    expect(GREY_HAIRS.includes(drawnAs(grey, 20).hair), "grey at twenty").toBe(false);
  });
});

describe("given somebody too far off for a dummy", () => {
  const art = new CivilianArt(1, 1);
  const poses = posesAlongStreet([NEAR_DRAW + 5]);
  const linear = (channels: ArrayLike<number>): string => Array.from({ length: FIGURE_FLOATS.COLOUR }, (_, channel) => channels[channel]!.toFixed(3)).join(" ");
  /** Her figure's shirt and the one `dressOfPerson` puts on her, with `marks` on her (linear). */
  const shirts = (marks: number): { drawn: string; worn: string } => {
    poses.marks[0] = marks;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.farDrawn, "drawn as a figure").toBe(1);
    dressOfPerson(poses.look[0]!, poses.colouring[0]!, marks, poses.age[0]!, SCRATCH_LOOK);
    return { drawn: linear(art["instances"].shirts), worn: linear(new THREE.Color().setHex(SCRATCH_LOOK.shirt).toArray()) };
  };

  // mutation: sed -i 's/ || this.figureClothes\[civilian\] !== (word \& CLOTHES_MARKS)) this.cacheFigureColours/) this.cacheFigureColours/' src/game/present/civilian-art.ts
  it("when she dresses for a funeral, for the cold and back, then her figure has the shirt she would be near in each time", () => {
    const seen = new Set<string>();
    for (const marks of [0, WEAR.funeral, WINTER_WEAR, 0]) {
      const { drawn, worn } = shirts(marks);
      expect(drawn, `marks ${marks}`).toBe(worn);
      seen.add(worn);
    }
    expect(seen.size, "control: other clothes for each").toBe(3);
  });
});

describe("given two foot cops, who have one look word between them, and one dummy", () => {
  const FAIR = colouringOf(descentOf(BACKGROUND.european, 0, 0));
  const DARK = colouringOf(descentOf(BACKGROUND.westAfrican, 15, 0));
  const poses = posesAlongStreet([5, 60]);
  poses.look.fill(POLICE_HASH);
  poses.colouring[0] = FAIR;
  poses.colouring[1] = DARK;
  const art = new CivilianArt(1, 2);
  const dummySkin = (): number => art.dummies[0]!.colourOf(0, ROLE.SKIN, new THREE.Color()).r;
  const figureSkin = (): number => art["instances"].skins[0]!;
  const redOf = (colouring: number): number => {
    dressOfPerson(POLICE_HASH, colouring, 0, 30, SCRATCH_LOOK);
    return new THREE.Color().setHex(skinOfLook(SCRATCH_LOOK)).r;
  };

  // mutation: sed -i 's/ || this.slotColouring\[slot\] !== poses.colouring\[civilian\]//' src/game/present/civilian-art.ts
  it("when the near one goes and the far one comes near, then each is in his own skin near and far, in the dummy the other had too", () => {
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(redOf(FAIR), "control: the two skins differ").toBeGreaterThan(2 * redOf(DARK));
    expect(dummySkin(), "the fair one's dummy").toBeCloseTo(redOf(FAIR), 4);
    expect(figureSkin(), "the dark one's far figure").toBeCloseTo(redOf(DARK), 4);
    [poses.x[0], poses.x[1]] = [60, 5];
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(dummySkin(), "the dark one's dummy").toBeCloseTo(redOf(DARK), 4);
    expect(figureSkin(), "the fair one's far figure").toBeCloseTo(redOf(FAIR), 4);
  });
});

describe("given the desktop tier's forty dummies and forty civilians within 20 m", () => {
  it("when they are drawn, then forty dummies are posed, more than one dummy mesh can track", () => {
    const art = new CivilianArt(NEAR_SLOTS.desktop, NEAR_SLOTS.desktop);
    const poses = posesAlongStreet(Array.from({ length: NEAR_SLOTS.desktop }, (_, civilian) => 1 + civilian * 0.5));
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    const posedByMesh = art.dummies.map((mesh) => mesh.count);
    expect(art.nearDrawn, "dummies drawn").toBe(NEAR_SLOTS.desktop);
    expect(firstMismatch(posedByMesh, [SLOTS_PER_DUMMY_MESH, NEAR_SLOTS.desktop - SLOTS_PER_DUMMY_MESH]), "slots each dummy mesh draws").toBeUndefined();
  });
});

describe("given a civilian at a stride phase of a quarter turn with a dummy", () => {
  const shinPointZ = (speed: number): number => {
    const poses = emptyPoses(1);
    poses.x[0] = 5;
    poses.stride[0] = Math.PI / 2;
    poses.speed[0] = speed;
    const art = new CivilianArt(1, 1);
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    const standingShin = PARTS[7]!.c;
    return art.dummies[0]!.partPoint(0, 7, new THREE.Vector3(standingShin[0], standingShin[1], standingShin[2]), new THREE.Vector3()).z;
  };

  it("when she walks, then her shin swings off the vertical", () => {
    expect(Math.abs(shinPointZ(1)), "shin's z while walking").toBeGreaterThan(0.1);
  });

  it("when she stands still, then her shin hangs where it stands", () => {
    expect(Math.abs(shinPointZ(0)), "shin's z while standing").toBeLessThan(0.01);
  });
});

describe("given two civilians in figure range, one walking east and one standing", () => {
  const poses = emptyPoses(2);
  poses.x[0] = 60;
  poses.yaw[0] = Math.PI / 2;
  poses.stride[0] = 1.25;
  poses.speed[0] = WALK_SPEED;
  poses.x[1] = 70;
  poses.stride[1] = 2;
  const art = new CivilianArt(0, 2);
  art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  const gait = art.figures.geometry.getAttribute("gait");

  it("when they are drawn, then the walker's figure faces +x like a dummy facing yaw 90 degrees", () => {
    const matrix = art.figures.instanceMatrix.array;
    expect(matrix[8]!, "forward axis x").toBeCloseTo(1, 5);
    expect(matrix[10]!, "forward axis z").toBeCloseTo(0, 5);
  });

  it("when they are drawn, then the walker swings at her stride and the standing one does not swing", () => {
    expect(gait.getX(0), "walker's phase").toBeCloseTo(1.25, 5);
    expect(gait.getY(0), "walker's swing").toBe(1);
    expect(gait.getY(1), "standing figure's swing").toBe(0);
  });
});

describe("given far figures walking at half, at and at three times a walk's pace, and one running past the swing's limit", () => {
  const poses = emptyPoses(3);
  for (let civilian = 0; civilian < 3; civilian++) poses.x[civilian] = 60 + civilian;
  poses.speed[0] = WALK_SPEED / 2;
  poses.speed[1] = WALK_SPEED * 3;
  poses.speed[2] = WALK_SPEED;
  const art = new CivilianArt(0, 3);
  art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  const gait = art.figures.geometry.getAttribute("gait");
  const instanceAt = (x: number): number => Array.from({ length: art.farDrawn }, (_, instance) => instance).find((instance) => figureX(art, instance) === x) ?? -1;

  it("when they are drawn, then each swings by her brain's pace over a walk's, never past 1.6", () => {
    expect(gait.getY(instanceAt(60)), "half a walk's pace").toBeCloseTo(0.5, 5);
    expect(gait.getY(instanceAt(61)), "three times the pace: the limit").toBeCloseTo(1.6, 5);
    expect(gait.getY(instanceAt(62)), "a walk's pace").toBeCloseTo(1, 5);
  });
});

describe("given a civilian in dummy range whose brain jumps a metre in one frame", () => {
  const torsoX = (art: CivilianArt): number => art.dummies[0]!.partPoint(0, 0, new THREE.Vector3(PARTS[0]!.c[0], PARTS[0]!.c[1], PARTS[0]!.c[2]), new THREE.Vector3()).x;

  it("when the second frame is drawn, then her dummy has moved only part of the way: the drawn walk closes on the brain's", () => {
    const poses = emptyPoses(1);
    poses.x[0] = 5;
    const art = new CivilianArt(1, 1);
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    const first = torsoX(art);
    poses.x[0] = 6;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(torsoX(art) - first, "metres moved of the one").toBeGreaterThan(0);
    expect(torsoX(art) - first, "metres moved of the one").toBeLessThan(0.9);
  });
});

describe("given a civilian on a stoop's door spur standing on its third tread, a foot on the step", () => {
  const STEP_3 = stoopStepRange(3);
  const stoops = new Stoops([{ x: 0, z: 0, yaw: 0, depth: 10, style: "federal", storeys: 3, variant: 0 }], [0]);
  const SHIN = 7;
  /** The stride's phase (rad) as that shin's foot is flat on the ground under her hip: 0.18 of a stride after it lands, a quarter in. */
  const FOOT_UNDER_HIP = 0.43 * 2 * Math.PI;
  const ankleOf = (stoopsOf: Stoops | null): THREE.Vector3 => {
    const poses = emptyPoses(1);
    poses.x[0] = (STEP_3.near + STEP_3.far) / 2;
    poses.z[0] = DOOR.across;
    poses.yaw[0] = Math.PI / 2;
    poses.stride[0] = FOOT_UNDER_HIP;
    poses.speed[0] = WALK_SPEED;
    poses.onSpur[0] = 1;
    const art = new CivilianArt(1, 1);
    art.stoops = stoopsOf;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
    const shin = PARTS[SHIN]!;
    return art.dummies[0]!.partPoint(0, SHIN, new THREE.Vector3(shin.c[0], shin.c[1] - shin.h[1], shin.c[2]), new THREE.Vector3());
  };

  it("when she is drawn, then her ankle stands a tread's height above the street's", () => {
    const flat = ankleOf(null);
    const planted = ankleOf(stoops);
    expect(planted.y - flat.y, "ankle's rise").toBeCloseTo(STEP_3.top, 2);
    expect(planted.x, "ankle's x").toBeCloseTo(flat.x, 2);
  });
});

describe("given a crowd of a few over the dummies, 150 and 300 scattered within 30 m of the eye on the desktop tier", () => {
  /** The smallest crowd still has figures: a few more civilians than the tier has dummies. */
  const SMALL_CROWD = NEAR_SLOTS.desktop + 10;
  const callsFor = (count: number): { calls: number; near: number; far: number } => {
    const art = new CivilianArt(NEAR_SLOTS.desktop, count);
    art.update(posesScattered(count, CROWD_RADIUS, count), 0, 0, IN_SIGHT, FRAME_SECONDS);
    return { calls: drawCalls(art.group), near: art.nearDrawn, far: art.farDrawn };
  };

  it("when each is drawn, then the draw calls are the same whatever the crowd's size", () => {
    const small = callsFor(SMALL_CROWD);
    const medium = callsFor(150);
    const large = callsFor(300);
    expect([small.near > 0, medium.near > 0, large.near > 0], "a crowd has dummies").toEqual([true, true, true]);
    expect([small.far > 0, medium.far > 0, large.far > 0], "a crowd has figures").toEqual([true, true, true]);
    expect(firstMismatch([small.calls, medium.calls, large.calls], [large.calls, large.calls, large.calls]), "draw calls at the small, 150 and 300 crowds").toBeUndefined();
    expect(large.calls, "draw calls").toBeLessThanOrEqual(6);
  });
});

describe("given a civilian walking and a guard walking the same stride at the same place", () => {
  const STRIDES = [0.7, 2.1, 4, 5.5] as const;
  const LEG_EXTREMES = [Math.PI / 2, (3 * Math.PI) / 2] as const;
  const THIGHS = [6, 8] as const;
  const REST_OFFSET = new THREE.Vector3(0.03, 0.05, 0.02);
  /** Hers is a rounder walk than the guards' (a stride's bob and counter-turn, a knee that gives): a part is no further than this (m) from where the guard's is. */
  const LIKE_A_GUARD = 0.2;
  /** Her feet stay on the ground till they roll off their toes and are carried through; the guard's swing on straight legs. They are up to this far (m) from his. */
  const FEET_LIKE_A_GUARD = 0.28;
  const FEET = [10, 11] as readonly number[];
  /** At the stride's extremes her knees are this near (m) where the guard's are, and her feet as far apart as his or up to this much (m) further. */
  const KNEES_LIKE_A_GUARD = 0.07;
  const LONGER_STEP = 0.18;

  it("when both are posed, then every body part of the civilian's dummy lies within a short way of the guard's", () => {
    const poses = emptyPoses(1);
    poses.x[0] = 4;
    poses.z[0] = -3;
    poses.yaw[0] = 1.1;
    poses.speed[0] = WALK_SPEED;
    const guards = new People(1);
    const guardMesh = guards.group.children.find((child): child is DummyMesh => child instanceof DummyMesh);
    must(guardMesh, "the guards' people hold a dummy mesh");
    const civilianPart = new THREE.Vector3();
    const guardPart = new THREE.Vector3();
    for (const stride of STRIDES) {
      poses.stride[0] = stride;
      const art = new CivilianArt(1, 1);
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      guards.stand(0, 4, 0, -3, 1.1, walkStance(stride, false, blankStance()), false);
      for (let part = 0; part < PARTS.length; part++) {
        const rest = new THREE.Vector3(...PARTS[part]!.c).add(REST_OFFSET);
        art.dummies[0]!.partPoint(0, part, rest, civilianPart);
        guardMesh.partPoint(0, part, rest, guardPart);
        expect(civilianPart.distanceTo(guardPart), `part ${part} at stride ${stride}`).toBeLessThan(FEET.includes(part) ? FEET_LIKE_A_GUARD : LIKE_A_GUARD);
      }
    }
  });

  it("when both are posed at the extremes of the stride, then the civilian's knees reach about as far forward and back as the guard's do and her feet at least as far apart", () => {
    const poses = emptyPoses(1);
    poses.speed[0] = WALK_SPEED;
    const guards = new People(1);
    const guardMesh = guards.group.children.find((child): child is DummyMesh => child instanceof DummyMesh);
    must(guardMesh, "the guards' people hold a dummy mesh");
    const civilianPart = new THREE.Vector3();
    const guardPart = new THREE.Vector3();
    for (const stride of LEG_EXTREMES) {
      poses.stride[0] = stride;
      const art = new CivilianArt(1, 1);
      art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
      guards.stand(0, 0, 0, 0, 0, walkStance(stride, false, blankStance()), false);
      for (const part of THIGHS) {
        const knee = new THREE.Vector3(...PARTS[part]!.c).add(new THREE.Vector3(0, -PARTS[part]!.h[1], 0));
        art.dummies[0]!.partPoint(0, part, knee, civilianPart);
        guardMesh.partPoint(0, part, knee, guardPart);
        expect(Math.abs(civilianPart.z - guardPart.z), `part ${part} at stride ${stride}`).toBeLessThan(KNEES_LIKE_A_GUARD);
      }
      const apart = (mesh: DummyMesh): number => {
        const [one, other] = FEET.map((part) => mesh.partPoint(0, part, new THREE.Vector3(...PARTS[part]!.c), new THREE.Vector3()).z);
        return Math.abs(one! - other!);
      };
      const further = apart(art.dummies[0]!) - apart(guardMesh);
      expect(further, `how much further apart her feet are at stride ${stride} (m)`).toBeGreaterThan(0);
      expect(further, `how much further apart her feet are at stride ${stride} (m)`).toBeLessThan(LONGER_STEP);
    }
  });
});

describe("given the street body", () => {
  const trianglesOf = (geometry: THREE.BufferGeometry): number => geometry.index!.count / 3;

  it("when it is built, then it has at most 6000 triangles", () => {
    expect(trianglesOf(streetGeometry()), "street body triangles").toBeLessThanOrEqual(STREET_TRIANGLES);
    expect(trianglesOf(streetGeometry()), "street body triangles").toBeLessThan(trianglesOf(dummyGeometry()));
  });

  it("when a suit's shirt cuffs are read on it, then they keep their proud rings: collar-white at six heights below the chest (the two suited builds' three kept rings each; the coarse loft alone keeps four)", () => {
    const street = streetGeometry();
    const position = street.getAttribute("position");
    const kinds = street.getAttribute(KINDS_ATTRIBUTE);
    const heights = new Set<number>();
    for (const vertex of street.index!.array) {
      if (kinds.getX(vertex) === ROLE.COLLAR && (kinds.getY(vertex) & SUITED) !== 0 && position.getY(vertex) < 1.2) heights.add(Math.round(position.getY(vertex) * 1e4));
    }
    expect(heights.size, "distinct heights of collar-white at a suited man's cuffs").toBeGreaterThanOrEqual(6);
  });

  it("when a suit's hip pocket flaps are looked for on the street body and on the near body, then the near body has their rings (y 0.965 and 0.93) and the street body has none: a coarse hexagon of them stands out of the jacket as two white squares at the waist", () => {
    const suitedRingsAt = (geometry: THREE.BufferGeometry, y: number): number => {
      const position = geometry.getAttribute("position");
      const kinds = geometry.getAttribute(KINDS_ATTRIBUTE);
      let found = 0;
      for (const vertex of geometry.index!.array) if ((kinds.getY(vertex) & SUITED) !== 0 && Math.round(position.getY(vertex) * 1e4) === Math.round(y * 1e4)) found++;
      return found;
    };
    for (const y of [0.965, 0.93]) {
      expect(suitedRingsAt(dummyGeometry(), y), `near body: suited vertices of a flap ring at y ${y}`).toBeGreaterThan(0);
      expect(suitedRingsAt(streetGeometry(), y), `street body: suited vertices of a flap ring at y ${y}`).toBe(0);
    }
  });

  it("when a capped garment drawn on the near body only is lofted, then the street body gets none of it, its end caps included, and the same garment drawn on both gets its caps", () => {
    const lofted = (nearOnly: boolean): Lofted => {
      const mesh: Lofted = { position: [], bones: [], roleKind: [], print: [], index: [], coarse: [] };
      loft({ ...box(0, 1, 0, [0.3, 0.1, 0.2], ROLE.SHIRT, 0, 0), nearOnly }, mesh);
      return mesh;
    };
    expect(lofted(true).index.length, "near body triangles' corners").toBeGreaterThan(0);
    expect(lofted(true).coarse.length, "street body triangles' corners").toBe(0);
    expect(lofted(false).coarse.length, "control: drawn on both, the street body has its caps").toBeGreaterThan(0);
  });

  it("when it is built, then its attributes are the full body's own objects", () => {
    const names = Object.keys(dummyGeometry().attributes);
    expect(names.length, "attributes").toBeGreaterThan(0);
    expect(firstMismatch(names.map((name) => (streetGeometry().getAttribute(name) === dummyGeometry().getAttribute(name) ? 1 : 0)), names.map(() => 1)), "shared attributes").toBeUndefined();
  });
});

describe("given a crowd of 150 scattered within 30 m of the eye, over the dummy slots", () => {
  const drawnTriangles = (art: CivilianArt): number => art.dummies.reduce((sum, mesh) => sum + mesh.count * (mesh.geometry.index!.count / 3), 0);
  const fullTriangles = dummyGeometry().index!.count / 3;

  it("when the desktop tier draws them, then twelve are full bodies and the rest street bodies", () => {
    const art = new CivilianArt(NEAR_SLOTS.desktop, 300, DETAIL_SLOTS.desktop);
    art.update(posesScattered(150, 30, 7), 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.nearDrawn, "dummies drawn").toBe(NEAR_SLOTS.desktop);
    expect(drawnTriangles(art), "drawn dummy triangles").toBeLessThanOrEqual(DETAIL_SLOTS.desktop * fullTriangles + (NEAR_SLOTS.desktop - DETAIL_SLOTS.desktop) * STREET_TRIANGLES);
  });

  it("when the phone tier draws them, then four are full bodies and the rest street bodies", () => {
    const art = new CivilianArt(NEAR_SLOTS.phone, 300, DETAIL_SLOTS.phone);
    art.update(posesScattered(150, 30, 7), 0, 0, IN_SIGHT, FRAME_SECONDS);
    expect(art.nearDrawn, "dummies drawn").toBe(NEAR_SLOTS.phone);
    expect(drawnTriangles(art), "drawn dummy triangles").toBeLessThanOrEqual(DETAIL_SLOTS.phone * fullTriangles + (NEAR_SLOTS.phone - DETAIL_SLOTS.phone) * STREET_TRIANGLES);
  });
});

describe("given twelve civilians in a storm within 6 m of the eye, on a tier with six full bodies", () => {
  // mutation: sed -i 's/^    mesh.rigid = geometry === streetGeometry;/    mesh.rigid = false;/' src/game/present/civilian-art.ts
  it("when a second of it is drawn, then the wind moves hair or coats on the full bodies and nothing on the street bodies", () => {
    const art = new CivilianArt(12, 12, 6);
    art.update(posesAlongStreet(Array.from({ length: 12 }, (_, civilian) => 1 + civilian * 0.4)), 0, 0, IN_SIGHT, FRAME_SECONDS);
    FIGURE_TIME.wind.set(12, 0);
    for (let n = 0; n < 60; n++) for (const mesh of art.dummies) mesh.jiggle(FRAME_SECONDS);
    FIGURE_TIME.wind.set(0, 0);
    /** The farthest (m) anything in any of `mesh`'s slots hangs off its upright shape. */
    const farthest = (mesh: DummyMesh): number => {
      let most = 0;
      for (let s = 0; s < mesh.count; s++) for (let site = 0; site < SITES; site++) most = Math.max(most, new THREE.Vector3().fromArray(mesh["rows"], (s * ROW_TEXELS + ORBS_AT + site) * 4).length());
      return most;
    };
    const [full, street] = [art.dummies[0]!, art.dummies[1]!];
    expect([full.count, street.count], "control: full and street bodies drawn").toEqual([6, 6]);
    expect(farthest(full), "full bodies (m)").toBeGreaterThan(0.02);
    expect(farthest(street), "street bodies (m)").toBe(0);
  });
});

describe("given one civilian walking toward the eye on a tier with one full-body slot", () => {
  const inDetail = (art: CivilianArt): boolean => art.slotOfCivilian(0) === 0;
  const walkTo = (art: CivilianArt, poses: ReturnType<typeof emptyPoses>, distance: number): void => {
    poses.x[0] = distance;
    art.update(poses, 0, 0, IN_SIGHT, FRAME_SECONDS);
  };

  it("when she walks from 20 m to 5 m, then she changes to the full body once and keeps it at 13 m", () => {
    const art = new CivilianArt(3, 1, 1);
    const poses = emptyPoses(1);
    let changes = 0;
    let before = false;
    for (let distance = 20; distance >= 5; distance -= 0.5) {
      walkTo(art, poses, distance);
      if (inDetail(art) !== before) changes++;
      before = inDetail(art);
    }
    expect(changes, "changes to the full body").toBe(1);
    expect(inDetail(art), "full body at 5 m").toBe(true);
    walkTo(art, poses, DETAIL_NEAR_M + 1);
    expect(inDetail(art), "full body at 13 m").toBe(true);
    walkTo(art, poses, DETAIL_KEEP_M + 1);
    expect(inDetail(art), "street body past the keep line").toBe(false);
  });

  it("when thirteen civilians are within 12 m of a twelve-slot tier, then twelve hold full-body slots and one a street slot", () => {
    const art = new CivilianArt(20, 13, 12);
    art.update(posesAlongStreet(Array.from({ length: 13 }, (_, civilian) => 1 + civilian * 0.5)), 0, 0, IN_SIGHT, FRAME_SECONDS);
    const slots = Array.from({ length: 13 }, (_, civilian) => art.slotOfCivilian(civilian));
    expect(slots.filter((slot) => slot >= 0 && slot < 12).length, "full-body slots held").toBe(12);
    expect(slots.filter((slot) => slot >= 12).length, "street slots held").toBe(1);
  });
});
