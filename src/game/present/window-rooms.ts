import { glslFloat } from "../vehicle/car-finish.ts";
import { GROUND_STOREY, STOREY } from "../world/openworld/interior-kinds.ts";

/**
 * What a lit window shows of the room behind it, from one number a room: its lamp's colour (over the windows' own amber) and strength, brighter toward the ceiling, and on about half of them a blind drawn part of the way down.
 * A room is a storey of a house (its bay's three windows are one room's) or a window of a facade's picture. The open world's houses stand on its storeys of three metres; a painted house of a
 * course has storeys of any height, so its rooms go by its picture, whose v is a whole number at every storey's floor.
 */
export const WINDOW_ROOM = {
  /** A storey's height (m) and where the first begins: the blinds and the rooms of a building go by the metres over the street. */
  storey: STOREY,
  ground: GROUND_STOREY - STOREY,
  /** A room's number moves this far (of 1) with each storey, each bay along the wall and each window of a bay. */
  steps: [0.618, 0.382, 0.271],
  /** A lamp's amber, a white ceiling light and a television, and the share of rooms with less than each. */
  lamps: [[1, 1, 1], [0.8, 1.15, 2.6], [0.25, 0.7, 4]],
  lampsTo: [0.6, 0.93],
  strength: [0.22, 0.85],
  /** The floor's share of the ceiling's light. */
  low: 0.6,
  /** A blind's lower edge hangs anywhere in this range of the storey (over a window's head: it is up), soft over this much, and lets through this share. */
  blind: [0.4, 1.3],
  blindSoft: 0.012,
  blindShare: 0.45,
  /** The painted frames and bars, brighter (linear) than any pane, stay dark from here to here. */
  bars: [0.5, 0.62],
} as const;

const vector = (rgb: readonly number[]): string => `vec3(${rgb.map(glslFloat).join(", ")})`;

/** `windowStorey`: the storeys over the street of a fragment `y` m up; `windowRoom`: the light behind the window of room `room` (0 to 1), `up` of the way up its storey. */
export const WINDOW_ROOM_GLSL = /* glsl */ `
float windowStorey(float y) { return (y - ${glslFloat(WINDOW_ROOM.ground)}) / ${glslFloat(WINDOW_ROOM.storey)}; }
vec3 windowRoom(float room, float up) {
  float pick = fract(room * 57.31);
  vec3 lamp = pick < ${glslFloat(WINDOW_ROOM.lampsTo[0])} ? ${vector(WINDOW_ROOM.lamps[0])} : pick < ${glslFloat(WINDOW_ROOM.lampsTo[1])} ? ${vector(WINDOW_ROOM.lamps[1])} : ${vector(WINDOW_ROOM.lamps[2])};
  float edge = mix(${glslFloat(WINDOW_ROOM.blind[0])}, ${glslFloat(WINDOW_ROOM.blind[1])}, fract(room * 23.17));
  float covered = smoothstep(edge, edge + ${glslFloat(WINDOW_ROOM.blindSoft)}, up);
  return lamp * mix(${glslFloat(WINDOW_ROOM.strength[0])}, ${glslFloat(WINDOW_ROOM.strength[1])}, fract(room * 91.7)) * mix(mix(${glslFloat(WINDOW_ROOM.low)}, 1.0, up), ${glslFloat(WINDOW_ROOM.blindShare)}, covered);
}`;

/** GLSL: the metres over the street of a lit material's fragment. */
export const FRAGMENT_HEIGHT_GLSL = "(cameraPosition.y - dot(vViewPosition, viewMatrix[1].xyz))";
