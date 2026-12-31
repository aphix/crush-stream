import { describe, expect, it } from "vitest";
import { CHASE_STEP, RUNG, WHY } from "../ai/openworld-crime/chase-ladder.ts";
import { blowOf, HELD } from "../world/openworld/held-items.ts";
import { buildFixtureMap } from "../ai/civilians/civilian-graph.test-util.ts";
import { FRAME_SECONDS } from "../ai/civilians/civilian-crowd.test-util.ts";
import { BODY_GAP } from "../ai/civilians/civilian-crowd-constants.ts";
import { actorOfChase, CHASE_STEP_STRIDE, chaseSubject, EVENT_KIND, EVENT_TRIPLE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES } from "../ai/civilians/civilian-constants.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { FakeField } from "../ai/openworld-traffic/traffic-world.test-util.ts";
import { IDLE_FOOT_ARREST } from "../ai/openworld-crime/crime-fixture.test-util.ts";
import { OpenWorldDirector, type OpenWorldPorts } from "./engine-openworld.ts";
import { GRACE_SECONDS } from "./engine-openworld-grace.ts";
import { idleOpenWorldPorts } from "./openworld-cull-ports.test-util.ts";
import { CASE_PHASE, SUBJECT_MODE } from "../ai/openworld-crime/case-table.ts";
import { COP_PHONE_SECONDS, FOOT_COP_COUNT } from "../ai/openworld-crime/crime-constants.ts";
import { ACTIVITY } from "../ai/civilians/civilian-activity.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { blankStrike, stood } from "../scenes/figure-strike.ts";
import { CrowdGaze } from "../present/civilian-gaze.ts";
import { MEDICS } from "./engine-openworld-medics.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { SEAT_DRIVER } from "../vehicle/car-seats.ts";

const map = buildFixtureMap();

/** The traffic's host ports over the traffic tests' fake field of cars, with nothing drawn and nobody to drive the lobby's cars. */
function idleTrafficPorts(): NonNullable<OpenWorldPorts["traffic"]> {
  const field = new FakeField();
  return { ...field.ports, setFreeDrivers: () => {}, makeLights: () => ({ update: () => {}, darken: () => {}, dispose: () => {} }) };
}

/** The police's engine ports with no course solids, nobody to bust and no light bars. */
function idleLawPorts(): NonNullable<OpenWorldPorts["law"]> {
  return { solids: () => null, playerBusted: () => {}, sirens: () => {}, lineOfSight: () => true, actorDoes: () => {}, fells: () => {}, footArrest: IDLE_FOOT_ARREST };
}

/** The first person the crowd shows walking (not standing at a place, where the crowd does not move her), or -1. */
function walkingCivilian(crowd: CivilianCrowd): number {
  for (let resident = 0; resident < crowd.poses.count; resident++) {
    if (crowd.poses.shown[resident] === 1 && crowd.separation.fixed[resident] === 0 && crowd.state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.species] === SPECIES.person) return resident;
  }
  return -1;
}

/** A solo host in the open world on the fixture map, past its first frame, with the ports `extra` adds. */
function directorWith(extra: Partial<OpenWorldPorts>): { director: OpenWorldDirector; arts: { made: number } } {
  const arts = { made: 0 };
  const director = new OpenWorldDirector({
    ...idleOpenWorldPorts(),
    makeArt: () => {
      arts.made++;
      return { update: () => {}, dispose: () => {} };
    },
    ...extra,
  });
  director.startOpenWorld(map);
  director.frame(FRAME_SECONDS);
  return { director, arts };
}

/** What is heard of foot cop 2 while he acts `acts` one after the other, each from its first second to its last, with how far (s) into the act it was. */
function copHeard(acts: readonly { activity: number; from?: number; seconds: number }[]): { kind: number; at: number; x: number }[] {
  const heard: { kind: number; at: number; x: number }[] = [];
  let at = 0;
  const { director } = directorWith({ law: idleLawPorts(), sounds: { cityEffect: (kind, _strength, x) => void heard.push({ kind, at, x }), cityHit: () => {}, cityLanding: () => {} } });
  const law = director["law"]!;
  const poses = law["scene"].copPoses;
  poses.shown.fill(0);
  poses.shown[2] = 1;
  poses.x[2] = 7;
  for (const { activity, from = 0, seconds } of acts) {
    poses.activity[2] = activity;
    for (at = from; at < seconds; at += FRAME_SECONDS) {
      poses.activityClock[2] = at;
      law.frame(0, 0, director["sight"], FRAME_SECONDS);
    }
  }
  return heard;
}

describe("given a foot cop who arrests somebody", () => {
  it("when he puts the cuffs on and leads her off, then each cuff is heard as it closes, then his radio, all where he is", () => {
    const heard = copHeard([{ activity: ACTIVITY.arresting, seconds: 1.5 }, { activity: ACTIVITY.escorting, seconds: 3 }]);
    expect(heard.map(({ kind }) => kind).join(), "in this order").toBe([EFFECT.cuff, EFFECT.cuff, EFFECT.radio].join());
    expect(heard[0]!.at, "the first wrist (s)").toBeCloseTo(0.6, 1);
    expect(heard[1]!.at, "the second (s)").toBeCloseTo(1.05, 1);
    expect(heard.every(({ x }) => x === 7), "at the cop").toBe(true);
  });

  it("when she gets away before the second cuff is on, then no more is heard, nor a radio", () => {
    expect(copHeard([{ activity: ACTIVITY.arresting, seconds: 0.8 }, { activity: ACTIVITY.none, seconds: 1 }]).map(({ kind }) => kind).join()).toBe(`${EFFECT.cuff}`);
  });

  it("when a machine first hears of the arrest with the cuffs long on, then it hears none close", () => {
    expect(copHeard([{ activity: ACTIVITY.arresting, from: 1.4, seconds: 1.5 }])).toHaveLength(0);
  });
});

describe("given the open world's director", () => {
  it("when the engine gives traffic and law ports, then the police lease their patrol cars from the traffic, which was made before them", () => {
    const { director } = directorWith({ traffic: idleTrafficPorts(), law: idleLawPorts() });
    expect(director["traffic"], "the traffic is up").not.toBeNull();
    expect(director["law"]!.patrolling, "the law has the traffic's cars").toBe(true);
    expect(director["law"]!["rides"], "it has the traffic's own, none to hear").toBeNull();
  });

  it("when there is no traffic (a client's director, or a harness without cars), then the police are on foot until a ride is heard", () => {
    const { director } = directorWith({ law: idleLawPorts() });
    expect(director["law"], "the law is made").not.toBeNull();
    expect(director["law"]!.patrolling, "with no cars to patrol in").toBe(false);
    expect(director["law"]!["rides"], "the host's cars are its to hear").not.toBeNull();
  });

  it("when the engine gives no law ports, then there are no police and no second drawing for their cops", () => {
    const { director, arts } = directorWith({});
    expect(director["law"], "no law").toBeNull();
    expect(directorWith({ law: idleLawPorts() }).arts.made - arts.made, "the cops' drawing is one more").toBe(1);
  });

  /** The director's drawings in the order it makes them (the crowd's, the cops', the medics'), each with the gaze set on it. */
  function drawings(): { gaze?: CrowdGaze | null }[] {
    const made: { gaze?: CrowdGaze | null; update(): void; dispose(): void }[] = [];
    directorWith({
      law: idleLawPorts(),
      makeArt: () => {
        const art = { gaze: null, update: () => {}, dispose: () => {} };
        made.push(art);
        return art;
      },
    });
    return made;
  }

  it("when the law is made, then its foot cops' drawing turns their heads by a gaze of their own, one a cop", () => {
    const [crowd, cops] = drawings();
    expect(cops?.gaze, "the cops' gaze").toBeInstanceOf(CrowdGaze);
    expect(cops!.gaze!.capacity, "one a cop").toBe(FOOT_COP_COUNT);
    expect(cops!.gaze, "not the crowd's").not.toBe(crowd?.gaze);
  });

  it("when the open world starts, then its medics' drawing turns their heads by a gaze of their own, one a medic", () => {
    const medics = drawings()[2];
    expect(medics?.gaze, "the medics' gaze").toBeInstanceOf(CrowdGaze);
    expect(medics!.gaze!.capacity, "one a medic").toBe(MEDICS.count);
  });

  it("when a foot cop and a civilian stand on one spot, then the crowd steps the civilian round him as round any body", () => {
    const { director } = directorWith({ law: idleLawPorts() });
    const crowd: CivilianCrowd = director["crowd"]!;
    let civilian = walkingCivilian(crowd);
    for (let frame = 0; frame < 4096 && civilian < 0; frame++) {
      director.step(FRAME_SECONDS);
      civilian = walkingCivilian(crowd);
    }
    expect(civilian, "a civilian walks").toBeGreaterThanOrEqual(0);
    const cops = director["law"]!["scene"];
    cops.foot.walkers.place(0, crowd.separation.brainX[civilian]!, crowd.separation.brainZ[civilian]!);
    director.step(FRAME_SECONDS);
    director.step(FRAME_SECONDS);
    const apart = hypot2(crowd.poses.x[civilian]! - cops.copPoses.x[0]!, crowd.poses.z[civilian]! - cops.copPoses.z[0]!);
    expect(apart, "pushed apart toward a body's width").toBeGreaterThan(BODY_GAP * 0.75);
  });

  it("when the crowd runs down a suspect a cop holds, then the law lets her go at once and draws her in his hands no more, so a car on her spot does not run her down again every step", () => {
    const { director } = directorWith({ law: idleLawPorts() });
    const crowd: CivilianCrowd = director["crowd"]!;
    let civilian = walkingCivilian(crowd);
    for (let frame = 0; frame < 4096 && civilian < 0; frame++) {
      director.step(FRAME_SECONDS);
      civilian = walkingCivilian(crowd);
    }
    expect(civilian, "a civilian walks").toBeGreaterThanOrEqual(0);
    const foot = director["law"]!["scene"].foot;
    const x = crowd.poses.x[civilian]!;
    const z = crowd.poses.z[civilian]!;
    const caseIndex = foot.table.freeCase();
    const slot = foot.table.slotOf(caseIndex, 0);
    foot.table.phase[caseIndex] = CASE_PHASE.open;
    foot.table.take(slot, civilian, foot.seconds, x, z);
    foot.table.mode[slot] = SUBJECT_MODE.gripped;
    foot.table.holder[slot] = 0;
    foot.table.setCop(caseIndex, 0, 0);
    foot.walkers.place(FOOT_COP_COUNT + slot, x, z);
    foot.walkers.place(0, x + 0.6, z);
    foot.cops.grip(0);
    director.step(FRAME_SECONDS);
    expect(crowd.poses.shown[civilian], "control: the law draws her in his hands").toBe(1);
    crowd["knockDown"](civilian, crowd.crowdSeconds, stood(-1, civilian, x, 0, z, 0, 1, blankStrike()));
    director.step(FRAME_SECONDS);
    director.step(FRAME_SECONDS);
    expect(foot.table.mode[slot], "let go").toBe(SUBJECT_MODE.free);
    expect(crowd.poses.shown[civilian], "not drawn standing where she was run down").toBe(0);
  });
});

describe("given a car that stands where it does not belong, 20 m from a cop on his beat", () => {
  const CAR = { x: 20, z: 0 } as const;
  const FAR = 5000;

  /** Cop 0 at the origin and every other far off; `walled`: a house stands before the car. */
  function beat(walled = false) {
    const { director } = directorWith({ traffic: idleTrafficPorts(), law: { ...idleLawPorts(), lineOfSight: () => !walled } });
    director.step(FRAME_SECONDS);
    const law = director["law"]!;
    const { foot, copPoses } = law["scene"];
    for (let cop = 0; cop < FOOT_COP_COUNT; cop++) foot.walkers.place(cop, cop === 0 ? 0 : FAR, 0);
    return { director, law, foot, copPoses };
  }

  // mutation: sed -i 's/^    foot.cops.phone(cop, foot.seconds);//' src/game/engine/engine-openworld-law.ts
  it("when he has it in plain sight, then he reports it and is seen on the phone for a few seconds", () => {
    const { director, law, copPoses } = beat();
    expect(law.reportsStray(CAR.x, CAR.z), "reported").toBe(true);
    for (let frame = 0; frame < 20; frame++) director.step(FRAME_SECONDS);
    expect(copPoses.activity[0], "on the phone").toBe(ACTIVITY.phoneCall);
    for (let second = 0; second < COP_PHONE_SECONDS + 1; second += FRAME_SECONDS) director.step(FRAME_SECONDS);
    expect(copPoses.activity[0], "and off it again").toBe(ACTIVITY.none);
  });

  // mutation: sed -i 's/ || !this.sees(cop, x, z)) continue;/) continue;/' src/game/ai/openworld-crime/foot-law.ts
  it("when a house stands between them, then he does not", () => {
    expect(beat(true).law.reportsStray(CAR.x, CAR.z)).toBe(false);
    expect(beat().law.reportsStray(CAR.x, CAR.z), "control: with none he does").toBe(true);
  });

  // mutation: sed -i 's/^      if (this.cops.mode\[cop\] !== COP_MODE.patrol || this.cops.caseOf\[cop\] !== -1) continue;$//' src/game/ai/openworld-crime/foot-law.ts
  it("when he is after somebody, or lies knocked down, then he does not", () => {
    const { law, foot } = beat();
    foot.cops.assign(0, 0);
    expect(law.reportsStray(CAR.x, CAR.z), "after somebody").toBe(false);
    foot.cops.release(0);
    expect(law.reportsStray(CAR.x, CAR.z), "control: free again").toBe(true);
    foot.cops.knockDown(0, FAR);
    expect(law.reportsStray(CAR.x, CAR.z), "knocked down").toBe(false);
  });

  // mutation: sed -i 's/traffic.ambulanceState() === AMBULANCE.loading) return false;/false) return false;/' src/game/engine/engine-openworld.ts
  it("when the ambulance drives by with no cop about, then its crew report it, but not while they see to somebody", () => {
    const { director, foot } = beat();
    foot.walkers.place(0, FAR, 0);
    const traffic = director["traffic"]!;
    expect(director["ambulancePasses"](CAR.x, CAR.z), "none is out").toBe(false);
    expect(traffic.callAmbulance(CAR.x, CAR.z, 0), "control: one is sent").toBe(true);
    const ambulance = traffic.snaps[traffic.ambulanceCar()]!;
    ambulance.x = CAR.x + 10;
    ambulance.z = CAR.z;
    ambulance.alive = true;
    expect(director["ambulancePasses"](CAR.x, CAR.z), "on its way").toBe(true);
    traffic["ambulance"].state = AMBULANCE.loading;
    expect(director["ambulancePasses"](CAR.x, CAR.z), "seeing to somebody").toBe(false);
  });
});

describe("given patrol cars chasing the player's car", () => {
  const CAR = 3;

  /** The director with its law's strip numbers set by the row: `figures.next` is what the law reports for the car. */
  function stripDirector() {
    const { director } = directorWith({ law: idleLawPorts() });
    const figures: { next: { cops: number; hold: number; left: number } | null } = { next: null };
    director["law"]!.chaseOf = (carIndex, out) => {
      if (figures.next === null || carIndex !== CAR) return false;
      Object.assign(out, figures.next);
      return true;
    };
    return { director, figures };
  }

  it("when none chases the car, then there is no strip; when one does, then the strip carries its numbers", () => {
    const { director, figures } = stripDirector();
    expect(director.bustOf(CAR), "none chasing").toBeNull();
    figures.next = { cops: 2, hold: 0.5, left: 6 };
    const strip = director.bustOf(CAR);
    expect(strip?.cops).toBe(2);
    expect(strip?.hold).toBe(0.5);
    expect(strip?.left).toBe(6);
    figures.next = null;
    expect(director.bustOf(CAR), "escaped").toBeNull();
  });

  it("when the figures change by less than the strip shows, then the HUD is handed the same object, and a changed second gives a new one", () => {
    const { director, figures } = stripDirector();
    figures.next = { cops: 1, hold: 0.5, left: 6 };
    const first = director.bustOf(CAR);
    figures.next = { cops: 1, hold: 0.5004, left: 6.004 };
    expect(director.bustOf(CAR), "the same to the strip's precision").toBe(first);
    figures.next = { cops: 1, hold: 0.58, left: 5.04 };
    const next = director.bustOf(CAR);
    expect(next, "a new second").not.toBe(first);
    expect(next?.left).toBe(5);
  });
});

/** At this pace for `GRACE_SECONDS` his grace after the start is over: small things count again. */
const WALKS_MPS = 2;

describe("given the player on foot in the open world", () => {
  const PLAYER_AT = 120;
  /** The frames a hold and a few metres of street take: the bust hold (12 s), the cop's run to him and the lead away, at 60 frames a second, with room to spare. */
  const MAX_ARREST_FRAMES = 60 * 40;

  /** A solo host with the player standing at `PLAYER_AT` along x, a foot cop standing five metres from him, and the crowd stepped once so its log can take a shove; `footArrest` hears his arrest. */
  function playerWithCop(footArrest = IDLE_FOOT_ARREST) {
    const { director } = directorWith({
      law: { ...idleLawPorts(), footArrest },
      foot: (out) => {
        out.x = PLAYER_AT;
        out.z = PLAYER_AT;
        out.velocityX = 0;
        out.velocityZ = 0;
        return true;
      },
      actorPlace: (actor, out) => {
        out.x = PLAYER_AT;
        out.z = PLAYER_AT;
        return actor === 0;
      },
    });
    director.step(FRAME_SECONDS);
    director["grace"].spend(0, WALKS_MPS, GRACE_SECONDS);
    const scene = director["law"]!["scene"];
    scene.foot.walkers.place(0, PLAYER_AT - 5, PLAYER_AT);
    return { director, crowd: director["crowd"]!, scene };
  }

  it("when he bumps a civilian who keeps her feet right before a cop, or pulls at her car's door, then nobody comes for him; one light blow, by fist or bat, brings the cops and the strip says what for", () => {
    const strip = { cops: 0, hold: 0, left: 0 };
    const bumps = playerWithCop();
    bumps.crowd.raiseEvent(EVENT_KIND.push, 0);
    bumps.crowd.raiseEvent(EVENT_KIND.walker, 3);
    for (let frame = 0; frame < 60; frame++) bumps.director.step(FRAME_SECONDS);
    expect(bumps.scene.footChaseOf(strip), "after the bump").toBe(false);
    bumps.crowd.goFor(0, PLAYER_AT, PLAYER_AT, bumps.director["seconds"]);
    for (let frame = 0; frame < 60; frame++) bumps.director.step(FRAME_SECONDS);
    expect(bumps.scene.footChaseOf(strip), "after the car's door").toBe(false);
    for (const held of [HELD.none, HELD.bat]) {
      const { director, crowd, scene } = playerWithCop();
      const near = crowd.poses.shown.findIndex((shown, person) => shown === 1 && crowd.isGrownUp(person));
      expect(near, "control: somebody is out").toBeGreaterThanOrEqual(0);
      scene.foot.walkers.place(0, crowd.poses.x[near]! - 5, crowd.poses.z[near]!);
      const { x, z, feetY } = crowd.poses;
      scene.setFoot(true, x[near]! - 1, z[near]!, 1, 0, 0);
      director.punch(0, x[near]! - 1, feetY[near]!, z[near]!, 1, 0, blowOf(held));
      expect(crowd.poses.shown[near], "control: no knock-out").toBe(1);
      expect(scene.footChaseOf(strip), `item ${held}: a cop saw the blow`).toBe(true);
      director.step(FRAME_SECONDS);
      expect(scene.foot.ladder.why[RUNG.player], `item ${held}: what for`).toBe(WHY.struck);
    }
  });

  it("when he sits down beside a cop who takes him for a threat, then the strip gives that as the reason", () => {
    const { director } = playerWithCop();
    director.carCrime(0, 0, SEAT_DRIVER + 1);
    director.step(FRAME_SECONDS);
    expect(director.bustOf(0)?.why).toBe(WHY.inCopCar);
  });

  it("when a cop holds him the whole hold, then the engine's ports hear the arrest, his cop leading him, and where he is set down", () => {
    const heard = { busted: 0, led: 0, delivered: 0 };
    const { director } = playerWithCop({
      held: () => {}, climbsDown: () => {}, goesIn: () => {}, letGo: () => {}, knockedOut: () => {},
      busted: () => void heard.busted++,
      led: () => void heard.led++,
      taken: () => {},
      delivered: () => void heard.delivered++,
      freed: () => {},
    });
    director["law"]!.playerStruck(director["seconds"], false);
    for (let frame = 0; frame < MAX_ARREST_FRAMES && heard.delivered === 0; frame++) director.step(FRAME_SECONDS);
    expect(heard.busted, "his arrest").toBe(1);
    expect(heard.led, "the cop led him on the way").toBeGreaterThan(0);
    expect(heard.delivered, "set down, on a map with no station a few metres on").toBe(1);
  });

  it("when he is in a car, then the law has no walker to judge", () => {
    const { director } = directorWith({ law: idleLawPorts() });
    director.step(FRAME_SECONDS);
    director["law"]!.playerStruck(director["seconds"], false);
    director.step(FRAME_SECONDS);
    expect(director["law"]!["scene"].footChaseOf({ cops: 0, hold: 0, left: 0 }), "nobody on foot").toBe(false);
  });
});

describe("given the host's own player on foot beside a cop while the crowd is stepped several times for each move of his walker", () => {
  const START_X = 120;
  /** A run long enough for a hold of 12 s to have filled after the cop has run to him (s). */
  const RUN_SECONDS = 40;
  const CREEP_MPS = 0.6;
  const WALK_MPS = 3;
  const CASES = [
    { it: "when he creeps at 0.6 m/s and the crowd is stepped twice for each move of his walker, then the hold fills and he is busted", pace: CREEP_MPS, slices: 2, expectedBusts: 1 },
    { it: "when he creeps at 0.6 m/s and the crowd is stepped four times for each move of his walker, then the hold fills and he is busted", pace: CREEP_MPS, slices: 4, expectedBusts: 1 },
    { it: "when he walks at 3 m/s and the crowd is stepped four times for each move of his walker, then the hold never fills", pace: WALK_MPS, slices: 4, expectedBusts: 0 },
  ] as const;

  /** The engine hears busts; the walker moves once every `slices` crowd steps at `pace`, and reports that velocity the whole time, as the engine's walker does. */
  function bustsWhileMoving(pace: number, slices: number): number {
    const walker = { x: START_X, z: START_X };
    const heard = { busts: 0 };
    const { director } = directorWith({
      law: { ...idleLawPorts(), footArrest: { held: () => {}, climbsDown: () => {}, goesIn: () => {}, letGo: () => {}, knockedOut: () => {}, busted: () => void heard.busts++, led: () => {}, taken: () => {}, delivered: () => {}, freed: () => {} } },
      actorPlace: (actor, out) => {
        out.x = walker.x;
        out.z = walker.z;
        out.velocityX = pace;
        out.velocityZ = 0;
        return actor === 0;
      },
    });
    director.step(FRAME_SECONDS);
    director["grace"].spend(0, WALKS_MPS, GRACE_SECONDS);
    director["law"]!["scene"].foot.walkers.place(0, START_X - 5, START_X);
    director["law"]!.playerStruck(director["seconds"], false);
    for (let step = 0; step < RUN_SECONDS / FRAME_SECONDS; step++) {
      if (step % slices === 0) walker.x += pace * FRAME_SECONDS * slices;
      director.step(FRAME_SECONDS);
    }
    return heard.busts;
  }

  for (const testCase of CASES) {
    it(testCase.it, () => {
      expect(bustsWhileMoving(testCase.pace, testCase.slices), "busts the engine heard").toBe(testCase.expectedBusts);
    });
  }
});

describe("given a city another host's police were after three players in, and a law made over it anew", () => {
  it("when it goes on, then the log says once that each chase is over that nobody has ended, after the old host's last word of it", () => {
    const [CHASED, LET_GO, CHASED_AHEAD] = [1, 2, 3];
    const { director } = directorWith({ law: idleLawPorts() });
    director.step(FRAME_SECONDS);
    const crowd = director["crowd"]!;
    const said = (actor: number, step: number, seconds = crowd.crowdSeconds): boolean => crowd.raiseEvent(EVENT_KIND.chaseStep, chaseSubject(actor, step, WHY.fired), seconds);
    said(CHASED, CHASE_STEP.backup);
    said(LET_GO, CHASE_STEP.backup);
    said(LET_GO, CHASE_STEP.none);
    // His clock was behind the host's when the host left.
    said(CHASED_AHEAD, CHASE_STEP.backup, crowd.crowdSeconds + 1);
    const words = (actor: number): { step: number; seconds: number }[] => {
      const log = crowd.eventLog();
      const heard: { step: number; seconds: number }[] = [];
      for (let at = 0; at < log.length; at += EVENT_TRIPLE) if (log[at] === EVENT_KIND.chaseStep && actorOfChase(log[at + 1]!) === actor) heard.push({ step: log[at + 1]! % CHASE_STEP_STRIDE, seconds: log[at + 2]! });
      return heard;
    };
    director["law"]!.dispose();
    director["law"] = director["makeLaw"](map, crowd, 1, director["gaze"]!);
    for (let step = 0; step < 2 / FRAME_SECONDS; step++) director.step(FRAME_SECONDS);
    for (const actor of [CHASED, LET_GO, CHASED_AHEAD]) {
      const [first, last, ...more] = words(actor);
      expect(first?.step, `player ${actor}: control, the old host's word`).toBe(CHASE_STEP.backup);
      expect(last?.step, `player ${actor}: over`).toBe(CHASE_STEP.none);
      expect(more, `player ${actor}: said once`).toHaveLength(0);
      if (actor !== LET_GO) expect(last!.seconds, `player ${actor}: after it`).toBeGreaterThan(first!.seconds);
    }
  });
});
