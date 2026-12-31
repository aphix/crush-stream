import { ACTIVITY } from "./civilian-activity.ts";
import { hypot2 } from "../../kernel/physics-core.js";
import { once } from "../../kernel/scalar.ts";
import { layOutLots } from "../../world/openworld/openworld-lots.ts";
import { buildOpenWorldMap } from "../../world/openworld/openworld-map.ts";
import { PLACE_NAMES } from "../../world/openworld/openworld-programme.ts";
import { PLACE_KIND, type OpenWorldMap } from "../../world/openworld/walk-graph.ts";
import { DECISION_HZ, FLAG, FRIDAY, NEED, NO_PLACE, PURPOSE, RESIDENT_INT } from "./civilian-constants.ts";
import { EVENT_CODE } from "./civilian-names.ts";
import { tickOfHour } from "./civilian-run.test-util.ts";
import type { CityState } from "./civilian-state.ts";
import { weekdayOf } from "./civilian-story.ts";
import { TRAIT } from "./civilian-traits.ts";
import { SIGN } from "./feed-shown.ts";
import { raiseSign } from "./feed-signs.ts";
import { LITTER } from "./litter-table.ts";
import { createCityState } from "./society.ts";
import { ActivityReading, readActivity } from "./society-activity.ts";
import { dropLitter } from "./society-litter.ts";
import { COFFEE_SHOP, PIZZA, buildSocietyMap, decideAs, heldClear, intAt, needsWith, placeIn, stageByTrait, stageResident } from "./society.test-util.ts";

export const societyMap = buildSocietyMap();
const SEED = 5;
/** Scenes run on the first day from this one that is not a Friday (Friday evening has the rooftop party): a day on which nobody staged stays away from work (`staysAway`; the day before this one the scene's resident does). */
const FIRST_DAY = 3;
/** A shift that starts late, so a resident at home by day has no work on their mind. */
const EVENING_SHIFT = 18;
const OLD_AGE = 70;

const HOME_B2 = placeIn(societyMap, "Rowhome B2-1");
const HOME_A1 = placeIn(societyMap, "Rowhome A1-1");
const HOME_A1_NEXT = placeIn(societyMap, "Rowhome A1-2");
const HOME_BY_THE_BAR = homeNearest(placeIn(societyMap, PLACE_NAMES.bar));
const MINI_MART = placeIn(societyMap, "Mifflin Mini Mart");
const PIZZA_PLACE = placeIn(societyMap, PIZZA);
const BODEGA = placeIn(societyMap, PLACE_NAMES.bodega);

/** The home of the map whose door is nearest that of `place`. */
function homeNearest(place: number, { places }: OpenWorldMap = societyMap): number {
  const door = places[place]!;
  const gap = (home: number): number => hypot2(places[home]!.doorX - door.doorX, places[home]!.doorZ - door.doorZ);
  const homes = places.flatMap((entry, at) => (entry.kind === PLACE_KIND.home && entry.doorNode >= 0 && entry.host === undefined ? [at] : []));
  return homes.reduce((nearest, home) => (gap(home) < gap(nearest) ? home : nearest));
}

/** The people a scene is staged with, in a city nobody has stepped: the resident it is about, a neighbour and a victim (generated residents, whose rows the scene writes). */
export type Cast = { state: CityState; tick: number; resident: number; neighbour: number; victim: number };

export type Scene = {
  hour: number;
  /** The map it plays on, when it is about a place the small one does not have. */
  map?: () => OpenWorldMap;
  stage: (cast: Cast) => void;
  purpose: number;
  /** The place they go to by name, or its kind when it is any of a kind; neither when any will do. */
  place?: string;
  placeKind?: number;
  /** What `readActivity` says `readAfter` seconds after they get there. */
  activity: number;
  readAfter: number;
  /** A crime row fires in a share of decisions; the rest of the scene holds when it does. */
  gated?: boolean;
  after?: (cast: Cast) => void;
};

export function newCast(hour: number, map = societyMap): Cast {
  const state = heldClear(createCityState(SEED, map, 60));
  const resident = state.cast.length;
  let day = FIRST_DAY;
  while (weekdayOf(state, day) === FRIDAY) day++;
  return { state, tick: tickOfHour(state, day, hour), resident, neighbour: resident + 1, victim: resident + 2 };
}

/** The whole neighbourhood: built when the first scene that plays there is staged. */
export const cityMap = once(() => buildOpenWorldMap(layOutLots()));

/** Somebody well rested whose friends never came (a mood that holds), with the most of `trait` (the least: `least`), is at home by the door of the place called `name`. */
function stageCaller(cast: Cast, name: string, trait: number, least = false): void {
  const home = homeNearest(placeIn(cast.state.map, name), cast.state.map);
  cast.resident = stageByTrait(cast.state, cast.tick, home, trait).at(least ? 0 : -1)!;
  stageResident(cast.state, cast.resident, { place: home, tick: cast.tick, needs: needsWith({ [NEED.rest]: 0 }), moodEvent: EVENT_CODE.stoodUp });
}

/** The least sociable one has no home but the shelter, and stands at the door of the place called `name`. */
function stageHomeless(cast: Cast, name: string): void {
  cast.resident = stageByTrait(cast.state, cast.tick, placeIn(cast.state.map, PLACE_NAMES.shelter), TRAIT.sociability)[0]!;
  stageResident(cast.state, cast.resident, { place: placeIn(cast.state.map, name), home: placeIn(cast.state.map, PLACE_NAMES.shelter), tick: cast.tick, flags: FLAG.jobless });
}

function stageNeighbour(cast: Cast, flags: number, purpose: number, carPlace = NO_PLACE): void {
  stageResident(cast.state, cast.neighbour, { place: HOME_A1_NEXT, tick: cast.tick, nextDecision: cast.tick + 1000, flags, purpose, carPlace });
}

function stageCriminal(cast: Cast): void {
  cast.state.headcount[BODEGA] = 2;
  stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, flags: FLAG.criminal });
}

function stageNeighbourScene(cast: Cast, moodEvent: number): void {
  stageResident(cast.state, cast.resident, {
    place: HOME_A1,
    tick: cast.tick,
    work: MINI_MART,
    shiftStart: EVENING_SHIFT,
    needs: needsWith({ [NEED.social]: 0.9 }),
    moodEvent,
  });
  stageNeighbour(cast, 0, 0);
}

export const SCENES: Readonly<Record<string, Scene>> = {
  "coffee on the way to work": {
    hour: 7,
    // Five hours before the shift: the walk there takes nearly four of them, so she need not leave for it yet.
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_B2, tick: cast.tick, work: PIZZA_PLACE, shiftStart: 12, flags: FLAG.coffeeFan }),
    purpose: PURPOSE.coffee,
    place: COFFEE_SHOP,
    activity: ACTIVITY.buy,
    readAfter: 1,
  },
  "morning coffee out of work": {
    hour: 8,
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_B2, tick: cast.tick, flags: FLAG.coffeeFan }),
    purpose: PURPOSE.coffee,
    place: COFFEE_SHOP,
    activity: ACTIVITY.buy,
    readAfter: 1,
  },
  "a drink after work": {
    hour: 18,
    stage: (cast) =>
      stageResident(cast.state, cast.resident, {
        place: MINI_MART,
        home: HOME_B2,
        tick: cast.tick,
        dwell: 480,
        work: MINI_MART,
        flags: FLAG.drinker,
        needs: needsWith({ [NEED.rest]: 0.5 }),
        risePerHour: [0.1, 0, 0, 0, 0, 0],
      }),
    purpose: PURPOSE.drink,
    place: PLACE_NAMES.bar,
    activity: ACTIVITY.buy,
    readAfter: 1,
  },
  "a drink to forget": {
    hour: 19,
    // Nobody sets out in the evening for a bar they could not be back from by two at night: from the other homes of this map the walk alone takes too long.
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_BY_THE_BAR, tick: cast.tick, moodEvent: EVENT_CODE.fired }),
    purpose: PURPOSE.drink,
    place: PLACE_NAMES.bar,
    activity: ACTIVITY.buy,
    readAfter: 1,
  },
  "sitting out on the stoop in the evening": {
    hour: 20,
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, needs: needsWith({ [NEED.social]: 0.9 }) }),
    purpose: PURPOSE.stoopSit,
    place: "Rowhome A1-1",
    activity: ACTIVITY.sitSteps,
    readAfter: 3,
  },
  "sitting out on the stoop by day": {
    hour: 11,
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, age: OLD_AGE, needs: needsWith({ [NEED.social]: 0.9 }) }),
    purpose: PURPOSE.stoopSit,
    place: "Rowhome A1-1",
    activity: ACTIVITY.sitSteps,
    readAfter: 3,
  },
  "a chat with a neighbor": {
    hour: 11,
    stage: (cast) => stageNeighbourScene(cast, 0),
    purpose: PURPOSE.stoopTalk,
    place: "Rowhome A1-2",
    activity: ACTIVITY.talk,
    readAfter: 1,
    after: (cast) => {
      expectPair(cast, PURPOSE.stoopTalk);
    },
  },
  "an argument with a neighbor": {
    hour: 15,
    stage: (cast) => stageNeighbourScene(cast, EVENT_CODE.stoopWrecked),
    purpose: PURPOSE.argue,
    place: "Rowhome A1-2",
    activity: ACTIVITY.talk,
    readAfter: 1,
    after: (cast) => {
      expectPair(cast, PURPOSE.argue);
    },
  },
  "loitering when broke": {
    hour: 13,
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, flags: FLAG.broke }),
    purpose: PURPOSE.loiter,
    place: PLACE_NAMES.bodega,
    activity: ACTIVITY.idle,
    readAfter: 1,
  },
  "lifting from a shop": {
    hour: 12,
    stage: stageCriminal,
    purpose: PURPOSE.shoplift,
    place: PLACE_NAMES.bodega,
    activity: ACTIVITY.buy,
    readAfter: 1,
    gated: true,
  },
  "mugging someone on their stoop": {
    hour: 22,
    stage: (cast) => {
      stageCriminal(cast);
      stageNeighbour(cast, 0, PURPOSE.stoopSit);
    },
    purpose: PURPOSE.mug,
    place: "Rowhome A1-2",
    activity: ACTIVITY.idle,
    readAfter: 1,
    gated: true,
  },
  "trying the parked cars": {
    hour: 23,
    stage: (cast) => {
      stageCriminal(cast);
      stageNeighbour(cast, FLAG.hasCar, 0, HOME_A1_NEXT);
    },
    purpose: PURPOSE.breakIn,
    place: "Rowhome A1-2",
    activity: ACTIVITY.idle,
    readAfter: 1,
    gated: true,
  },
  "lying low while wanted": {
    hour: 15,
    stage: (cast) => stageResident(cast.state, cast.resident, { place: HOME_A1, tick: cast.tick, flags: FLAG.criminal | FLAG.wanted }),
    purpose: PURPOSE.flee,
    placeKind: PLACE_KIND.hide,
    activity: ACTIVITY.none,
    readAfter: 1,
  },
  "a night at the club": {
    hour: 22,
    map: cityMap,
    stage: (cast) => stageCaller(cast, PLACE_NAMES.club, TRAIT.thrill),
    purpose: PURPOSE.clubQueue,
    place: PLACE_NAMES.club,
    activity: ACTIVITY.idle,
    readAfter: 4,
  },
  "a game of cards for money": {
    hour: 20,
    map: cityMap,
    stage: (cast) => stageCaller(cast, PLACE_NAMES.cardRoom, TRAIT.thrill),
    purpose: PURPOSE.knock,
    place: PLACE_NAMES.cardRoom,
    activity: ACTIVITY.idle,
    // One step out from the door, and let in after a second or two.
    readAfter: 0.8,
  },
  "the red lamp door": {
    hour: 19,
    map: cityMap,
    stage: (cast) => stageCaller(cast, PLACE_NAMES.redLamp, TRAIT.discipline, true),
    purpose: PURPOSE.redLamp,
    place: PLACE_NAMES.redLamp,
    // Up the stair first, and over to a sofa.
    activity: ACTIVITY.sit,
    readAfter: 30,
  },
  "an artist's open studio": {
    hour: 18,
    map: cityMap,
    stage: (cast) => {
      stageCaller(cast, PLACE_NAMES.studio, TRAIT.sociability);
      raiseSign(cast.state, placeIn(cast.state.map, PLACE_NAMES.studio), SIGN.openStudio, cast.tick);
    },
    purpose: PURPOSE.artShow,
    place: PLACE_NAMES.studio,
    activity: ACTIVITY.none,
    readAfter: 1,
  },
  "a doorway for the night": {
    hour: 21,
    map: cityMap,
    // A bench in the park or the nearest shop's doorway: either will do. Not so far from the shelter that she would have to set out for her bed there by now.
    stage: (cast) => stageHomeless(cast, PLACE_NAMES.bodega),
    purpose: PURPOSE.sleepRough,
    activity: ACTIVITY.asleep,
    readAfter: 2,
  },
  "cans and bottles for the deposit": {
    hour: 7,
    map: cityMap,
    stage: (cast) => {
      const { state } = cast;
      stageHomeless(cast, PLACE_NAMES.bodega);
      const door = homeNearest(placeIn(state.map, PLACE_NAMES.bodega), state.map);
      dropLitter(state, LITTER.bottle, state.index.placeX[door]!, state.index.placeZ[door]!, cast.tick - 1);
    },
    purpose: PURPOSE.bottles,
    placeKind: PLACE_KIND.home,
    activity: ACTIVITY.idle,
    readAfter: 0.1,
  },
  "out on the stoop while the lights are out": {
    hour: 20,
    map: cityMap,
    stage: (cast) => {
      const { state, tick } = cast;
      const home = homeNearest(placeIn(state.map, PLACE_NAMES.bodega), state.map);
      state.power.poleStands(state.power.blockAt(state.index.placeX[home]!, state.index.placeZ[home]!), false);
      stageResident(state, cast.resident, { place: home, tick });
    },
    purpose: PURPOSE.stoopSit,
    placeKind: PLACE_KIND.home,
    activity: ACTIVITY.sitSteps,
    readAfter: 3,
  },
  "asking for change by a shop": {
    hour: 11,
    map: cityMap,
    stage: (cast) => stageHomeless(cast, PLACE_NAMES.shelter),
    purpose: PURPOSE.askChange,
    placeKind: PLACE_KIND.food,
    activity: ACTIVITY.sit,
    readAfter: 2,
  },
};

/** The resident and the neighbour they came for are linked and the neighbour is out at their own door for the same purpose. */
function expectPair(cast: Cast, purpose: number): void {
  const { state } = cast;
  if (intAt(state, cast.resident, RESIDENT_INT.companion) !== cast.neighbour) throw new Error("the visitor does not name the neighbour");
  if (intAt(state, cast.neighbour, RESIDENT_INT.companion) !== cast.resident) throw new Error("the neighbour does not name the visitor");
  if (intAt(state, cast.neighbour, RESIDENT_INT.legPurpose) !== purpose) throw new Error("the neighbour is not out for the same purpose");
}

/** What one decision of the scene's resident came to. */
export type Outcome = { purpose: number; place: number; code: number; placed: boolean; partner: number; cast: Cast };

const reading = new ActivityReading();

/** The scene's resident decides for the `count`th time; their choice, and what they are doing `readAfter` seconds after they arrive. The scene's `after` runs on that same state. */
export function decideScene(scene: Scene, cast: Cast, count: number): Outcome {
  scene.stage(cast);
  decideAs(cast.state, cast.resident, cast.tick, count);
  const { state, resident } = cast;
  readActivity(state, resident, intAt(state, resident, RESIDENT_INT.arriveTick) / DECISION_HZ + scene.readAfter, reading);
  const outcome = { purpose: intAt(state, resident, RESIDENT_INT.legPurpose), place: intAt(state, resident, RESIDENT_INT.place), code: reading.code, placed: reading.placed, partner: reading.partner, cast };
  if (outcome.purpose === scene.purpose) scene.after?.(cast);
  return outcome;
}
