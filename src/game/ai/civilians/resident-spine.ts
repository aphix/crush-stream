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
  // Tenants
  gambling: { about: "playing cards for money when the police come" },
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
const DUTY = "ai/civilians/society-duties.ts#";
const REPO = "ai/civilians/society-repo.ts#";
const OUTINGS = "ai/civilians/society-outings.ts#";
const TENANTS = "ai/civilians/society-tenants.ts#";
const RADIO = "ai/civilians/society-radio.ts#";
const LAMPS = "ai/civilians/society-lamps.ts#";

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
  salPigeons: { about: "whoever has the coop feeds the pigeons, or learns to", label: "feeding the pigeons", log: "fed the pigeons at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  kowalskiBroom: { about: "whoever guards the Kowalskis' yard chases Biscuit the cat off with a broom", label: "chasing the cat off with a broom", log: "went after Biscuit with a broom at", mood: M.angry, outdoor: false, drive: false, crime: C.none, launch: STORY },
  biscuitSteals: { about: "Biscuit the cat steals fish", label: "stealing fish", log: "stole fish from", mood: M.hungry, outdoor: false, drive: false, crime: C.none, launch: STORY },
  jamalFlyers: { about: "a child puts up flyers for Pepper, a lost cat", label: "looking for Pepper", log: "put up flyers for Pepper around", mood: M.worried, outdoor: false, drive: false, crime: C.none, launch: STORY },
  deeCoffee: { about: "the radio's host gets coffee before the broadcast", label: "coffee before the broadcast", log: "walked to the bodega for coffee at", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  okaforParty: { about: "the Okafors' Friday party", label: "the Friday party", log: "went to the Friday party at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  vanRepair: { about: "whoever has the old van fixes it, again", label: "fixing the van", log: "went to fix the van, again, at", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  tabbyPlay: { about: "the tabby gang runs about", label: "a run", log: "ran across", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  dogChase: { about: "a dog chases the tabby gang", label: "chasing the cats", log: "chased the tabby gang across", mood: M.restless, outdoor: false, drive: false, crime: C.none, launch: STORY },
  mechanicOut: { about: "the mechanic comes out to look at a wreck", label: "looking at the wreck", log: "came out to look at the wreck at", mood: M.busy, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/civilian-events.ts#sendMechanicOut"] },
  partyGuest: { about: "a guest goes up to the Friday party", label: "the Friday party", log: "went up to the Friday party at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: CANDIDATE },
  busAway: { about: "takes the bus out of the neighbourhood", label: "the bus", log: "took the bus from", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: CANDIDATE },
  coffee: { about: "goes for a coffee", label: "a coffee", log: "went for a coffee at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: TABLE },
  drink: { about: "goes for a drink", label: "a drink", log: "went for a drink at", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: TABLE },
  stoopSit: { about: "sits out on the stoop", label: "sitting out on the stoop", log: "sat out on the stoop at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  stoopTalk: { about: "stops to chat with a neighbour", label: "a chat with a neighbor", log: "stopped to chat at", mood: M.happy, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  argue: { about: "has a row with a neighbour", label: "an argument with a neighbor", log: "went to have it out at", mood: M.angry, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  loiter: { about: "hangs about outside a shop", label: "hanging around", log: "hung around outside", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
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
  // CityServices
  sweep: { about: "sweeps the streets, a job", label: "sweeping the street", log: "swept the street to", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/civilian-plan.ts#sweepOn"] },
  // NightLife
  meetUp: { about: "waits at a door for the friends she is going out with", label: "meeting friends", log: "went to meet friends at", mood: NO_MOOD, outdoor: true, drive: true, crime: C.none, launch: [`${OUTINGS}goToMeeting`] },
  nightOut: { about: "an evening out with friends", label: "a night out with friends", log: "went out with friends to", mood: M.happy, outdoor: false, drive: true, crime: C.none, launch: [`${OUTINGS}setOut`, `${OUTINGS}leadOn`] },
  mealOut: { about: "the household eats out together", label: "a meal out with the family", log: "went out to eat with the family at", mood: M.happy, outdoor: false, drive: true, crime: C.none, launch: ["ai/civilians/society-invitations.ts#takeHouseholdOut"] },
  homeward: { about: "walks home from an evening or a meal out", label: "the way home", log: "set off home to", mood: NO_MOOD, outdoor: false, drive: true, crime: C.none, launch: [`${OUTINGS}breakUp`] },
  race: { about: "races the others there down the street", label: "a race down the street", log: "raced the others to", mood: M.happy, outdoor: true, drive: false, crime: C.none, launch: [`${OUTINGS}callItANight`] },
  // LifeCycle
  school: { about: "goes to school", label: "school", log: "went to school at", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: [`${DUTY}goToSchool`] },
  schoolRun: { about: "brings a child to school", label: "bringing a child to school", log: "brought a child to", mood: NO_MOOD, outdoor: true, drive: true, crime: C.none, launch: [`${DUTY}goToSchool`, `${DUTY}fetchFromSchool`] },
  funeral: { about: "stands at the grave at a funeral", label: "a funeral", log: "stood at a grave in", mood: M.sad, outdoor: true, drive: false, crime: C.none, launch: [`${DUTY}attendFuneral`] },
  // Riders
  lift: { about: "gives friends a lift home", label: "a ride home for friends", log: "gave a friend a ride to", mood: M.happy, outdoor: true, drive: true, crime: C.none, launch: ["ai/civilians/society-lifts.ts#driveOn"] },
  // IdleLife
  walkDog: { about: "takes the dog out", label: "walking the dog", log: "walked the dog from", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/society-dog-walks.ts#takeOut"] },
  seekStray: { about: "goes to feed the stray dog that is getting to know her", label: "looking for a stray dog", log: "went to feed a stray dog by", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/society-dogs.ts#goToStray"] },
  // Tenants
  clubQueue: { about: "waits at the club's door to be let in", label: "the club", log: "waited in line at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  clubNight: { about: "dances the night away at the club", label: "a night at the club", log: "went in to dance at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: [`${TENANTS}goInside`] },
  knock: { about: "knocks at the card room's door", label: "a knock at a door", log: "knocked at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  cards: { about: "plays cards for money", label: "a card game", log: "went in to play cards at", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: [`${TENANTS}goInside`] },
  redLamp: { about: "sits in the parlor behind the red lamp door", label: "an evening in the parlor", log: "went in at", mood: NO_MOOD, outdoor: false, drive: false, crime: C.none, launch: TABLE },
  keepDoor: { about: "keeps the door of a place at night, a job", label: "keeping the door", log: "kept the door of", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: [`${TENANTS}tendDoors`] },
  artShow: { about: "looks at an artist's show", label: "an artist's show", log: "went to see the show at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: TABLE },
  gamerNight: { about: "plays games at a friend's half the night", label: "a night of games", log: "went to play games at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: [`${OUTINGS}setOut`] },
  sleepRough: { about: "someone with no home sleeps in a doorway", label: "a place to sleep", log: "slept rough outside", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  bottles: { about: "someone with no home collects cans and bottles", label: "looking for bottles", log: "looked for bottles by", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  askChange: { about: "someone with no home asks passers-by for change", label: "asking for change", log: "asked for change outside", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  // CityServices
  leftovers: { about: "someone with no home waits for what a kitchen has left", label: "something to eat", log: "waited for the leftovers at", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  binFood: { about: "someone with no home looks for food in a bin", label: "looking in the trash for food", log: "looked in the trash by", mood: NO_MOOD, outdoor: true, drive: false, crime: C.none, launch: TABLE },
  sentAway: { about: "put on the bus to the regional jail", label: "the bus to the regional jail", log: "was taken to the bus at", mood: M.sad, outdoor: true, drive: false, crime: C.none, launch: ["ai/civilians/civilian-plan.ts#decideResident"] },
  // RealDoors
  service: { about: "sits in church at a funeral's service", label: "a funeral service", log: "sat at a funeral service in", mood: M.sad, outdoor: false, drive: false, crime: C.none, launch: [`${DUTY}attendFuneral`] },
  // Heirs
  midnightShow: { about: "sits up at the mast for the pirate radio's midnight show, as its host or to learn it", label: "the midnight show", log: "did the midnight show at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  benchWork: { about: "works at the garage's bench, or learns to", label: "work at the bench", log: "worked at the bench of", mood: M.busy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  petition: { about: "asks for signatures against the pirate radio at its door", label: "a petition against the radio", log: "asked for signatures outside", mood: M.annoyed, outdoor: true, drive: false, crime: C.none, launch: [`${RADIO}takeSides`] },
  pullPlug: { about: "climbs up to turn the pirate radio off", label: "turning that radio off", log: "climbed up to turn the radio off at", mood: M.angry, outdoor: false, drive: false, crime: C.none, launch: [`${RADIO}takeSides`] },
  warnRadio: { about: "runs over to warn the pirate radio of the police", label: "a word of warning", log: "ran to warn them at", mood: M.worried, outdoor: true, drive: false, crime: C.none, launch: [`${RADIO}callPolice`] },
  // Stories of those who live there anyway
  repoLot: { about: "whoever has the private tow truck waits at her lot for people to pay", label: "her own towing lot", log: "waited for people to pay at", mood: M.busy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  roofGolf: { about: "whoever has the driving range on the roof runs it", label: "the driving range", log: "ran the driving range at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: STORY },
  golfGuest: { about: "a grown-up goes up to the driving range while it is open", label: "hitting golf balls", log: "hit balls off the roof at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/society-golf.ts#rangeFor"] },
  iceCream: { about: "goes out to the ice cream truck and home again", label: "an ice cream", log: "had an ice cream and went back to", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: ["ai/civilians/society-ice-cream.ts#hearJingle"] },
  guardSpot: { about: "whoever guards his parking spot sits by it on a lawn chair", label: "guarding his parking spot", log: "guarded the parking spot outside", mood: M.busy, outdoor: true, drive: true, crime: C.none, launch: STORY },
  driveOut: { about: "whoever guards his parking spot drives off for the morning, however near, and the lawn chair holds it", label: "a drive for coffee, his spot saved", log: "drove out for coffee to", mood: M.fine, outdoor: false, drive: true, crime: C.none, launch: STORY },
  blockParty: { about: "goes to the neighbors' party in the closed street", label: "the block party", log: "was at the", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: [`${DUTY}attendParty`] },
  // Children at play
  playCatch: { about: "throws a ball about with a friend at the park's court", label: "a game of catch", log: "played catch at", mood: M.happy, outdoor: false, drive: false, crime: C.none, launch: [`${OUTINGS}playCatch`] },
  fetchChild: { about: "walks over to where a child of the household plays on after dark", label: "fetching a child home", log: "went to fetch a child from", mood: M.annoyed, outdoor: true, drive: false, crime: C.none, launch: [`${LAMPS}missChildren`] },
  tellOff: { about: "tells a child off for playing on after the street lamps came on", label: "telling a child off", log: "told a child off at", mood: M.angry, outdoor: false, drive: false, crime: C.none, launch: [`${LAMPS}tellOff`] },
  toldOff: { about: "is told off for playing on after the street lamps came on", label: "being told off", log: "was told off at", mood: M.sad, outdoor: false, drive: false, crime: C.none, launch: [`${LAMPS}keepLamps`] },
  payRita: { about: "goes to Rita Repo's lot to pay for her towed car, and drives it home", label: "getting the car back", log: "paid Rita Repo for the car at", mood: M.annoyed, outdoor: false, drive: false, crime: C.none, launch: [`${REPO}fetchTowedCar`] },
  chaseTruck: { about: "runs out after the tow truck that has her car, and home again", label: "stopping that tow truck", log: "ran after the tow truck and came back to", mood: M.angry, outdoor: false, drive: false, crime: C.none, launch: [`${REPO}applyRepoed`] },
} as const satisfies Readonly<Record<string, PurposeRow>>;

/** Needs then purposes: every leg purpose by its code. */
export const LEG_PURPOSES: readonly PurposeRow[] = [...Object.values(NEEDS), ...Object.values(PURPOSES)];

/** What a civilian is doing that her drawing animates. `words` is the look-at bubble's (null when the line above says it), `clip` a finite clip's length in seconds (0 loops until its owner ends it). */
type ActivityRow = Row & { readonly words: string | null; readonly clip: number; readonly launch: Launch };

const READ = "ai/civilians/society-activity.ts#";
const ACTS = "ai/civilians/society-act-reader.ts#";
const FIDGET = "ai/civilians/society-idle.ts#readFidget";
const LAW: Launch = ["ai/openworld-crime/crime-poses.ts#fillCopPoses"];
const CATCH: Launch = ["ai/civilians/society-catch.ts#readCatch"];
const IN_THE_OPEN: Launch = ["ai/civilians/society-open-air.ts#readOpenAir"];
const POLICE_HOLDS: Launch = ["ai/openworld-crime/crime-poses.ts#writeHolds"];
const HOPS: Launch = ["ai/openworld-crime/hurdles.ts#pose"];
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
  phoneCall: { about: "phoning for an ambulance, or a cop for the tow truck", words: "calling an ambulance", clip: 0, launch: [`${READ}readWatcher`, `${ACTS}readStreetAct`, ...LAW] },
  kneel: { about: "a medic kneeling by someone hurt", words: "kneeling by someone hurt", clip: 0, launch: ["engine/engine-openworld-medics.ts#placeMedics"] },
  recoil: { about: "flinching back from danger", words: "flinching back", clip: 0.9, launch: [`${READ}readFlinch`, `${READ}readWatcher`] },
  carInLed: { about: "a suspect put into a patrol car by the cop leading her", words: "getting into a patrol car", clip: 1.8, launch: LED },
  carOutLed: { about: "a suspect let out of a patrol car by the cop leading her", words: "getting out of a patrol car", clip: 1.6, launch: LED },
  // PeopleMotion
  asleep: { about: "lying asleep in bed", words: "asleep", clip: 0, launch: [`${READ}readAsleep`] },
  mourn: { about: "standing with bowed head", words: "paying respects", clip: 0, launch: [`${READ}readGraveside`] },
  leadChild: { about: "leading a small child by the hand", words: "out with a child", clip: 0, launch: [`${READ}readHand`] },
  ledByHand: { about: "a small child led by the hand", words: "holding a grown-up's hand", clip: 0, launch: [`${READ}readHand`] },
  pushPram: { about: "pushing a pram", words: "pushing a baby carriage", clip: 0, launch: [`${READ}readHand`] },
  pickUp: { about: "bending to the ground to pick something up or set it down", words: "picking something up", clip: 1.6, launch: [`${READ}readActivity`] },
  tossLitter: { about: "dropping something into a bin", words: "using a trash can", clip: 1.3, launch: [`${READ}readActivity`] },
  stagger: { about: "reeling drunk", words: "reeling", clip: 0, launch: [`${ACTS}readWalkingAct`] },
  dance: { about: "dancing in a bar, on a bench or on a car", words: "dancing", clip: 0, launch: [`${ACTS}readRoomAct`, `${ACTS}readStreetAct`] },
  cheers: { about: "raising a glass to the others", words: "raising a glass", clip: 2.8, launch: [`${ACTS}readRoomAct`] },
  sweep: { about: "sweeping with a broom", words: "sweeping up", clip: 0, launch: [`${READ}readActivity`] },
  sing: { about: "singing out loud in the street", words: "singing", clip: 0, launch: [`${ACTS}readWalkingAct`] },
  howl: { about: "howling at the moon", words: "howling at the moon", clip: 0, launch: [`${ACTS}readStreetAct`] },
  hugPost: { about: "hugging a post", words: "hugging a post", clip: 0, launch: [`${ACTS}readStreetAct`] },
  wearBin: { about: "walking about with a bin over the head", words: "wearing a trash can", clip: 0, launch: [`${ACTS}readStreetAct`] },
  // PersonCore: suspects with a will of their own
  handsUp: { about: "standing with both hands up before a cop, or whoever takes her car", words: "giving up, hands in the air", clip: 0, launch: LAW },
  // Rooftops
  climb: { about: "going up or down a ladder", words: "climbing a ladder", clip: 0, launch: ["engine/onfoot-figure.ts#hang"] },
  // IdleLife
  feedDog: { about: "crouching to hold out food to a stray", words: "feeding a stray", clip: 0, launch: [`${ACTS}readStreetAct`] },
  leadDog: { about: "out with a dog on a leash", words: "walking the dog", clip: 0, launch: [`${READ}readHand`, `${ACTS}readStreetAct`] },
  handsInPockets: { about: "standing with both hands in the pockets", words: null, clip: 0, launch: [FIDGET] },
  stretch: { about: "stretching both arms overhead", words: "having a stretch", clip: 4.5, launch: [FIDGET] },
  checkWatch: { about: "looking at the watch", words: "checking the time", clip: 3.5, launch: [FIDGET] },
  shiver: { about: "hugging herself against the cold of the night", words: "shivering", clip: 0, launch: [FIDGET] },
  wipeSweat: { about: "wiping the forehead in the heat of noon", words: null, clip: 4, launch: [FIDGET] },
  sway: { about: "swaying on her feet, drunk", words: "swaying", clip: 0, launch: [FIDGET] },
  paint: { about: "an artist painting at the easel at home", words: "painting", clip: 0, launch: [`${READ}readAtEasel`] },
  // Takedown
  tackle: { about: "a cop diving at somebody who runs", words: "tackling somebody", clip: 1.6, launch: POLICE_HOLDS },
  drag: { about: "a cop dragging somebody off by the arms", words: "dragging somebody off", clip: 0, launch: POLICE_HOLDS },
  mend: { about: "a worker of City Works kneeling at something broken in the street", words: "repairing something", clip: 0, launch: ["engine/city-works.ts#writePose"] },
  // Hop: a runner and whoever chases her
  hop: { about: "running over something low, knees up", words: "jumping over something", clip: 0.5, launch: HOPS },
  vault: { about: "running over a fence, a hand on it", words: "climbing over something", clip: 0.5, launch: HOPS },
  // As long as `bump`: the crowd plays one or the other on one clock.
  brush: { about: "turning a shoulder to get past someone", words: null, clip: 0.7, launch: [CROWD_WRITES] },
  teeOff: { about: "hitting a golf ball off the roof", words: "hitting a golf ball", clip: 6, launch: [`${READ}readOnRoof`] },
  // Before the TV at home
  watch: { about: "on the sofa before the TV", words: "watching TV", clip: 0, launch: [`${READ}readOnSofa`] },
  play: { about: "on the sofa with a video game on", words: "playing a video game", clip: 0, launch: [`${READ}readOnSofa`] },
  // At the club
  mix: { about: "playing the club's music at its decks", words: "playing the music", clip: 0, launch: [`${READ}readRoom`] },
  // At the block party
  grill: { about: "cooking at the block party's grill", words: "at the grill", clip: 0, launch: [`${READ}readRoom`] },
  // Catch
  throwBall: { about: "throwing a ball to somebody", words: "throwing the ball", clip: 0.9, launch: CATCH },
  catchBall: { about: "catching a ball", words: "catching the ball", clip: 0.9, launch: CATCH },
  awaitBall: { about: "ready for the ball", words: "waiting for the ball", clip: 0, launch: CATCH },
  // Out after dark
  scold: { about: "telling a child off, a hand up", words: "telling somebody off", clip: 0, launch: IN_THE_OPEN },
  hangHead: { about: "being told off, head down", words: "getting told off", clip: 0, launch: IN_THE_OPEN },
  haulDog: { about: "leaning back on the leash of a dog that goes for another or a cat", words: "holding the dog back", clip: 0, launch: [`${ACTS}readStreetAct`] },
} as const satisfies Readonly<Record<string, ActivityRow>>;

/**
 * The host's input event kinds (wire byte, `net/crowd-codec.ts`). `brain` names the handlers that apply one (none: it rides the log for the
 * engine and the brain drops it); `remark` is what a bystander calls it, null for a kind nobody remarks on.
 */
type EventKindRow = Row & { readonly remark: string | null; readonly brain: Launch };

const EVENTS = "ai/civilians/civilian-events.ts#";
const TOW_OUT = "ai/civilians/society-tow.ts#applyTowOut";
const REACT = "ai/civilians/society-reactions.ts#";
const ALARM = "ai/civilians/society-alarm.ts#";
const CHASE = "ai/civilians/society-chase.ts#";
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
  jaywalk: { about: "the police stopped a jaywalker", remark: "the jaywalker", brain: [`${REACT}applyJaywalk`] },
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
  // CityServices
  serviceCar: { about: "which car is the bus, the rubbish truck, the street sweeper or the ice cream truck", remark: null, brain: [] },
  serviceOut: { about: "the bus, the rubbish truck, the street sweeper or the ice cream truck came to grief, or somebody drove it off", remark: null, brain: ["ai/civilians/society-outage.ts#applyServiceOut"] },
  // Hands
  litterDown: { about: "a player left something lying", remark: null, brain: [`${EVENTS}applyLitter`] },
  litterUp: { about: "a player picked something up", remark: null, brain: [`${EVENTS}applyLitter`] },
  spotX: { about: "where the litter is, west to east", remark: null, brain: SECOND_PARTY },
  spotZ: { about: "where the litter is, north to south", remark: null, brain: SECOND_PARTY },
  // NightLife
  sentHome: { about: "a cop sent someone making a fool of themselves home", remark: "the police sending someone home", brain: ["ai/civilians/society-antics.ts#applySentHome"] },
  antics: { about: "a player does something silly in the street", remark: "someone playing the fool", brain: ["ai/civilians/society-antics.ts#catchOn"] },
  // NeedleSay
  idea: { about: "someone will act on an idea at her next decision", remark: null, brain: ["ai/civilians/society-ideas.ts#ideaOf"] },
  // Hands
  outOfCar: { about: "someone was put out of a car, or left it in the road", remark: "someone being pulled out of a car", brain: ["ai/civilians/society-out-of-car.ts#applyOutOfCar", `${ALARM}alarmAt`] },
  outWay: { about: "the walk node someone out of a car makes for", remark: null, brain: SECOND_PARTY },
  // PeopleMotion
  shotInCar: { about: "how somebody in a car who was shot at is: well, ducked, fleeing or slumped", remark: null, brain: [] },
  // PersonCore: suspects with a will of their own
  ran: { about: "a suspect ran from the police", remark: "the chase", brain: [`${CHASE}applyRan`, `${REACT}releaseFightPartner`] },
  gotAway: { about: "the police lost a suspect", remark: null, brain: [`${CHASE}applyGotAway`] },
  resisted: { about: "a suspect fought the cop who laid hands on her", remark: "the fight with the cop", brain: [`${CHASE}applyResisted`] },
  arrestCar: { about: "the patrol car for an arrested resident and her cop has come, or none does", remark: null, brain: [] },
  chaseStep: { about: "how far the police go after a player now", remark: null, brain: [] },
  // IdleLife
  handFed: { about: "a stray eats out of a player's hand", remark: null, brain: ["ai/civilians/society-dogs.ts#eatFromPlayer"] },
  // Hands
  arrestWreck: { about: "the patrol car with an arrested resident in it has crashed and stands", remark: null, brain: [] },
  brokeOut: { about: "someone arrested climbed out of a crashed patrol car and ran", remark: "the break from the police car", brain: [`${CHASE}applyBrokeOut`] },
  // Getaway
  getaway: { about: "a suspect on the run drove off in a car", remark: "the getaway", brain: [`${CHASE}applyGetaway`] },
  carStolen: { about: "a suspect on the run took a resident's car", remark: "the stolen car", brain: [`${CHASE}applyCarStolen`] },
  weather: { about: "the host picked the weather", remark: null, brain: [`${EVENTS}completeEvents`] },
  footGrip: { about: "a cop has laid hands on a player on foot, or the player is loose again", remark: null, brain: [] },
  // WatchCam
  fell: { about: "someone was knocked off their feet and gets up again", remark: "someone taking a fall", brain: ["ai/civilians/society-falls.ts#applyFall"] },
  // TowTruck
  towOut: { about: "a resident drives the garage's tow truck out", remark: null, brain: [TOW_OUT] },
  towIn: { about: "the garage's tow truck, the street sweeper or the ice cream truck is in, and its driver has the rest of her day", remark: null, brain: ["ai/civilians/society-tow.ts#applyTowIn"] },
  // StreetSweeper
  sweepOut: { about: "a resident drives the city's street sweeper out", remark: null, brain: [TOW_OUT] },
  // The dog of somebody under arrest
  cuffed: { about: "someone out with a dog has the cuffs on, before she is led away", remark: null, brain: ["ai/civilians/society-dog-walks.ts#slipLeash"] },
  // Rumors: the three go together
  news: { about: "something happened that people will talk about", remark: null, brain: ["ai/civilians/society-rumors.ts#hearNews"] },
  newsWho: { about: "who did what the news is about", remark: null, brain: [`${EVENTS}queueEvents`] },
  newsAt: { about: "where the news happened", remark: null, brain: [`${EVENTS}queueEvents`] },
  // Blackout: the subject is the block (`PowerTable`)
  poleDown: { about: "the pole that carries a block's power came down", remark: "the lights going out", brain: [`${EVENTS}completeEvents`] },
  poleUp: { about: "a block's pole stands again", remark: null, brain: [`${EVENTS}completeEvents`] },
  golfHead: { about: "a golfer on the roofs has hit a ball at a player's head", remark: null, brain: [] },
  scared: { about: "a player swung a bat or a club at a child", remark: null, brain: ["ai/civilians/society-antics.ts#applyScared"] },
  // IceCream
  iceOut: { about: "a resident drives the ice cream truck out", remark: null, brain: [TOW_OUT] },
  // Horns
  horn: { about: "the driver of a car honks at what is in the way", remark: null, brain: [] },
  asked: { about: "the police stopped somebody over what people say", remark: "the police asking questions", brain: [`${REACT}applyAsked`] },
  askedPlayer: { about: "a cop had a word with a player over what people say", remark: null, brain: [`${REACT}clearSuspect`] },
  // HelpUp: after an `ambulance` at the same second it says that a player phoned for it
  helped: { about: "a player helped someone up off the street, woke someone who slept there, or phoned for the ambulance", remark: null, brain: ["ai/civilians/society-helped.ts#applyHelped", `${EVENTS}applyReactionEvents`] },
  // BlockParty: its subject is the cook he asked
  partyCalled: { about: "a player asked for another block party, and there will be one", remark: "the next party in the street", brain: ["ai/civilians/block-party.ts#call"] },
  // Rita Repo
  repoOut: { about: "whoever has the private tow truck drives it out", remark: null, brain: [TOW_OUT] },
  repoCar: { about: "Rita Repo has a player's car on her hook: its subject is the car", remark: null, brain: [] },
  repoBack: { about: "a player has his car back from Rita Repo, one way or another (`backSubject`)", remark: null, brain: [] },
  repoed: { about: "Rita Repo has a resident's car on her hook", remark: "the car that got towed", brain: [`${REPO}applyRepoed`] },
  repoLost: { about: "a resident's car came off Rita Repo's hook on the way to her lot", remark: null, brain: [`${REPO}applyRepoLost`] },
  repoFined: { about: "the police stopped Rita Repo with a car behind her", remark: "the police", brain: [`${REPO}applyRepoFined`] },
  paneHit: { about: "a player struck a house's or a shop's window with something in his hand, or shot at it", remark: null, brain: [] },
} as const satisfies Readonly<Record<string, EventKindRow>>;

export type NewsRow = Row & { readonly words: string; readonly fame: 1 | 2 | 3 | 4 | 5; readonly tone: "good" | "funny" | "bad"; readonly share?: number; readonly isCrime?: true };

/** How many of a kind of line people talk about: the common ones would drown the rest. Tuned by a count of what the city's people do. */
const TALKED_OF = { seldom: 0.15, sometimes: 0.25, often: 0.4, always: 1 } as const;

/**
 * What people talk about (`putNews`, `society-rumors.ts`; `CivilianCrowd.raiseNews` from the engine). `words` follow the name of who did it ("somebody" when nobody knows), `{place}` is where; `fame`: how much there is to tell
 * (5: the talk of the town for days, 1: gone as soon as anything else happens); `tone`: how people take it, and what they think of whoever did it. With a `share` it comes of itself from the life log's lines of the
 * same name (`LOG_EVENTS`; `society-gossip.ts`), that share of them in a city of 300: the common ones would drown the rest. `isCrime`: once it has grown somebody may call the police over it.
 */
export const NEWS_KINDS = {
  hurtSomebody: { about: "a player ran down, shot or knocked out somebody", words: "hurt somebody near {place}", fame: 5, tone: "bad", isCrime: true },
  stoleCar: { about: "a player drove off in somebody's car", words: "stole a car near {place}", fame: 4, tone: "bad", isCrime: true },
  tookBack: { about: "a player took his towed car back without paying", words: "took a car back from Rita Repo without paying", fame: 4, tone: "funny" },
  ritaFined: { about: "the police stopped Rita Repo with a car on her hook", words: "got fined with somebody's car on the hook", fame: 3, tone: "funny" },
  fedStray: { about: "a player fed a stray", words: "fed a stray near {place}", fame: 2, tone: "good" },
  golfPane: { about: "a golf ball off the roofs cracked a window", words: "cracked a window at {place} with a golf ball, and blames the wind", fame: 2, tone: "funny" },
  smashedPane: { about: "a player cracked a window with something in his hand, or a shot", words: "smashed a window at {place}", fame: 3, tone: "bad" },
  golfHit: { about: "a golf ball off the roofs hit somebody", words: "hit somebody near {place} with a golf ball, and blames the wind", fame: 3, tone: "bad" },
  cutPower: { about: "a player knocked over the pole that carries a block's power", words: "knocked out the lights near {place}", fame: 5, tone: "funny" },
  golfHead: { about: "a golf ball off the roofs knocked a player over", words: "knocked somebody over near {place} with a golf ball to the head, and blames the wind", fame: 4, tone: "funny" },
  golfPeace: { about: "a golf ball off the roofs knocked over a player the police were after", words: "helped the police near {place} with a golf ball to somebody's head", fame: 4, tone: "funny" },
  golfChild: { about: "a golf ball off the roofs bounced into a child", words: "hit a kid near {place} with a golf ball, and blames the wind", fame: 4, tone: "bad" },
  golfPet: { about: "a golf ball off the roofs bounced into a cat or a dog", words: "hit somebody's pet near {place} with a golf ball, and blames the wind", fame: 3, tone: "bad" },
  // Made up about somebody after a quarrel (`society-gossip.ts`)
  cheats: { about: "said to cheat at cards", words: "cheats at cards", fame: 4, tone: "bad" },
  owesMoney: { about: "said to owe money", words: "owes money all over town", fame: 4, tone: "bad" },
  stealsAtWork: { about: "said to steal at work", words: "steals from work", fame: 4, tone: "bad", isCrime: true },
  // Out of the residents' own lives
  muggedSomeone: { about: "robbed somebody in the street", words: "robbed somebody near {place}", fame: 5, tone: "bad", share: TALKED_OF.always, isCrime: true },
  wasMugged: { about: "was robbed in the street", words: "was robbed", fame: 4, tone: "good", share: TALKED_OF.always },
  shoplifted: { about: "stole from a store", words: "stole something", fame: 3, tone: "bad", share: TALKED_OF.always, isCrime: true },
  brokeIntoCar: { about: "broke into a parked car", words: "broke into a car", fame: 3, tone: "bad", share: TALKED_OF.always, isCrime: true },
  fought: { about: "had a fight", words: "got into a fight near {place}", fame: 4, tone: "bad", share: TALKED_OF.sometimes },
  foughtStranger: { about: "had a fight with a stranger", words: "fought with a stranger near {place}", fame: 4, tone: "bad", share: TALKED_OF.always },
  arrested: { about: "was arrested", words: "was arrested", fame: 5, tone: "bad", share: TALKED_OF.always },
  getaway: { about: "got away from the police in a car", words: "drove off with the police after the car", fame: 5, tone: "bad", share: TALKED_OF.always, isCrime: true },
  knocked: { about: "was run down or knocked out", words: "ended up in the hospital", fame: 4, tone: "good", share: TALKED_OF.always },
  climbedCar: { about: "climbed up on a parked car", words: "danced on a parked car near {place}", fame: 3, tone: "funny", share: TALKED_OF.always },
  dancedOnBench: { about: "danced on a bench", words: "danced on a bench near {place}", fame: 2, tone: "funny", share: TALKED_OF.always },
  huggedPost: { about: "hugged a lamp post", words: "hugged a lamp post near {place}", fame: 2, tone: "funny", share: TALKED_OF.always },
  woreBin: { about: "put a trash can on for a hat", words: "wore a trash can as a hat", fame: 2, tone: "funny", share: TALKED_OF.always },
  sleptOnBench: { about: "slept on a bench", words: "slept on a bench near {place}", fame: 2, tone: "funny", share: TALKED_OF.always },
  raided: { about: "was at the card game when the police came", words: "ran from the police at the card game", fame: 2, tone: "funny", share: TALKED_OF.often },
  breakup: { about: "broke up", words: "broke up", fame: 3, tone: "good", share: TALKED_OF.sometimes },
  married: { about: "got married", words: "got married", fame: 3, tone: "good", share: TALKED_OF.often },
  relationship: { about: "found somebody", words: "is seeing somebody", fame: 2, tone: "good", share: TALKED_OF.sometimes },
  expecting: { about: "expects a baby", words: "is having a baby", fame: 2, tone: "good", share: TALKED_OF.sometimes },
  quarrelled: { about: "fell out with somebody", words: "had a big argument", fame: 2, tone: "funny", share: TALKED_OF.sometimes },
  turnedDown: { about: "was turned down", words: "was turned down", fame: 2, tone: "funny", share: TALKED_OF.sometimes },
  walkedOut: { about: "walked out of the job", words: "walked out of the job", fame: 2, tone: "funny", share: TALKED_OF.often },
  fired: { about: "lost the job", words: "was fired", fame: 2, tone: "good", share: TALKED_OF.sometimes },
  promoted: { about: "got a better job", words: "got promoted", fame: 2, tone: "good", share: TALKED_OF.seldom },
  lostHome: { about: "lost the home", words: "lost the apartment", fame: 2, tone: "good", share: TALKED_OF.always },
  wonCards: { about: "won at cards", words: "won a lot at cards", fame: 2, tone: "good", share: TALKED_OF.seldom },
  lostCards: { about: "lost at cards", words: "lost a lot at cards", fame: 2, tone: "funny", share: TALKED_OF.seldom },
  boughtRound: { about: "bought everybody a drink", words: "bought the whole bar a round", fame: 2, tone: "good", share: TALKED_OF.often },
  tookInDog: { about: "took in a stray", words: "took in a stray dog", fame: 2, tone: "good", share: TALKED_OF.always },
  helpedSomebody: { about: "a player helped somebody up off the street", words: "helped somebody up near {place}", fame: 2, tone: "good" },
} as const satisfies Readonly<Record<string, NewsRow>>;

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
  jaywalkWarned: { about: "was told off by the police for jaywalking", mood: M.annoyed, stress: 0.03 },
  sawDanger: { about: "saw trouble outside", mood: M.afraid, stress: 0.05 },
  calledAmbulance: { about: "called an ambulance", mood: M.worried, stress: 0.05 },
  // PersonCore
  walkedOut: { about: "had enough and walked out of the job", mood: M.angry, stress: -0.5 },
  sawWalkout: { about: "saw a workmate walk out", mood: M.busy, stress: 0.05 },
  stayedAway: { about: "stayed away from work", mood: M.fine, stress: -0.1 },
  hungover: { about: "woke with a hangover", mood: M.exhausted, stress: 0.03 },
  partedFight: { about: "broke up a fight", mood: M.proud },
  // VisibleFeed
  keptAwake: { about: "a neighbour's party kept the house awake", mood: M.annoyed, stress: 0.05 },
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
  // LifeCycle
  expecting: { about: "is expecting a baby", mood: M.happy },
  startedSchool: { about: "started school", mood: M.proud },
  leftSchool: { about: "finished school", mood: M.proud },
  leftHome: { about: "moved out of the parents' home", mood: M.proud, stress: 0.05 },
  takenIn: { about: "an orphan taken in by another household", mood: M.sad, stress: 0.05 },
  // NeedleSay
  onWhim: { about: "did something on a whim", mood: M.happy, stress: -0.05 },
  // Hands
  pulledFromCar: { about: "was pulled out of the car in the road", mood: M.angry, stress: 0.35 },
  leftCar: { about: "left the car in the road and ran", mood: M.worried, stress: 0.35 },
  // PersonCore: suspects with a will of their own
  ranFromPolice: { about: "ran from the police", mood: M.worried, stress: 0.15 },
  gotAway: { about: "got away from the police", mood: M.happy, stress: -0.1 },
  foughtPolice: { about: "fought a cop", mood: M.angry, stress: 0.15 },
  // IdleLife
  fedStray: { about: "fed a stray dog", mood: M.happy, stress: -0.05 },
  tookInDog: { about: "took a stray dog home for good", mood: M.happy, stress: -0.2 },
  tookOverDog: { about: "looks after the dog somebody of the household left behind", mood: M.busy },
  // Tenants
  turnedAway: { about: "was not let in at a door", mood: M.annoyed, stress: 0.03 },
  wonCards: { about: "won money at cards", mood: M.proud, stress: -0.1 },
  lostCards: { about: "lost money at cards", mood: M.sad, stress: 0.1 },
  raided: { about: "ran when the police came to a card game", mood: M.afraid, stress: 0.2 },
  lostHome: { about: "lost the home for want of rent", mood: M.sad, stress: 0.3 },
  foundHome: { about: "has a home again", mood: M.proud, stress: -0.4 },
  gotChange: { about: "was given some change", mood: M.happy, stress: -0.03 },
  gaveChange: { about: "gave someone in the street some change", mood: M.happy, stress: -0.03 },
  upAllNight: { about: "played games half the night", mood: M.exhausted, stress: -0.05 },
  // CityServices
  backWithParent: { about: "a child whose parent was let out is home again", mood: M.happy, stress: -0.3 },
  sackedAway: { about: "lost the job for not turning up while held", mood: M.sad, stress: 0.3 },
  keptJob: { about: "still has the job after days in a cell", mood: M.happy, stress: -0.15 },
  letGo: { about: "had to let somebody go who did not turn up", mood: M.busy, stress: 0.03 },
  rentWarning: { about: "had no rent and got a warning", mood: M.worried, stress: 0.15 },
  tookIn: { about: "took somebody in who had lost her home", mood: M.proud },
  gotLeftovers: { about: "was given what a kitchen had left", mood: M.happy, stress: -0.1 },
  gaveLeftovers: { about: "gave somebody what the kitchen had left", mood: M.happy, stress: -0.03 },
  ateFromBin: { about: "ate out of a bin", mood: M.sad, stress: 0.05 },
  sentAway: { about: "was sent to the regional jail", mood: M.sad, stress: 0.2 },
  cameBack: { about: "came back from the regional jail", mood: M.happy, stress: -0.2 },
  // Hands
  brokeOut: { about: "climbed out of a crashed police car and ran", mood: M.worried, stress: 0.3 },
  jaywalkFined: { about: "was fined for jaywalking again", mood: M.annoyed, stress: 0.08 },
  // Getaway
  getaway: { about: "took off in a car with the police behind", mood: M.worried, stress: 0.3 },
  carStolen: { about: "had the car stolen by somebody on the run", mood: M.angry, stress: 0.2 },
  calledForDog: { about: "called for help for a dog lying hurt", mood: M.worried, stress: 0.05 },
  dogKnocked: { about: "the dog was knocked down", mood: M.sad, stress: 0.2 },
  dogBack: { about: "has the dog back from the vet", mood: M.happy, stress: -0.2 },
  dogLost: { about: "lost the dog", mood: M.sad, stress: 0.3 },
  // TowTruck
  towedOut: { about: "drove the garage's tow truck out", mood: M.busy },
  // StreetSweeper
  sweptOut: { about: "drove the street sweeper round", mood: M.busy },
  // Heirs
  teaches: { about: "has found somebody to hand her story on to", mood: M.proud, stress: -0.1 },
  learns: { about: "learns a story from whoever has it", mood: M.proud, stress: -0.05 },
  toldAlone: { about: "did it alone for the first time", mood: M.proud, stress: 0.05 },
  handedOn: { about: "handed the story on for good", mood: M.sad, stress: -0.1 },
  tookOver: { about: "has the story now", mood: M.proud, stress: -0.05 },
  tookUp: { about: "took up a story nobody had", mood: M.proud, stress: 0.05 },
  carriedOn: { about: "had been learning the story when whoever had it was gone, and does it alone now", mood: M.sad, stress: 0.05 },
  youngOne: { about: "an old animal died and a young one is in its place", mood: M.fine },
  heardShow: { about: "stayed up for the pirate radio's show", mood: M.happy, stress: -0.03 },
  hungBanner: { about: "hung a banner out for the radio", mood: M.proud },
  pulledPlug: { about: "pulled the radio's plug", mood: M.proud, stress: -0.1 },
  wasCutOff: { about: "was cut off in the middle of the show", mood: M.angry, stress: 0.15 },
  warnedRadio: { about: "warned the radio of the police", mood: M.proud },
  laidLow: { about: "stayed off the air for a night after a warning", mood: M.worried, stress: 0.05 },
  radioFined: { about: "was fined for the pirate radio", mood: M.angry, stress: 0.2 },
  // IceCream
  iceCreamOut: { about: "drove the ice cream truck round", mood: M.happy, stress: -0.05 },
  // Rumors
  toldPolice: { about: "called the police over a rumor", mood: M.worried, stress: 0.03 },
  questioned: { about: "was asked by the police about what people say", mood: M.annoyed, stress: 0.05 },
  // HelpUp
  helpedUp: { about: "was helped up off the street by a stranger", mood: M.happy, stress: -0.05 },
  // Out after dark
  toldOffChild: { about: "told a child off for being out after dark", mood: M.angry, stress: 0.05 },
  gotToldOff: { about: "was told off for being out after dark", mood: M.sad, stress: 0.05 },
  // Rita Repo
  repoedOut: { about: "went looking for badly parked cars with the private tow truck", mood: M.happy, stress: -0.05 },
  wasTowed: { about: "had the car towed away for parking badly", mood: M.angry, stress: 0.15 },
  repoFined: { about: "was stopped by the police with somebody's car on the hook", mood: M.angry, stress: 0.12 },
} as const satisfies Readonly<Record<string, LogRow>>;

/** What a place is to the people who go there. `hours` are the default opening hours [from, to) when the map gives none (null: always open); `meals` the hours [from, to) it cooks in, none for a place with no kitchen; `adults`: nobody under age goes in, as a guest or to work. */
type VenueRow = Row & { readonly hours: readonly [number, number] | null; readonly seated: boolean; readonly counter: boolean; readonly meals?: readonly [number, number]; readonly adults?: true };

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
  // LifeCycle
  school: { about: "the school, its pupils at their desks", hours: [9, 15], seated: true, counter: false },
  graveyard: { about: "the graveyard", hours: null, seated: false, counter: false },
  // Tenants
  studio: { about: "an artist's studio", hours: [11, 23], seated: false, counter: false },
  club: { about: "a club in a cellar", hours: [21, 4], seated: true, counter: true, adults: true },
  cardRoom: { about: "a back room where cards are played for money", hours: [20, 4], seated: true, counter: false, adults: true },
  redLamp: { about: "a house with a red lamp", hours: [19, 3], seated: true, counter: true, adults: true },
  // ShopRooms
  laundry: { about: "a laundry, its customers waiting for their wash", hours: [7, 21], seated: true, counter: true },
  barber: { about: "a barber's, its customers in the chairs", hours: [9, 18], seated: true, counter: true },
  // RealDoors
  church: { about: "the church, whoever comes in sitting in its pews", hours: [7, 20], seated: true, counter: false },
} as const satisfies Readonly<Record<string, VenueRow>>;

/** Where on a place a feed sign stands; a spot holds one sign, the newest. */
export const SIGN_SPOTS = {
  roof: { about: "on the roof" },
  roofLamp: { about: "at the top of the mast" },
  roofEdge: { about: "along the roof's front edge" },
  wall: { about: "hung across the front, over the sidewalk" },
  line: { about: "on a line over the door" },
  door: { about: "on the door" },
  steps: { about: "on the landing beside the door" },
  rail: { about: "tied to the stoop's rail" },
  window: { about: "in the front window" },
  paint: { about: "sprayed low on the front" },
  yard: { about: "the bed at the foot of the front" },
  front: { about: "on the sidewalk against the front" },
  kerb: { about: "at the kerb" },
  // Tenants
  upper: { about: "in the middle window of the place's own floor" },
} as const satisfies Readonly<Record<string, Row>>;

export const SIGN_SPOT = codesOf(SIGN_SPOTS);

/** What a sign draws from the neighbours who live near it. */
export const SIGN_CALL = { none: 0, visit: 1, anger: 2 } as const;

/** `words` is the look-at panel's line, `hours` how long it is up (game hours; 0: for good), `by` the hours of the day it shows ([from, to); null: all). */
type SignRow = Row & { readonly words: string; readonly spot: number; readonly hours: number; readonly by: readonly [number, number] | null; readonly call: number };

/** What an entry of somebody's feed leaves in the street, on a home or at a workplace; `feed-signs.ts` says which entry leaves which. */
export const SIGNS = {
  none: { about: "no sign", words: "", spot: SIGN_SPOT.front, hours: 0, by: null, call: SIGN_CALL.none },
  mast: { about: "the pirate radio's mast and dish", words: "a radio mast and a dish on the roof", spot: SIGN_SPOT.roof, hours: 0, by: null, call: SIGN_CALL.none },
  coop: { about: "Sal's pigeon coop", words: "a pigeon coop on the roof", spot: SIGN_SPOT.roof, hours: 0, by: null, call: SIGN_CALL.none },
  onAir: { about: "the mast's red lamp while the radio is on the air", words: "the red lamp on the mast is lit: on the air", spot: SIGN_SPOT.roofLamp, hours: 5, by: null, call: SIGN_CALL.anger },
  deckLights: { about: "strings of lights over a roof deck's party", words: "music and lights on the roof", spot: SIGN_SPOT.roof, hours: 6, by: [18, 3], call: SIGN_CALL.anger },
  pigeons: { about: "pigeons lined up along the roof", words: "pigeons lined up on the roof", spot: SIGN_SPOT.roofEdge, hours: 4, by: null, call: SIGN_CALL.none },
  girlBanner: { about: "a pink banner for a girl", words: "a banner: IT'S A GIRL", spot: SIGN_SPOT.wall, hours: 48, by: null, call: SIGN_CALL.visit },
  boyBanner: { about: "a blue banner for a boy", words: "a banner: IT'S A BOY", spot: SIGN_SPOT.wall, hours: 48, by: null, call: SIGN_CALL.visit },
  weddingBanner: { about: "a wedding banner", words: "a banner: JUST MARRIED", spot: SIGN_SPOT.wall, hours: 48, by: null, call: SIGN_CALL.visit },
  welcomeBanner: { about: "a banner for someone who comes home", words: "a banner: WELCOME HOME", spot: SIGN_SPOT.wall, hours: 24, by: null, call: SIGN_CALL.visit },
  party: { about: "a party's coloured lights and music", words: "a party: lights and music", spot: SIGN_SPOT.line, hours: 27, by: [18, 3], call: SIGN_CALL.anger },
  laundry: { about: "washing on a line", words: "laundry out on the line", spot: SIGN_SPOT.line, hours: 10, by: [8, 19], call: SIGN_CALL.none },
  wreath: { about: "a mourning wreath", words: "a black-ribboned wreath on the door", spot: SIGN_SPOT.door, hours: 72, by: null, call: SIGN_CALL.visit },
  roses: { about: "roses left by an admirer", words: "roses on the step", spot: SIGN_SPOT.steps, hours: 20, by: null, call: SIGN_CALL.none },
  getWell: { about: "get-well flowers and a card", words: "get-well flowers on the step", spot: SIGN_SPOT.steps, hours: 48, by: null, call: SIGN_CALL.visit },
  candles: { about: "candles and lilies for the dead", words: "candles and lilies on the step", spot: SIGN_SPOT.steps, hours: 48, by: null, call: SIGN_CALL.visit },
  deskBox: { about: "a cleared desk in a box", words: "a box of desk things on the step", spot: SIGN_SPOT.steps, hours: 24, by: null, call: SIGN_CALL.none },
  empties: { about: "last night's bottles", words: "empty bottles on the step", spot: SIGN_SPOT.steps, hours: 10, by: null, call: SIGN_CALL.none },
  rubble: { about: "broken stone from a wrecked stoop", words: "broken stone where a car hit the stoop", spot: SIGN_SPOT.steps, hours: 48, by: null, call: SIGN_CALL.none },
  fishBones: { about: "what the cat left of a fish", words: "fish bones by the door", spot: SIGN_SPOT.steps, hours: 8, by: null, call: SIGN_CALL.none },
  balloons: { about: "balloons for good news at work", words: "balloons on the rail", spot: SIGN_SPOT.rail, hours: 16, by: null, call: SIGN_CALL.visit },
  helpWanted: { about: "a job is going", words: "a sign in the window: HELP WANTED", spot: SIGN_SPOT.window, hours: 72, by: null, call: SIGN_CALL.none },
  forRent: { about: "an empty home", words: "a sign in the window: FOR RENT", spot: SIGN_SPOT.window, hours: 72, by: null, call: SIGN_CALL.none },
  freeHim: { about: "the family of a man under arrest", words: "a sign in the window: FREE HIM", spot: SIGN_SPOT.window, hours: 24, by: null, call: SIGN_CALL.none },
  freeHer: { about: "the family of a woman under arrest", words: "a sign in the window: FREE HER", spot: SIGN_SPOT.window, hours: 24, by: null, call: SIGN_CALL.none },
  turnItDown: { about: "a household the noise kept up", words: "a sign in the window: TURN IT DOWN", spot: SIGN_SPOT.window, hours: 24, by: null, call: SIGN_CALL.none },
  camera: { about: "a shop after a theft", words: "a sign in the window: SMILE, YOU'RE ON CAMERA", spot: SIGN_SPOT.window, hours: 48, by: null, call: SIGN_CALL.none },
  planks: { about: "a window boarded up after a wreck", words: "the window is boarded up", spot: SIGN_SPOT.window, hours: 48, by: null, call: SIGN_CALL.none },
  graffiti: { about: "a tag sprayed by somebody angry or bored", words: "a tag sprayed on the wall", spot: SIGN_SPOT.paint, hours: 72, by: null, call: SIGN_CALL.none },
  flowerBed: { about: "a bed somebody has time for", words: "a well-kept flower bed", spot: SIGN_SPOT.yard, hours: 120, by: null, call: SIGN_CALL.none },
  weeds: { about: "a bed nobody looks after", words: "the flower bed has gone wild", spot: SIGN_SPOT.yard, hours: 96, by: null, call: SIGN_CALL.none },
  pram: { about: "a baby's pram", words: "a baby carriage out front", spot: SIGN_SPOT.front, hours: 72, by: [7, 21], call: SIGN_CALL.visit },
  lawnChair: { about: "a chair out for somebody with the day off", words: "a lawn chair out front", spot: SIGN_SPOT.front, hours: 48, by: [8, 21], call: SIGN_CALL.none },
  openAgain: { about: "a workplace open again", words: "a board outside: OPEN AGAIN", spot: SIGN_SPOT.front, hours: 24, by: null, call: SIGN_CALL.none },
  suitcase: { about: "luggage off the bus", words: "a suitcase just off the bus", spot: SIGN_SPOT.front, hours: 2, by: null, call: SIGN_CALL.none },
  groceries: { about: "shopping dropped by someone who ran", words: "shopping dropped on the sidewalk", spot: SIGN_SPOT.front, hours: 4, by: null, call: SIGN_CALL.none },
  movingBoxes: { about: "a household's boxes on moving day", words: "moving boxes at the curb", spot: SIGN_SPOT.kerb, hours: 12, by: null, call: SIGN_CALL.visit },
  binBags: { about: "an ex's things put out", words: "trash bags and a guitar at the curb", spot: SIGN_SPOT.kerb, hours: 24, by: null, call: SIGN_CALL.none },
  crutches: { about: "crutches nobody needs any more", words: "a pair of crutches put out at the curb", spot: SIGN_SPOT.kerb, hours: 24, by: null, call: SIGN_CALL.none },
  cones: { about: "a wreck fenced off", words: "traffic cones around the damage", spot: SIGN_SPOT.kerb, hours: 36, by: null, call: SIGN_CALL.none },
  glass: { about: "a car window broken by a thief", words: "broken car glass in the gutter", spot: SIGN_SPOT.kerb, hours: 24, by: null, call: SIGN_CALL.none },
  wanted: { about: "the police look for a mugger", words: "a poster on a post: WANTED", spot: SIGN_SPOT.kerb, hours: 48, by: null, call: SIGN_CALL.none },
  witnesses: { about: "the police ask for witnesses", words: "a police board: DID YOU SEE IT?", spot: SIGN_SPOT.kerb, hours: 16, by: null, call: SIGN_CALL.none },
  crosswalk: { about: "a warning after a jaywalker was stopped", words: "a police board: USE THE CROSSWALK", spot: SIGN_SPOT.kerb, hours: 16, by: null, call: SIGN_CALL.none },
  lostCat: { about: "Jamal's posters for Pepper", words: "a poster on a post: LOST CAT", spot: SIGN_SPOT.kerb, hours: 48, by: null, call: SIGN_CALL.none },
  toolbox: { about: "a car being mended in the street", words: "a toolbox and tires at the curb", spot: SIGN_SPOT.kerb, hours: 5, by: null, call: SIGN_CALL.none },
  blinds: { about: "somebody inside who does not want to be seen", words: "the blinds are down", spot: SIGN_SPOT.window, hours: 6, by: null, call: SIGN_CALL.none },
  tippedBin: { about: "what the cats and the dog left of a bin", words: "a trash can knocked over", spot: SIGN_SPOT.kerb, hours: 6, by: null, call: SIGN_CALL.none },
  // Tenants
  clubSign: { about: "the club's neon while it is open", words: "neon over a stair down, and a thud of bass", spot: SIGN_SPOT.line, hours: 0, by: [21, 4], call: SIGN_CALL.none },
  rope: { about: "the rope the club's queue stands along", words: "a rope for the line", spot: SIGN_SPOT.front, hours: 0, by: [21, 4], call: SIGN_CALL.none },
  redLamp: { about: "a red lamp over a door", words: "a red lamp over the door", spot: SIGN_SPOT.line, hours: 0, by: [19, 3], call: SIGN_CALL.none },
  shelterBoard: { about: "the shelter's board", words: "a board: A BED AND SOUP", spot: SIGN_SPOT.wall, hours: 0, by: null, call: SIGN_CALL.none },
  studioDark: { about: "the studio's big window with nobody in", words: "a big studio window", spot: SIGN_SPOT.upper, hours: 0, by: null, call: SIGN_CALL.none },
  studioLit: { about: "the studio's big window, somebody at work", words: "the big studio window is lit", spot: SIGN_SPOT.upper, hours: 0, by: null, call: SIGN_CALL.none },
  openStudio: { about: "an artist's show tonight", words: "a board outside: OPEN STUDIO TONIGHT", spot: SIGN_SPOT.front, hours: 6, by: null, call: SIGN_CALL.none },
  blueFlicker: { about: "a night of games", words: "a blue flicker in the window", spot: SIGN_SPOT.upper, hours: 14, by: [17, 7], call: SIGN_CALL.none },
  pizzaBoxes: { about: "what a night of games ate", words: "pizza boxes by the door", spot: SIGN_SPOT.steps, hours: 14, by: null, call: SIGN_CALL.none },
  bedroll: { about: "somebody sleeps in the doorway", words: "cardboard and a blanket in the doorway", spot: SIGN_SPOT.front, hours: 8, by: null, call: SIGN_CALL.none },
  crate: { about: "somebody asks passers-by for change", words: "a crate, a blanket and a paper cup", spot: SIGN_SPOT.front, hours: 2, by: null, call: SIGN_CALL.none },
  // CityServices
  rentDue: { about: "a household behind with the rent", words: "a notice on the door: THE RENT IS LATE", spot: SIGN_SPOT.door, hours: 168, by: null, call: SIGN_CALL.none },
  // Heirs
  newHands: { about: "a story that is handed on for good", words: "a banner: UNDER NEW MANAGEMENT", spot: SIGN_SPOT.wall, hours: 48, by: null, call: SIGN_CALL.visit },
  petition: { about: "signatures against the pirate radio", words: "a board outside: SIGN HERE TO SLEEP AT NIGHT", spot: SIGN_SPOT.front, hours: 72, by: null, call: SIGN_CALL.none },
  keepRadio: { about: "a household for the pirate radio", words: "a banner: SAVE OUR RADIO", spot: SIGN_SPOT.wall, hours: 48, by: null, call: SIGN_CALL.none },
  darkMast: { about: "the pirate radio's mast switched off", words: "the lamp on the mast is out: off the air", spot: SIGN_SPOT.roofLamp, hours: 23, by: null, call: SIGN_CALL.none },
  policeNotice: { about: "the police closed the pirate radio for two nights", words: "a police notice on the door: OFF THE AIR", spot: SIGN_SPOT.door, hours: 48, by: null, call: SIGN_CALL.none },
} as const satisfies Readonly<Record<string, SignRow>>;
