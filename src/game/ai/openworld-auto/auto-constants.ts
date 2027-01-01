import type { ActivityName } from "../civilians/civilian-activity.ts";
import type { EVENT_KIND, PURPOSE } from "../civilians/civilian-constants.ts";
import type { MOODS } from "../civilians/resident-spine.ts";

/** The owner's ask: a subject is held 5 to 10 seconds. One still worth watching goes on being watched (`STORY_INTEREST`), and a dull one gives way sooner to something that begins (`DULL_HOLD_SECONDS`). */
export const HOLD_MIN_SECONDS = 5;
export const HOLD_MAX_SECONDS = 10;
/** A subject under `DULL_INTEREST` (0-1) is held at least this long (s) when something hot begins: a flash of him would be a mistake, more a scene missed. */
export const DULL_HOLD_SECONDS = 1.5;
export const DULL_INTEREST = 0.5;
/** A subject at least this interesting (0-1) stays on screen past its hold while nothing beats it; it counts for less the longer it is held, for nothing after `STORY_SECONDS`. */
export const STORY_INTEREST = 0.55;
export const STORY_SECONDS = 45;
/** The player turned the view round a subject he did not pick (a drag): Auto does not cut away from it until this long (s) after the last of that. One he picked (Q/E, a name) stays for good. */
export const MANUAL_HOLD_SECONDS = 30;
/** The order Q/E walks (the subjects by distance from where the walk began) is kept this long (s) between presses: a press after more asks the world again. */
export const RING_STALE_SECONDS = 6;
/** How often the held shot is asked whether something hotter is going on (s): a scan of the crowd is a few hundred reads. */
export const SCAN_SECONDS = 0.5;
/** Something this interesting (0-1) may cut a shot short once it has held `HOLD_MIN_SECONDS`, if it beats what is on screen by `INTERRUPT_MARGIN`. */
export const INTERRUPT_INTEREST = 0.7;
export const INTERRUPT_MARGIN = 0.15;
/** Under this interest (0-1) nothing is worth a cut. */
export const MIN_INTEREST = 0.05;
/** A subject who does what one of the last `RECENT_THEMES` shown did (walks, talks, drives) counts this share of its interest, so the view varies on a quiet morning too. */
export const SAME_THEME_FACTOR = 0.6;
export const RECENT_THEMES = 3;
/** A subject among the last `RECENT_SUBJECTS` cuts' counts this share of its interest. The one on screen and the one before it are never picked. */
export const RECENT_FACTOR = 0.5;
export const RECENT_SUBJECTS = 6;
/** The most a seeded nudge moves a subject's score, so equal events do not always go to the same one. */
export const TIE_JITTER = 0.02;

/** Interest (0-1) of what a civilian is doing: a brawl and an arrest are the most to watch, a stroll the least; a driver getting out of a parked car, a witness on the phone, a mourner and a drunk with a bin on his head are scenes of their own. Somebody led off in handcuffs is the end of one: the arrest itself is over in seconds, the wait for the car is not. */
export const ACTIVITY_INTEREST = {
  none: 0.1, idle: 0.1, talk: 0.28, buy: 0.2, door: 0.15, sitDown: 0.18, sit: 0.14, standUp: 0.18, bump: 0.5, swing: 1, block: 0.95, hit: 1, sitSteps: 0.22, cuffing: 0.95, cuffed: 0.5, arresting: 0.95, escorting: 0.5,
  throwBall: 0.5, catchBall: 0.5, awaitBall: 0.35, scold: 0.7, hangHead: 0.55,
  carIn: 0.35, carOut: 0.4, phoneCall: 0.75, kneel: 0.8, recoil: 0.6, carInLed: 0.9, carOutLed: 0.6, asleep: 0.05, mourn: 0.65, leadChild: 0.3, ledByHand: 0.3, pushPram: 0.3, pickUp: 0.25, tossLitter: 0.25, stagger: 0.5,
  dance: 0.6, cheers: 0.5, sweep: 0.25, sing: 0.65, howl: 0.75, hugPost: 0.7, wearBin: 0.8, handsUp: 0.95, climb: 0.45, feedDog: 0.4, leadDog: 0.3, handsInPockets: 0.1, stretch: 0.15, checkWatch: 0.15, shiver: 0.2, wipeSweat: 0.15, sway: 0.45, paint: 0.35, tackle: 1, drag: 0.85, mend: 0.4, hop: 0.95, vault: 0.95, brush: 0.12, teeOff: 0.7, watch: 0.05, play: 0.05, mix: 0.55, grill: 0.45, haulDog: 0.75,
} as const satisfies Readonly<Record<ActivityName, number>>;
/** Interest (0-1) of what somebody has set out for, from `PLOT_LEAD_SECONDS` before she is there until she leaves: the camera is with her as it begins. Every other walk is worth its walker. */
export const PURPOSE_INTEREST: Partial<Readonly<Record<keyof typeof PURPOSE, number>>> = {
  shoplift: 0.7, mug: 0.75, breakIn: 0.75, fight: 0.95, argue: 0.65, partFight: 0.8, stormOut: 0.6, callAmbulance: 0.75, funeral: 0.6, race: 0.7, biscuitSteals: 0.5, kowalskiBroom: 0.55, tabbyPlay: 0.35, dogChase: 0.6, salPigeons: 0.4, artShow: 0.3, askChange: 0.3, seekStray: 0.35, mechanicOut: 0.35,
};
export const PLOT_LEAD_SECONDS = 6;
/** Something new in somebody's life (a baby, a wedding, a job lost, a mugging) is this much to watch (0-1) for this long (s) after it. */
export const NEWS_INTEREST = 0.55;
export const NEWS_SECONDS = 20;
/** Interest (0-1) of the ambulance by `AMBULANCE` state: idle (none out), on its way, loading at the scene, driving off. */
export const AMBULANCE_INTEREST = [0, 0.85, 0.9, 0.45] as const;
/** Interest (0-1) of a mood: fear, anger and pain over a quiet day, but a worried walker is a walker still. */
export const MOOD_INTEREST = { fine: 0.05, happy: 0.12, proud: 0.12, sad: 0.16, busy: 0.06, exhausted: 0.1, hurt: 0.25, afraid: 0.25, hungry: 0.08, lonely: 0.12, restless: 0.1, angry: 0.25, annoyed: 0.15, worried: 0.15 } as const satisfies Readonly<Record<keyof typeof MOODS, number>>;
/**
 * Interest (0-1) a host event gives its subject while it is in progress, and how long (s) that is. A kind that is not here names nobody to follow: a street node (a danger; its witnesses' flinch
 * carries it), a car or a player (`footChase`), the other party of the entry before it, or nothing one can see. An ambulance call names the one lying in the street.
 */
export const EVENT_WATCH: Partial<Readonly<Record<keyof typeof EVENT_KIND, readonly [interest: number, seconds: number]>>> = {
  knock: [0.95, 12], wreck: [0.8, 12], crime: [0.9, 10], bust: [0.95, 12], push: [0.55, 6], fight: [1, 12], jaywalk: [0.4, 8], copDown: [0.9, 10], ambulance: [0.9, 20], arrestRide: [0.9, 10], arrestAlight: [0.6, 8], sentHome: [0.6, 8],
  outOfCar: [1, 14], ran: [0.95, 25], gotAway: [0.6, 8], resisted: [1, 12], brokeOut: [1, 25], getaway: [1, 25], carStolen: [1, 14], fell: [0.95, 14],
};
/** An event is at its height for this share of its time and falls to nothing over the rest: what is still going on is not left half way. */
export const EVENT_HEIGHT = 0.5;
/** A wanted resident at a run, one who lies low, and a criminal not yet wanted (0-1). */
export const CHASED_INTEREST = 0.95;
export const WANTED_INTEREST = 0.6;
export const CRIMINAL_INTEREST = 0.25;
/** Somebody who lies in the street (0-1). */
export const DOWN_INTEREST = 0.6;
/** A foot cop at a run is in pursuit; at a walk he is on his beat (0-1), and the speed (m/s) between. */
export const COP_PURSUIT_INTEREST = 0.8;
export const COP_PATROL_INTEREST = 0.18;
export const COP_RUN_SPEED = 3;
/** Somebody who got away from the police in a car, with them behind her: nothing in town beats it. */
export const GETAWAY_INTEREST = 1;
/** A patrol car with its siren lit, which can go on for minutes (whom it is after is the story); a car on a trip at a crawl and at speed (0-1), and the speed (m/s) that adds the most. */
export const SIREN_INTEREST = 0.5;
export const DRIVER_BASE_INTEREST = 0.12;
export const DRIVER_SPEED_INTEREST = 0.16;
export const DRIVER_FULL_SPEED = 20;
/** A car under this speed (m/s) is parked or stopped at a light: not worth following. */
export const DRIVER_STOPPED_SPEED = 0.5;
/** Somebody nowhere to be seen in the room they are in is passed over for this long (s), and this many of them are remembered. */
export const PASS_SECONDS = 20;
export const PASSED_SUBJECTS = 16;
/** Where the camera stands round a person or an animal (m), aimed at the chest: behind, and over the feet. */
export const PERSON_SHOT = { back: 3.6, height: 1.9 } as const;
/** Where it stands round somebody who lies in the street, or gets up from it: over his torso, wherever that is. */
export const LYING_SHOT = { back: 3.6, height: 1.35, aimUp: 0.15 } as const;
/** Where it stands round a spot, the front of a wrecked building or where someone was knocked down (m). */
export const SPOT_SHOT = { back: 12, height: 3.2, aimUp: 2.5 } as const;
