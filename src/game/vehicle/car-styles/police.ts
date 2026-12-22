import type { BodyStyle } from "../car-variants.ts";
import { SEDAN, SEDAN_MIRROR } from "./sedan.ts";
import { POLICE_DETAILS } from "./sedan-details.ts";

/** Black body and trim, white doors: the cop's two-tone; `present/cop-livery.ts` paints the white roof, pillars and door lettering in it. */
export const COP_LIVERY = { body: 0x0c0d0f, doors: 0xeef0f2, accent: 0x16171a } as const;

/** Police cruiser's own lamps and bumper lamps, read off its reference isos and side/top crops. */
const POLICE_LAMP_SHAPES = {
  head: {
    loops: [
      {
        points: [
          [0.44, 0.6, 1.975],
          [0.66, 0.6, 1.79],
          [0.66, 0.48, 1.79],
          [0.44, 0.48, 1.975],
        ],
      },
    ],
    // The halogen glow fills the reflector's middle, its chrome rim round it, the hood's edge right over the lamp (front iso).
    lens: "chrome",
    bezel: "chrome",
    cells: [
      {
        loop: {
          points: [
            [0.66, 0.6, 1.79],
            [0.74, 0.58, 1.68],
            [0.74, 0.48, 1.68],
            [0.66, 0.48, 1.79],
          ],
        },
        tone: "amber",
      },
      { loop: { points: [[0.46, 0.585, 1.958], [0.64, 0.585, 1.807], [0.64, 0.495, 1.807], [0.46, 0.495, 1.958]] }, tone: "lit" },
    ],
  },
  tail: {
    loops: [
      {
        points: [
          [0.52, 0.64, -2.07],
          [0.55, 0.74, -2.06],
          [0.59, 0.83, -2.03],
          [0.63, 0.9, -1.99],
          [0.68, 0.935, -1.94],
          [0.72, 0.94, -1.9],
          [0.74, 0.925, -1.87],
          [0.75, 0.88, -1.85],
          [0.755, 0.79, -1.84],
          [0.755, 0.69, -1.84],
          [0.75, 0.65, -1.85],
          [0.73, 0.64, -1.88],
          [0.62, 0.64, -2.0],
        ],
      },
    ],
    // The cruiser's tail lamps are deep red with a lit band and dark ribs (rear iso): a rounded wedge a little taller than wide, its
    // inner edge leaning in to the tail's top corner, wrapping a few cm onto the quarter.
    lens: "red",
    strips: [
      { line: { points: [[0.58, 0.79, -2.04], [0.62, 0.79, -2.0], [0.72, 0.79, -1.9], [0.755, 0.79, -1.845]] }, width: 0.022, tone: "lit" },
      { line: { points: [[0.61, 0.85, -2.01], [0.63, 0.85, -1.99], [0.72, 0.85, -1.9], [0.755, 0.85, -1.845]] }, width: 0.003, tone: "dark" },
      { line: { points: [[0.56, 0.72, -2.05], [0.62, 0.72, -2.0], [0.72, 0.72, -1.9], [0.755, 0.72, -1.845]] }, width: 0.003, tone: "dark" },
    ],
  },
  front: {
    loops: [{ points: [[0.52, 0.25], [0.66, 0.25], [0.66, 0.29], [0.52, 0.29]] }],
    lens: "dark",
    onBody: true,
  },
} as const;

/** The front cover's lower corner ahead of the arch: the fit's hung 7 cm out by itself, holding the long chord back to the arch off the fender. */
const POLICE_FRONT_FOOT = [[7, 8, 0.684, 1.875], [7, 9, 0.672, 1.87]] as const;

/** The sedan as a black-and-white cruiser: livery, roof light bar, push bar and its own grille and lamp details. */
export const POLICE: BodyStyle = {
  ...SEDAN,
  id: "police",
  livery: COP_LIVERY,
  lightBar: true,
  pushBar: true,
  // The cruiser's head lamps are warm halogen reflectors (front iso).
  lamps: { head: [0.55, 0.515], tail: [0.596, 0.745], shapes: POLICE_LAMP_SHAPES, bulb: "halogen" },
  grille: { y: 0.44, size: [0.58, 0.21], kind: "bars", count: 6, badge: 0.025, finish: "black" },
  details: POLICE_DETAILS,
  /** The cruiser's mirrors are black plastic: a body-colour cap would take the white door paint. */
  door: { ...SEDAN.door, mirror: { ...SEDAN_MIRROR, finish: "black" } },
  /** The cruiser's arches wear a black rim in both references, 3 cm past the lip's toe (it shows on the white quarter). */
  arch: { ...SEDAN.arch, lip: { ...SEDAN.arch.lip!, cladding: 0.03 } },
  /**
   * The cruiser's bumpers are black plastic, front and rear (both references). The sedan's seams frame its own lamps; the cop's sit lower,
   * inside its bumper corners, so its bumpers draw no seam of the sedan's, and no diffuser band on the black. Its plate sits on the lid's
   * tail face in its recess (y 0.6-0.745).
   */
  bumpers: {
    front: { ...SEDAN.bumpers.front, trim: "black", top: [[0, 0.45], [0.62, 0.45]], edge: [[1.9, 0.45], [1.7, 0.45], [1.69, 0.32], [1.67, 0.22]], foot: POLICE_FRONT_FOOT },
    rear: { ...SEDAN.bumpers.rear, trim: "black", top: [[0, 0.63], [0.6, 0.63]], edge: [[-1.95, 0.63], [-1.76, 0.63], [-1.7, 0.46], [-1.69, 0.32]], band: undefined, plate: 0.67 },
  },
  /** The cruiser's two small round tips under the black bumper, one each side (rear iso: |x| ~0.5; inboard 0.4 on the sedan body's narrower tail floor). */
  exhaust: { tips: 2, x: 0.4, y: 0.3, size: [0.1, 0.06], shape: "round" },
  /** The cruiser's A-posts take the livery's white. */
  blackout: { ...SEDAN.blackout, a: false },
  /** The cruiser's rear window is black-tinted (rear iso), as the checklist's P1. */
  privacyGlass: { rear: true },
};
