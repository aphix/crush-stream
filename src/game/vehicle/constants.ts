import { MAT, type MaterialId } from "../kernel/material-ids.ts";

/** The two lids' part names (`DetachPart.name`): what the breakage, the skinning and a player's colour picks call them. */
export const LID = { hood: "hood", trunk: "trunk" } as const;
/** The names a car's meshes carry in the scene graph (`Object3D.name`) and its parts carry in `DetachPart.name`: found by name from the cage, the ragdoll, the suspension and the class lift. */
export const LIGHT_BAR = "lightBar";
/** What the name of every mesh of a city vehicle's body (the bus's, the ambulance's: `ServiceShells`) begins with. */
export const SERVICE_BODY = "service-";
export const CLASS_LIFT = "classLift";
export const CLASS_HUBS = "classHubs";
export const INTERIOR_MESH = "interior";
/**
 * The body geometry's per-vertex paint attribute: 0 paint, 1 primer (a torn panel's vertices), `INNER_PANEL` an unpainted inner
 * panel, `BLACKOUT` a blacked-out panel, `CABIN_TRIM` a cabin surface.
 */
export const PRIMER_ATTRIBUTE = "primer";
/**
 * Per body vertex, how far a loose or torn panel holds its `PRIMER_ATTRIBUTE` over its rest tone (`setPrimer`); 0 elsewhere. The paint takes it back
 * in a triangle that is not dark at every corner (`withPrimer`): blended, one dark corner blackened up to 85 % of the triangle beside the panel.
 * A torn bumper's bare metal (`setBare`) keeps the blend: its vertices follow no shut line, and cut at whole triangles its edge is a zigzag.
 */
export const RAISED_ATTRIBUTE = "primerRaised";
/** `PRIMER_ATTRIBUTE` of the bay trough's walls and floor: dark bare steel (`bare-metal.ts` darkens past 1). */
export const INNER_PANEL = 2;
/** The interpolated primer from which a triangle's fragment is taken as dark at every corner (`INNER_PANEL` at each): short of it by a corner of paint's share. */
export const WHOLLY_DARK = [0.93 * INNER_PANEL, 0.97 * INNER_PANEL] as const;
/** `PRIMER_ATTRIBUTE` of a wheel well (its liner, ceiling and the lip's return): flat near-black, so the arch reads over a dark well. */
export const WELL_PANEL = 3;
/**
 * `PRIMER_ATTRIBUTE` of a blacked-out panel (pillars, sail, cowl, roof rails): gloss black under the paint's clear coat
 * (`car-materials.ts`), as the references draw them. Below 0, so bare steel (`bare-metal.ts`, from 0.3 up) never reads it.
 */
export const BLACKOUT = -1;
/** A rear deck's 12 mm kick (m) over its own line: the closed deck's crown over the belt, and a boot lid's lip at its free edge. */
export const DECK_RISE = 0.012;
/**
 * `PRIMER_ATTRIBUTE` of a cabin surface the glass shows (the headliner, the cabin tub's floor and walls, the cowl and rear bulkhead
 * walls, a door's inner face): matte dark trim with no clear coat (`car-materials.ts`), as the references' cabins read through the glass.
 */
export const CABIN_TRIM = -2;
/** `PRIMER_ATTRIBUTE` of the roof lining: the cabin's matte trim in a pale cloth of its own, past `CABIN_TRIM` so whatever leaves the cabin alone leaves the lining alone. */
export const HEADLINER = -3;
/** `PRIMER_ATTRIBUTE` of a matte blacked-out part (`blackout` "matte"): the gloss black at black plastic's roughness, its clear coat off (`car-materials.ts`). */
export const MATTE_BLACKOUT = -1.25;
/** The material id each `PRIMER_ATTRIBUTE` value draws as (0 paint, 1 a torn panel's bare steel): `withPrimer` tags the paint material with it. */
export const PRIMER_MATERIAL: readonly (readonly [code: number, id: MaterialId])[] = [
  [0, MAT.CAR_PAINT],
  [1, MAT.CAR_BARE_STEEL],
  [INNER_PANEL, MAT.CAR_INNER_PANEL],
  [WELL_PANEL, MAT.CAR_WELL_LINER],
  [BLACKOUT, MAT.CAR_GLOSS_BLACK],
  [MATTE_BLACKOUT, MAT.CAR_MATTE_BLACKOUT],
  [CABIN_TRIM, MAT.CAR_CABIN_TRIM],
  [HEADLINER, MAT.CAR_HEADLINER],
];
/** A bumper's per-vertex trim attribute: 0 the bumper's own trim, else the `FITTING_TONE` of what is drawn in its one mesh: exhaust tips and tow hitch in black and chrome, its lamps in the rest. */
export const FITTING_ATTRIBUTE = "fitting";
export const FITTING_TONE = { black: 1, chrome: 2, red: 3, amber: 4, clear: 5, dark: 6, cavity: 7 } as const;
/** A fragment whose interpolated `FITTING_ATTRIBUTE` is over this draws as a fitting (`withFittings`), not the trim: no scratch shows there. */
export const FITTED_OVER = FITTING_TONE.black - 0.5;
/**
 * A glass pane's per-vertex tone, a vec2 (`glassMaterial`'s hook reads it; a mesh without it reads 0, 0: clear glass): x 1 on black frit,
 * y 1 on a privacy pane (darker, its opacity floored), `MATTE_PRIVACY` on a matte one (rougher too).
 */
export const GLASS_ATTRIBUTE = "glassTone";
/** `GLASS_ATTRIBUTE` y of a matte privacy pane (`privacyGlass` "matte"): over 1, so the privacy shade reads it as 1. */
export const MATTE_PRIVACY = 2;
/** The one-sided sheets of a car that can be looked at from inside (`CarParts.openInside`): its front bumper's cover, its rear one's, its grille's backing. */
export const CAR_INSIDES = 3;
export const BUMPER_F = "bumperF";
export const BUMPER_R = "bumperR";
/** The name of a car's head or tail lamp seat (`Object3D.name`): `addLamps` names it, the distance cut finds it. */
export const LAMP_SEAT = "lampSeat";
/** The name of the six small part seats (`Object3D.name`): `CarDetail`'s mid cut finds them. */
export const SMALL_PART_SEAT = "partSeat";
/** The name of a lifted truck's ladder frame and axle seats: no distance cut takes them, so the underframe draws whenever the car does (a far monster's body floated over its wheels without it). */
export const UNDERBODY_SEAT = "underbodySeat";
/** The paint of a throwaway car (warm-up, a layout read): mid grey body, dark grey accent. */
export const STOCK_PAINT = { body: 0x808080, accent: 0x404040 };

/** The driver's side as a car-local x sign: +1, the car's left (an American car; nose +z, up +y). The pane and door names' L is -x, so doorR is his window. */
export const DRIVER_SIDE = 1;
/** A car whose body's up·world-up (`upY`) is below this is on its roof or side; and the facing (the contact normal against the body's up) at which a tyre's drive fades to nothing (`standingBite`). */
export const FLIPPED_UP_Y = 0.35;
/** The facing (cos 65°) from which a tyre's drive is whole (`standingBite`). A pick, no source: a narrow band above the flip line (a car tipping over crosses it in a few frames). A tyre on a car's hood reads facings of 0.63 and over, and the corkscrew's floor, the steepest the game has, 0.955. */
export const BITE_FULL_FACING = 0.42;
/** The share of its lateral grip (grip / v, rad/s) the tyres hold a car's yaw rate to while it grips (`applyDrive`). */
export const GRIP_YAW_CAP = 1.05;
/** No slide starts below this forward speed (m/s): `applyDrive`'s slide and the input layer's brake-tap drift request. */
export const SLIDE_SPEED = 6;
