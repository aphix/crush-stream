import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { FRAME_HZ } from "../kernel/constants.ts";
import { HELD, HELD_COUNT, heldItem, isWeapon, PALM_OUT, PALM_UP } from "../world/openworld/held-items.ts";
import type { DriverLook } from "./driver-look.ts";
import { figureAs, posedOf } from "./dummy-posed.test-util.ts";
import { palmOf, poseHeld } from "./hand-grips.ts";
import { HOLDING } from "./hand-close.ts";
import { heldGeometry } from "./held-art.ts";
import { WALKER_SLOT } from "./ragdoll-pool.ts";
import { flatSystem } from "./ragdoll-throws.test-util.ts";

const HIM: DriverLook = { woman: false, shirt: 0xc0392b, pants: 0x333840, hair: 0x3a2618, hat: null, mustache: false };
const PEOPLE = { "a man": HIM, "a woman": { ...HIM, woman: true } } as const;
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
const LIPS = new THREE.Vector3(0, 1.51, 0.12);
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
  expect(poseHeld(figure.mesh, figure.slot, id, { yaw: 0, use }, thing), "it is in the hand").toBe(true);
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

    // mutation: sed -i 's/ahead: 0.03, turn: -0.6 }/ahead: 0.03, turn: -1.4 }/' src/game/present/civilian-anim-clips.ts
    it("when it is a phone, then its screen is to the ear on a call and to the eyes when it is read", () => {
      /** The cosine between the way the screen faces and the way to a spot on the head at rest, and how far (m) that is. */
      const facing = (id: number, spot: THREE.Vector3): { cosine: number; away: number } => {
        const figure = figureAs({ held: id }, false, PEOPLE[who]);
        const phone = new THREE.Matrix4();
        poseHeld(figure.mesh, figure.slot, id, { yaw: 0, use: 0 }, phone);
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
      poseHeld(figure.mesh, figure.slot, HELD.cup, { yaw: 0, use: 0.5 }, cup);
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
      poseHeld(pickMesh, WALKER_SLOT, HELD.cup, { yaw: walker.facing, use }, cup);
      gap = RIM.clone().applyMatrix4(cup).distanceTo(pickMesh.partPoint(WALKER_SLOT, HEAD, LIPS, new THREE.Vector3()));
    }
    world.dispose();
    expect(gap, "the rim from the lips once it is there (m)").toBeLessThan(0.03);
  });
});

describe("given somebody whose hand held a cup", () => {
  it("when he is posed again with nothing in it, then his fingers are as open as ever", () => {
    const loose = posedOf(figureAs({}, false, HIM)).position.slice();
    const holder = figureAs({ held: HELD.cup }, false, HIM);
    poseHeld(holder.mesh, holder.slot, HELD.cup, { yaw: 0, use: 0 }, new THREE.Matrix4());
    const after = posedOf(figureAs({}, false, HIM)).position;
    expect(after.every((at, k) => at === loose[k]), "every vertex where it was").toBe(true);
  });
});
