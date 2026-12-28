import { describe, expect, it } from "vitest";
import { buildFixtureMap } from "../civilians/civilian-graph.test-util.ts";
import { newCrowd } from "../civilians/civilian-crowd.test-util.ts";
import { CRIME_KIND, DECISION_HZ, EVENT_KIND, FLAG, NEVER_TICK, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, WITNESS_RADIUS } from "../civilians/civilian-constants.ts";
import { queueEvents } from "../civilians/civilian-events.ts";
import { ADULT_AGE } from "../civilians/civilian-ages.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { StateOffenceSource } from "./state-offence-source.ts";

const map = buildFixtureMap();
const CRIMINAL = 0;
const NEAR_CALLER = 1;
const FAR_CALLER = 2;
const CRIME_TICK = 10;
const CALL_STARTS = 12;
const CALL_ENDS = 20;

/** Row `field` of resident `resident` in the society's rows. */
function setInt(ints: Int32Array, resident: number, field: number, value: number): void {
  ints[resident * RESIDENT_INT_STRIDE + field] = value;
}

/** The society with resident 0 a criminal who robbed place 0 at tick 10, and a witness at that place phoning it in from tick 12 to tick 20. */
function robbery() {
  const crowd = newCrowd(map);
  const { ints } = crowd.state;
  const { placeX, placeZ } = crowd.state.index;
  const scene = 0;
  let far = -1;
  for (let place = 0; place < map.places.length; place++) {
    if (map.places[place]!.doorNode >= 0 && hypot2(placeX[place]! - placeX[scene]!, placeZ[place]! - placeZ[scene]!) > WITNESS_RADIUS) far = place;
  }
  expect(far, "the fixture has a place out of a witness's reach").toBeGreaterThan(0);
  setInt(ints, CRIMINAL, RESIDENT_INT.crimeTick, CRIME_TICK);
  setInt(ints, CRIMINAL, RESIDENT_INT.crimeKind, CRIME_KIND.theft);
  setInt(ints, CRIMINAL, RESIDENT_INT.crimePlace, scene);
  setInt(ints, NEAR_CALLER, RESIDENT_INT.legPurpose, PURPOSE.report);
  setInt(ints, NEAR_CALLER, RESIDENT_INT.place, scene);
  setInt(ints, NEAR_CALLER, RESIDENT_INT.departTick, CALL_STARTS);
  setInt(ints, NEAR_CALLER, RESIDENT_INT.nextDecisionTick, CALL_ENDS);
  setInt(ints, FAR_CALLER, RESIDENT_INT.legPurpose, PURPOSE.report);
  setInt(ints, FAR_CALLER, RESIDENT_INT.place, far);
  setInt(ints, FAR_CALLER, RESIDENT_INT.departTick, CALL_STARTS);
  setInt(ints, FAR_CALLER, RESIDENT_INT.nextDecisionTick, CALL_ENDS - 5);
  return { crowd, ints, source: new StateOffenceSource(crowd, map), far };
}

describe("the law reads a witness's call off the society's rows", () => {
  it("takes the end of the call of a witness near the crime and ignores one who phones from beyond sight of it", () => {
    const { source } = robbery();
    expect(source.reportDoneTick(CRIMINAL), "the near witness's call ends").toBe(CALL_ENDS);
  });

  it("ignores a call that began before the crime, and says none when nobody phones", () => {
    const { source, ints } = robbery();
    setInt(ints, NEAR_CALLER, RESIDENT_INT.departTick, CRIME_TICK - 1);
    expect(source.reportDoneTick(CRIMINAL), "an old call").toBe(NEVER_TICK);
    setInt(ints, NEAR_CALLER, RESIDENT_INT.departTick, CALL_STARTS);
    setInt(ints, NEAR_CALLER, RESIDENT_INT.legPurpose, PURPOSE.report + 1);
    expect(source.reportDoneTick(CRIMINAL), "no one phoning").toBe(NEVER_TICK);
  });

  it("says none for a resident with no offence", () => {
    const { source } = robbery();
    expect(source.reportDoneTick(NEAR_CALLER)).toBe(NEVER_TICK);
  });
});

describe("given people of every age", () => {
  it("when the law asks who may be stopped, then it is told so from 18 on, and not of a baby or a teenager", () => {
    const { crowd, ints, source } = robbery();
    // The fixture's resident 0 is a named one.
    setInt(ints, CRIMINAL, RESIDENT_INT.flags, 0);
    const grownUp = [0, 5, ADULT_AGE - 1, ADULT_AGE, 80].filter((age) => {
      crowd.poses.age[CRIMINAL] = age;
      return source.mayBeStopped(CRIMINAL);
    });
    expect(grownUp.join(), "ages the law may stop").toBe(`${ADULT_AGE},80`);
  });

  // mutation: sed -i 's/ \&\& (this.int(resident, RESIDENT_INT.flags) \& FLAG.cast) === 0;/;/' src/game/ai/openworld-crime/state-offence-source.ts
  it("when the law asks of a named resident, whose walk the city never holds, or of a cat of twenty, then neither may be stopped", () => {
    const { crowd, ints, source } = robbery();
    crowd.poses.age[CRIMINAL] = 20;
    setInt(ints, CRIMINAL, RESIDENT_INT.flags, FLAG.cast);
    expect(source.mayBeStopped(CRIMINAL), "a named resident").toBe(false);
    setInt(ints, CRIMINAL, RESIDENT_INT.flags, 0);
    expect(source.mayBeStopped(CRIMINAL), "control: a person of that age").toBe(true);
    setInt(ints, CRIMINAL, RESIDENT_INT.species, SPECIES.cat);
    expect(source.mayBeStopped(CRIMINAL), "a cat").toBe(false);
  });
});

describe("given a suspect a car has just run down, whose row does not say so yet", () => {
  // mutation: sed -i 's/ \&\& !event.reactionDone) return true;/ \&\& event.reactionDone) return true;/' src/game/ai/civilians/civilian-state.ts
  it("when the law asks, then she is knocked down from the moment it is told, and nobody else is", () => {
    const { crowd, ints, source } = robbery();
    const tick = crowd.state.nextTick;
    expect(source.knocked(CRIMINAL), "before the car").toBe(false);
    queueEvents(crowd.state, tick, [EVENT_KIND.knock, CRIMINAL, tick / DECISION_HZ]);
    expect(ints[CRIMINAL * RESIDENT_INT_STRIDE + RESIDENT_INT.flags]! & FLAG.hurt, "control: hurt in her row").toBe(0);
    expect(source.knocked(CRIMINAL), "once the car has hit her").toBe(true);
    expect(source.knocked(NEAR_CALLER), "the witness").toBe(false);
  });
});

describe("given a resident not drawn, still walking out of one place on a leg to another", () => {
  it("when the law asks where she stands, then before her leg sets off she is at the door of the place she is leaving, and after it at her destination's", () => {
    const { crowd, ints, source, far } = robbery();
    const walker = 3;
    const leaving = 0;
    setInt(ints, walker, RESIDENT_INT.crimeTick, NEVER_TICK);
    setInt(ints, walker, RESIDENT_INT.fightTick, NEVER_TICK);
    setInt(ints, walker, RESIDENT_INT.fromPlace, leaving);
    setInt(ints, walker, RESIDENT_INT.place, far);
    setInt(ints, walker, RESIDENT_INT.pathCount, 3);
    setInt(ints, walker, RESIDENT_INT.departTick, 100);
    expect(crowd.poses.shown[walker], "control: not drawn").toBe(0);
    const spot = { x: 0, z: 0 };
    expect(source.standing(walker, 40, spot), "she stands somewhere while walking out").toBe(true);
    expect([spot.x, spot.z].join(","), "while walking out: the door she is leaving").toBe([map.places[leaving]!.doorX, map.places[leaving]!.doorZ].join(","));
    expect(source.standing(walker, 60, spot), "she stands somewhere once on her leg").toBe(true);
    expect([spot.x, spot.z].join(","), "once her leg has set off: her destination's door").toBe([map.places[far]!.doorX, map.places[far]!.doorZ].join(","));
  });
});
