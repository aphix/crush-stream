/** A car closing on a building at this speed (m/s, 29 km/h) wrecks it: a graze or a bump at a kerb is no news, a hard hit into a stoop is. */
export const WRECK_SPEED = 8;
/** A contact within this many metres of a building's footprint is that building's: the solid's face and the contact point differ by a slice's travel. */
export const WRECK_MARGIN = 1.5;
/** A building is wrecked at most once in this many crowd seconds: a car grinding along a face is one wreck, not one a slice. */
export const WRECK_LOCKOUT_SECONDS = 30;
/**
 * Danger: a car at `DANGER_MIN_SPEED` (m/s) or more is coming at a civilian when it is heading so that it passes within `DANGER_MISS_METRES` of them (a car's half width and a body's, with room: a car driving down the
 * street past the sidewalk misses by five) and they are nearer than it can stop in (`DANGER_REACTION_SECONDS` of driver's reaction at its speed, then `DANGER_BRAKING` m/s2 of braking). If it still is, `DANGER_CONFIRM_SECONDS`
 * on, and they are not run down (a knock is its own news), it is a danger event: at most one a resident in `DANGER_LOCKOUT_SECONDS` and one in `DANGER_SHARED_SECONDS` at all, so a car at three people is one alarm.
 * A car meeting a solid at the wreck speed that is no building's within `CRASH_NODE_REACH` m of a street node is a crash: one in `CRASH_LOCKOUT_SECONDS`.
 */
export const DANGER_MIN_SPEED = 5;
export const DANGER_MISS_METRES = 1.8;
export const DANGER_REACTION_SECONDS = 0.8;
export const DANGER_BRAKING = 6;
export const DANGER_CONFIRM_SECONDS = 0.4;
export const DANGER_LOCKOUT_SECONDS = 20;
export const DANGER_SHARED_SECONDS = 2;
export const CRASH_NODE_REACH = 20;
export const CRASH_LOCKOUT_SECONDS = 4;
/** Someone run down who is still down this long after (s) has an ambulance called for them. */
export const AMBULANCE_DELAY_SECONDS = 6;
/** With no one out at a door to phone, someone down is looked for again every `AMBULANCE_RETRY_SECONDS` (a passer-by who stops), `AMBULANCE_RETRIES` times at most: then they lie there and no ambulance comes. */
export const AMBULANCE_RETRY_SECONDS = 8;
export const AMBULANCE_RETRIES = 8;
/** Sim seconds the body of a civilian run down lies in the street: past the call, the drive and the loading (a thrown figure's default is 10 s). */
export const DOWNED_LIFE_SECONDS = 120;

/** A whole walking stride (both feet) covers this many metres: the guards' and the VIP's stride (`people.ts`). */
const STRIDE_METRES = 1.5;
export const STRIDE_RADIANS_PER_METRE = (2 * Math.PI) / STRIDE_METRES;
/** A whole stride a second at most (runners take 170-180 steps a minute): past the civilians' walking stride a faster walker lengthens the stride instead of quickening it. */
export const RUN_STRIDES_PER_SECOND = 1.45;

/** A civilian's look word (`CrowdPoses.look`, written by the crowd, read by the drawing): a who-hash in bits 0-28, the woman bit (their gender) in 29, the species in 30-31 (`SPECIES` order). */
export const LOOK = { hashMask: 0x1fffffff, womanShift: 29, speciesShift: 30, salt: 0x2545f491, hashShift: 15 } as const;
/** The who-hash with every bit set is no civilian's: a foot cop's look word, which `dressOfLook` dresses in uniform. */
export const POLICE_HASH = LOOK.hashMask;
/** An animal's coat is its who-hash modulo its species' coat count (a cast animal's who is its own coat, so the orange cat is drawn orange); the drawing paints them in this order. */
export const CAT_COAT = { orange: 0, black: 1, socks: 2, tabby: 3, grey: 4, cream: 5 } as const;
export const DOG_COAT = { tan: 0, black: 1, brown: 2, white: 3 } as const;
/** 2^32: an unsigned 32-bit hash over it is a unit in [0, 1). */
export const HASH_RANGE = 4294967296;

/** Residents of the playable blocks by device: a phone, a desktop, a desktop at the ultra FX tier (the plan's 60 / 150 / 300). */
export const POPULATION = [60, 150, 300] as const;
export const POPULATION_TIER = { phone: 0, desktop: 1, ultra: 2 } as const;
/** A crowd's key is its population tier above the 24-bit scene seed (the share link's seed width): one u32 on the wire, so a client builds the host's city size without a new field. */
export const CROWD_SEED_MASK = 0xffffff;
export const CROWD_TIER_SCALE = 0x1000000;

/** The host's event log in memory: the wire's cap (`CROWD_EVENT_LOG_MAX`; a test pins them equal), the newest kept. */
export const EVENT_LOG_CAPACITY = 512;
/** Knocks heard from the host that wait for the client's clock to reach them (it runs behind the host's), and how late (s) a knock may be heard and still be thrown: older ones are history. */
export const HEARD_KNOCK_QUEUE = 16;
export const HEARD_KNOCK_LATE_SECONDS = 2;
/** A client's estimate of the host clock follows the least (local - host) clock gap seen and creeps up this much (s) at each message, as the snapshot clock does (`net-play-client`). */
export const CLOCK_OFFSET_CREEP = 0.001;

/** The look-at panel: a civilian this far ahead along the eye's ray (m), within this of the ray (m), at the height of a chest (m); a building up to this tall a storey (m); recomputed this often (Hz). */
export const LOOK_REACH = 30;
export const LOOK_RADIUS = 1;
export const CHEST_HEIGHT = 1.3;
/** A seated person's chest stands this far (m) over her seat top (measured on the drawn builds: 0.54 to 0.59). */
export const SEATED_CHEST_HEIGHT = 0.55;
export const STOREY_HEIGHT = 3.2;
export const LOOK_HZ = 4;

/** Centres of two people stay this far apart (m): the dummy's shoulders and swung hands span 0.6 m (`PARTS`). */
export const BODY_GAP = 0.6;
/** A drawn civilian stands at most this far (m) from where the brain puts them: lanes already spread walkers by +-1 m, more would put one through a wall or into the road. */
export const MAX_OFFSET = 0.7;
/** A drawn spot's offset from the brain's moves at most this fast (m/s), a person's brisk walk (`SPECIES_SPEED`), so a crowded room's pushing apart never jumps (0.7 m flips between frames were seen) more than a walk step a frame; a gap in the crowd clock longer than this (s) snaps it. */
export const OFFSET_SPEED = 1.4;
export const OFFSET_SNAP_SECONDS = 0.25;
/** Passes over the pair list, each moving an overlapping pair apart by half the overlap each: the overlap in a row of three falls to a quarter each pass. */
export const SEPARATION_PASSES = 8;
/** Two bodies can end within `BODY_GAP` of each other only if they start within the gap plus what both may move. */
export const PAIR_RANGE = BODY_GAP + 2 * MAX_OFFSET;
/** Two bodies closing or parting slower than this (m/s) stand still to each other: they are pushed straight apart, not stepped to each other's sides. */
export const MOVING_SPEED = 0.1;
/** Pairs each body lists as the lower of the two: a ninth neighbour inside reach is a mob, not a street. The grid's cells hash by position (a power of two). */
export const PAIRS_PER_BODY = 8;
export const SEPARATION_CELLS = 2048;
/** Bodies on foot the crowd makes room for: a room's eight players, the law's four foot cops, the ambulance's two medics, the rubbish collector and the worker on street repairs, and eight prams. */
export const WALKER_CAPACITY = 24;
/** A pram's middle is this far (m) ahead of whoever pushes it: her hands on its handle, 0.35 ahead of her. */
export const PRAM_AHEAD = 0.8;
/** Whoever sets out together or runs at one pace is this much farther on in the stride (rad) than the one before: a golden turn, so no few of them are near in step. */
export const OUT_OF_STEP = 2.4;
/** Bodies closer than this (m) have no direction between them: they part along +x. */
export const COINCIDENT_DISTANCE = 1e-4;

/** Brain positions this close (m) closing at least this fast (m/s) meet: each turns a shoulder to get by, at most once in the cooldown (s). */
export const BUMP_DISTANCE = 0.55;
export const BUMP_CLOSING_SPEED = 0.4;
export const BUMP_COOLDOWN_SECONDS = 1.5;
/** A collision is hard when bodies are this close (m) closing this fast (m/s): head-on walkers close at 2.8, a crossing at 2. */
export const HARD_DISTANCE = 0.3;
export const HARD_CLOSING_SPEED = 2;
/** In a hard collision bodies still drawn this close (m), though the crowd draws them `BODY_GAP` apart where it can, run into each other and stagger. */
export const STAGGER_DISTANCE = 0.45;
/** A walker on foot or a car reaches a civilian when within this of them (m) closing at least this fast (m/s). */
export const WALKER_PUSH_DISTANCE = 0.5;
export const WALKER_PUSH_CLOSING_SPEED = 0.5;
export const CAR_NUDGE_GAP = 0.5;
export const CAR_NUDGE_SPEED = 1;
/** A player's shove names the way to him from the victim in this many steps a turn (a power of two, under the wire's 16-bit subject): a third of a degree each. */
export const WALKER_BEARING_STEPS = 1024;
/** An animal slower than this (m/s) is still: it sits, then lies down. */
export const ANIMAL_STILL_SPEED = 0.05;
/** A resident is in at most one push event per this many crowd seconds (a game hour): the log is 512 triples on the wire. */
export const PUSH_LOCKOUT_SECONDS = 60;
/** The pusher, striker or partner of an event that was no civilian: a player's walker, a car, or nobody. */
export const NOT_A_CIVILIAN = -1;
