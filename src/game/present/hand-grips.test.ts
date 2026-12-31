import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { HELD, HELD_COUNT, heldItem, isTasted, isWeapon, PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import type { DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { BONES_ATTRIBUTE, SHAPE_PORTLY_ATTRIBUTE, SHAPE_WOMAN_ATTRIBUTE } from "./dummy-rig.ts";
import { figureAs, posedOf } from "./dummy-posed.test-util.ts";
import { standingVertices } from "./dummy-vertex.test-util.ts";
import { NO_TABLE, palmOf, poseHeld } from "./hand-grips.ts";
import { HOLDING } from "./hand-close.ts";
import { HeldArt, heldGeometry } from "./held-art.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

const HIM: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const PEOPLE = { "a man": HIM, "a woman": { ...HIM, woman: true }, "a portly man": { ...HIM, portly: true } } as const;
const CHILDREN = [3, 8, 14].flatMap((age) => [false, true].map((woman): DriverLook => ({ ...HIM, woman, age })));
const NAMES = Object.keys(HELD).filter((name) => name !== "none") as (keyof typeof HELD)[];
/** What a hand is closed round, and the phone, which lies on its heel and fingertips. */
const IN_ONE_HAND = NAMES.filter((name) => heldItem(HELD[name]).hands === 1 && !isWeapon(HELD[name]));
/** The skin of a hand is looked for this near (m) its palm, touches within this (m), and is in the thing no deeper than this (m): less than a third of a finger. */
const HAND = 0.14;
const TOUCHES = 0.004;
const DEEPEST = 0.006;
/** A weapon's grip and a load's middle are this near (m) their own shape. */
const AT_ITS_GRIP = 0.03;

/** The head's part, the lips on it at rest (m), and the near edge of a cup's lid about its middle. */
const HEAD = 1;
const LIPS = new THREE.Vector3(0, 1.556, 0.116);
const RIM = new THREE.Vector3(0, 0.067, -0.042);

const ALONG = new THREE.Vector3(0.123, 0.456, 0.881).normalize();
const _hit = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _triangle = new THREE.Triangle();

/** How far (m) `point` is from the surface of `shape`, and whether it is in it: more faces lead out than in, both ways along a line. */
function against(shape: THREE.BufferGeometry, point: THREE.Vector3): { inside: boolean; gap: number } {
  const position = shape.getAttribute("position");
  const rays = [new THREE.Ray(point, ALONG), new THREE.Ray(point, ALONG.clone().negate())];
  const out = [0, 0];
  let gap = Infinity;
  const corners = shape.index?.count ?? position.count;
  const corner = (at: number): number => shape.index?.getX(at) ?? at;
  for (let at = 0; at < corners; at += 3) {
    _triangle.setFromAttributeAndIndices(position, corner(at), corner(at + 1), corner(at + 2));
    _triangle.getNormal(_normal);
    for (const [way, ray] of rays.entries()) if (ray.intersectTriangle(_triangle.a, _triangle.b, _triangle.c, false, _hit)) out[way]! += Math.sign(_normal.dot(ray.direction));
    gap = Math.min(gap, _triangle.closestPointToPoint(point, _hit).distanceTo(point));
  }
  return { inside: out[0]! > 0 && out[1]! > 0, gap };
}

/** The drawn hand of somebody who holds thing `id` against it (m): its nearest skin outside the thing, and its deepest inside. */
function grip(id: number, look: DriverLook, use: number): { nearest: number; deepest: number } {
  const figure = figureAs({ held: id, use }, false, look);
  const thing = new THREE.Matrix4();
  expect(poseHeld(figure.mesh, figure.slot, id, { yaw: 0, use, left: 1, table: NO_TABLE, atBall: false }, thing), "it is in the hand").toBe(true);
  const { position, drawn } = posedOf(figure);
  const palm = new THREE.Vector3();
  figure.mesh.palmRest(figure.slot, palm);
  figure.mesh.partPoint(figure.slot, HOLDING, palm, palm);
  const intoThing = thing.invert();
  const skin = new THREE.Vector3();
  const found = { nearest: Infinity, deepest: 0 };
  for (let vertex = 0; vertex < drawn.length; vertex++) {
    if (drawn[vertex] === 0 || skin.fromArray(position, 3 * vertex).distanceTo(palm) > HAND) continue;
    const { inside, gap } = against(heldGeometry(id), skin.applyMatrix4(intoThing));
    if (inside) found.deepest = Math.max(found.deepest, gap);
    else found.nearest = Math.min(found.nearest, gap);
  }
  return found;
}

/** What a hand goes round: the thing's own up is the middle of its fist. */
const IN_A_FIST = IN_ONE_HAND.filter((name) => heldItem(HELD[name]).round > 0 && ["upright", "pole"].includes(heldItem(HELD[name]).carry));
/** At rest a thumb is farther ahead (m) than any finger, and a fingertip is the last of a finger (m). */
const THUMB_AHEAD = 0.06;
const FINGERTIP = 0.02;
/** A finger's thickness (m) and a little: skin on the back of a tip that lies on a thing is no farther from it. */
const A_FINGER = 0.02;

/** How far (m) from the side of round thing `id` the farthest skin of the fingertips that hold it is, and the nearest of the thumb. */
function closedRound(id: number, look: DriverLook): { tips: number; thumb: number } {
  const figure = figureAs({ held: id }, false, look);
  const thing = new THREE.Matrix4();
  poseHeld(figure.mesh, figure.slot, id, { yaw: 0, use: 0, left: 1, table: NO_TABLE, atBall: false }, thing);
  const { position } = posedOf(figure);
  const { geometry } = figure.mesh;
  const bones = geometry.getAttribute(BONES_ATTRIBUTE);
  const rest = geometry.getAttribute(look.woman ? SHAPE_WOMAN_ATTRIBUTE : look.portly === true ? SHAPE_PORTLY_ATTRIBUTE : "position");
  const hand = Array.from({ length: BODY_VERTICES }, (_, vertex) => vertex).filter((vertex) => (bones.getZ(vertex) < 0.5 ? bones.getX(vertex) : bones.getY(vertex)) === HOLDING);
  const [thumb, fingers] = [hand.filter((vertex) => rest.getZ(vertex) > THUMB_AHEAD), hand.filter((vertex) => rest.getZ(vertex) <= THUMB_AHEAD)];
  const end = Math.min(...fingers.map((vertex) => rest.getY(vertex)));
  const intoThing = thing.invert();
  const skin = new THREE.Vector3();
  const off = (vertex: number): number => {
    skin.fromArray(position, 3 * vertex).applyMatrix4(intoThing);
    return Math.hypot(skin.x, skin.z) - heldItem(id).round;
  };
  return { tips: Math.max(...fingers.filter((vertex) => rest.getY(vertex) < end + FINGERTIP).map(off)), thumb: Math.min(...thumb.map(off)) };
}

/** Where the lips of whoever wears `look` are drawn on her head at rest: the skin there, by the dummies' own vertex GLSL. */
function drawnLips(look: DriverLook): THREE.Vector3 {
  const { mesh, read } = standingVertices(look);
  const rest = mesh.geometry.getAttribute("position");
  const at = new THREE.Vector3();
  let [lips, nearest] = [0, Infinity];
  for (let vertex = 0; vertex < BODY_VERTICES; vertex++) {
    const away = at.fromBufferAttribute(rest, vertex).distanceTo(LIPS);
    if (away < nearest) [lips, nearest] = [vertex, away];
  }
  return at.fromArray(read(lips)("transformed") as number[]).clone();
}

/** Everything that is eaten or drunk. */
const TASTED = NAMES.filter((name) => isTasted(HELD[name]));
/** At a bite the lips are this near (m) the thing. */
const AT_THE_LIPS = 0.045;
/** A dining chair's seat, the table before it (m over the floor) and a plate's place ahead of the chair (m). */
const CHAIR = 0.46;
const TABLE_TOP = 0.75;
const PLATE_AHEAD = 0.51;

describe("given somebody with something to eat or drink", () => {
  // mutation: sed -i 's/ \* (SIP.elbow + short \* SIP_SHORT.elbow - channels/ * (0.5 * SIP.elbow - channels/' src/game/present/civilian-anim.ts
  it.each(TASTED)("when it is a %s and he is half way through a bite or a sip of it, then it is at his lips, at hers, and at a child's of 3, 8 and 14", (name) => {
    for (const look of [...Object.values(PEOPLE), ...CHILDREN]) {
      const figure = figureAs({ held: HELD[name], use: 0.5 }, false, look);
      figure.mesh.sizeAbout(figure.slot, 0, 0, 0);
      const thing = new THREE.Matrix4();
      poseHeld(figure.mesh, figure.slot, HELD[name], { yaw: 0, use: 0.5, left: 1, table: NO_TABLE, atBall: false }, thing);
      const lips = figure.mesh.partPoint(figure.slot, HEAD, drawnLips(look), new THREE.Vector3()).applyMatrix4(thing.invert());
      expect(against(heldGeometry(HELD[name]), lips).gap, `the lips from it at ${look.age ?? "a grown-up's age"} (m)`).toBeLessThan(AT_THE_LIPS);
    }
    // Every figure is the same slot: the next row's man has his own size again.
    const { mesh, slot } = figureAs({}, false, HIM);
    mesh.sizeAbout(slot, 0, 0, 0);
  });

  // mutation: sed -i 's/^  if (carry === "upright" \&\& holder.table !== NO_TABLE) .*//' src/game/present/hand-grips.ts
  it.each(TASTED)("when it is a %s and he sits at a table, then between bites it stands on the table within the hand's reach, not in the air", (name) => {
    const figure = figureAs({ held: HELD[name], activity: ACTIVITY.sit, clock: 5, surface: CHAIR, tableAhead: PLATE_AHEAD, tableUp: TABLE_TOP }, false, HIM);
    const thing = new THREE.Matrix4();
    poseHeld(figure.mesh, figure.slot, HELD[name], { yaw: 0, use: 0, left: 1, table: TABLE_TOP, atBall: false }, thing);
    const at = new THREE.Vector3().setFromMatrixPosition(thing);
    const palm = new THREE.Vector3();
    palmOf(figure.mesh, figure.slot, HELD[name], 0, palm);
    const foot = at.y + heldGeometry(HELD[name]).boundingBox!.min.y - TABLE_TOP;
    expect(foot > -0.001 && foot < 0.015, `its foot over the table (${foot.toFixed(3)} m)`).toBe(true);
    expect(at.z, "ahead of him, over the table (m)").toBeGreaterThan(PLATE_AHEAD - 0.16);
    expect(palm.distanceTo(at), "where the arm alone has it, from there (m)").toBeLessThan(0.06);
  });
});

describe("given a hoagie half eaten", () => {
  // mutation: sed -i 's/^const LAST_BITE = 0.35;/const LAST_BITE = 1;/' src/game/present/hand-grips.ts
  it("when it is in the hand, then it is shorter than a whole one and what is left of it is still where the lips meet it", () => {
    const top = (left: number): THREE.Box3 => {
      const figure = figureAs({ held: HELD.sandwich }, false, HIM);
      const thing = new THREE.Matrix4();
      poseHeld(figure.mesh, figure.slot, HELD.sandwich, { yaw: 0, use: 0, left, table: NO_TABLE, atBall: false }, thing);
      return heldGeometry(HELD.sandwich).boundingBox!.clone().applyMatrix4(thing);
    };
    const [whole, half] = [top(1), top(0.5)];
    expect(half.max.y - half.min.y, "its height (m)").toBeLessThan(0.75 * (whole.max.y - whole.min.y));
    expect(whole.max.y - half.max.y, "how far its top came down (m)").toBeLessThan(0.02);
  });
});

describe("given a frame with a dozen glasses, a dozen cups and a phone in people's hands", () => {
  // mutation: sed -i 's/^      mesh.visible = mesh.count > 0;/      mesh.visible = true;/' src/game/present/held-art.ts
  it("when it is drawn, then each kind that is about is one instanced mesh, however many there are of it, and nothing else is", () => {
    const art = new HeldArt();
    const about = { [HELD.glass]: 12, [HELD.cup]: 12, [HELD.screen]: 1 };
    art.begin();
    // A kind that was about a frame ago and is no more.
    art.add(HELD.fork, new THREE.Matrix4());
    art.end();
    art.begin();
    for (const [id, count] of Object.entries(about)) for (let nth = 0; nth < count; nth++) art.add(Number(id), new THREE.Matrix4());
    art.end();
    const drawn = art.group.children.filter((mesh) => mesh.visible);
    expect(drawn.every((mesh) => mesh instanceof THREE.InstancedMesh), "each an instanced mesh: a batch is a draw a thing in Firefox").toBe(true);
    expect(drawn, "meshes").toHaveLength(3);
    for (const [id, count] of Object.entries(about)) expect(art.drawn(Number(id)), `things of kind ${id}`).toBe(count);
    art.begin();
    art.end();
    expect(art.group.children.filter((mesh) => mesh.visible), "meshes with nothing held").toHaveLength(0);
    art.dispose();
  });
});

describe("given the table of what hands hold", () => {
  it("when every thing's shape is asked for, then each has one, and a weapon or a load is made about the point the hands have it by", () => {
    expect(NAMES, "things in the table").toHaveLength(HELD_COUNT - 1);
    for (const name of NAMES) {
      const shape = heldGeometry(HELD[name]);
      expect(shape.getAttribute("position").count, name).toBeGreaterThan(0);
      if (isWeapon(HELD[name])) expect(against(shape, new THREE.Vector3()).gap, `${name}: its shape from its grip (m)`).toBeLessThan(AT_ITS_GRIP);
      else expect(shape.boundingBox!.containsPoint(new THREE.Vector3()), `${name}: its grip is in it`).toBe(true);
    }
  });

  describe.each(Object.keys(PEOPLE) as (keyof typeof PEOPLE)[])("held by %s", (who) => {
    it.each(IN_ONE_HAND)("when it is a %s, then the hand's skin touches it and none of it is deep in it", (name) => {
      const { nearest, deepest } = grip(HELD[name], PEOPLE[who], 0);
      expect(nearest, "nearest skin (m)").toBeLessThan(TOUCHES);
      expect(deepest, "deepest skin (m)").toBeLessThan(DEEPEST);
    });

    it.each(IN_A_FIST)("when it is a %s, then the fingertips lie round it and the thumb comes to it, a stem's too", (name) => {
      const { tips, thumb } = closedRound(HELD[name], PEOPLE[who]);
      expect(tips, "the farthest skin of a fingertip from it (m)").toBeLessThan(A_FINGER);
      expect(thumb, "the nearest skin of the thumb (m)").toBeLessThan(0.008);
    });

    // mutation: sed -i 's/ahead: 0.03, turn: -0.6 }/ahead: 0.03, turn: -1.4 }/' src/game/present/civilian-anim-clips.ts
    it("when it is a phone, then its screen is to the ear on a call and to the eyes when it is read", () => {
      /** The cosine between the way the screen faces and the way to a spot on the head at rest, and how far (m) that is. */
      const facing = (id: number, spot: THREE.Vector3): { cosine: number; away: number } => {
        const figure = figureAs({ held: id }, false, PEOPLE[who]);
        const phone = new THREE.Matrix4();
        poseHeld(figure.mesh, figure.slot, id, { yaw: 0, use: 0, left: 1, table: NO_TABLE, atBall: false }, phone);
        const to = figure.mesh.partPoint(figure.slot, HEAD, spot, new THREE.Vector3()).sub(new THREE.Vector3().setFromMatrixPosition(phone));
        return { away: to.length(), cosine: new THREE.Vector3().setFromMatrixColumn(phone, 2).dot(to.normalize()) };
      };
      const call = facing(HELD.phone, new THREE.Vector3(0, 1.6, 0));
      expect(call.cosine, "on a call: its screen toward the head").toBeGreaterThan(0.85);
      expect(call.away, "from the head's middle (m)").toBeLessThan(0.2);
      expect(facing(HELD.screen, new THREE.Vector3(0, 1.6, 0.1)).cosine, "read: its screen toward the eyes").toBeGreaterThan(0.7);
    });

    it("when it is a cup at the lips, then the rim is within 4 cm of them, though a woman's arm is shorter than the rig's", () => {
      const figure = figureAs({ held: HELD.cup, use: 0.5 }, false, PEOPLE[who]);
      const cup = new THREE.Matrix4();
      poseHeld(figure.mesh, figure.slot, HELD.cup, { yaw: 0, use: 0.5, left: 1, table: NO_TABLE, atBall: false }, cup);
      const lips = figure.mesh.partPoint(figure.slot, HEAD, LIPS, new THREE.Vector3());
      expect(RIM.clone().applyMatrix4(cup).distanceTo(lips), "the rim from the lips (m)").toBeLessThan(0.04);
    });
  });

  it("when a load is held, then its middle is between the two palms and no farther from either than its own half width and a hand's breadth", () => {
    for (const id of [HELD.litterBin, HELD.newsBox]) {
      const figure = figureAs({ held: id }, false, HIM);
      const middle = new THREE.Vector3();
      expect(palmOf(figure.mesh, figure.slot, id, 0, middle)).toBe(true);
      const palms = ([[HOLDING, PALM_OUT], [3, -PALM_OUT]] as const).map(([part, out]) => figure.mesh.partPoint(figure.slot, part, new THREE.Vector3(out, PALM_UP, 0), new THREE.Vector3()));
      const box = heldGeometry(id).boundingBox!;
      for (const palm of palms) expect(Math.abs(palm.x - middle.x) - box.max.x, `${heldItem(id).name}: a palm from its side (m)`).toBeLessThan(0.08);
      expect(middle.x, "between them (m)").toBeCloseTo((palms[0]!.x + palms[1]!.x) / 2, 6);
    }
  });
});

describe("given people on foot in the dummies' world, each with a cup", () => {
  it.each(Object.keys(PEOPLE) as (keyof typeof PEOPLE)[])("when %s sips, then the rim comes within 3 cm of the lips", async (who) => {
    const world = await flatSystem();
    world.startWalker(new THREE.Vector3(), 0, { cop: false, look: PEOPLE[who] });
    const { walker, pickMesh } = world;
    const cup = new THREE.Matrix4();
    let gap = Infinity;
    for (let frame = 0; frame < 3 * FRAME_HZ; frame++) {
      const use = frame < FRAME_HZ ? 0 : Math.min(0.5, (frame - FRAME_HZ) / FRAME_HZ);
      walker.holds(HELD.cup, use);
      world.update(1 / FRAME_HZ, [], true, true, null);
      poseHeld(pickMesh, WALKER_SLOT, HELD.cup, { yaw: walker.facing, use, left: 1, table: NO_TABLE, atBall: false }, cup);
      gap = RIM.clone().applyMatrix4(cup).distanceTo(pickMesh.partPoint(WALKER_SLOT, HEAD, LIPS, new THREE.Vector3()));
    }
    world.dispose();
    expect(gap, "the rim from the lips once it is there (m)").toBeLessThan(0.03);
  });
});

describe("given a man on foot in the dummies' world with a drink", () => {
  it.each(["bottle", "glass", "cocktail", "tumbler"] as const)("when it is a %s and he sips, then it comes within 4 cm of his lips, though a stem is held farther down the hand", async (name) => {
    const world = await flatSystem();
    world.startWalker(new THREE.Vector3(), 0, { cop: false, look: HIM });
    const { walker, pickMesh } = world;
    const id = HELD[name];
    for (let frame = 0; frame < 3 * FRAME_HZ; frame++) {
      walker.holds(id, frame < FRAME_HZ ? 0 : Math.min(0.5, (frame - FRAME_HZ) / FRAME_HZ));
      world.update(1 / FRAME_HZ, [], true, true, null);
    }
    const drink = new THREE.Matrix4();
    poseHeld(pickMesh, WALKER_SLOT, id, { yaw: walker.facing, use: 0.5, left: 1, table: NO_TABLE, atBall: false }, drink);
    const lips = pickMesh.partPoint(WALKER_SLOT, HEAD, LIPS, new THREE.Vector3()).applyMatrix4(drink.invert());
    world.dispose();
    expect(against(heldGeometry(id), lips).gap, "it from the lips (m)").toBeLessThan(0.04);
  });
});

describe("given somebody whose hand held a cup", () => {
  it("when he is posed again with nothing in it, then his fingers are as open as ever", () => {
    const loose = posedOf(figureAs({}, false, HIM)).position.slice();
    const holder = figureAs({ held: HELD.cup }, false, HIM);
    poseHeld(holder.mesh, holder.slot, HELD.cup, { yaw: 0, use: 0, left: 1, table: NO_TABLE, atBall: false }, new THREE.Matrix4());
    const after = posedOf(figureAs({}, false, HIM)).position;
    expect(after.every((at, k) => at === loose[k]), "every vertex where it was").toBe(true);
  });
});
