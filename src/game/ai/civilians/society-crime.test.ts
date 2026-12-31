import { describe, expect, it } from "vitest";
import { PLACE_KIND } from "../../world/openworld/walk-graph.ts";
import { PLACE_NAMES } from "./civilian-cast.ts";
import { CRIME_KIND, CRIME_LAG_TICKS, DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FIGHT_BACK_TICKS, FLAG, JAIL_TICKS, NEED, NEVER_TICK, NO_PLACE, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT, RESIDENT_INT_STRIDE, TICKS_PER_GAME_HOUR, WANTED_TICKS } from "./civilian-constants.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { applyReactionEvents, queueEvents, spotSubject } from "./civilian-events.ts";
import { buildingLines, historyLines, moodOf, residentNameText } from "./civilian-mood.ts";
import { EVENT_CODE, MOOD } from "./civilian-names.ts";
import { runTicks, stateDigest } from "./civilian-run.test-util.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { decideResident, sendResidentTo } from "./civilian-plan.ts";
import { LegPose, legPose } from "./civilian-leg.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { CrimeDesk, crimePlaceOf, isWanted } from "./society-crime.ts";
import { expireWanted } from "./society-reactions.ts";
import { newCast, societyMap, type Cast } from "./society-scenes.test-util.ts";
import { buildSocietyMap, intAt, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";
import { TRAIT } from "./civilian-traits.ts";
import { detCos, hypot2 } from "../../kernel/physics-core.js";

const NOON = 12;
const MORNING = 8;
const BODEGA = placeIn(societyMap, PLACE_NAMES.bodega);
const HOME_A1 = placeIn(societyMap, "Rowhome A1-1");
const HOME_A1_NEXT = placeIn(societyMap, "Rowhome A1-2");
/** A crime scene: the criminal dwelling at the bodega with the crime due in `CRIME_LAG_TICKS`, a clerk at home, and the dwelling that ends well after the event lands. */
const CRIME_DWELL = 30;

function crimeScene(): Cast {
  const cast = newCast(NOON);
  const { state, tick } = cast;
  state.headcount[BODEGA] = 1;
  stageResident(state, cast.resident, { place: BODEGA, home: HOME_A1, tick, nextDecision: tick + CRIME_DWELL, flags: FLAG.criminal, purpose: PURPOSE.shoplift });
  stageResident(state, cast.neighbour, { place: HOME_A1_NEXT, tick, work: BODEGA, nextDecision: tick + 1000 });
  return cast;
}

function sinceCrimeDue(cast: Cast): number {
  return cast.tick + CRIME_LAG_TICKS;
}

/** The host raises the crime when it is due: posted at `post` with the tick it happened at, the one it was due. */
function raiseCrime(cast: Cast, post: number): void {
  const happened = sinceCrimeDue(cast);
  queueEvents(cast.state, post, [EVENT_KIND.crime, cast.resident, happened / 2]);
}

describe("given a criminal at a shop and the host's desk", () => {
  it("when the lag after arriving has passed, then the crime is due once, and the brain commits nothing until the host raises it", () => {
    const cast = crimeScene();
    const desk = new CrimeDesk(cast.state.capacity);
    const due = new Int32Array(cast.state.capacity);
    expect(desk.collect(cast.state, sinceCrimeDue(cast) - 1, due), "due crimes the tick before the lag").toBe(0);
    expect(desk.collect(cast.state, sinceCrimeDue(cast), due), "due crimes at the lag").toBe(1);
    expect(due[0], "who is due").toBe(cast.resident);
    expect(desk.collect(cast.state, sinceCrimeDue(cast) + 1, due), "due crimes a tick later, after it was listed").toBe(0);
    applyReactionEvents(cast.state, sinceCrimeDue(cast) + EVENT_LEAD_TICKS);
    expect(intAt(cast.state, cast.resident, RESIDENT_INT.crimeTick), "tick of an open crime with no event").toBe(NEVER_TICK);
  });

  it("when the victim of a mugging has gone in, then there is nothing due, and when they are out on their stoop it is", () => {
    const cast = crimeScene();
    const { state, resident, victim } = cast;
    stageResident(state, resident, { place: HOME_A1_NEXT, home: HOME_A1, tick: cast.tick, nextDecision: cast.tick + CRIME_DWELL, flags: FLAG.criminal, purpose: PURPOSE.mug });
    state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeVictim] = victim;
    const due = new Int32Array(state.capacity);
    stageResident(state, victim, { place: HOME_A1_NEXT, tick: cast.tick, nextDecision: cast.tick + 1000 });
    expect(new CrimeDesk(state.capacity).collect(state, sinceCrimeDue(cast), due), "due while the victim is indoors").toBe(0);
    stageResident(state, victim, { place: HOME_A1_NEXT, tick: cast.tick, nextDecision: cast.tick + 1000, purpose: PURPOSE.stoopSit });
    expect(new CrimeDesk(state.capacity).collect(state, sinceCrimeDue(cast), due), "due while the victim is out on their stoop").toBe(1);
  });

  // mutation: sed -i 's/ || isOffStreet(state, resident, tick)) continue;/) continue;/' src/game/ai/civilians/society-crime.ts
  it("when a car ran the criminal down a tick before the crime is due, then there is nothing due, though the society has not heard of it yet", () => {
    const { state, resident, ...cast } = crimeScene();
    const due = cast.tick + CRIME_LAG_TICKS;
    queueEvents(state, due, [EVENT_KIND.knock, resident, (due - 1) / 2]);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.hurt, "control: her row does not say so yet").toBe(0);
    expect(new CrimeDesk(state.capacity).collect(state, due, new Int32Array(state.capacity)), "due crimes").toBe(0);
  });

  // mutation: sed -i '/^      if (isPending(state, EVENT_KIND.crime, resident)) continue;$/d' src/game/ai/civilians/society-crime.ts
  it("when a guest takes the city over between the host raising the crime and the society hearing of it, then his own desk does not raise it again", () => {
    const cast = crimeScene();
    const takenOver = sinceCrimeDue(cast) + 2;
    raiseCrime(cast, takenOver);
    expect(new CrimeDesk(cast.state.capacity).collect(cast.state, takenOver, new Int32Array(cast.state.capacity)), "due crimes").toBe(0);
    expect(new CrimeDesk(cast.state.capacity).collect(crimeScene().state, takenOver, new Int32Array(cast.state.capacity)), "control: due with none raised").toBe(1);
  });

  // mutation: sed -i 's/tick + EVENT_LEAD_TICKS >= ints\[base + RESIDENT_INT.nextDecisionTick\]!) continue;/tick >= ints[base + RESIDENT_INT.nextDecisionTick]!) continue;/' src/game/ai/civilians/society-crime.ts
  it("when she leaves before the crime would reach the society, then there is nothing due, and with a tick more of her stay there is", () => {
    for (const [left, count] of [[EVENT_LEAD_TICKS, 0], [EVENT_LEAD_TICKS + 1, 1]] as const) {
      const cast = crimeScene();
      const { state, resident } = cast;
      const due = sinceCrimeDue(cast);
      state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.nextDecisionTick] = due + left;
      expect(new CrimeDesk(state.capacity).collect(state, due, new Int32Array(state.capacity)), `due crimes ${left} ticks before she leaves`).toBe(count);
      raiseCrime(cast, due + 5);
      applyReactionEvents(state, due + EVENT_LEAD_TICKS);
      if (count === 1) expect(isWanted(state, resident, due + EVENT_LEAD_TICKS), "control: the crime is done").toBe(true);
    }
  });
});

describe("given a mugger at a door and her victim still walking out of it on a leg to the bodega", () => {
  it("when the crime comes due, then the victim counts as at the door she is leaving, and not at the bodega she is walking to", () => {
    const dueFor = (target: number): number => {
      const cast = crimeScene();
      const { state, resident, victim } = cast;
      const due = sinceCrimeDue(cast);
      stageResident(state, resident, { place: target, home: HOME_A1, tick: cast.tick, nextDecision: cast.tick + CRIME_DWELL, flags: FLAG.criminal, purpose: PURPOSE.mug });
      state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeVictim] = victim;
      stageResident(state, victim, { place: BODEGA, tick: cast.tick, nextDecision: cast.tick + 1000, purpose: PURPOSE.loiter });
      for (const [field, value] of [[RESIDENT_INT.fromPlace, HOME_A1_NEXT], [RESIDENT_INT.pathCount, 3], [RESIDENT_INT.departTick, due + 10], [RESIDENT_INT.arriveTick, due + 100]] as const) state.ints[victim * RESIDENT_INT_STRIDE + field] = value;
      return new CrimeDesk(state.capacity).collect(state, due, new Int32Array(state.capacity));
    };
    expect(dueFor(HOME_A1_NEXT), "a mugging at the door she is walking out of").toBe(1);
    expect(dueFor(BODEGA), "a mugging at the bodega she has not reached").toBe(0);
  });
});

describe("given the host raises a crime four ticks after it happened", () => {
  const cast = crimeScene();
  const { state, resident } = cast;
  const happened = sinceCrimeDue(cast);
  const door = societyMap.places[BODEGA]!.doorNode;
  raiseCrime(cast, happened + 4);
  applyReactionEvents(state, happened + EVENT_LEAD_TICKS - 1);
  const tickBefore = { crime: intAt(state, resident, RESIDENT_INT.crimeTick), fear: state.fear[door] };
  applyReactionEvents(state, happened + EVENT_LEAD_TICKS);

  it("when the reaction tick comes, then the criminal is wanted for a game day from the tick it happened, and not before", () => {
    expect(tickBefore.crime, "crime the tick before").toBe(NEVER_TICK);
    expect(intAt(state, resident, RESIDENT_INT.crimeTick), "tick the crime began").toBe(happened);
    expect(intAt(state, resident, RESIDENT_INT.crimeKind), "kind of crime").toBe(CRIME_KIND.theft);
    expect(crimePlaceOf(state, resident), "place of the crime").toBe(BODEGA);
    expect(isWanted(state, resident, happened + EVENT_LEAD_TICKS), "wanted at once").toBe(true);
    expect(isWanted(state, resident, happened + WANTED_TICKS), "wanted when the game day is up").toBe(false);
    expect(historyLines(state, resident)[0], "the criminal's newest line").toBe("lifted something from Bodega Supreme");
  });

  it("when the reaction tick comes, then the corner is feared and the shop's clerk is angry, and not before", () => {
    expect(tickBefore.fear, "fear at the shop's door the tick before").toBe(0);
    expect(state.fear[door], "fear at the shop's door").toBeGreaterThan(0.5);
    expect(historyLines(state, cast.neighbour)[0], "the clerk's newest line").toBe("Bodega Supreme was robbed");
    expect(moodOf(state, cast.neighbour, happened + EVENT_LEAD_TICKS + 1), "the clerk's mood").toBe(MOOD.angry);
  });

  it("when a game day has passed, then the wanted spell is over and the open crime with it", () => {
    expireWanted(state, happened + WANTED_TICKS - 1);
    expect(crimePlaceOf(state, resident), "place of the open crime the tick before").toBe(BODEGA);
    expireWanted(state, happened + WANTED_TICKS);
    expect(crimePlaceOf(state, resident), "place of the open crime when the day is up").toBe(NO_PLACE);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.wanted, "wanted flag when the day is up").toBe(0);
  });
});

describe("given a crime heard by a host at the tick it happened and by a peer ten ticks later", () => {
  it("when both have run past the reaction, then their states are the same", () => {
    const hostScene = crimeScene();
    const peerScene = crimeScene();
    const happened = sinceCrimeDue(hostScene);
    raiseCrime(hostScene, happened);
    for (let tick = happened - 1; tick < happened + 40; tick++) {
      if (tick === happened + 10) raiseCrime(peerScene, tick);
      for (const scene of [hostScene, peerScene]) applyReactionEvents(scene.state, tick);
    }
    expect(stateDigest(peerScene.state), "state of the late peer past the reaction").toBe(stateDigest(hostScene.state));
    expect(crimePlaceOf(peerScene.state, peerScene.resident), "the crime reached the peer").toBe(BODEGA);
  });
});

describe("given a wanted criminal busted by the police", () => {
  const cast = crimeScene();
  const { state, resident } = cast;
  const happened = sinceCrimeDue(cast);
  raiseCrime(cast, happened + 4);
  applyReactionEvents(state, happened + EVENT_LEAD_TICKS);
  const bustAt = happened + EVENT_LEAD_TICKS + 4;
  queueEvents(state, bustAt, [EVENT_KIND.bust, resident, bustAt / 2]);

  it("when the bust is queued, then they are off the street at once for the jail's length", () => {
    expect(state.hiddenFromTick[resident], "tick they leave the street").toBe(bustAt);
    expect(state.hiddenUntilTick[resident], "tick they are back").toBe(bustAt + JAIL_TICKS);
  });

  it("when its tick comes, then they are in custody, no longer wanted, the crime cleared, until the jail time is up, and then home with a line saying so", () => {
    applyReactionEvents(state, bustAt + EVENT_LEAD_TICKS);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "custody flag").toBe(FLAG.custody);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.wanted, "wanted flag").toBe(0);
    expect(intAt(state, resident, RESIDENT_INT.crimeTick), "crime tick").toBe(NEVER_TICK);
    expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick), "tick they are let out").toBe(bustAt + JAIL_TICKS);
    expect(historyLines(state, resident)[0], "the newest line").toBe("was arrested for stealing from a shop outside Bodega Supreme");
    decideResident(state, resident, bustAt + JAIL_TICKS);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "custody flag after the release").toBe(0);
    expect(historyLines(state, resident), "lines after the release").toContain("was let out of custody");
  });
});

const STATION_SPEC = { name: PLACE_NAMES.policeStation, kind: PLACE_KIND.work, block: "B2", sector: "police" };
const stationCity = buildSocietyMap([STATION_SPEC]);
const STATION = placeIn(stationCity, PLACE_NAMES.policeStation);

/** The criminal of `crimeScene` on a map with a police station, busted at the tick returned. */
function bustedInStationCity(): { cast: Cast; bustAt: number } {
  const cast = newCast(NOON, stationCity);
  const { state, tick } = cast;
  state.headcount[BODEGA] = 1;
  stageResident(state, cast.resident, { place: BODEGA, home: HOME_A1, tick, nextDecision: tick + CRIME_DWELL, flags: FLAG.criminal, purpose: PURPOSE.shoplift });
  raiseCrime(cast, sinceCrimeDue(cast) + 4);
  applyReactionEvents(state, sinceCrimeDue(cast) + EVENT_LEAD_TICKS);
  const bustAt = sinceCrimeDue(cast) + EVENT_LEAD_TICKS + 4;
  queueEvents(state, bustAt, [EVENT_KIND.bust, cast.resident, bustAt / 2]);
  applyReactionEvents(state, bustAt + EVENT_LEAD_TICKS);
  return { cast, bustAt };
}

describe("given a city with a police station and a wanted criminal busted by the police", () => {
  it("when the bust's tick comes, then they are held in the police station until the jail time is up, not at home", () => {
    const { cast, bustAt } = bustedInStationCity();
    const { state, resident } = cast;
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "custody flag").toBe(FLAG.custody);
    expect(intAt(state, resident, RESIDENT_INT.place), "where they are held").toBe(STATION);
    expect(intAt(state, resident, RESIDENT_INT.fromPlace), "where they came from").toBe(STATION);
    expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick), "tick they are let out").toBe(bustAt + JAIL_TICKS);
    expect(historyLines(state, resident)[0], "the newest line").toBe("was arrested for stealing from a shop outside Bodega Supreme");
  });

  it("when the jail time is up, then they walk home from the station, and are let out with a line saying so", () => {
    const { cast, bustAt } = bustedInStationCity();
    const { state, resident } = cast;
    const letOutAt = bustAt + JAIL_TICKS;
    decideResident(state, resident, letOutAt);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "custody flag after the release").toBe(0);
    expect(intAt(state, resident, RESIDENT_INT.fromPlace), "the walk starts at the station").toBe(STATION);
    expect(intAt(state, resident, RESIDENT_INT.place), "the walk ends at home").toBe(HOME_A1);
    expect(intAt(state, resident, RESIDENT_INT.departTick), "leaves when let out").toBe(letOutAt);
    expect(intAt(state, resident, RESIDENT_INT.arriveTick), "a walk, not a jump").toBeGreaterThan(letOutAt);
    expect(historyLines(state, resident), "lines after the release").toContain("was let out of custody");
  });
});

/** A city where `resident` (not wanted) has a bust queued for the tick it is about to step. */
function bustOfTheInnocent(): Cast {
  const cast = newCast(NOON);
  stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, nextDecision: cast.tick + 1000 });
  cast.state.nextTick = cast.tick;
  queueEvents(cast.state, cast.tick, [EVENT_KIND.bust, cast.resident, cast.tick / 2]);
  return cast;
}

describe("given a bust raised for someone who is not wanted", () => {
  it("when one peer steps through its tick and another only applies those steps' answers, then neither holds them, and both hide them for the same window", () => {
    const stepped = bustOfTheInnocent();
    const mirrored = bustOfTheInnocent();
    for (let tick = stepped.tick; tick <= stepped.tick + EVENT_LEAD_TICKS; tick++) applyAnswer(mirrored.state, computeTick(stepped.state, tick));
    for (const { state, resident, tick } of [stepped, mirrored]) {
      expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "custody flag").toBe(0);
      expect(intAt(state, resident, RESIDENT_INT.nextDecisionTick), "tick their dwell ends").toBe(tick + 1000);
      expect(state.hiddenFromTick[resident], "tick they are hidden from").toBe(tick);
      expect(state.hiddenUntilTick[resident], "tick they are back").toBe(tick + JAIL_TICKS);
    }
  });
});

/** The share of `pushes` pushes between two residents of a middling temper at a door that became a fight, the pair calm or angry; `ages`: of the pushed one and the other. All on one day: nobody has a birthday between a push and what comes of it. */
function fightShare(pushes: number, angry: boolean, ages: readonly [number, number] = [30, 30]): number {
  const cast = newCast(MORNING);
  const { state } = cast;
  const tempers = stageByTrait(state, cast.tick, HOME_A1, TRAIT.aggression);
  const [resident, neighbour] = [tempers[tempers.length >> 1]!, tempers[(tempers.length >> 1) + 1]!];
  let fights = 0;
  for (let push = 0; push < pushes; push++) {
    const tick = cast.tick + 4 * push;
    for (const [at, person] of [resident, neighbour].entries()) stageResident(state, person, { place: HOME_A1, tick, age: ages[at]!, moodEvent: angry ? EVENT_CODE.stoopWrecked : 0 });
    state.events.length = 0;
    queueEvents(state, tick, [EVENT_KIND.push, resident, tick / 2, EVENT_KIND.alongside, neighbour, tick / 2]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    if (intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK) fights++;
  }
  return fights / pushes;
}

describe("given pushes between two residents, and a day of the city with none", () => {
  const PUSHES = 400;

  it("when 400 pushes between calm residents are rolled, then about an eighth of them become a fight", () => {
    const share = fightShare(PUSHES, false);
    expect(share, "share that became a fight").toBeGreaterThan(0.06);
    expect(share, "share that became a fight").toBeLessThan(0.2);
  });

  it("when the same pushes are between angry residents, then about half of them do", () => {
    const share = fightShare(PUSHES, true);
    expect(share, "share that became a fight").toBeGreaterThan(0.35);
    expect(share, "share that became a fight").toBeLessThan(0.6);
  });

  // mutation: sed -i 's/ \&\& ageOf(state, resident, dayOf(tick, state.startHour)) >= JOB_AGE//' src/game/ai/civilians/society-reactions.ts
  it("when either of two angry ones is under sixteen, then no push between them becomes a fight", () => {
    expect(fightShare(PUSHES, true, [15, 30]), "a boy is pushed").toBe(0);
    expect(fightShare(PUSHES, true, [30, 15]), "a boy pushes").toBe(0);
  });

  it("when a city lives a game day and a half with no push, knock or fight raised, then nobody is in a fight", () => {
    const state = newCast(NOON).state;
    runTicks(state, 3600);
    let fighters = 0;
    for (let resident = 0; resident < state.capacity; resident++) if (intAt(state, resident, RESIDENT_INT.alive) === 1 && intAt(state, resident, RESIDENT_INT.fightTick) !== NEVER_TICK) fighters++;
    expect(fighters, "residents in a fight").toBe(0);
  });
});

describe("given the host raises a fight between two residents at a door", () => {
  const cast = newCast(NOON);
  const { state, resident, neighbour } = cast;
  for (const person of [resident, neighbour]) stageResident(state, person, { place: HOME_A1, tick: cast.tick });
  queueEvents(state, cast.tick, [EVENT_KIND.fight, neighbour, cast.tick / 2, EVENT_KIND.alongside, resident, cast.tick / 2]);
  const at = cast.tick + EVENT_LEAD_TICKS;
  applyReactionEvents(state, at);

  it("when its reaction tick comes, then both are in it, each with the other, both wanted for it, and the activity codes are a fight's", () => {
    for (const [fighter, other] of [[resident, neighbour], [neighbour, resident]]) {
      expect(intAt(state, fighter!, RESIDENT_INT.fightPartner), "who they fight").toBe(other);
      expect(intAt(state, fighter!, RESIDENT_INT.legPurpose), "what they are doing").toBe(PURPOSE.fight);
      expect(intAt(state, fighter!, RESIDENT_INT.flags) & FLAG.wanted, "wanted for assault").toBe(FLAG.wanted);
      expect(intAt(state, fighter!, RESIDENT_INT.fightTick), "tick the fight began").toBe(at);
    }
  });

  it("when they are drawn a moment into it, then the one who started swings, the other is hit, a metre apart", () => {
    const first = new ActivityReading();
    const second = new ActivityReading();
    readActivity(state, resident, at / 2 + 0.3, first);
    readActivity(state, neighbour, at / 2 + 0.3, second);
    expect(first.code, "the starter's activity").toBe(ACTIVITY.swing);
    expect(second.code, "the other's activity").toBe(ACTIVITY.hit);
    expect(first.placed && second.placed, "the brain places both").toBe(true);
    expect(hypot2(first.x - second.x, first.z - second.z), "metres between them").toBeCloseTo(1, 3);
  });

  // mutation: sed -i 's/ \&\& !(partner >= 0 \&\& isOffStreet(state, partner, scratch.tick));/;/' src/game/ai/civilians/society-activity.ts
  it("when one is busted, then the other stops fighting at once, and is let go of the fight", () => {
    const reading = new ActivityReading();
    readActivity(state, neighbour, at / 2 + 0.3, reading);
    expect(reading.code, "control: what the other does before the arrest").toBe(ACTIVITY.hit);
    queueEvents(state, at, [EVENT_KIND.bust, resident, at / 2]);
    readActivity(state, neighbour, at / 2 + 0.3, reading);
    expect(reading.code, "what the other does once she is gone").toBe(ACTIVITY.idle);
    applyReactionEvents(state, at + EVENT_LEAD_TICKS);
    expect(intAt(state, resident, RESIDENT_INT.flags) & FLAG.custody, "the busted one's custody flag").toBe(FLAG.custody);
    expect(intAt(state, neighbour, RESIDENT_INT.fightTick), "the other's fight tick").toBe(NEVER_TICK);
  });
});

describe("given the host raises a fight between two residents on their walk", () => {
  it("when they are drawn a moment into it, then the two stand a metre apart along the way they were walking, facing each other, so passers go by beside them", () => {
    const cast = newCast(NOON);
    const { state, resident, neighbour } = cast;
    for (const person of [resident, neighbour]) {
      stageResident(state, person, { place: HOME_A1, tick: cast.tick });
      state.floats[person * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.pace] = 1.4;
      expect(sendResidentTo(state, person, cast.tick, placeIn(societyMap, "Perk Up Coffee"), NEED.food, 100), "both set out").toBe(true);
    }
    const raised = cast.tick + 20;
    const pose = new LegPose();
    expect(legPose(state, neighbour, raised / 2, pose), "control: on her walk when it is raised").toBe(true);
    expect(Math.abs(pose.dirZ), "control: her way is not along x, where a pair met at a door stands").toBeGreaterThan(0.5);
    queueEvents(state, raised, [EVENT_KIND.fight, neighbour, raised / 2, EVENT_KIND.alongside, resident, raised / 2]);
    const at = raised + EVENT_LEAD_TICKS;
    applyReactionEvents(state, at);
    const first = new ActivityReading();
    const second = new ActivityReading();
    readActivity(state, resident, (at + FIGHT_BACK_TICKS) / 2 + 0.3, first);
    readActivity(state, neighbour, (at + FIGHT_BACK_TICKS) / 2 + 0.3, second);
    expect(first.code, "control: the starter swings").toBe(ACTIVITY.swing);
    expect(Math.abs((first.x - second.x) * pose.dirZ - (first.z - second.z) * pose.dirX), "metres between them across her way").toBeLessThan(1e-2);
    expect(hypot2(first.x - second.x, first.z - second.z), "metres between them").toBeCloseTo(1, 3);
    expect(detCos(first.yaw - second.yaw), "they face each other").toBeCloseTo(-1, 3);
  });
});

describe("given a police board that asks DID YOU SEE IT?", () => {
  /** What looking at the crime's place says of the board `hours` after a crime for `purpose`, with sixteen people out at doors who can see it. */
  function boardAfter(purpose: number, hours: number): { line: string; callers: string[]; victim: string } {
    const cast = crimeScene();
    const { state, resident, victim, tick } = cast;
    const place = purpose === PURPOSE.mug ? HOME_A1_NEXT : BODEGA;
    if (purpose === PURPOSE.mug) {
      stageResident(state, resident, { place, home: HOME_A1, tick, nextDecision: tick + CRIME_DWELL, flags: FLAG.criminal, purpose });
      stageResident(state, victim, { place, tick, nextDecision: tick + 1000, purpose: PURPOSE.stoopSit });
      state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.crimeVictim] = victim;
    }
    const witnesses = Array.from({ length: 16 }, (_, at) => resident + 4 + at);
    for (const witness of witnesses) stageResident(state, witness, { place: purpose === PURPOSE.mug ? place : HOME_A1, tick, nextDecision: tick + 1000, purpose: PURPOSE.stoopSit });
    raiseCrime(cast, sinceCrimeDue(cast));
    const heard = sinceCrimeDue(cast) + EVENT_LEAD_TICKS;
    applyReactionEvents(state, heard);
    const callers = witnesses.filter((witness) => intAt(state, witness, RESIDENT_INT.legPurpose) === PURPOSE.report).map((witness) => residentNameText(state, witness));
    return { line: buildingLines(state, place, heard + hours * TICKS_PER_GAME_HOUR).lines.find((line) => line.includes("DID YOU SEE IT?")) ?? "no board", callers, victim: residentNameText(state, victim) };
  }

  // mutation: sed -i 's/ ?? findLogLine(state, cause.tick, (line) => line.code === EVENT_CODE.fought);/;/; s/TROUBLE_AT_PLACE.includes(line.code)/line.code === EVENT_CODE.fought/' src/game/ai/civilians/civilian-mood.ts
  it("when the place is looked at after a mugging, then the line says how long ago who was mugged and who called the police", () => {
    const { line, callers, victim } = boardAfter(PURPOSE.mug, 3);
    expect(callers.map((caller) => `a police board: DID YOU SEE IT? (3 hours ago: ${victim} was mugged outside Rowhome A1-2, and ${caller} called the police)`), line).toContain(line);
  });

  it("when a shop is looked at after a theft there, then the line says that it was robbed, and names no clerk as robbed", () => {
    const { line, callers } = boardAfter(PURPOSE.shoplift, 0);
    expect(callers.map((caller) => `a police board: DID YOU SEE IT? (less than an hour ago: ${PLACE_NAMES.bodega} was robbed, and ${caller} called the police)`), line).toContain(line);
  });
});

describe("given a crime at the bodega with sixteen people out at doors a short walk away", () => {
  const cast = crimeScene();
  const { state } = cast;
  const witnesses = Array.from({ length: 16 }, (_, at) => cast.resident + 3 + at);
  for (const witness of witnesses) stageResident(state, witness, { place: HOME_A1, tick: cast.tick, nextDecision: cast.tick + 1000, purpose: PURPOSE.stoopSit });
  const happened = sinceCrimeDue(cast);
  raiseCrime(cast, happened);
  applyReactionEvents(state, happened + EVENT_LEAD_TICKS);

  it("when it is somebody a player ran over on foot instead, then some of them phone the police, nobody runs from it, and she herself phones nobody", () => {
    const fallen = crimeScene();
    const others = Array.from({ length: 16 }, (_, at) => fallen.resident + 3 + at);
    for (const other of [fallen.resident, ...others]) stageResident(fallen.state, other, { place: HOME_A1, tick: fallen.tick, nextDecision: fallen.tick + 1000, purpose: PURPOSE.stoopSit });
    const { placeX, placeZ } = fallen.state.index;
    const at = fallen.tick / DECISION_HZ;
    const her = [EVENT_KIND.fell, fallen.resident, at, EVENT_KIND.spotX, spotSubject(placeX[HOME_A1]!), at, EVENT_KIND.spotZ, spotSubject(placeZ[HOME_A1]!), at];
    const callersOf = (events: number[]): number[] => {
      queueEvents(fallen.state, fallen.tick, events);
      applyReactionEvents(fallen.state, fallen.tick + EVENT_LEAD_TICKS);
      return [fallen.resident, ...others].filter((who) => intAt(fallen.state, who, RESIDENT_INT.legPurpose) === PURPOSE.report);
    };
    expect(callersOf(her), "callers when she fell by herself").toHaveLength(0);
    const callers = callersOf([...her, EVENT_KIND.walker, 0, at]);
    expect(callers.length, "callers when a player ran into her").toBeGreaterThan(0);
    expect(callers.includes(fallen.resident), "she herself").toBe(false);
    expect(others.filter((who) => historyLines(fallen.state, who)[0]?.startsWith("ran home from trouble")), "who ran home").toHaveLength(0);
  });

  it("when the reaction tick has come, then some of them report it, the rest run for home, and nobody does neither", () => {
    const reported = witnesses.filter((witness) => intAt(state, witness, RESIDENT_INT.legPurpose) === PURPOSE.report);
    const fled = witnesses.filter((witness) => historyLines(state, witness)[0]!.startsWith("ran home from trouble"));
    expect(reported.length, "witnesses who reported").toBeGreaterThan(0);
    expect(fled.length, "witnesses who ran home").toBeGreaterThan(0);
    expect(reported.length + fled.length, "witnesses who did either").toBe(witnesses.length);
  });
});
