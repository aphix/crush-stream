import { PARTS } from "./ragdoll-body.ts";

/** What he does off the ground. */
export const LEAP = { fall: 0, jump: 1, vault: 2, climb: 3 } as const;
/** How a frame of it ended: it goes on, he has the ground under his feet, or he comes down as a ragdoll. */
export const LEAP_END = { none: 0, landed: 1, felled: 2 } as const;
/** What his hands are free to do: neither carries him, one, both. */
export const HANDS = { full: 0, one: 1, both: 2 } as const;

/** What stands higher than this (m) over his feet he puts his hands on to get over or onto; under it he hops. */
export const HANDS_FROM = 0.62;
/** Faster than this (m/s) he is running. */
export const RUNNING = 2.5;
/** A jump leaves the ground at this speed (m/s): 0.49 m up, a fit person's. */
export const JUMP = 3.1;
/** From a stand he dips this far (m) first. */
export const DIP = 0.13;
/** His feet reach the ground when his torso's centre is this high (m) over it, knees a little bent. */
export const LAND = 1.06;
/** His hips are this far (m) under his torso's centre: floors are looked for from there down. */
export const HIPS = 0.27;
/** Something he stands on or hangs from that moves takes him along up to this speed (m/s); faster, it throws him off. */
export const RIDE_MOST = 3;
/** On his feet his torso's centre is this high (m) over them. */
export const STANDING = PARTS[0].c[1];
