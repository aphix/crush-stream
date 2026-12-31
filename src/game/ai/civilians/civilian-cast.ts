import { BACKGROUND } from "./civilian-backgrounds.ts";
import { FRIDAY, GENDER, PURPOSE, SATURDAY, SPECIES } from "./civilian-constants.ts";
import { CAT_COAT, DOG_COAT } from "./civilian-crowd-constants.ts";
import { descentOf } from "./civilian-descent.ts";

/** The places the cast's stories name; a map that lacks one skips the stories that need it. */
export const PLACE_NAMES = {
  salHome: "Sal's rowhome",
  salCoop: "Sal's pigeon coop",
  kowalskiHome: "Kowalski rowhome",
  kowalskiYard: "Kowalski's yard",
  brooksHome: "Brooks rowhome",
  deeHome: "Dee's radio house",
  okaforHome: "Okafor rowhome",
  okaforDeck: "Okafor rooftop deck",
  mackHome: "Mack rowhome",
  vanAlley: "B1 alley",
  ramosHome: "Ramos rowhome",
  garage: "Moore Auto Body Garage",
  bodega: "Bodega Supreme",
  parkCourt: "Moore Park Court",
  tabbyAlley: "A2 alley",
  garden: "B3 Community Garden",
  bar: "Mifflin Bar",
  busStop: "Moore Bus Stop",
  policeStation: "Moore St Police Station",
  school: "Moore St School",
  graveyard: "St. Brendan's Graveyard",
  range: "Rooftop range",
  coffeeShop: "Daily Grind Coffee",
  party: "Block party on 9th St",
  repoLot: "Rita's lot",
} as const;

/** The place of an appointment that is the block of the day's (Jamal's flyers). */
export const BLOCK_OF_DAY = "block of the day";

/** A walk to a place that ends there at the given time: on every day, or only on `weekday` (Monday 0). */
type Appointment = { purpose: number; place: string; hour: number; minute: number; weekday: number | null; dwellMinutes: number };

export type CastMember = {
  key: string;
  first: string;
  family: string;
  species: number;
  gender: number;
  age: number;
  home: string;
  workplace: string | null;
  title: string | null;
  /** What an animal is called in the look-at line. */
  description: string;
  /** An animal's coat (`CAT_COAT`, `DOG_COAT`), the colour its description names; null: a person. */
  coat: number | null;
  /** A person's family background, skin tone and natural hair (`descentOf`); an animal's: 0. */
  descent: number;
  /** Pace against its species' own (a fat cat is slow). */
  paceFactor: number;
  partner: string | null;
  parent: string | null;
  /** What else the person does in the neighbourhood: the garage mechanic goes out to look at a crash, the radio host broadcasts at night. */
  trait: "mechanic" | "radio" | null;
  appointments: readonly Appointment[];
};

/** Keys the cast names each other by. */
const KEY = { tamika: "tamika", emeka: "emeka", ngozi: "ngozi" } as const;
/** The cast's key of who started the pirate radio. */
export const RADIO_FOUNDER = "dee";

const PERSON = { species: SPECIES.person, workplace: null, title: null, description: "", coat: null, paceFactor: 1, partner: null, parent: null, trait: null, appointments: [] } as const;
const ANIMAL = { family: "", descent: 0, gender: GENDER.female, age: 3, workplace: null, title: null, paceFactor: 1, partner: null, parent: null, trait: null } as const;

/** Who lives in Moore Park by name, and the small stories they carry out every day or week (owner: recurring stories, fixed by name, beside the seeded residents). */
export const CAST: readonly CastMember[] = [
  { ...PERSON, key: "sal", first: "Sal", family: "Russo", descent: descentOf(BACKGROUND.european, 3, 2), gender: GENDER.male, age: 63, home: PLACE_NAMES.salHome, appointments: [{ purpose: PURPOSE.salPigeons, place: PLACE_NAMES.salCoop, hour: 7, minute: 0, weekday: null, dwellMinutes: 40 }] },
  { ...PERSON, key: "halina", first: "Halina", family: "Kowalski", descent: descentOf(BACKGROUND.european, 0, 12), gender: GENDER.female, age: 71, home: PLACE_NAMES.kowalskiHome, appointments: [{ purpose: PURPOSE.kowalskiBroom, place: PLACE_NAMES.kowalskiYard, hour: 6, minute: 0, weekday: null, dwellMinutes: 10 }] },
  {
    ...PERSON,
    key: "jamal",
    first: "Jamal",
    family: "Brooks",
    descent: descentOf(BACKGROUND.africanAmerican, 12, 0),
    gender: GENDER.male,
    age: 9,
    home: PLACE_NAMES.brooksHome,
    parent: KEY.tamika,
    appointments: [
      { purpose: PURPOSE.jamalFlyers, place: BLOCK_OF_DAY, hour: 10, minute: 0, weekday: null, dwellMinutes: 25 },
      { purpose: PURPOSE.jamalFlyers, place: BLOCK_OF_DAY, hour: 11, minute: 30, weekday: null, dwellMinutes: 25 },
      { purpose: PURPOSE.jamalFlyers, place: BLOCK_OF_DAY, hour: 13, minute: 0, weekday: null, dwellMinutes: 25 },
      // After school, so that a child who has lessons can come along.
      { purpose: PURPOSE.jamalFlyers, place: BLOCK_OF_DAY, hour: 16, minute: 30, weekday: null, dwellMinutes: 25 },
    ],
  },
  { ...PERSON, key: KEY.tamika, first: "Tamika", family: "Brooks", descent: descentOf(BACKGROUND.africanAmerican, 11, 1), gender: GENDER.female, age: 34, home: PLACE_NAMES.brooksHome },
  { ...PERSON, key: RADIO_FOUNDER, first: "Dee", family: "Reyes", descent: descentOf(BACKGROUND.latino, 6, 2), gender: GENDER.female, age: 38, home: PLACE_NAMES.deeHome, trait: "radio", appointments: [{ purpose: PURPOSE.midnightShow, place: PLACE_NAMES.deeHome, hour: 0, minute: 0, weekday: null, dwellMinutes: 180 }, { purpose: PURPOSE.deeCoffee, place: PLACE_NAMES.bodega, hour: 23, minute: 0, weekday: null, dwellMinutes: 15 }] },
  { ...PERSON, key: KEY.emeka, first: "Emeka", family: "Okafor", descent: descentOf(BACKGROUND.westAfrican, 14, 0), gender: GENDER.male, age: 44, home: PLACE_NAMES.okaforHome, partner: KEY.ngozi, appointments: [{ purpose: PURPOSE.okaforParty, place: PLACE_NAMES.okaforDeck, hour: 19, minute: 0, weekday: FRIDAY, dwellMinutes: 240 }] },
  { ...PERSON, key: KEY.ngozi, first: "Ngozi", family: "Okafor", descent: descentOf(BACKGROUND.westAfrican, 12, 1), gender: GENDER.female, age: 41, home: PLACE_NAMES.okaforHome, partner: KEY.emeka, appointments: [{ purpose: PURPOSE.okaforParty, place: PLACE_NAMES.okaforDeck, hour: 19, minute: 0, weekday: FRIDAY, dwellMinutes: 240 }] },
  { ...PERSON, key: "ada", first: "Ada", family: "Okafor", descent: descentOf(BACKGROUND.westAfrican, 13, 0), gender: GENDER.female, age: 13, home: PLACE_NAMES.okaforHome, parent: KEY.ngozi, appointments: [{ purpose: PURPOSE.okaforParty, place: PLACE_NAMES.okaforDeck, hour: 19, minute: 30, weekday: FRIDAY, dwellMinutes: 210 }] },
  { ...PERSON, key: "vince", first: "Vince", family: "Mack", descent: descentOf(BACKGROUND.africanAmerican, 10, 0), gender: GENDER.male, age: 52, home: PLACE_NAMES.mackHome, appointments: [{ purpose: PURPOSE.vanRepair, place: PLACE_NAMES.vanAlley, hour: 10, minute: 0, weekday: SATURDAY, dwellMinutes: 150 }] },
  { ...PERSON, key: "hector", first: "Hector", family: "Ramos", descent: descentOf(BACKGROUND.latino, 7, 1), gender: GENDER.male, age: 45, home: PLACE_NAMES.ramosHome, workplace: PLACE_NAMES.garage, title: "Mechanic", trait: "mechanic", appointments: [{ purpose: PURPOSE.benchWork, place: PLACE_NAMES.garage, hour: 10, minute: 0, weekday: null, dwellMinutes: 120 }] },
  {
    ...ANIMAL,
    key: "biscuit",
    first: "Biscuit",
    species: SPECIES.cat,
    description: "an orange cat",
    coat: CAT_COAT.orange,
    paceFactor: 0.7,
    home: PLACE_NAMES.vanAlley,
    appointments: [{ purpose: PURPOSE.biscuitSteals, place: PLACE_NAMES.kowalskiYard, hour: 5, minute: 50, weekday: null, dwellMinutes: 12 }],
  },
  { ...ANIMAL, key: "pepper", first: "Pepper", species: SPECIES.cat, description: "a black cat with white socks", coat: CAT_COAT.socks, home: PLACE_NAMES.salCoop, appointments: [] },
  ...["Tux", "Tilly", "Tank"].map(
    (first): CastMember => ({
      ...ANIMAL,
      key: first.toLowerCase(),
      first,
      species: SPECIES.cat,
      description: "a tabby",
      coat: CAT_COAT.tabby,
      home: PLACE_NAMES.tabbyAlley,
      appointments: [
        { purpose: PURPOSE.tabbyPlay, place: PLACE_NAMES.parkCourt, hour: 15, minute: 0, weekday: null, dwellMinutes: 8 },
        { purpose: PURPOSE.tabbyPlay, place: PLACE_NAMES.tabbyAlley, hour: 15, minute: 11, weekday: null, dwellMinutes: 60 },
      ],
    }),
  ),
  {
    ...ANIMAL,
    key: "duke",
    first: "Duke",
    species: SPECIES.dog,
    description: "the bodega's dog",
    coat: DOG_COAT.tan,
    home: PLACE_NAMES.bodega,
    appointments: [{ purpose: PURPOSE.dogChase, place: PLACE_NAMES.parkCourt, hour: 15, minute: 8, weekday: null, dwellMinutes: 4 }],
  },
];

/** Where a story is told, or an appointment of it kept, that goes with whoever has it: at her own home. */
export const OWN_HOME = "her own home";

/** A story that has nobody of its own in the cast: whoever fits it best of those who live there anyway takes it up (`takeUpStories`). `home`: where it is told. */
export type Story = Pick<CastMember, "key" | "home" | "trait" | "appointments">;

/** The key of the story of whoever guards his parking spot. */
export const PARKING_STORY = "frank";
/** The story whose holder has the private tow truck. */
export const REPO_STORY = "rita";

/** Rows and life logs name a story by its number, and every one of the cast is a row of a city: new stories go here, at the end, and a city saved without them takes them in. */
export const STORIES: readonly Story[] = [
  // In the morning till she finds a car to tow (`repoDriverAt`), in the afternoon for whoever comes to pay.
  { key: REPO_STORY, home: PLACE_NAMES.repoLot, trait: null, appointments: ([[7, 180], [14, 120]] as const).map(([hour, dwellMinutes]) => ({ purpose: PURPOSE.repoLot, place: PLACE_NAMES.repoLot, hour, minute: 30, weekday: null, dwellMinutes })) },
  // Open from 10 to 21 but for an hour to eat, in turns short enough that a shower does not cost him the day.
  { key: "gus", home: PLACE_NAMES.range, trait: null, appointments: ([[10, 180], [14, 120], [16, 120], [18, 180]] as const).map(([hour, dwellMinutes]) => ({ purpose: PURPOSE.roofGolf, place: PLACE_NAMES.range, hour, minute: 0, weekday: null, dwellMinutes })) },
  {
    key: PARKING_STORY,
    home: OWN_HOME,
    trait: null,
    appointments: [
      // The ways are reckoned on foot: by car he is there soon after eight, and sets out for home before noon.
      { purpose: PURPOSE.driveOut, place: PLACE_NAMES.coffeeShop, hour: 9, minute: 30, weekday: null, dwellMinutes: 240 },
      { purpose: PURPOSE.guardSpot, place: OWN_HOME, hour: 14, minute: 30, weekday: null, dwellMinutes: 100 },
      { purpose: PURPOSE.guardSpot, place: OWN_HOME, hour: 18, minute: 0, weekday: null, dwellMinutes: 100 },
    ],
  },
];

/** Private places laid after all the others (`layRange`). To everybody but whoever has its story one is not there: it is nobody's nearest place, and no dog is walked to it, so a city lives as it did without it. */
export const STORY_PLACE_NAMES: readonly string[] = [PLACE_NAMES.range, PLACE_NAMES.party, PLACE_NAMES.repoLot];

/** Places only their own story goes to: no one else picks them as a hangout, a favourite or a job; the police station is only where the arrested are held, the graveyard only where funerals are. */
export const PRIVATE_PLACE_NAMES: readonly string[] = [PLACE_NAMES.okaforDeck, PLACE_NAMES.policeStation, PLACE_NAMES.graveyard, ...STORY_PLACE_NAMES];

/** Places that draw a crowd only at some hours (the court in the afternoon, the garden in the morning); a window may wrap past midnight. */
export const PLACE_HOURS: readonly { place: string; from: number; to: number }[] = [
  { place: PLACE_NAMES.parkCourt, from: 14, to: 18 },
  { place: PLACE_NAMES.garden, from: 7, to: 11 },
];
