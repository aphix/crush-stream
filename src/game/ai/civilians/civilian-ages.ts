/**
 * How many game days a whole life lasts (a game day is 24 real minutes): THE knob for how fast people grow up, grow old and are replaced. Every age below stays in years, whatever this is; every yearly chance follows it.
 * At 80 a year passes each day: four hours of play see ten years.
 */
const LIFE_DAYS = 80;
/** The years a life that ends of old age lasts, about: `ageDeathChance` is drawn round it. */
const LIFE_YEARS = 80;
export const YEARS_PER_DAY = LIFE_YEARS / LIFE_DAYS;

/** Ages (years) at which a baby walks by a grown-up's hand, a child goes out alone, a child is a teenager, a teenager is grown up. */
export const WALK_AGE = 3;
export const ALONE_AGE = 10;
export const TEEN_AGE = 13;
export const ADULT_AGE = 18;
export const SCHOOL_AGE = 5;
/** From here a person is old: slower every year, and mortal. */
export const OLD_AGE = 65;

/** An adult's height is 1: a newborn is this share of it, growth is even up to the teens' end, and the old stoop a little. */
const NEWBORN_STATURE = 0.35;
const STATURE_YEARS = [0, 1, 3, 6, 12, 17] as const;
const STATURES = [NEWBORN_STATURE, 0.45, 0.55, 0.66, 0.85, 1] as const;
const STOOP_FROM = 75;
const STOOP_PER_YEAR = 0.002;
const LEAST_OLD_STATURE = 0.95;

/** The share of a grown-up's height a person of `age` years has. */
function statureOf(age: number): number {
  const last = STATURE_YEARS.length - 1;
  if (age >= STATURE_YEARS[last]!) return Math.max(LEAST_OLD_STATURE, 1 - Math.max(0, age - STOOP_FROM) * STOOP_PER_YEAR);
  let step = 1;
  while (STATURE_YEARS[step]! <= age) step++;
  const from = STATURE_YEARS[step - 1]!;
  return STATURES[step - 1]! + ((STATURES[step]! - STATURES[step - 1]!) * (age - from)) / (STATURE_YEARS[step]! - from);
}

/** `statureOf` by whole years of age, read for every person every frame. */
export const OLDEST_DRAWN = 127;
export const STATURE_OF_AGE = Float32Array.from({ length: OLDEST_DRAWN + 1 }, (_, age) => statureOf(age));

/** The shares of a grown-up's pace: a baby's, what each year past `OLD_AGE` takes, and the least an old person is left with. */
const CHILD_LEAST_PACE = 0.65;
const OLD_LOSS_PER_YEAR = 0.015;
const OLD_LEAST_PACE = 0.5;

/** The share of a grown-up's pace a person of `age` years walks at: small children trot along slowly, the old slow down a little every year. */
export function paceShareOf(age: number): number {
  if (age < TEEN_AGE) return CHILD_LEAST_PACE + ((1 - CHILD_LEAST_PACE) * age) / TEEN_AGE;
  return Math.max(OLD_LEAST_PACE, 1 - Math.max(0, age - OLD_AGE) * OLD_LOSS_PER_YEAR);
}

/** The death curve: nobody dies of age before this many years short of `LIFE_YEARS`, and at `LIFE_YEARS` this is a year's chance; it grows with the cube, so most go within ten years of it. */
const MORTAL_SPAN = 25;
const DEATH_AT_LIFE_YEARS = 0.1;

/** The chance that a person of `age` years dies of it in one year. */
export function ageDeathChance(age: number): number {
  const into = Math.max(0, age - (LIFE_YEARS - MORTAL_SPAN)) / MORTAL_SPAN;
  return Math.min(1, DEATH_AT_LIFE_YEARS * into * into * into);
}

/** The game day someone who is `age` years old on game day `day` was born on. */
export function birthDayFor(age: number, day: number): number {
  return day - Math.round(age / YEARS_PER_DAY);
}

/** The calendar year of game day `day`, for a gravestone. */
export function yearOfDay(day: number): number {
  const FIRST_YEAR = 2026;
  return FIRST_YEAR + Math.floor(day * YEARS_PER_DAY);
}
