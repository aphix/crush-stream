import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PARK_NAME } from "../../world/openworld/openworld-programme.ts";
import { cityDifference } from "./city-compare.test-util.ts";
import { packCity, takeCity } from "./city-snapshot.ts";
import { EVENT_KIND, EVENT_LEAD_TICKS, NEWS, NO_PLACE, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE, SPECIES, TICKS_PER_GAME_DAY } from "./civilian-constants.ts";
import { newCrowd } from "./civilian-crowd.test-util.ts";
import { ADULT_AGE } from "./civilian-ages.ts";
import { applyReactionEvents, queueEvents } from "./civilian-events.ts";
import { historyLines } from "./civilian-mood.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { ageOf, logHistory, residentName, type CityState } from "./civilian-state.ts";
import { bondOf, warmTo } from "./society-friends.ts";
import { stepGossip } from "./society-gossip.ts";
import { computeTick } from "./civilian-tick.ts";
import { applyAnswer } from "./civilian-wire.ts";
import { NOBODY, playerOwner } from "./dog-table.ts";
import { learn, memoryAt } from "./rumor-memory.ts";
import { NO_NEWS, RUMOR, RUMOR_SLOTS } from "./rumor-table.ts";
import { rumorLines } from "./rumor-words.ts";
import { isDwelling } from "./society-reactions.ts";
import { placeOfDeed, putNews } from "./society-rumors.ts";
import { createCityState, createResident } from "./society.ts";
import { stageResident } from "./society.test-util.ts";

const PEOPLE = 60;
const SEED = 5;
const PLAYER = playerOwner(0);
const map = buildOpenWorldMap(layOutLots());

const newCity = (): CityState => createCityState(SEED, map, PEOPLE);

/** The first `count` people of the city with no story of their own who are grown up. */
function people(state: CityState, count: number): number[] {
  const all = Array.from({ length: state.capacity - state.cast.length }, (_, at) => state.cast.length + at);
  const found = all.filter((resident) => {
    const base = resident * RESIDENT_INT_STRIDE;
    return state.ints[base + RESIDENT_INT.alive] === 1 && state.ints[base + RESIDENT_INT.species] === SPECIES.person && ageOf(state, resident, 0) >= ADULT_AGE;
  });
  if (found.length < count) throw new Error(`${found.length} people for ${count}`);
  return found.slice(0, count);
}

/** What `resident` knows: the slots of the table, each with whom she has it from. */
function known(state: CityState, resident: number): string {
  const memories = [0, 1, 2].map((at) => memoryAt(state, resident, at, { slot: -1, grown: 0, about: NOBODY, from: NOBODY })).filter(({ slot }) => slot >= 0);
  return memories.map(({ slot, from }) => (from === NOBODY ? `${slot} seen` : `${slot} from ${from}`)).join(", ");
}

const told = (state: CityState): number => Array.from({ length: RUMOR_SLOTS }, (_, slot) => slot).filter((slot) => state.rumors.isTold(slot)).length;

/** A hundred people work in one shop for a game day. One in ten knows `news` of the first of them (or of `player`), grown once; the others like her as much as `before` says and hear of it as the day passes. */
function talkOf(news: number, seed = SEED, player: number | null = null): { state: CityState; about: number; others: number[]; before: Map<number, number> } {
  const state = createCityState(seed, map, 150);
  const [first, teller, ...others] = people(state, 100) as [number, number, ...number[]];
  const about = player ?? first;
  for (const one of [first, teller, ...others]) stageResident(state, one, { place: 3, home: state.ints[one * RESIDENT_INT_STRIDE + RESIDENT_INT.home]!, work: 3, tick: 0, nextDecision: TICKS_PER_GAME_DAY });
  for (const other of others) warmTo(state, other, first, 20);
  const before = new Map(others.map((other) => [other, bondOf(state, other, first)]));
  putNews(state, news, about, 3, 0, teller);
  for (const knower of others.filter((_, at) => at % 10 === 0)) learn(state, knower, { slot: 0, grown: 1, about, from: NOBODY }, 0);
  for (let tick = 0; tick < TICKS_PER_GAME_DAY; tick++) {
    state.linesLogged.length = 0;
    stepGossip(state, tick);
  }
  return { state, about, others, before };
}

describe("given a host's city with a guest in it", () => {
  // mutation: sed -i '/^  else if (kind === EVENT_KIND.news) hearNews(state, subject, tick);/d' src/game/ai/civilians/civilian-events.ts
  // mutation: sed -i 's/=== place;$/=== -9;/' src/game/ai/civilians/society-rumors.ts
  it("when a player has hurt somebody, then six seconds later whoever is at the place knows it of a stranger, and the guest's city is the host's", () => {
    const [host, guest] = [newCrowd(map, PEOPLE, SEED), newCrowd(map, PEOPLE, SEED)];
    host.step(0, [], true);
    guest.step(0, [], false);
    const { state } = host;
    const witness = people(state, 20).find((resident) => isDwelling(state, resident, EVENT_LEAD_TICKS + 1))!;
    const place = state.ints[witness * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    expect(host.raiseNews(NEWS.hurtSomebody, PLAYER, place), "the host's word").toBe(true);
    expect(guest.raiseNews(NEWS.hurtSomebody, PLAYER, place), "a guest's").toBe(false);
    for (let at = 0.5; at <= 7; at += 0.5) {
      host.step(at, [], true);
      guest.hear(host.eventLog());
      guest.step(at, [], false);
      if (at === 5) expect(told(state), "news before it is time").toBe(0);
    }
    expect(told(state), "news").toBe(1);
    expect(rumorLines(state, witness, state.nextTick), "what she says").toContain(`saw that a stranger hurt somebody near ${map.places[place]!.name}`);
    expect(cityDifference(state, guest.state)).toBe(null);
  });

  // mutation: sed -i 's/^  if (seers.length === 0) return;//' src/game/ai/civilians/society-rumors.ts
  it("when nobody saw it and nobody tells it, then it is no news", () => {
    const state = newCity();
    putNews(state, NEWS.hurtSomebody, PLAYER, NO_PLACE, 5);
    expect(told(state)).toBe(0);
  });

  // mutation: sed -i 's/ < ADULT_AGE) return;/ < 0) return;/' src/game/ai/civilians/society-rumors.ts
  it("when something happened to a child, or a child did it, then nobody talks about it", () => {
    const state = newCity();
    const [teller, child] = people(state, 2) as [number, number];
    for (const [age, news] of [[17, 0], [18, 1]] as const) {
      stageResident(state, child, { place: 3, tick: 5, age });
      putNews(state, NEWS.knocked, child, 3, 5, teller);
      expect(told(state), `news of somebody of ${age}`).toBe(news);
    }
  });

  it("when the news names nobody there is, no place there is or no news there is, then it does not go into the log", () => {
    const host = newCrowd(map, PEOPLE, SEED);
    host.step(0, [], true);
    const { capacity } = host.state;
    for (const [news, about, place] of [[NEWS.hurtSomebody, capacity, 0], [NEWS.hurtSomebody, playerOwner(8), 0], [NEWS.hurtSomebody, 0, map.places.length], [99, 0, 0]] as const) expect(host.raiseNews(news, about, place), `${news}, ${about}, ${place}`).toBe(false);
    expect(host.raiseNews(NEWS.hurtSomebody, NOBODY, NO_PLACE), "control: nobody and nowhere are named so").toBe(true);
  });

  // mutation: sed -i '/^  rumors: table(INTS/d; s/^  signVersion: OWN,/  signVersion: OWN, rumors: SCRATCH,/' src/game/ai/civilians/city-fields.ts
  it("when somebody joins, then he knows what the city talks about", () => {
    const state = newCity();
    const [teller, about] = people(state, 2) as [number, number];
    // Nobody joins a city before its first tick.
    computeTick(state, 0);
    putNews(state, NEWS.hurtSomebody, about, 3, 1, teller);
    const joined = newCity();
    expect(typeof takeCity(joined, packCity(state, new Float64Array(0))), "taken without a fault").toBe("object");
    expect(joined.rumors.get(0, RUMOR.about)).toBe(about);
    expect(known(joined, teller), "the teller's memory").toBe("0 seen");
  });

  // mutation: sed -i '/^  if (answer.rumors.length > 0) state.rumors.ints.set(answer.rumors);/d' src/game/ai/civilians/civilian-wire.ts
  it("when the brain's answers are applied to a second city, then it has the brain's news", () => {
    const [brain, mirror] = [newCity(), newCity()];
    const [teller] = people(brain, 1) as [number];
    putNews(brain, NEWS.hurtSomebody, PLAYER, 3, 0, teller);
    applyAnswer(mirror, computeTick(brain, 0));
    expect(firstMismatch(mirror.rumors.ints, brain.rumors.ints)).toBeUndefined();
    expect(known(mirror, teller)).toBe("0 seen");
  });
});

describe("given a city that talks about as much as it can", () => {
  const talk = (): { state: CityState; tellers: number[] } => {
    const state = newCity();
    const tellers = people(state, RUMOR_SLOTS);
    for (const [at, teller] of tellers.entries()) putNews(state, NEWS.hurtSomebody, tellers[(at + 1) % RUMOR_SLOTS]!, 3, 10 + at, teller);
    return { state, tellers };
  };

  // mutation: sed -i 's/^  if (into >= 0 \&\& state.rumors.isTold(into)) forgetRumor(state, into);//' src/game/ai/civilians/society-rumors.ts
  it("when something as big happens later, then it takes the place of the oldest, which nobody knows of any more", () => {
    const { state, tellers } = talk();
    expect(told(state), "control: a full table").toBe(RUMOR_SLOTS);
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 100, tellers[5]!);
    expect(state.rumors.get(0, RUMOR.about), "in the oldest one's slot").toBe(PLAYER);
    expect(known(state, tellers[0]!), "who had told the oldest").toBe("");
    expect(known(state, tellers[5]!), "what the new one's teller knows").toBe("5 seen, 0 seen");
  });

  // mutation: sed -i 's/^    if (worth >= least) continue;$/    if (worth > least) continue;/' src/game/ai/civilians/society-rumors.ts
  it("when something no bigger happens at the time of the oldest, then nobody speaks of it", () => {
    const { state, tellers } = talk();
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 10, tellers[5]!);
    expect(state.rumors.get(0, RUMOR.about)).toBe(tellers[1]);
    expect(known(state, tellers[5]!)).toBe("5 seen");
  });
});

describe("given a city left to itself for four game days", () => {
  const state = createCityState(SEED, map, 150);
  for (let tick = 0; tick < 4 * TICKS_PER_GAME_DAY; tick++) computeTick(state, tick);
  const memories = people(state, 100).flatMap((resident) => [0, 1, 2].map((at) => ({ resident, ...memoryAt(state, resident, at, { slot: -1, grown: 0, about: NOBODY, from: NOBODY }) }))).filter(({ slot }) => slot >= 0);

  // mutation: sed -i '/^  noteLines(state, tick);/d' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^  if (learn(state, hearer, best, tick)) takeIn(state, hearer, tick, draw);//' src/game/ai/civilians/society-gossip.ts
  it("when the people are asked what they know, then things of their own lives are talked about, and a good deal is known only from others", () => {
    expect(told(state), "news").toBeGreaterThan(10);
    const heard = memories.filter(({ from }) => from !== NOBODY).length;
    expect(heard, `of ${memories.length} memories, heard from others`).toBeGreaterThan(20);
  });
});

describe("given two people at one place who have fallen out", () => {
  // mutation: sed -i '/^    if (code === EVENT_CODE.quarrelled) slander/d' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/|| residentName(state, other) !== name) continue;/) continue;/' src/game/ai/civilians/society-gossip.ts
  it("when one of them makes something up, then it is a lie about the other, and she knows it for one", () => {
    const state = createCityState(SEED, map, 150);
    const all = people(state, 100);
    const place = (resident: number): number => state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.place]!;
    // With somebody else at the place too, who comes before the one it is about.
    const three = all.map((one) => all.filter((other) => place(other) === place(one))).find((there) => there.length > 2)!;
    const [liar, foe] = [three[0]!, three.at(-1)!];
    for (let tick = 0; tick < 6; tick++) {
      state.linesLogged.length = 0;
      logHistory(state, liar, EVENT_CODE.quarrelled, residentName(state, foe), tick);
      stepGossip(state, tick);
    }
    const lies = Array.from({ length: RUMOR_SLOTS }, (_, slot) => slot).filter((slot) => state.rumors.get(slot, RUMOR.isTrue) === 0);
    expect(lies.length, "lies").toBeGreaterThan(0);
    expect(lies.filter((slot) => state.rumors.get(slot, RUMOR.about) !== foe).length, "about anybody else").toBe(0);
    expect(rumorLines(state, liar, 6).join(), "what she says").toMatch(/^made up that .+ (cheats at cards|owes money all over town|steals from work)/);
  });
});

describe("given a city in which everybody but two knows something of one of the two", () => {
  // mutation: sed -i 's/worth <= most || about === hearer || /worth <= most || /' src/game/ai/civilians/society-gossip.ts
  it("when a game day passes, then the other has mostly been told, and the one it is about never, whoever the two are", () => {
    let others = 0;
    let herself = 0;
    for (let pair = 0; pair < 10; pair++) {
      const state = createCityState(SEED, map, 150);
      const all = people(state, 100);
      const [about, other, teller] = all.slice(pair * 3) as [number, number, number];
      putNews(state, NEWS.hurtSomebody, about, 3, 0, teller);
      for (const knower of all) if (knower !== about && knower !== other) learn(state, knower, { slot: 0, grown: 0, about, from: NOBODY }, 0);
      for (let tick = 0; tick < TICKS_PER_GAME_DAY; tick++) computeTick(state, tick);
      if (known(state, other).includes("0 from")) others++;
      if (known(state, about).includes("0 from")) herself++;
    }
    expect(others, "of ten, told").toBeGreaterThan(4);
    expect(herself, "of ten, told of herself").toBe(0);
  });
});

describe("given a hundred people at work in one shop for a game day", () => {
  /** Whoever of `others` was told it, of the right person, and has a bond with that person at all. */
  const hearers = (state: CityState, about: number, others: number[]): number[] =>
    others.filter((other) => {
      const memory = memoryAt(state, other, 0, { slot: -1, grown: 0, about: NOBODY, from: NOBODY });
      return memory.from !== NOBODY && memory.about === about && bondOf(state, other, about) > 0;
    });

  // mutation: sed -i 's/>= ADULT_AGE) best.about = other;/>= 0) best.about = other;/' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^const TWISTS_LEAST = 0.3;/const TWISTS_LEAST = -9;/' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^const GROWS = 0.7;/const GROWS = 1;/' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^const GROWS = 0.7;/const GROWS = 0;/' src/game/ai/civilians/society-gossip.ts
  it("when the tellings of those who know it first are set beside what they know, then between a third and a half has changed on the way: most of that has grown, the rest is of somebody else, never of a child", () => {
    let all = 0;
    let grown = 0;
    let wrong = 0;
    let children = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { state, about, others } = talkOf(NEWS.climbedCar, seed);
      const first = new Set(others.filter((other) => known(state, other) === "0 seen"));
      const told = others.map((other) => memoryAt(state, other, 0, { slot: -1, grown: 0, about: NOBODY, from: NOBODY })).filter(({ from }) => first.has(from));
      all += told.length;
      grown += told.filter((memory) => memory.grown > 1).length;
      wrong += told.filter((memory) => memory.about !== about).length;
      children += told.filter((memory) => ageOf(state, memory.about, 0) < ADULT_AGE).length;
    }
    expect(all, "control: told by them").toBeGreaterThan(150);
    expect(wrong, "of somebody else").toBeGreaterThan(0);
    expect(children, "of a child").toBe(0);
    expect(grown, "grown").toBeGreaterThan(wrong);
    expect((grown + wrong) / all, `${grown} grown and ${wrong} wrong of ${all}`).toBeGreaterThan(0.3);
    expect((grown + wrong) / all, `${grown} grown and ${wrong} wrong of ${all}`).toBeLessThan(0.5);
  });

  // mutation: sed -i 's/^const COOLS = 5;/const COOLS = 0;/' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^const WARMS = 2;/const WARMS = 0;/' src/game/ai/civilians/society-gossip.ts
  it("when it is a bad deed, then whoever hears of it likes her less by five, once; a good one, more by two; and who has not heard feels as before", () => {
    for (const [news, change] of [[NEWS.shoplifted, -5], [NEWS.married, 2]] as const) {
      const { state, about, others, before } = talkOf(news);
      const heard = hearers(state, about, others);
      expect(heard.length, "control: heard of it").toBeGreaterThan(3);
      expect(heard.filter((other) => bondOf(state, other, about) - before.get(other)! !== change).length, `news ${news}: not changed by ${change}`).toBe(0);
      const unmoved = others.filter((other) => !known(state, other).includes("from") && bondOf(state, other, about) > 0);
      expect(unmoved.filter((other) => bondOf(state, other, about) !== before.get(other)).length, "who heard nothing").toBe(0);
    }
  });

  // mutation: sed -i 's/^  if (isCrime !== true || /  if (/' src/game/ai/civilians/society-gossip.ts
  // mutation: sed -i 's/^  rumors.set(slot, RUMOR.called, 1);//' src/game/ai/civilians/society-gossip.ts
  it("when it is a crime, then one of those who hear of it calls the police, once, and when it is only silly nobody does", () => {
    const calls = (state: CityState): number => Array.from({ length: state.capacity }, (_, resident) => historyLines(state, resident).filter((line) => line.includes("called the police about")).length).reduce((a, b) => a + b, 0);
    const crime = talkOf(NEWS.brokeIntoCar);
    expect(calls(crime.state), "calls over a break-in").toBe(1);
    expect(crime.state.rumors.get(0, RUMOR.suspect), "somebody is to be asked").not.toBe(NOBODY);
    const silly = talkOf(NEWS.climbedCar);
    expect(calls(silly.state), "calls over a dance").toBe(0);
    expect(silly.state.rumors.get(0, RUMOR.suspect)).toBe(NOBODY);
  });

  // mutation: sed -i 's/^  else if (kind === EVENT_KIND.asked) applyAsked(state, subject, seconds, tick);//' src/game/ai/civilians/civilian-events.ts
  // mutation: sed -i 's/^  clearSuspect(state, resident);//' src/game/ai/civilians/society-reactions.ts
  it("when a cop has asked the one they called about, then her life log says so and nobody is to ask her again", () => {
    const { state } = talkOf(NEWS.brokeIntoCar);
    const suspect = state.rumors.get(0, RUMOR.suspect);
    const tick = TICKS_PER_GAME_DAY;
    state.nextTick = tick;
    queueEvents(state, tick, [EVENT_KIND.asked, suspect, tick / 2]);
    applyReactionEvents(state, tick + EVENT_LEAD_TICKS);
    expect(historyLines(state, suspect).join(), "her life log").toContain("was asked by the police about what people say");
    expect(state.rumors.get(0, RUMOR.suspect), "still to be asked").toBe(NOBODY);
    expect(state.rumors.get(0, RUMOR.called), "called over again").toBe(1);
  });
});

describe("given a player people speak of", () => {
  // mutation: sed -i 's/^      if (heard.from === NOBODY) keep(state, resident, at, heard);//' src/game/ai/civilians/rumor-memory.ts
  // mutation: sed -i 's/^  if (before >= 0) forgetRumor(state, slot, about);//' src/game/ai/civilians/society-rumors.ts
  it("when somebody else got the blame and he does it again, then whoever sees him knows it was he, and nobody blames the other any more", () => {
    const state = newCity();
    const [teller, blamed, sees, right, wrong] = people(state, 5) as [number, number, number, number, number];
    const blames = (resident: number): number => memoryAt(state, resident, 0, { slot: -1, grown: 0, about: NOBODY, from: NOBODY }).about;
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 10, teller);
    learn(state, sees, { slot: 0, grown: 2, about: blamed, from: teller }, 11);
    learn(state, right, { slot: 0, grown: 2, about: PLAYER, from: teller }, 11);
    learn(state, wrong, { slot: 0, grown: 0, about: blamed, from: teller }, 11);
    expect(blames(sees), "control: the blamed").toBe(blamed);
    expect(blames(wrong), "control: the blamed").toBe(blamed);
    learn(state, sees, { slot: 0, grown: 0, about: PLAYER, from: NOBODY }, 12);
    expect(blames(sees), "she saw him").toBe(PLAYER);
    expect(known(state, sees), "she saw him").toBe("0 seen");
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 200, teller);
    expect(known(state, wrong), "who had it of the other").toBe("");
    expect(known(state, right), "who had it of him").toBe(`0 from ${teller}`);
  });

  // mutation: sed -i 's/subject < 0 ? "a stranger" : //' src/game/ai/civilians/civilian-mood.ts
  // mutation: sed -i 's/about < 0 ? NO_PLACE : residentName/about < 0 ? 0 : residentName/' src/game/ai/civilians/society-gossip.ts
  it("when somebody calls the police about him, then her life log says it was about a stranger, and names nobody", () => {
    const { state } = talkOf(NEWS.stoleCar, SEED, PLAYER);
    const calls = Array.from({ length: state.capacity }, (_, resident) => historyLines(state, resident)).flat().filter((line) => line.includes("called the police about"));
    expect(calls.length, "calls").toBe(1);
    expect(calls[0]).toMatch(/called the police about a stranger$/);
  });

  // mutation: sed -i 's/facesNowhere ? ground.width : ground.depth/ground.depth/; s/facesNowhere ? ground.depth : ground.width/ground.width/' src/game/ai/civilians/society-rumors.ts
  // mutation: sed -i 's/^    const metres = metresOff(state, place, x, z);/    const metres = 0;/' src/game/ai/civilians/society-rumors.ts
  // mutation: sed -i 's/^const SEEN_WITHIN = 24;/const SEEN_WITHIN = 240;/' src/game/ai/civilians/society-rumors.ts
  it("when he hurts somebody in the park, then whoever stands on the street at either end of it saw it, and nobody blocks away", () => {
    const state = newCity();
    const park = map.places.findIndex((place) => place.name === PARK_NAME);
    const { x: middle, z: line, width, depth } = map.places[park]!;
    for (const end of [-1, 1]) expect(placeOfDeed(state, middle + (end * width) / 2 - end * 4, line), "the place of what happens on its path, 4 m from its end").toBe(park);
    // Doors across the street from it, 40 m or more along it from its middle, and one blocks off.
    const doorAt = (from: number, to: number): number => map.places.findIndex(({ doorNode, doorX, doorZ }) => doorNode >= 0 && doorX - middle > from && doorX - middle < to && Math.abs(doorZ - line) < depth / 2 + 20);
    const street = people(state, 3) as [number, number, number];
    const doors = [doorAt(-width / 2, -40), doorAt(40, width / 2), map.places.findIndex(({ doorNode, doorX }) => doorNode >= 0 && Math.abs(doorX - middle) > width / 2 + 60)];
    expect(Math.min(...doors), "control: such doors").toBeGreaterThan(-1);
    for (const [at, place] of doors.entries()) stageResident(state, street[at]!, { place, tick: 20, dwell: 10, nextDecision: 400, purpose: PURPOSE.loiter });
    putNews(state, NEWS.hurtSomebody, PLAYER, park, 20);
    expect(street.map((who) => known(state, who))).toEqual(["0 seen", "0 seen", ""]);
  });

  // mutation: sed -i 's/^  const before = sameBefore(state, news, about, place);/  const before = -1;/' src/game/ai/civilians/society-rumors.ts
  it("when he does the same again elsewhere, then it is one story, the newest, and who knew of it knows it once", () => {
    const state = newCity();
    const [teller] = people(state, 1) as [number];
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 10, teller);
    putNews(state, NEWS.hurtSomebody, PLAYER, 7, 200, teller);
    expect(told(state)).toBe(1);
    expect([state.rumors.get(0, RUMOR.place), state.rumors.get(0, RUMOR.tick)]).toEqual([7, 200]);
    expect(known(state, teller)).toBe("0 seen");
  });

  // mutation: sed -i 's/Math.max(0, 1 - (tick - state.rumors.get(slot, RUMOR.tick)) \/ FADE_TICKS)/1/' src/game/ai/civilians/rumor-memory.ts
  it("when it was told on and three game days have gone by, then nobody speaks of it", () => {
    const state = newCity();
    const [teller, hearer] = people(state, 2) as [number, number];
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 10, teller);
    learn(state, hearer, { slot: 0, grown: 0, about: PLAYER, from: teller }, 11);
    expect(rumorLines(state, hearer, 12)[0], "a day later").toMatch(/^heard from \S+ that a stranger hurt somebody near /);
    expect(rumorLines(state, hearer, 10 + 3 * 2880), "three days later").toEqual([]);
  });

  // mutation: sed -i '/^  forgetRumorsOf(state, id);/d' src/game/ai/civilians/society.ts
  it("when somebody else comes to live in the row of one who is gone, then nothing is said of her, and nothing was heard from her", () => {
    const state = newCity();
    const [gone, hearer, third] = people(state, 3) as [number, number, number];
    putNews(state, NEWS.hurtSomebody, gone, 3, 10, hearer);
    putNews(state, NEWS.hurtSomebody, PLAYER, 3, 10, gone);
    learn(state, third, { slot: 1, grown: 0, about: PLAYER, from: gone }, 11);
    const at = (field: number): number => state.ints[gone * RESIDENT_INT_STRIDE + field]!;
    createResident(state, gone, { species: SPECIES.person, gender: at(RESIDENT_INT.gender), firstName: 1, familyName: 1, descent: at(RESIDENT_INT.descent), birthDay: at(RESIDENT_INT.birthDay), home: at(RESIDENT_INT.home), parent: NO_PLACE, partner: NO_PLACE, flags: 0, paceFactor: 1 }, 12);
    expect(state.rumors.get(0, RUMOR.news), "what was said of her").toBe(NO_NEWS);
    expect(known(state, hearer)).toBe("");
    expect(known(state, third)).toBe("1 seen");
  });
});
