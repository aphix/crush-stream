/** What a dog is like, all read from its coat's word (`DOG.coat`, `LOOK`): every machine has it, and it is the dog's own for life. */

/** How it takes others: glad to sniff at them, always up for a game, loud at every dog, wild for cats, or shy of dogs. */
export const TEMPER = { friendly: 0, playful: 1, barker: 2, catHater: 3, timid: 4 } as const;
/** One of ten dogs each: three are friendly, two playful, two bark, two cannot stand cats, one is shy. */
const TEMPERS = [TEMPER.friendly, TEMPER.playful, TEMPER.barker, TEMPER.friendly, TEMPER.catHater, TEMPER.playful, TEMPER.friendly, TEMPER.timid, TEMPER.barker, TEMPER.catHater] as const;

/** What a medium dog weighs, which `SIZE_OF_SPECIES` and the drawn figure are made for. */
const MEDIUM_KG = 20;
/** A lap dog of 8 kg, a medium one of 20 and a big one of 40, as big to the medium one: a weight goes by the cube. */
const DOG_SIZE = { small: Math.cbrt(8 / MEDIUM_KG), medium: 1, large: Math.cbrt(40 / MEDIUM_KG) } as const;
/** Of eight dogs three are small, three medium and two big; the first of each list is what a dog of the cast is, whose word is only its coat's number. */
const SIZES = [DOG_SIZE.medium, DOG_SIZE.small, DOG_SIZE.large, DOG_SIZE.medium, DOG_SIZE.small, DOG_SIZE.large, DOG_SIZE.medium, DOG_SIZE.small] as const;

/** The word's lowest bits are its coat (`DOG_COAT`). */
const COAT_BITS = 2;

export function temperOf(word: number): number {
  return TEMPERS[(word >>> COAT_BITS) % TEMPERS.length]!;
}

/** What a dog of look word `word` weighs (kg). */
export function dogKg(word: number): number {
  return MEDIUM_KG * dogSizeOf(word) ** 3;
}

/** How big a dog of look word `word` is to a medium one. */
export function dogSizeOf(word: number): number {
  return SIZES[Math.floor((word >>> COAT_BITS) / TEMPERS.length) % SIZES.length]!;
}

/** What it is at (`DOG.deed`), `DOG.deedWith` being whom it is about (a row of the crowd's bodies) and `DOG.deedUntil` when it is over it. Steered clear of them by its person it does nothing. */
export const DEED = { none: 0, bark: 1, play: 2, hide: 3, lunge: 4, steered: 5 } as const;
/** Hauled in, a dog that lunged is back at its person's legs over the last of it, so long (s). */
export const HAULED_IN_S = 2.4;

/** What a dog is drawn doing (`DogPlacing.doing`): its nose at something, barking at somebody, bowed down for a game, behind its person's legs, or up on its hind legs in the leash. */
export const DOING = { nothing: 0, sniffs: 1, barks: 2, bows: 3, hides: 4, lunges: 5 } as const;

/** Its barks come this long (s) apart, each this long. */
const BARK_EVERY_S = 0.55;
const BARK_S = 0.2;

/** How many times dog `dog`, barking all the time, has barked by crowd second `seconds`: no two dogs bark together. */
export function barksBy(dog: number, seconds: number): number {
  return Math.floor(seconds / BARK_EVERY_S + dog * 0.382);
}

/** How far open its mouth is at crowd second `now[0]` as it barks, 0 to 1, into `mouths[dog]`: both in arrays, since a number handed to a call that is not inlined, or back from it, is boxed. */
export function openMouth(mouths: Float32Array, dog: number, now: Float64Array): void {
  const barks = now[0]! / BARK_EVERY_S + dog * 0.382;
  const since = (barks - Math.floor(barks)) * BARK_EVERY_S;
  mouths[dog] = since < BARK_S ? 4 * (since / BARK_S) * (1 - since / BARK_S) : 0;
}
