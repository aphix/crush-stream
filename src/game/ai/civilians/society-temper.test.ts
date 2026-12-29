import { describe, expect, it } from "vitest";
import { hypot2 } from "../../kernel/physics-core.js";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_KIND, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { ACTIVITY } from "./civilian-activity.ts";
import { DECISION_HZ, EVENT_KIND, EVENT_LEAD_TICKS, FIGHT_TICKS, NEVER_TICK, PURPOSE, RESIDENT_FLOAT, RESIDENT_FLOAT_STRIDE, RESIDENT_INT } from "./civilian-constants.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import { MARK, marksWord } from "./civilian-marks.ts";
import { historyLines } from "./civilian-mood.ts";
import type { CityState } from "./civilian-state.ts";
import { TRAIT, traitOf } from "./civilian-traits.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { temperOf } from "./society-reactions.ts";
import { newCast, societyMap } from "./society-scenes.test-util.ts";
import { intAt, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";

const NOON = 12;
const DOOR = placeIn(societyMap, "Rowhome A1-1");
const ELSEWHERE = placeIn(societyMap, "Rowhome B2-1");
/** Pushes and fights are this many ticks apart, so each has its own draws, and all on one day: a birthday would make other people of them. */
const APART = 6;
const STAY = 200;
const reading = new ActivityReading();

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

function activityAt(state: CityState, resident: number, tick: number, after: number): number {
  readActivity(state, resident, tick / DECISION_HZ + after, reading);
  return reading.code;
}

type Outcome = { state: CityState; bystander: number; pair: readonly [number, number]; began: number; joined: boolean; parted: boolean };

/** Where a fight is, where its bystander sits, and where everybody else is. */
type Scene = { map: OpenWorldMap; door: number; seat: number; elsewhere: number };
const BESIDE: Scene = { map: societyMap, door: DOOR, seat: DOOR, elsewhere: ELSEWHERE };

/** A fight between two others at a door, `count` times, each before one bystander who sits out beside them (or where `scene` says): a different one every time, all strangers to the two. */
function fightsWithABystander(count: number, { map, door, seat, elsewhere }: Scene = BESIDE): Outcome[] {
  return Array.from({ length: count }, (_, at) => {
    const cast = newCast(NOON, map);
    const { state, resident, neighbour } = cast;
    const bystanders = stageByTrait(state, cast.tick, elsewhere, TRAIT.aggression).filter((other) => other !== resident && other !== neighbour);
    const bystander = bystanders[at % bystanders.length]!;
    const tick = cast.tick + at * APART;
    for (const person of [resident, neighbour]) stageResident(state, person, { place: door, home: elsewhere, tick, nextDecision: tick + STAY, purpose: PURPOSE.loiter });
    stageResident(state, bystander, { place: seat, tick, nextDecision: tick + STAY, purpose: PURPOSE.stoopSit });
    queueEvents(state, tick, [EVENT_KIND.fight, neighbour, tick / DECISION_HZ, EVENT_KIND.alongside, resident, tick / DECISION_HZ]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    return {
      state,
      bystander,
      pair: [resident, neighbour],
      began: tick + EVENT_LEAD_TICKS,
      joined: intAt(state, bystander, RESIDENT_INT.fightTick) !== NEVER_TICK,
      parted: intAt(state, bystander, RESIDENT_INT.legPurpose) === PURPOSE.partFight,
    };
  });
}

describe("given two hundred fights at a house, each in front of somebody who sits out at the next one", () => {
  // mutation: sed -i 's/^const PART_METRES = 4;/const PART_METRES = 40;/' src/game/ai/civilians/society-reactions.ts
  // mutation: sed -i 's/^  if (isThere \&\& isOutOfDoors(state, resident) \&\& drawnAt(/  if (isThere \&\& false \&\& drawnAt(/' src/game/ai/civilians/society-reactions.ts
  it("when it begins, then nobody comes over to part the two, through both front steps, though some join in", () => {
    const map = buildOpenWorldMap(layOutLots());
    const houses = map.places.flatMap((place, at) => (place.kind === PLACE_KIND.home && place.host === undefined && place.doorNode >= 0 ? [at] : []));
    const metres = (one: number, other: number): number => hypot2(map.places[one]!.doorX - map.places[other]!.doorX, map.places[one]!.doorZ - map.places[other]!.doorZ);
    const door = houses[0]!;
    const seat = houses.find((other) => other !== door && metres(door, other) < 6)!;
    expect(metres(door, seat), "control: metres to the next house's door").toBeGreaterThan(4);
    const outcomes = fightsWithABystander(200, { map, door, seat, elsewhere: houses.find((other) => metres(door, other) > 100)! });
    expect(outcomes.filter((outcome) => outcome.joined).length, "control: joined in").toBeGreaterThan(0);
    expect(outcomes.filter((outcome) => outcome.parted).length, "came over to part them").toBe(0);
  });
});

describe("given two hundred fights, each in front of somebody who sits out beside it", () => {
  const outcomes = fightsWithABystander(200);
  const joined = outcomes.filter((outcome) => outcome.joined);
  const parted = outcomes.filter((outcome) => outcome.parted);
  const neither = outcomes.filter((outcome) => !outcome.joined && !outcome.parted);
  const meanOf = (group: readonly Outcome[], trait: number): number => mean(group.map((outcome) => traitOf(outcome.state, outcome.bystander, trait)));

  it("when it begins, then most do not step in, a few join in and more part the two: the quarrelsome join, the generous part", () => {
    expect(joined.length, "joined in").toBeGreaterThan(3);
    expect(parted.length, "parted them").toBeGreaterThan(joined.length);
    expect(neither.length, "neither").toBeGreaterThan(100);
    expect(meanOf(joined, TRAIT.aggression) - meanOf(neither, TRAIT.aggression), "how much more quarrelsome those who joined are").toBeGreaterThan(0.04);
    expect(meanOf(parted, TRAIT.generosity) - meanOf(neither, TRAIT.generosity), "how much more generous those who parted them are").toBeGreaterThan(0.03);
  });

  // mutation: sed -i 's/ \&\& scratch.tick < intAt(state, resident, RESIDENT_INT.fightPartedTick)//' src/game/ai/civilians/society-activity.ts
  it("when somebody parts them, then they stop after the first blows, and with nobody to, they go on", () => {
    const late = (FIGHT_TICKS - 2) / DECISION_HZ;
    for (const { state, pair, began } of parted) {
      expect(activityAt(state, pair[0], began, 0.3), "the starter as it begins").toBe(ACTIVITY.swing);
      for (const fighter of pair) expect(activityAt(state, fighter, began, late), "a fighter a second before the end, parted").toBe(ACTIVITY.idle);
      const { bystander } = outcomes.find((outcome) => outcome.state === state)!;
      expect(historyLines(state, bystander)[0], "the newest line of who parted them").toContain("broke up a fight outside");
      expect(marksWord(state, bystander, began) & MARK.bandage, "who parted them caught a blow").toBe(MARK.bandage);
    }
    const [left] = neither;
    expect(left!.pair.map((fighter) => activityAt(left!.state, fighter, left!.began, late)).includes(ACTIVITY.idle), "a fighter idle a second before the end, left to it").toBe(false);
  });

  // mutation: sed -i 's/ || intAt(state, partner, RESIDENT_INT.fightPartner) !== resident;/;/' src/game/ai/civilians/society-activity.ts
  it("when somebody joins in, then they are the one who swings, and the one they went for has a black eye", () => {
    for (const { state, bystander, began } of joined) {
      const against = intAt(state, bystander, RESIDENT_INT.fightPartner);
      expect(activityAt(state, bystander, began, 0.3), "what the third does at the first blow").toBe(ACTIVITY.swing);
      expect(marksWord(state, against, began) & MARK.blackEye, "before the blow").toBe(0);
      expect(marksWord(state, against, began + 2) & MARK.blackEye, "after it").toBe(MARK.blackEye);
    }
  });
});

/** How many of `count` shoves of `victim` by `other`, both out at a door, became a fight, and how many sent the other one running home. */
function shoves(state: CityState, from: number, victim: number, other: number, count: number): { fights: number; ran: number } {
  const out = { fights: 0, ran: 0 };
  for (let shove = 0; shove < count; shove++) {
    const tick = from + shove * APART;
    for (const person of [victim, other]) stageResident(state, person, { place: DOOR, home: ELSEWHERE, tick, nextDecision: tick + STAY, purpose: PURPOSE.loiter });
    state.events.length = 0;
    queueEvents(state, tick, [EVENT_KIND.push, victim, tick / DECISION_HZ, EVENT_KIND.alongside, other, tick / DECISION_HZ]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    if (intAt(state, victim, RESIDENT_INT.fightTick) !== NEVER_TICK) out.fights++;
    if (intAt(state, other, RESIDENT_INT.legPurpose) === PURPOSE.flee) out.ran++;
  }
  return out;
}

describe("given people of every temper", () => {
  const cast = newCast(NOON);
  const { state, tick } = cast;
  const tempers = stageByTrait(state, tick, ELSEWHERE, TRAIT.aggression);
  const [meek, middling, fierce] = [tempers[0]!, tempers[tempers.length >> 1]!, tempers[tempers.length - 1]!];

  it("when each is shoved two hundred times by the same person, then the fierce one fights far more often than the meek one", () => {
    const calm = shoves(state, tick, meek, middling, 200).fights;
    const wild = shoves(state, tick, fierce, middling, 200).fights;
    expect(wild, "fights of the fierce one").toBeGreaterThan(20);
    expect(calm, "fights of the meek one").toBeLessThan(wild / 3);
  });

  it("when one is drunk, or at the end of their rope, then they are readier to fight than sober and at ease", () => {
    stageResident(state, middling, { place: DOOR, tick, nextDecision: tick + STAY });
    const plain = temperOf(state, middling, tick);
    state.floats[middling * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = 0.6;
    const drunk = temperOf(state, middling, tick);
    state.floats[middling * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.drunk] = 0;
    state.floats[middling * RESIDENT_FLOAT_STRIDE + RESIDENT_FLOAT.stress] = 0.9;
    const stressed = temperOf(state, middling, tick);
    expect(drunk, "drunk").toBeGreaterThan(1.5 * plain);
    expect(stressed, "stressed").toBeGreaterThan(1.3 * plain);
  });

  // mutation: sed -i 's/ > COWARD_GAP \&\& drunkOf/ > 9 \&\& drunkOf/' src/game/ai/civilians/society-reactions.ts
  it("when one who is all nerves and no temper shoves the fierce one, then they run home instead of fighting; someone middling stays and fights", () => {
    const nerve = (resident: number): number => traitOf(state, resident, TRAIT.aggression) - traitOf(state, resident, TRAIT.neuroticism);
    const timid = tempers.reduce((least, person) => (nerve(person) < nerve(least) ? person : least));
    const against = shoves(state, tick, fierce, timid, 100);
    expect(against.fights, "fights with the timid one").toBe(0);
    expect(against.ran, "times the timid one ran").toBeGreaterThan(5);
    const stood = shoves(state, tick, fierce, middling, 100);
    expect(stood.ran, "times someone middling ran").toBe(0);
    expect(stood.fights, "fights with someone middling").toBeGreaterThan(5);
  });
});
