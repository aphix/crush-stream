import { FRONT, JEANS, OUTFIT } from "./driver-look.ts";

/** A civilian within this distance (m) of the eye may take a posed dummy: at 60 m a 1.75 m figure is still about 35 px tall at 1080p. */
export const NEAR_DRAW = 60;
/** Nothing is drawn past this distance (m): the city's fog has swallowed it. */
export const FAR_DRAW = 120;
/** Posed dummies a tier draws. A slot no civilian holds costs nothing: a mesh draws only the slots with somebody to see, and slots fill from the lowest. */
export const NEAR_SLOTS = { phone: 20, desktop: 64 } as const;
/** Of those, the slots that draw the full body; the rest draw the street body (`streetGeometry`), which costs a third of the triangles. */
export const DETAIL_SLOTS = { phone: 4, desktop: 12 } as const;
/** A civilian inside this distance (m) of the eye wants a full-body slot. */
export const DETAIL_NEAR_M = 12;
/** A civilian already in a full-body slot keeps it out to this distance (m), so one at the line does not trade bodies every frame. */
export const DETAIL_KEEP_M = 15;
/** A person's size to the sight field (m): the sphere about the chest that must be in view. */
export const SIGHT_RADIUS = 1;
/** Someone asleep in bed is drawn within this of the eye only (m), and gives way to anyone on the street half as far off: a home's rooms are seen from its own doorway or inside it. */
export const BED_DRAW = 14;
export const BED_KEY_SCALE = 4;
/** A civilian holding a dummy counts as this share nearer than it is, so two civilians at the cutoff do not trade dummies (and looks) every frame. */
export const SLOT_KEEP_DISTANCE_SCALE = 0.9;
/** One `DummyMesh` tracks the slots it draws in a 32-bit mask, so a tier with more near slots spreads them over several. */
export const SLOTS_PER_DUMMY_MESH = 32;
/** The open world's ground is flat: a civilian's feet stand at this height (m). */
export const FEET_Y = 0;

/** What a civilian wears today; `SCRUBS` are the ambulance crew's alone (`WEAR.crew`), no look draws them. */
export const ATTIRE = { CASUAL: 0, HOODIE: 1, SUIT: 2, SCRUBS: 3, DELIVERY: 4 } as const;
type Attire = (typeof ATTIRE)[keyof typeof ATTIRE];

/** Sixteen draws of a look's attire field: the commoner the attire, the more of them. */
export const ATTIRE_DRAWS: readonly Attire[] = [
  ATTIRE.CASUAL, ATTIRE.CASUAL, ATTIRE.CASUAL, ATTIRE.CASUAL, ATTIRE.CASUAL, ATTIRE.CASUAL, ATTIRE.CASUAL,
  ATTIRE.HOODIE, ATTIRE.HOODIE, ATTIRE.HOODIE, ATTIRE.HOODIE, ATTIRE.HOODIE,
  ATTIRE.SUIT, ATTIRE.SUIT, ATTIRE.SUIT,
  ATTIRE.DELIVERY,
];

/** One attire's garment and colours (sRGB): the dummy outfit a man and a woman wear, the shirt and trousers palettes (no trousers: they match the top, a man's suit and the scrubs), and the cap's share in sixteenths. */
type AttireWear = { outfitMan: number; outfitWoman: number; shirts: readonly number[]; trousers: readonly number[]; capSixteenths: number };

/** Caps a casual civilian may wear (sRGB): navy, charcoal, brick, off-white. */
export const CAP_COLOURS: readonly number[] = [0x1d2a4a, 0x2f3238, 0x7e2f2b, 0xdcd9d0];

/**
 * The crowd's tops (sRGB), the quiet ones: cream, off-white, butter, stone, grey, charcoal, black, navy, slate, denim, dusty blue, sage, olive, forest, pine, burgundy, brick, plum, mauve.
 * Picked for a street of brick, sage and cream; the racing drivers have strong colours of their own (`SHIRTS`). None is as near a skin of the city's as to read as bare.
 */
export const QUIET_TOPS: readonly number[] = [
  0xd9cdb0, 0xdcd9d0, 0xd8c48a, 0xa0a69a, 0x8d9094, 0x2f3238, 0x1f2126, 0x26365a, 0x4c668a, 0x6c8cb0, 0x94a9c4, 0x7f9468, 0x5c6c3c, 0x2f5540, 0x2f5f66, 0x6e1f36, 0x8a3030, 0x5c3f63, 0x8f7596,
];
/** The loud ones: mustard, red, teal, cobalt, coral, each a shade off the pure colour, since the grade makes them stronger. One in `LOUD_ONE_IN` of those whose top is their own choice wears one; with the riders' jackets about one person in six has a loud piece on. */
export const LOUD_TOPS: readonly number[] = [0xc29a48, 0xa1473d, 0x4b837d, 0x4d6ba3, 0xc97f69];
export const LOUD_ONE_IN = 7;
/** Hoodies are darker than tees: charcoal, black, navy, slate, forest, burgundy, grey, sage, plum. */
const HOODIE_COLOURS: readonly number[] = [0x2f3238, 0x1f2126, 0x26365a, 0x4c668a, 0x2f5540, 0x6e1f36, 0x6b6f76, 0x7f9468, 0x5c3f63];
/** Charcoal, navy, slate and tobacco suits (sRGB). */
const SUIT_COLOURS: readonly number[] = [0x26272a, 0x262a35, 0x3b3f46, 0x4b3f35];
/** The ambulance crew's one teal (sRGB). */
const SCRUB_COLOURS: readonly number[] = [0x3a8f8a];
/** High-visibility rider jackets: orange, yellow, lime, red (sRGB). */
const RIDER_COLOURS: readonly number[] = [0xe0762c, 0xe2b53a, 0xb7d43a, 0xc0392b];
/** Everyday trousers: jeans, black jeans, slate, washed denim, khaki, brown, stone (sRGB). */
const TROUSER_COLOURS: readonly number[] = [JEANS, 0x1f2430, 0x5a5f68, 0x4a5f7d, 0x7a6a50, 0x4a3a2c, 0x9a917e];
/** Under a woman's jacket (sRGB): charcoal, slate, grey, taupe, tobacco. A man's suit matches. */
export const SUIT_TROUSERS_WOMAN: readonly number[] = [0x26272a, 0x3b3f46, 0x6f7278, 0x7d7361, 0x4b3f35];
/** A rider's dark work trousers (sRGB). */
const RIDER_TROUSERS: readonly number[] = [0x1f2430, 0x2f3238];
/** Trousers are another colour than the top over them by this much (`colourGap`): some two dozen steps of 255 in every channel. */
export const TROUSERS_GAP = 5000;

/** Each `ATTIRE`'s wear: the dummy's tee, long sleeves, her top and cut-offs, or the suit; scrubs are long sleeves in one colour head to toe. */
export const ATTIRE_WEAR: readonly AttireWear[] = [
  { outfitMan: OUTFIT.TEE, outfitWoman: OUTFIT.TOP, shirts: QUIET_TOPS, trousers: TROUSER_COLOURS, capSixteenths: 2 },
  { outfitMan: OUTFIT.LONG_SLEEVE, outfitWoman: OUTFIT.LONG_SLEEVE, shirts: HOODIE_COLOURS, trousers: TROUSER_COLOURS, capSixteenths: 2 },
  { outfitMan: OUTFIT.SUIT, outfitWoman: OUTFIT.SUIT, shirts: SUIT_COLOURS, trousers: [], capSixteenths: 0 },
  { outfitMan: OUTFIT.LONG_SLEEVE, outfitWoman: OUTFIT.LONG_SLEEVE, shirts: SCRUB_COLOURS, trousers: [], capSixteenths: 0 },
  { outfitMan: OUTFIT.LONG_SLEEVE, outfitWoman: OUTFIT.LONG_SLEEVE, shirts: RIDER_COLOURS, trousers: RIDER_TROUSERS, capSixteenths: 16 },
];

/** Coats, jackets and hoodies against the cold (sRGB): charcoal, black, navy, forest, burgundy, grey, olive, slate, brown, camel, plum, petrol, all muted, since the grade makes them stronger. */
export const WINTER_COLOURS: readonly number[] = [0x2f3238, 0x1b1d22, 0x272e3d, 0x33433a, 0x4e2a32, 0x565b63, 0x4b4f3c, 0x47545f, 0x4a3a2e, 0x85735a, 0x43384a, 0x2e484c];
/** Sixteen draws of what a top goes under in the cold: a coat, a hoodie, or (`true`) a hoodie's front with no cords, a zipped jacket. */
export const WINTER_FRONTS: readonly { front: number; plain: boolean }[] = [
  ...Array.from({ length: 7 }, () => ({ front: FRONT.COAT, plain: false })),
  ...Array.from({ length: 4 }, () => ({ front: FRONT.HOODIE, plain: false })),
  ...Array.from({ length: 5 }, () => ({ front: FRONT.HOODIE, plain: true })),
];
/** Scarves in a coat's collar (sRGB): cream, grey, brick, slate, mustard, charcoal. */
export const SCARF_COLOURS: readonly number[] = [0xd9cdb0, 0x8d9094, 0x7c423d, 0x5b6b80, 0xa88f5c, 0x2f3238];
/** Knitted caps (sRGB): charcoal, navy, grey, burgundy, cream, forest, then the loud ones: mustard, red. */
export const KNIT_COLOURS: readonly number[] = [0x2f3238, 0x2d3547, 0x8d9094, 0x5f2f3b, 0xcfc5ac, 0x3a4d42, 0xad8f56, 0x8c423b];
/** Winter boots (sRGB): black, charcoal, dark brown, tan. Gloves are of the same leather and only of the first `GLOVE_COLOURS`: brown next to skin reads as somebody else's hands. */
export const BOOT_COLOURS: readonly number[] = [0x17181b, 0x2b2d31, 0x33241b, 0x5a4027];
export const GLOVE_COLOURS = 2;

/** What a mourner wears in place of her own colours (sRGB): charcoal, black, navy; and the tie with it. */
export const MOURNING_COLOURS: readonly number[] = [0x2b2d31, 0x17181b, 0x1d2536];
export const MOURNING_TIE = 0x17181b;

/** Ties (sRGB): the brick red most wear, then navy, forest, mustard, silver, plum, teal, burgundy. */
export const TIE_COLOURS: readonly number[] = [0x7a2d16, 0x7a2d16, 0x1f2f5c, 0x24472f, 0xa8822e, 0x8b8f98, 0x4b2a52, 0x1f5a5c, 0x5a1626];
/** The shirts under a suit (sRGB): mostly white, then pale blue, pink, grey and black. */
export const SUIT_SHIRTS: readonly number[] = [0xf4f4f1, 0xf4f4f1, 0xf4f4f1, 0xf4f4f1, 0xb9cbe4, 0xb9cbe4, 0xe2bfc3, 0x9da1a8, 0x1d1e22];
/** Of 8 people in suits this many wear no tie. */
export const TIELESS_DRAWS = 2;
/** Of 16 tees this many are polos; of 16 long-sleeved tops this many are hoodies, and this many jackets half open. */
export const POLO_DRAWS = 5;
export const HOODIE_DRAWS = 6;
export const OPEN_DRAWS = 5;
/** The shirts under an open jacket (sRGB). */
export const UNDER_SHIRTS: readonly number[] = [0xe9e9e2, 0xe9e9e2, 0x8f939a, 0x1b1d22, 0x7a2a35, 0x3d5a80];
/** A hoodie's cords (sRGB). */
export const CORD_COLOUR = 0xe9e9e2;
/** In the cold, of 16 people in a coat, jacket or hoodie this many have a knitted cap on. */
export const WINTER_CAPS = 9;
/** A look's bit fields once scrambled: where each starts and how wide it is (attire 4, shirt 4, trousers 3, hair 5, cap 4, moustache 4, shades 3, face 2). The woman bit is not one: it is read raw (`LOOK`). */
export const LOOK_FIELD = {
  attire: { shift: 1, bits: 4 },
  shirt: { shift: 5, bits: 4 },
  trousers: { shift: 9, bits: 3 },
  hair: { shift: 12, bits: 5 },
  cap: { shift: 17, bits: 4 },
  moustache: { shift: 21, bits: 4 },
  shades: { shift: 25, bits: 3 },
  face: { shift: 28, bits: 2 },
} as const;
/** Of 16 men one wears a moustache; of 8 civilians one wears shades (scrubs: none). */
export const MOUSTACHE_DRAWS = 1;
export const SHADES_DRAWS = 1;
/** The 32-bit integer finaliser's multipliers and shifts (lowbias32): a crowd's look seeds need not be uniform in every bit, these make them so. */
export const LOOK_SCRAMBLE = { first: 0x7feb352d, second: 0x846ca68b, shiftFirst: 16, shiftSecond: 15 } as const;

/** The far figure's vertex roles: which per-instance colour a vertex takes. */
export const FIGURE_ROLE = { SKIN: 0, SHIRT: 1, TROUSERS: 2, DARK: 3 } as const;
/** The far figure's hair and shoes (sRGB): one dark brown, as at 20 m and more nobody sees them apart. */
export const FIGURE_DARK = 0x2a1d15;
/** The far figure's vertex attributes beyond position and normal: role, swing and pivot height (`rig`; a head vertex has no swing and its pivot at the neck), the per-instance shirt, trousers and skin colours, and `gait`. */
export const FIGURE_ATTRIBUTE = { RIG: "rig", SHIRT: "shirtColour", TROUSERS: "trousers", SKIN: "skin", GAIT: "gait" } as const;
/** Floats an instance holds in each of those: a mat4, a colour (the skin's with the light of the room she is in after it, `RoomPeople.lightOf`), and the gait's four (`FIGURE_GAIT`). */
export const FIGURE_FLOATS = { MATRIX: 16, COLOUR: 3, SKIN: 4, GAIT: 4 } as const;
/** An instance's `gait` floats: the walk's phase and amplitude, and the head's turn from the body and its pitch (rad, down positive) where she looks. */
export const FIGURE_GAIT = { PHASE: 0, AMPLITUDE: 1, HEAD_YAW: 2, HEAD_PITCH: 3 } as const;
/** The hair block's rise down the head from its top (m) and how far it stands off the skull. */
export const FIGURE_HAIR = { rise: 0.08, margin: 0.01 } as const;
/** The shoulders' extra half width over the torso box (m): the arms hang from them. */
export const FIGURE_SHOULDER_FLARE = 0.02;
/** A hand's half width and its length below the forearm's end (m). */
export const FIGURE_HAND = { half: 0.035, length: 0.11 } as const;
/** The neck's half width (m) and how far it reaches into the torso and the head (m). */
export const FIGURE_NECK = { half: 0.055, reach: 0.01 } as const;
/** The far end of each limb and the jaw is this share of its near end's half width. */
export const FIGURE_TAPER = { leg: 0.65, arm: 0.8, head: 0.8 } as const;

/** Arms hang this far (rad) out from the sides, and a foot tips with its shin by this share of the shin's swing: three tenths keeps the trailing toe from digging under the floor at push-off, as half of it did by 6 to 9 mm. */
export const POSE_ARM_OUT = 0.05;
export const POSE_FOOT_FOLLOW = 0.3;
/** Floats of linear colour a civilian's far figure keeps cached: shirt, trousers and skin. */
export const FIGURE_COLOUR_CACHE_FLOATS = FIGURE_FLOATS.COLOUR * 3;
