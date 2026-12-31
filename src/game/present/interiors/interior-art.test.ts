import { createHash } from "node:crypto";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { detCos, detSin } from "../../kernel/physics-core.js";
import { createCrowdPoses, type CrowdPoses } from "../../ai/civilians/crowd-poses.ts";
import { SPECIES } from "../../ai/civilians/civilian-constants.ts";
import { LOOK } from "../../ai/civilians/civilian-crowd-constants.ts";
import { FRAME_HZ } from "../../kernel/constants.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { interiorSolids, planInterior, vestibuleSolids, type InteriorSolid } from "../../world/openworld/interior-plan.ts";
import { drawnHalf } from "../../world/openworld/openworld-facade-solids.ts";
import { FACADE_BACK_AT, FACADE_GLOW, FACADE_DARK_AT, FACADE_DARK_MAX, FACADE_OPEN_AT, FACADE_OPEN_MAX, FACADE_OPEN_SLOT_FLOATS } from "../facades.ts";
import { HIDE_GRACE, SIGHT_ID_CAPACITY, SightField, type SightPlayer } from "../openworld-sight.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";
import { BAKE_CORNERS_PER_FRAME, CLOSED_GLOW, DOOR_SWING_SECONDS, FIRST_ENVELOPE_CORNERS, INTERIOR_FAR, INTERIOR_LINGER, INTERIOR_NEAR, OPEN_FADE_SECONDS, PIECES_STEP_CORNERS, SHELL_FAR, SHELL_NEAR, SHOPFRONT_ROOMS } from "./interior-constants.ts";
import { InteriorSet } from "./interior-art.ts";
import type { DoorOpeners } from "./interior-doors.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { screensOf } from "./room-screens.ts";
import { TV_AT, TV_LIGHTS } from "../screens/tv-light.ts";
import { detailSteps } from "./interior-build.ts";

const map = buildOpenWorldMap(layOutLots());
const coffee = map.places.find((place) => place.interior === "coffee" && place.doorNode >= 0)!;
/** The map with the one coffee shop: nothing else comes into range as the eye walks about. */
const lone = { ...map, places: [coffee] };
/** A home, and the map with it alone: its rooms follow its doors, not its front. */
const house = map.places.find((place) => place.interior === "rowhome" && place.doorNode >= 0)!;
const loneHouse = { ...map, places: [house] };
/** A home with a back door. */
const backed = map.places.find((place) => place.backDoor === true && place.doorNode >= 0)!;
const FRAME = 1 / FRAME_HZ;
/** Frames enough for the budgeted builds to cover the whole map (seventeen houses, the most a row builds, at about seven frames each), for a door to swing, and for the hide grace to pass. */
const SETTLE_FRAMES = 200;
/** The most steps of a furnishing's pieces a frame's work may cover, `BAKE_CORNERS_PER_FRAME` at `PIECES_STEP_CORNERS` a step: a number of its own, so neither constant can move it unseen. */
const STEPS_A_FRAME = 5;
const SWING_FRAMES = Math.ceil(DOOR_SWING_SECONDS * FRAME_HZ) + 2;
const GRACE_FRAMES = Math.round(HIDE_GRACE * FRAME_HZ);
/** Frames for a building's windows to open, or to shut before its rooms are dropped. */
const FADE_FRAMES = Math.ceil(OPEN_FADE_SECONDS * FRAME_HZ) + 2;
/** Where the eye is out of every interior's range. */
const AWAY = 4 * SHELL_FAR;
const NOTHING_BUILT = JSON.stringify({ shells: 0, details: 0, vertices: 0, drawCalls: 0 });
const built = (set: InteriorSet): string => JSON.stringify(set.stats());
/** A field with no eye: everything is seen, so only distance and the doors stream. */
const blind = () => new SightField([], SIGHT_ID_CAPACITY);

/** The point `out` m out of a place's door (the coffee shop's, or another's; negative: in through it). */
const fromDoor = (out: number, place: Place = coffee): { x: number; z: number } => ({ x: place.doorX + detCos(place.yaw) * out, z: place.doorZ - detSin(place.yaw) * out });
/** The point `out` m out of a house's back wall, on its back door's line. */
const fromBack = (out: number, place: Place = backed): { x: number; z: number } => ({ x: place.x - detCos(place.yaw) * (drawnHalf(place.depth) + out), z: place.z + detSin(place.yaw) * (drawnHalf(place.depth) + out) });
/** A civilian standing just out of the door opens it; one who has gone is hidden. */
const AT_DOOR = 0.5;
const STREET_EYE = 30;
/** The player's walker on the sidewalk, inside the vestibule's reach but outside the door's. */
const SIDEWALK = 2.5;

/** Openers whose crowd is `civilians` people, hidden until `standAtDoor`, and no walker. */
type Civilians = DoorOpeners & { poses: CrowdPoses };
/** The one place of the lone map is shut. */
const SHUT = new Uint8Array([1]);
const OPEN = new Uint8Array([0]);

function openers(civilians = 1): Civilians {
  const poses = createCrowdPoses(civilians);
  poses.shown.fill(0);
  return { poses, walker: null, others: [], closed: null };
}

/** Civilian `who` stands just out of a place's door. */
function standAtDoor(crowd: Civilians, place: Place = coffee, who = 0): void {
  const at = fromDoor(AT_DOOR, place);
  crowd.poses.x[who] = at.x;
  crowd.poses.z[who] = at.z;
  crowd.poses.shown[who] = 1;
}

/** A player's eye `out` m from a place's door (its street door's, or its back door's: `from`), looking at it (or straight away from it, `look(true)`), the sight field, the players inside it (read each frame) and a clock. */
function scene(set: InteriorSet, out: number, who: DoorOpeners, players: SightPlayer[] = [], lookAway = false, place: Place = coffee, from = fromDoor) {
  const eye = from(out, place);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  camera.position.set(eye.x, 1.7, eye.z);
  const look = (away: boolean): void => {
    const target = away ? from(out + 10, place) : from(0, place);
    camera.lookAt(target.x, 1.7, target.z);
  };
  look(lookAway);
  const sight = new SightField([], SIGHT_ID_CAPACITY);
  const frames = (count: number): void => {
    for (let frame = 0; frame < count; frame++) {
      sight.now += FRAME;
      sight.update([camera], players);
      set.update(eye.x, eye.z, FRAME, sight, who);
    }
  };
  return { frames, look };
}

/** How far open the facade's list holds a place's building (0 painted to 1 seen through), or undefined when it is not among those the facade shader shows its windows through. */
function openAmount(place: Place): number | undefined {
  const slots = FACADE_OPEN_AT.value;
  for (let slot = 0; slot < FACADE_OPEN_MAX; slot++) {
    const at = FACADE_OPEN_SLOT_FLOATS * slot;
    if (Math.abs(slots[at]! - place.x) < 1e-3 && Math.abs(slots[at + 1]! - place.z) < 1e-3) return slots[at + 2]!;
  }
  return undefined;
}

const listed = (place: Place): boolean => openAmount(place) !== undefined;

/** Which of `copies` are listed, nearest first, as a string of 1 (listed) and 0. */
const listedNearestFirst = (placed: readonly Place[]): string => placed.slice().reverse().map((place) => (listed(place) ? "1" : "0")).join("");

/** How much further in from its door each copy of a place stands than the last (m): a few steps keep them all within the furnished range of an eye out in front. */
const COPY_STEP = 0.2;
/** `count` copies of a place, each further from an eye out in front of its door than the one before, the farthest first: the order the set reads them in. */
function copies(place: Place, count: number): Place[] {
  const shifted = (copy: number): Place => {
    const x = -detCos(place.yaw) * COPY_STEP * copy;
    const z = detSin(place.yaw) * COPY_STEP * copy;
    return { ...place, x: place.x + x, z: place.z + z, doorX: place.doorX + x, doorZ: place.doorZ + z };
  };
  return Array.from({ length: count }, (_, copy) => shifted(copy)).reverse();
}

function settle(set: InteriorSet, x: number, z: number, who: DoorOpeners, count = SETTLE_FRAMES): void {
  const sight = blind();
  for (let frame = 0; frame < count; frame++) set.update(x, z, FRAME, sight, who);
}

function listen(set: InteriorSet): InteriorSolid[][] {
  const heard: InteriorSolid[][] = [];
  set.onSolids((solids) => heard.push([...solids]));
  return heard;
}

const last = (heard: InteriorSolid[][]): number => heard[heard.length - 1]?.length ?? 0;
const digest = (floats: Float32Array): string => createHash("sha1").update(Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength)).digest("hex");

describe("given the interiors of the open world's map, the police station's cells among them", () => {
  const station = map.places.find((place) => place.cells !== undefined)!;

  // mutation: sed -i 's/ === true \&\& this.holdsStation()) solidsChanged = true;/ === true) solidsChanged = true;/' src/game/present/interiors/interior-art.ts
  it("when a cell's door opens and shuts, then the physics hears of it with the eye in the station, and of nothing with the eye blocks away", () => {
    const set = new InteriorSet(map);
    const heard = listen(set);
    const who = openers();
    who.cells = new Uint8Array(station.cells!.length);
    /** The hand-overs while the first cell's door opens and shuts again, the eye at (x, z). */
    const handedOver = (x: number, z: number): number => {
      settle(set, x, z, who);
      const before = heard.length;
      who.cells![0] = 1;
      settle(set, x, z, who);
      who.cells![0] = 0;
      settle(set, x, z, who);
      return heard.length - before;
    };
    expect(Math.hypot(coffee.doorX - station.doorX, coffee.doorZ - station.doorZ), "control: the coffee shop is blocks away (m)").toBeGreaterThan(60);
    expect(handedOver(coffee.doorX, coffee.doorZ), "with the eye at the coffee shop").toBe(0);
    expect(handedOver(station.doorX, station.doorZ), "with the eye at the station").toBe(2);
    set.dispose();
  });
});

describe("given the interiors of the open world's map, a coffee shop's door held open", () => {
  it("when the eye comes to the door, then the shop is furnished and the whole set is drawn in four draws at most (envelope, furniture, lamps, glass)", () => {
    const set = new InteriorSet(map);
    const who = openers();
    expect(built(set), "before any eye").toBe(NOTHING_BUILT);
    standAtDoor(who);
    settle(set, coffee.doorX, coffee.doorZ, who);
    const near = set.stats();
    expect(near.details, "furnished interiors near the door").toBeGreaterThanOrEqual(1);
    expect(near.shells, "envelopes near the door").toBeGreaterThanOrEqual(near.details);
    expect(near.drawCalls, "draw calls").toBeLessThanOrEqual(4);
    set.dispose();
  });

  it("when the eye goes past the far radius for the linger, then the furniture is dropped, then the envelope; a return before the linger keeps them", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    standAtDoor(who);
    const sight = blind();
    settle(set, coffee.doorX, coffee.doorZ, who);
    expect(set.stats().details, "furnished at the door").toBe(1);
    set.update(coffee.doorX + INTERIOR_FAR + 5, coffee.doorZ, INTERIOR_LINGER / 2, sight, who);
    set.update(coffee.doorX, coffee.doorZ, FRAME, sight, who);
    expect(set.stats().details, "after a short walk out and back").toBe(1);
    set.update(coffee.doorX + INTERIOR_FAR + 5, coffee.doorZ, INTERIOR_LINGER + FRAME, sight, who);
    set.update(coffee.doorX + INTERIOR_FAR + 5, coffee.doorZ, FRAME, sight, who);
    expect(set.stats().details, "furnished past the far radius").toBe(0);
    expect(set.stats().shells, "envelope while still inside its radius").toBe(1);
    set.update(coffee.doorX + AWAY, coffee.doorZ, FRAME, sight, who);
    set.update(coffee.doorX + AWAY, coffee.doorZ, INTERIOR_LINGER + FRAME, sight, who);
    expect(built(set), "far from everything").toBe(NOTHING_BUILT);
    set.dispose();
  });

  it("when no civilian is at a home's door but a foot cop or a medic stands there, then the door opens and the rooms behind it are built", () => {
    const set = new InteriorSet(loneHouse);
    const who = openers();
    const cop = openers();
    who.others.push(cop.poses);
    settle(set, house.doorX, house.doorZ, who);
    expect(built(set), "nobody at the door").toBe(NOTHING_BUILT);
    standAtDoor(cop, house);
    settle(set, house.doorX, house.doorZ, who);
    expect(set.stats().details, "furnished once the cop opens the door").toBe(1);
    set.dispose();
  });

  it("when the radii are read, then furniture is nearer than it is dropped, and envelopes reach further than furniture", () => {
    expect(INTERIOR_NEAR).toBeLessThan(INTERIOR_FAR);
    expect(SHELL_NEAR).toBeLessThan(SHELL_FAR);
    expect(INTERIOR_FAR).toBeLessThan(SHELL_NEAR);
  });

  it("when the eye is at the built shop and then leaves it, then the physics is handed its solids, then an empty list", () => {
    const set = new InteriorSet(lone);
    const heard = listen(set);
    const who = openers();
    standAtDoor(who);
    settle(set, coffee.doorX, coffee.doorZ, who);
    expect(last(heard), "solids of the coffee shop at its door").toBeGreaterThan(30);
    set.update(coffee.doorX + AWAY, coffee.doorZ, FRAME, blind(), who);
    expect(last(heard), "solids once the eye has left").toBe(0);
    set.dispose();
  });
});

describe("given a house with its door shut and the player's walker on the sidewalk before it", () => {
  it("when the eye looks at the shut door, then no room is built and the physics holds the vestibule behind the door alone", () => {
    const set = new InteriorSet(loneHouse);
    const heard = listen(set);
    const who = openers();
    const walker = fromDoor(SIDEWALK, house);
    who.walker = walker;
    scene(set, SIDEWALK, who, [{ group: { position: walker } }], false, house).frames(SETTLE_FRAMES);
    expect(set.openDoors(), "doors open").toBe(0);
    expect(built(set), "rooms built").toBe(NOTHING_BUILT);
    expect(last(heard), "solids held").toBe(vestibuleSolids(house).length);
    set.dispose();
  });

  it("when a hooked body stands in the house with the eye far out of range, then the physics holds the house's solids (its floors), and lets them go when the body is gone", () => {
    const set = new InteriorSet(loneHouse);
    const heard = listen(set);
    const who = openers();
    const farX = house.doorX + AWAY;
    settle(set, farX, house.doorZ, who, 2);
    expect(last(heard), "control: no solids held for an eye this far").toBe(0);
    who.pinned = { count: 1, x: Float32Array.of(house.x), z: Float32Array.of(house.z) };
    settle(set, farX, house.doorZ, who, 2);
    expect(last(heard), "solids held for the body in it").toBe(interiorSolids(house, planInterior(house)).length);
    who.pinned.count = 0;
    settle(set, farX, house.doorZ, who, 2);
    expect(last(heard), "solids let go").toBe(0);
    set.dispose();
  });

  it("when the floor is asked for at a spot in the house before any update, then the physics has the house's solids at once, and none for a spot outside it", () => {
    const set = new InteriorSet(loneHouse);
    const heard = listen(set);
    const who = openers();
    settle(set, house.doorX + AWAY, house.doorZ, who, 2);
    set.holdFloorAt(house.x + 500, house.z);
    expect(last(heard), "a spot outside any house holds nothing").toBe(0);
    set.holdFloorAt(house.x, house.z);
    expect(last(heard), "solids handed over before the next update").toBe(interiorSolids(house, planInterior(house)).length);
    set.dispose();
  });
});

describe("given a house with a back door and the player in its yard", () => {
  /** The player `out` m behind the house, his eye behind him looking at the door. */
  function yard(out: number) {
    const set = new InteriorSet({ ...map, places: [backed] });
    const heard = listen(set);
    const walker = fromBack(out, backed);
    const who: DoorOpeners = { ...openers(), walker };
    const { frames } = scene(set, SIDEWALK + 2, who, [{ group: { position: walker } }], false, backed, fromBack);
    return { set, heard, walker, frames };
  }
  /** Whether the facade leaves the wall out of the house's back doorway. */
  const isCut = (): boolean => FACADE_BACK_AT.value[0] === Math.fround(backed.x) && FACADE_BACK_AT.value[1] === Math.fround(backed.z);

  // mutation: sed -i 's/^      if (hypot2(walker.x - leaf.x, walker.z - leaf.z) <= VESTIBULE_REACH)/      if (leaf.face === DOOR_FACE.street \&\& hypot2(walker.x - leaf.x, walker.z - leaf.z) <= VESTIBULE_REACH)/' src/game/present/interiors/interior-art.ts
  it("when he comes to the foot of its steps, then the door is shut in a whole wall, no room is built, and the physics has the floor behind the door for him", () => {
    const { set, heard, frames } = yard(SIDEWALK);
    frames(SETTLE_FRAMES);
    expect(set.openDoors(), "doors open").toBe(0);
    expect(isCut(), "the wall left out").toBe(false);
    expect(built(set), "rooms built").toBe(NOTHING_BUILT);
    expect(last(heard), "solids held").toBe(vestibuleSolids(backed).length);
    set.dispose();
  });

  // mutation: sed -i 's/leaf.face === DOOR_FACE.street ? FACE.front : FACE.back/FACE.front/' src/game/present/interiors/interior-art.ts
  it("when he stands at it, then it opens and the rooms he looks into are built", () => {
    const { set, frames } = yard(AT_DOOR);
    frames(SETTLE_FRAMES);
    expect(set.openDoors(), "doors open").toBe(1);
    expect(set.stats().details, "furnished, seen from the yard").toBe(1);
    set.dispose();
  });

  // mutation: sed -i '/^    this.showOpenBacks();/d' src/game/present/interiors/interior-art.ts
  it("when it is open, then the facade leaves the wall out of the doorway, and once he has gone and it is shut the wall is whole", () => {
    const { set, walker, frames } = yard(AT_DOOR);
    frames(2);
    expect(isCut(), "from the first of its swing").toBe(true);
    Object.assign(walker, fromBack(8, backed));
    frames(SWING_FRAMES);
    expect(set.openDoors(), "control: it is shut").toBe(0);
    expect(isCut(), "shut").toBe(false);
    set.dispose();
  });
});

describe("given a civilian opening a house's door", () => {
  it("when no player's eye sees the doorway (one in range looking away, or every eye out of range), then the door swings but nothing is built", () => {
    const away = new InteriorSet(loneHouse);
    const who = openers();
    standAtDoor(who, house);
    scene(away, STREET_EYE, who, [], true, house).frames(SETTLE_FRAMES);
    expect(away.openDoors(), "the door swung").toBe(1);
    expect(built(away), "built for an eye looking away").toBe(NOTHING_BUILT);
    away.dispose();
    const far = new InteriorSet(loneHouse);
    scene(far, SHELL_FAR + 10, who, [], false, house).frames(SETTLE_FRAMES);
    expect(built(far), "built for an eye out of range").toBe(NOTHING_BUILT);
    far.dispose();
  });

  it("when a player's eye in range sees the open doorway, then the house is built; once the civilian has gone and the door is shut, it is released after the hide grace, its seats untouched", () => {
    const set = new InteriorSet(loneHouse);
    const who = openers();
    const seats = digest(house.seats!);
    const { frames } = scene(set, STREET_EYE, who, [], false, house);
    standAtDoor(who, house);
    frames(SWING_FRAMES + 2);
    expect(set.stats().details, "furnished through the open door").toBe(1);
    who.poses.shown[0] = 0;
    frames(SWING_FRAMES + GRACE_FRAMES - 20);
    expect(set.stats().details, "kept inside the grace").toBe(1);
    frames(40 + FADE_FRAMES);
    expect(built(set), "released once shut for the grace").toBe(NOTHING_BUILT);
    expect(digest(house.seats!), "the seats a sitter is placed at").toBe(seats);
    set.dispose();
  });
});

describe("given a coffee shop with its door shut", () => {
  it("when a player's eye in range sees its street front, then the room is furnished and listed for its windows with no door open; once the eye looks away it is released after the hide grace, its seats and counter untouched", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    const seats = digest(coffee.seats!);
    const counter = digest(coffee.counter!);
    const view = scene(set, STREET_EYE, who);
    view.frames(SETTLE_FRAMES);
    expect(set.openDoors(), "doors open").toBe(0);
    expect(set.stats().details, "furnished from the street").toBe(1);
    expect(listed(coffee), "its windows are seen through").toBe(true);
    view.look(true);
    view.frames(GRACE_FRAMES - 20);
    expect(set.stats().details, "kept inside the grace").toBe(1);
    view.frames(40 + FADE_FRAMES);
    expect(built(set), "released once out of view for the grace").toBe(NOTHING_BUILT);
    expect(listed(coffee), "listed once released").toBe(false);
    expect(digest(coffee.seats!), "the seats a sitter is placed at").toBe(seats);
    expect(digest(coffee.counter!), "the counter spots").toBe(counter);
    set.dispose();
  });

  it("when a dog rests at its door while the eye sees its built room, then the door stays shut; a person standing there opens it", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    who.poses.look[0] = (SPECIES.dog << LOOK.speciesShift) >>> 0;
    standAtDoor(who);
    const view = scene(set, STREET_EYE, who);
    view.frames(SETTLE_FRAMES);
    expect(set.stats().details, "the room is built").toBe(1);
    expect(set.openDoors(), "doors open with a dog at it").toBe(0);
    who.poses.look[0] = 0;
    view.frames(SWING_FRAMES);
    expect(set.openDoors(), "doors open with a person at it").toBe(1);
    set.dispose();
  });

  it("when the eye looking at its front is past the furnished range, then nothing is built", () => {
    const set = new InteriorSet(lone);
    scene(set, INTERIOR_NEAR + 5, openers()).frames(SETTLE_FRAMES);
    expect(built(set), "built for an eye past the near radius").toBe(NOTHING_BUILT);
    set.dispose();
  });

  it("when more businesses are in view than the facade's list keeps for them, then the nearest few are furnished and listed and the rest stay painted", () => {
    const shops = copies(coffee, FACADE_OPEN_MAX + 4);
    const set = new InteriorSet({ ...map, places: shops });
    scene(set, STREET_EYE, openers()).frames(SETTLE_FRAMES);
    expect(set.stats().details, "furnished, with slots left for the homes").toBeLessThan(FACADE_OPEN_MAX);
    expect(set.stats().details, "furnished").toBe(SHOPFRONT_ROOMS);
    expect(set.stats().shells, "enveloped").toBe(SHOPFRONT_ROOMS);
    expect(listedNearestFirst(shops), "which of them, nearest first, are listed").toBe("1".repeat(SHOPFRONT_ROOMS) + "0".repeat(shops.length - SHOPFRONT_ROOMS));
    set.dispose();
  });
});

describe("given more houses built by their doors than the facade's list holds", () => {
  it("when each has a civilian at its door and an eye in range, then the list holds the nearest of them", () => {
    const houses = copies(house, FACADE_OPEN_MAX + 1);
    const set = new InteriorSet({ ...map, places: houses });
    const who = openers(houses.length);
    const nearest = houses.slice().reverse();
    for (let rank = 0; rank < nearest.length; rank++) standAtDoor(who, nearest[rank]!, rank);
    scene(set, STREET_EYE, who, [], false, house).frames(SETTLE_FRAMES);
    expect(set.stats().details, "every house is furnished").toBe(houses.length);
    expect(listedNearestFirst(houses), "which of them, nearest first, are listed").toBe("1".repeat(FACADE_OPEN_MAX) + "0");
    set.dispose();
  });
});

describe("given the player in or at a coffee shop with no eye on its doorway", () => {
  it("when he stands inside with every door shut, then the interior is kept however long", () => {
    const set = new InteriorSet(lone);
    const inside = { x: coffee.x, z: coffee.z };
    const who = openers();
    who.walker = inside;
    scene(set, STREET_EYE, who, [{ group: { position: inside } }], true).frames(2 * GRACE_FRAMES);
    expect(set.openDoors(), "doors open").toBe(0);
    expect(set.stats().details, "furnished with the player inside").toBe(1);
    set.dispose();
  });

  it("when he stands in the open doorway facing the street, then the vestibule's floor stays under him past the grace", () => {
    const set = new InteriorSet(lone);
    const heard = listen(set);
    const walker = fromDoor(AT_DOOR);
    const who = openers();
    who.walker = walker;
    scene(set, AT_DOOR, who, [{ group: { position: walker } }], true).frames(2 * GRACE_FRAMES);
    expect(set.openDoors(), "his door is open").toBe(1);
    expect(last(heard), "solids under him").toBeGreaterThanOrEqual(vestibuleSolids(coffee).length);
    set.dispose();
  });
});

describe("given a coffee shop whose room is wanted and not yet built", () => {
  it("when the frames pass, then each lights one bounded share of it, and nothing of a part is drawn until that part is whole", () => {
    const set = new InteriorSet(lone);
    const baker = set["baker"];
    const shares: number[] = [];
    const step = baker.step.bind(baker);
    baker.step = (corners) => {
      shares.push(corners);
      return step(corners);
    };
    let frames = 0;
    while (set.stats().details === 0 && frames < SETTLE_FRAMES) {
      const { vertices: drawn, shells } = set.stats();
      const before = shares.length;
      settle(set, coffee.doorX, coffee.doorZ, openers(), 1);
      frames++;
      expect(shares.length - before, `frame ${frames}: shares of light`).toBeLessThanOrEqual(1);
      expect(set["left"], `frame ${frames}: work left of the frame's`).toBeGreaterThanOrEqual(0);
      if (set.stats().shells === shells && set.stats().details === 0) expect(set.stats().vertices, `frame ${frames}: vertices drawn with no part finished`).toBe(drawn);
    }
    expect(set.stats().details, "furnished").toBe(1);
    // An envelope and a furnishing of 18,000 corners and more, at 5,000 corners' worth of work a frame: eight or nine.
    expect(frames, "frames it took").toBeGreaterThan(6);
    expect(frames, "frames it took").toBeLessThanOrEqual(9);
    expect(Math.max(...shares), "corners in the largest share").toBe(BAKE_CORNERS_PER_FRAME);
    expect(shares[0], "corners left to light beside its plan's first envelope").toBe(BAKE_CORNERS_PER_FRAME - FIRST_ENVELOPE_CORNERS);
    set.dispose();
  });

  it("when its furnishing's pieces are made, then no frame makes more than five steps of them", () => {
    const set = new InteriorSet(lone);
    let steps = 0;
    const begin = set["begin"].bind(set);
    set["begin"] = (entry, detail) => {
      const work = begin(entry, detail);
      const { making } = work;
      if (making !== null) {
        const next = making.next.bind(making);
        making.next = () => {
          steps++;
          return next();
        };
      }
      return work;
    };
    const made: number[] = [];
    while (set.stats().details === 0 && made.length < SETTLE_FRAMES) {
      const before = steps;
      settle(set, coffee.doorX, coffee.doorZ, openers(), 1);
      made.push(steps - before);
    }
    expect(set.stats().details, "control: furnished").toBe(1);
    expect(steps, "control: steps in all, more than a frame's").toBeGreaterThan(STEPS_A_FRAME);
    expect(Math.max(...made), `the most steps in one frame, of ${made.join(", ")}`).toBeLessThanOrEqual(STEPS_A_FRAME);
    set.dispose();
  });

  it("when the frame that furnishes it has less work left than the envelope of a shop of another plan behind it takes, then that envelope is begun in a later frame", () => {
    const [behind, front] = copies(coffee, 2);
    const set = new InteriorSet({ ...map, places: [{ ...behind!, storeys: coffee.storeys - 1 }, front!] });
    for (let frame = 0; set.stats().details === 0 && frame < SETTLE_FRAMES; frame++) settle(set, front!.doorX, front!.doorZ, openers(), 1);
    expect(set["work"] !== null, "the second's envelope begun in the frame that furnished the first").toBe(false);
    expect(set["left"], "control: work left of that frame's, enough for a step of pieces").toBeGreaterThanOrEqual(PIECES_STEP_CORNERS);
    expect(set["left"], "control: and too little for the envelope").toBeLessThan(FIRST_ENVELOPE_CORNERS);
    settle(set, front!.doorX, front!.doorZ, openers());
    expect(set.stats().details, "both furnished").toBe(2);
    set.dispose();
  });

  it("when shops farther off come first in the map, then the nearest is furnished first", () => {
    const placed = copies(coffee, 3);
    const set = new InteriorSet({ ...map, places: placed });
    const nearest = placed[placed.length - 1]!;
    for (let frame = 0; set.stats().details === 0 && frame < SETTLE_FRAMES; frame++) settle(set, nearest.doorX, nearest.doorZ, openers(), 1);
    const furnished = set["entries"].filter((entry) => entry.detailBuilt).map((entry) => placed.length - 1 - placed.indexOf(entry.place));
    expect(furnished, "the furnished, by how many shops are nearer").toEqual([0]);
    set.dispose();
  });

  it("when the player's walker stands in his house with shops ahead of it in the map and one of them under way, then the house is whole the next frame, its solids with it", () => {
    // Shops out in front of the house: within the furnished range of an eye at its door, past the 25 m their solids are held in.
    const shops = [34, 28].map((out): Place => {
      const door = fromDoor(out, house);
      return { ...coffee, x: door.x + coffee.x - coffee.doorX, z: door.z + coffee.z - coffee.doorZ, doorX: door.x, doorZ: door.z };
    });
    const set = new InteriorSet({ ...map, places: [...shops, house] });
    const heard = listen(set);
    const who = openers();
    const players: SightPlayer[] = [];
    const sight = blind();
    const frame = (): void => {
      sight.now += FRAME;
      sight.update([], players);
      set.update(house.doorX, house.doorZ, FRAME, sight, who);
    };
    frame();
    expect(set["work"]?.entry.business, "control: a shop is under way").toBe(true);
    expect(last(heard), "control: no solids held").toBe(0);
    who.walker = { x: house.x, z: house.z };
    players.push({ group: { position: who.walker } });
    frame();
    const his = set["entries"].find((entry) => entry.place === house)!;
    expect(his.shellBuilt, "his envelope").toBe(true);
    expect(his.detailBuilt, "his furnishing").toBe(true);
    expect(last(heard), "solids held").toBe(interiorSolids(house, planInterior(house)).length);
    set.dispose();
  });

  it("when the player looks away for the hide grace with its room under way, then it is given up, so another room can be begun", () => {
    const set = new InteriorSet(lone);
    set["baker"].step = () => false;
    const view = scene(set, STREET_EYE, openers());
    view.frames(2);
    expect(set["work"], "control: its room is under way").not.toBe(null);
    view.look(true);
    view.frames(GRACE_FRAMES + 2);
    expect(set["work"], "the room under way").toBe(null);
    expect(built(set), "rooms built").toBe(NOTHING_BUILT);
    set.dispose();
  });
});

describe("given the sight field an interior set took its ids from", () => {
  it("when the set is disposed, then its ids are free again: the next claim gets the first of them", () => {
    const sight = blind();
    const set = new InteriorSet(lone);
    set.update(coffee.doorX, coffee.doorZ, FRAME, sight, openers());
    set.dispose();
    expect(sight.claim(1), "the first id after the set is gone").toBe(0);
  });
});

describe("given the facade of a shop whose rooms are built", () => {
  it("when its envelope alone is built (an eye far off sees its open door), then its windows stay painted; when its rooms are built whole, then they are listed to be seen through; once the rooms above are dropped they stay painted again", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    standAtDoor(who);
    scene(set, SHELL_NEAR - 10, who).frames(SWING_FRAMES + 2);
    expect(set.stats().shells, "the envelope is built from afar").toBe(1);
    expect(listed(coffee), "listed with its envelope alone").toBe(false);
    const near = new InteriorSet(lone);
    settle(near, coffee.doorX, coffee.doorZ, who);
    expect(near.stats().details, "the rooms are built at the door").toBe(1);
    expect(listed(coffee), "listed with its rooms built").toBe(true);
    near.update(coffee.doorX + INTERIOR_FAR + 5, coffee.doorZ, INTERIOR_LINGER + FRAME, blind(), who);
    near.update(coffee.doorX + INTERIOR_FAR + 5, coffee.doorZ, FRAME, blind(), who);
    expect(near.stats().shells, "the envelope stays within its own far radius").toBe(1);
    expect(listed(coffee), "listed once its rooms are dropped").toBe(false);
    near.dispose();
    set.dispose();
  });

  it("when the set is disposed, then no building is left listed: a facade of the next course shows its windows painted", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    standAtDoor(who);
    settle(set, coffee.doorX, coffee.doorZ, who);
    expect(listed(coffee), "listed while built").toBe(true);
    set.dispose();
    expect(listed(coffee), "listed after the course is left").toBe(false);
  });
});

describe("given a coffee shop whose room is built and then released", () => {
  /** What the facade's list says of the shop's windows, and whether its furnished room is built, each frame. */
  function watch(view: ReturnType<typeof scene>, set: InteriorSet, frames: number): { amount: (number | undefined)[]; furnished: boolean[] } {
    const amount: (number | undefined)[] = [];
    const furnished: boolean[] = [];
    for (let frame = 0; frame < frames; frame++) {
      view.frames(1);
      amount.push(openAmount(coffee));
      furnished.push(set.stats().details === 1);
    }
    return { amount, furnished };
  }

  it("when the room is built, then its windows open a step a frame over the fade, never back, to wide open", () => {
    const set = new InteriorSet(lone);
    const view = scene(set, STREET_EYE, openers());
    const { amount, furnished } = watch(view, set, 3 * FADE_FRAMES);
    const built = furnished.indexOf(true);
    expect(built, "the room is built").toBeGreaterThanOrEqual(0);
    const opening = amount.slice(built).map((value) => value ?? -1);
    expect(opening[0], "just built: nearly shut").toBeLessThan(0.2);
    expect(opening[Math.round(FADE_FRAMES / 2)], "half way through the fade: about half open").toBeGreaterThan(0.3);
    expect(opening[Math.round(FADE_FRAMES / 2)], "half way through the fade: about half open").toBeLessThan(0.7);
    for (let at = 1; at < opening.length; at++) expect(opening[at]!, `frame ${at} after the build`).toBeGreaterThanOrEqual(opening[at - 1]!);
    expect(opening[opening.length - 1], "wide open").toBe(1);
    set.dispose();
  });

  it("when it is released, then its windows shut over the fade with the room still built, and the room is dropped only once they have", () => {
    const set = new InteriorSet(lone);
    const view = scene(set, STREET_EYE, openers());
    view.frames(SETTLE_FRAMES);
    expect(openAmount(coffee), "open before").toBe(1);
    view.look(true);
    const { amount, furnished } = watch(view, set, GRACE_FRAMES + 3 * FADE_FRAMES);
    const dropped = furnished.lastIndexOf(true) + 1;
    expect(dropped, "the room is dropped").toBeLessThan(furnished.length);
    expect(amount[dropped - 1], "the last frame the room stood: its windows shut").toBe(0);
    const closing = amount.slice(0, dropped).filter((value) => value !== undefined && value > 0 && value < 1);
    expect(closing.length, "frames spent shutting, the room built").toBeGreaterThan(FADE_FRAMES / 2);
    expect(listed(coffee), "listed once dropped").toBe(false);
    set.dispose();
  });

  it("when its solids are drawn, then every corner carries its baked light, and the corners do not all carry the same", () => {
    const set = new InteriorSet(lone);
    settle(set, coffee.doorX, coffee.doorZ, openers());
    const shells = set.group.getObjectByName("interior-shells") as THREE.Mesh;
    const light = shells.geometry.getAttribute("light").array;
    let least = Infinity;
    let most = -Infinity;
    const floats = shells.geometry.drawRange.count * 4;
    expect(floats, "the envelope is packed").toBeGreaterThan(0);
    for (let at = 0; at < floats; at++) {
      expect(light[at]!, `light float ${at}`).toBeGreaterThanOrEqual(0);
      expect(light[at]!, `light float ${at}`).toBeLessThanOrEqual(1);
      if (at % 4 === 0) {
        least = Math.min(least, light[at]!);
        most = Math.max(most, light[at]!);
      }
    }
    expect(most - least, "the lamp reds span").toBeGreaterThan(0.1);
    set.dispose();
  });
});

describe("given a home whose door stands open, with a TV in its living room", () => {
  /** What the light of each corner of the TV says it shows, over the vertices of the lamps' mesh from the TV's first on. */
  function onScreen(set: InteriorSet): Set<number> {
    const steps = detailSteps(planInterior(house));
    let step = steps.next();
    while (step.done !== true) step = steps.next();
    const [tv] = screensOf(step.value.glow);
    const { array } = (set.group.getObjectByName("interior-lights") as THREE.Mesh).geometry.getAttribute("light");
    return new Set(Array.from({ length: tv!.corners }, (_, corner) => array[4 * (tv!.from + corner) + 2]!));
  }

  it("when its people sit down to a channel, change it and go, then the TV goes on, over to the other channel, and off", () => {
    const set = new InteriorSet(loneHouse);
    const who = openers();
    standAtDoor(who, house);
    const channels = new Uint8Array([CHANNEL.off]);
    who.channels = channels;
    const at = fromDoor(3, house);
    settle(set, at.x, at.z, who);
    /** The channels whose light falls into a room now. */
    const lights = (): number[] => Array.from({ length: TV_LIGHTS }, (_, slot) => TV_AT.value[4 * slot + 3]!).filter((channel) => channel > 0);
    expect(lights(), "a dark TV throws no light").toEqual([]);
    const seen = [onScreen(set)];
    for (const channel of [CHANNEL.ball, CHANNEL.movie, CHANNEL.off]) {
      channels[0] = channel;
      settle(set, at.x, at.z, who, 1);
      seen.push(onScreen(set));
      expect(lights().join(), `on channel ${channel}`).toBe(channel === CHANNEL.off ? "" : String(channel));
    }
    expect(seen.map((codes) => codes.size), "one channel all over the screen each time").toEqual([1, 1, 1, 1]);
    expect(new Set(seen.map((codes) => [...codes][0])).size, "off, one channel, the other").toBe(3);
    expect([...seen[3]!][0], "off again").toBe([...seen[0]!][0]);
    set.dispose();
  });
});

describe("given a coffee shop that is shut (wrecked, or outside its hours)", () => {
  /** The brightest colour channel the lamps and screens draw, over the vertices packed. */
  function brightest(set: InteriorSet): number {
    const mesh = set.group.getObjectByName("interior-lights") as THREE.Mesh;
    const color = mesh.geometry.getAttribute("color").array;
    let most = 0;
    for (let at = 0; at < mesh.geometry.drawRange.count * 3; at++) most = Math.max(most, color[at]!);
    return most;
  }

  it("when a civilian stands at its street door, then the door stays shut; once it is open again the door swings", () => {
    const set = new InteriorSet(lone);
    const who = openers();
    who.closed = SHUT;
    standAtDoor(who);
    const view = scene(set, STREET_EYE, who);
    view.frames(SWING_FRAMES + 2);
    expect(set.openDoors(), "doors open while it is shut").toBe(0);
    who.closed = OPEN;
    view.frames(SWING_FRAMES + 2);
    expect(set.openDoors(), "doors open once it is open again").toBe(1);
    set.dispose();
  });

  it("when it is shut, then the facade's list of shut shops holds its building, and drops it once it is open", () => {
    const darkened = (): boolean => {
      const slots = FACADE_DARK_AT.value;
      for (let slot = 0; slot < FACADE_DARK_MAX; slot++) if (Math.abs(slots[2 * slot]! - coffee.x) < 1e-3 && Math.abs(slots[2 * slot + 1]! - coffee.z) < 1e-3) return true;
      return false;
    };
    const set = new InteriorSet(lone);
    const who = openers();
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(darkened(), "open: not listed").toBe(false);
    who.closed = SHUT;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(darkened(), "shut: listed").toBe(true);
    who.closed = OPEN;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(darkened(), "open again: dropped").toBe(false);
    who.closed = SHUT;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    set.dispose();
    expect(darkened(), "the course left: nothing listed").toBe(false);
  });

  it("when its room is built, then its lamps and screens glow a faint share of their light while it is shut, whether it shut after the room was built or before, and as they were when it opens", () => {
    const lit = new InteriorSet(lone);
    settle(lit, coffee.doorX, coffee.doorZ, openers());
    const bright = brightest(lit);
    expect(bright, "lit").toBeGreaterThan(0.1);
    const who = openers();
    who.closed = SHUT;
    settle(lit, coffee.doorX, coffee.doorZ, who, 3);
    expect(brightest(lit), "shut after it was built").toBeCloseTo(bright * CLOSED_GLOW, 5);
    expect(brightest(lit), "shut after it was built: well under what it was").toBeLessThan(bright / 2);
    who.closed = OPEN;
    settle(lit, coffee.doorX, coffee.doorZ, who, 3);
    expect(brightest(lit), "open again").toBeCloseTo(bright, 5);
    const shut = new InteriorSet(lone);
    const closedFirst = openers();
    closedFirst.closed = SHUT;
    settle(shut, coffee.doorX, coffee.doorZ, closedFirst);
    expect(brightest(shut), "shut before it was built").toBeCloseTo(bright * CLOSED_GLOW, 5);
    expect(brightest(shut), "shut before it was built: well under what it was").toBeLessThan(bright / 2);
    lit.dispose();
    shut.dispose();
  });

  /** The greatest lamp float (r, g or b of the light stream) over the vertices the room's shell packs. */
  function lampOf(set: InteriorSet): number {
    const mesh = set.group.getObjectByName("interior-shells") as THREE.Mesh;
    const light = mesh.geometry.getAttribute("light").array;
    let most = 0;
    for (let at = 0; at < mesh.geometry.drawRange.count * 4; at++) if (at % 4 !== 3) most = Math.max(most, light[at]!);
    return most;
  }

  it("when a place shuts, then its room's baked lamp light dims to the closed share, and comes back when it opens", () => {
    const set = new InteriorSet(lone);
    settle(set, coffee.doorX, coffee.doorZ, openers());
    const bright = lampOf(set);
    expect(bright, "lit").toBeGreaterThan(0.1);
    const who = openers();
    who.closed = SHUT;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(lampOf(set), "shut").toBeCloseTo(bright * CLOSED_GLOW, 5);
    who.closed = OPEN;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(lampOf(set), "open again").toBeCloseTo(bright, 5);
    set.dispose();
  });

  it("when a place that is not shut has no power, then its lamps are as dim as a shut one's, and its street door swings for whoever stands there", () => {
    const set = new InteriorSet(lone);
    settle(set, coffee.doorX, coffee.doorZ, openers());
    const bright = lampOf(set);
    const who = openers();
    who.closed = OPEN;
    who.unlit = SHUT;
    settle(set, coffee.doorX, coffee.doorZ, who, 3);
    expect(lampOf(set), "without power").toBeCloseTo(bright * CLOSED_GLOW, 5);
    standAtDoor(who);
    scene(set, STREET_EYE, who).frames(SWING_FRAMES + 2);
    expect(set.openDoors(), "doors open").toBe(1);
    set.dispose();
  });
});

describe("given the materials the interiors are drawn in", () => {
  const compiled = (material: THREE.Material, base: "standard" | "basic") => {
    const { vertexShader, fragmentShader } = base === "standard" ? THREE.ShaderLib.standard : THREE.ShaderLib.basic;
    const shader = { uniforms: {}, vertexShader, fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader;
  };

  it("when the furniture's and the lamps' materials are compiled, then a room's surfaces are unlit by the scene and multiply each corner's colour by its baked lamp light and daylight, scaled by the night, and its lamps follow the shared glow", () => {
    const set = new InteriorSet(lone);
    const furniture = set.group.getObjectByName("interior-furniture") as THREE.Mesh;
    const lamps = set.group.getObjectByName("interior-lights") as THREE.Mesh;
    expect(furniture.material instanceof THREE.MeshBasicMaterial, "unlit by the scene").toBe(true);
    const solid = compiled(furniture.material as THREE.Material, "basic");
    expect(solid.uniforms.facadeGlow, "the shared glow").toBe(FACADE_GLOW);
    expect(solid.fragmentShader, "surfaces take their baked light, more as the night comes").toContain("vLight.rgb * mix(0.75, 1.0, facadeGlow)");
    const lit = compiled(lamps.material as THREE.Material, "basic");
    expect(lit.uniforms.facadeGlow, "the shared glow").toBe(FACADE_GLOW);
    expect(lit.fragmentShader, "lamps a share of themselves by day").toContain("mix(0.90, 1.0, facadeGlow)");
    set.dispose();
  });
});
