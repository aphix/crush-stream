import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { STEM } from "../world/openworld/held-items.ts";
import { box, cyl, type Piece } from "./prefab-pieces.ts";

const ROUND = 10;
export const PAPER = 0xf2efe6;
const PRINT = 0xc23a2e;
const CRUST = 0xc07a34;
const BREAD = 0xc98d49;
const CRUMB = 0xeed9a8;
const CHEESE = 0xf0b83c;
const PEPPERONI = 0x9c2318;
const TOMATO = 0xc9301f;
const LETTUCE = 0x6fae3c;
const MEAT = 0x5b3420;
const HAM = 0xd98a80;
const SAUSAGE = 0xa8431f;
const MUSTARD = 0xf2c41d;
const FRY = 0xf0c04a;
const CREAM = 0xf6f0e2;
const KRAFT = 0xb98d57;
const STEEL = 0xc9ced3;
const CHINA = 0xf4f4f0;
const CHINA_SHADE = 0xe1e3df;
const MASH = 0xf3e3b0;
/** The two scoops of a cone, the one on the ice cream truck's roof too. */
export const STRAWBERRY = 0xf2b6c1;
export const MINT = 0xa9dcc3;

/*
 * Food in the hand is made about the middle of the fist, which hides what is within its own radius from 5 cm under to 7.5 cm over that; at a bite the lips are 8 cm over it and 4 cm
 * toward the eater (-z). So all that names a food is over the fist, and larger than life.
 */

/** A flat three-sided slab `thick` m deep, its corners as (x, z). */
function wedge(corners: readonly (readonly [number, number])[], thick: number): THREE.BufferGeometry {
  const outline = new THREE.Shape(corners.map(([x, z]) => new THREE.Vector2(x, -z)));
  return new THREE.ExtrudeGeometry(outline, { depth: thick, bevelEnabled: false }).rotateX(-Math.PI / 2);
}

/** A slice of pepperoni pizza on its paper, over the fist, its tip to the eater, tipped so that its top is seen from ahead. */
export function slice(): Piece[] {
  const laid = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateX(0.24).translate(-0.012, 0.084, 0);
  const disc = (x: number, z: number): Piece => [laid(cyl(0.0135, 0.0135, 0.012, 0.0155, 7).translate(x, 0, z)), PEPPERONI, MAT.GENERIC];
  return [
    [cyl(0.02, 0.018, -0.05, 0.078, 8), PAPER, MAT.CARDBOARD],
    [laid(wedge([[0, -0.1], [-0.078, 0.085], [0.078, 0.085]], 0.003)), PAPER, MAT.CARDBOARD],
    [laid(wedge([[0, -0.088], [-0.068, 0.07], [0.068, 0.07]], 0.009).translate(0, 0.003, 0)), CHEESE, MAT.GENERIC],
    [laid(cyl(0.012, 0.012, -0.072, 0.072, 7).rotateZ(Math.PI / 2).translate(0, 0.01, 0.074)), CRUST, MAT.GENERIC],
    disc(0, -0.035),
    disc(-0.024, 0.02),
    disc(0.026, 0.032),
    disc(0.002, 0.05),
  ];
}

/** How long (m) what is in a half roll is, along the roll. */
const FILLING_LONG = 0.17;
/** A half roll in its paper: bread either side of the ham, cheese, tomato and lettuce that stand out of it. */
export function sandwich(): Piece[] {
  const half = (side: number): Piece => [new THREE.CylinderGeometry(0.036, 0.036, 0.2, ROUND, 1, false, side > 0 ? 0 : Math.PI, Math.PI).scale(0.62, 1, 1).translate(side * 0.0126, 0.02, 0), BREAD, MAT.GENERIC];
  const filling = (x: number, thick: number, out: number, end: number, colour: number): Piece => [box(thick, FILLING_LONG, 2 * out, x, end - FILLING_LONG / 2, 0), colour, MAT.GENERIC];
  return [
    half(1),
    half(-1),
    filling(-0.009, 0.007, 0.0385, 0.122, LETTUCE),
    filling(-0.002, 0.007, 0.036, 0.119, TOMATO),
    filling(0.0045, 0.006, 0.037, 0.12, CHEESE),
    filling(0.0105, 0.006, 0.0355, 0.121, HAM),
    [cyl(0.0372, 0.0345, -0.086, 0.03, ROUND), PAPER, MAT.CARDBOARD],
  ];
}

/** A burger on its edge, as a hand has it to bite: bun, lettuce, cheese and meat are bands across it from ahead to the eater. */
export function burger(): Piece[] {
  const layer = (from: number, to: number, radius: number, colour: number): Piece => [cyl(radius, radius, from, to, 12).rotateX(Math.PI / 2), colour, MAT.GENERIC];
  const bun = (way: number): Piece => [new THREE.SphereGeometry(0.05, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, way > 0 ? 0.62 : 0.36, 1).rotateX((way * Math.PI) / 2).translate(0, 0, way * 0.013), BREAD, MAT.GENERIC];
  return [bun(1), bun(-1), layer(0.008, 0.014, 0.0535, LETTUCE), layer(0.004, 0.009, 0.0515, CHEESE), layer(-0.01, 0.005, 0.0505, MEAT), layer(-0.0145, -0.009, 0.0505, TOMATO)];
}

/** Fries standing out of a red and white carton. */
export function fries(): Piece[] {
  const sticks = Array.from({ length: 11 }, (_, at): Piece => {
    const turn = at * 2.4;
    const out = 0.006 * Math.sqrt(at * 2);
    const tall = 0.055 + 0.012 * ((at * 5) % 4);
    return [box(0.009, tall, 0.009, 0, tall / 2, 0).rotateZ(-0.24 * Math.cos(turn)).rotateX(0.24 * Math.sin(turn)).translate(out * Math.cos(turn), 0.05, out * Math.sin(turn)), at % 3 === 0 ? MUSTARD : FRY, MAT.GENERIC];
  });
  return [[cyl(0.0365, 0.028, -0.062, 0.076, ROUND), PRINT, MAT.CARDBOARD], [cyl(0.0372, 0.036, 0.062, 0.077, ROUND, true), PAPER, MAT.CARDBOARD], ...sticks];
}

/** A hot dog in its bun, mustard down it, its lower end in paper. */
export function hotDog(): Piece[] {
  const drop = (at: number): Piece => [box(0.007, 0.017, 0.007, 0, 0, 0).rotateZ(at % 2 === 0 ? 0.75 : -0.75).translate(0, 0.077 + at * 0.0105, 0.019), MUSTARD, MAT.GENERIC];
  const bun = (side: number): Piece => [cyl(0.0165, 0.0165, -0.07, 0.104, 8).translate(side * 0.0126, 0, -0.005), BREAD, MAT.GENERIC];
  return [
    bun(1),
    bun(-1),
    [cyl(0.0126, 0.0126, -0.075, 0.116, 8).translate(0, 0, 0.006), SAUSAGE, MAT.GENERIC],
    [new THREE.SphereGeometry(0.0126, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.116, 0.006), SAUSAGE, MAT.GENERIC],
    ...[0, 1, 2, 3].map(drop),
    [cyl(0.0285, 0.026, -0.08, 0.035, ROUND), PAPER, MAT.CARDBOARD],
  ];
}

/** A bagel with cream cheese, stood in a napkin. */
export function bagel(): Piece[] {
  const ring = (radius: number, tube: number, ahead: number, colour: number): Piece => [new THREE.TorusGeometry(radius, tube, 5, 10).scale(1, 1, 0.8).translate(0, 0.108, ahead - 0.018), colour, MAT.GENERIC];
  return [ring(0.036, 0.0185, 0.0126, CRUST), ring(0.036, 0.0185, -0.0126, CRUST), ring(0.036, 0.0195, 0, CREAM), [cyl(0.03, 0.0165, 0.05, 0.075, 8), PAPER, MAT.CARDBOARD], [cyl(0.0165, 0.013, -0.045, 0.05, 8), PAPER, MAT.CARDBOARD]];
}

/** A sugar cone in the fist with a scoop of strawberry and one of mint on it, as on the truck's roof. */
export function cone(): Piece[] {
  const scoop = (radius: number, y: number, colour: number): Piece => [new THREE.IcosahedronGeometry(radius, 2).translate(0, y, 0), colour, MAT.GENERIC];
  return [[cyl(0.033, 0.006, -0.075, 0.085, ROUND), BREAD, MAT.GENERIC], [cyl(0.036, 0.034, 0.068, 0.086, ROUND), CRUST, MAT.GENERIC], scoop(0.042, 0.108, STRAWBERRY), scoop(0.036, 0.163, MINT)];
}

/** A brown paper bag of shopping hung by its handles, a loaf, greens and a carton of milk standing out of it. */
export function groceries(): Piece[] {
  return [
    [cyl(0.0165, 0.0165, -0.075, 0.075, 8).rotateX(Math.PI / 2), KRAFT, MAT.CARDBOARD],
    [box(0.02, 0.14, 0.008, 0, -0.06, 0.075), KRAFT, MAT.CARDBOARD],
    [box(0.02, 0.14, 0.008, 0, -0.06, -0.075), KRAFT, MAT.CARDBOARD],
    [box(0.15, 0.32, 0.25, 0, -0.29, 0), KRAFT, MAT.CARDBOARD],
    [box(0.152, 0.07, 0.252, 0, -0.33, 0), LETTUCE, MAT.CARDBOARD],
    [cyl(0.026, 0.026, 0, 0.16, 8).rotateX(0.25).translate(0.028, -0.2, 0.075), BREAD, MAT.GENERIC],
    [box(0.06, 0.09, 0.06, 0.02, -0.1, -0.075), CHINA, MAT.CARDBOARD],
    [new THREE.IcosahedronGeometry(0.048, 0).translate(-0.03, -0.12, -0.01), LETTUCE, MAT.GENERIC],
  ];
}

/** The paper food came in, crumpled. */
export function wrapper(): Piece[] {
  return [
    [new THREE.IcosahedronGeometry(0.031, 1).scale(1, 0.8, 1), PAPER, MAT.CARDBOARD],
    [new THREE.IcosahedronGeometry(0.0305, 0).scale(1, 0.8, 1).rotateY(0.6), PRINT, MAT.CARDBOARD],
  ];
}

/** A fork by its thin handle, bent over the fingers to the eater with a bite on it. */
export function fork(): Piece[] {
  const bent = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateX(-0.85).translate(0, 0.06, 0);
  return [
    [cyl(STEM, STEM, -0.06, 0.061, 6), STEEL, MAT.TOOL_CHROME],
    [bent(box(0.007, 0.05, 0.004, 0, 0.018, 0)), STEEL, MAT.TOOL_CHROME],
    [bent(box(0.022, 0.03, 0.004, 0, 0.055, 0)), STEEL, MAT.TOOL_CHROME],
    [bent(new THREE.IcosahedronGeometry(0.0145, 0).translate(0, 0.066, 0.004)), MEAT, MAT.GENERIC],
  ];
}

/** A dinner plate, its foot at the origin. */
export function plate(): Piece[] {
  return [[cyl(0.125, 0.08, 0, 0.014, 16), CHINA, MAT.MUG_CERAMIC], [cyl(0.088, 0.088, 0.0135, 0.0148, 16), CHINA_SHADE, MAT.MUG_CERAMIC]];
}

/** How high the middle of a helping lies over the plate, by half its height: a little of it is flat on the plate. */
const HELPING_LIFT = 0.43;
/** What stands on a plate: a steak, mash and greens; the plate's face is at the origin. */
export function meal(): Piece[] {
  const lump = (size: number, detail: number, x: number, z: number, high: number, colour: number): Piece => [new THREE.IcosahedronGeometry(size, detail).scale(1, high, 1).translate(x, HELPING_LIFT * size * high, z), colour, MAT.GENERIC];
  return [lump(0.05, 1, 0.018, -0.026, 0.4, MEAT), lump(0.036, 1, -0.045, 0.016, 0.8, MASH), lump(0.024, 0, 0.02, 0.048, 0.9, LETTUCE), lump(0.022, 0, 0.056, 0.03, 0.9, LETTUCE), lump(0.012, 0, -0.045, 0.016, 2.6, CRUMB)];
}
