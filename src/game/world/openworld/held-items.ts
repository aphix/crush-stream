/** What a hand holds, for a player and a resident alike: numbers only. A row's code is its place in `HELD_ITEMS`, which the wire carries: a new thing is one new row at the end. */

/** The middle of a palm's skin as a body stands at rest (m): out from the middle line, and up: past the forearm's box, half way down the drawn hand. */
export const PALM_OUT = 0.25;
export const PALM_UP = 0.717;
/** A stem is held between the thumb and the fingertips, this far (m) down the hand from there. Tuned by eye. */
export const PINCH_DOWN = 0.03;
/** A cocktail glass's stem and a fork's handle are this thick (m, the radius). */
export const STEM = 0.004;

/** How a thing is carried: laid along the aim; standing upright in one hand; before the chest between both hands; hanging from the hand; at the ear; its shaft through the hand, down to the ground; low before her, to be read; by its end, over the shoulder; over the lap, seated. */
export type Carry = "aimed" | "upright" | "front" | "hanging" | "ear" | "pole" | "read" | "shouldered" | "lap";
/** What using it does. */
type Use = "punch" | "fire" | "hook" | "sip" | "eat" | "call" | "sweep" | "swing" | "none";
/** What the city's own table of things lying about knows it as: litter once nobody wants it, and what is played with (`GEAR`, `litter-table.ts`). */
export type LitterName = "cup" | "can" | "bottle" | "takeaway" | "paper" | "soda" | "slice" | "sandwich" | "burger" | "fries" | "hotDog" | "bagel" | "groceries" | "wrapper" | "bat" | "stick";

/** A blow with a fist or with what is swung: how far (m) it reaches, how fast (m/s) it sends off what it lands on, how many fists' blows it counts for toward a knock-out, how often (s) it can come, how long (s) after the press it lands, and what it is struck with: what is no fist cracks glass. */
export type Blow = { readonly reach: number; readonly speed: number; readonly weight: number; readonly every: number; readonly land: number; readonly of: "fist" | "wood" | "steel" };
export const FIST: Blow = { reach: 1.4, speed: 3, weight: 1, every: 0.6, land: 0.18, of: "fist" };

type HeldItem = {
  /** What the HUD calls it. */
  readonly name: string;
  readonly hands: 1 | 2;
  readonly carry: Carry;
  /**
   * Where the origin of its shape is from the middle of the palm (m), in the hand's own frame, the arm hanging: out of the palm, up the arm, ahead (to the thumb). Of a thing between two hands: 0, up and ahead of him
   * from the middle of the two palms.
   */
  readonly grip: readonly [out: number, up: number, ahead: number];
  /** The radius (m) the hand is closed round where it holds it; 0: the hand stays as loose as an empty one. */
  readonly round: number;
  /** Its own up axis in the hand's frame (unit), for what turns with the hand; what stands upright, hangs or is aimed is turned by the world. */
  readonly up: readonly [out: number, up: number, ahead: number];
  readonly use: Use;
  /** How many times it can be used before it is empty (0: it never is), and how long (s) each takes. */
  readonly uses: number;
  readonly useSeconds: number;
  /** How fast (m/s) it leaves a throw; 0: it is not thrown. */
  readonly throwSpeed: number;
  /** It can be set down and picked up again. */
  readonly setDown: boolean;
  readonly litter: LitterName | null;
  /** It is eaten up, paper and all that is left of it: smaller with each bite, and then `HELD.wrapper`. */
  readonly finger?: true;
  /** What a swing of it does to whom it hits; none: nobody is hit with it. */
  readonly blow?: Blow;
};

const TO_THUMB = [0, 0, 1] as const;
const DOWN_THE_ARM = [0, -1, 0] as const;
const UP_THE_ARM = [0, 1, 0] as const;
/** What a weapon shares: its grip is at the wrist end of the palm, its barrel down the arm. */
const WEAPON = { hands: 1, carry: "aimed", grip: [0, 0.075, 0], round: 0, up: DOWN_THE_ARM, uses: 0, useSeconds: 0, throwSpeed: 0, setDown: false, litter: null } as const;
/** What a drink shares: it stands in the hand, thumb up. A sip is 0.3 s up, 0.5 s at the mouth and 0.4 s down (`raisedAt`). Tuned by feel. */
const DRINK = { hands: 1, carry: "upright", up: TO_THUMB, use: "sip", useSeconds: 1.2, setDown: true } as const;
/** What is held by a stem, its middle this far (m) toward the thumb: `closeHand` pinches what is this thin. */
const byStem = (up: number) => ({ grip: [STEM, -PINCH_DOWN, up], round: STEM }) as const;
/** What food in the hand shares: it stands up out of the fist, its near end at the lips when the hand is there. */
const FOOD = { ...DRINK, use: "eat", uses: 5, throwSpeed: 9, finger: true } as const;
/** A thing `round` m in radius lies against the palm, its middle that far out of it and a little toward the thumb, which then has it to lie on; a low one stands higher in the hand, its rim over the thumb. */
const against = (round: number, up = 0.015) => ({ grip: [round, 0, up], round }) as const;
/** What a phone shares: its back is to the palm, aslant across the fingers, which close round its edges; it is seen past both sides of the hand. */
const PHONE = { ...WEAPON, name: "Phone", grip: [0.03, 0, 0.015], round: 0.046, up: [0, -0.8, 0.6], throwSpeed: 11, setDown: true } as const;
/** What is swung shares: held by its end, the rest of it out past the thumb. More aslant than this the closed fingers sink into it. */
const CLUB = { ...WEAPON, carry: "shouldered", ...against(0.0175), up: [0, -0.2, 0.98], use: "swing", throwSpeed: 9, setDown: true } as const;
/** What fills both hands. */
const LOAD = { hands: 2, carry: "front", grip: [0, -0.08, 0.02], round: 0, up: TO_THUMB, use: "none", uses: 0, useSeconds: 0, setDown: true, litter: null } as const;

const HELD_ITEMS = {
  none: { ...WEAPON, name: "Fists", use: "punch" },
  pistol: { ...WEAPON, name: "Pistol", use: "fire" },
  shotgun: { ...WEAPON, name: "Shotgun", use: "fire" },
  rifle: { ...WEAPON, name: "Rifle", use: "fire" },
  hook: { ...WEAPON, name: "Hook", use: "hook" },
  cup: { ...DRINK, name: "Cup", ...against(0.039), uses: 5, throwSpeed: 9, litter: "cup" },
  can: { ...DRINK, name: "Can", ...against(0.034), uses: 5, throwSpeed: 11, litter: "can" },
  bottle: { ...DRINK, name: "Bottle", ...against(0.031), uses: 6, throwSpeed: 12, litter: "bottle" },
  // A glass is the house's, not litter: it lies where it is left until it is one of too many.
  glass: { ...DRINK, name: "Beer", ...against(0.038), uses: 5, throwSpeed: 10, litter: null },
  takeaway: { ...DRINK, name: "Takeout", ...against(0.046), use: "eat", uses: 6, throwSpeed: 8, litter: "takeaway" },
  phone: { ...PHONE, carry: "ear", use: "call" },
  broom: { ...WEAPON, name: "Broom", carry: "pole", ...against(0.0175), up: TO_THUMB, use: "sweep", useSeconds: 1.2, throwSpeed: 7, setDown: true },
  litterBag: { ...WEAPON, name: "Trash bag", carry: "hanging", ...against(0.0175), up: UP_THE_ARM, use: "none", throwSpeed: 6, setDown: true },
  litterBin: { ...LOAD, name: "Trash can", throwSpeed: 8 },
  newsBox: { ...LOAD, name: "News box", throwSpeed: 5.5 },
  screen: { ...PHONE, carry: "read", use: "none" },
  cocktail: { ...DRINK, name: "Cocktail", ...byStem(0.02), uses: 4, throwSpeed: 9, litter: null },
  tumbler: { ...DRINK, name: "Whiskey", ...against(0.039, 0.03), uses: 4, throwSpeed: 11, litter: null },
  shot: { ...DRINK, name: "Shot", ...against(0.026, 0.045), uses: 1, throwSpeed: 11, litter: null },
  soda: { ...DRINK, name: "Soda", ...against(0.04), uses: 6, throwSpeed: 9, litter: "soda" },
  slice: { ...FOOD, name: "Pizza", ...against(0.02), litter: "slice" },
  sandwich: { ...FOOD, name: "Hoagie", ...against(0.036), uses: 6, litter: "sandwich" },
  burger: { ...FOOD, name: "Burger", ...against(0.047, 0.04), litter: "burger" },
  fries: { ...FOOD, name: "Fries", ...against(0.036), uses: 6, litter: "fries" },
  hotDog: { ...FOOD, name: "Hot dog", ...against(0.028), uses: 4, litter: "hotDog" },
  bagel: { ...FOOD, name: "Bagel", ...against(0.0175), uses: 4, litter: "bagel" },
  groceries: { ...WEAPON, name: "Groceries", carry: "hanging", ...against(0.0175), up: UP_THE_ARM, use: "none", throwSpeed: 6, setDown: true, litter: "groceries" },
  wrapper: { ...DRINK, name: "Wrapper", ...against(0.028), use: "none", uses: 0, throwSpeed: 7, litter: "wrapper" },
  // The house's, with a bite on it; a player never has one, since he sits at no table.
  fork: { ...DRINK, name: "Fork", ...byStem(0), use: "eat", uses: 8, throwSpeed: 9, litter: null },
  // Reach: an arm and a lean, as a fist's, and what stands out of the hand. A stick is a broom's handle, for stickball.
  bat: { ...CLUB, name: "Baseball bat", litter: "bat", blow: { reach: 2, speed: 5.5, weight: 2, every: 0.95, land: 0.32, of: "wood" } },
  stick: { ...CLUB, name: "Stickball bat", litter: "stick", blow: { reach: 2.1, speed: 4, weight: 1, every: 0.7, land: 0.32, of: "wood" } },
  golfClub: { ...CLUB, name: "Golf club", blow: { reach: 2.2, speed: 5, weight: 2, every: 1, land: 0.32, of: "steel" } },
  // The house's too, in hand before its TV; a player never has one.
  remote: { ...PHONE, name: "Remote", carry: "lap", grip: [0.031, 0, 0.015], round: 0.033, use: "none", throwSpeed: 0, setDown: false },
  gamepad: { ...LOAD, name: "Controller", carry: "lap", grip: [0, 0.01, 0.03], setDown: false, throwSpeed: 0 },
  // Eaten to the last bite: it leaves nothing.
  cone: { ...DRINK, name: "Ice cream", ...against(0.023), use: "eat", uses: 5, throwSpeed: 9, litter: null },
  lawnChair: { ...LOAD, name: "Lawn chair", throwSpeed: 9 },
  // Whoever cooks at the block party has them; a player never does. Flat in the hand as a phone is, but on past the fingers and down, onto the grill.
  tongs: { ...PHONE, name: "Tongs", up: [0, -0.9, -0.44], carry: "shouldered", use: "none", throwSpeed: 0, setDown: false },
  baseball: { ...DRINK, name: "Baseball", ...against(0.036), use: "none", uses: 0, useSeconds: 0, throwSpeed: 20, litter: null },
} as const satisfies Readonly<Record<string, HeldItem>>;

type HeldName = keyof typeof HELD_ITEMS;

const ROWS: readonly HeldItem[] = Object.values(HELD_ITEMS);

/** The code of each thing: its place in the table. */
// The cast holds: Object.keys lists exactly the table's keys.
export const HELD = Object.fromEntries(Object.keys(HELD_ITEMS).map((name, code) => [name, code])) as { readonly [K in HeldName]: number };

/** Codes this build knows: one from here on is refused. */
export const HELD_COUNT = ROWS.length;

export function heldItem(id: number): HeldItem {
  return ROWS[id]!;
}

/** Whether `id` is a weapon, bare fists too: what the weapon keys choose from. */
export function isWeapon(id: number): boolean {
  return id <= HELD.hook;
}

/** Whether `id` is a thing that is taken to the mouth. */
export function isTasted(id: number): boolean {
  const { use } = heldItem(id);
  return use === "sip" || use === "eat";
}

/** Whether `id` is swung at people. */
export function isSwung(id: number): boolean {
  return heldItem(id).use === "swing";
}

/** The blow somebody with `id` in his hand strikes: a fist's, but with what is swung. */
export function blowOf(id: number): Blow {
  return heldItem(id).blow ?? FIST;
}

/** The thing a piece of litter `kind` is in the hand of whoever has it; `HELD.none` for one nobody picks up. */
export function itemOfLitter(kind: LitterName): number {
  return Math.max(HELD.none, ROWS.findIndex((item) => item.litter === kind));
}
