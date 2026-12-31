import * as THREE from "three";
import { CAR_SPRAY, SPRAY_FACE, sprayPlace } from "../vehicle/spray-box.ts";
import { CANVAS_WHITE, canvasTexture } from "./lab-art.ts";

/**
 * The names on the front doors of the city's trucks: spray paint, as the police car's livery is (`cop-livery.ts`), so they go with a door as it opens, bends and tears off.
 * Each is a picture of the doors' strip of the car alone (`window`: the part of the spray's bitmap it covers), with texels fine enough for a trade's small print.
 */

/** A name and what it is painted on. */
export type Sign = { readonly ground: string; readonly name: string; readonly trade: string };
export type DoorName = { readonly texture: THREE.Texture; readonly window: THREE.Vector4 };

export const SIGNS = {
  iceCream: { ground: "#d9506a", name: "ICE CREAM", trade: "CONES · 2 SCOOPS" },
  sweeper: { ground: "#2b2f33", name: "CITY STREETS", trade: "SWEEPER · KEEP BACK" },
  tow: { ground: "#1f4f8f", name: "MOORE", trade: "AUTO BODY · TOWING" },
  repo: { ground: "#5b2145", name: "RITA REPO", trade: "PARK RIGHT OR PAY ME" },
} as const satisfies Record<string, Sign>;

/** A sign is drawn in these units. */
export const SIGN = { wide: 384, high: 128 } as const;
/** Its place on the pickup's front doors (m, the car's frame), between the handle and the sill. */
const ON_DOOR = { z0: -0.29, z1: 0.49, y0: 0.67, y1: 0.93 } as const;
/** Bare paint round it in the picture (m), more than a far car's coarse texels reach. */
const MARGIN = 0.08;
/** The picture's side (texels): 1.8 mm along the door, 4 mm up it. */
const SIDE = 512;

export function drawSign(ctx: CanvasRenderingContext2D, { ground, name, trade }: Sign): void {
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, SIGN.wide, SIGN.high);
  ctx.fillStyle = CANVAS_WHITE;
  ctx.textAlign = "center";
  ctx.font = "bold 52px sans-serif";
  ctx.fillText(name, SIGN.wide / 2, 54, 360);
  ctx.font = "bold 34px sans-serif";
  ctx.fillText(trade, SIGN.wide / 2, 104, 360);
}

/** The point (`z`, `y`) of the flank `face` on the spray's bitmap (0..1 each). */
function onBitmap(face: number, z: number, y: number): readonly [number, number] {
  const uv = new Float64Array(2);
  sprayPlace(CAR_SPRAY, face, { x: 0, y, z }, uv);
  const [fx, fy, fw, fh] = CAR_SPRAY.faces[face]!;
  return [(fx + uv[0]! * fw) / CAR_SPRAY.w, (fy + uv[1]! * fh) / CAR_SPRAY.h];
}

function paintSign(sign: Sign): DoorName {
  // The left flank lies under the right one in the bitmap: one picture has both doors.
  const [u0, v0] = onBitmap(SPRAY_FACE.left, ON_DOOR.z0 - MARGIN, ON_DOOR.y0 - MARGIN);
  const [u1, v1] = onBitmap(SPRAY_FACE.right, ON_DOOR.z1 + MARGIN, ON_DOOR.y1 + MARGIN);
  const texture = canvasTexture(SIDE, SIDE, (ctx) => {
    for (const face of [SPRAY_FACE.left, SPRAY_FACE.right]) {
      const at = (z: number, y: number): readonly [number, number] => {
        const [u, v] = onBitmap(face, z, y);
        return [(SIDE * (u - u0)) / (u1 - u0), (SIDE * (v1 - v)) / (v1 - v0)];
      };
      // It reads left to right for who stands at the door: rear to front on the left flank, front to rear on the right.
      const isLeft = face === SPRAY_FACE.left;
      const [x, top] = at(isLeft ? ON_DOOR.z0 : ON_DOOR.z1, ON_DOOR.y1);
      const [end, bottom] = at(isLeft ? ON_DOOR.z1 : ON_DOOR.z0, ON_DOOR.y0);
      ctx.save();
      ctx.translate(x, top);
      ctx.scale((end - x) / SIGN.wide, (bottom - top) / SIGN.high);
      drawSign(ctx, sign);
      ctx.restore();
    }
  });
  return { texture, window: new THREE.Vector4(u0, v0, u1 - u0, v1 - v0) };
}

const painted = new Map<Sign, DoorName>();

/** `sign` as paint for a pickup's doors: drawn once, shared by every truck that has it, never disposed; null where there is no page to draw it on. */
export function doorName(sign: Sign): DoorName | null {
  if (typeof document === "undefined") return null;
  let name = painted.get(sign);
  if (name === undefined) painted.set(sign, (name = paintSign(sign)));
  return name;
}
