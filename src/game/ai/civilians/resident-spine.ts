/**
 * The resident spine: every closed set of the open world's brain declared once, keyed by id in code order (a row's code is its place in its table).
 * The code maps, words and positional tables the brain reads are derived from these rows at load; the model's tools are exported from them.
 */

/** A row of a closed set; its key names it in code, in the logs and in the model's tools. */
type Row = { readonly about: string };

/** Where the code that starts a row lives: `<path under src/game>#<function or method>` (a test checks each one exists). */
type Launch = readonly string[];

/** The code map of a table: each row's key to `base` + its place. Built once at load; the brain reads it like the literal it replaced. */
export function codesOf<T extends object>(table: T, base = 0): { readonly [K in keyof T]: number } {
  // The cast holds: Object.keys lists exactly T's keys (pinned by the spine's test).
  return Object.fromEntries(Object.keys(table).map((id, at) => [id, base + at])) as { readonly [K in keyof T]: number };
}

/** One byte per code: 1 where `has` holds of the row. */
export function flagsOf<R>(rows: readonly R[], has: (row: R) => boolean): Uint8Array {
  return Uint8Array.from(rows, (row) => (has(row) ? 1 : 0));
}

export const MOODS = {
  fine: { about: "nothing in particular" },
  happy: { about: "something went well" },
  proud: { about: "a step up in life" },
  sad: { about: "a loss or a setback" },
  busy: { about: "a lot on" },
  exhausted: { about: "needs rest" },
  hurt: { about: "injured" },
  afraid: { about: "danger seen or feared nearby" },
  hungry: { about: "needs a meal" },
  lonely: { about: "needs company" },
  restless: { about: "needs to get out or get on" },
  angry: { about: "wronged" },
  annoyed: { about: "a nuisance" },
  worried: { about: "something may go wrong" },
} as const satisfies Readonly<Record<string, Row>>;

const M = codesOf(MOODS);
/** A mood code for none. */
const NO_MOOD = -1;

/** What a crime is, in `RESIDENT_INT.crimeKind`. */
export const CRIME_KINDS = {
  none: { about: "no crime" },
  theft: { about: "lifting from a shop" },
  mugging: { about: "robbing someone in the street" },
  breakIn: { about: "breaking into a parked car" },
} as const satisfies Readonly<Record<string, Row>>;

const C = codesOf(CRIME_KINDS);

/**
 * What a leg is for. `label` is the look-at line's "{label} -> {place}", `log` the life log's "{log} {place}", `mood` the code of the mood the walk leaves,
 * `outdoor` a walk that ends standing at a door in the street (drawn there, and witnessed), `drive` a reason that may take the car, `crime` its crime kind.
 */
type PurposeRow = Row & { readonly label: string; readonly log: string; readonly mood: number; readonly outdoor: boolean; readonly drive: boolean; readonly crime: number; readonly launch: Launch };

const UTILITY: Launch = ["ai/civilians/civilian-plan.ts#chooseByUtility"];
const STORY: Launch = ["ai/civilians/civilian-plan.ts#keepAppointment"];
const CANDIDATE: Launch = ["ai/civilians/civilian-plan.ts#candidateFor"];
const TABLE: Launch = ["ai/civilians/society-table.ts#considerInteractions"];
const OUTINGS = "ai/civilians/society-outings.ts#";

/** The needs: purposes 0-5, chosen by utility from the need levels; `urge` is the mood code while the need is pressing. */
export const NEEDS = {
  rest: { about: "go home to rest or sleep", urge: M.exhausted, label: "rest", log: "went home to rest at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: UTILITY },
  food: { about: "go out for a meal", urge: M.hungry, label: "a meal", log: "went to eat at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: UTILITY },
  work: { about: "go to work a shift", urge: M.restless, label: "work", log: "started a shift at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: UTILITY },
  social: { about: "go out for company", urge: M.lonely, label: "company", log: "went out for company at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: UTILITY },
  errand: { about: "run an errand at a shop", urge: M.busy, label: "an errand", log: "ran an errand at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: UTILITY },
  solitude: { about: "go off alone for some quiet", urge: M.restless, label: "some quiet", log: "went off alone to", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: UTILITY },
} as const satisfies Readonly<Record<string, PurposeRow & { readonly urge: number }>>;

/** The other purposes, coded on from the needs: the cast's stories, the bus, the interaction table's rows and the reactions to events. */
export const PURPOSES = {
  salPigeons: { about: "Sal feeds the pigeons", label: "feeding the pigeons", log: "fed the pigeons at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  kowalskiBroom: { about: "Halina Kowalski chases Biscuit the cat off with a broom", label: "chasing the cat off with a broom", log: "went after Biscuit with a broom at", mood: M.angry, outdoor: false, drive: false, crime: C.none, launch: STORY },
  biscuitSteals: { about: "Biscuit the cat steals fish", label: "stealing fish", log: "stole fish from", mood: M.hungry, outdoor: false, drive: false, crime: C.none, launch: STORY },
  jamalFlyers: { about: "Jamal puts up flyers for Pepper, a lost cat", label: "looking for Pepper", log: "put up flyers for Pepper around", mood: M.worried, outdoor: false, drive: false, crime: C.none, launch: STORY },
  deeCoffee: { about: "Dee gets coffee before the broadcast", label: "coffee before the broadcast", log: "walked to the bodega for coffee at", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  okaforParty: { about: "the Okafors' Friday party", label: "the Friday party", log: "went to the Friday party at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  vanRepair: { about: "Vince fixes his van, again", label: "fixing the van", log: "went to fix the van, again, at", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  tabbyPlay: { about: "the tabby gang runs about", label: "a run", log: "ran across", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  dogChase: { about: "a dog chases the tabby gang", label: "chasing the cats", log: "chased the tabby gang across", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  mechanicOut: { about: "the mechanic comes out to look at a wreck", label: "looking at the wreck", log: "came out to look at the wreck at", mood: M.busy, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/civilian-events.ts#sendMechanicOut"] },
  partyGuest: { about: "a guest goes up to the Friday party", label: "the Friday party", log: "went up to the Friday party at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: CANDIDATE },
  busAway: { about: "takes the bus out of the neighbourhood", label: "the bus", log: "took the bus from", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: CANDIDATE },
  coffee: { about: "goes for a coffee", label: "a coffee", log: "went for a coffee at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: TABLE },
  drink: { about: "goes for a drink", label: "a drink", log: "went for a drink at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: TABLE },
  stoopSit: { about: "sits out on the stoop", label: "sitting out on the stoop", log: "sat out on the stoop at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  stoopTalk: { about: "stops to chat with a neighbour", label: "a chat with a neighbour", log: "stopped to chat at", mood: M.happy, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  argue: { about: "has a row with a neighbour", label: "a row with a neighbour", log: "went to have it out at", mood: M.angry, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  loiter: { about: "hangs about outside a shop", label: "hanging about", log: "hung about outside", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  report: { about: "calls the police about a crime seen", label: "calling the police", log: "called the police from", mood: M.busy, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-reactions.ts#witnessAll"] },
  flee: { about: "runs home from trouble, or lies low when wanted", label: "getting away", log: "ran for it to", mood: M.afraid, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/society-reactions.ts#fleeHome", ...TABLE] },
  shoplift: { about: "lifts something from a shop", label: "shoplifting", log: "went to lift something from", mood: M.worried, outdoor: false, drive: false, crime: C.theft, launch: TABLE },
  mug: { about: "looks for someone to mug", label: "looking for someone to mug", log: "went looking for trouble at", mood: M.worried, outdoor: true, drive: false, crime: C.mugging, launch: TABLE },
  breakIn: { about: "tries the parked cars", label: "trying the parked cars", log: "went to try the cars outside", mood: M.worried, outdoor: true, drive: false, crime: C.breakIn, launch: TABLE },
  fight: { about: "gets into a fight in the street", label: "a fight", log: "got into a fight outside", mood: M.angry, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-reactions.ts#enterFight"] },
  lookOn: { about: "stands at the door looking at trouble", label: "looking on", log: "stood looking at the trouble outside", mood: M.afraid, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-alarm.ts#alarmAt"] },
  callAmbulance: { about: "calls an ambulance for someone down", label: "calling an ambulance", log: "called an ambulance from", mood: M.worried, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-alarm.ts#callAmbulanceFor"] },
  // PersonCore
  stormOut: { about: "walks out of a job she has had enough of", label: "walking out of the job", log: "walked out of the job at", mood: M.angry, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-work.ts#walkOut"] },
  partFight: { about: "steps in between two who fight", label: "breaking up a fight", log: "broke up a fight outside", mood: M.busy, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-reactions.ts#stepIn"] },
  // NightLife
  meetUp: { about: "waits at a door for the friends she is going out with", label: "meeting friends", log: "went to meet friends at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: [`${OUTINGS}goToMeeting`] },
  nightOut: { about: "an evening out with friends", label: "a night out with friends", log: "went out with friends to", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: [`${OUTINGS}setOut`, `${OUTINGS}leadOn`] },
  mealOut: { about: "the household eats out together", label: "a meal out with the family", log: "went out to eat with the family at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/society-invitations.ts#takeHouseholdOut"] },
  homeward: { about: "walks home from an evening or a meal out", label: "the way home", log: "set off home to", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: [`${OUTINGS}breakUp`] },
  race: { about: "races the others there down the street", label: "a race down the street", log: "raced the others to", mood: M.happy, outdoor: true, drive: false, crime: C.none, launch: [`${OUTINGS}callItANight`] },
} as const satisfies Readonly<Record<string, PurposeRow>>;

/** Needs then purposes: every leg purpose by its code. */
export const LEG_PURPOSES: readonly PurposeRow[] = [...Object.values(NEEDS), ...Object.values(PURPOSES)];

/** What a civilian is doing that her drawing animates. `words` is the look-at bubble's (null when the line above says it), `clip` a finite clip's length in seconds (0 loops until its owner ends it). */
type ActivityRow = Row & { readonly words: string | null; readonly clip: number; readonly launch: Launch };

const READ = "ai/civilians/society-activity.ts#";
const ACTS = "ai/civilians/society-act-reader.ts#";
const LAW: Launch = ["ai/openworld-crime/crime-poses.ts#fillCopPoses"];
const LED: Launch = ["ai/openworld-crime/car-boarding.ts#suspectAtDoor"];
const CROWD_WRITES = "ai/civilians/civilian-crowd.ts#writeActivity";

export const ACTIVITIES = {
  none: { about: "walking, or standing still", words: null, clip: 0, launch: [`${READ}readActivity`] },
  idle: { about: "standing about", words: null, clip: 0, launch: [`${READ}readOutdoor`, `${READ}readIndoors`] },
  talk: { about: "talking with someone", words: "talking", clip: 0, launch: [`${READ}readOutdoor`] },
  buy: { about: "buying at the counter", words: "buying at the counter", clip: 3.2, launch: [`${READ}readBuying`] },
  door: { about: "going through a door", words: "going through a door", clip: 1.8, launch: [`${READ}readWalk`] },
  sitDown: { about: "sitting down", words: "sitting down", clip: 1.2, launch: [`${READ}readSitting`] },
  sit: { about: "seated on a chair or a bench", words: "sitting", clip: 0, launch: [`${READ}readRoom`, `${READ}readIndoors`] },
  standUp: { about: "getting up", words: "getting up", clip: 1.1, launch: [`${READ}readSitting`] },
  bump: { about: "bumped into someone", words: "bumped into someone", clip: 0.7, launch: [CROWD_WRITES] },
  swing: { about: "swinging a punch", words: "swinging a punch", clip: 0.6, launch: [`${READ}readFight`] },
  block: { about: "blocking a punch", words: "blocking a punch", clip: 0, launch: [`${READ}readFight`] },
  hit: { about: "taking a hit", words: "taking a hit", clip: 0.9, launch: [`${READ}readFight`, CROWD_WRITES] },
  sitSteps: { about: "sitting out on the stoop", words: "sitting out on the stoop", clip: 0, launch: [`${READ}readOutdoor`] },
  cuffing: { about: "a cop cuffing a suspect", words: "cuffing a suspect", clip: 1.5, launch: LAW },
  cuffed: { about: "in handcuffs", words: "in handcuffs", clip: 0, launch: LAW },
  arresting: { about: "a cop making an arrest", words: "making an arrest", clip: 1.5, launch: LAW },
  escorting: { about: "a cop leading a suspect away", words: "leading a suspect away", clip: 0, launch: LAW },
  carIn: { about: "getting into a car", words: "getting into a car", clip: 2.6, launch: [`${READ}readWalk`] },
  carOut: { about: "getting out of a car", words: "getting out of a car", clip: 2.4, launch: [`${READ}readWalk`] },
  phoneCall: { about: "phoning for an ambulance", words: "phoning for an ambulance", clip: 0, launch: [`${READ}readWatcher`] },
  kneel: { about: "a medic kneeling by someone hurt", words: "kneeling by someone hurt", clip: 0, launch: ["engine/engine-openworld-medics.ts#placeMedics"] },
  recoil: { about: "flinching back from danger", words: "flinching back", clip: 0.9, launch: [`${READ}readFlinch`, `${READ}readWatcher`] },
  carInLed: { about: "a suspect put into a patrol car by the cop leading her", words: "getting into a patrol car", clip: 1.8, launch: LED },
  carOutLed: { about: "a suspect let out of a patrol car by the cop leading her", words: "getting out of a patrol car", clip: 1.6, launch: LED },
  // PeopleMotion
  asleep: { about: "lying asleep in bed", words: "asleep", clip: 0, launch: [`${READ}readActivity`] },
  mourn: { about: "standing with bowed head", words: "paying respects", clip: 0, launch: [`${READ}readActivity`] },
  leadChild: { about: "leading a small child by the hand", words: "out with a child", clip: 0, launch: [`${READ}readActivity`] },
  ledByHand: { about: "a small child led by the hand", words: "holding a grown-up's hand", clip: 0, launch: [`${READ}readActivity`] },
  pushPram: { about: "pushing a pram", words: "pushing a pram", clip: 0, launch: [`${READ}readActivity`] },
  pickUp: { about: "bending to the ground to pick something up or set it down", words: "picking something up", clip: 1.6, launch: [`${READ}readActivity`] },
  tossLitter: { about: "dropping something into a bin", words: "using a bin", clip: 1.3, launch: [`${READ}readActivity`] },
  stagger: { about: "reeling drunk", words: "reeling", clip: 0, launch: [`${ACTS}readWalkingAct`] },
  dance: { about: "dancing in a bar, on a bench or on a car", words: "dancing", clip: 0, launch: [`${ACTS}readRoomAct`, `${ACTS}readStreetAct`] },
  cheers: { about: "raising a glass to the others", words: "raising a glass", clip: 2.8, launch: [`${ACTS}readRoomAct`] },
  sweep: { about: "sweeping with a broom", words: "sweeping up", clip: 0, launch: [`${READ}readActivity`] },
  sing: { about: "singing out loud in the street", words: "singing", clip: 0, launch: [`${ACTS}readWalkingAct`] },
  howl: { about: "howling at the moon", words: "howling at the moon", clip: 0, launch: [`${ACTS}readStreetAct`] },
  hugPost: { about: "hugging a post", words: "hugging a post", clip: 0, launch: [`${ACTS}readStreetAct`] },
  wearBin: { about: "walking about with a bin over the head", words: "wearing a bin", clip: 0, launch: [`${ACTS}readStreetAct`] },
} as const satisfies Readonly<Record<string, ActivityRow>>;

/**
 * The host's input event kinds (wire byte, `net/crowd-codec.ts`). `brain` names the handlers that apply one (none: it rides the log for the
 * engine and the brain drops it); `remark` is what a bystander calls it, null for a kind nobody remarks on.
 */
type EventKindRow = Row & { readonly remark: string | null; readonly brain: Launch };

const EVENTS = "ai/civilians/civilian-events.ts#";
const REACT = "ai/civilians/society-reactions.ts#";
const ALARM = "ai/civilians/society-alarm.ts#";
const SECOND_PARTY: Launch = [`${EVENTS}queueEvents`];

export const EVENT_KINDS = {
  knock: { about: "a car ran a civilian down", remark: "someone knocked down", brain: [`${EVENTS}knockResident`, `${REACT}applyKnockWitness`, `${ALARM}alarmAtKnock`, `${EVENTS}applyKnock`] },
  wreck: { about: "a car crashed into a building", remark: "the crash", brain: [`${EVENTS}sendMechanicOut`, `${ALARM}alarmAt`, `${EVENTS}applyWreck`] },
  crime: { about: "a crime was committed", remark: "the crime", brain: [`${REACT}applyCrime`, `${REACT}reactToCrime`] },
  bust: { about: "the police arrested someone", remark: "the arrest", brain: [`${REACT}applyBust`, `${REACT}releaseFightPartner`] },
  push: { about: "someone was shoved", remark: "the shoving", brain: [`${REACT}applyPush`] },
  fight: { about: "a fight broke out", remark: "the fight", brain: [`${REACT}startFight`] },
  alongside: { about: "the other civilian in a push or fight", remark: null, brain: SECOND_PARTY },
  walker: { about: "the player on foot in a push or fight", remark: null, brain: SECOND_PARTY },
  jaywalk: { about: "the police arrested a jaywalker", remark: "the jaywalker", brain: [`${REACT}applyJaywalk`] },
  copDown: { about: "a car knocked a cop down", remark: "the cop knocked down", brain: [] },
  ambulance: { about: "someone down needs an ambulance", remark: "the ambulance", brain: [`${ALARM}callAmbulanceFor`] },
  danger: { about: "a crash or a car heading at someone", remark: "the near miss", brain: [`${ALARM}alarmAt`] },
  ambulanceStage: { about: "where the ambulance is", remark: null, brain: [] },
  car: { about: "the car that nudged someone in a push", remark: null, brain: SECOND_PARTY },
  arrestRide: { about: "an arrested resident and her cop start getting into a patrol car", remark: null, brain: [] },
  arrestAlight: { about: "an arrested resident and her cop start getting out of a patrol car", remark: null, brain: [] },
  spared: { about: "the hook took a suspect out of the police's hands", remark: null, brain: [] },
  footChase: { about: "the cops were sent after a player on foot", remark: null, brain: [] },
  footArrest: { about: "a cop has a player on foot in custody", remark: null, brain: [] },
  // NightLife
  sentHome: { about: "a cop sent someone making a fool of themselves home", remark: "the police sending someone home", brain: ["ai/civilians/society-antics.ts#applySentHome"] },
  antics: { about: "a player does something silly in the street", remark: "someone playing the fool", brain: ["ai/civilians/society-antics.ts#catchOn"] },
} as const satisfies Readonly<Record<string, EventKindRow>>;

/**
 * The life log's codes and the mood code each leaves; walks are logged from `VISIT_BASE` on, coded after these. `stress` is what it does to her nerves: the share of the way to the end of her rope (over 0), or back to
 * calm (under 0); none: nothing.
 */
type LogRow = Row & { readonly mood: number; readonly stress?: number };

export const LOG_EVENTS = {
  none: { about: "no event", mood: M.fine },
  arrived: { about: "moved into the neighbourhood", mood: M.happy },
  born: { about: "was born", mood: M.happy },
  gotJob: { about: "got a job", mood: M.proud, stress: -0.25 },
  retired: { about: "retired from work", mood: M.fine, stress: -0.3 },
  fired: { about: "lost a job", mood: M.sad, stress: 0.3 },
  promoted: { about: "was promoted", mood: M.proud, stress: -0.1 },
  relationship: { about: "started seeing someone", mood: M.busy, stress: -0.15 },
  breakup: { about: "broke up", mood: M.sad, stress: 0.25 },
  married: { about: "got married", mood: M.happy, stress: -0.25 },
  baby: { about: "had a baby", mood: M.exhausted, stress: 0.1 },
  moved: { about: "moved house", mood: M.happy, stress: 0.05 },
  injured: { about: "was injured", mood: M.hurt, stress: 0.2 },
  cured: { about: "got better", mood: M.happy, stress: -0.1 },
  knocked: { about: "was knocked down by a car", mood: M.hurt, stress: 0.3 },
  backFromHospital: { about: "came back from hospital", mood: M.happy },
  workplaceClosed: { about: "the workplace shut", mood: M.sad, stress: 0.15 },
  workplaceReopened: { about: "the workplace reopened", mood: M.happy, stress: -0.1 },
  lostSomeone: { about: "lost someone close", mood: M.sad, stress: 0.4 },
  familyKnocked: { about: "family was knocked down", mood: M.sad, stress: 0.3 },
  stoopWrecked: { about: "a car wrecked the stoop", mood: M.angry, stress: 0.15 },
  staticComplaint: { about: "the midnight radio's static", mood: M.annoyed, stress: 0.03 },
  backOnBus: { about: "came back on the bus", mood: NO_MOOD },
  shoplifted: { about: "lifted something from a shop", mood: M.worried, stress: 0.05 },
  muggedSomeone: { about: "mugged someone", mood: M.worried, stress: 0.05 },
  brokeIntoCar: { about: "broke into a car", mood: M.worried, stress: 0.05 },
  wasMugged: { about: "was mugged", mood: M.afraid, stress: 0.3 },
  carBrokenInto: { about: "the car was broken into", mood: M.angry, stress: 0.15 },
  shopRobbed: { about: "the shop was robbed", mood: M.angry, stress: 0.1 },
  reportedCrime: { about: "reported a crime", mood: M.busy },
  fledDanger: { about: "ran home from trouble", mood: M.afraid, stress: 0.1 },
  arrested: { about: "was arrested", mood: M.sad, stress: 0.25 },
  released: { about: "was let out of custody", mood: M.annoyed },
  fought: { about: "got into a fight", mood: M.angry, stress: 0.15 },
  foughtStranger: { about: "fought a stranger", mood: M.angry, stress: 0.1 },
  foughtWalker: { about: "fought someone on foot", mood: M.angry, stress: 0.15 },
  jaywalkArrest: { about: "was arrested for jaywalking", mood: M.annoyed, stress: 0.1 },
  sawDanger: { about: "saw trouble outside", mood: M.afraid, stress: 0.05 },
  calledAmbulance: { about: "called an ambulance", mood: M.worried, stress: 0.05 },
  // PersonCore
  walkedOut: { about: "had enough and walked out of the job", mood: M.angry, stress: -0.5 },
  sawWalkout: { about: "saw a workmate walk out", mood: M.busy, stress: 0.05 },
  stayedAway: { about: "stayed away from work", mood: M.fine, stress: -0.1 },
  hungover: { about: "woke with a hangover", mood: M.exhausted, stress: 0.03 },
  partedFight: { about: "broke up a fight", mood: M.proud },
  // NightLife
  newFriend: { about: "made a friend", mood: M.happy, stress: -0.05 },
  stoodUp: { about: "waited for friends who never came", mood: M.lonely, stress: 0.05 },
  wentWithout: { about: "gave up waiting for a friend who was late", mood: M.annoyed },
  missedFriend: { about: "went out without a friend who is ill or in trouble", mood: M.worried },
  treated: { about: "paid for everybody at the table", mood: M.proud, stress: -0.05 },
  wasTreated: { about: "was treated by a friend", mood: M.happy, stress: -0.05 },
  boughtRound: { about: "bought the whole bar shots", mood: M.proud, stress: -0.1 },
  toasted: { about: "drank to somebody's good news", mood: M.happy, stress: -0.05 },
  gotTalking: { about: "got talking to somebody in the bar", mood: M.happy, stress: -0.05 },
  turnedDown: { about: "was turned down in the bar", mood: M.sad, stress: 0.05 },
  quarrelled: { about: "fell out with somebody in the bar", mood: M.angry, stress: 0.1 },
  wonFight: { about: "won a fight", mood: M.proud },
  wonRace: { about: "won a race down the street", mood: M.proud, stress: -0.05 },
  sang: { about: "sang out loud in the street", mood: M.happy, stress: -0.05 },
  dancedOnBench: { about: "danced on a bench", mood: M.happy, stress: -0.05 },
  climbedCar: { about: "danced on the bonnet of a parked car", mood: M.happy, stress: -0.05 },
  huggedPost: { about: "hugged a lamp post", mood: M.happy, stress: -0.05 },
  woreBin: { about: "wore a litter bin as a hat", mood: M.happy, stress: -0.05 },
  sleptOnBench: { about: "fell asleep on a bench", mood: M.exhausted },
  howled: { about: "howled at the moon", mood: M.happy, stress: -0.05 },
  sawAntics: { about: "laughed at what a friend got up to", mood: M.happy, stress: -0.05 },
  wokenUp: { about: "was woken by somebody's noise in the street", mood: M.annoyed, stress: 0.05 },
  complained: { about: "called the police about noise in the street", mood: M.annoyed },
  toldToGoHome: { about: "was sent home by the police", mood: M.annoyed },
  embarrassed: { about: "would rather not think about last night", mood: M.worried, stress: 0.05 },
} as const satisfies Readonly<Record<string, LogRow>>;

/** What a place is to the people who go there. `hours` are the default opening hours [from, to) when the map gives none (null: always open); `meals` the hours [from, to) it cooks in, none for a place with no kitchen. */
type VenueRow = Row & { readonly hours: readonly [number, number] | null; readonly seated: boolean; readonly counter: boolean; readonly meals?: readonly [number, number] };

export const VENUES = {
  other: { about: "anywhere else", hours: null, seated: false, counter: false },
  home: { about: "a home", hours: null, seated: false, counter: false },
  office: { about: "a workplace", hours: null, seated: false, counter: false },
  coffee: { about: "a coffee shop, open in the morning", hours: [6, 15], seated: true, counter: true, meals: [7, 17] },
  bar: { about: "a bar, open from dusk; one that opens earlier is a restaurant till the evening", hours: [16, 3], seated: true, counter: true, meals: [11, 21] },
  diner: { about: "a diner", hours: [7, 23], seated: true, counter: true, meals: [7, 23] },
  shop: { about: "a shop, open by day", hours: [7, 22], seated: false, counter: true },
  supermarket: { about: "a supermarket", hours: [8, 21], seated: false, counter: true },
  park: { about: "a park or hangout", hours: null, seated: false, counter: false },
  transit: { about: "a bus stop", hours: null, seated: false, counter: false },
} as const satisfies Readonly<Record<string, VenueRow>>;
