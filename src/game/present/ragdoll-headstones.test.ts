import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import "../kernel/rapier-node.test-util.ts";
import { FRAME_HZ } from "../kernel/constants.ts";
import { setGround } from "../world/ground.ts";
import { GRAVE_MAX, headstoneProps, headstoneStyle, stoneSpot } from "../world/openworld/graveyard.ts";
import { layOutLots } from "../world/openworld/openworld-lots.ts";
import { SECTOR } from "../world/openworld/walk-graph.ts";
import { placeProps } from "../world/placements.ts";
import { square } from "../world/track.test-util.ts";
import { parseTrack } from "../world/track-schema.ts";
import { Track } from "../world/track.ts";
import { driverLook } from "./driver-look.ts";
import { RagdollSystem } from "./engine-ragdoll.ts";
import { WALK_SPEED } from "./walker-locomotion.ts";

const FRAME = 1 / FRAME_HZ;
/** The city's graveyard, moved into the square course's infield with its gate to +x. */
const plot = { ...layOutLots().places.find((place) => place.sector === SECTOR.burial)!, x: 60, z: 60, yaw: 0 };
const GRAVE = 9;
/** At 7 m/s the ground alone stops him short of the stone; at this he slides 1.6 m past an empty spot. */
const THROWN_MPS = 11;
const stone = { x: 0, z: 0, yaw: 0 };
stoneSpot(plot, GRAVE, stone);

let sys: RagdollSystem;
let prop = -1;

beforeEach(async () => {
  const track = new Track(parseTrack(square({ props: headstoneProps({ places: [plot] }) })));
  const placed = placeProps(track);
  prop = placed.findIndex(({ style }) => style === headstoneStyle(GRAVE));
  sys = new RagdollSystem(new THREE.Scene(), () => {}, () => {});
  await sys.preload();
  setGround(track.ground());
  sys.setCourse(track, placed, null);
  expect(placed.filter(({ style }) => style !== undefined), "stones the course has room for").toHaveLength(GRAVE_MAX);
});

afterEach(() => {
  sys.dispose();
  setGround(null);
});

/** A man 1.5 m before the stone walks at it for three seconds: how far (m) past its middle he comes. */
function walksPast(): number {
  sys.startWalker(new THREE.Vector3(stone.x + 1.5, 0, stone.z), -Math.PI / 2, { cop: false, look: driverLook(1, 0) });
  for (let f = 0; f < FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
  for (let f = 0; f < 3 * FRAME_HZ; f++) {
    sys.walker.heading = -Math.PI / 2;
    sys.walker.command = WALK_SPEED;
    sys.walker.ask();
    sys.update(FRAME, [], true, false, null);
  }
  const at = new THREE.Vector3();
  sys.walkerTorso(at);
  sys.stopWalker();
  return stone.x - at.x;
}

/** A dummy thrown low at the stone from 3 m off: how far (m) past its middle he slides. */
function slidesPast(): number {
  sys.reset();
  sys["spawn"]({ car: 0, p: new THREE.Vector3(stone.x + 3, 0.6, stone.z), q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), v: new THREE.Vector3(-THROWN_MPS, 0, 0), w: new THREE.Vector3(), age: 0, cop: false, rides: true });
  for (let f = 0; f < 2 * FRAME_HZ; f++) sys.update(FRAME, [], true, false, null);
  return stone.x - sys["dolls"][0]!.bodies[0]!.translation().x;
}

describe("given the graveyard's stones among the solids of the dummies' world", () => {
  // mutation: sed -i 's/tall: 0.85, wide: 0.56 }/tall: 0.05, wide: 0.05 }/' src/game/world/openworld/graveyard.ts
  it("when a man walks at a stone and a dummy is thrown at it, then neither gets past it", () => {
    expect(walksPast(), "the man (m past its middle)").toBeLessThan(0);
    expect(slidesPast(), "the dummy (m past its middle)").toBeLessThan(0);
  });

  // mutation: sed -i 's/^    if (stands) this.absent.delete(index);/    if (stands) return;/' src/game/present/ragdoll-ground.ts
  it("when a grave has no stone yet, then both go over its spot, and once the stone is up, while somebody is near, neither does", () => {
    sys.standProp(prop, false);
    expect(walksPast(), "the man over the empty spot (m past its middle)").toBeGreaterThan(1);
    expect(slidesPast(), "the dummy over the empty spot").toBeGreaterThan(0.5);
    sys.reset();
    expect(walksPast(), "the man once everything thrown is put away").toBeGreaterThan(1);
    sys.startWalker(new THREE.Vector3(stone.x + 1.5, 0, stone.z), 0, { cop: false, look: driverLook(1, 0) });
    sys.update(FRAME, [], true, false, null);
    sys.standProp(prop, true);
    expect(walksPast(), "the man, the stone up").toBeLessThan(0);
    expect(slidesPast(), "the dummy, the stone up").toBeLessThan(0);
  });
});
