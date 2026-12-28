import * as THREE from "three";
import type { FurnishingKind } from "../../world/openworld/interior-kinds.ts";
import { INSET, part, post, PROUD, TRIM, WHITE, type Maker } from "./kit-parts.ts";

/** Paint as it is in the jars, on the cloth and on the canvases. */
const PAINTS = [0xc8372d, 0x2f6fb0, 0xe3b23c, 0x3d8a5a, 0x6b3f8f, 0xe07a3a, 0x20242c] as const;
const CLOTH = 0xcfc8b8;
const CLAY = 0x9c5f45;
const LINEN = 0xb9a582;
const SPLASHES = 34;

/** A tripod with a canvas on its back, where whoever paints stands: a row of houses under an evening sky, its last third still bare. */
const easel: Maker = (piece, look, _kind, out) => {
  const [wide, high, sill] = [piece.width, 0.86, 0.78];
  for (const z of [-0.26, 0.26]) out.solid.push([part(0.04, piece.height, 0.04, 0, 0, z), look.wood]);
  out.solid.push([part(0.04, piece.height * 0.79, 0.04, piece.depth / 2 - 0.02, 0, 0), look.wood], [part(piece.depth / 2, 0.03, 0.04, piece.depth / 4, piece.height * 0.77, 0), look.wood], [part(0.1, 0.03, wide, -0.05, sill - 0.03, 0), look.wood], [part(0.03, high, wide, -0.045, sill, 0), WHITE]);
  // Whoever stands behind the piece looks along +x: her left is -z.
  const painted = (z0: number, z1: number, y0: number, y1: number, colour: number, layer: number): void => {
    out.solid.push([part(PROUD, y1 - y0, z1 - z0, -0.06 - layer * PROUD, sill + y0, (z0 + z1) / 2), colour]);
  };
  painted(-wide / 2, wide * 0.18, 0.44, high, 0xe9a066, 0);
  painted(-wide / 2, wide * 0.18, 0, 0.44, 0x6f7f8c, 0);
  for (const [at, tall] of [0.56, 0.62, 0.52].entries()) painted(-wide / 2 + 0.03 + at * 0.145, -wide / 2 + 0.16 + at * 0.145, 0.12, tall, [0x8e3b2e, 0xb5674a, 0x7a2f2a][at]!, 1);
};

/** A dust sheet laid flat, splashed with every colour. */
const floorCloth: Maker = (piece, _look, _kind, out) => {
  out.solid.push([part(piece.depth, piece.height, piece.width, 0, 0, 0), CLOTH]);
  for (let splash = 0; splash < SPLASHES; splash++) {
    const [u, v, w] = [(splash * 0.618) % 1, (splash * 0.755 + 0.21) % 1, (splash * 0.382 + 0.5) % 1];
    const size = 0.03 + 0.1 * w * w;
    out.solid.push([part(size, PROUD / 2, size * (0.5 + u), (u - 0.5) * (piece.depth - 2 * INSET), piece.height, (v - 0.5) * (piece.width - 2 * INSET)), PAINTS[splash % PAINTS.length]!]);
  }
};

/** Open shelves of paint jars, tins and pots of brushes. */
const jarShelf: Maker = (piece, look, _kind, out) => {
  const [deep, wide] = [piece.depth, piece.width];
  for (const side of [-1, 1]) out.solid.push([part(deep, piece.height, TRIM, 0, 0, side * (wide / 2 - TRIM / 2)), look.wood]);
  for (let shelf = 0; shelf < 4; shelf++) {
    const y = 0.12 + shelf * 0.43;
    out.solid.push([part(deep, 0.03, wide, 0, y, 0), look.wood]);
    for (let jar = 0; jar < 7; jar++) {
      const z = (jar - 3) * ((wide - 0.2) / 7);
      const tall = 0.1 + 0.05 * ((jar + shelf) % 3);
      const colour = PAINTS[(jar * 3 + shelf) % PAINTS.length]!;
      out.solid.push([post(0.045, 0.045, y + 0.03, y + 0.03 + tall, 0.02, z), colour]);
      if (shelf < 2 || jar % 2 === 0) continue;
      for (const [x, lean] of [[0, 0.02], [0.03, -0.02], [-0.02, 0]] as const) out.solid.push([part(0.01, 0.17, 0.01, 0.02 + x, y + 0.03 + tall, z + lean), LINEN]);
    }
  }
};

/** Canvases leant against the wall behind the piece, the front one painted. */
const canvases: Maker = (piece, _look, _kind, out) => {
  const back = -piece.depth / 2;
  const leant = (at: number, high: number, wide: number, z: number, thick: number, y: number, colour: number): void => {
    out.solid.push([part(thick, high, wide, 0, y, z).rotateZ(0.09).translate(back + INSET + at, 0.01, 0), colour]);
  };
  leant(0, piece.height, piece.width * 0.82, -0.08, 0.03, 0, LINEN);
  leant(0.05, piece.height * 0.79, piece.width * 0.63, 0.15, 0.03, 0, WHITE);
  leant(0.1, piece.height * 0.66, piece.width * 0.5, -0.18, 0.03, 0, WHITE);
  for (const [share, colour] of [[0, PAINTS[1]], [0.3, PAINTS[2]], [0.52, PAINTS[5]]] as const) leant(0.1 + 0.02, piece.height * 0.15, piece.width * 0.43, -0.18, PROUD, piece.height * (0.05 + share * 0.88), colour);
};

/** A modelling stand with a head in clay on its turntable. */
const clayStand: Maker = (piece, look, _kind, out) => {
  const top = piece.height - 4 * INSET;
  for (let leg = 0; leg < 3; leg++) {
    const turn = (leg / 3) * Math.PI * 2;
    out.solid.push([part(0.035, top, 0.035, Math.cos(turn) * 0.16, 0, Math.sin(turn) * 0.16), look.wood]);
  }
  out.solid.push([post(0.2, 0.2, top, top + TRIM, 0, 0), look.wood], [post(0.05, 0.11, top + TRIM, top + 0.18, 0, 0), CLAY], [new THREE.SphereGeometry(0.1, 10, 8).scale(1, 1.25, 0.88).translate(0, top + 0.28, 0), CLAY], [part(0.04, 0.05, 0.025, 0.1, top + 0.25, 0), CLAY]);
};

export const STUDIO_MAKERS = { easel, floorCloth, jarShelf, canvases, clayStand } as const satisfies Partial<Record<FurnishingKind, Maker>>;
