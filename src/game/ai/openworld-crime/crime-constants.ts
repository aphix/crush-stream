import { ACTIVITY_SECONDS } from "../civilians/civilian-activity.ts";
import { DECISION_HZ, JAYWALK_STOP_TICKS } from "../civilians/civilian-constants.ts";
import { POLICE_HASH } from "../civilians/civilian-crowd-constants.ts";

/** The chase runs on a fixed grid of crowd time, so every peer that steps it makes the same moves whatever its frame rate. */
export const CRIME_HZ = 10;
export const CRIME_STEP_SECONDS = 1 / CRIME_HZ;
/** A crowd time a hair under a grid line (float rounding of the sim's sum) still counts as on it. */
export const GRID_EPSILON = 1e-6;
/** One `step` call catches up at most this many grid steps: a client whose clock jumped far ahead skips the rest. */
export const MAX_STEPS_PER_CALL = 20;
/** The society's offence rows are read every this many grid steps (twice a second). */
export const POLL_EVERY_STEPS = 5;

/** Foot cops that patrol, the one more that steps out of a patrol car, cases open at once and the foot cops one case calls. */
export const PATROL_COPS = 3;
export const CAR_COP = PATROL_COPS;
export const FOOT_COP_COUNT = PATROL_COPS + 1;
export const RESIDENT_CASES = 4;
/** One more is kept for a player on foot: with every case a resident's, nobody could get out of a police car after him. */
export const MAX_CASES = RESIDENT_CASES + 1;
export const FOOT_COPS_PER_CASE = 2;
/** The last of a case's cop slots is the patrol car's cop. */
export const COPS_PER_CASE = FOOT_COPS_PER_CASE + 1;
/** A crime has one subject, a fight two. */
export const SUBJECTS_PER_CASE = 2;
export const MAX_SUBJECTS = MAX_CASES * SUBJECTS_PER_CASE;
/** Residents kept out of the drawn crowd after a chase, until their next walk begins. */
export const MAX_HELD = 16;
/** Longest walk (graph nodes) a chase plans: a sidewalk lattice of this city is far shorter. */
export const MAX_ROUTE_NODES = 64;

/** A cop a car runs down is off the street this long (s), then back at his beat's start: long enough that the hit reads, short of leaving the beat empty. */
export const COP_DOWN_SECONDS = 20;
/** A cop's knock heard this late (s) or later is history: he goes down, but nobody is thrown. */
export const HEARD_COP_DOWN_LATE_SECONDS = 2;
/** Paces (m/s): a patrolling cop's walk and a cop's sprint after a suspect (hers is `runPaceOf`). */
export const COP_PATROL_SPEED = 1.4;
export const COP_RUN_SPEED = 4.8;

/** A cop sees a suspect within this many metres in a straight line and a runner at a red light within `RED_LIGHT_SIGHT`: the sidewalks' sight lines are short, and the city's walls hold the rest. */
export const COP_SIGHT = 40;
export const RED_LIGHT_SIGHT = 60;
/** A cop who sees a wreck on his beat is on the phone for the tow truck this long (s), walking on. */
export const COP_PHONE_SECONDS = 5;
/** The player on foot is held by a cop within this many metres of him while he moves slower than this (m/s): standing, or creeping: the bust hold of a car held slow beside a chasing cop, on foot. */
export const FOOT_HOLD_REACH = 3;
export const FOOT_HOLD_SPEED = 1;
/** Nobody is held by a cop whose feet are farther than this (m) over or under his own: more than a stoop, less than any landing. */
export const HOLD_HEIGHT = 1.5;
/** A chase or arrest of a player the host told of this long (s) or more after it happened is history: a peer joining late opens none of it. */
export const HEARD_FOOT_LATE_SECONDS = 45;
/** The player on foot faces the way he last moved at over this speed (m/s); standing still he keeps his last facing. */
export const FACING_SPEED = 0.3;
/** A person's eyes stand this high (m) over the ground: a sight line between two people runs at this height, over railings and parked cars, not through a building. */
export const EYE_HEIGHT = 1.6;
/** A walker within this many metres of a zebra crossing's line, and between these shares of its length (off both kerbs), is out on it. */
export const CROSSING_HALF_WIDTH = 1.5;
export const CROSSING_KERB_SHARE = 0.15;
/** A walker heading within acos of this of a crossing's line walks along it. */
export const CROSSING_ALIGNMENT = 0.7;
/** A cop stops chasing a jaywalker after this long (s): they have walked on and it was only a light. */
export const JAYWALK_GIVE_UP_SECONDS = 30;
/** She stands with him for the word or the fine this long (s): a second less than the society holds her walk there, so she goes on from that very spot. */
export const JAYWALK_STOP_SECONDS = JAYWALK_STOP_TICKS / DECISION_HZ - 1;
/** Whoever a cop has just seen crossing against the light is not stopped for it again for this long (s). */
export const JAYWALK_AGAIN_SECONDS = 60;
/** A cop calls out to a suspect this near (m), and cops within `NEAR_COPS_REACH` m of her count as standing there. */
export const HAIL_REACH = 12;
export const NEAR_COPS_REACH = 20;
/** She bolts: the cops about her stand startled this long (s), which is her head start. */
export const STARTLED_SECONDS = 1;
/** He stands this far (m) off one who talks back or fights; the talk lasts this long (s), the struggle this long (six blows). */
export const FACE_GAP = 1.1;
export const TALK_SECONDS = 6;
export const STRUGGLE_SECONDS = 3.6;
/** One who gave up and has had no cop about her this long (s) runs after all. */
export const LONE_SECONDS = 4;
/** One who fell over drunk as she ran and lies there this long (s) with no cop come has crept off. */
export const FALLEN_SECONDS = 20;
/** A cop this close (m) lays hands on a suspect: an arm's reach plus a shoulder's width. */
export const BUST_REACH = 1.6;
/** He stands this far (m) off whoever he comes for, inside that reach. */
export const STAND_OFF = 1.4;
/** Seconds the cuffs take (the cuffing clip's length, so the grip and the clip are one number); the arrest is raised when she is let out of the cop's hands: at the cuffs on a map with no police station, else at the station. */
export const GRIP_SECONDS = ACTIVITY_SECONDS.cuffing;
/** A cuffed suspect is led away at this walk (m/s) for at most this long (s), to the case's patrol car or this far along the street, and is gone from it within this many metres of where the cop leads her. */
export const ESCORT_SPEED = 1.2;
export const ESCORT_SECONDS = 6;
export const ESCORT_AHEAD_DISTANCE = 12;
export const ESCORT_ARRIVE = 2;
/** Led along the street, she is walked to a corner at least this far (m) from where she was cuffed, so the walk away is seen. */
export const ESCORT_MIN_DISTANCE = 6;
/** With a police station: the car there, she is led to it for at most this long (s), which is the way to the crossing and back when it stands across the street, then walked to the station's door; a walk that has not come to the door in this long (s) ends there anyway: the city's longest, 550 m corner to corner, takes 460 s. */
export const CAR_BOARD_SECONDS = 130;
export const STATION_ESCORT_SECONDS = 600;
/** A player is walked in only from within `RIDE_FROM` m, and for at most this long (s): a way round some blocks at `ESCORT_SPEED`. */
export const PLAYER_WALKED_SECONDS = 180;
/** A player's ride that has not ended so long (s) after `CONVEY_GIVE_UP_SECONDS` does not end by itself. */
export const RIDE_SLACK_SECONDS = 20;
/** Cuffed farther than this (m, straight) from the station's door she rides: about a block and a half, a hundred seconds at the escort's walk. Nearer, they walk. */
export const RIDE_FROM = 120;
/** The two wait for a car called to them this long (s): most come within a minute, one that has to go round some blocks and find a space in two. */
export const CAR_COME_SECONDS = 130;
/** A police car standing this near (m) to where he cuffed her stays put and she is led to it; one farther is called to the kerb nearest them; a cop and his suspect within `BOARD_REACH` m of the car's driver's door get in. */
export const HOME_CAR_NEAR = 30;
export const BOARD_REACH = 0.3;
/** A cop this far (m) or less from a car's door, or from the way round the car to it, leaves the sidewalk's nodes and walks straight there. */
export const DOOR_APPROACH = 10;
/** Come to a stand at the sidewalk's last node, he does so from this far (m): some kerb spaces are farther from it than that. Farther from the start would have him cross the street through the cars parked over it. */
export const LAST_NODE_APPROACH = 20;
/** A home car that could not be leased (the pool has none) is tried again after this long (s). */
export const HOME_RETRY_SECONDS = 10;
/** While her cop opens the car's door or shuts it she stands this far (m) to the car's rear of the door spot, on the side he leads her at. */
export const BESIDE_COP = 0.8;
/** Slower than this (m/s) a patrol car stands: people get in and out. */
export const CAR_STANDING_SPEED = 0.5;
/** A patrol car with a suspect aboard that has not come to the station in this long (s) stops where it can and lets them out there. */
export const CONVEY_GIVE_UP_SECONDS = 90;
/** A police car with somebody arrested in it has crashed when its velocity jumps by this much (m/s) within two law steps: on its brakes in a bend it changes by 2.5 at most. A harder blow hurts its cop. */
export const HARD_BLOW = 4.5;
export const HURT_BLOW = 9;
/** It is a wreck, for whoever sits in it, once it has stood this long (s) with such a blow this fresh (s): a red light or a queue has none. */
export const WRECK_STANDS_SECONDS = 2.5;
export const BLOW_FRESH_SECONDS = 10;
/** Its cop is out of it so long (s) after that, dazed or hurt, and so much later (s) round at the far back door. One who climbs out at once needs this long (s). */
export const COP_DAZED_SECONDS = 4;
export const COP_HURT_SECONDS = 20;
export const ROUND_THE_WRECK_SECONDS = 2;
export const CLIMB_OUT_SECONDS = 1.5;
/** One who broke out runs home while no cop stands within this (m) of the door. */
export const HOME_CLEAR = 15;

/** A cop this close (m) to a fight shouts at it, and the fighters have this many seconds to stop; what each does then is his own will (`willOf`). */
export const FIGHT_WARN_REACH = 6;
export const WARN_SECONDS = 2;

/** A flight is planned round the cops: a node within this many metres of one is feared (linearly less to nothing at the edge), at the path finder's weight. */
export const DANGER_RADIUS = 30;
export const DANGER_WEIGHT = 1;
/** Cops replan their run every this many grid steps (staggered by cop), a fleeing suspect theirs. */
export const COP_REPLAN_STEPS = 5;
export const FLEE_REPLAN_STEPS = 10;
/** A suspect at their hiding place's door (m) is inside; a cop this close (m) to it searches the alley. */
export const HIDE_ARRIVE = 1;
export const HIDE_SEARCH_REACH = 3;
/** A runner nobody has had in sight for this long (s) may slip indoors; the cops run for where they last saw her once that is `TRAIL_SECONDS` ago. */
export const UNSEEN_SECONDS = 2;
export const TRAIL_SECONDS = 4;
/** The society hears that somebody ran a few seconds late (`EVENT_LEAD_TICKS`): the law does not take her for a free woman before this long (s). */
export const RAN_HEARD_SECONDS = 9;
/** A cop at the door finds the hider with this chance (one seeded draw per case); the search is given up after `SEARCH_SECONDS` of hiding, any flight after `FLEE_GIVE_UP_SECONDS`. */
export const FIND_CHANCE = 0.6;
export const SEARCH_SECONDS = 25;
export const FLEE_GIVE_UP_SECONDS = 150;
/** Seen at her own door, a runner goes through a house that has a back door: she is inside for so long (s: longer than `TRAIL_SECONDS`, so the cops make for the front door), and comes out only while no cop stands within this (m) of the back steps. A cop at the front door is 15 m from them, the house between: he must not count. */
export const SLIP_SECONDS = 5;
export const BACK_CLEAR = 12;
/** A hiding place must be this much (m) nearer the suspect than the nearest cop to be run for; else the flight takes the farthest street corner from the cops. */
export const HIDE_LEAD = 5;
/** The farthest-corner choice caps a cop gap at this many metres and charges this share of a metre of lead per metre run. */
export const FLEE_GAP_CAP = 200;
export const FLEE_TRAVEL_WEIGHT = 0.5;

/** Patrol cars a case or a chase calls at most; one that comes to a scene stops `CAR_ARRIVE_DISTANCE` m from it and its cop steps out, and gives up after `SCENE_GIVE_UP_SECONDS`; one on a chase drops out when the runner is `CAR_LOST_DISTANCE` m off for `CAR_LOST_SECONDS`. */
export const MAX_PATROL_CARS = 2;
/** Each foot cop has a patrol car of his own, parked at the kerb nearest his beat's start: the cars after the ones a case calls. */
export const HOME_CARS = PATROL_COPS;
export const PATROL_SLOTS = MAX_PATROL_CARS + HOME_CARS;
export const CAR_ARRIVE_DISTANCE = 14;
/** A patrol car kept off the scene by the people round it has come when it is this near (m). */
export const CROWD_ARRIVE_DISTANCE = 35;
export const SCENE_GIVE_UP_SECONDS = 60;
/** A police car that has driven itself lines up with the street from this far (m) from the scene, so that it ends along the kerb as everybody's does. */
export const PARK_DISTANCE = 45;
/** It lines up at this pace (m/s), looking this far (m) down the lane, for at most this long (s); the traffic takes it only with this much lane (m) left before its space (its `REJOIN_LEAD` and `PARK_SWING`), or it would go round the block. */
export const LINE_UP_SPEED = 8;
export const LINE_UP_LEAD = 7;
export const LINE_UP_SECONDS = 12;
export const LINE_UP_RUN = 16;
/** One that would come to stand farther than this (m) past the scene drives nearer first, up to `LINE_UP_NOW` m from it: another street, or the other side of this one, may do better. */
export const LINE_UP_PAST = 12;
export const LINE_UP_NOW = 20;
/** A cop gets out of a car slower than this (m/s); one after somebody who has left his car, or was thrown out of it, has so long (s) to come up to it and stop. */
export const STEP_OUT_SPEED = 3;
/** The cop of a police car that stands this near (m) somebody they chase on foot gets out after him, unless he runs faster than this (m/s): then the car is the quicker. */
export const LET_OUT_NEAR = 15;
/** A police car no faster than this (m/s, a walk) does not knock a cop on foot down: he gets out right beside one, and others roll up round him. */
export const ROLLS_UP = 2;
export const LET_OUT_PACE = 2.5;
export const STEP_OUT_SECONDS = 12;
/** A car taken from somebody is looked for this long (s); its owner has told the police of it after so long (s), and then they have so long (s) to get it in sight. */
export const STOLEN_SECONDS = 180;
export const STOLEN_TOLD_SECONDS = 20;
export const STOLEN_SEARCH_SECONDS = 15;
/** The police in a car see the one they chase this far (m) past nothing solid. */
export const CAR_SIGHT = 90;
/** No resident at the wheel is chased longer than this (s). */
export const DRIVER_CHASE_SECONDS = 180;
/** A police car standing free within this many metres joins a hunt from where it stands; else one comes from the pool; else one standing within the second. */
export const ENLIST_NEAR = 150;
export const ENLIST_FAR = 240;
export const CAR_LOST_DISTANCE = 220;
export const CAR_LOST_SECONDS = 10;
/** A patrol car aims this many seconds ahead of the car it chases (at most). */
export const CAR_LEAD_SECONDS = 2;
/** A cop car comes to a stop `CAR_STOP_GAP` m short of what it drives at, braking at `CAR_STOP_DECEL` (m/s2). */
export const CAR_STOP_GAP = 8;
export const CAR_STOP_DECEL = 6;
/** The headings (rad) a patrol car tries off the straight one when a solid is in its way, in turn to either side, and the metres of clear run a radian of bend costs: the hunters' own. */
export const AVOID_TURNS = [0.3, 0.6, 0.9, 1.25, 1.6, 2.2, Math.PI] as const;
export const AVOID_TURN_COST = 6;
/** A patrol car starts from a kerb space about this far (m) from the scene: out of sight of most of a play area 409 m across. */
export const PATROL_START_DISTANCE = 110;
/** A car that runs this many civilians down within `HEAT_SECONDS` has a patrol car sent after it. */
export const HEAT_KNOCKS = 3;
export const HEAT_SECONDS = 60;
/** Cars the heat counts: the engine's list is no longer than this. */
export const HEAT_CARS = 32;
/** This share of patrol runs is a hothead's (seeded per run from the host's seed): he drives straight at the scene at full speed round only what he sees in time, so a cop wrecking himself on a tree stays possible and funny, just not every time. Every other run takes the streets. */
export const HOTHEAD_RUN_SHARE = 0.2;
/** A careful patrol car closes on a car it chases at no more than this (m/s, about 32 km/h, a city street's pace it can steer round the street's furniture at) once within `CLOSE_PURSUIT_DISTANCE` m. */
export const CAREFUL_PURSUIT_SPEED = 9;
export const CLOSE_PURSUIT_DISTANCE = 30;
/** A careful chase hands the wheel back to the traffic's trip once the offender is this far (m) off again, so it does not flip at the close-in edge. */
export const CHASE_RESUME_DISTANCE = 45;
/** A chase's street trip is re-aimed this often (s), at the kerb space nearest where the offender will be this many seconds on. */
export const REDIRECT_SECONDS = 2;
export const CHASE_LEAD_SECONDS = 2;
/** The patrol driver brakes for any car this far ahead (m) within this half-width (m) of its line (two car half-widths and a margin), to stop this far (m) behind it: the traffic's `FOLLOW_GAP` less a car's length. */
export const CAR_AVOID_LOOK = 25;
export const CAR_AVOID_SWATH = 2.2;
export const CAR_AVOID_GAP = 5;
/** The patrol driver plans its stop behind a car with this deceleration (m/s2): the traffic's own comfortable stop (`STOP_BRAKE`), which the brake's ramp reaches without overshooting the gap. */
export const CAR_AVOID_DECEL = 3.2;
/** A police driver sees people this long (s) before he has to brake for them: the pedal's ramp and the car's own pace meanwhile. */
export const BRAKE_SECONDS = 0.6;
/** Wanting to stand still under this speed (m/s), the patrol car holds the brake: the race brake's latch does not bite within about 1.5 m/s of its target, so a car would coast on. */
export const HOLD_BRAKE_SPEED = 2.5;
/** A patrol car's siren makes a traffic car it is within this many metres of pull over, and stop. */
export const YIELD_DISTANCE = 35;
/** A busted driver's car stays stopped this long (s) before the traffic has it back. */
export const IMPOUND_SECONDS = 10;
/** A patrol car whose case is over waits this long (s), sirens off, before it is let go. */
export const CAR_LINGER_SECONDS = 8;

/** Seeded draw streams: one per kind of choice, so adding one never moves another. */
export const CRIME_STREAM = { patrolStart: 1, patrolTurn: 2, find: 4, hothead: 6, patrolPause: 7, fleeCorner: 8, will: 9, beatsCop: 10, fall: 11, breaksOut: 12, getaway: 13 } as const;
/** A draw's hash input: the seed's low bits, the stream and the index scaled apart so no two choices share an input. */
export const DRAW_SEED_MASK = 0xffff;
export const DRAW_SEED_SCALE = 0.01;
export const DRAW_STREAM_SCALE = 17;
export const DRAW_INDEX_SCALE = 0.61;

/** The look word of a foot cop: the who-hash the drawing dresses as police. */
export const COP_LOOK = POLICE_HASH;
/** Within this many metres of its aim a cop leaves the sidewalk graph and closes in straight. */
export const STRAIGHT_APPROACH = 6;
/** A patrolling cop walks a beat: between sidewalk corners this far apart (m, in a straight line, so the walk is a block or two), then stands this long (s, a seeded draw) looking about. He has a destination of the last few corners he was at ruled out, so he does not loop. */
export const PATROL_LEG_MIN = 40;
export const PATROL_LEG_MAX = 120;
export const PATROL_PAUSE_SECONDS = 3;
export const PATROL_PAUSE_SPAN = 4;
export const PATROL_RECENT = 6;
/** Corners drawn for one leg before the farthest of them is taken. */
export const PATROL_TRIES = 24;
/** A fleeing suspect keeps the corner they run for while the nearest cop is at least this far (m) from it; a new corner is at least this far (m) from where they stand. */
export const FLEE_KEEP_GAP = 15;
/** A suspect is at the corner they run for within this many metres (a door's reach: the walk graph's accessibility floor). */
export const FLEE_REACHED = 3;
export const FLEE_MIN_LEG = 30;
/** A cop this close (m) to its patrol car gets back in. */
export const CAR_COP_BACK_REACH = 2;
/** A flight with no hiding place to run for goes to the street corner farthest from the cops within this many metres. */
export const FLEE_REACH = 80;
