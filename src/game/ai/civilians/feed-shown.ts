import { GENDER } from "./civilian-constants.ts";
import type { MARK } from "./civilian-marks.ts";
import { TRAIT } from "./civilian-traits.ts";
import { type ACTIVITIES, codesOf, type LOG_EVENTS, type NEEDS, type PURPOSES, SIGNS } from "./resident-spine.ts";

export const SIGN = codesOf(SIGNS);

/** Whose place a sign goes on: her own home, the place the entry names, where she works, the pirate radio's house. */
export const AT = { home: 0, there: 1, work: 2, radio: 3 } as const;
/** A trait this strong (this weak) shows; about a quarter of the people each. */
const STRONG = 0.6;
const WEAK = 0.4;
/** A raise that asks for no gender and no trait. */
export const ANYONE = -1;

/** A sign an entry puts up: where, and for whom (`from` to `to`: the reach of `trait` it asks for). */
export type Raise = { readonly sign: number; readonly at: number; readonly gender: number; readonly trait: number; readonly from: number; readonly to: number };
/** What an entry leaves to be seen; `lowers` is a sign it takes down. */
export type Shown = { readonly signs?: readonly Raise[]; readonly lowers?: Raise; readonly mark?: keyof typeof MARK; readonly act?: keyof typeof ACTIVITIES };

/** On her own home unless `at` says another place. */
const raise = (sign: keyof typeof SIGNS, at?: keyof typeof AT): Raise => ({ sign: SIGN[sign], at: at === undefined ? AT.home : AT[at], gender: ANYONE, trait: ANYONE, from: 0, to: 1 });
const mark = (id: keyof typeof MARK): Shown => ({ mark: id });
const act = (id: keyof typeof ACTIVITIES): Shown => ({ act: id });
const HERS = { gender: GENDER.female } as const;
const HIS = { gender: GENDER.male } as const;
const AGGRESSIVE = { trait: TRAIT.aggression, from: STRONG } as const;
/** The radio annoys two blocks every night: with the quarter that `STRONG` lets through, 25 windows there said so for good. */
const FURIOUS = { trait: TRAIT.aggression, from: 0.75 } as const;
const SOCIABLE = { trait: TRAIT.sociability, from: STRONG } as const;
const THRILL_SEEKING = { trait: TRAIT.thrill, from: STRONG } as const;
const TIDY = { trait: TRAIT.discipline, from: STRONG } as const;
const SLACK = { trait: TRAIT.discipline, to: WEAK } as const;

/** What each life event leaves to be seen. An event without a row here does not compile. */
export const LOG_SHOWN: Readonly<Record<Exclude<keyof typeof LOG_EVENTS, "none">, Shown>> = {
  arrived: { signs: [raise("movingBoxes")], lowers: raise("forRent") },
  born: { signs: [{ ...raise("girlBanner"), ...HERS }, { ...raise("boyBanner"), ...HIS }] },
  gotJob: { signs: [raise("balloons")], lowers: raise("helpWanted", "there") },
  retired: { signs: [raise("lawnChair"), raise("flowerBed"), raise("helpWanted", "there")] },
  fired: { signs: [raise("deskBox"), raise("helpWanted", "there"), { ...raise("graffiti", "there"), ...AGGRESSIVE }, { ...raise("weeds"), ...SLACK }] },
  promoted: { signs: [raise("balloons"), { ...raise("party"), ...SOCIABLE }] },
  relationship: { signs: [raise("roses")] },
  breakup: { signs: [raise("binBags")] },
  married: { signs: [raise("weddingBanner"), raise("party")] },
  baby: { signs: [raise("pram")] },
  moved: { signs: [raise("movingBoxes")], lowers: raise("forRent") },
  injured: mark("plaster"),
  cured: { signs: [raise("crutches")] },
  knocked: mark("bandage"),
  backFromHospital: { signs: [raise("welcomeBanner")] },
  workplaceClosed: { signs: [raise("planks", "there"), raise("cones", "there")] },
  workplaceReopened: { signs: [raise("openAgain", "there")], lowers: raise("planks", "there") },
  lostSomeone: { signs: [raise("wreath"), raise("candles")], ...mark("mourning") },
  familyKnocked: { signs: [raise("getWell")] },
  stoopWrecked: { signs: [raise("rubble", "there"), raise("cones", "there")] },
  staticComplaint: { signs: [raise("onAir", "radio"), { ...raise("turnItDown"), ...FURIOUS }] },
  backOnBus: { signs: [raise("suitcase", "there")] },
  shoplifted: { signs: [raise("camera", "there")] },
  muggedSomeone: { signs: [raise("blinds")] },
  brokeIntoCar: { signs: [raise("glass", "there")] },
  wasMugged: { signs: [raise("wanted", "there")], ...mark("blackEye") },
  carBrokenInto: { signs: [raise("glass", "there")] },
  shopRobbed: { signs: [raise("camera", "there")] },
  reportedCrime: { signs: [raise("witnesses", "there")] },
  fledDanger: { signs: [raise("groceries", "there")] },
  arrested: { signs: [{ ...raise("freeHer"), ...HERS }, { ...raise("freeHim"), ...HIS }] },
  released: { signs: [raise("welcomeBanner")] },
  // Only the one who is hit has the black eye.
  fought: { ...mark("blackEye"), ...act("swing") },
  foughtStranger: mark("blackEye"),
  foughtWalker: mark("blackEye"),
  jaywalkWarned: { signs: [raise("crosswalk", "there")] },
  jaywalkFined: { signs: [raise("crosswalk", "there")] },
  sawDanger: act("recoil"),
  calledAmbulance: act("phoneCall"),
  walkedOut: { signs: [raise("deskBox"), raise("helpWanted", "there"), { ...raise("graffiti", "there"), ...AGGRESSIVE }] },
  sawWalkout: { signs: [raise("helpWanted", "work")] },
  stayedAway: { signs: [raise("lawnChair")] },
  hungover: { signs: [raise("empties"), { ...raise("weeds"), ...SLACK }] },
  partedFight: mark("bandage"),
  keptAwake: { signs: [raise("turnItDown")] },
  newFriend: act("talk"),
  stoodUp: act("idle"),
  wentWithout: act("idle"),
  missedFriend: act("idle"),
  treated: act("cheers"),
  wasTreated: act("cheers"),
  boughtRound: act("cheers"),
  toasted: act("cheers"),
  gotTalking: act("talk"),
  turnedDown: act("idle"),
  quarrelled: act("talk"),
  wonFight: act("swing"),
  wonRace: { signs: [raise("balloons")] },
  sang: act("sing"),
  dancedOnBench: act("dance"),
  climbedCar: act("dance"),
  huggedPost: act("hugPost"),
  woreBin: { ...act("wearBin"), signs: [raise("tippedBin", "there")] },
  sleptOnBench: act("asleep"),
  howled: act("howl"),
  sawAntics: act("talk"),
  wokenUp: { signs: [raise("turnItDown")] },
  complained: act("phoneCall"),
  toldToGoHome: act("idle"),
  embarrassed: { signs: [raise("blinds")] },
  expecting: mark("expecting"),
  startedSchool: { signs: [raise("balloons")] },
  leftSchool: { signs: [raise("balloons")] },
  leftHome: { signs: [raise("movingBoxes")], lowers: raise("forRent") },
  takenIn: { signs: [raise("movingBoxes")] },
  onWhim: act("sing"),
  pulledFromCar: act("recoil"),
  leftCar: act("recoil"),
  ranFromPolice: { signs: [raise("wanted", "there")] },
  // The police had her name by then: the poster hangs where she lives.
  brokeOut: { signs: [raise("wanted")] },
  getaway: { signs: [raise("wanted")] },
  carStolen: act("recoil"),
  towedOut: act("stretch"),
  sweptOut: act("stretch"),
  gotAway: { signs: [raise("blinds")] },
  foughtPolice: mark("blackEye"),
  fedStray: act("feedDog"),
  tookInDog: act("feedDog"),
  tookOverDog: act("idle"),
  calledForDog: act("phoneCall"),
  dogKnocked: { signs: [raise("getWell")] },
  dogBack: { signs: [raise("welcomeBanner")] },
  dogLost: { signs: [raise("candles")] },
  turnedAway: act("idle"),
  wonCards: act("cheers"),
  lostCards: { signs: [raise("blinds")] },
  raided: { signs: [raise("blinds")] },
  lostHome: act("asleep"),
  foundHome: { signs: [raise("movingBoxes")], lowers: raise("forRent") },
  gotChange: act("sit"),
  gaveChange: act("idle"),
  upAllNight: { signs: [raise("pizzaBoxes", "there")], lowers: raise("blueFlicker", "there") },
  backWithParent: { signs: [raise("welcomeBanner")] },
  sackedAway: { signs: [raise("helpWanted", "there"), raise("deskBox")] },
  keptJob: act("door"),
  letGo: { signs: [raise("helpWanted", "work")] },
  rentWarning: { signs: [raise("rentDue")] },
  tookIn: act("talk"),
  gotLeftovers: act("cheers"),
  gaveLeftovers: act("idle"),
  ateFromBin: { ...act("pickUp"), signs: [raise("tippedBin", "there")] },
  sentAway: { signs: [{ ...raise("freeHer"), ...HERS }, { ...raise("freeHim"), ...HIS }] },
  cameBack: { signs: [raise("welcomeBanner")] },
};

/** What each walk leaves to be seen; most are seen as the act at their end (`none` is only walking, which shows nothing). */
export const WALK_SHOWN: Readonly<Record<keyof typeof NEEDS | keyof typeof PURPOSES, Shown>> = {
  rest: { ...act("door"), signs: [{ ...raise("laundry"), ...TIDY }] },
  food: act("sit"),
  work: act("door"),
  social: act("sit"),
  errand: act("buy"),
  solitude: act("idle"),
  salPigeons: { signs: [raise("pigeons", "there")] },
  kowalskiBroom: act("idle"),
  biscuitSteals: { signs: [raise("fishBones", "there")] },
  jamalFlyers: { signs: [raise("lostCat", "there")] },
  deeCoffee: act("buy"),
  okaforParty: { signs: [raise("deckLights", "there")] },
  vanRepair: { signs: [raise("toolbox", "there")] },
  tabbyPlay: { signs: [raise("tippedBin", "there")] },
  dogChase: { signs: [raise("tippedBin", "there")] },
  mechanicOut: { signs: [raise("toolbox", "there")] },
  partyGuest: { signs: [raise("deckLights", "there")] },
  busAway: act("idle"),
  coffee: act("buy"),
  drink: act("sit"),
  stoopSit: act("sitSteps"),
  stoopTalk: act("talk"),
  argue: act("talk"),
  loiter: { ...act("idle"), signs: [{ ...raise("graffiti", "there"), ...THRILL_SEEKING }] },
  report: act("idle"),
  flee: { signs: [raise("blinds")] },
  shoplift: act("buy"),
  mug: act("idle"),
  breakIn: act("idle"),
  fight: act("swing"),
  lookOn: act("recoil"),
  callAmbulance: act("phoneCall"),
  stormOut: act("idle"),
  partFight: act("talk"),
  sweep: act("sweep"),
  meetUp: act("talk"),
  nightOut: act("sit"),
  mealOut: act("sit"),
  homeward: act("idle"),
  race: act("talk"),
  school: act("sit"),
  schoolRun: act("leadChild"),
  funeral: act("mourn"),
  walkDog: act("leadDog"),
  seekStray: act("feedDog"),
  lift: act("idle"),
  clubQueue: act("idle"),
  clubNight: act("door"),
  knock: act("idle"),
  cards: act("door"),
  redLamp: act("door"),
  keepDoor: act("idle"),
  artShow: act("door"),
  gamerNight: act("door"),
  sleepRough: { ...act("asleep"), signs: [raise("bedroll", "there")] },
  bottles: act("pickUp"),
  askChange: { ...act("sit"), signs: [raise("crate", "there")] },
  leftovers: act("idle"),
  binFood: act("pickUp"),
  sentAway: act("idle"),
  service: act("sit"),
};
