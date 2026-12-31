import type { CarStyleId } from "../../vehicle/car-variants.ts";

/** The bodies of everyday traffic and of the cars at the kerb: sedan, hatchback, wagon (the SUV class) and pickup; never a coupe (the muscle class) or a monster truck. Patrol cars are police bodies apart from this. */
export const EVERYDAY_BODIES: readonly CarStyleId[] = ["sedan", "hatchback", "wagon", "pickup"];

/** Cars that drive the open world's streets (the pool, past the seated cars): desktop 16, phone 6. */
export const MOVER_CARS = { desktop: 16, phone: 6 } as const;
/** Of the mover cars, the last of these are police cruisers (a light bar), leased only to patrols. */
export const PATROL_CARS = { desktop: 5, phone: 1 } as const;
/** Of the mover cars, just before the patrol cruisers: ambulances (a white pickup under an ambulance's body, `ServiceShells`), leased only to a call. */
export const AMBULANCE_CARS = { desktop: 1, phone: 1 } as const;
/** Of the mover cars, just before the ambulances: the city's own (pickups with another body on), leased only as the bus, the rubbish truck, the garage's tow truck and whichever of the ice cream truck and the street sweeper is out; a phone's one is the first three in turn. */
export const SERVICE_CARS = { desktop: 4, phone: 1 } as const;
/** Cars that stand parked as scenery near the players: real cars at the kerb, taken from a second pool that never drives. */
export const KERB_CARS = { desktop: 10, phone: 4 } as const;

/** Signal cycle: four phases (north-south through, north-south left, east-west through, east-west left), each its green then a yellow and an all-red clearance. */
export const THROUGH_GREEN_SECONDS = 16;
export const LEFT_GREEN_SECONDS = 7;
/** A yellow of 3 s suits streets of 25 mph (ITE: 3.0-4.0 s). */
export const YELLOW_SECONDS = 3;
/** Every approach red for 1.5 s between phases so a car that ran the yellow clears the box. */
export const ALL_RED_SECONDS = 1.5;
/** Junction `j`'s cycle starts `j * LIGHT_STAGGER_SECONDS` in, so neighbours are not green together. */
export const LIGHT_STAGGER_SECONDS = 19;

/** Cruise speed (m/s): 25 mph, the usual limit of a residential street. */
export const CRUISE_SPEED = 11;
/** A car in a hurry (a patrol car out to a call) drives this fast (m/s) and ignores signals. */
export const URGENT_SPEED = 20;
/** Of its speed on a street's straight this much goes with the whole of the road's grip: a careful driver's, a hothead's, and that of one on a call or on the run. On sheer ice (`Ground.slick` 0.25) they do 6, 8 and 12 m/s. */
export const ICE_PACE = { careful: 0.6, hothead: 0.36, hurried: 0.53 } as const;
/** Comfortable deceleration (m/s²) a car plans a stop at a red with; follows use `FOLLOW_BRAKE`. */
export const STOP_BRAKE = 3.2;
/** Deceleration (m/s²) a car follows a slower car with: the same gentle 4 m/s² traffic uses. */
export const FOLLOW_BRAKE = 4;
/** On a yellow a car stops only when `STOP_BRAKE_YELLOW` m/s² is enough to stop at the bar, else it goes through. */
export const STOP_BRAKE_YELLOW = 4.5;
/** Centre-to-centre gap (m) a car keeps to what is stopped ahead: a 4.6 m car and 2.4 m of air. */
export const FOLLOW_GAP = 7;
/** From the car's centre to its nose (m): a stop at the bar is the centre this much short of it. */
export const NOSE_OVERHANG = 2.5;
/** Seconds ahead a car looks for traffic in its path, and the least distance (m) it does. */
export const LOOK_SECONDS = 2.5;
export const LOOK_MINIMUM = 18;
/** Sideways reach (m) from a route point in which a car is in our way: both half widths and 0.2 m. */
export const PATH_REACH = 2.2;
/** The most (m) that reach grows to for a car turned across the way (`sideReach`), a little over. */
export const TURNED_REACH = 3.8;
/** Spacing (m) of the route points sampled for traffic ahead. */
export const PATH_SAMPLE_STEP = 3;
/** Speed caps (m/s) through a turn: a right turn's radius is 4 m, a left's 7 m. */
export const RIGHT_TURN_SPEED = 4.5;
export const LEFT_TURN_SPEED = 6;
/** Speed cap (m/s) while pulling into or out of a space. */
export const PARK_SPEED = 3;
/** Distance (m) a car takes to swing between the lane and a space, one smooth step of its lateral offset. */
export const PARK_SWING = 7;
/** From this far (m) before its space a car looks only `PASS_PURSUIT` ahead: looking further it cuts into the swing and brushes the car parked behind the space. */
export const PARK_LOOK = 11;
/** Route points sampled round a turn's curve (quadratic between the lane ends). */
export const TURN_STEPS = 6;
/** Dijkstra penalty (m) of a turn, so trips prefer fewer. */
export const TURN_PENALTY = 12;
/** Looking ahead, the look-ahead point is this far (m): short at a crawl, longer at speed. */
export const PURSUIT_SHORT = 6;
export const PURSUIT_LONG = 14;

/** A parked mover car pulls out after this many crowd seconds, seeded between the two. */
export const DWELL_SECONDS = { least: 25, most: 90 } as const;
/**
 * A car leaves its space when nobody reaches the lane beside it for `wanted` s, about what its swing takes; one that has waited `patience` s takes a gap of `least` s, and goes in front of one that
 * stands `behind` m or more behind it (centre to centre: a car's length), which may well be waiting for it.
 */
export const PULL_OUT_GAP = { wanted: 4, least: 1.5, patience: 20, behind: 4.5 } as const;
/**
 * A car stands boxed in its space by one whose middle is less than `ahead` m on by the kerb, `beside` m or less off its own line: the ordinary swing (`PARK_SWING`) would go 0.8 to 0.9 m into one in the
 * next space. It rolls back at most `mostBack` m, until a swing on a circle of `circle` m at `speed` m/s clears every car (`near` m round it, the one behind too) by `room` m; it is turned
 * less than `mostTurned` rad by then. A car less than `byKerb` m to the street side of the spaces' line stands by the kerb, one farther out in the lane; `inLane` m off the lane's line it is in it, and `past` m from its space it is past the one it went round. Thought through in steps of `step` m, again every `askEvery` s.
 */
export const PULL_OUT = { ahead: 11, beside: 2.2, byKerb: 1.5, near: 14, mostBack: 3, circle: 2.5, speed: 2, room: 0.3, inLane: 0.6, past: 16, mostTurned: 0.9, step: 0.15, askEvery: 0.5 } as const;
/** A wreck, or a car on its roof, is given up by whoever drove it after this many seconds: from then on it stands there as nobody's, until nobody sees it go or it is fetched. */
export const TOW_SECONDS = 8;
/** A car nobody has fetched is put away after this long (s), a whole game day, even while a player looks at it: else the pool could run out of cars for good. */
export const FORGOTTEN_SECONDS = 1440;
/** Where the lights have no power a car has stopped at the bar once it is slower than `under` (m/s) within `near` (m) of its stop point, and then takes the crossing at `pace` (m/s) at most: people cross there at any time. */
export const FOUR_WAY = { under: 0.5, near: 2, pace: 4 } as const;
/** Seconds a car at a junction waits for a blocked box before it goes anyway (honking). */
export const BOX_PATIENCE = 6;

/** A kerb car appears within this far (m) of a player where no player can see it. */
export const KERB_REACH = 70;
/** A kerb car is put away when unseen and farther than this (m) from every player: past `KERB_REACH`, or a space just out of reach would show and hide its car in turn. */
export const KERB_KEEP = 90;
/** No parked car this near (m) a player is taken for another place or a trip, though he looks the other way: he stands or drives right beside it. */
export const KERB_BESIDE = 12;
/** A pool car unseen for the grace is put away for a space this much (m) nearer a player than it is, when the pool is out. */
export const KERB_EVICT_MARGIN = 15;
/** Seconds between the kerb cars' and the movers' bookkeeping passes (spawns, departures, tows). */
export const BOOKKEEPING_SECONDS = 0.25;
/** A car's body radius (m) as the sight field is asked about it. */
export const SIGHT_RADIUS = 3.5;

/** A red-light run is raised once per car per this many seconds. */
export const RED_LIGHT_REARM_SECONDS = 8;

/** Seed of the movers' choices (spots, dwell times). */
export const TRAFFIC_SEED = 0x7a11c;

/** Route capacity: points and signals a trip holds (a trip crosses at most 14 junctions and 8 points each). */
export const ROUTE_POINTS = 160;
export const ROUTE_SIGNALS = 16;

/** Speed over its target (m/s) at which a car's brake comes on, and under which it goes off; the brake is full `BRAKE_SPAN` over (the traffic brain's figures). */
export const BRAKE_ON = 1;
export const BRAKE_OFF = 0.5;
export const BRAKE_SPAN = 4;
/** A target under this (m/s) is a stop: the brake is held on. */
export const HELD_TARGET = 0.3;
/** A stopped car's centre stands this far (m) short of where its nose meets the bar. */
export const STOP_MARGIN = 0.8;
/** Past its stop point by this much (m) a car is in the junction: the signal no longer holds it. */
export const STOP_COMMIT = 2.5;
/** Route points ahead (m) a car reads for speed caps. */
export const CAP_WINDOW = 60;
/** Margin (m) round a junction's box in which another car counts as standing in it. */
export const BOX_MARGIN = 1;
/** A car in the box slower than this (m/s) is blocking it. */
export const BOX_BLOCKING_SPEED = 2;
/**
 * Among the cars no light holds, one gives way to another at a crossing `look` m on at most, if that one is there `within` s; one slower than `moving` m/s stands. Past stopping `shortOf` m before the box (its middle) with
 * `brake` m/s² a car goes first. Two that face within `inLine` (the cosine) of one way, or of each other's, do not cross; one that has not been driven for `asked` s is on no trip.
 */
export const CROSS_FIRST = { look: 60, within: 5, moving: 1, shortOf: NOSE_OVERHANG + 0.5, brake: 6, inLine: 0.7, asked: 0.1 } as const;
/** A car this close (m) to the end of its route, and slower than `ARRIVED_SPEED` (m/s), has arrived. */
export const ARRIVED_DISTANCE = 0.8;
export const ARRIVED_SPEED = 0.5;
/**
 * A car that stopped turned more than `crooked` (rad) from its space's line (one swung in behind a parked car stands 21 degrees off it, its nose over the kerb) rolls `room` (m) ahead and back of the middle
 * at `speed` (m/s) until it is within `straight` of it, turning on a circle no tighter than `tightest` (m), for at most `seconds`.
 */
export const SHUFFLE = { crooked: 0.06, straight: 0.025, room: 0.45, speed: 0.9, tightest: 3.5, seconds: 14 } as const;
/** Seconds a driving car may stand still before it is towed, once no eye sees it and no player is near: a full red lasts at most 45 s. */
export const STUCK_SECONDS = 90;
/** A driver who has stood this long (s) for no reason of the street's, a light, a queue or a person, gets himself out of where he is. */
export const FREE_SELF_SECONDS = 9;
/** After a crash a driver sits so long (s); a dented car that still runs he then drives on to his space at this speed (m/s). */
export const SHAKEN_SECONDS = 15;
export const DENTED_SPEED = 6;
/** How the one at the wheel of a trip drives for a while (`MoverFleet.behave`): as ever, stopped and waiting, off at once whatever the light says, or with somebody pulling at the wheel. */
export const MANNER = { usual: 0, stands: 1, bolts: 2, fought: 3 } as const;
/** How a pool car's trip stands: none (put away, left, a player's), on its way, or parked where it went. */
export const TRIP = { over: 0, driving: 1, parked: 2 } as const;
/** A parked car farther than this (m) from the middle of its kerb space, or a driven one from its route, was dragged off it: well past what a bump shifts one. */
export const OFF_SPACE_M = 4;
/** A car this slow (m/s) is standing. */
export const STANDING_SPEED = 0.5;

/** Seconds a car waits behind one that stands for good before it goes round it: seeded per car between the two, `urgent` for one on a call. */
export const PASS_WAIT = { least: 3, most: 6, urgent: 1.5 } as const;
/** It asks again whether the way round is open this often (s). */
export const PASS_RETRY = 0.5;
/** It goes round at this speed (m/s), about 14 km/h: half lock at it turns within the gap it stopped at. */
export const PASS_SPEED = 4;
/** Seconds a pass takes over its length at `PASS_SPEED`: getting under way from a stand. */
export const PASS_START_SECONDS = 1;
/** Its look-ahead (m) on the way round: from `FOLLOW_GAP` behind, traffic's own (`PURSUIT_SHORT` and up) swings out too wide to clear the standing car's corner. */
export const PASS_PURSUIT = 3;
/** At a light a car is passed only once it has stood through this many seconds of the green: a driver slow off the line is not. */
export const PASS_GREEN_STOOD = 3;

/** A cable that lies within this far (m) of the line a car drives is in its way: half the car and a hand's breadth. */
export const CABLE_REACH = 1.25;
/** Room (m) more than to any other car a driver leaves to one on a cable: its driver rolls it back and forth as far as that gives. */
export const CABLE_ROLL = 2.5;
/**
 * Seconds (a game hour is 60) a driver stands before he gives up and turns back, when no way leads round what holds him: the most `hothead`, the most `careful`, and one on a call (`urgent`). Where it may yet go by itself `jam` more (a car in a
 * queue stands up to 57 s between two greens of its light), `urgentJam` for one on a call, and behind somebody on foot `person` in all. From `longest` on he turns out of the middle of a queue too, if he has the room.
 */
export const GIVE_UP = { hothead: 8, careful: 45, urgent: 3, jam: 55, urgentJam: 17, person: 110, longest: 100 } as const;
/** Seconds the mouth of a street shows whoever comes by that nobody gets through, and a driver who has seen it keeps out of it: 3 and 8 game hours. */
export const SHUT_SIGN_SECONDS = 180;
export const SHUT_MEMORY_SECONDS = 480;
/** A driver sees down the next street from this far (m) before its junction's bar. */
export const SHUT_SEEN_FROM = 25;
/** A space nearer than this (m) before the place where a lane is shut cannot be got into. */
export const SHUT_SHORT_OF = 14;

/** No car appears within this far (m) of a player's car, seen or not: it would show up behind the camera. */
export const SPAWN_CLEAR = 30;
/** A trip goes at least this far (m) as the crow flies: a shorter one is not worth the street. */
export const MIN_TRIP_METRES = 60;
/** What is left of a trip takes at most this long but for one in thirty: this pace (m/s) over the way left, its lights in it, and this many seconds on top for pulling out, queues and parking. */
export const TRIP_PACE = 3;
export const TRIP_SPARE_SECONDS = 60;
/** Bookkeeping passes after the scene starts in which cars appear whether or not an eye sees the space, so the first view is not empty. */
export const PRIME_PASSES = 12;
/** The seeded jitter of a kerb car in its space: sideways (m) and in yaw (rad). */
export const KERB_JITTER_SIDE = 0.25;
export const KERB_JITTER_YAW = 0.04;

/** A commuter's car stays standing this many crowd seconds after it parks before it may be put away unseen. */
export const COMMUTER_HOLD_SECONDS = 60;
/** A car that jumps farther than this (m) between two sim steps was put somewhere, not driven there. */
export const TELEPORT_METRES = 8;
/** Seconds between the society feed's reads. */
export const FEED_SECONDS = 0.5;

/** Where a put-away car waits, far off the course (m): car `id` stands at `x + id * step`. */
export const STORE_AT = { x: 4000, z: 4000, step: 12 } as const;

/** Paints a resident's car comes in (sRGB): silver, black, white, red, blue, green, tan, grey-blue: the commonest colours on a street. */
export const RESIDENT_CAR_COLOURS = [0x8a8d91, 0x1d1f23, 0xf0f0ee, 0x7b1e24, 0x24406e, 0x2f5d3b, 0x6e5a3c, 0x55606e] as const;
/** Seed of which body and colour a resident's car has. */
export const RESIDENT_CAR_SEED = 0x51dec4;

/** An ambulance's paint (sRGB): white. */
export const AMBULANCE_COLOUR = 0xf4f4f2;
/** With a car on its hook, as heavy as itself, the tow truck takes a bend at this share of others' speed: faster, the load pulls it off its line. */
export const HAUL_CORNER_SCALE = 0.4;
/** The street sweeper and the ice cream truck go round at this speed (m/s), 25 km/h, and take their bends as the tow truck does with a load. */
export const SWEEP_SPEED = 7;
/** The garage's tow truck's paint (sRGB): its sign's blue. */
export const TOW_TRUCK_COLOUR = 0x1f4f8f;
/** The services' paints (sRGB), by `SERVICE`: the bus white, the rubbish truck a municipal green, the street sweeper the city's yellow, the ice cream truck a pale pink. */
export const SERVICE_COLOURS = [0xe9ecef, 0x2f6b46, 0xe0a81c, 0xf2b6c1] as const;
/** Crowd seconds an ambulance stays at the scene with its lights on before it drives off. */
export const AMBULANCE_LOAD_SECONDS = 18;
/** It waits for its crew, out on a long way with somebody, for this long (crowd seconds) at most. */
export const AMBULANCE_LOAD_MOST = 75;
/** An ambulance sets out from, and drives off to, a space at least this far (m) from the scene: it arrives along the streets, from the edge of the district. */
export const AMBULANCE_DEPOT_METRES = 120;

/** A driver chased by a patrol car (the game's evasive driving, `RaceBrain`'s: gas on, the lane a car width clear of the chaser): it notices the chaser within this far (m), and from then runs until the chase ends. */
export const FLEE_NOTICE_METRES = 80;
/** A fleeing car's top speed (m/s): about 75 km/h on these streets, a little over a patrol car's careful pace. */
export const FLEE_SPEED = 21;
/** A fleeing car takes a turn this much faster than traffic does (its caps and its braking scaled). */
export const FLEE_CORNER_SCALE = 1.6;
/** The space a fleeing car runs to is at least this far (m) from where it is, and as far from its chaser as there is. */
export const FLEE_FAR_METRES = 100;
/** A fleeing car plans its next run when this little (m) of its route is left. */
export const FLEE_REPLAN_METRES = 70;
/** A chaser counts for the swerve only this far (m) behind. */
export const SWERVE_BEHIND = 25;
/** Room (m) a swerve has, off the lane's line, to the left (into the oncoming lane) and to the right (the parking lane's cars). */
export const SWERVE_LEFT = 3.2;
export const SWERVE_RIGHT = 1;
/** The lane stays this much (m) more than `LINE_W` clear of the chaser's, as `RaceBrain` keeps it. */
export const CHASER_MARGIN = 0.9;

/** A person on the route ahead stops a car: she is in its way within this far (m) of a route point (the car's half width, hers and a margin), and it stops this far (m) short of her, its centre to her. */
export const PERSON_REACH = 2;
export const PERSON_GAP = 4.5;
/** On a call a driver slows for whoever walks across the road and will be in its way as it gets there, at the pace it has or at this one (m/s) if it is slower. */
export const FORESEES_AT = 4;

/** Out of a car they can stay in no longer, its people get out one after the other, this far apart (s). */
export const NEXT_OUT_SECONDS = 0.7;

/** Calls for the ambulance that wait their turn while it is out: the next goes when it has left; a call past this many is dropped. */
export const AMBULANCE_QUEUE = 4;
