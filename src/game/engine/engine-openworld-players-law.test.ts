import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { FRAME_SECONDS } from "../ai/civilians/civilian-crowd.test-util.ts";
import { actorOfCopSubject, copOfCopSubject, EVENT_KIND, EVENT_TRIPLE } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import type { FootArrestPorts } from "../ai/openworld-crime/offence-source.ts";
import { GRACE_SECONDS } from "./engine-openworld-grace.ts";
import { OpenWorldDirector } from "./engine-openworld.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";

/** The guest walks this fast (m/s), more than the hold allows, for this many frames: well inside the chase's give-up time. */
const GUEST_WALK_MPS = 3;
const WALKING_FRAMES = 60 * 20;
const map = buildFixtureMap();
/** The host's own player, and the guest whose walker the host's law is told of. */
const OWN = 0;
const GUEST = 1;
/** The resident the guest strikes, and how far from her the host's own player stands (m). */
const VICTIM = 0;
const FAR_M = 400;
/** The frames a hold and a few metres of street take, with room to spare. */
const MAX_ARREST_FRAMES = 60 * 40;
/** A cop stands this far (m) from the guest. */
const COP_GAP_M = 5;

const strip = () => ({ cops: 0, hold: 0, left: 0 });

/** What the host's own engine is told of its own player's arrest. */
function recordingArrest(heard: { calls: number }): FootArrestPorts {
  const heardOne = (): void => void heard.calls++;
  return { held: () => {}, climbsDown: () => {}, goesIn: () => {}, letGo: () => {}, knockedOut: () => {}, busted: heardOne, led: heardOne, taken: heardOne, delivered: heardOne, freed: heardOne };
}

/** A solo host with two players on foot, the guest standing where the victim is drawn and a foot cop five metres from him; the crowd stepped once so its log can take a shove. `settled`: both players' grace after being set down is over. `clearSpot`: whether a clear spot is found for a released player's car; `resets` takes each car sent back to its spawn. */
function hostWithTwoOnFoot(heard: { calls: number }, clearSpot = true, resets: number[] = [], settled = true) {
  const places = { guestX: 0, guestZ: 0, guestVelocityX: 0, guestSeated: false };
  const broughtTo: number[] = [];
  const director = new OpenWorldDirector({
    ...idleOpenWorldPorts(),
    makeArt: () => ({ update: () => {}, dispose: () => {} }),
    ownActor: () => OWN,
    actorPlace: (actor, out) => {
      out.x = actor === OWN ? FAR_M : places.guestX;
      out.z = actor === OWN ? FAR_M : places.guestZ;
      out.velocityX = actor === OWN ? 0 : places.guestVelocityX;
      out.velocityZ = 0;
      return actor <= GUEST;
    },
    seated: (actor) => actor === GUEST && places.guestSeated,
    placeCarNear: (actor) => {
      broughtTo.push(actor);
      return clearSpot;
    },
    law: { solids: () => null, playerBusted: (car) => void resets.push(car), sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: recordingArrest(heard) },
  });
  director.startOpenWorld(map);
  director.frame(FRAME_SECONDS);
  if (settled) for (const actor of [OWN, GUEST]) director["grace"].spend(actor, 8, GRACE_SECONDS);
  director.step(FRAME_SECONDS);
  const crowd = director["crowd"]!;
  places.guestX = crowd.poses.x[VICTIM]!;
  places.guestZ = crowd.poses.z[VICTIM]!;
  const scene = director["law"]!["scene"];
  scene.foot.walkers.place(0, places.guestX - COP_GAP_M, places.guestZ);
  director.step(FRAME_SECONDS);
  return { director, crowd, scene, places, broughtTo };
}

/** The players the crowd's log names as chased (`footChase`) or arrested (`footArrest`), in the order it holds them. */
function playersNamed(crowd: CivilianCrowd, kind: number): number[] {
  const log = crowd.eventLog();
  const named: number[] = [];
  for (let at = 0; at + EVENT_TRIPLE <= log.length; at += EVENT_TRIPLE) if (log[at] === kind) named.push(actorOfCopSubject(log[at + 1]!));
  return named;
}

/** The guest has struck her where the cop sees it. */
function guestStrikesVictim(director: OpenWorldDirector): void {
  director["law"]!.playerStruck(director["seconds"], false, GUEST);
}

describe("given a solo host in the open world with its own player and a guest both on foot and a foot cop beside the guest", () => {
  it("when the guest strikes a civilian beside a cop, then the cops are after the guest, not the host's player, and the log names the guest", () => {
    const { director, crowd, scene } = hostWithTwoOnFoot({ calls: 0 });
    guestStrikesVictim(director);
    director.step(FRAME_SECONDS);
    expect(scene.footChaseOf(strip(), GUEST), "a chase of the guest").toBe(true);
    expect(scene.footChaseOf(strip(), OWN), "a chase of the host's player").toBe(false);
    expect(firstMismatch(playersNamed(crowd, EVENT_KIND.footChase), [GUEST]), "the players the log names as chased").toBeUndefined();
  });

  it("when the guest was seated just now and runs somebody over beside a cop, then nobody is after him; when he hits her instead, or once he has been on the move for his grace, the cops come", () => {
    const { director, crowd, scene, places } = hostWithTwoOnFoot({ calls: 0 }, true, [], false);
    const runsHerOver = (): boolean => director["law"]!.knockedOver(crowd.poses.x[VICTIM]!, crowd.poses.z[VICTIM]!, director["seconds"], GUEST);
    expect(runsHerOver(), "in his first moments: for others to tell").toBe(false);
    expect(scene.footChaseOf(strip(), GUEST), "in his first moments").toBe(false);
    guestStrikesVictim(director);
    expect(scene.footChaseOf(strip(), GUEST), "after a blow").toBe(true);
    const later = hostWithTwoOnFoot({ calls: 0 }, true, [], false);
    later.places.guestVelocityX = 8;
    later.director["spendGrace"](GRACE_SECONDS);
    later.director["law"]!.knockedOver(later.crowd.poses.x[VICTIM]!, later.crowd.poses.z[VICTIM]!, later.director["seconds"], GUEST);
    expect(later.scene.footChaseOf(strip(), GUEST), "after his grace").toBe(true);
    expect(places.guestVelocityX, "control: the first stood").toBe(0);
  });

  it("when the log names a chase, then it names the cop who answers it first", () => {
    const { director, crowd } = hostWithTwoOnFoot({ calls: 0 });
    guestStrikesVictim(director);
    director.step(FRAME_SECONDS);
    const log = crowd.eventLog();
    const at = log.findIndex((entry, index) => index % EVENT_TRIPLE === 0 && entry === EVENT_KIND.footChase);
    expect(at, "the chase is in the log").toBeGreaterThanOrEqual(0);
    expect(copOfCopSubject(log[at + 1]!), "the cop beside the guest").toBe(0);
  });

  it("when a cop holds the guest the whole hold, then the log names the guest's arrest and the host's own engine is told nothing of it", () => {
    const heard = { calls: 0 };
    const { director, crowd } = hostWithTwoOnFoot(heard);
    guestStrikesVictim(director);
    for (let frame = 0; frame < MAX_ARREST_FRAMES && playersNamed(crowd, EVENT_KIND.footArrest).length === 0; frame++) director.step(FRAME_SECONDS);
    expect(firstMismatch(playersNamed(crowd, EVENT_KIND.footArrest), [GUEST]), "the players the log names as arrested").toBeUndefined();
    expect(heard.calls, "calls to the host's own engine about its own player's arrest").toBe(0);
  });

  it("when the guest is given a seat in a car with the hold over half run, his walker still by its door, then the cops let him go: no arrest is told and no car is brought anywhere", () => {
    const { director, crowd, scene, places, broughtTo } = hostWithTwoOnFoot({ calls: 0 });
    guestStrikesVictim(director);
    const chase = strip();
    for (let frame = 0; frame < MAX_ARREST_FRAMES && chase.hold <= 0.5; frame++) {
      director.step(FRAME_SECONDS);
      scene.footChaseOf(chase, GUEST);
    }
    expect(chase.hold, "control: the share of the hold that has run").toBeGreaterThan(0.5);
    places.guestSeated = true;
    for (let frame = 0; frame < MAX_ARREST_FRAMES; frame++) director.step(FRAME_SECONDS);
    expect(playersNamed(crowd, EVENT_KIND.footArrest), "arrests told").toHaveLength(0);
    expect(scene.footChaseOf(strip(), GUEST), "a chase of the guest").toBe(false);
    expect(broughtTo, "players the law had a car brought to").toHaveLength(0);
  });

  it("when the guest keeps walking at 3 m/s with the cop behind him, then the hold never fills: the chase stays open and no arrest is told", () => {
    const { director, crowd, scene, places } = hostWithTwoOnFoot({ calls: 0 });
    guestStrikesVictim(director);
    places.guestVelocityX = GUEST_WALK_MPS;
    for (let frame = 0; frame < WALKING_FRAMES; frame++) {
      places.guestX += GUEST_WALK_MPS * FRAME_SECONDS;
      director.step(FRAME_SECONDS);
    }
    expect(scene.footChaseOf(strip(), GUEST), "the cops are still after him").toBe(true);
    expect(playersNamed(crowd, EVENT_KIND.footArrest), "arrests told").toHaveLength(0);
  });

  it("when the guest fires a gun, then the cops are after the guest and not the host's player", () => {
    const { director, scene } = hostWithTwoOnFoot({ calls: 0 });
    director.shotFired(GUEST);
    director.step(FRAME_SECONDS);
    expect(scene.footChaseOf(strip(), GUEST), "a chase of the guest").toBe(true);
    expect(scene.footChaseOf(strip(), OWN), "a chase of the host's player").toBe(false);
  });

  // mutation: sed -i 's/^export const PLAYER_PUNCH_UP = 1.2;/export const PLAYER_PUNCH_UP = 99;/' src/game/ai/civilians/civilian-constants.ts
  it("when the guest punches from a roof's edge 12 m over the cop who waits at the ladder's foot, then the cop does not feel it: no chase", () => {
    const { director, scene } = hostWithTwoOnFoot({ calls: 0 });
    expect(scene.copPoses.shown[0], "control: the cop is out on the street").toBe(1);
    director.punch(GUEST, scene.copPoses.x[0]! + 1, 12, scene.copPoses.z[0]!, -1, 0);
    director.step(FRAME_SECONDS);
    expect(scene.footChaseOf(strip(), GUEST), "a chase of the guest").toBe(false);
  });

  it("when the guest punches the cop beside him, then the cops are after the guest and not the host's player", () => {
    const { director, scene } = hostWithTwoOnFoot({ calls: 0 });
    expect(scene.copPoses.shown[0], "control: the cop is out on the street").toBe(1);
    director.punch(GUEST, scene.copPoses.x[0]! + 1, 0, scene.copPoses.z[0]!, -1, 0);
    director.step(FRAME_SECONDS);
    expect(scene.footChaseOf(strip(), GUEST), "a chase of the guest").toBe(true);
    expect(scene.footChaseOf(strip(), OWN), "a chase of the host's player").toBe(false);
  });

  const releaseCases = [
    { it: "when the guest is released at the station and a clear spot is found for his car there, then his car is not sent back to its spawn", clearSpot: true, expected: [] },
    { it: "when the guest is released at the station and no clear spot is found for his car, then his car is sent back to its spawn", clearSpot: false, expected: [GUEST] },
  ] as const;
  for (const testCase of releaseCases) {
    it(testCase.it, () => {
      const resets: number[] = [];
      const { scene } = hostWithTwoOnFoot({ calls: 0 }, testCase.clearSpot, resets);
      scene.foot.placeCarOf(GUEST, 0, 0, 0);
      expect(firstMismatch(resets, testCase.expected), "cars sent back to their spawn").toBeUndefined();
    });
  }
});
