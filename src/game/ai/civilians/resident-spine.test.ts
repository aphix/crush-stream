import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../../kernel/compare-arrays.test-util.ts";
import { ACTIVITY, ACTIVITY_SECONDS, activityLine } from "./civilian-activity.ts";
import { CRIME_KIND, EVENT_KIND, NEED, NEED_COUNT, PURPOSE } from "./civilian-constants.ts";
import { EVENT_CODE, MOOD, MOOD_WORDS, NEED_MOODS, PURPOSE_LABELS, PURPOSE_LOG_TEXT, PURPOSE_MOODS, VISIT_BASE, moodOfCode } from "./civilian-names.ts";
import { ACTIVITIES, EVENT_KINDS, LEG_PURPOSES, NEEDS, PURPOSES, VENUES } from "./resident-spine.ts";
import { crimeKindOf } from "./society-crime.ts";
import { VENUE, isCounterVenue, isOutdoorPurpose, isSeatedVenue } from "./society-venues.ts";

// The hand-kept tables the spine replaced, verbatim as they stood before it (main 671efc2cf).
const OLD_NEED = { rest: 0, food: 1, work: 2, social: 3, errand: 4, solitude: 5 };
const OLD_PURPOSE = { salPigeons: 6, kowalskiBroom: 7, biscuitSteals: 8, jamalFlyers: 9, deeCoffee: 10, okaforParty: 11, vanRepair: 12, tabbyPlay: 13, dogChase: 14, mechanicOut: 15, partyGuest: 16, busAway: 17, coffee: 18, drink: 19, stoopSit: 20, stoopTalk: 21, argue: 22, loiter: 23, report: 24, flee: 25, shoplift: 26, mug: 27, breakIn: 28, fight: 29, lookOn: 30, callAmbulance: 31 };
const OLD_EVENT_KIND = { knock: 0, wreck: 1, crime: 2, bust: 3, push: 4, fight: 5, alongside: 6, walker: 7, jaywalk: 8, copDown: 9, ambulance: 10, danger: 11, ambulanceStage: 12, car: 13, arrestRide: 14, arrestAlight: 15 };
const OLD_CRIME_KIND = { none: 0, theft: 1, mugging: 2, breakIn: 3 };
const OLD_ACTIVITY = { none: 0, idle: 1, talk: 2, buy: 3, door: 4, sitDown: 5, sit: 6, standUp: 7, bump: 8, swing: 9, block: 10, hit: 11, sitSteps: 12, cuffing: 13, cuffed: 14, arresting: 15, escorting: 16, carIn: 17, carOut: 18, phoneCall: 19, kneel: 20, recoil: 21 };
const OLD_MOOD = { fine: 0, happy: 1, proud: 2, sad: 3, busy: 4, exhausted: 5, hurt: 6, afraid: 7, hungry: 8, lonely: 9, restless: 10, angry: 11, annoyed: 12, worried: 13 };
const OLD_VENUE = { other: 0, home: 1, office: 2, coffee: 3, bar: 4, diner: 5, shop: 6, supermarket: 7, park: 8, transit: 9 };
const OLD_EVENT_CODE = { none: 0, arrived: 1, born: 2, gotJob: 3, retired: 4, fired: 5, promoted: 6, relationship: 7, breakup: 8, married: 9, baby: 10, moved: 11, injured: 12, cured: 13, knocked: 14, backFromHospital: 15, workplaceClosed: 16, workplaceReopened: 17, lostSomeone: 18, familyKnocked: 19, stoopWrecked: 20, staticComplaint: 21, backOnBus: 22, shoplifted: 23, muggedSomeone: 24, brokeIntoCar: 25, wasMugged: 26, carBrokenInto: 27, shopRobbed: 28, reportedCrime: 29, fledDanger: 30, arrested: 31, released: 32, fought: 33, foughtStranger: 34, foughtWalker: 35, jaywalkWarned: 36, sawDanger: 37, calledAmbulance: 38 };
const OLD_ACTIVITY_SECONDS = { none: 0, idle: 0, talk: 0, buy: 3.2, door: 1.8, sitDown: 1.2, sit: 0, standUp: 1.1, bump: 0.7, swing: 0.6, block: 0, hit: 0.9, sitSteps: 0, cuffing: 1.5, cuffed: 0, arresting: 1.5, escorting: 0, carIn: 2.6, carOut: 2.4, phoneCall: 0, kneel: 0, recoil: 0.9 };
const OLD_ACTIVITY_WORDS = [null, null, "talking", "buying at the counter", "going through a door", "sitting down", "sitting", "getting up", "bumped into someone", "swinging a punch", "blocking a punch", "taking a hit", "sitting out on the stoop", "cuffing a suspect", "in handcuffs", "making an arrest", "leading a suspect away", "getting into a car", "getting out of a car", "calling an ambulance", "kneeling by someone hurt", "flinching back"];
const M = OLD_MOOD;
const OLD_NEED_MOODS = [M.exhausted, M.hungry, M.restless, M.lonely, M.busy, M.restless];
const OLD_EVENT_MOODS = [
  M.fine, M.happy, M.happy, M.proud, M.fine, M.sad, M.proud, M.busy, M.sad, M.happy, M.exhausted, M.happy, M.hurt, M.happy,
  M.hurt, M.happy, M.sad, M.happy, M.sad, M.sad, M.angry, M.annoyed,
  -1, M.worried, M.worried, M.worried, M.afraid, M.angry, M.angry, M.busy, M.afraid, M.sad, M.annoyed, M.angry, M.angry,
  M.angry, M.annoyed, M.afraid, M.worried,
];
const OLD_PURPOSE_LABELS = ["rest", "a meal", "work", "company", "an errand", "some quiet", "feeding the pigeons", "chasing the cat off with a broom", "stealing fish", "looking for Pepper", "coffee before the broadcast", "the Friday party", "fixing the van", "a run", "chasing the cats", "looking at the wreck", "the Friday party", "the bus", "a coffee", "a drink", "sitting out on the stoop", "a chat with a neighbor", "an argument with a neighbor", "hanging around", "calling the police", "getting away", "shoplifting", "looking for someone to mug", "trying the parked cars", "a fight", "looking on", "calling an ambulance"];
const OLD_PURPOSE_LOG_TEXT = ["went home to rest at", "went to eat at", "started a shift at", "went out for company at", "ran an errand at", "went off alone to", "fed the pigeons at", "went after Biscuit with a broom at", "stole fish from", "put up flyers for Pepper around", "walked to the bodega for coffee at", "went to the Friday party at", "went to fix the van, again, at", "ran across", "chased the tabby gang across", "came out to look at the wreck at", "went up to the Friday party at", "took the bus from", "went for a coffee at", "went for a drink at", "sat out on the stoop at", "stopped to chat at", "went to have it out at", "hung around outside", "called the police from", "ran for it to", "went to lift something from", "went looking for trouble at", "went to try the cars outside", "got into a fight outside", "stood looking at the trouble outside", "called an ambulance from"];
const OLD_PURPOSE_MOODS = [-1, -1, -1, -1, -1, -1, M.happy, M.angry, M.hungry, M.worried, M.restless, M.happy, M.restless, M.happy, M.restless, M.busy, M.happy, -1, -1, -1, -1, M.happy, M.angry, -1, M.busy, M.afraid, M.worried, M.worried, M.worried, M.angry, M.afraid, M.worried];
// The rows ages, school, graves and beds added at the end of each table.
const LIFE_PURPOSE = { school: 40, schoolRun: 41, funeral: 42, lift: 43 };
const LIFE_EVENT_CODE = { expecting: 70, startedSchool: 71, leftSchool: 72, leftHome: 73, takenIn: 74, onWhim: 75, pulledFromCar: 76, leftCar: 77 };
const LIFE_EVENT_MOODS = [M.happy, M.proud, M.proud, M.proud, M.sad, M.happy, M.angry, M.worried];
const LIFE_VENUE = { school: 10, graveyard: 11 };
// The dogs' rows, added after those.
const DOG_EVENT_CODE = { fedStray: 81, tookInDog: 82, tookOverDog: 83 };
const DOG_EVENT_MOODS = [M.happy, M.happy, M.busy];
const DOG_PURPOSE = { walkDog: 44, seekStray: 45 };
// The rows of the upper floors, the night places and the people with no home, at the end of each table again.
const TENANT_PURPOSE = { clubQueue: 46, clubNight: 47, knock: 48, cards: 49, redLamp: 50, keepDoor: 51, artShow: 52, gamerNight: 53, sleepRough: 54, bottles: 55, askChange: 56 };
const TENANT_PURPOSE_LABELS = ["the club", "a night at the club", "a knock at a door", "a card game", "an evening in the parlor", "keeping the door", "an artist's show", "a night of games", "a place to sleep", "looking for bottles", "asking for change"];
const TENANT_PURPOSE_LOG_TEXT = ["waited in line at", "went in to dance at", "knocked at", "went in to play cards at", "went in at", "kept the door of", "went to see the show at", "went to play games at", "slept rough outside", "looked for bottles by", "asked for change outside"];
const TENANT_PURPOSE_MOODS = [-1, M.happy, -1, -1, -1, -1, M.happy, M.happy, -1, -1, -1];
const TENANT_EVENT_CODE = { turnedAway: 84, wonCards: 85, lostCards: 86, raided: 87, lostHome: 88, foundHome: 89, gotChange: 90, gaveChange: 91, upAllNight: 92 };
const TENANT_EVENT_MOODS = [M.annoyed, M.proud, M.sad, M.afraid, M.sad, M.proud, M.happy, M.happy, M.exhausted];
const TENANT_VENUE = { studio: 12, club: 13, cardRoom: 14, redLamp: 15 };
// The shops that got rooms of their own, after those.
const SHOP_VENUE = { laundry: 16, barber: 17 };
const TENANT_HOURS = [[11, 23], [21, 4], [20, 4], [19, 3]];
// Held, sacked, behind with the rent, fed out of kitchens and bins, sent away: after those.
const STREET_PURPOSE = { leftovers: 57, binFood: 58, sentAway: 59 };
const STREET_PURPOSE_LABELS = ["something to eat", "looking in the trash for food", "the bus to the regional jail"];
const STREET_PURPOSE_LOG_TEXT = ["waited for the leftovers at", "looked in the trash by", "was taken to the bus at"];
const STREET_PURPOSE_MOODS = [-1, -1, M.sad];
// The church's nave and the service in it, after those.
const CHURCH_VENUE = { church: 18 };
const CHURCH_PURPOSE = { service: 60 };
const STREET_EVENT_CODE = { backWithParent: 93, sackedAway: 94, keptJob: 95, letGo: 96, rentWarning: 97, tookIn: 98, gotLeftovers: 99, gaveLeftovers: 100, ateFromBin: 101, sentAway: 102, cameBack: 103 };
const STREET_EVENT_MOODS = [M.happy, M.sad, M.happy, M.busy, M.worried, M.proud, M.happy, M.happy, M.sad, M.sad, M.happy];
// The break from a crashed police car and the jaywalker's fine, after those.
const BREAK_EVENT_CODE = { brokeOut: 104, jaywalkFined: 105 };
const BREAK_EVENT_MOODS = [M.worried, M.annoyed];
// A getaway by car and the car taken for it, after those.
const GETAWAY_EVENT_CODE = { getaway: 106, carStolen: 107 };
const GETAWAY_EVENT_MOODS = [M.worried, M.angry];
// A dog knocked down, after those.
const HURT_DOG_EVENT_CODE = { calledForDog: 108, dogKnocked: 109, dogBack: 110, dogLost: 111 };
const HURT_DOG_EVENT_MOODS = [M.worried, M.sad, M.happy, M.sad];
// The garage's tow truck, after those.
const TOW_EVENT_CODE = { towedOut: 112 };
// The city's street sweeper, after those.
const SWEEP_EVENT_CODE = { sweptOut: 113 };
// The stories that are handed on and the sides about the radio, after those.
const HEIR_PURPOSE = { midnightShow: 61, benchWork: 62, petition: 63, pullPlug: 64, warnRadio: 65 };
const HEIR_PURPOSE_LABELS = ["the midnight show", "work at the bench", "a petition against the radio", "turning that radio off", "a word of warning"];
const HEIR_PURPOSE_LOG_TEXT = ["did the midnight show at", "worked at the bench of", "asked for signatures outside", "climbed up to turn the radio off at", "ran to warn them at"];
const HEIR_PURPOSE_MOODS = [M.happy, M.busy, M.annoyed, M.angry, M.worried];
// The stories of those who live there anyway, after those.
const STORY_PURPOSE = { repoLot: 66, roofGolf: 67, golfGuest: 68 };
const STORY_PURPOSE_LABELS = ["her own towing lot", "the driving range", "hitting golf balls"];
const STORY_PURPOSE_LOG_TEXT = ["waited for people to pay at", "ran the driving range at", "hit balls off the roof at"];
const STORY_PURPOSE_MOODS = [M.busy, M.happy, M.happy];
const PARKING_PURPOSE = { guardSpot: 70, driveOut: 71 };
const HEIR_EVENT_CODE = { teaches: 114, learns: 115, toldAlone: 116, handedOn: 117, tookOver: 118, tookUp: 119, carriedOn: 120, youngOne: 121, heardShow: 122, hungBanner: 123, pulledPlug: 124, wasCutOff: 125, warnedRadio: 126, laidLow: 127, radioFined: 128 };
// The ice cream truck, after those.
const ICE_CREAM_EVENT_CODE = { iceCreamOut: 129 };
const ICE_CREAM_PURPOSE = { iceCream: 69 };
const PARTY_PURPOSE = { blockParty: 72 };
const REPO_PURPOSE = { payRita: 77, chaseTruck: 78 };
const RUMOR_EVENT_CODE = { toldPolice: 130, questioned: 131 };
const HELP_EVENT_CODE = { helpedUp: 132 };
// Rita Repo's truck, last.
const REPO_EVENT_CODE = { repoedOut: 135, wasTowed: 136, repoFined: 137 };
const RUMOR_EVENT_MOODS = [M.worried, M.annoyed];
const PLAY_PURPOSE = { playCatch: 73, fetchChild: 74, tellOff: 75, toldOff: 76 };
const PLAY_PURPOSE_LABELS = ["a game of catch", "fetching a child home", "telling a child off", "being told off"];
const PLAY_PURPOSE_LOG_TEXT = ["played catch at", "went to fetch a child from", "told a child off at", "was told off at"];
const PLAY_PURPOSE_MOODS = [M.happy, M.annoyed, M.angry, M.sad];
const PLAY_EVENT_CODE = { toldOffChild: 133, gotToldOff: 134 };
const PLAY_EVENT_MOODS = [M.angry, M.sad];
const HEIR_EVENT_MOODS = [M.proud, M.proud, M.proud, M.sad, M.proud, M.proud, M.sad, M.fine, M.happy, M.proud, M.proud, M.angry, M.proud, M.worried, M.angry];
const P = OLD_PURPOSE;
const OUTDOOR_PURPOSES = [PARKING_PURPOSE.guardSpot, P.stoopSit, P.stoopTalk, P.argue, P.loiter, P.report, P.mug, P.breakIn, P.fight, P.lookOn, P.callAmbulance, 32, 33, 34, 35, 39, LIFE_PURPOSE.schoolRun, LIFE_PURPOSE.funeral, LIFE_PURPOSE.lift, DOG_PURPOSE.seekStray, TENANT_PURPOSE.clubQueue, TENANT_PURPOSE.knock, TENANT_PURPOSE.keepDoor, TENANT_PURPOSE.sleepRough, TENANT_PURPOSE.bottles, TENANT_PURPOSE.askChange, STREET_PURPOSE.leftovers, STREET_PURPOSE.binFood, STREET_PURPOSE.sentAway, HEIR_PURPOSE.petition, HEIR_PURPOSE.warnRadio, PLAY_PURPOSE.fetchChild];
const OLD_DRIVABLE_PURPOSES = [PARKING_PURPOSE.guardSpot, PARKING_PURPOSE.driveOut, OLD_NEED.rest, OLD_NEED.food, OLD_NEED.work, OLD_NEED.social, OLD_NEED.errand, P.coffee, P.drink, 35, 36, 37, 38, LIFE_PURPOSE.schoolRun, LIFE_PURPOSE.lift];
const OLD_DEFAULT_HOURS = [null, null, null, [6, 15], [16, 3], [7, 23], [7, 22], [8, 21], null, null];
const V = OLD_VENUE;
/** Codes past the last purpose, so a table read beyond its rows answers as the old one did. */
const PROBE_CODES = 90;

/** An evening out's lines in the life log and the mood each leaves. */
const NIGHT_LINES = [
  ["newFriend", M.happy], ["stoodUp", M.lonely], ["wentWithout", M.annoyed], ["missedFriend", M.worried], ["treated", M.proud], ["wasTreated", M.happy], ["boughtRound", M.proud], ["toasted", M.happy], ["gotTalking", M.happy], ["turnedDown", M.sad],
  ["quarrelled", M.angry], ["wonFight", M.proud], ["wonRace", M.proud], ["sang", M.happy], ["dancedOnBench", M.happy], ["climbedCar", M.happy], ["huggedPost", M.happy], ["woreBin", M.happy], ["sleptOnBench", M.exhausted], ["howled", M.happy],
  ["sawAntics", M.happy], ["wokenUp", M.annoyed], ["complained", M.annoyed], ["toldToGoHome", M.annoyed], ["embarrassed", M.worried],
] as const;
const NIGHT_CODES: Readonly<Record<string, number>> = Object.fromEntries(NIGHT_LINES.map(([name], at) => [name, 45 + at]));

/** What the derived maps are called in the cases. */
const DERIVED_MAPS: Readonly<Record<string, Readonly<Record<string, number>>>> = { NEED, PURPOSE, EVENT_KIND, CRIME_KIND, ACTIVITY, MOOD, VENUE, EVENT_CODE, ACTIVITY_SECONDS };

function entriesOf(map: Readonly<Record<string, number>>): string[] {
  return Object.entries(map).map(([id, value]) => `${id}=${value}`);
}

const codeCases = [
  { it: "when the need codes are derived, then they are the hand-kept ones", derived: "NEED", expected: OLD_NEED },
  { it: "when the purpose codes are derived, then they are the hand-kept ones", derived: "PURPOSE", expected: { ...OLD_PURPOSE, stormOut: 32, partFight: 33, sweep: 34, meetUp: 35, nightOut: 36, mealOut: 37, homeward: 38, race: 39, ...LIFE_PURPOSE, ...DOG_PURPOSE, ...TENANT_PURPOSE, ...STREET_PURPOSE, ...CHURCH_PURPOSE, ...HEIR_PURPOSE, ...STORY_PURPOSE, ...ICE_CREAM_PURPOSE, ...PARKING_PURPOSE, ...PARTY_PURPOSE, ...PLAY_PURPOSE, ...REPO_PURPOSE } },
  { it: "when the event kinds are derived, then they are the wire's hand-kept ones", derived: "EVENT_KIND", expected: { ...OLD_EVENT_KIND, spared: 16, footChase: 17, footArrest: 18, serviceCar: 19, serviceOut: 20, litterDown: 21, litterUp: 22, spotX: 23, spotZ: 24, sentHome: 25, antics: 26, idea: 27, outOfCar: 28, outWay: 29, shotInCar: 30, ran: 31, gotAway: 32, resisted: 33, arrestCar: 34, chaseStep: 35, handFed: 36, arrestWreck: 37, brokeOut: 38, getaway: 39, carStolen: 40, weather: 41, footGrip: 42, fell: 43, towOut: 44, towIn: 45, sweepOut: 46, cuffed: 47, news: 48, newsWho: 49, newsAt: 50, poleDown: 51, poleUp: 52, golfHead: 53, scared: 54, iceOut: 55, horn: 56, asked: 57, askedPlayer: 58, helped: 59, partyCalled: 60, repoOut: 61, repoCar: 62, repoBack: 63, repoed: 64, repoLost: 65, repoFined: 66, paneHit: 67 } },
  { it: "when the crime kinds are derived, then they are the hand-kept ones", derived: "CRIME_KIND", expected: { ...OLD_CRIME_KIND, gambling: 4 } },
  { it: "when the activity codes are derived, then they are the hand-kept ones", derived: "ACTIVITY", expected: { ...OLD_ACTIVITY, carInLed: 22, carOutLed: 23, asleep: 24, mourn: 25, leadChild: 26, ledByHand: 27, pushPram: 28, pickUp: 29, tossLitter: 30, stagger: 31, dance: 32, cheers: 33, sweep: 34, sing: 35, howl: 36, hugPost: 37, wearBin: 38, handsUp: 39, climb: 40, feedDog: 41, leadDog: 42, handsInPockets: 43, stretch: 44, checkWatch: 45, shiver: 46, wipeSweat: 47, sway: 48, paint: 49, tackle: 50, drag: 51, mend: 52, hop: 53, vault: 54, brush: 55, teeOff: 56, watch: 57, play: 58, mix: 59, grill: 60, throwBall: 61, catchBall: 62, awaitBall: 63, scold: 64, hangHead: 65, haulDog: 66 } },
  { it: "when the mood codes are derived, then they are the hand-kept ones", derived: "MOOD", expected: OLD_MOOD },
  { it: "when the venue codes are derived, then they are the hand-kept ones", derived: "VENUE", expected: { ...OLD_VENUE, ...LIFE_VENUE, ...TENANT_VENUE, ...SHOP_VENUE, ...CHURCH_VENUE } },
  { it: "when the life log codes are derived, then they are the hand-kept ones", derived: "EVENT_CODE", expected: { ...OLD_EVENT_CODE, walkedOut: 39, sawWalkout: 40, stayedAway: 41, hungover: 42, partedFight: 43, keptAwake: 44, ...NIGHT_CODES, ...LIFE_EVENT_CODE, ranFromPolice: 78, gotAway: 79, foughtPolice: 80, ...DOG_EVENT_CODE, ...TENANT_EVENT_CODE, ...STREET_EVENT_CODE, ...BREAK_EVENT_CODE, ...GETAWAY_EVENT_CODE, ...HURT_DOG_EVENT_CODE, ...TOW_EVENT_CODE, ...SWEEP_EVENT_CODE, ...HEIR_EVENT_CODE, ...ICE_CREAM_EVENT_CODE, ...RUMOR_EVENT_CODE, ...HELP_EVENT_CODE, ...PLAY_EVENT_CODE, ...REPO_EVENT_CODE } },
  { it: "when the activity clip lengths are derived, then they are the hand-kept ones", derived: "ACTIVITY_SECONDS", expected: { ...OLD_ACTIVITY_SECONDS, carInLed: 1.8, carOutLed: 1.6, asleep: 0, mourn: 0, leadChild: 0, ledByHand: 0, pushPram: 0, pickUp: 1.6, tossLitter: 1.3, stagger: 0, dance: 0, cheers: 2.8, sweep: 0, sing: 0, howl: 0, hugPost: 0, wearBin: 0, handsUp: 0, climb: 0, feedDog: 0, leadDog: 0, handsInPockets: 0, stretch: 4.5, checkWatch: 3.5, shiver: 0, wipeSweat: 4, sway: 0, paint: 0, tackle: 1.6, drag: 0, mend: 0, hop: 0.5, vault: 0.5, brush: 0.7, teeOff: 6, watch: 0, play: 0, mix: 0, grill: 0, throwBall: 0.9, catchBall: 0.9, awaitBall: 0, scold: 0, hangHead: 0, haulDog: 0 } },
] as const;

describe("given the spine's rows, the code maps the brain reads", () => {
  for (const testCase of codeCases) {
    it(testCase.it, () => {
      expect(firstMismatch(entriesOf(DERIVED_MAPS[testCase.derived]!), entriesOf(testCase.expected)), `${testCase.derived} id=code entries in order`).toBeUndefined();
    });
  }
});

describe("given the spine's rows, the words and moods the look-at panel and the life log show", () => {
  it("when a walk's purpose is named, then its label, log line and mood are the hand-kept ones", () => {
    expect(firstMismatch(PURPOSE_LABELS, [...OLD_PURPOSE_LABELS, "walking out of the job", "breaking up a fight", "sweeping the street", "meeting friends", "a night out with friends", "a meal out with the family", "the way home", "a race down the street", "school", "bringing a child to school", "a funeral", "a ride home for friends", "walking the dog", "looking for a stray dog", ...TENANT_PURPOSE_LABELS, ...STREET_PURPOSE_LABELS, "a funeral service", ...HEIR_PURPOSE_LABELS, ...STORY_PURPOSE_LABELS, "an ice cream", "guarding his parking spot", "a drive for coffee, his spot saved", "the block party", ...PLAY_PURPOSE_LABELS, "getting the car back", "stopping that tow truck"]), "purpose labels").toBeUndefined();
    expect(firstMismatch(PURPOSE_LOG_TEXT, [...OLD_PURPOSE_LOG_TEXT, "walked out of the job at", "broke up a fight outside", "swept the street to", "went to meet friends at", "went out with friends to", "went out to eat with the family at", "set off home to", "raced the others to", "went to school at", "brought a child to", "stood at a grave in", "gave a friend a ride to", "walked the dog from", "went to feed a stray dog by", ...TENANT_PURPOSE_LOG_TEXT, ...STREET_PURPOSE_LOG_TEXT, "sat at a funeral service in", ...HEIR_PURPOSE_LOG_TEXT, ...STORY_PURPOSE_LOG_TEXT, "had an ice cream and went back to", "guarded the parking spot outside", "drove out for coffee to", "was at the", ...PLAY_PURPOSE_LOG_TEXT, "paid Rita Repo for the car at", "ran after the tow truck and came back to"]), "purpose log lines").toBeUndefined();
    expect(firstMismatch(PURPOSE_MOODS, [...OLD_PURPOSE_MOODS, M.angry, M.busy, -1, -1, M.happy, M.happy, -1, M.happy, -1, -1, M.sad, M.happy, -1, -1, ...TENANT_PURPOSE_MOODS, ...STREET_PURPOSE_MOODS, M.sad, ...HEIR_PURPOSE_MOODS, ...STORY_PURPOSE_MOODS, M.happy, M.busy, M.fine, M.happy, ...PLAY_PURPOSE_MOODS, M.annoyed, M.angry]), "purpose moods").toBeUndefined();
  });

  it("when a mood is worded or a pressing need colours it, then the words and need moods are the hand-kept ones", () => {
    expect(firstMismatch(MOOD_WORDS, Object.keys(OLD_MOOD)), "mood words").toBeUndefined();
    expect(firstMismatch(NEED_MOODS, OLD_NEED_MOODS), "need moods").toBeUndefined();
  });

  it("when an event or a walk colours a mood, then each code leaves the hand-kept mood and walks start after the last event", () => {
    expect(VISIT_BASE, "first walk code").toBe(REPO_EVENT_CODE.repoFined + 1);
    const moods = Array.from({ length: VISIT_BASE + LEG_PURPOSES.length }, (_, code) => moodOfCode(code));
    const nights = NIGHT_LINES.map(([, mood]) => mood);
    expect(firstMismatch(moods, [...OLD_EVENT_MOODS, M.angry, M.busy, M.fine, M.exhausted, M.proud, M.annoyed, ...nights, ...LIFE_EVENT_MOODS, M.worried, M.happy, M.angry, ...DOG_EVENT_MOODS, ...TENANT_EVENT_MOODS, ...STREET_EVENT_MOODS, ...BREAK_EVENT_MOODS, ...GETAWAY_EVENT_MOODS, ...HURT_DOG_EVENT_MOODS, M.busy, M.busy, ...HEIR_EVENT_MOODS, M.happy, ...RUMOR_EVENT_MOODS, M.happy, ...PLAY_EVENT_MOODS, M.happy, M.angry, M.angry, ...OLD_PURPOSE_MOODS, M.angry, M.busy, -1, -1, M.happy, M.happy, -1, M.happy, -1, -1, M.sad, M.happy, -1, -1, ...TENANT_PURPOSE_MOODS, ...STREET_PURPOSE_MOODS, M.sad, ...HEIR_PURPOSE_MOODS, ...STORY_PURPOSE_MOODS, M.happy, M.busy, M.fine, M.happy, ...PLAY_PURPOSE_MOODS, M.annoyed, M.angry]), "mood of each life log code").toBeUndefined();
  });

  it("when an activity is worded for the bubble, then each code reads the hand-kept words", () => {
    const words = Array.from({ length: PROBE_CODES }, (_, code) => activityLine(code));
    const ofDailyLife = ["asleep", "paying respects", "out with a child", "holding a grown-up's hand", "pushing a baby carriage", "picking something up", "using a trash can", "reeling", "dancing", "raising a glass", "sweeping up", "singing", "howling at the moon", "hugging a post", "wearing a trash can", "giving up, hands in the air", "climbing a ladder", "feeding a stray", "walking the dog", null, "having a stretch", "checking the time", "shivering", null, "swaying", "painting", "tackling somebody", "dragging somebody off", "repairing something", "jumping over something", "climbing over something", null];
    const expected = [...OLD_ACTIVITY_WORDS, "getting into a patrol car", "getting out of a patrol car", ...ofDailyLife];
    expected[ACTIVITY.teeOff] = "hitting a golf ball";
    expected[ACTIVITY.watch] = "watching TV";
    expected[ACTIVITY.play] = "playing a video game";
    expected[ACTIVITY.mix] = "playing the music";
    expected[ACTIVITY.grill] = "at the grill";
    Object.assign(expected, { [ACTIVITY.throwBall]: "throwing the ball", [ACTIVITY.catchBall]: "catching the ball", [ACTIVITY.awaitBall]: "waiting for the ball", [ACTIVITY.scold]: "telling somebody off", [ACTIVITY.hangHead]: "getting told off" });
    expected[ACTIVITY.haulDog] = "holding the dog back";
    expect(firstMismatch(words, Array.from({ length: PROBE_CODES }, (_, code) => expected[code] ?? null)), "activity words by code").toBeUndefined();
  });
});

describe("given the spine's rows, the purpose and venue rules the society applies", () => {
  const codes = Array.from({ length: PROBE_CODES }, (_, code) => code);

  it("when a walk ends, then it ends out at a door, takes a car and counts as a crime exactly as the hand-kept tables said", () => {
    expect(firstMismatch(codes.map((purpose) => isOutdoorPurpose(purpose)), codes.map((purpose) => OUTDOOR_PURPOSES.includes(purpose))), "outdoor by purpose").toBeUndefined();
    expect(firstMismatch(LEG_PURPOSES.map((row) => row.drive), LEG_PURPOSES.map((_, purpose) => OLD_DRIVABLE_PURPOSES.includes(purpose))), "drivable by purpose").toBeUndefined();
    const oldCrime = (purpose: number): number => (purpose === P.shoplift ? 1 : purpose === P.mug ? 2 : purpose === P.breakIn ? 3 : 0);
    expect(firstMismatch(codes.map((purpose) => crimeKindOf(purpose)), codes.map(oldCrime)), "crime kind by purpose").toBeUndefined();
    expect(codes.filter((purpose) => isOutdoorPurpose(purpose)), "outdoor purposes counted").toHaveLength(OUTDOOR_PURPOSES.length);
  });

  it("when a customer comes in, then she sits and buys at a counter where the hand-kept venue rules said, in their default hours", () => {
    const venues = codes.slice(0, 16);
    expect(firstMismatch(venues.map((venue) => isSeatedVenue(venue)), venues.map((venue) => [V.coffee, V.bar, V.diner, LIFE_VENUE.school, TENANT_VENUE.club, TENANT_VENUE.cardRoom, TENANT_VENUE.redLamp].includes(venue))), "seated venues").toBeUndefined();
    expect(firstMismatch(venues.map((venue) => isCounterVenue(venue)), venues.map((venue) => [V.coffee, V.bar, V.diner, V.shop, V.supermarket, TENANT_VENUE.club, TENANT_VENUE.redLamp].includes(venue))), "counter venues").toBeUndefined();
    expect(firstMismatch(Object.values(VENUES).map((row) => (row.hours === null ? "always" : row.hours.join("-"))), [...OLD_DEFAULT_HOURS, [9, 15], null, ...TENANT_HOURS, [7, 21], [9, 18], [7, 20]].map((hours) => (hours === null ? "always" : hours.join("-")))), "default hours by venue").toBeUndefined();
  });
});

function declares(source: string, name: string): boolean {
  return new RegExp(`(function ${name}\\b|^\\s+(private |protected |static )*${name}\\()`, "m").test(source);
}

describe("given the spine's tables", () => {
  it("when a row names the code that launches it, then that file declares that function", () => {
    const rows = [...Object.entries(NEEDS), ...Object.entries(PURPOSES), ...Object.entries(ACTIVITIES)].map(([id, row]) => ({ id, launch: row.launch }));
    const kinds = Object.entries(EVENT_KINDS).map(([id, row]) => ({ id, launch: row.brain }));
    const launches = [...rows, ...kinds].flatMap((row) => row.launch.map((launch) => ({ id: row.id, launch })));
    const missing = launches.filter(({ launch }) => {
      const [file, name] = launch.split("#");
      return !declares(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), name!);
    });
    expect(missing.map(({ id, launch }) => `${id}: ${launch}`), "launches whose function is not declared").toHaveLength(0);
    expect(launches.length, "launches checked").toBeGreaterThan(LEG_PURPOSES.length);
  });

  it("when the needs are coded, then they are the first purposes and their count is the need count", () => {
    expect(NEED_COUNT, "need count").toBe(Object.keys(NEEDS).length);
    expect(LEG_PURPOSES[NEED_COUNT]!.label, "first purpose after the needs").toBe(PURPOSES.salPigeons.label);
  });
});
