import { attribute, diffuseColor, float, floor, int, mix, mod, select, texture, uniformArray, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { once } from "../../kernel/scalar.ts";
import { CHANNEL } from "../../world/openworld/screens.ts";
import { asNode } from "../../vehicle/car-look-stack.ts";
import { PHONE_CELL_ATTRIBUTE, PHONE_NODE_PATCH } from "../held-art.ts";
import { DARK_SCREEN, OLD_MOVIE, SCREEN_CELLS, SCREEN_GRID, SCREEN_INSET, SCREEN_MAP } from "./screen-atlas.ts";
import { FIRST_SCREEN } from "../interiors/room-screens.ts";

const shared = once(() => {
  const atlas = texture(SCREEN_MAP.value);
  atlas.onFrameUpdate(() => {
    atlas.value = SCREEN_MAP.value;
  });
  const rows = Array.from(SCREEN_CELLS.value);
  const cells = uniformArray<"float">(rows, "float");
  cells.onFrameUpdate(() => {
    for (let at = 0; at < rows.length; at++) rows[at] = SCREEN_CELLS.value[at]!;
  });
  return { atlas, cells };
});

/** `SCREEN_UV_GLSL`. */
function screenUv(cell: Node<"float">, at: Node<"vec2">): Node<"vec2"> {
  const corner = vec2(mod(cell, SCREEN_GRID.columns), floor(cell.div(SCREEN_GRID.columns)));
  return corner.add(SCREEN_INSET).add(at.mul(1 - 2 * SCREEN_INSET)).div(vec2(SCREEN_GRID.columns, SCREEN_GRID.rows));
}

/** What a room's lamp shows (`shown`, linear), or where `light` marks a TV its picture or its dark glass: `ROOM_SCREEN_GLSL`. */
export function roomScreen(light: Node<"vec4">, shown: Node<"vec3">): Node<"vec3"> {
  const { atlas, cells } = shared();
  const channel = int(floor(light.z.add(0.5))).sub(FIRST_SCREEN);
  const at = screenUv(asNode(cells.element(select(channel.lessThan(0), int(0), channel)), "float"), light.xy);
  const kind = select(channel.lessThan(0), float(0), select(channel.equal(0), float(1), float(2)));
  const screen = varying(vec4(at, kind, select(channel.equal(CHANNEL.movie), float(1), float(0))));
  // A variable of its own: read inside a `select` it would be read in a branch, where no mip level can be told.
  const picture = atlas.sample(screen.xy).rgb.toVar();
  const gray = picture.dot(vec3(0.3, 0.59, 0.11)).mul(vec3(OLD_MOVIE.red, OLD_MOVIE.green, OLD_MOVIE.blue));
  return select(screen.z.lessThan(0.5), shown, select(screen.z.lessThan(1.5), vec3(DARK_SCREEN), mix(picture, gray, screen.w)));
}

/** A read phone: its case in its own colour, its face the picture its reader has. */
function phoneNodes(node: NodeMaterial): void {
  const { atlas } = shared();
  const at = uv();
  const screen = varying(vec3(screenUv(attribute(PHONE_CELL_ATTRIBUTE, "float"), at), select(at.x.lessThan(0), float(0), float(1))));
  const stockDiffuse = node.setupDiffuseColor.bind(node);
  node.setupDiffuseColor = (builder) => {
    stockDiffuse(builder);
    const picture = atlas.sample(screen.xy).rgb.toVar();
    diffuseColor.rgb.assign(select(screen.z.lessThan(0.5), diffuseColor.rgb, picture));
  };
}

/** Gives the phones' screens their node graph; called with the rooms'. */
export function provideScreenNodes(): void {
  PHONE_NODE_PATCH.provide(phoneNodes);
}
